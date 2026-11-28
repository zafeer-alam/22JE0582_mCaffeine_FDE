import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  buildPOExportCsv,
  computePOAnalytics,
  escapeCsvCell,
  type AnalyticsPORecord,
} from "../src/lib/analytics";
import { checkRateLimit, resetRateLimiterForTests } from "../src/lib/rate-limit";
import { startTestServer, type TestServerHandle } from "./helpers/test-server";

describe("Unit: Analytics Calculations, CSV Sanitization & Rate Limiter", () => {
  test("computes counts, spend, monthly trends, vendor spend, turnaround, finance stats, and overdue POs", () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const records: AnalyticsPORecord[] = [
      {
        id: "1",
        poNumber: "PO-1",
        poDate: new Date("2026-10-15T00:00:00.000Z"),
        vendorName: "Vendor Alpha",
        documentTotal: 100000,
        status: "APPROVED",
        requiredApprovalLevels: 1,
        currentApprovalLevel: 1,
        financeStatus: "VERIFIED",
        gstVerified: true,
        submittedAt: new Date("2026-10-15T10:00:00.000Z"),
        decidedAt: new Date("2026-10-15T14:00:00.000Z"), // 4h turnaround
        createdAt: new Date("2026-10-15T09:00:00.000Z"),
      },
      {
        id: "2",
        poNumber: "PO-2",
        poDate: new Date("2026-11-10T00:00:00.000Z"),
        vendorName: "Vendor Beta",
        documentTotal: 200000,
        status: "APPROVED",
        requiredApprovalLevels: 2,
        currentApprovalLevel: 2,
        financeStatus: "VERIFIED",
        gstVerified: true,
        submittedAt: new Date("2026-11-10T08:00:00.000Z"),
        decidedAt: new Date("2026-11-10T20:00:00.000Z"), // 12h turnaround
        createdAt: new Date("2026-11-10T07:00:00.000Z"),
      },
      {
        id: "3",
        poNumber: "PO-3",
        poDate: new Date("2026-11-25T00:00:00.000Z"),
        vendorName: "Vendor Alpha",
        documentTotal: 50000,
        status: "SUBMITTED",
        requiredApprovalLevels: 1,
        currentApprovalLevel: 1,
        financeStatus: "PENDING",
        gstVerified: false,
        submittedAt: new Date("2026-11-26T12:00:00.000Z"), // 96h waiting -> overdue (>48h)
        decidedAt: null,
        createdAt: new Date("2026-11-25T10:00:00.000Z"),
      },
      {
        id: "4",
        poNumber: "PO-4",
        poDate: new Date("2026-11-28T00:00:00.000Z"),
        vendorName: "Vendor Gamma",
        documentTotal: 25000,
        status: "DRAFT",
        requiredApprovalLevels: 1,
        currentApprovalLevel: 0,
        financeStatus: "NOT_REQUIRED",
        gstVerified: false,
        submittedAt: null,
        decidedAt: null,
        createdAt: new Date("2026-11-28T10:00:00.000Z"),
      },
    ];

    const report = computePOAnalytics(records, { now, overdueThresholdHours: 48 });
    assert.equal(report.summary.total, 4);
    assert.equal(report.summary.draft, 1);
    assert.equal(report.summary.submitted, 1);
    assert.equal(report.summary.approved, 2);
    assert.equal(report.summary.totalApprovedValue, 300000);
    assert.equal(report.summary.averageApprovedValue, 150000);
    assert.equal(report.approvalTurnaround.sampleCount, 2);
    assert.equal(report.approvalTurnaround.averageHours, 8);
    assert.equal(report.approvalTurnaround.minHours, 4);
    assert.equal(report.approvalTurnaround.maxHours, 12);
    assert.equal(report.financeStats.verified, 2);
    assert.equal(report.financeStats.pending, 1);
    assert.equal(report.financeStats.gstVerifiedCount, 2);
    assert.equal(report.monthlyTrends.length, 2);
    assert.equal(report.vendorSpending[0].vendorName, "Vendor Beta");
    assert.equal(report.overdueApprovals.count, 1);
    assert.equal(report.overdueApprovals.items[0].poNumber, "PO-3");
  });

  test("neutralizes CSV formula injection and formats DD-MM-YYYY dates", () => {
    assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(escapeCsvCell("Vendor, Inc."), '"Vendor, Inc."');

    const csv = buildPOExportCsv([
      {
        poNumber: "PO-CSV-1",
        poDate: new Date("2026-11-28T00:00:00.000Z"),
        vendorName: "Safe Vendor",
        vendorGstin: "27AAKCP1234F1Z5",
        status: "APPROVED",
        requiredApprovalLevels: 1,
        currentApprovalLevel: 1,
        financeStatus: "VERIFIED",
        gstVerified: true,
        subtotal: 1000,
        taxAmount: 180,
        documentTotal: 1180,
        calculatedTotal: 1000,
        creatorName: "Procurement",
        deciderName: "Approver",
        createdAt: new Date("2026-11-28T10:00:00.000Z"),
      },
    ]);
    assert.ok(csv.includes("PO-CSV-1,28-11-2026,Safe Vendor"));
    assert.ok(csv.includes("1180.00"));
  });

  test("enforces sliding/fixed-window rate limit", () => {
    resetRateLimiterForTests();
    const r1 = checkRateLimit("test:ip1", 2, 60_000, 1000);
    const r2 = checkRateLimit("test:ip1", 2, 60_000, 1100);
    const r3 = checkRateLimit("test:ip1", 2, 60_000, 1200);
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);
    assert.ok(r3.retryAfterSeconds >= 1);
  });
});

