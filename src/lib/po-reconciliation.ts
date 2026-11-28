import type { ValidationStatus } from "@prisma/client";
import { paiseToDecimalString, toPaise } from "@/lib/po-validation";

export type DiscrepancyCategory = "MATH" | "RECONCILIATION" | "COMPLETENESS" | "DUPLICATE";

export interface ValidationDiscrepancy {
  code: string;
  category: DiscrepancyCategory;
  severity: "WARNING" | "FAIL";
  field: string;
  message: string;
  expected?: string | number | null;
  actual?: string | number | null;
}

export interface FieldComparison {
  field: string;
  label: string;
  enteredValue: string | number | null;
  extractedValue: string | number | null;
  status: ValidationStatus;
  note?: string;
}

export interface LineItemComparison {
  index: number;
  sku: string | null;
  description: string;
  enteredQty: number | null;
  extractedQty: number | null;
  enteredUnitPrice: number | null;
  extractedUnitPrice: number | null;
  enteredTotal: number | null;
  extractedTotal: number | null;
  status: ValidationStatus;
  issue?: string;
}

export interface ValidationReport {
  overallStatus: ValidationStatus;
  mathStatus: ValidationStatus;
  reconciliationStatus: ValidationStatus;
  toleranceRupees: number;
  criticalCount: number;
  warningCount: number;
  mathSummary: {
    lineCount: number;
    calculatedSubtotal: number;
    enteredSubtotal: number | null;
    enteredTaxRate: number | null;
    expectedTaxAmount: number | null;
    enteredTaxAmount: number | null;
    expectedGrandTotal: number;
    enteredGrandTotal: number;
  };
  fieldComparisons: FieldComparison[];
  lineItemComparisons: LineItemComparison[];
  discrepancies: ValidationDiscrepancy[];
  hasPdfDocument: boolean;
  documentId: string | null;
  validatedAt: string;
}

export interface POValidationInput {
  poNumber: string;
  poDate: string; // YYYY-MM-DD
  vendorName: string;
  vendorAddress?: string | null;
  vendorGstin?: string | null;
  subtotal?: number | null;
  taxAmount?: number | null;
  taxRate?: number | null;
  documentTotal: number;
  lineItems: Array<{
    sku?: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    totalAmount: number;
  }>;
}

export interface ExtractedDocumentInput {
  id: string;
  extractionStatus: string;
  structuredData: unknown;
}

interface SafeStructuredData {
  poNumber: string | null;
  poDate: string | null;
  vendorName: string | null;
  vendorAddress: string | null;
  gstin: string | null;
  subtotal: number | null;
  taxAmount: number | null;
  grandTotal: number | null;
  lineItems: Array<{
    sku: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    totalAmount: number;
  }>;
}

const DEFAULT_TOLERANCE_PAISE = 100; // ₹1.00

export function getDefaultTolerancePaise(): number {
  const raw = process.env.VALIDATION_TOLERANCE_PAISE;
  if (!raw) return DEFAULT_TOLERANCE_PAISE;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 10_000
    ? Math.floor(n)
    : DEFAULT_TOLERANCE_PAISE;
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function worstStatus(statuses: ValidationStatus[]): ValidationStatus {
  if (statuses.includes("FAIL")) return "FAIL";
  if (statuses.includes("WARNING")) return "WARNING";
  return "PASS";
}

function parseSafeStructuredData(
  raw: unknown
): { ok: true; data: SafeStructuredData } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Extracted structured data is missing or malformed." };
  }
  const obj = raw as Record<string, unknown>;

  const readStrField = (key: string): string | null => {
    const field = obj[key];
    if (!field || typeof field !== "object") return null;
    const val = (field as Record<string, unknown>).value;
    return typeof val === "string" && val.trim() ? val.trim() : null;
  };

  const readNumField = (key: string): number | null => {
    const field = obj[key];
    if (!field || typeof field !== "object") return null;
    const val = (field as Record<string, unknown>).value;
    return typeof val === "number" && Number.isFinite(val) ? val : null;
  };

  if ("lineItems" in obj && !Array.isArray(obj.lineItems)) {
    return { ok: false, error: "Extracted lineItems field is malformed (expected array)." };
  }

  const rawItems = Array.isArray(obj.lineItems) ? obj.lineItems : [];
  const lineItems: SafeStructuredData["lineItems"] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Malformed line item entry in extracted PDF data." };
    }
    const r = item as Record<string, unknown>;
    if (
      typeof r.description !== "string" ||
      typeof r.quantity !== "number" ||
      typeof r.unitPrice !== "number" ||
      typeof r.totalAmount !== "number"
    ) {
      return { ok: false, error: "Extracted line item is missing numeric or description fields." };
    }
    lineItems.push({
      sku: typeof r.sku === "string" && r.sku.trim() ? r.sku.trim() : null,
      description: r.description.trim(),
      quantity: r.quantity,
      unitPrice: r.unitPrice,
      totalAmount: r.totalAmount,
    });
  }

  return {
    ok: true,
    data: {
      poNumber: readStrField("poNumber"),
      poDate: readStrField("poDate"),
      vendorName: readStrField("vendorName"),
      vendorAddress: readStrField("vendorAddress"),
      gstin: readStrField("gstin"),
      subtotal: readNumField("subtotal"),
      taxAmount: readNumField("taxAmount"),
      grandTotal: readNumField("grandTotal"),
      lineItems,
    },
  };
}

