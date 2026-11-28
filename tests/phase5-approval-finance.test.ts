import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  getTestUserPassword,
  startTestServer,
  type TestServerHandle,
} from "./helpers/test-server";
import {
  getPermissionsForRole,
  hasPermission,
  isApproverRole,
  isCreatorRole,
} from "../src/lib/rbac";

describe("Unit: Assignment Role Matrix & Separation of Duties", () => {
  test("grants exact permissions for CREATOR, APPROVER, CREATOR_APPROVER, and ADMIN", () => {
    assert.equal(isCreatorRole("CREATOR"), true);
    assert.equal(isApproverRole("CREATOR"), false);
    assert.equal(hasPermission("CREATOR", "po:approve"), false);

    assert.equal(isCreatorRole("APPROVER"), false);
    assert.equal(isApproverRole("APPROVER"), true);
    assert.equal(hasPermission("APPROVER", "po:edit"), false);

    assert.equal(isCreatorRole("CREATOR_APPROVER"), true);
    assert.equal(isApproverRole("CREATOR_APPROVER"), true);
    assert.equal(hasPermission("CREATOR_APPROVER", "po:create"), true);
    assert.equal(hasPermission("CREATOR_APPROVER", "po:approve"), true);

    // Admin is system administration & audit only — never an automatic approver
    assert.equal(isApproverRole("ADMIN"), false);
    assert.equal(hasPermission("ADMIN", "po:approve"), false);
    assert.equal(hasPermission("ADMIN", "po:reject"), false);
    assert.ok(getPermissionsForRole("ADMIN").includes("audit:read"));
  });
});

describe("Integration: Single-Stage High-Value Approval, Notifications, Retired Finance Gate & Audit RBAC", () => {
  const PORT = 3094;
  let BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = getTestUserPassword();
  const RUN_ID = `P5-${Date.now()}`;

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
    assert.ok(match);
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
        where: { purchaseOrderId: { in: createdPOIds } },
      });
      await prisma.purchaseOrder.deleteMany({
        where: { id: { in: createdPOIds } },
      });
    }
    await prisma.$disconnect();
  });

  test("approves high-value PO in a single stage, blocks Admin approval, retires finance-review gate, and sends notifications", async () => {
    const adminCookie = await loginAs("admin@mcaffeine.local");
    const creator1Cookie = await loginAs("creator1@mcaffeine.local");
    const approver1Cookie = await loginAs("approver1@mcaffeine.local");
    const lead1Cookie = await loginAs("lead1@mcaffeine.local");

    // 1. Audit Logs RBAC: Creator, Approver, Lead -> 403; Admin -> 200
    for (const denied of [creator1Cookie, approver1Cookie, lead1Cookie]) {
      const r = await fetch(`${BASE}/api/audit-logs`, { headers: { Cookie: denied } });
      assert.equal(r.status, 403);
    }
    assert.equal(
      (await fetch(`${BASE}/api/audit-logs`, { headers: { Cookie: adminCookie } })).status,
      200
    );

    // 2. Creator1 creates high-value PO (₹2,36,000) — must still require ONLY ONE approval
    const poRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: creator1Cookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-HV`,
        poDate: "2026-11-28",
        vendorName: "Enterprise Packaging Ltd",
        vendorGstin: "27AAKCP1234F1Z5",
        subtotal: 200000,
        taxRate: 18,
        taxAmount: 36000,
        documentTotal: 236000,
        lineItems: [
          { sku: "PK-100", description: "Premium Glass Bottles", quantity: 1000, unitPrice: 200 },
        ],
      }),
    });
    assert.equal(poRes.status, 201);
    const po = ((await poRes.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(po.id);

    // 3. Submit high-value PO -> SUBMITTED
    const submitRes = await fetch(`${BASE}/api/pos/${po.id}/submit`, {
      method: "POST",
      headers: { Cookie: creator1Cookie },
    });
    assert.equal(submitRes.status, 200);
    const submitted = ((await submitRes.json()) as {
      purchaseOrder: { status: string };
    }).purchaseOrder;
    assert.equal(submitted.status, "SUBMITTED");

    // 4. Verify Approver1 received in-app notification on submit and can mark it read
    const approverNotifs = (await (
      await fetch(`${BASE}/api/notifications`, { headers: { Cookie: approver1Cookie } })
    ).json()) as { unreadCount: number; items: Array<{ id: string; purchaseOrderId: string }> };
    assert.ok(approverNotifs.unreadCount >= 1);
    const targetNotif = approverNotifs.items.find((n) => n.purchaseOrderId === po.id);
    assert.ok(targetNotif, "Expected Approver notification for submitted PO");

    const readRes = await fetch(`${BASE}/api/notifications`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: approver1Cookie },
      body: JSON.stringify({ id: targetNotif.id }),
    });
    assert.equal(readRes.status, 200);

    // 5. Separate finance-review approval stage is retired -> 410 Gone
    const retiredGate = await fetch(`${BASE}/api/pos/${po.id}/finance-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ decision: "VERIFIED", gstVerified: true }),
    });
    assert.equal(retiredGate.status, 410);

    // 6. Admin cannot approve merely because of Admin role -> 403
    assert.equal(
      (
        await fetch(`${BASE}/api/pos/${po.id}/approve`, {
          method: "POST",
          headers: { Cookie: adminCookie },
        })
      ).status,
      403
    );

    // 7. Single approval by Approver1 immediately finalizes PO -> APPROVED (no L2 step!)
    const approveRes = await fetch(`${BASE}/api/pos/${po.id}/approve`, {
      method: "POST",
      headers: { Cookie: approver1Cookie },
    });
    assert.equal(approveRes.status, 200);
    const approved = ((await approveRes.json()) as {
      purchaseOrder: { status: string };
    }).purchaseOrder;
    assert.equal(approved.status, "APPROVED");

    // 8. Verify Creator1 received approval notification & audit logs recorded PO_CREATED, PO_SUBMITTED, PO_APPROVED
    const creatorNotifs = (await (
      await fetch(`${BASE}/api/notifications`, { headers: { Cookie: creator1Cookie } })
    ).json()) as { items: Array<{ purchaseOrderId: string; type: string }> };
    const creatorTypes = new Set(
      creatorNotifs.items.filter((n) => n.purchaseOrderId === po.id).map((n) => n.type)
    );
    assert.ok(creatorTypes.has("PO_APPROVED_FINAL"));

    const logs = await prisma.auditLog.findMany({
      where: { purchaseOrderId: po.id },
      select: { action: true },
    });
    const actions = new Set(logs.map((l) => l.action));
    for (const expected of ["PO_CREATED", "PO_SUBMITTED", "PO_APPROVED"]) {
      assert.ok(actions.has(expected), `Missing audit log: ${expected}`);
    }
  });
});
