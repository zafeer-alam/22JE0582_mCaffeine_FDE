import type { DocumentExtractionStatus, ExtractionMethod } from "@prisma/client";
import { extractText, renderPageAsImage } from "unpdf";
import {
  parseStructuredPOData,
  type PageTextEntry,
  type StructuredPOExtraction,
} from "@/lib/po-structured-parser";
import { logError, logInfo, logWarn } from "@/lib/logger";

const DOMAIN_ANCHOR_REGEX =
  /\b(purchase\s*order|po\s*number|po\s*date|order\s*no|order\s*date|vendor|supplier|total|grand\s*total|qty|quantity|unit\s*price|amount|sku|gstin|rs\.?|inr)\b|₹/i;

export interface TextQualityAssessment {
  readable: boolean;
  reason: string;
  printableRatio: number;
  charCount: number;
  hasDomainAnchors: boolean;
}

/**
 * Evaluates whether extracted PDF text is genuine human-readable PO text
 * versus an empty scan or corrupted/garbled font-encoding layer.
 */
export function assessTextQuality(text: string): TextQualityAssessment {
  const trimmed = text.replace(/\s+/g, " ").trim();
  const charCount = trimmed.length;

  if (charCount < 20) {
    return {
      readable: false,
      reason: "No usable text layer found (likely a scanned or image-only PDF).",
      printableRatio: 0,
      charCount,
      hasDomainAnchors: false,
    };
  }

  let printable = 0;
  let alphaNum = 0;
  for (const ch of trimmed) {
    const code = ch.charCodeAt(0);
    if ((code >= 32 && code <= 126) || ch === "₹") {
      printable++;
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      alphaNum++;
    }
  }

  const printableRatio = printable / charCount;
  const alphaNumRatio = alphaNum / charCount;
  const hasDomainAnchors = DOMAIN_ANCHOR_REGEX.test(trimmed);

  // Detect garbled Caesar/ToUnicode-corrupted text: low printable ratio, or lots of weird symbols, or no recognizable PO keywords
  const words = trimmed.split(/\s+/).filter((w) => w.length >= 2);
  const normalWords = words.filter((w) =>
    /^[A-Za-z0-9₹.,:/#()%-]+$/.test(w)
  );
  const normalWordRatio = words.length > 0 ? normalWords.length / words.length : 0;

  if (printableRatio < 0.75 || normalWordRatio < 0.65 || alphaNumRatio < 0.35) {
    return {
      readable: false,
      reason: "Extracted text layer appears garbled or corrupted.",
      printableRatio: Number(printableRatio.toFixed(2)),
      charCount,
      hasDomainAnchors,
    };
  }

  if (!hasDomainAnchors) {
    return {
      readable: false,
      reason:
        "Extracted text does not contain recognizable Purchase Order fields (possible garbled font mapping).",
      printableRatio: Number(printableRatio.toFixed(2)),
      charCount,
      hasDomainAnchors,
    };
  }

  return {
    readable: true,
    reason: "Readable native text layer detected.",
    printableRatio: Number(printableRatio.toFixed(2)),
    charCount,
    hasDomainAnchors,
  };
}

export interface PdfExtractionPipelineResult {
  status: DocumentExtractionStatus;
  method: ExtractionMethod;
  extractedText: string;
  pages: PageTextEntry[];
  structuredData: StructuredPOExtraction | null;
  quality: TextQualityAssessment;
  error: string | null;
}

export interface ExtractionOptions {
  enableOcrFallback?: boolean;
  maxOcrPages?: number;
}

/**
 * L1: Native text extraction preserving page boundaries via unpdf (pdf.js).
 */
export async function extractNativePdfPages(
  buffer: Buffer
): Promise<PageTextEntry[]> {
  const { text } = await extractText(new Uint8Array(buffer), {
    mergePages: false,
  });

  const pageStrings = Array.isArray(text) ? text : [String(text ?? "")];
  return pageStrings.map((pageText, idx) => ({
    page: idx + 1,
    text: pageText.trim(),
    method: "TEXT_LAYER" as const,
  }));
}

/**
 * L2: OCR fallback for scanned or garbled PDFs using @napi-rs/canvas + tesseract.js.
 */
export async function extractOcrPdfPages(
  buffer: Buffer,
  totalPages: number,
  maxOcrPages = 5
): Promise<PageTextEntry[]> {
  const { createWorker } = await import("tesseract.js");
  const pagesToProcess = Math.min(Math.max(totalPages, 1), maxOcrPages);
  const results: PageTextEntry[] = [];

  const worker = await createWorker("eng");
  try {
    for (let pageNum = 1; pageNum <= pagesToProcess; pageNum++) {
      const imageArrayBuffer = await renderPageAsImage(
        new Uint8Array(buffer),
        pageNum,
        {
          canvasImport: () => import("@napi-rs/canvas"),
          scale: 2.0,
        }
      );
      const imageBuffer = Buffer.from(imageArrayBuffer);
      const {
        data: { text },
      } = await worker.recognize(imageBuffer);
      results.push({
        page: pageNum,
        text: (text ?? "").trim(),
        method: "OCR",
      });
    }
  } finally {
    await worker.terminate();
  }

  return results;
}

/**
 * Full configurable extraction pipeline:
 * 1. L1 Native Text Extraction -> Quality & garbled-text check
 * 2. L2 OCR Fallback (only when L1 is empty/garbled and OCR is enabled)
 * 3. Structured PO field + line-item extraction with confidence & page numbers
 */
export async function runPdfExtractionPipeline(
  buffer: Buffer,
  options: ExtractionOptions = {}
): Promise<PdfExtractionPipelineResult> {
  const enableOcrFallback =
    options.enableOcrFallback ??
    process.env.ENABLE_OCR_FALLBACK !== "false";
  const maxOcrPages = options.maxOcrPages ?? 5;

  // Stage 1: L1 Native Text Extraction
  let nativePages: PageTextEntry[] = [];
  try {
    nativePages = await extractNativePdfPages(buffer);
  } catch (err) {
    logError("pdf.extract.l1", "Native PDF text extraction threw an error", err);
    return {
      status: "FAILED",
      method: "MANUAL",
      extractedText: "",
      pages: [],
      structuredData: null,
      quality: {
        readable: false,
        reason: "PDF could not be parsed.",
        printableRatio: 0,
        charCount: 0,
        hasDomainAnchors: false,
      },
      error: "Unable to parse PDF structure.",
    };
  }

  const nativeCombined = nativePages
    .map((p) => `--- Page ${p.page} ---\n${p.text}`)
    .join("\n\n");
  const nativeQuality = assessTextQuality(
    nativePages.map((p) => p.text).join("\n")
  );

  if (nativeQuality.readable) {
    const structured = parseStructuredPOData(nativePages, "TEXT_LAYER");
    const hasCoreFields = Boolean(
      structured.poNumber.value ||
        structured.vendorName.value ||
        structured.grandTotal.value
    );
    return {
      status: hasCoreFields ? "COMPLETED" : "PARTIAL",
      method: "TEXT_LAYER",
      extractedText: nativeCombined,
      pages: nativePages,
      structuredData: structured,
      quality: nativeQuality,
      error: null,
    };
  }

  logWarn("pdf.extract.l1", "Native PDF text unreadable; evaluating OCR fallback", {
    reason: nativeQuality.reason,
    printableRatio: nativeQuality.printableRatio,
    enableOcrFallback,
  });

  // Stage 2: L2 OCR Fallback (only when enabled)
  if (!enableOcrFallback) {
    return {
      status: "UNREADABLE",
      method: "MANUAL",
      extractedText: "",
      pages: [],
      structuredData: null,
      quality: nativeQuality,
      error: `${nativeQuality.reason} Please enter details manually.`,
    };
  }

  try {
    const ocrPages = await extractOcrPdfPages(
      buffer,
      nativePages.length || 1,
      maxOcrPages
    );
    const ocrRaw = ocrPages.map((p) => p.text).join("\n");
    const ocrQuality = assessTextQuality(ocrRaw);

    if (!ocrQuality.readable) {
      return {
        status: "UNREADABLE",
        method: "MANUAL",
        extractedText: "",
        pages: [],
        structuredData: null,
        quality: ocrQuality,
        error:
          "Neither native text extraction nor OCR produced readable PO text. Please enter details manually.",
      };
    }

    const ocrCombined = ocrPages
      .map((p) => `--- Page ${p.page} (OCR) ---\n${p.text}`)
      .join("\n\n");
    const structured = parseStructuredPOData(ocrPages, "OCR");
    const hasCoreFields = Boolean(
      structured.poNumber.value ||
        structured.vendorName.value ||
        structured.grandTotal.value
    );

    logInfo("pdf.extract.l2", "OCR fallback succeeded", {
      pagesProcessed: ocrPages.length,
      poNumber: structured.poNumber.value,
      lineItems: structured.lineItems.length,
    });

    return {
      status: hasCoreFields ? "COMPLETED" : "PARTIAL",
      method: "OCR",
      extractedText: ocrCombined,
      pages: ocrPages,
      structuredData: structured,
      quality: ocrQuality,
      error: null,
    };
  } catch (err) {
    logError("pdf.extract.l2", "OCR fallback failed", err);
    return {
      status: "FAILED",
      method: "MANUAL",
      extractedText: "",
      pages: [],
      structuredData: null,
      quality: nativeQuality,
      error:
        "PDF text layer is unreadable and OCR fallback failed. Please enter details manually.",
    };
  }
}
