# mCaffeine Purchase Order Workflow — PEP Brands FDE Assignment

- **Name:** Zafeer Alam
- **Admission Number:** `22JE0582`
- **Repository:** `https://github.com/zafeer-alam/22JE0582_mCaffeine_FDE`
- **Live URL:** `https://22-je-0582-m-caffeine-fde-ykge.vercel.app`
- **Health Check:** `/health` and `/api/health`

---

## 1. Test Logins (Section 3 Roles)

Seeded account passwords are supplied strictly via environment variables (`SEED_DEFAULT_PASSWORD` for local development or per-role `SEED_*_PASSWORD` variables in production; see `.env.example`). Evaluator credentials are shared out-of-band and are never hardcoded in source control.

| User | Email | Role | Purpose |
|---|---|---|---|
| `creator1` | `creator1@mcaffeine.local` | **Creator** (`CREATOR`) | Creates, uploads PDFs, edits (`DRAFT`/`REJECTED`), and submits own POs |
| `creator2` | `creator2@mcaffeine.local` | **Creator** (`CREATOR`) | Verifies strict creator isolation (cannot view or modify `creator1`'s POs) |
| `approver1` | `approver1@mcaffeine.local` | **Approver** (`APPROVER`) | Views all submitted/decided POs; approves or rejects with mandatory reason; cannot edit PO contents |
| `lead1` | `lead1@mcaffeine.local` | **Creator + Approver** (`CREATOR_APPROVER`) | Can create own POs and approve others' POs, but is strictly blocked (`403`) from approving/rejecting own POs |
| `admin` *(optional)* | `admin@mcaffeine.local` | **Admin** (`ADMIN`) | System oversight and audit log viewer only — **cannot** create, edit, approve, or reject POs (`403`) |

---

## 2. Implemented Scope & Part 1 PDF Levels

- **Core A (Complete):** Email/password auth (`bcryptjs` 12 rounds + `HttpOnly` HS256 JWT cookies), server-enforced RBAC, single-stage status flow (`DRAFT → SUBMITTED → APPROVED | REJECTED`, `REJECTED → SUBMITTED`), atomic approve (`WHERE id = ? AND status = 'SUBMITTED'`), mandatory rejection reason, and append-only `AuditLog` action history.
- **Core B (Complete):** Vercel public deployment, Neon PostgreSQL with DB-level `@unique` on `po_number`, private Supabase Storage (`uploads` bucket) with 5-minute signed URLs, `/health` + `/api/health`, structured JSON error logging (no stack traces sent to clients), `.env.example` with names only.
- **Part 1 — L1 & L2 (Complete):**
  - **L1:** Digital PDF upload (max 5 MB, `%PDF-` signature validation), native text-layer extraction via `unpdf`, header/vendor/date/GST/total extraction, server-side checks, editable review form, and persisted `extraction_method` (`TEXT_LAYER`, `OCR`, `MANUAL`).
  - **L2:** Line-item extraction (SKU, description, quantity, unit price, line total) rendered in an editable line-item table.
  - **Optional OCR Challenge (`sample_4_garbled.pdf`):** Implemented via `@napi-rs/canvas` page rendering + `tesseract.js` OCR fallback when native text is missing or garbled.
- **Additional Production Capabilities:** Role-scoped analytics (`/api/analytics`), filtered CSV/JSON exports (`/api/pos/export`) with formula-injection neutralization, in-app notifications, HTTP security headers, and rate limiting.

---

## 3. Running Locally

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (copy .env.example -> .env and fill values)
cp .env.example .env

# 3. Apply database migrations and seed the 4 assignment test users
npx prisma migrate deploy
npx prisma db seed

# 4. Run development server
npm run dev

# 5. Verify build and run full automated test suite (33 tests across 11 suites)
npx tsc --noEmit
npm run build
npm test
```

---

## 4. Architecture & Upload Request Journey

```mermaid
flowchart LR
  B["Browser (Next.js UI)"] -->|"POST /api/pos/upload (multipart PDF)"| API["Next.js Route Handler"]
  API -->|"1. Auth + RBAC + Ownership + %PDF- check"| S["Supabase Storage (Private Bucket)"]
  S -->|"2. Stored object key"| EX["PDF Extractor (L1 unpdf -> Quality Check -> L2 OCR)"]
  EX -->|"3. Parsed fields + line items"| DB["Neon PostgreSQL (Prisma)"]
  DB -->|"4. PODocument + AuditLog"| API
  API -->|"5. JSON result (or rollback storage on DB error)"| B
```

**Upload Request Journey (`POST /api/pos/upload`):**
1. **Browser** sends `multipart/form-data` (`purchaseOrderId`, PDF `file`, optional `enableOcr`) with the `HttpOnly` session cookie.
2. **Backend (`src/app/api/pos/upload/route.ts`)** verifies JWT auth (`401`), `po:edit` permission (`403`), PO ownership & `DRAFT`/`REJECTED` state (`404`/`409`), rate limit (`429`), and file size ≤ 5 MB + `%PDF-` magic bytes (`400`).
3. **Storage (`src/lib/storage.ts`)** uploads the PDF to a collision-resistant key in the private Supabase `uploads` bucket (never local disk).
4. **Extraction (`src/lib/pdf-extractor.ts` & `src/lib/po-structured-parser.ts`)** extracts text per page, runs readability checks, falls back to OCR if garbled/scanned and OCR is enabled, and parses header, GST, totals, and line items.
5. **Database (`Neon PostgreSQL`)** persists `PODocument`, updates `PurchaseOrder.pdfStorageKey` / `extractionMethod`, and appends a `PO_DOCUMENT_UPLOADED` row to `AuditLog`. If the DB write fails, the uploaded object is deleted from Supabase Storage so no orphan files remain.
6. **Response** returns `201 Created` with structured extraction data and confidence metadata; viewing the original PDF later calls `GET /api/pos/[id]/pdf`, which re-checks authorization and returns a 5-minute signed URL.

---

## 5. Readable vs. Unreadable PDFs & OCR Handling

- **Readability Heuristic (`src/lib/pdf-extractor.ts`):** After `unpdf` extracts raw text, `assessTextQuality()` evaluates non-whitespace length, printable ASCII ratio, alphanumeric/word token ratio, and presence of PO-relevant tokens. If text is empty (scanned image) or garbled (e.g., `sample_4_garbled.pdf` has printable ratio ~0.24), it is flagged `UNREADABLE` rather than populating the form with garbage.
- **OCR Fallback:** When `enableOcr` is enabled on an unreadable PDF, pages are rasterized via `pdfjs` + `@napi-rs/canvas` and read with `tesseract.js`. The resulting text passes through the exact same parser (`po-structured-parser.ts`) and server-side validation engine (`po-reconciliation.ts`).
- **Where OCR Fails:** Low-DPI photos, heavy skew/glare, handwritten edits, or complex merged cells can misread digits (`0`/`O`, `1`/`l`, decimal points). Therefore, OCR output always creates/updates a `DRAFT` and **must pass server-side line-math and PO-total checks before submission**.

---

## 6. Authorization Choices (`401` / `403` / `404`) & Code Locations

- **`401 Unauthorized`:** Missing, expired, or invalid session cookie/Bearer token, or inactive user (`src/lib/auth.ts`, `src/lib/rbac.ts#requireAuth`).
- **`403 Forbidden`:** Authenticated user lacks the required permission or violates separation of duties — e.g., non-Approver or `ADMIN` calling `/approve` or `/reject`, Approver trying to create/edit a PO, or any user (including `lead1`) trying to approve/reject their own PO.
- **`404 Not Found`:** Used when a `CREATOR` attempts to open, edit, delete, submit, or upload to another creator's PO, or when an `APPROVER` attempts to open a `DRAFT` PO. Returning `404` instead of `403` avoids leaking whether another user's PO ID exists (IDOR protection).
- **`409 Conflict`:** Invalid state transition (approving a `DRAFT`, editing a `SUBMITTED`/`APPROVED` PO, duplicate PO number `P2002`, or losing a concurrent approval race).

| Rule | Server-Side File |
|---|---|
| Session & DB-authoritative role lookup | `src/lib/auth.ts` (`getAuthenticatedUser`) |
| Role → Permission matrix & guards | `src/lib/rbac.ts` (`ROLE_PERMISSIONS`, `requirePermission`, `requireRole`) |
| List scoping, view/edit/delete ownership | `src/lib/po-auth.ts` (`getVisiblePOWhere`, `canViewPO`, `canEditPO`, `canDeletePO`) |
| Submit / Resubmit + server math checks | `src/app/api/pos/[id]/submit/route.ts` |
| Atomic Approve + self-approval block | `src/app/api/pos/[id]/approve/route.ts` |
| Atomic Reject + mandatory reason + self-block | `src/app/api/pos/[id]/reject/route.ts` |
| PDF upload & private signed URL access | `src/app/api/pos/upload/route.ts`, `src/app/api/pos/[id]/pdf/route.ts` |

---

## 7. Key Decisions, Libraries & Known Limitations

- **Stack & Libraries:** Next.js 15 (App Router, TypeScript), Tailwind CSS v4, Prisma 6 + Neon PostgreSQL, `@supabase/supabase-js`, `jose` (JWT), `bcryptjs`, `zod`, `unpdf`, `tesseract.js`, `@napi-rs/canvas`.
- **Starter Template:** None — initialized from scratch with Next.js App Router and Tailwind CSS v4.
- **AI Transcript:** Full unedited single-session AI transcript exported in [`ai-session/transcript.md`](./ai-session/transcript.md) (no separate inline autocomplete used outside the Antigravity session).
- **Money & Dates:** Money is stored as `Decimal(12, 2)` and computed in integer paise (`src/lib/po-validation.ts`) to eliminate floating-point drift; dates are stored as ISO `YYYY-MM-DD` and displayed as `DD-MM-YYYY`.
- **Known Limitations & Next Steps:**
  - Rate limiting (`src/lib/rate-limit.ts`) is process-local in-memory; multi-instance production deployments should move it to Redis/Upstash.
  - CSV/JSON export is capped at 2,000 rows per request; larger datasets should use background streaming exports.
  - Serverless OCR (`tesseract.js`) can approach free-tier execution timeouts on large multi-page scans; offloading OCR to a dedicated worker queue would improve reliability.
  - Neon free tier suspends compute after idle periods, so the first request after a pause may take a few seconds to wake up.
