import type { ExtractionMethod } from "@prisma/client";

export interface PageTextEntry {
  page: number;
  text: string;
  method: ExtractionMethod;
}

export interface ExtractedField<T> {
  value: T | null;
  confidence: number;
  sourcePage: number | null;
  extractionMethod: ExtractionMethod;
}

export interface ExtractedLineItem {
  sku: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  confidence: number;
  sourcePage: number;
  extractionMethod: ExtractionMethod;
}

export interface StructuredPOExtraction {
  poNumber: ExtractedField<string>;
  poDate: ExtractedField<string>;
  vendorName: ExtractedField<string>;
  vendorAddress: ExtractedField<string>;
  gstin: ExtractedField<string>;
  subtotal: ExtractedField<number>;
  taxAmount: ExtractedField<number>;
  grandTotal: ExtractedField<number>;
  lineItems: ExtractedLineItem[];
  calculatedLineTotal: number;
  totalsMatch: boolean | null;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

/**
 * Parses currency strings like "₹1,24,500.00", "Rs. 124500", "INR 1,24,500", "124,500.00".
 */
export function parseCurrencyAmount(raw: string): number | null {
  const cleaned = raw
    .replace(/₹|Rs\.?|INR/gi, "")
    .replace(/,/g, "")
    .trim();
  const match = cleaned.match(/^-?\d+(?:\.\d{1,2})?$/);
  if (!match) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

/**
 * Parses DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, YYYY-MM-DD, or "15 Nov 2026" to ISO YYYY-MM-DD.
 */
export function normalizeDateToISO(raw: string): string | null {
  const s = raw.trim();

  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  // DD-MM-YYYY | DD/MM/YYYY | DD.MM.YYYY
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    const monthNum = Number(m);
    const dayNum = Number(d);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    }
  }

  // 15 Nov 2026 / 15 November 2026
  const textDate = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+(\d{4})$/);
  if (textDate) {
    const [, d, mon, y] = textDate;
    const mm = MONTHS[mon.toLowerCase()];
    if (mm) {
      return `${y}-${mm}-${d.padStart(2, "0")}`;
    }
  }

  return null;
}

function emptyField<T>(method: ExtractionMethod): ExtractedField<T> {
  return {
    value: null,
    confidence: 0,
    sourcePage: null,
    extractionMethod: method,
  };
}

function findFirstMatch(
  pages: PageTextEntry[],
  patterns: RegExp[]
): { match: RegExpMatchArray; page: number; method: ExtractionMethod } | null {
  for (const p of pages) {
    for (const re of patterns) {
      const m = p.text.match(re);
      if (m) {
        return { match: m, page: p.page, method: p.method };
      }
    }
  }
  return null;
}

/**
 * Extracts structured Purchase Order fields and line items from page-level text.
 */
