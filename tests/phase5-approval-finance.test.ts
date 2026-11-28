import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { getRequiredApprovalLevels } from "../src/lib/approval-routing";

describe("Unit: Amount-Based Multi-Level Approval Routing", () => {
  test("routes standard POs (< ₹1,50,000) to single L1 approval", () => {
    const r = getRequiredApprovalLevels(124500, 150000);
    assert.equal(r.requiredLevels, 1);
    assert.equal(r.steps.length, 1);
    assert.equal(r.steps[0].requiredRole, "APPROVER");
  });

  test("routes high-value POs (>= ₹1,50,000) to sequential L1 + L2 approval", () => {
    const r = getRequiredApprovalLevels(250000, 150000);
    assert.equal(r.requiredLevels, 2);
    assert.equal(r.steps.length, 2);
    assert.equal(r.steps[0].level, 1);
    assert.equal(r.steps[0].requiredRole, "APPROVER");
    assert.equal(r.steps[1].level, 2);
    assert.equal(r.steps[1].requiredRole, "ADMIN");
  });
});

describe("Integration: Multi-Level Approval, Finance Review, Notifications & Audit API", () => {
  const PORT = 3094;
  const BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "DevPass@123!";
  const RUN_ID = `P5-${Date.now()}`;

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

  test("enforces sequential L1 -> L2 approval, finance GST review, notifications, and audit RBAC", async () => {
    const adminCookie = await loginAs("admin@mcaffeine.local");
    const procCookie = await loginAs("procurement@mcaffeine.local");
    const financeCookie = await loginAs("finance@mcaffeine.local");
    const approverCookie = await loginAs("approver@mcaffeine.local");

    // 1. Audit Logs RBAC: Procurement & Approver -> 403, Finance & Admin -> 200
    for (const denied of [procCookie, approverCookie]) {
      const r = await fetch(`${BASE}/api/audit-logs`, { headers: { Cookie: denied } });
      assert.equal(r.status, 403);
    }
    for (const allowed of [financeCookie, adminCookie]) {
      const r = await fetch(`${BASE}/api/audit-logs`, { headers: { Cookie: allowed } });
      assert.equal(r.status, 200);
    }

    // 2. Create high-value PO (₹2,00,000 >= ₹1,50,000 threshold -> L1 + L2 required)
    const poRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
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

    // 3. Submit high-value PO -> requiredApprovalLevels=2, currentApprovalLevel=1, financeStatus=PENDING
    const submitRes = await fetch(`${BASE}/api/pos/${po.id}/submit`, {
      method: "POST",
      headers: { Cookie: procCookie },
    });
    assert.equal(submitRes.status, 200);
    const submitted = ((await submitRes.json()) as {
      purchaseOrder: {
        status: string;
        requiredApprovalLevels: number;
        currentApprovalLevel: number;
        financeStatus: string;
        approvalSteps: Array<{ level: number; status: string }>;
      };
    }).purchaseOrder;
    assert.equal(submitted.status, "SUBMITTED");
    assert.equal(submitted.requiredApprovalLevels, 2);
    assert.equal(submitted.currentApprovalLevel, 1);
    assert.equal(submitted.financeStatus, "PENDING");
    assert.equal(submitted.approvalSteps.length, 2);

    // 4. Verify Approver & Finance received in-app notifications on submit
    const approverNotifs = (await (
      await fetch(`${BASE}/api/notifications`, { headers: { Cookie: approverCookie } })
    ).json()) as { unreadCount: number; items: Array<{ id: string; purchaseOrderId: string }> };
    assert.ok(approverNotifs.unreadCount >= 1);
    const targetNotif = approverNotifs.items.find((n) => n.purchaseOrderId === po.id);
    assert.ok(targetNotif, "Expected Approver notification for submitted PO");

    // Mark notification as read
    const readRes = await fetch(`${BASE}/api/notifications`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: approverCookie },
      body: JSON.stringify({ id: targetNotif.id }),
    });
    assert.equal(readRes.status, 200);

    // 5. Finance Review RBAC: Procurement & Approver -> 403
    for (const denied of [procCookie, approverCookie]) {
      const r = await fetch(`${BASE}/api/pos/${po.id}/finance-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: denied },
        body: JSON.stringify({ decision: "VERIFIED", gstVerified: true }),
      });
      assert.equal(r.status, 403);
    }

    // Finance rejection without notes -> 400
    const badFinRej = await fetch(`${BASE}/api/pos/${po.id}/finance-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: financeCookie },
      body: JSON.stringify({ decision: "REJECTED", gstVerified: false, notes: "" }),
    });
    assert.equal(badFinRej.status, 400);

    // Finance verifies GST & financials -> 200
    const finVerify = await fetch(`${BASE}/api/pos/${po.id}/finance-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: financeCookie },
      body: JSON.stringify({
        decision: "VERIFIED",
        gstVerified: true,
        notes: "GST 18% verified against GSTIN.",
      }),
    });
    assert.equal(finVerify.status, 200);
    const finData = ((await finVerify.json()) as {
      purchaseOrder: { financeStatus: string; gstVerified: boolean };
    }).purchaseOrder;
    assert.equal(finData.financeStatus, "VERIFIED");
    assert.equal(finData.gstVerified, true);

    // 6. L1 Approval by Approver -> stays SUBMITTED, advances to currentApprovalLevel=2
    const l1Res = await fetch(`${BASE}/api/pos/${po.id}/approve`, {
      method: "POST",
      headers: { Cookie: approverCookie },
    });
    assert.equal(l1Res.status, 200);
    const afterL1 = ((await l1Res.json()) as {
      purchaseOrder: { status: string; currentApprovalLevel: number };
    }).purchaseOrder;
    assert.equal(afterL1.status, "SUBMITTED");
    assert.equal(afterL1.currentApprovalLevel, 2);

    // 7. Approver attempting L2 approval -> 403 (requires ADMIN)
    const approverL2 = await fetch(`${BASE}/api/pos/${po.id}/approve`, {
      method: "POST",
      headers: { Cookie: approverCookie },
    });
    assert.equal(approverL2.status, 403);

    // 8. Concurrent L2 Approval by Admin -> exactly ONE 200 and ONE 409
    const [l2a, l2b] = await Promise.all([
      fetch(`${BASE}/api/pos/${po.id}/approve`, {
        method: "POST",
        headers: { Cookie: adminCookie },
      }),
      fetch(`${BASE}/api/pos/${po.id}/approve`, {
        method: "POST",
        headers: { Cookie: adminCookie },
      }),
    ]);
    const l2Statuses = [l2a.status, l2b.status].sort((a, b) => a - b);
    assert.deepEqual(l2Statuses, [200, 409]);

    // 9. Verify Creator received final approval notification & audit logs recorded L1 + L2 + Finance
    const procNotifs = (await (
      await fetch(`${BASE}/api/notifications`, { headers: { Cookie: procCookie } })
    ).json()) as { items: Array<{ purchaseOrderId: string; type: string }> };
    const procTypes = new Set(
      procNotifs.items.filter((n) => n.purchaseOrderId === po.id).map((n) => n.type)
    );
    assert.ok(procTypes.has("FINANCE_VERIFIED"));
    assert.ok(procTypes.has("PO_APPROVED_L1"));
    assert.ok(procTypes.has("PO_APPROVED_FINAL"));

    const logs = await prisma.auditLog.findMany({
      where: { purchaseOrderId: po.id },
      select: { action: true },
    });
    const actions = new Set(logs.map((l) => l.action));
    for (const expected of [
      "PO_CREATED",
      "PO_SUBMITTED",
      "FINANCE_VERIFIED",
      "PO_APPROVED_L1",
      "PO_APPROVED",
    ]) {
      assert.ok(actions.has(expected), `Missing audit log: ${expected}`);
    }
  });
});
