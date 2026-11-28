import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  calculateLineItems,
  createPOSchema,
  totalsMatchWithinTolerance,
  toPaise,
} from "../src/lib/po-validation";
import {
  getTestUserPassword,
  startTestServer,
  type TestServerHandle,
} from "./helpers/test-server";

describe("Unit: Decimal-Safe Line-Item Calculations & Validation", () => {
  test("computes line totals and grand total without floating-point drift", () => {
    const result = calculateLineItems([
      { sku: "MC-001", description: "Body Wash 200ml", quantity: 500, unitPrice: 120 },
      { sku: "MC-014", description: "Coffee Face Scrub 100g", quantity: 300, unitPrice: 95 },
      { sku: "HY-203", description: "Sunscreen SPF50 50ml", quantity: 200, unitPrice: 180 },
    ]);

    assert.equal(result.calculatedTotalPaise, 12450000);
    assert.equal(result.calculatedTotalDecimal, "124500.00");
    assert.equal(result.items[0].totalAmountDecimal, "60000.00");
    assert.equal(result.items[1].totalAmountDecimal, "28500.00");
    assert.equal(result.items[2].totalAmountDecimal, "36000.00");
  });

  test("handles fractional prices accurately in integer paise", () => {
    const result = calculateLineItems([
      { description: "Item A", quantity: 3, unitPrice: 0.1 },
      { description: "Item B", quantity: 3, unitPrice: 0.2 },
    ]);
    assert.equal(result.calculatedTotalPaise, 90);
    assert.equal(result.calculatedTotalDecimal, "0.90");
  });

  test("enforces ₹1.00 tolerance check", () => {
    assert.equal(totalsMatchWithinTolerance(toPaise(1000.0), toPaise(1001.0)), true);
    assert.equal(totalsMatchWithinTolerance(toPaise(1000.0), toPaise(1001.01)), false);
  });

  test("rejects negative quantity or price via Zod schema", () => {
    const bad = createPOSchema.safeParse({
      poNumber: "PO-BAD-1",
      poDate: "2026-11-28",
      vendorName: "Vendor",
      documentTotal: 100,
      lineItems: [{ description: "Bad", quantity: -5, unitPrice: 10 }],
    });
    assert.equal(bad.success, false);
  });
});

