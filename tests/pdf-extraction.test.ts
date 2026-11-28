import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import {
  buildStoragePath,
  deletePdfFromStorage,
  uploadPdfToStorage,
  validatePdfUpload,
} from "../src/lib/storage";
import {
  assessTextQuality,
  runPdfExtractionPipeline,
} from "../src/lib/pdf-extractor";
import {
  normalizeDateToISO,
  parseCurrencyAmount,
  parseStructuredPOData,
} from "../src/lib/po-structured-parser";

describe("Unit: PDF Validation, Storage Path Safety & Text Quality", () => {
  test("validates genuine PDF signature and rejects spoofed or invalid files", () => {
    const validBuf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    assert.equal(
      validatePdfUpload({
        filename: "invoice.pdf",
        mimeType: "application/pdf",
        buffer: validBuf,
      }).valid,
      true
    );

    // Invalid extension
    const badExt = validatePdfUpload({
      filename: "malware.exe",
      mimeType: "application/pdf",
      buffer: validBuf,
    });
    assert.equal(badExt.valid, false);
    assert.equal(badExt.httpStatus, 400);

    // Path traversal
    const traversal = validatePdfUpload({
      filename: "../../etc/passwd.pdf",
      mimeType: "application/pdf",
      buffer: validBuf,
    });
    assert.equal(traversal.valid, false);

    // Spoofed signature (not %PDF-)
    const fakePdf = validatePdfUpload({
      filename: "fake.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("<html>not a pdf</html>"),
    });
    assert.equal(fakePdf.valid, false);
    assert.equal(fakePdf.httpStatus, 400);

    // Oversized file -> 413
    const oversized = validatePdfUpload({
      filename: "huge.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(2048)]),
      maxBytes: 1024,
    });
    assert.equal(oversized.valid, false);
    assert.equal(oversized.httpStatus, 413);
  });

  test("generates collision-resistant storage paths scoped to purchaseOrderId", () => {
    const p1 = buildStoragePath("po_abc12345", "sample.pdf");
    const p2 = buildStoragePath("po_abc12345", "sample.pdf");
    assert.ok(p1.startsWith("pos/po_abc12345/"));
    assert.notEqual(p1, p2);
    assert.throws(() => buildStoragePath("../escape", "sample.pdf"));
  });

  test("detects empty and garbled text vs readable PO text", () => {
    assert.equal(assessTextQuality("").readable, false);
    assert.equal(assessTextQuality("xq#9!@^&*~+=§±¿¡¥£¢").readable, false);
    assert.equal(
      assessTextQuality(
        "PURCHASE ORDER\nPO Number: PO-2026-001\nPO Date: 15-11-2026\nVendor: ABC Industries\nPO TOTAL: ₹1,24,500.00"
      ).readable,
      true
    );
  });

  test("normalizes dates and Indian currency formats", () => {
    assert.equal(normalizeDateToISO("15-11-2026"), "2026-11-15");
    assert.equal(normalizeDateToISO("15/11/2026"), "2026-11-15");
    assert.equal(normalizeDateToISO("15 Nov 2026"), "2026-11-15");
    assert.equal(normalizeDateToISO("28-Nov-2026"), "2026-11-28");
    assert.equal(parseCurrencyAmount("₹1,24,500.00"), 124500);
    assert.equal(parseCurrencyAmount("Rs. 124500"), 124500);
    assert.equal(parseCurrencyAmount("INR 1,24,500"), 124500);
  });

  test("regression: parses PO-TEST-001 letterhead, 28-Nov-2026 date, CGST+SGST, and Description-SKU rows", () => {
    const text = [
      "PURCHASE ORDER",
      "ABC Packaging Solutions",
      "Unit 12, Industrial Estate, Pune, Maharashtra 411019",
      "GSTIN: 27AABCU9603R1ZX",
      "PO Number PO-TEST-001 PO Date 28-Nov-2026",
      "Buyer mCaffeine Procurement Currency INR",
      "Delivery To mCaffeine Warehouse, Pune Payment Terms Net 30 days",
      "Order Items",
      "# Description SKU Qty Unit Price Amount",
      "1 Packaging boxes PKG-BOX-001 1,000 25.00 25,000.00",
      "2 Product labels LBL-PRD-002 5,000 5.00 25,000.00",
      "Subtotal INR 50,000.00",
      "CGST (9%) INR 4,500.00",
      "SGST (9%) INR 4,500.00",
      "Grand Total INR 59,000.00",
    ].join("\n");

    const parsed = parseStructuredPOData(
      [{ page: 1, text, method: "TEXT_LAYER" }],
      "TEXT_LAYER"
    );

    assert.equal(parsed.vendorName.value, "ABC Packaging Solutions");
    assert.equal(parsed.vendorName.sourcePage, 1);
    assert.equal(parsed.vendorName.extractionMethod, "TEXT_LAYER");
    assert.ok(parsed.vendorName.confidence > 0);
    assert.equal(
      parsed.vendorAddress.value,
      "Unit 12, Industrial Estate, Pune, Maharashtra 411019"
    );
    assert.equal(parsed.poNumber.value, "PO-TEST-001");
    assert.equal(parsed.poDate.value, "2026-11-28");
    assert.equal(parsed.gstin.value, "27AABCU9603R1ZX");
    assert.equal(parsed.subtotal.value, 50000);
    assert.equal(parsed.taxAmount.value, 9000);
    assert.equal(parsed.grandTotal.value, 59000);
    assert.equal(parsed.lineItems.length, 2);
    assert.deepEqual(
      parsed.lineItems.map((li) => ({
        sku: li.sku,
        description: li.description,
        quantity: li.quantity,
        unitPrice: li.unitPrice,
        totalAmount: li.totalAmount,
      })),
      [
        {
          sku: "PKG-BOX-001",
          description: "Packaging boxes",
          quantity: 1000,
          unitPrice: 25,
          totalAmount: 25000,
        },
        {
          sku: "LBL-PRD-002",
          description: "Product labels",
          quantity: 5000,
          unitPrice: 5,
          totalAmount: 25000,
        },
      ]
    );
    assert.equal(parsed.calculatedLineTotal, 50000);
    assert.equal(parsed.totalsMatch, true);
  });

  test("regression: parses IGST tax format correctly", () => {
    const text = [
      "PURCHASE ORDER",
      "Vendor: InterState Plastics Pvt Ltd",
      "PO Number: PO-IGST-009 PO Date: 28/Nov/2026",
      "1 Bottles BTL-PET-01 2,000 10.00 20,000.00",
      "Subtotal: INR 20,000.00",
      "IGST (18%): INR 3,600.00",
      "Grand Total: INR 23,600.00",
    ].join("\n");

    const parsed = parseStructuredPOData(
      [{ page: 1, text, method: "TEXT_LAYER" }],
      "TEXT_LAYER"
    );
    assert.equal(parsed.vendorName.value, "InterState Plastics Pvt Ltd");
    assert.equal(parsed.poDate.value, "2026-11-28");
    assert.equal(parsed.subtotal.value, 20000);
    assert.equal(parsed.taxAmount.value, 3600);
    assert.equal(parsed.grandTotal.value, 23600);
    assert.equal(parsed.lineItems.length, 1);
    assert.equal(parsed.totalsMatch, true);
  });
});

