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

function parseQuantity(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isInteger(num) && num > 0 ? num : null;
}

/**
 * Parses DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, YYYY-MM-DD, "15 Nov 2026", "28-Nov-2026", etc. to ISO YYYY-MM-DD.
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

  // 15 Nov 2026 | 28-Nov-2026 | 28/Nov/2026 | 28 November, 2026
  const textDate = s.match(/^(\d{1,2})[-/.\s]+([A-Za-z]{3,9})[-/.,\s]+(\d{4})$/);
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
    /\b(PO-[A-Z0-9]{2,8}-\d{2,6})\b/i,
  ]);
  if (poNumMatch?.match[1]) {
    poNumber = {
      value: poNumMatch.match[1].trim(),
      confidence: Number((0.95 * confidenceScale).toFixed(2)),
      sourcePage: poNumMatch.page,
      extractionMethod: poNumMatch.method,
    };
  }

  // 2. PO Date (numeric DMY/YMD and named-month formats including 28-Nov-2026 and 15 Nov 2026)
  let poDate: ExtractedField<string> = emptyField(defaultMethod);
  const dateToken =
    "(\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}|\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.\\s]+[A-Za-z]{3,9}[-/.,\\s]+\\d{4})";
  const dateMatch = findFirstMatch(pages, [
    new RegExp(`(?:PO\\s*Date|Order\\s*Date|Date)\\s*[:#-]?\\s*${dateToken}`, "i"),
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
      .replace(/\s+(?:PO\s*Date|Order\s*Date|PO\s*Number|GSTIN).*$/i, "")
      .trim();
    if (rawLine.length >= 2) {
      vendorName = {
        value: rawLine,
        confidence: Number((0.88 * confidenceScale).toFixed(2)),
        sourcePage: vendorMatch.page,
        extractionMethod: vendorMatch.method,
      };
    }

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
            /^(?:SKU|Sr\.?|Item|GSTIN|PO\s*Number|Description|Delivery|Buyer|Payment)/i.test(next)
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
  } else {
    // Letterhead fallback: line immediately after "PURCHASE ORDER" (before address / GSTIN / PO Number)
    for (const p of pages) {
      const lines = p.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const poHeaderIdx = lines.findIndex((l) => /^PURCHASE\s+ORDER$/i.test(l));
      if (poHeaderIdx >= 0 && poHeaderIdx + 1 < lines.length) {
        const candidate = lines[poHeaderIdx + 1];
        if (
          candidate.length >= 2 &&
          !/^(?:PO\s*Number|Order\s*No|Date|GSTIN|Buyer|Delivery|SKU|#|Sr\.?|Order\s*Items)/i.test(
            candidate
          )
        ) {
          vendorName = {
            value: candidate,
            confidence: Number((0.82 * confidenceScale).toFixed(2)),
            sourcePage: p.page,
            extractionMethod: p.method,
          };

          const addrLines: string[] = [];
          for (let j = poHeaderIdx + 2; j < Math.min(poHeaderIdx + 4, lines.length); j++) {
            const next = lines[j];
            if (
              /^(?:GSTIN|PO\s*Number|Order\s*No|Date|Buyer|Delivery|SKU|#|Sr\.?|Order\s*Items)/i.test(
                next
              )
            ) {
              break;
            }
            addrLines.push(next);
          }
          if (addrLines.length > 0) {
            vendorAddress = {
              value: addrLines.join(", "),
              confidence: Number((0.74 * confidenceScale).toFixed(2)),
              sourcePage: p.page,
              extractionMethod: p.method,
            };
          }
          break;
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

  // 5. Subtotal, Tax (CGST + SGST, IGST, or generic Tax/GST), and Grand Total
  const amountPattern = `(?:₹|Rs\\.?|INR)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`;
  const rateSuffix = `(?:\\s*(?:@\\s*\\d+(?:\\.\\d+)?%?\\s*|\\(\\s*\\d+(?:\\.\\d+)?%?\\s*\\)))?`;

  let subtotal: ExtractedField<number> = emptyField(defaultMethod);
  const subMatch = findFirstMatch(pages, [
    new RegExp(`(?:Sub\\s*-?\\s*Total|Taxable\\s*Value)\\s*[:#-]?\\s*${amountPattern}`, "i"),
  ]);
  if (subMatch?.match[1]) {
    const val = parseCurrencyAmount(subMatch.match[1]);
    if (val !== null) {
      subtotal = {
        value: val,
        confidence: Number((0.9 * confidenceScale).toFixed(2)),
        sourcePage: subMatch.page,
        extractionMethod: subMatch.method,
      };
    }
  }

  // Tax extraction: handle separate CGST + SGST lines, IGST, or generic Tax/GST line
  // Anchored to line start (multiline) so tokens inside PO numbers like "PO-IGST-009" are never matched
  let taxAmount: ExtractedField<number> = emptyField(defaultMethod);
  const cgstMatch = findFirstMatch(pages, [
    new RegExp(`^\\s*CGST${rateSuffix}\\s*[:#-]?\\s*${amountPattern}`, "im"),
  ]);
  const sgstMatch = findFirstMatch(pages, [
    new RegExp(`^\\s*SGST${rateSuffix}\\s*[:#-]?\\s*${amountPattern}`, "im"),
  ]);
  const igstMatch = findFirstMatch(pages, [
    new RegExp(`^\\s*IGST${rateSuffix}\\s*[:#-]?\\s*${amountPattern}`, "im"),
  ]);

  const cgstVal = cgstMatch?.match[1] ? parseCurrencyAmount(cgstMatch.match[1]) : null;
  const sgstVal = sgstMatch?.match[1] ? parseCurrencyAmount(sgstMatch.match[1]) : null;
  const igstVal = igstMatch?.match[1] ? parseCurrencyAmount(igstMatch.match[1]) : null;

  if (cgstVal !== null || sgstVal !== null) {
    const totalTaxPaise =
      (cgstVal !== null ? Math.round(cgstVal * 100) : 0) +
      (sgstVal !== null ? Math.round(sgstVal * 100) : 0);
    const refMatch = cgstMatch ?? sgstMatch!;
    taxAmount = {
      value: Number((totalTaxPaise / 100).toFixed(2)),
      confidence: Number((0.92 * confidenceScale).toFixed(2)),
      sourcePage: refMatch.page,
      extractionMethod: refMatch.method,
    };
  } else if (igstVal !== null && igstMatch) {
    taxAmount = {
      value: igstVal,
      confidence: Number((0.92 * confidenceScale).toFixed(2)),
      sourcePage: igstMatch.page,
      extractionMethod: igstMatch.method,
    };
  } else {
    const genericTaxMatch = findFirstMatch(pages, [
      new RegExp(
        `(?:Total\\s*Tax|Tax\\s*Amount|CGST\\s*\\+\\s*SGST|\\bGST)${rateSuffix}\\s*[:#-]?\\s*${amountPattern}`,
        "i"
      ),
    ]);
    if (genericTaxMatch?.match[1]) {
      const val = parseCurrencyAmount(genericTaxMatch.match[1]);
      if (val !== null) {
        taxAmount = {
          value: val,
          confidence: Number((0.84 * confidenceScale).toFixed(2)),
          sourcePage: genericTaxMatch.page,
          extractionMethod: genericTaxMatch.method,
        };
      }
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

  // 6. Line Items
  // Supports:
  //   Pattern A: [Sr.] SKU Description Qty UnitPrice Amount   (e.g. MC-001 Body Wash 200ml 500 ₹120.00 ₹60,000.00)
  //   Pattern B: [Sr.] Description SKU Qty UnitPrice Amount   (e.g. 1 Packaging boxes PKG-BOX-001 1,000 25.00 25,000.00)
  //   Pattern C: Sr.   Description Qty UnitPrice Amount       (without SKU)
  const lineItems: ExtractedLineItem[] = [];
  const moneyToken = `(?:₹|Rs\\.?|INR)?\\s*([\\d,]+(?:\\.\\d{1,2})?)`;
  const qtyToken = `([\\d,]{1,10})`;
  const skuToken = `((?=[A-Z0-9-]*\\d)[A-Z]{2,8}(?:-[A-Z0-9]{1,8})+)`;

  const skuFirstRowRegex = new RegExp(
    `^(?:\\d+\\s+)?${skuToken}\\s+(.+?)\\s+${qtyToken}\\s+${moneyToken}\\s+${moneyToken}$`
  );
  const descThenSkuRowRegex = new RegExp(
    `^(?:\\d+\\s+)?([A-Za-z].+?)\\s+${skuToken}\\s+${qtyToken}\\s+${moneyToken}\\s+${moneyToken}$`
  );
  const srOnlyRowRegex = new RegExp(
    `^(\\d{1,3})\\s+([A-Za-z].+?)\\s+${qtyToken}\\s+${moneyToken}\\s+${moneyToken}$`
  );

  for (const p of pages) {
    const lines = p.text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim());
    for (const line of lines) {
      if (
        !line ||
        /^(?:PO\s*TOTAL|Grand\s*Total|Sub\s*-?\s*Total|CGST|SGST|IGST|Tax|SKU\s+Description|#\s+Description)/i.test(
          line
        )
      ) {
        continue;
      }

      const mSkuFirst = line.match(skuFirstRowRegex);
      if (mSkuFirst) {
        const [, sku, desc, qtyStr, unitStr, amtStr] = mSkuFirst;
        const quantity = parseQuantity(qtyStr);
        const unitPrice = parseCurrencyAmount(unitStr);
        const totalAmount = parseCurrencyAmount(amtStr);
        if (quantity && unitPrice !== null && unitPrice > 0 && totalAmount !== null) {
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

      const mDescSku = line.match(descThenSkuRowRegex);
      if (mDescSku) {
        const [, desc, sku, qtyStr, unitStr, amtStr] = mDescSku;
        const quantity = parseQuantity(qtyStr);
        const unitPrice = parseCurrencyAmount(unitStr);
        const totalAmount = parseCurrencyAmount(amtStr);
        if (quantity && unitPrice !== null && unitPrice > 0 && totalAmount !== null) {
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

      const mSr = line.match(srOnlyRowRegex);
      if (mSr) {
        const [, , desc, qtyStr, unitStr, amtStr] = mSr;
        const quantity = parseQuantity(qtyStr);
        const unitPrice = parseCurrencyAmount(unitStr);
        const totalAmount = parseCurrencyAmount(amtStr);
        if (quantity && unitPrice !== null && unitPrice > 0 && totalAmount !== null) {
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

  const expectedGrandTotal = calculatedLineTotal + (taxAmount.value ?? 0);
  const totalsMatch =
    lineItems.length > 0 && grandTotal.value !== null
      ? Math.abs(grandTotal.value - expectedGrandTotal) <= 1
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