describe("Integration: Single-Stage PO Workflow, Assignment Roles, RBAC, Concurrency & Audit Logs", () => {
  const PORT = 3097;
  let BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = getTestUserPassword();
  const RUN_ID = `TEST-${Date.now()}`;

  let server: TestServerHandle | null = null;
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
    server = await startTestServer(PORT);
    BASE = server.baseUrl;
  });

  after(async () => {
    await server?.stop();
    if (createdPOIds.length > 0) {
      await prisma.notification.deleteMany({
        where: { purchaseOrderId: { in: createdPOIds } },
      });
      await prisma.auditLog.deleteMany({
        where: { entityId: { in: createdPOIds } },
      });
      await prisma.purchaseOrder.deleteMany({
        where: { id: { in: createdPOIds } },
      });
    }
    await prisma.$disconnect();
  });

  test("enforces all assignment workflow rules, 4 roles, self-approval block, admin non-approver, concurrency 409, and audit logs", async () => {
    const creator1Cookie = await loginAs("creator1@mcaffeine.local");
    const creator2Cookie = await loginAs("creator2@mcaffeine.local");
    const approver1Cookie = await loginAs("approver1@mcaffeine.local");
    const lead1Cookie = await loginAs("lead1@mcaffeine.local");
    const adminCookie = await loginAs("admin@mcaffeine.local");

    // 1. Unauthenticated request -> 401
    assert.equal((await fetch(`${BASE}/api/pos`)).status, 401);

    // 2. Non-creators (Approver, Admin) cannot create PO -> 403
    for (const cookie of [approver1Cookie, adminCookie]) {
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

    // 3. Creator1 creates PO-1 (DRAFT)
    const po1Res = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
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
    const po1 = ((await po1Res.json()) as {
      purchaseOrder: { id: string; status: string; calculatedTotal: number };
    }).purchaseOrder;
    createdPOIds.push(po1.id);
    assert.equal(po1.status, "DRAFT");
    assert.equal(po1.calculatedTotal, 124500);

    // 4. Duplicate PO number -> 409
    const dupRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: creator2Cookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "ABC Industries",
        documentTotal: 1000,
        lineItems: [{ description: "Item", quantity: 10, unitPrice: 100 }],
      }),
    });
    assert.equal(dupRes.status, 409);

    // 5. Creator2 cannot view or modify Creator1's PO -> 404
    assert.equal(
      (await fetch(`${BASE}/api/pos/${po1.id}`, { headers: { Cookie: creator2Cookie } })).status,
      404
    );
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: creator2Cookie },
          body: JSON.stringify({
            poNumber: `${RUN_ID}-001`,
            poDate: "2026-11-28",
            vendorName: "Hijacked",
            documentTotal: 124500,
            lineItems: [{ description: "Item", quantity: 1, unitPrice: 124500 }],
          }),
        })
      ).status,
      404
    );

    // Approver1 cannot see DRAFT POs created by others -> 404
    assert.equal(
      (await fetch(`${BASE}/api/pos/${po1.id}`, { headers: { Cookie: approver1Cookie } })).status,
      404
    );

    // 6. Creator1 edits DRAFT PO-1 -> 200
    const editRes = await fetch(`${BASE}/api/pos/${po1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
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

    // 7. Approver cannot approve a DRAFT PO -> 409
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}/approve`, {
          method: "POST",
          headers: { Cookie: approver1Cookie },
        })
      ).status,
      409
    );

    // 8. Creator1 submits PO-1 (DRAFT -> SUBMITTED)
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}/submit`, {
          method: "POST",
          headers: { Cookie: creator1Cookie },
        })
      ).status,
      200
    );

    // 9. Creator1 cannot edit or delete SUBMITTED PO -> 409; Approver1 cannot edit -> 403
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
          body: JSON.stringify({
            poNumber: `${RUN_ID}-001`,
            poDate: "2026-11-28",
            vendorName: "Tampered",
            documentTotal: 124500,
            lineItems: [{ description: "Item", quantity: 1, unitPrice: 124500 }],
          }),
        })
      ).status,
      409
    );
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: approver1Cookie },
          body: JSON.stringify({
            poNumber: `${RUN_ID}-001`,
            poDate: "2026-11-28",
            vendorName: "Approver Edit",
            documentTotal: 124500,
            lineItems: [{ description: "Item", quantity: 1, unitPrice: 124500 }],
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}`, {
          method: "DELETE",
          headers: { Cookie: creator1Cookie },
        })
      ).status,
      409
    );

    // 10. Creator1 & Admin cannot approve or reject -> 403
    for (const nonApprover of [creator1Cookie, creator2Cookie, adminCookie]) {
      assert.equal(
        (
          await fetch(`${BASE}/api/pos/${po1.id}/approve`, {
            method: "POST",
            headers: { Cookie: nonApprover },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${BASE}/api/pos/${po1.id}/reject`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: nonApprover },
            body: JSON.stringify({ reason: "Unauthorized rejection attempt" }),
          })
        ).status,
        403
      );
    }

    // 11. Rejection without reason -> 400
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}/reject`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: approver1Cookie },
          body: JSON.stringify({ reason: "  " }),
        })
      ).status,
      400
    );

    // 12. Valid rejection by Approver1 -> 200 (SUBMITTED -> REJECTED)
    const rejRes = await fetch(`${BASE}/api/pos/${po1.id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: approver1Cookie },
      body: JSON.stringify({ reason: "Please verify packaging SKU rate." }),
    });
    assert.equal(rejRes.status, 200);
    const rejectedPO = ((await rejRes.json()) as {
      purchaseOrder: { status: string; rejectionReason: string };
    }).purchaseOrder;
    assert.equal(rejectedPO.status, "REJECTED");
    assert.equal(rejectedPO.rejectionReason, "Please verify packaging SKU rate.");

    // 13. Creator1 edits REJECTED PO and resubmits (REJECTED -> SUBMITTED)
    const fixRes = await fetch(`${BASE}/api/pos/${po1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-001`,
        poDate: "2026-11-28",
        vendorName: "ABC Industries Pvt Ltd (Verified)",
        documentTotal: 124500,
        lineItems: [
          { sku: "MC-001", description: "Body Wash 200ml", quantity: 500, unitPrice: 120 },
          { sku: "MC-014", description: "Coffee Face Scrub", quantity: 300, unitPrice: 95 },
          { sku: "HY-203", description: "Sunscreen SPF50", quantity: 200, unitPrice: 180 },
        ],
      }),
    });
    assert.equal(fixRes.status, 200);

    const resubmitRes = await fetch(`${BASE}/api/pos/${po1.id}/submit`, {
      method: "POST",
      headers: { Cookie: creator1Cookie },
    });
    assert.equal(resubmitRes.status, 200);

    // 14. Concurrent approval test: Approver1 & Lead1 race -> exactly ONE 200 and ONE 409
    const [raceA, raceB] = await Promise.all([
      fetch(`${BASE}/api/pos/${po1.id}/approve`, {
        method: "POST",
        headers: { Cookie: approver1Cookie },
      }),
      fetch(`${BASE}/api/pos/${po1.id}/approve`, {
        method: "POST",
        headers: { Cookie: lead1Cookie },
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(
      raceStatuses,
      [200, 409],
      `Expected [200, 409], got ${JSON.stringify(raceStatuses)}`
    );

    // 15. APPROVED is final and locked: duplicate approve -> 409, reject -> 409, edit -> 409
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}/approve`, {
          method: "POST",
          headers: { Cookie: approver1Cookie },
        })
      ).status,
      409
    );
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}/reject`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: approver1Cookie },
          body: JSON.stringify({ reason: "Cannot reject approved PO" }),
        })
      ).status,
      409
    );
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po1.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
          body: JSON.stringify({
            poNumber: `${RUN_ID}-001`,
            poDate: "2026-11-28",
            vendorName: "Locked",
            documentTotal: 124500,
            lineItems: [{ description: "Item", quantity: 1, unitPrice: 124500 }],
          }),
        })
      ).status,
      409
    );

    // 16. Lead1 (Creator + Approver) creates & submits PO-2, then tries to approve/reject OWN PO -> 403!
    const po2Res = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: lead1Cookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-002`,
        poDate: "2026-11-28",
        vendorName: "Lead Vendor",
        documentTotal: 5000,
        lineItems: [{ description: "Cartons", quantity: 100, unitPrice: 50 }],
      }),
    });
    assert.equal(po2Res.status, 201);
    const po2 = ((await po2Res.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(po2.id);

    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po2.id}/submit`, {
          method: "POST",
          headers: { Cookie: lead1Cookie },
        })
      ).status,
      200
    );

    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po2.id}/approve`, {
          method: "POST",
          headers: { Cookie: lead1Cookie },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po2.id}/reject`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: lead1Cookie },
          body: JSON.stringify({ reason: "Self rejection should be blocked" }),
        })
      ).status,
      403
    );

    // Approver1 CAN approve Lead1's PO -> 200 (APPROVED in single step)
    const approveLeadPO = await fetch(`${BASE}/api/pos/${po2.id}/approve`, {
      method: "POST",
      headers: { Cookie: approver1Cookie },
    });
    assert.equal(approveLeadPO.status, 200);
    assert.equal(
      ((await approveLeadPO.json()) as { purchaseOrder: { status: string } }).purchaseOrder.status,
      "APPROVED"
    );

    // 17. Draft deletion test (Creator1 creates PO-3 and deletes it)
    const po3Res = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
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

    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po3.id}`, {
          method: "DELETE",
          headers: { Cookie: creator1Cookie },
        })
      ).status,
      200
    );

    // 18. Verify append-only audit log entries exist for all actions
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
      "PO_RESUBMITTED",
      "PO_APPROVED",
      "PO_DELETED",
    ]) {
      assert.ok(actions.has(expectedAction), `Missing audit log action: ${expectedAction}`);
    }
  });
});
