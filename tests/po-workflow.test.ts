import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import {
  calculateLineItems,
  createPOSchema,
  paiseToDecimalString,
  toPaise,
  totalsMatchWithinTolerance,
} from "../src/lib/po-validation";

describe("Unit: Decimal-Safe Line-Item Calculations & Validation", () => {
  test("computes line totals and grand total without floating-point drift", () => {
    const res = calculateLineItems([
      { sku: "MC-001", description: "Body Wash 200ml", quantity: 500, unitPrice: 120.0 },
      { sku: "MC-014", description: "Coffee Face Scrub", quantity: 300, unitPrice: 95.0 },
      { sku: "HY-203", description: "Sunscreen SPF50", quantity: 200, unitPrice: 180.0 },
    ]);
    assert.equal(res.calculatedTotalPaise, 12450000);
    assert.equal(res.calculatedTotalDecimal, "124500.00");
    assert.equal(res.items[0].totalAmountDecimal, "60000.00");
    assert.equal(res.items[1].totalAmountDecimal, "28500.00");
    assert.equal(res.items[2].totalAmountDecimal, "36000.00");
  });

  test("handles fractional prices accurately in integer paise", () => {
    const res = calculateLineItems([
      { description: "Precision item", quantity: 3, unitPrice: 19.99 },
    ]);
    assert.equal(res.calculatedTotalPaise, 5997);
    assert.equal(paiseToDecimalString(res.calculatedTotalPaise), "59.97");
  });

  test("enforces ₹1.00 tolerance check", () => {
    assert.equal(totalsMatchWithinTolerance(toPaise(124500), toPaise(124500.5)), true);
    assert.equal(totalsMatchWithinTolerance(toPaise(142500), toPaise(124500)), false);
  });

  test("rejects negative quantity or price via Zod schema", () => {
    const bad = createPOSchema.safeParse({
      poNumber: "PO-BAD-1",
      poDate: "2026-11-28",
      vendorName: "Vendor",
      documentTotal: 100,
      lineItems: [{ description: "Bad", quantity: -2, unitPrice: 50 }],
    });
    assert.equal(bad.success, false);
  });
});

