import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import {
  runPOValidationAndReconciliation,
  type POValidationInput,
} from "../src/lib/po-reconciliation";

describe("Unit: Mathematical Validation & PDF-to-PO Reconciliation Engine", () => {
  const basePO: POValidationInput = {
    poNumber: "PO-2026-100",
    poDate: "2026-11-28",
    vendorName: "ABC Industries",
    vendorAddress: "Plot 14, Pune",
    vendorGstin: "27AAKCP1234F1Z5",
    subtotal: 10000,
    taxRate: 18,
    taxAmount: 1800,
    documentTotal: 11800,
    lineItems: [
      { sku: "MC-001", description: "Body Wash 200ml", quantity: 50, unitPrice: 120, totalAmount: 6000 },
      { sku: "HY-203", description: "Sunscreen SPF50", quantity: 20, unitPrice: 200, totalAmount: 4000 },
    ],
  };

  const matchingPdfDoc = {
    id: "doc_match_1",
    extractionStatus: "COMPLETED",
    structuredData: {
      poNumber: { value: "PO-2026-100", confidence: 0.95, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      poDate: { value: "2026-11-28", confidence: 0.92, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      vendorName: { value: "ABC Industries", confidence: 0.9, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      vendorAddress: { value: "Plot 14, Pune", confidence: 0.8, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      gstin: { value: "27AAKCP1234F1Z5", confidence: 0.96, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      subtotal: { value: 10000, confidence: 0.9, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      taxAmount: { value: 1800, confidence: 0.9, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      grandTotal: { value: 11800, confidence: 0.95, sourcePage: 1, extractionMethod: "TEXT_LAYER" },
      lineItems: [
        { sku: "MC-001", description: "Body Wash 200ml", quantity: 50, unitPrice: 120, totalAmount: 6000 },
        { sku: "HY-203", description: "Sunscreen SPF50", quantity: 20, unitPrice: 200, totalAmount: 4000 },
      ],
    },
  };

  test("returns PASS for exact math and exact PDF reconciliation", () => {
    const report = runPOValidationAndReconciliation(basePO, matchingPdfDoc);
    assert.equal(report.overallStatus, "PASS");
    assert.equal(report.mathStatus, "PASS");
    assert.equal(report.reconciliationStatus, "PASS");
    assert.equal(report.criticalCount, 0);
    assert.equal(report.warningCount, 0);
  });

  test("flags quantity × unit price mismatch as FAIL", () => {
    const badLine = {
      ...basePO,
      lineItems: [
        { sku: "MC-001", description: "Body Wash 200ml", quantity: 50, unitPrice: 120, totalAmount: 5500 },
        basePO.lineItems[1],
      ],
    };
    const report = runPOValidationAndReconciliation(badLine, null);
    assert.equal(report.overallStatus, "FAIL");
    assert.ok(report.discrepancies.some((d) => d.code === "LINE_MATH_MISMATCH"));
  });

  test("flags GST calculation error as FAIL", () => {
    const badGst = {
      ...basePO,
      taxRate: 18,
      taxAmount: 1500, // should be 1800
      documentTotal: 11500,
    };
    const report = runPOValidationAndReconciliation(badGst, null);
    assert.equal(report.overallStatus, "FAIL");
    assert.ok(report.discrepancies.some((d) => d.code === "GST_CALCULATION_MISMATCH"));
  });

  test("flags subtotal + tax != grand total as FAIL", () => {
    const badGrand = { ...basePO, documentTotal: 12500 };
    const report = runPOValidationAndReconciliation(badGrand, null);
    assert.equal(report.overallStatus, "FAIL");
    assert.ok(report.discrepancies.some((d) => d.code === "GRAND_TOTAL_MISMATCH"));
  });

  test("allows small rounding difference within tolerance as WARNING (not FAIL)", () => {
    const roundedPO = { ...basePO, documentTotal: 11800.4 }; // ₹0.40 diff <= ₹1.00 tolerance
    const report = runPOValidationAndReconciliation(roundedPO, null, { tolerancePaise: 100 });
    assert.equal(report.overallStatus, "WARNING");
    assert.equal(report.criticalCount, 0);
    assert.ok(report.discrepancies.some((d) => d.code === "GRAND_TOTAL_ROUNDING_DIFF"));
  });

  test("detects duplicate SKU line items and missing PDF line items", () => {
    const dupAndMissing: POValidationInput = {
      ...basePO,
      subtotal: 12000,
      taxAmount: 2160,
      documentTotal: 14160,
      lineItems: [
        { sku: "MC-001", description: "Body Wash 200ml", quantity: 50, unitPrice: 120, totalAmount: 6000 },
        { sku: "MC-001", description: "Body Wash 200ml", quantity: 50, unitPrice: 120, totalAmount: 6000 },
      ],
    };
    const report = runPOValidationAndReconciliation(dupAndMissing, matchingPdfDoc);
    assert.equal(report.overallStatus, "FAIL");
    assert.ok(report.discrepancies.some((d) => d.code === "DUPLICATE_LINE_ITEM"));
    assert.ok(report.discrepancies.some((d) => d.code === "MISSING_PDF_LINE_ITEM"));
  });

  test("detects PDF quantity and unit price mismatches as FAIL", () => {
    const wrongQtyPrice: POValidationInput = {
      ...basePO,
      subtotal: 11000,
      taxAmount: 1980,
      documentTotal: 12980,
      lineItems: [
        { sku: "MC-001", description: "Body Wash 200ml", quantity: 55, unitPrice: 120, totalAmount: 6600 },
        { sku: "HY-203", description: "Sunscreen SPF50", quantity: 20, unitPrice: 220, totalAmount: 4400 },
      ],
    };
    const report = runPOValidationAndReconciliation(wrongQtyPrice, matchingPdfDoc);
    assert.equal(report.overallStatus, "FAIL");
    assert.ok(report.discrepancies.some((d) => d.code === "PDF_LINE_QTY_MISMATCH"));
    assert.ok(report.discrepancies.some((d) => d.code === "PDF_LINE_PRICE_MISMATCH"));
  });

  test("handles malformed extraction JSON gracefully as WARNING without throwing", () => {
    const malformedDoc = {
      id: "doc_bad",
      extractionStatus: "COMPLETED",
      structuredData: { lineItems: "not-an-array" },
    };
    const report = runPOValidationAndReconciliation(basePO, malformedDoc);
    assert.equal(report.overallStatus, "WARNING");
    assert.equal(report.criticalCount, 0);
    assert.ok(report.discrepancies.some((d) => d.code === "MALFORMED_EXTRACTION_DATA"));
  });
});

describe("Integration: Validation API, Submission Blocking, Manual Correction & Revalidation History", () => {
  const PORT = 3095;
  const BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "DevPass@123!";
  const RUN_ID = `RECON-${Date.now()}`;

  let server: ChildProcess;
  const prisma = new PrismaClient();
  const createdPOIds: string[] = [];

  async function loginAs(email: string): Promise<string> {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: DEV_PASSWORD }),
    });
    assert.equal(res.status, 200);
    const setCookie = res.headers.get("set-cookie") || "";
    const match = setCookie.match(/mcaffeine_session=([^;]+)/);
    assert.ok(match);
    return `mcaffeine_session=${match[1]}`;
  }

  before(async () => {
    server = spawn(
      "node",
      ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const start = Date.now();
    while (Date.now() - start < 20000) {
      try {
        const res = await fetch(`${BASE}/api/health`);
        if (res.status === 200) break;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  });

  after(async () => {
    server?.kill("SIGTERM");
    if (createdPOIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { purchaseOrderId: { in: createdPOIds } },
      });
      await prisma.purchaseOrder.deleteMany({
        where: { id: { in: createdPOIds } },
      });
    }
    await prisma.$disconnect();
  });

  test("blocks submission on GST/total FAIL, logs manual correction, revalidates to PASS, and submits", async () => {
    const procCookie = await loginAs("procurement@mcaffeine.local");

    // 1. Create PO with mismatched GST & grand total
    const createRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "Reconciliation Vendor",
        subtotal: 10000,
        taxRate: 18,
        taxAmount: 1200, // wrong: should be 1800
        documentTotal: 15000, // wrong: should be 11800
        lineItems: [
          { sku: "MC-001", description: "Body Wash", quantity: 100, unitPrice: 100 },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const po = ((await createRes.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(po.id);

    // 2. Run explicit validation -> FAIL
    const val1Res = await fetch(`${BASE}/api/pos/${po.id}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({}),
    });
    assert.equal(val1Res.status, 200);
    const val1 = (await val1Res.json()) as {
      report: { overallStatus: string; criticalCount: number };
    };
    assert.equal(val1.report.overallStatus, "FAIL");
    assert.ok(val1.report.criticalCount >= 2);

    // 3. Submission MUST be blocked with 422 while FAIL
    const blockedSubmit = await fetch(`${BASE}/api/pos/${po.id}/submit`, {
      method: "POST",
      headers: { Cookie: procCookie },
    });
    assert.equal(blockedSubmit.status, 422);

    // 4. Manual correction via PATCH (fixes taxAmount=1800 & documentTotal=11800)
    const patchRes = await fetch(`${BASE}/api/pos/${po.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "Reconciliation Vendor",
        subtotal: 10000,
        taxRate: 18,
        taxAmount: 1800,
        documentTotal: 11800,
        lineItems: [
          { sku: "MC-001", description: "Body Wash", quantity: 100, unitPrice: 100 },
        ],
      }),
    });
    assert.equal(patchRes.status, 200);

    // 5. Revalidate -> PASS
    const val2Res = await fetch(`${BASE}/api/pos/${po.id}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({}),
    });
    assert.equal(val2Res.status, 200);
    const val2 = (await val2Res.json()) as {
      report: { overallStatus: string; criticalCount: number };
    };
    assert.equal(val2.report.overallStatus, "PASS");
    assert.equal(val2.report.criticalCount, 0);

    // 6. Submit now succeeds -> 200
    const submitOk = await fetch(`${BASE}/api/pos/${po.id}/submit`, {
      method: "POST",
      headers: { Cookie: procCookie },
    });
    assert.equal(submitOk.status, 200);

    // 7. Verify POValidationRun history & AuditLog entries in PostgreSQL
    const runs = await prisma.pOValidationRun.findMany({
      where: { purchaseOrderId: po.id },
    });
    assert.ok(runs.length >= 4, `Expected >=4 validation runs, got ${runs.length}`);

    const logs = await prisma.auditLog.findMany({
      where: { purchaseOrderId: po.id },
      select: { action: true },
    });
    const actions = new Set(logs.map((l) => l.action));
    for (const expected of [
      "PO_VALIDATED",
      "PO_VALIDATION_FAILED",
      "PO_MANUAL_CORRECTION",
      "PO_REVALIDATED",
      "PO_SUBMITTED",
    ]) {
      assert.ok(actions.has(expected), `Missing audit log action: ${expected}`);
    }
  });
});