export function parseStructuredPOData(
  pages: PageTextEntry[],
  defaultMethod: ExtractionMethod
): StructuredPOExtraction {
  const confidenceScale = defaultMethod === "TEXT_LAYER" ? 1.0 : 0.85;

  // 1. PO Number (must contain at least one digit so label words like "Order" are never captured)
  let poNumber: ExtractedField<string> = emptyField(defaultMethod);
  const poNumMatch = findFirstMatch(pages, [
    /(?:Purchase\s*Order\s*No\.?|PO\s*Number|P\.?O\.?\s*#|Order\s*No\.?)\s*[:#-]?\s*((?=[A-Z0-9/-]*\d)[A-Z0-9][A-Z0-9/-]{3,32})/i,
    /\b(PO-\d{4}-\d{2,6})\b/i,
  ]);
  if (poNumMatch?.match[1]) {
    poNumber = {
      value: poNumMatch.match[1].trim(),
      confidence: Number((0.95 * confidenceScale).toFixed(2)),
      sourcePage: poNumMatch.page,
      extractionMethod: poNumMatch.method,
    };
  }

  // 2. PO Date
  let poDate: ExtractedField<string> = emptyField(defaultMethod);
  const dateMatch = findFirstMatch(pages, [
    /(?:PO\s*Date|Order\s*Date|Date)\s*[:#-]?\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i,
  ]);
  if (dateMatch?.match[1]) {
    const normalized = normalizeDateToISO(dateMatch.match[1]);
    if (normalized) {
      poDate = {
        value: normalized,
        confidence: Number((0.92 * confidenceScale).toFixed(2)),
        sourcePage: dateMatch.page,
        extractionMethod: dateMatch.method,
      };
    }
  }

  // 3. Vendor Name & Address
  let vendorName: ExtractedField<string> = emptyField(defaultMethod);
  let vendorAddress: ExtractedField<string> = emptyField(defaultMethod);
  const vendorMatch = findFirstMatch(pages, [
    /(?:Vendor\s*Name|Vendor|Supplier)\s*[:#-]?\s*([^\n\r]+)/i,
  ]);
  if (vendorMatch?.match[1]) {
    const rawLine = vendorMatch.match[1]
      .replace(/\s+(?:PO\s*Date|Order\s*Date|GSTIN).*$/i, "")
      .trim();
    if (rawLine.length >= 2) {
      vendorName = {
        value: rawLine,
        confidence: Number((0.88 * confidenceScale).toFixed(2)),
        sourcePage: vendorMatch.page,
        extractionMethod: vendorMatch.method,
      };
    }

    // Attempt to capture address on the line(s) immediately following Vendor
    const pageObj = pages.find((p) => p.page === vendorMatch.page);
    if (pageObj) {
      const lines = pageObj.text.split(/\r?\n/).map((l) => l.trim());
      const idx = lines.findIndex((l) =>
        /^(?:Vendor\s*Name|Vendor|Supplier)\b/i.test(l)
      );
      if (idx >= 0) {
        const addrLines: string[] = [];
        for (let j = idx + 1; j < Math.min(idx + 3, lines.length); j++) {
          const next = lines[j];
          if (
            !next ||
            /^[-_=]{4,}$/.test(next) ||
            /^(?:SKU|Sr\.?|Item|GSTIN|PO\s*Number|Description)/i.test(next)
          ) {
            break;
          }
          addrLines.push(next);
        }
        if (addrLines.length > 0) {
          vendorAddress = {
            value: addrLines.join(", "),
            confidence: Number((0.75 * confidenceScale).toFixed(2)),
            sourcePage: vendorMatch.page,
            extractionMethod: vendorMatch.method,
          };
        }
      }
    }
  }

  // 4. GSTIN
  let gstin: ExtractedField<string> = emptyField(defaultMethod);
  const gstMatch = findFirstMatch(pages, [
    /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/,
  ]);
  if (gstMatch?.match[1]) {
    gstin = {
      value: gstMatch.match[1],
      confidence: Number((0.96 * confidenceScale).toFixed(2)),
      sourcePage: gstMatch.page,
      extractionMethod: gstMatch.method,
    };
  }

  // 5. Subtotal, Tax, Grand Total
  const amountPattern = `(?:₹|Rs\\.?|INR)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`;

  let subtotal: ExtractedField<number> = emptyField(defaultMethod);
  const subMatch = findFirstMatch(pages, [
    new RegExp(`(?:Sub\\s*-?\\s*Total|Taxable\\s*Value)\\s*[:#-]?\\s*${amountPattern}`, "i"),
  ]);
  if (subMatch?.match[1]) {
    const val = parseCurrencyAmount(subMatch.match[1]);
    if (val !== null) {
      subtotal = {
        value: val,
        confidence: Number((0.88 * confidenceScale).toFixed(2)),
        sourcePage: subMatch.page,
        extractionMethod: subMatch.method,
      };
    }
  }

  let taxAmount: ExtractedField<number> = emptyField(defaultMethod);
  const taxMatch = findFirstMatch(pages, [
    new RegExp(`(?:GST|IGST|CGST\\s*\\+\\s*SGST|Tax\\s*Amount|Total\\s*Tax)\\s*(?:@\\s*\\d+%)?\\s*[:#-]?\\s*${amountPattern}`, "i"),
  ]);
  if (taxMatch?.match[1]) {
    const val = parseCurrencyAmount(taxMatch.match[1]);
    if (val !== null) {
      taxAmount = {
        value: val,
        confidence: Number((0.82 * confidenceScale).toFixed(2)),
        sourcePage: taxMatch.page,
        extractionMethod: taxMatch.method,
      };
    }
  }

  let grandTotal: ExtractedField<number> = emptyField(defaultMethod);
  const totalMatch = findFirstMatch(pages, [
    new RegExp(`(?:PO\\s*TOTAL|Grand\\s*Total|Total\\s*Amount|Net\\s*Payable)\\s*[:#-]?\\s*${amountPattern}`, "i"),
  ]);
  if (totalMatch?.match[1]) {
    const val = parseCurrencyAmount(totalMatch.match[1]);
    if (val !== null) {
      grandTotal = {
        value: val,
        confidence: Number((0.94 * confidenceScale).toFixed(2)),
        sourcePage: totalMatch.page,
        extractionMethod: totalMatch.method,
      };
    }
  }

  // 6. Line Items (supports both standard SKU rows and optional "Sr." numbered rows)
  const lineItems: ExtractedLineItem[] = [];
  const moneyToken = `(?:₹|Rs\\.?|INR)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`;
  // Pattern A: optional Sr. + SKU (e.g. MC-001) + Description + Qty + UnitPrice + Amount
  const skuRowRegex = new RegExp(
    `^(?:\\d+\\s+)?([A-Z]{2,6}-\\d{2,6})\\s+(.+?)\\s+(\\d{1,6})\\s+${moneyToken}\\s+${moneyToken}$`
  );
  // Pattern B: Sr. number + Description + Qty + UnitPrice + Amount (without hyphenated SKU)
  const srRowRegex = new RegExp(
    `^(\\d{1,3})\\s+([A-Za-z].+?)\\s+(\\d{1,6})\\s+${moneyToken}\\s+${moneyToken}$`
  );

  for (const p of pages) {
    const lines = p.text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim());
    for (const line of lines) {
      if (!line || /^(?:PO\s*TOTAL|Grand\s*Total|Sub\s*Total|Tax|SKU\s+Description)/i.test(line)) {
        continue;
      }

      const mSku = line.match(skuRowRegex);
      if (mSku) {
        const [, sku, desc, qtyStr, unitStr, amtStr] = mSku;
        const quantity = Number(qtyStr);
        const unitPrice = parseCurrencyAmount(unitStr);
        const totalAmount = parseCurrencyAmount(amtStr);
        if (quantity > 0 && unitPrice !== null && unitPrice > 0 && totalAmount !== null) {
          const mathOk = Math.abs(quantity * unitPrice - totalAmount) <= 1;
          lineItems.push({
            sku,
            description: desc.trim(),
            quantity,
            unitPrice,
            totalAmount,
            confidence: Number(((mathOk ? 0.94 : 0.72) * confidenceScale).toFixed(2)),
            sourcePage: p.page,
            extractionMethod: p.method,
          });
        }
        continue;
      }

      const mSr = line.match(srRowRegex);
      if (mSr) {
        const [, , desc, qtyStr, unitStr, amtStr] = mSr;
        const quantity = Number(qtyStr);
        const unitPrice = parseCurrencyAmount(unitStr);
        const totalAmount = parseCurrencyAmount(amtStr);
        if (quantity > 0 && unitPrice !== null && unitPrice > 0 && totalAmount !== null) {
          const mathOk = Math.abs(quantity * unitPrice - totalAmount) <= 1;
          lineItems.push({
            sku: null,
            description: desc.trim(),
            quantity,
            unitPrice,
            totalAmount,
            confidence: Number(((mathOk ? 0.86 : 0.65) * confidenceScale).toFixed(2)),
            sourcePage: p.page,
            extractionMethod: p.method,
          });
        }
      }
    }
  }

  const calculatedLineTotal = Number(
    (
      lineItems.reduce((sum, li) => sum + Math.round(li.totalAmount * 100), 0) /
      100
    ).toFixed(2)
  );

  const totalsMatch =
    lineItems.length > 0 && grandTotal.value !== null
      ? Math.abs(grandTotal.value - calculatedLineTotal) <= 1
      : null;

  return {
    poNumber,
    poDate,
    vendorName,
    vendorAddress,
    gstin,
    subtotal,
    taxAmount,
    grandTotal,
    lineItems,
    calculatedLineTotal,
    totalsMatch,
  };
}

function matchGroup(match: RegExpMatchArray, idx: number): number {
  return match[idx] ? idx : 0;
}