describe("Integration: Purchase Order CRUD, RBAC, State Machine, Concurrency & Audit Logs", () => {
  const PORT = 3097;
  const BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "DevPass@123!";
  const RUN_ID = `TEST-${Date.now()}`;

  let server: ChildProcess;
  const prisma = new PrismaClient();
  const createdPOIds: string[] = [];

  async function loginAs(email: string): Promise<string> {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: DEV_PASSWORD }),
    });
    assert.equal(res.status, 200, `Login failed for ${email}`);
    const setCookie = res.headers.get("set-cookie") || "";
    const match = setCookie.match(/mcaffeine_session=([^;]+)/);
    assert.ok(match, `Missing session cookie for ${email}`);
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
    // Clean up only the test records created during this run
    if (createdPOIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { entityId: { in: createdPOIds } },
      });
      await prisma.purchaseOrder.deleteMany({
        where: { id: { in: createdPOIds } },
      });
    }
    await prisma.$disconnect();
  });

  test("enforces full PO lifecycle, RBAC, IDOR, self-approval block, concurrency 409, and audit logs", async () => {
    const adminCookie = await loginAs("admin@mcaffeine.local");
    const procCookie = await loginAs("procurement@mcaffeine.local");
    const financeCookie = await loginAs("finance@mcaffeine.local");
    const approverCookie = await loginAs("approver@mcaffeine.local");

    // 1. Unauthenticated request -> 401
    const unauth = await fetch(`${BASE}/api/pos`);
    assert.equal(unauth.status, 401);

    // 2. Finance & Approver cannot create PO -> 403
    for (const cookie of [financeCookie, approverCookie]) {
      const r = await fetch(`${BASE}/api/pos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          poNumber: `${RUN_ID}-DENIED`,
          poDate: "2026-11-28",
          vendorName: "Denied Vendor",
          documentTotal: 1000,
          lineItems: [{ description: "Item", quantity: 10, unitPrice: 100 }],
        }),
      });
      assert.equal(r.status, 403);
    }

    // 3. Procurement creates PO-1 (DRAFT)
    const po1Res = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "ABC Industries",
        documentTotal: 124500,
        lineItems: [
          { sku: "MC-001", description: "Body Wash 200ml", quantity: 500, unitPrice: 120 },
          { sku: "MC-014", description: "Coffee Face Scrub", quantity: 300, unitPrice: 95 },
          { sku: "HY-203", description: "Sunscreen SPF50", quantity: 200, unitPrice: 180 },
        ],
      }),
    });
    assert.equal(po1Res.status, 201);
    const po1 = ((await po1Res.json()) as { purchaseOrder: { id: string; status: string; calculatedTotal: number } }).purchaseOrder;
    createdPOIds.push(po1.id);
    assert.equal(po1.status, "DRAFT");
    assert.equal(po1.calculatedTotal, 124500);

    // 4. Duplicate PO number -> 409
    const dupRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "ABC Industries",
        documentTotal: 1000,
        lineItems: [{ description: "Item", quantity: 10, unitPrice: 100 }],
      }),
    });
    assert.equal(dupRes.status, 409);

    // 5. Admin creates PO-2 (DRAFT) -> Procurement cannot see or edit Admin's PO (IDOR 404)
    const po2Res = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-002`,
        poDate: "2026-11-28",
        vendorName: "Admin Vendor",
        documentTotal: 5000,
        lineItems: [{ description: "Cartons", quantity: 100, unitPrice: 50 }],
      }),
    });
    assert.equal(po2Res.status, 201);
    const po2 = ((await po2Res.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(po2.id);

    const idorView = await fetch(`${BASE}/api/pos/${po2.id}`, {
      headers: { Cookie: procCookie },
    });
    assert.equal(idorView.status, 404);

    // Approver cannot see DRAFT POs created by others -> 404
    const approverDraftView = await fetch(`${BASE}/api/pos/${po1.id}`, {
      headers: { Cookie: approverCookie },
    });
    assert.equal(approverDraftView.status, 404);

    // 6. Procurement edits DRAFT PO-1
    const editRes = await fetch(`${BASE}/api/pos/${po1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "ABC Industries Pvt Ltd",
        documentTotal: 124500,
        lineItems: [
          { sku: "MC-001", description: "Body Wash 200ml", quantity: 500, unitPrice: 120 },
          { sku: "MC-014", description: "Coffee Face Scrub", quantity: 300, unitPrice: 95 },
          { sku: "HY-203", description: "Sunscreen SPF50", quantity: 200, unitPrice: 180 },
        ],
      }),
    });
    assert.equal(editRes.status, 200);

    // 7. Invalid state transition: Approve a DRAFT -> 409
    const approveDraft = await fetch(`${BASE}/api/pos/${po1.id}/approve`, {
      method: "POST",
      headers: { Cookie: approverCookie },
    });
    assert.equal(approveDraft.status, 409);

    // 8. Submit PO-1 (DRAFT -> SUBMITTED)
    const submit1 = await fetch(`${BASE}/api/pos/${po1.id}/submit`, {
      method: "POST",
      headers: { Cookie: procCookie },
    });
    assert.equal(submit1.status, 200);

    // 9. Editing a SUBMITTED PO must be blocked -> 409
    const editSubmitted = await fetch(`${BASE}/api/pos/${po1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "Tampered",
        documentTotal: 124500,
        lineItems: [{ description: "Item", quantity: 1, unitPrice: 124500 }],
      }),
    });
    assert.equal(editSubmitted.status, 409);

    // 10. Deleting a SUBMITTED PO must be blocked -> 409
    const delSubmitted = await fetch(`${BASE}/api/pos/${po1.id}`, {
      method: "DELETE",
      headers: { Cookie: procCookie },
    });
    assert.equal(delSubmitted.status, 409);

    // 11. Rejection without remarks -> 400
    const badReject = await fetch(`${BASE}/api/pos/${po1.id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: approverCookie },
      body: JSON.stringify({ reason: "  " }),
    });
    assert.equal(badReject.status, 400);

    // 12. Valid rejection -> 200 (SUBMITTED -> REJECTED)
    const goodReject = await fetch(`${BASE}/api/pos/${po1.id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: approverCookie },
      body: JSON.stringify({ reason: "Please verify packaging SKU rate." }),
    });
    assert.equal(goodReject.status, 200);

    // 13. Resubmit PO-1 (REJECTED -> SUBMITTED)
    const resubmit1 = await fetch(`${BASE}/api/pos/${po1.id}/submit`, {
      method: "POST",
      headers: { Cookie: procCookie },
    });
    assert.equal(resubmit1.status, 200);

    // 14. Concurrent approval test: 2 simultaneous approve requests -> exactly ONE 200 and ONE 409
    const [raceA, raceB] = await Promise.all([
      fetch(`${BASE}/api/pos/${po1.id}/approve`, {
        method: "POST",
        headers: { Cookie: approverCookie },
      }),
      fetch(`${BASE}/api/pos/${po1.id}/approve`, {
        method: "POST",
        headers: { Cookie: adminCookie },
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409], `Expected [200, 409], got ${JSON.stringify(raceStatuses)}`);

    // 15. Self-approval prevention: Admin submits PO-2, then Admin tries to approve own PO -> 403
    const submit2 = await fetch(`${BASE}/api/pos/${po2.id}/submit`, {
      method: "POST",
      headers: { Cookie: adminCookie },
    });
    assert.equal(submit2.status, 200);

    const selfApprove = await fetch(`${BASE}/api/pos/${po2.id}/approve`, {
      method: "POST",
      headers: { Cookie: adminCookie },
    });
    assert.equal(selfApprove.status, 403);

    // 16. Draft deletion test (create PO-3 and delete it)
    const po3Res = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-003`,
        poDate: "2026-11-28",
        vendorName: "Temp Vendor",
        documentTotal: 500,
        lineItems: [{ description: "Temp item", quantity: 5, unitPrice: 100 }],
      }),
    });
    assert.equal(po3Res.status, 201);
    const po3 = ((await po3Res.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(po3.id);

    const delDraft = await fetch(`${BASE}/api/pos/${po3.id}`, {
      method: "DELETE",
      headers: { Cookie: procCookie },
    });
    assert.equal(delDraft.status, 200);

    // 17. Verify audit log entries exist for all actions
    const logs = await prisma.auditLog.findMany({
      where: { entityId: { in: [po1.id, po3.id] } },
      select: { action: true },
    });
    const actions = new Set(logs.map((l) => l.action));
    for (const expectedAction of [
      "PO_CREATED",
      "PO_UPDATED",
      "PO_SUBMITTED",
      "PO_REJECTED",
      "PO_APPROVED",
      "PO_DELETED",
    ]) {
      assert.ok(actions.has(expectedAction), `Missing audit log action: ${expectedAction}`);
    }
  });
});