describe("Extraction Pipeline: Real Sample PDFs (L1 Digital, Garbled Detection & L2 OCR)", () => {
  const sample1Path = path.resolve("FDE_Assignment/sample_1_digital.pdf");
  const sample2Path = path.resolve("FDE_Assignment/sample_2_mismatch.pdf");
  const sample4Path = path.resolve("FDE_Assignment/sample_4_garbled.pdf");

  test("L1 native extraction parses sample_1_digital.pdf accurately", async () => {
    if (!fs.existsSync(sample1Path)) return;
    const buf = fs.readFileSync(sample1Path);
    const res = await runPdfExtractionPipeline(buf, { enableOcrFallback: false });
    assert.equal(res.status, "COMPLETED");
    assert.equal(res.method, "TEXT_LAYER");
    assert.ok(res.pages.length >= 1);
    assert.equal(res.structuredData?.poNumber.value, "PO-2026-001");
    assert.equal(res.structuredData?.poDate.value, "2026-11-15");
    assert.equal(res.structuredData?.vendorName.value, "ABC Industries");
    assert.equal(res.structuredData?.gstin.value, "27AAKCP1234F1Z5");
    assert.equal(res.structuredData?.grandTotal.value, 254200);
    assert.equal(res.structuredData?.lineItems.length, 5);
    assert.equal(res.structuredData?.totalsMatch, true);
  });

  test("L1 native extraction detects math mismatch in sample_2_mismatch.pdf", async () => {
    if (!fs.existsSync(sample2Path)) return;
    const buf = fs.readFileSync(sample2Path);
    const res = await runPdfExtractionPipeline(buf, { enableOcrFallback: false });
    assert.equal(res.status, "COMPLETED");
    assert.equal(res.method, "TEXT_LAYER");
    assert.equal(res.structuredData?.grandTotal.value, 142500);
    assert.equal(res.structuredData?.calculatedLineTotal, 124500);
    assert.equal(res.structuredData?.totalsMatch, false);
  });

  test("detects garbled text layer in sample_4_garbled.pdf when OCR disabled", async () => {
    if (!fs.existsSync(sample4Path)) return;
    const buf = fs.readFileSync(sample4Path);
    const res = await runPdfExtractionPipeline(buf, { enableOcrFallback: false });
    assert.equal(res.status, "UNREADABLE");
    assert.equal(res.method, "MANUAL");
    assert.equal(res.structuredData, null);
  });

  test("L2 OCR fallback reads sample_4_garbled.pdf when OCR enabled", async () => {
    if (!fs.existsSync(sample4Path)) return;
    const buf = fs.readFileSync(sample4Path);
    const res = await runPdfExtractionPipeline(buf, {
      enableOcrFallback: true,
      maxOcrPages: 2,
    });
    assert.ok(
      res.status === "COMPLETED" || res.status === "PARTIAL",
      `Expected OCR COMPLETED/PARTIAL, got ${res.status} (${res.error})`
    );
    assert.equal(res.method, "OCR");
    assert.ok(res.extractedText.length > 30);
    assert.ok(res.pages.length >= 1);
  });

  test("handles corrupt/broken PDF buffer safely as FAILED", async () => {
    const broken = Buffer.from("%PDF-1.4\ncorrupted-binary-payload-not-valid");
    const res = await runPdfExtractionPipeline(broken, { enableOcrFallback: false });
    assert.ok(res.status === "FAILED" || res.status === "UNREADABLE");
    assert.ok(res.error);
  });
});