describe("Integration: Role-Scoped Analytics, CSV/JSON Export Authorization & Security Headers", () => {
  const PORT = 3092;
  let BASE = `http://127.0.0.1:${PORT}`;
  const DEV_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "DevPass@123!";
  const RUN_ID = `P6-${Date.now()}`;

  let server: TestServerHandle | null = null;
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

  test("enforces analytics & export RBAC, date/status filters, CSV/JSON format, and security headers", async () => {
    // 1. Unauthenticated access -> 401
    assert.equal((await fetch(`${BASE}/api/analytics`)).status, 401);
    assert.equal((await fetch(`${BASE}/api/pos/export`)).status, 401);

    // Security headers check
    const homeRes = await fetch(`${BASE}/login`);
    assert.equal(homeRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(homeRes.headers.get("x-frame-options"), "SAMEORIGIN");

    const adminCookie = await loginAs("admin@mcaffeine.local");
    const procCookie = await loginAs("procurement@mcaffeine.local");
    const financeCookie = await loginAs("finance@mcaffeine.local");

    // 2. Create one PO as Procurement and one PO as Admin
    const procPoRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: procCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-PROC`,
        poDate: "2026-11-20",
        vendorName: "Proc Unique Vendor",
        documentTotal: 15000,
        lineItems: [{ sku: "P6-1", description: "Cartons", quantity: 100, unitPrice: 150 }],
      }),
    });
    assert.equal(procPoRes.status, 201);
    const procPo = ((await procPoRes.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(procPo.id);

    const adminPoRes = await fetch(`${BASE}/api/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        poNumber: `${RUN_ID}-ADMIN`,
        poDate: "2026-11-25",
        vendorName: "Admin Secret Vendor",
        documentTotal: 45000,
        lineItems: [{ sku: "P6-2", description: "Glass Jars", quantity: 300, unitPrice: 150 }],
      }),
    });
    assert.equal(adminPoRes.status, 201);
    const adminPo = ((await adminPoRes.json()) as { purchaseOrder: { id: string } }).purchaseOrder;
    createdPOIds.push(adminPo.id);

    // 3. Procurement CSV export must include ONLY their own PO (IDOR-safe: Admin's PO excluded)
    const procCsvRes = await fetch(
      `${BASE}/api/pos/export?format=csv&fromDate=2026-11-19&toDate=2026-11-26`,
      { headers: { Cookie: procCookie } }
    );
    assert.equal(procCsvRes.status, 200);
    assert.ok((procCsvRes.headers.get("content-type") || "").includes("text/csv"));
    assert.ok((procCsvRes.headers.get("content-disposition") || "").includes("attachment"));
    const procCsvText = await procCsvRes.text();
    assert.ok(procCsvText.includes(`${RUN_ID}-PROC`));
    assert.ok(!procCsvText.includes(`${RUN_ID}-ADMIN`), "Procurement must NOT export Admin's PO");

    // 4. Finance CSV export sees both POs and honors date filtering
    const finCsvRes = await fetch(
      `${BASE}/api/pos/export?format=csv&fromDate=2026-11-24&toDate=2026-11-26`,
      { headers: { Cookie: financeCookie } }
    );
    assert.equal(finCsvRes.status, 200);
    const finCsvText = await finCsvRes.text();
    assert.ok(finCsvText.includes(`${RUN_ID}-ADMIN`));
    assert.ok(!finCsvText.includes(`${RUN_ID}-PROC`), "Date filter must exclude 2026-11-20 PO");

    // 5. JSON report export
    const jsonExpRes = await fetch(
      `${BASE}/api/pos/export?format=json&status=DRAFT&vendor=Admin%20Secret`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(jsonExpRes.status, 200);
    const jsonExp = (await jsonExpRes.json()) as { rowCount: number; items: Array<{ poNumber: string }> };
    assert.ok(jsonExp.items.some((i) => i.poNumber === `${RUN_ID}-ADMIN`));

    // 6. Role-scoped Analytics API
    const procAnalyticsRes = await fetch(
      `${BASE}/api/analytics?fromDate=2026-11-19&toDate=2026-11-26`,
      { headers: { Cookie: procCookie } }
    );
    assert.equal(procAnalyticsRes.status, 200);
    const procAnalytics = (await procAnalyticsRes.json()) as {
      role: string;
      analytics: { summary: { total: number }; vendorSpending: Array<{ vendorName: string }> };
    };
    assert.equal(procAnalytics.role, "PROCUREMENT");
    assert.ok(
      !procAnalytics.analytics.vendorSpending.some((v) => v.vendorName === "Admin Secret Vendor"),
      "Procurement analytics must not leak Admin's vendor"
    );

    const adminAnalyticsRes = await fetch(
      `${BASE}/api/analytics?fromDate=2026-11-19&toDate=2026-11-26`,
      { headers: { Cookie: adminCookie } }
    );
    assert.equal(adminAnalyticsRes.status, 200);
    const adminAnalytics = (await adminAnalyticsRes.json()) as {
      analytics: { summary: { total: number } };
    };
    assert.ok(adminAnalytics.analytics.summary.total >= 2);
  });
});
