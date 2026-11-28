import { z } from "zod";

/**
 * Converts a finite monetary amount (number or numeric string) into integer paise
 * to avoid IEEE-754 floating-point drift in financial calculations.
 */
export function toPaise(value: number | string): number {
  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num)) {
    throw new Error("Invalid monetary value.");
  }
  return Math.round(num * 100);
}

/**
 * Formats integer paise back to a canonical 2-decimal string suitable for Prisma Decimal(12, 2).
 */
export function paiseToDecimalString(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, "0");
  return `${sign}${rupees}.${rem}`;
}

export interface LineItemInput {
  sku?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface ComputedLineItem {
  sku: string | null;
  description: string;
  quantity: number;
  unitPriceDecimal: string;
  totalAmountDecimal: string;
  totalAmountPaise: number;
  sortOrder: number;
}

export interface LineItemCalculationResult {
  items: ComputedLineItem[];
  calculatedTotalPaise: number;
  calculatedTotalDecimal: string;
}

export function calculateLineItems(
  items: readonly LineItemInput[]
): LineItemCalculationResult {
  let calculatedTotalPaise = 0;
  const computed: ComputedLineItem[] = items.map((item, idx) => {
    const unitPricePaise = toPaise(item.unitPrice);
    const totalAmountPaise = item.quantity * unitPricePaise;
    calculatedTotalPaise += totalAmountPaise;
    return {
      sku: item.sku?.trim() || null,
      description: item.description.trim(),
      quantity: item.quantity,
      unitPriceDecimal: paiseToDecimalString(unitPricePaise),
      totalAmountDecimal: paiseToDecimalString(totalAmountPaise),
      totalAmountPaise,
      sortOrder: idx,
    };
  });

  return {
    items: computed,
    calculatedTotalPaise,
    calculatedTotalDecimal: paiseToDecimalString(calculatedTotalPaise),
  };
}

/**
 * Checks whether documentTotal matches calculatedTotal within ₹1.00 (100 paise) tolerance.
 */
export function totalsMatchWithinTolerance(
  documentTotalPaise: number,
  calculatedTotalPaise: number,
  tolerancePaise = 100
): boolean {
  return Math.abs(documentTotalPaise - calculatedTotalPaise) <= tolerancePaise;
}

export const lineItemSchema = z.object({
  sku: z.string().trim().max(64).optional().nullable(),
  description: z
    .string()
    .trim()
    .min(1, "Line item description is required.")
    .max(500, "Description is too long."),
  quantity: z
    .number({ error: "Quantity must be a number." })
    .int("Quantity must be a whole number.")
    .positive("Quantity must be greater than 0.")
    .max(1_000_000, "Quantity exceeds maximum limit."),
  unitPrice: z
    .number({ error: "Unit price must be a number." })
    .positive("Unit price must be greater than 0.")
    .max(999_999_999.99, "Unit price exceeds maximum limit."),
});

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const createPOSchema = z.object({
  poNumber: z
    .string()
    .trim()
    .min(2, "PO number is required.")
    .max(64, "PO number is too long."),
  poDate: z
    .string()
    .trim()
    .regex(isoDateRegex, "PO date must be in YYYY-MM-DD format.")
    .refine((val) => !Number.isNaN(Date.parse(`${val}T00:00:00.000Z`)), {
      message: "PO date is invalid.",
    }),
  vendorName: z
    .string()
    .trim()
    .min(2, "Vendor name is required.")
    .max(200, "Vendor name is too long."),
  vendorAddress: z.string().trim().max(500).optional().nullable(),
  vendorGstin: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable(),
  subtotal: z
    .number({ error: "Subtotal must be a number." })
    .nonnegative("Subtotal cannot be negative.")
    .max(9_999_999_999.99)
    .optional()
    .nullable(),
  taxRate: z
    .number({ error: "Tax rate must be a number." })
    .min(0, "Tax rate cannot be negative.")
    .max(100, "Tax rate cannot exceed 100%.")
    .optional()
    .nullable(),
  taxAmount: z
    .number({ error: "Tax amount must be a number." })
    .min(0, "Tax amount cannot be negative.")
    .max(9_999_999_999.99)
    .optional()
    .nullable(),
  documentTotal: z
    .number({ error: "Document total must be a number." })
    .positive("Document total must be greater than 0.")
    .max(9_999_999_999.99, "Document total exceeds maximum limit."),
  lineItems: z
    .array(lineItemSchema)
    .min(1, "At least one line item is required.")
    .max(200, "Too many line items."),
});

export const updatePOSchema = createPOSchema;

export const rejectPOSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Rejection reason is required (at least 3 characters).")
    .max(1000, "Rejection reason is too long."),
});

export const listPOQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  status: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]).optional(),
  search: z.string().trim().max(100).optional(),
  fromDate: z.string().regex(isoDateRegex).optional(),
  toDate: z.string().regex(isoDateRegex).optional(),
});

export function formatDisplayDate(isoDate: string | Date): string {
  const d = typeof isoDate === "string" ? new Date(isoDate) : isoDate;
  if (Number.isNaN(d.getTime())) return String(isoDate);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

export function formatINR(amount: number | string): string {
  const num = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(num)) return "₹0.00";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}