describe("Integration: PDF Upload, Private Supabase Storage, Signed URLs, Cleanup & RBAC", () => {
  const PORT = 3096;
  const BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "DevPass@123!";
  const RUN_ID = `PDFTEST-${Date.now()}`;

  let server: ChildProcess;
  const prisma = new PrismaClient();
  const createdPOIds: string[] = [];
  const uploadedStoragePaths: string[] = [];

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
    for (const sp of uploadedStoragePaths) {
      await deletePdfFromStorage(sp);
    }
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

  test("storage cleanup helper removes orphaned object from private Supabase bucket", async () => {
    const orphanPath = buildStoragePath("orphan_cleanup_test", "orphan.pdf");
    const validBuf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    await uploadPdfToStorage(orphanPath, validBuf);
    const deleted = await deletePdfFromStorage(orphanPath);
    assert.equal(deleted, true);
  });

  test("enforces upload validation, RBAC, IDOR, private signed URL, and audit log", async () => {
    const procCookie = await loginAs("procurement@mcaffeine.local");
    const adminCookie = await loginAs("admin@mcaffeine.local");
    const financeCookie = await loginAs("finance@mcaffeine.local");
    const approverCookie = await loginAs("approver@mcaffeine.local");

    // Create a DRAFT PO as Procurement
    const poRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "ABC Industries",
        documentTotal: 124500,
        lineItems: [{ description: "Body Wash", quantity: 500, unitPrice: 249 }],
      }),
    });
    assert.equal(poRes.status, 201);
    const po = ((await poRes.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(po.id);

    // Create a DRAFT PO as Admin (for cross-user IDOR check)
    const adminPoRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-002`,
        poDate: "2026-11-28",
        vendorName: "Admin Only Vendor",
        documentTotal: 1000,
        lineItems: [{ description: "Labels", quantity: 10, unitPrice: 100 }],
      }),
    });
    assert.equal(adminPoRes.status, 201);
    const adminPo = ((await adminPoRes.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(adminPo.id);

    const sample1Path = path.resolve("FDE_Assignment/sample_1_digital.pdf");
    const pdfBytes = fs.existsSync(sample1Path)
      ? fs.readFileSync(sample1Path)
      : Buffer.from("%PDF-1.4\nPO Number: PO-2026-001\n%%EOF");

    // 1. Unauthorized upload (Finance -> 403, Approver -> 403)
    for (const cookie of [financeCookie, approverCookie]) {
      const fd = new FormData();
      fd.append("purchaseOrderId", po.id);
      fd.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "sample_1.pdf");
      const r = await fetch(`${BASE}/api/pos/upload`, {
        method: "POST",
        headers: { Cookie: cookie },
        body: fd,
      });
      assert.equal(r.status, 403);
    }

    // 2. Cross-user upload (Procurement -> Admin's PO -> 404)
    {
      const fd = new FormData();
      fd.append("purchaseOrderId", adminPo.id);
      fd.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "sample_1.pdf");
      const r = await fetch(`${BASE}/api/pos/upload`, {
        method: "POST",
        headers: { Cookie: procCookie },
        body: fd,
      });
      assert.equal(r.status, 404);
    }

    // 3. Invalid PDF signature -> 400
    {
      const fd = new FormData();
      fd.append("purchaseOrderId", po.id);
      fd.append("file", new Blob([Buffer.from("not a pdf")], { type: "application/pdf" }), "spoof.pdf");
      const r = await fetch(`${BASE}/api/pos/upload`, {
        method: "POST",
        headers: { Cookie: procCookie },
        body: fd,
      });
      assert.equal(r.status, 400);
    }

    // 4. Valid PDF upload by Procurement -> 201
    const uploadFd = new FormData();
    uploadFd.append("purchaseOrderId", po.id);
    uploadFd.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "sample_1_digital.pdf");
    const uploadRes = await fetch(`${BASE}/api/pos/upload`, {
      method: "POST",
      headers: { Cookie: procCookie },
      body: uploadFd,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as {
      document: { id: string; extractionStatus: string; extractionMethod: string };
    };
    assert.equal(uploaded.document.extractionStatus, "COMPLETED");
    assert.equal(uploaded.document.extractionMethod, "TEXT_LAYER");

    const dbDoc = await prisma.pODocument.findUnique({ where: { id: uploaded.document.id } });
    assert.ok(dbDoc?.storagePath);
    uploadedStoragePaths.push(dbDoc.storagePath);

    // 5. Signed URL generation for owner -> 200 & reachable
    const pdfViewRes = await fetch(
      `${BASE}/api/pos/${po.id}/pdf?documentId=${uploaded.document.id}`,
      { headers: { Cookie: procCookie } }
    );
    assert.equal(pdfViewRes.status, 200);
    const pdfViewJson = (await pdfViewRes.json()) as { signedUrl: string; expiresIn: number };
    assert.ok(pdfViewJson.signedUrl.includes("token="));
    assert.equal(pdfViewJson.expiresIn, 300);

    // Verify signed URL actually serves the PDF
    const signedFetch = await fetch(pdfViewJson.signedUrl);
    assert.equal(signedFetch.status, 200);

    // 6. Cross-user document access: Approver cannot view DRAFT PO PDF -> 404
    const approverPdfRes = await fetch(`${BASE}/api/pos/${po.id}/pdf`, {
      headers: { Cookie: approverCookie },
    });
    assert.equal(approverPdfRes.status, 404);

    // 7. AuditLog entry PO_DOCUMENT_UPLOADED exists
    const audit = await prisma.auditLog.findFirst({
      where: { purchaseOrderId: po.id, action: "PO_DOCUMENT_UPLOADED" },
    });
    assert.ok(audit, "Expected PO_DOCUMENT_UPLOADED audit log entry");
  });
});