/**
 * Runs complete server-side Mathematical Validation + PDF-to-PO Reconciliation.
 * Uses integer paise arithmetic with configurable rounding tolerance.
 */
export function runPOValidationAndReconciliation(
  po: POValidationInput,
  doc?: ExtractedDocumentInput | null,
  options?: { tolerancePaise?: number }
): ValidationReport {
  const tolerancePaise = options?.tolerancePaise ?? getDefaultTolerancePaise();
  const discrepancies: ValidationDiscrepancy[] = [];
  const mathStatuses: ValidationStatus[] = [];
  const reconStatuses: ValidationStatus[] = [];

  // ---------------------------------------------------------------------------
  // 1. Completeness & Required Fields
  // ---------------------------------------------------------------------------
  if (!po.poNumber?.trim()) {
    discrepancies.push({
      code: "MISSING_PO_NUMBER",
      category: "COMPLETENESS",
      severity: "FAIL",
      field: "poNumber",
      message: "PO number is required.",
    });
    mathStatuses.push("FAIL");
  }
  if (!po.poDate?.trim()) {
    discrepancies.push({
      code: "MISSING_PO_DATE",
      category: "COMPLETENESS",
      severity: "FAIL",
      field: "poDate",
      message: "PO date is required.",
    });
    mathStatuses.push("FAIL");
  }
  if (!po.vendorName?.trim()) {
    discrepancies.push({
      code: "MISSING_VENDOR_NAME",
      category: "COMPLETENESS",
      severity: "FAIL",
      field: "vendorName",
      message: "Vendor name is required.",
    });
    mathStatuses.push("FAIL");
  }
  if (po.lineItems.length === 0) {
    discrepancies.push({
      code: "NO_LINE_ITEMS",
      category: "COMPLETENESS",
      severity: "FAIL",
      field: "lineItems",
      message: "Line items not checked: at least one line item is required.",
    });
    mathStatuses.push("FAIL");
  }

  // ---------------------------------------------------------------------------
  // 2. Line-Item Math & Duplicate Detection
  // ---------------------------------------------------------------------------
  let calculatedSubtotalPaise = 0;
  const seenSkus = new Map<string, number>();
  const seenDescPrices = new Map<string, number>();

  po.lineItems.forEach((item, idx) => {
    const rowLabel = `lineItems[${idx}]`;
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      discrepancies.push({
        code: "INVALID_QUANTITY",
        category: "MATH",
        severity: "FAIL",
        field: `${rowLabel}.quantity`,
        message: `Row ${idx + 1} (${item.description}): quantity must be a positive integer.`,
        expected: "> 0",
        actual: item.quantity,
      });
      mathStatuses.push("FAIL");
    }

    if (!Number.isFinite(item.unitPrice) || item.unitPrice <= 0) {
      discrepancies.push({
        code: "INVALID_UNIT_PRICE",
        category: "MATH",
        severity: "FAIL",
        field: `${rowLabel}.unitPrice`,
        message: `Row ${idx + 1} (${item.description}): unit price must be positive.`,
        expected: "> 0",
        actual: item.unitPrice,
      });
      mathStatuses.push("FAIL");
    }

    const unitPaise = Number.isFinite(item.unitPrice) ? toPaise(item.unitPrice) : 0;
    const expectedLinePaise = Math.max(0, item.quantity) * unitPaise;
    const actualLinePaise = Number.isFinite(item.totalAmount) ? toPaise(item.totalAmount) : 0;
    const diffPaise = Math.abs(expectedLinePaise - actualLinePaise);

    if (diffPaise > tolerancePaise) {
      discrepancies.push({
        code: "LINE_MATH_MISMATCH",
        category: "MATH",
        severity: "FAIL",
        field: `${rowLabel}.totalAmount`,
        message: `Row ${idx + 1} (${item.description}): qty (${item.quantity}) × unit price (${paiseToDecimalString(unitPaise)}) = ${paiseToDecimalString(expectedLinePaise)}, but line total is ${paiseToDecimalString(actualLinePaise)}.`,
        expected: Number(paiseToDecimalString(expectedLinePaise)),
        actual: Number(paiseToDecimalString(actualLinePaise)),
      });
      mathStatuses.push("FAIL");
    } else if (diffPaise > 0) {
      discrepancies.push({
        code: "LINE_ROUNDING_DIFF",
        category: "MATH",
        severity: "WARNING",
        field: `${rowLabel}.totalAmount`,
        message: `Row ${idx + 1} (${item.description}): minor rounding difference of ₹${paiseToDecimalString(diffPaise)} within tolerance.`,
        expected: Number(paiseToDecimalString(expectedLinePaise)),
        actual: Number(paiseToDecimalString(actualLinePaise)),
      });
      mathStatuses.push("WARNING");
    }

    calculatedSubtotalPaise += actualLinePaise;

    // Duplicate SKU detection
    const normSku = normalizeText(item.sku);
    if (normSku) {
      if (seenSkus.has(normSku)) {
        discrepancies.push({
          code: "DUPLICATE_LINE_ITEM",
          category: "DUPLICATE",
          severity: "WARNING",
          field: `${rowLabel}.sku`,
          message: `Duplicate SKU "${item.sku}" found on rows ${(seenSkus.get(normSku) ?? 0) + 1} and ${idx + 1}.`,
        });
        mathStatuses.push("WARNING");
      } else {
        seenSkus.set(normSku, idx);
      }
    } else {
      const key = `${normalizeText(item.description)}|${unitPaise}`;
      if (seenDescPrices.has(key)) {
        discrepancies.push({
          code: "DUPLICATE_LINE_ITEM",
          category: "DUPLICATE",
          severity: "WARNING",
          field: `${rowLabel}.description`,
          message: `Duplicate item "${item.description}" with identical unit price on rows ${(seenDescPrices.get(key) ?? 0) + 1} and ${idx + 1}.`,
        });
        mathStatuses.push("WARNING");
      } else {
        seenDescPrices.set(key, idx);
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 3. Subtotal, GST / Tax & Grand Total Math
  // ---------------------------------------------------------------------------
  const enteredSubtotalPaise =
    po.subtotal !== null && po.subtotal !== undefined ? toPaise(po.subtotal) : null;

  if (enteredSubtotalPaise !== null) {
    const subDiff = Math.abs(calculatedSubtotalPaise - enteredSubtotalPaise);
    if (subDiff > tolerancePaise) {
      discrepancies.push({
        code: "SUBTOTAL_MISMATCH",
        category: "MATH",
        severity: "FAIL",
        field: "subtotal",
        message: `Sum of line items (₹${paiseToDecimalString(calculatedSubtotalPaise)}) does not match entered subtotal (₹${paiseToDecimalString(enteredSubtotalPaise)}).`,
        expected: Number(paiseToDecimalString(calculatedSubtotalPaise)),
        actual: Number(paiseToDecimalString(enteredSubtotalPaise)),
      });
      mathStatuses.push("FAIL");
    } else if (subDiff > 0) {
      discrepancies.push({
        code: "SUBTOTAL_ROUNDING_DIFF",
        category: "MATH",
        severity: "WARNING",
        field: "subtotal",
        message: `Subtotal rounding difference of ₹${paiseToDecimalString(subDiff)} is within tolerance.`,
        expected: Number(paiseToDecimalString(calculatedSubtotalPaise)),
        actual: Number(paiseToDecimalString(enteredSubtotalPaise)),
      });
      mathStatuses.push("WARNING");
    }
  }

  const effectiveSubtotalPaise = enteredSubtotalPaise ?? calculatedSubtotalPaise;
  const enteredTaxRate =
    po.taxRate !== null && po.taxRate !== undefined ? po.taxRate : null;
  const enteredTaxPaise =
    po.taxAmount !== null && po.taxAmount !== undefined ? toPaise(po.taxAmount) : null;

  let expectedTaxPaise: number | null = null;
  if (enteredTaxRate !== null) {
    if (enteredTaxRate < 0 || enteredTaxRate > 100) {
      discrepancies.push({
        code: "INVALID_GST_RATE",
        category: "MATH",
        severity: "FAIL",
        field: "taxRate",
        message: `GST/Tax rate (${enteredTaxRate}%) must be between 0% and 100%.`,
        expected: "0–100",
        actual: enteredTaxRate,
      });
      mathStatuses.push("FAIL");
    } else {
      expectedTaxPaise = Math.round((effectiveSubtotalPaise * enteredTaxRate) / 100);
      if (enteredTaxPaise !== null) {
        const taxDiff = Math.abs(expectedTaxPaise - enteredTaxPaise);
        if (taxDiff > tolerancePaise) {
          discrepancies.push({
            code: "GST_CALCULATION_MISMATCH",
            category: "MATH",
            severity: "FAIL",
            field: "taxAmount",
            message: `GST at ${enteredTaxRate}% on ₹${paiseToDecimalString(effectiveSubtotalPaise)} should be ₹${paiseToDecimalString(expectedTaxPaise)}, but entered tax is ₹${paiseToDecimalString(enteredTaxPaise)}.`,
            expected: Number(paiseToDecimalString(expectedTaxPaise)),
            actual: Number(paiseToDecimalString(enteredTaxPaise)),
          });
          mathStatuses.push("FAIL");
        } else if (taxDiff > 0) {
          discrepancies.push({
            code: "GST_ROUNDING_DIFF",
            category: "MATH",
            severity: "WARNING",
            field: "taxAmount",
            message: `GST rounding difference of ₹${paiseToDecimalString(taxDiff)} is within tolerance.`,
            expected: Number(paiseToDecimalString(expectedTaxPaise)),
            actual: Number(paiseToDecimalString(enteredTaxPaise)),
          });
          mathStatuses.push("WARNING");
        }
      }
    }
  } else if (enteredTaxPaise !== null && enteredTaxPaise < 0) {
    discrepancies.push({
      code: "INVALID_TAX_AMOUNT",
      category: "MATH",
      severity: "FAIL",
      field: "taxAmount",
      message: "Tax amount cannot be negative.",
      expected: ">= 0",
      actual: po.taxAmount,
    });
    mathStatuses.push("FAIL");
  }

  const effectiveTaxPaise = enteredTaxPaise ?? expectedTaxPaise ?? 0;
  const expectedGrandTotalPaise = calculatedSubtotalPaise + effectiveTaxPaise;
  const enteredGrandTotalPaise = toPaise(po.documentTotal);
  const grandDiff = Math.abs(expectedGrandTotalPaise - enteredGrandTotalPaise);

  if (grandDiff > tolerancePaise) {
    discrepancies.push({
      code: "GRAND_TOTAL_MISMATCH",
      category: "MATH",
      severity: "FAIL",
      field: "documentTotal",
      message: `Expected grand total ₹${paiseToDecimalString(expectedGrandTotalPaise)} (subtotal ₹${paiseToDecimalString(calculatedSubtotalPaise)} + tax ₹${paiseToDecimalString(effectiveTaxPaise)}) does not match entered document total ₹${paiseToDecimalString(enteredGrandTotalPaise)}.`,
      expected: Number(paiseToDecimalString(expectedGrandTotalPaise)),
      actual: Number(paiseToDecimalString(enteredGrandTotalPaise)),
    });
    mathStatuses.push("FAIL");
  } else if (grandDiff > 0) {
    discrepancies.push({
      code: "GRAND_TOTAL_ROUNDING_DIFF",
      category: "MATH",
      severity: "WARNING",
      field: "documentTotal",
      message: `Grand total rounding difference of ₹${paiseToDecimalString(grandDiff)} is within ₹${paiseToDecimalString(tolerancePaise)} tolerance.`,
      expected: Number(paiseToDecimalString(expectedGrandTotalPaise)),
      actual: Number(paiseToDecimalString(enteredGrandTotalPaise)),
    });
    mathStatuses.push("WARNING");
  }

  // ---------------------------------------------------------------------------
  // 4. PDF-to-PO Reconciliation
  // ---------------------------------------------------------------------------
  const fieldComparisons: FieldComparison[] = [];
  const lineItemComparisons: LineItemComparison[] = [];

  if (doc) {
    if (doc.extractionStatus === "UNREADABLE" || doc.extractionStatus === "FAILED") {
      discrepancies.push({
        code: "PDF_EXTRACTION_UNAVAILABLE",
        category: "RECONCILIATION",
        severity: "WARNING",
        field: "document",
        message: `Attached PDF could not be automatically extracted (${doc.extractionStatus}). Manual verification required.`,
      });
      reconStatuses.push("WARNING");
    } else {
      const parsedDoc = parseSafeStructuredData(doc.structuredData);
      if (!parsedDoc.ok) {
        discrepancies.push({
          code: "MALFORMED_EXTRACTION_DATA",
          category: "RECONCILIATION",
          severity: "WARNING",
          field: "document",
          message: parsedDoc.error,
        });
        reconStatuses.push("WARNING");
      } else {
        const ext = parsedDoc.data;

        const compareText = (
          field: string,
          label: string,
          entered: string | null | undefined,
          extracted: string | null,
          critical: boolean
        ) => {
          const entVal = entered?.trim() || null;
          if (!extracted && !entVal) {
            fieldComparisons.push({ field, label, enteredValue: null, extractedValue: null, status: "PASS" });
            return;
          }
          if (!extracted) {
            fieldComparisons.push({
              field,
              label,
              enteredValue: entVal,
              extractedValue: null,
              status: "PASS",
              note: "Not extracted from PDF",
            });
            return;
          }
          if (!entVal) {
            const sev: "WARNING" | "FAIL" = critical ? "FAIL" : "WARNING";
            fieldComparisons.push({
              field,
              label,
              enteredValue: null,
              extractedValue: extracted,
              status: sev,
              note: "Missing in entered PO",
            });
            discrepancies.push({
              code: `PDF_MISSING_${field.toUpperCase()}`,
              category: "RECONCILIATION",
              severity: sev,
              field,
              message: `${label} was extracted from PDF ("${extracted}") but is missing in entered PO.`,
              expected: extracted,
              actual: null,
            });
            reconStatuses.push(sev);
            return;
          }

          const matches = normalizeText(entVal) === normalizeText(extracted);
          if (matches) {
            fieldComparisons.push({
              field,
              label,
              enteredValue: entVal,
              extractedValue: extracted,
              status: "PASS",
            });
          } else {
            const sev: "WARNING" | "FAIL" = critical ? "FAIL" : "WARNING";
            fieldComparisons.push({
              field,
              label,
              enteredValue: entVal,
              extractedValue: extracted,
              status: sev,
              note: "Mismatch with PDF",
            });
            discrepancies.push({
              code: `PDF_MISMATCH_${field.toUpperCase()}`,
              category: "RECONCILIATION",
              severity: sev,
              field,
              message: `${label} mismatch: entered "${entVal}" vs PDF "${extracted}".`,
              expected: extracted,
              actual: entVal,
            });
            reconStatuses.push(sev);
          }
        };

        const compareMoney = (
          field: string,
          label: string,
          entered: number | null | undefined,
          extracted: number | null,
          critical: boolean
        ) => {
          if (extracted === null) {
            fieldComparisons.push({
              field,
              label,
              enteredValue: entered ?? null,
              extractedValue: null,
              status: "PASS",
              note: "Not extracted from PDF",
            });
            return;
          }
          if (entered === null || entered === undefined) {
            const sev: "WARNING" | "FAIL" = critical ? "FAIL" : "WARNING";
            fieldComparisons.push({
              field,
              label,
              enteredValue: null,
              extractedValue: extracted,
              status: sev,
              note: "Missing in entered PO",
            });
            discrepancies.push({
              code: `PDF_MISSING_${field.toUpperCase()}`,
              category: "RECONCILIATION",
              severity: sev,
              field,
              message: `${label} (${extracted}) found in PDF but not entered on PO.`,
              expected: extracted,
              actual: null,
            });
            reconStatuses.push(sev);
            return;
          }

          const diff = Math.abs(toPaise(entered) - toPaise(extracted));
          if (diff === 0) {
            fieldComparisons.push({
              field,
              label,
              enteredValue: entered,
              extractedValue: extracted,
              status: "PASS",
            });
          } else if (diff <= tolerancePaise) {
            fieldComparisons.push({
              field,
              label,
              enteredValue: entered,
              extractedValue: extracted,
              status: "WARNING",
              note: `Rounding diff ₹${paiseToDecimalString(diff)}`,
            });
            discrepancies.push({
              code: `PDF_ROUNDING_${field.toUpperCase()}`,
              category: "RECONCILIATION",
              severity: "WARNING",
              field,
              message: `${label} has minor rounding difference vs PDF (₹${paiseToDecimalString(diff)} within tolerance).`,
              expected: extracted,
              actual: entered,
            });
            reconStatuses.push("WARNING");
          } else {
            const sev: "WARNING" | "FAIL" = critical ? "FAIL" : "WARNING";
            fieldComparisons.push({
              field,
              label,
              enteredValue: entered,
              extractedValue: extracted,
              status: sev,
              note: "Mismatch with PDF",
            });
            discrepancies.push({
              code: `PDF_MISMATCH_${field.toUpperCase()}`,
              category: "RECONCILIATION",
              severity: sev,
              field,
              message: `${label} mismatch: entered ₹${entered.toFixed(2)} vs PDF ₹${extracted.toFixed(2)}.`,
              expected: extracted,
              actual: entered,
            });
            reconStatuses.push(sev);
          }
        };

        // Header & Totals comparisons
        compareText("poNumber", "PO Number", po.poNumber, ext.poNumber, true);
        compareText("poDate", "PO Date", po.poDate, ext.poDate, false);
        compareText("vendorName", "Vendor Name", po.vendorName, ext.vendorName, false);
        compareText("vendorAddress", "Vendor Address", po.vendorAddress, ext.vendorAddress, false);
        compareText("vendorGstin", "GSTIN", po.vendorGstin, ext.gstin, false);
        compareMoney("subtotal", "Subtotal", po.subtotal ?? Number(paiseToDecimalString(calculatedSubtotalPaise)), ext.subtotal, true);
        compareMoney("taxAmount", "Tax / GST", po.taxAmount, ext.taxAmount, true);
        compareMoney("documentTotal", "Grand Total", po.documentTotal, ext.grandTotal, true);

        // Line-item reconciliation (SKU first, then normalized description)
        if (ext.lineItems.length > 0) {
          const matchedExtractedIndices = new Set<number>();

          po.lineItems.forEach((ent, idx) => {
            const entSku = normalizeText(ent.sku);
            const entDesc = normalizeText(ent.description);

            let matchIdx = -1;
            if (entSku) {
              matchIdx = ext.lineItems.findIndex(
                (ex, i) => !matchedExtractedIndices.has(i) && normalizeText(ex.sku) === entSku
              );
            }
            if (matchIdx === -1) {
              matchIdx = ext.lineItems.findIndex(
                (ex, i) =>
                  !matchedExtractedIndices.has(i) &&
                  (normalizeText(ex.description) === entDesc ||
                    normalizeText(ex.description).includes(entDesc) ||
                    entDesc.includes(normalizeText(ex.description)))
              );
            }

            if (matchIdx === -1) {
              lineItemComparisons.push({
                index: idx,
                sku: ent.sku ?? null,
                description: ent.description,
                enteredQty: ent.quantity,
                extractedQty: null,
                enteredUnitPrice: ent.unitPrice,
                extractedUnitPrice: null,
                enteredTotal: ent.totalAmount,
                extractedTotal: null,
                status: "WARNING",
                issue: "Item present in PO but not found in extracted PDF",
              });
              discrepancies.push({
                code: "EXTRA_PO_LINE_ITEM",
                category: "RECONCILIATION",
                severity: "WARNING",
                field: `lineItems[${idx}]`,
                message: `Line item "${ent.description}" was not matched in the extracted PDF.`,
              });
              reconStatuses.push("WARNING");
              return;
            }

            matchedExtractedIndices.add(matchIdx);
            const ex = ext.lineItems[matchIdx];
            const issues: string[] = [];
            let rowStatus: ValidationStatus = "PASS";

            if (ent.quantity !== ex.quantity) {
              issues.push(`Qty ${ent.quantity} vs PDF ${ex.quantity}`);
              rowStatus = "FAIL";
              discrepancies.push({
                code: "PDF_LINE_QTY_MISMATCH",
                category: "RECONCILIATION",
                severity: "FAIL",
                field: `lineItems[${idx}].quantity`,
                message: `Row ${idx + 1} (${ent.description}): quantity ${ent.quantity} does not match PDF quantity ${ex.quantity}.`,
                expected: ex.quantity,
                actual: ent.quantity,
              });
              reconStatuses.push("FAIL");
            }

            const priceDiff = Math.abs(toPaise(ent.unitPrice) - toPaise(ex.unitPrice));
            if (priceDiff > tolerancePaise) {
              issues.push(`Unit price ₹${ent.unitPrice} vs PDF ₹${ex.unitPrice}`);
              rowStatus = "FAIL";
              discrepancies.push({
                code: "PDF_LINE_PRICE_MISMATCH",
                category: "RECONCILIATION",
                severity: "FAIL",
                field: `lineItems[${idx}].unitPrice`,
                message: `Row ${idx + 1} (${ent.description}): unit price ₹${ent.unitPrice} does not match PDF ₹${ex.unitPrice}.`,
                expected: ex.unitPrice,
                actual: ent.unitPrice,
              });
              reconStatuses.push("FAIL");
            } else if (priceDiff > 0 && rowStatus === "PASS") {
              issues.push(`Minor price rounding diff`);
              rowStatus = "WARNING";
              reconStatuses.push("WARNING");
            }

            lineItemComparisons.push({
              index: idx,
              sku: ent.sku ?? ex.sku,
              description: ent.description,
              enteredQty: ent.quantity,
              extractedQty: ex.quantity,
              enteredUnitPrice: ent.unitPrice,
              extractedUnitPrice: ex.unitPrice,
              enteredTotal: ent.totalAmount,
              extractedTotal: ex.totalAmount,
              status: rowStatus,
              ...(issues.length > 0 ? { issue: issues.join("; ") } : {}),
            });
          });

          // Detect missing items (present in PDF, missing from entered PO)
          ext.lineItems.forEach((ex, exIdx) => {
            if (!matchedExtractedIndices.has(exIdx)) {
              lineItemComparisons.push({
                index: lineItemComparisons.length,
                sku: ex.sku,
                description: ex.description,
                enteredQty: null,
                extractedQty: ex.quantity,
                enteredUnitPrice: null,
                extractedUnitPrice: ex.unitPrice,
                enteredTotal: null,
                extractedTotal: ex.totalAmount,
                status: "FAIL",
                issue: "Missing in entered PO (present in PDF)",
              });
              discrepancies.push({
                code: "MISSING_PDF_LINE_ITEM",
                category: "RECONCILIATION",
                severity: "FAIL",
                field: "lineItems",
                message: `PDF line item "${ex.description}" (${ex.sku ?? "no SKU"}, qty ${ex.quantity}) is missing from the entered PO.`,
                expected: ex.description,
                actual: null,
              });
              reconStatuses.push("FAIL");
            }
          });
        }
      }
    }
  }

  const mathStatus = worstStatus(mathStatuses);
  const reconciliationStatus = worstStatus(reconStatuses);
  const overallStatus = worstStatus([mathStatus, reconciliationStatus]);
  const criticalCount = discrepancies.filter((d) => d.severity === "FAIL").length;
  const warningCount = discrepancies.filter((d) => d.severity === "WARNING").length;

  return {
    overallStatus,
    mathStatus,
    reconciliationStatus,
    toleranceRupees: Number(paiseToDecimalString(tolerancePaise)),
    criticalCount,
    warningCount,
    mathSummary: {
      lineCount: po.lineItems.length,
      calculatedSubtotal: Number(paiseToDecimalString(calculatedSubtotalPaise)),
      enteredSubtotal:
        enteredSubtotalPaise !== null
          ? Number(paiseToDecimalString(enteredSubtotalPaise))
          : null,
      enteredTaxRate,
      expectedTaxAmount:
        expectedTaxPaise !== null
          ? Number(paiseToDecimalString(expectedTaxPaise))
          : null,
      enteredTaxAmount:
        enteredTaxPaise !== null
          ? Number(paiseToDecimalString(enteredTaxPaise))
          : null,
      expectedGrandTotal: Number(paiseToDecimalString(expectedGrandTotalPaise)),
      enteredGrandTotal: Number(paiseToDecimalString(enteredGrandTotalPaise)),
    },
    fieldComparisons,
    lineItemComparisons,
    discrepancies,
    hasPdfDocument: Boolean(doc),
    documentId: doc?.id ?? null,
    validatedAt: new Date().toISOString(),
  };
}
