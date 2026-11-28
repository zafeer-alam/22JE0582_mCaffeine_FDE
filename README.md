# PEP Brands / mCaffeine — Technical Assignment Master Blueprint & Documentation

> **Candidate / Project Details**
> - **Candidate Name:** `[Your Full Name]`
> - **Admission Number / Candidate ID:** `[Your Admission Number]` *(e.g., 22JE0456)*
> - **Target Repository Name:** `<AdmissionNumber>_mCaffeine_FDE`
> - **Live Application URL:** `[https://your-deployment-url.vercel.app / render.com]`
> - **Submission Deadline:** November 28, 2026, 10:00 PM IST

---

## 📌 Executive Summary & Folder Analysis

The workspace `mcaffience` contains two distinct technical evaluation briefs for PEP Brands (mCaffeine & HYPHEN):

1. **Track 1: FDE Assignment (`PEP Brands FDE Technical Assignment.pdf`) — *Primary Track***
   - **Role:** Forward Deployed Engineer (FDE), Enterprise Engineering.
   - **Core Objective:** Build a production-ready, cloud-hosted internal Purchase Order (PO) workflow tool that replaces fragile spreadsheet and email processes.
   - **Key Pillars:** Multi-role server-enforced RBAC (Creator vs. Approver vs. Creator+Approver), strict state machine, automated digital PDF extraction (L1 header/totals, L2 line items), server-side mathematical validation, cloud database & object storage, audit action logs, and `/health` monitoring.
   - **Included Test Samples:**
     - `sample_1_digital.pdf`: Clean digital PO with line items (valid baseline).
     - `sample_2_mismatch.pdf`: Math mismatch (printed total ₹1,42,500 vs. computed ₹1,24,500, alternative date/label formats).
     - `sample_3_resent.pdf`: Duplicate PO check (`PO-2026-001` collision).
     - `sample_4_garbled.pdf`: Garbled text layer / scan challenge (tests unreadable detection & fallback to manual entry or OCR).

2. **Track 2: SWD Assignment (`SWD_Assignment.pdf`) — *Shopify Track***
   - **Role:** Shopify Web / Backend Developer.
   - **Pillars:** Reusable Liquid listing section (Part 1), Node.js GraphQL Admin API backend (Part 2), Centralized Multi-Store Activity & Audit Logging system with IST timestamps and actor attribution (Part 3).

*This repository is structured around the **FDE Track** (matching the workspace name and supplied sample test suite), while also accommodating modular components applicable to both briefs.*

---

## 🗺️ Implementation Plan & Step-by-Step Roadmap

> **Build Strategy (Marks-First):** Complete **Core A (25 marks)** and **Core B (20 marks)** first—together with the README and AI transcript, a rock-solid Core scores up to **85/100** even before PDF parsing. Then layer **Part 1 L1 (8 marks)** and **L2 (7 marks)** on top, followed by the optional OCR challenge if time permits.

### Recommended Free-Tier Stack (No Credit Card Required)
- **Framework:** Next.js (App Router, TypeScript) + Tailwind CSS (single full-stack codebase for UI + REST API routes).
- **Hosting:** Vercel or Render (free tier; deploy a "Hello World" in Phase 0).
- **Database:** PostgreSQL on **Neon** or **Supabase** via **Prisma ORM** (`Decimal` / integer paise for money, ISO `YYYY-MM-DD` for dates, DB-level `UNIQUE` constraint on `po_number`).
- **Object Storage:** **Supabase Storage** (private bucket + short-lived signed URLs for viewing original PDFs).
- **Authentication:** Custom email/username + password with `bcryptjs` hashing and signed `HttpOnly` JWT session cookies.
- **PDF Extraction:** `pdf-parse` / `pdfjs-dist` for text-layer extraction, with quality heuristics and optional `tesseract.js` OCR fallback.

### Target Repository Structure
```text
├── prisma/
│   ├── schema.prisma          # User, PurchaseOrder, POLineItem, ActionHistory models
│   └── seed.ts                # Seeds creator1, creator2, approver1, lead1 (+ optional sample POs)
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── health/route.ts                # GET /api/health (app + DB check)
│   │   │   ├── auth/login/route.ts            # POST /api/auth/login
│   │   │   ├── auth/logout/route.ts           # POST /api/auth/logout
│   │   │   ├── auth/me/route.ts               # GET /api/auth/me
│   │   │   ├── pos/route.ts                   # GET (role-scoped list), POST (create draft)
│   │   │   ├── pos/upload/route.ts            # POST (PDF upload -> storage -> L1/L2 parse -> draft)
│   │   │   ├── pos/[id]/route.ts              # GET (detail), PATCH (edit draft/rejected), DELETE (draft)
│   │   │   ├── pos/[id]/submit/route.ts       # POST (validate + DRAFT/REJECTED -> SUBMITTED)
│   │   │   ├── pos/[id]/approve/route.ts      # POST (atomic SUBMITTED -> APPROVED, actor != creator)
│   │   │   ├── pos/[id]/reject/route.ts       # POST (SUBMITTED -> REJECTED, non-empty reason)
│   │   │   └── pos/[id]/pdf/route.ts          # GET (authorized signed URL redirect/return)
│   │   ├── login/page.tsx                     # Login page
│   │   ├── dashboard/page.tsx                 # Role-aware PO list (My POs / Pending Approvals)
│   │   └── pos/[id]/page.tsx                  # Editable review form, validation banners, PDF viewer, history
│   ├── lib/
│   │   ├── auth.ts            # Password hashing, JWT sign/verify, session helper
│   │   ├── rbac.ts            # Centralized server-side permission guards (401/403/404)
│   │   ├── db.ts              # Prisma client singleton
│   │   ├── storage.ts         # Supabase Storage upload & signed URL helper
│   │   ├── pdf-parser.ts      # Text extraction, garbled-text detector, L1 & L2 parsers
│   │   ├── po-validator.ts    # Server-side math, currency, date & required-field validation
│   │   └── logger.ts          # Structured timestamped error logger (no stack traces to client)
├── ai-session/                # Unedited AI chat transcript export (required for submission)
├── .env.example               # Environment variable names only (no secrets)
└── README.md
```

### Database Schema Plan
| Table | Key Columns & Constraints |
| :--- | :--- |
| `users` | `id`, `username` (UNIQUE), `email` (UNIQUE), `password_hash`, `roles` (`CREATOR`, `APPROVER`, or both), `created_at` |
| `purchase_orders` | `id`, `po_number` (**UNIQUE**), `po_date` (DATE `YYYY-MM-DD`), `vendor_name`, `document_total` (`DECIMAL(12,2)` or paise `BIGINT`), `calculated_total`, `status` (`DRAFT` \| `SUBMITTED` \| `APPROVED` \| `REJECTED`), `extraction_method` (`text_layer` \| `manual` \| `ocr`), `pdf_storage_key`, `creator_id` (FK → `users`), `created_at`, `updated_at` |
| `po_line_items` | `id`, `po_id` (FK → `purchase_orders`, cascade delete), `sku`, `description`, `quantity` (INT > 0), `unit_price` (`DECIMAL(12,2)`), `line_total` (`DECIMAL(12,2)`), `sort_order` |
| `po_action_history` | `id`, `po_id` (FK → `purchase_orders`), `actor_id` (FK → `users`), `action` (`SUBMITTED` \| `APPROVED` \| `REJECTED` \| `RESUBMITTED`), `remark` (TEXT, required on reject), `created_at` (**append-only**, no update/delete endpoints) |

### Phased Build Checklist

- [x] **Phase 0 — Repo Setup & Early Cloud Deployment (Core B Foundation)** *(Local foundation complete; ready for cloud provisioning & deploy)*
  1. [x] Initialize Next.js + TypeScript + Tailwind project and configure `.env.example` (never commit `.env`).
  2. [x] Provision free PostgreSQL (Neon/Supabase) and private object storage bucket (Supabase Storage).
  3. [x] Implement `GET /api/health` that executes a lightweight DB query (`SELECT 1`) and returns `200 OK` or `503 Service Unavailable`.
  4. [ ] Deploy immediately to Vercel/Render and verify the live public URL + `/api/health` before adding business logic.

- [ ] **Phase 1 — Database Schema, Seeding & Authentication (Core A)**
  1. Define Prisma schema (`users`, `purchase_orders`, `po_line_items`, `po_action_history`) with DB-level `UNIQUE` on `po_number`.
  2. Run migrations and build `prisma/seed.ts` to seed `creator1`, `creator2`, `approver1`, and `lead1` with `bcryptjs`-hashed passwords.
  3. Implement `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` using `HttpOnly`, `Secure`, `SameSite=Lax` JWT cookies.
  4. Build centralized `src/lib/rbac.ts` helpers enforcing `401` (unauthenticated), `403` (forbidden role or self-approval), and `404` (cross-creator PO access).

- [ ] **Phase 2 — PO Workflow, State Machine & Audit History (Core A)**
  1. Implement PO CRUD (`GET/POST /api/pos`, `GET/PATCH/DELETE /api/pos/[id]`) with strict creator ownership checks and edit locks when `status` is `SUBMITTED` or `APPROVED`.
  2. Implement `POST /api/pos/[id]/submit` (Creator only, from `DRAFT` or `REJECTED` → `SUBMITTED`), re-running all server-side validation rules and appending to `po_action_history`.
  3. Implement `POST /api/pos/[id]/approve` (Approver only, `actor.id !== po.creator_id`), using an atomic conditional update (`WHERE id = $1 AND status = 'SUBMITTED'`) so double-clicks return `409 Conflict`, and appending to `po_action_history`.
  4. Implement `POST /api/pos/[id]/reject` (Approver only, `actor.id !== po.creator_id`, non-empty `remark` required or `400`), updating to `REJECTED` and appending to `po_action_history`.
  5. Verify every RBAC and state-transition rule directly via `curl` / Postman (not just UI buttons).

- [ ] **Phase 3 — Cloud PDF Storage, Structured Logging & Friendly Errors (Core B)**
  1. Implement `src/lib/storage.ts` to upload PDFs (max 5 MB, MIME + magic-byte check) to private object storage under a UUID key.
  2. Expose `GET /api/pos/[id]/pdf` behind the same RBAC check to return a short-lived signed URL so the original PDF opens from the PO detail page.
  3. Add centralized API error handling (`src/lib/logger.ts`) that logs timestamps + messages to host logs while returning clean, user-friendly JSON errors (never stack traces).

- [ ] **Phase 4 — Digital PDF Extraction & Validation Engine (Part 1: L1 & L2)**
  1. **Quality Gate:** Extract text layer (`pdf-parse`) and run printable-ASCII ratio + PO keyword anchor checks to detect garbled/scanned PDFs (`sample_4_garbled.pdf`) and cleanly fall back to manual entry (`extraction_method: "manual"`).
  2. **L1 Extraction (Header & Total):** Parse `po_number`, `po_date` (handle `DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY`, `15 Nov 2026` → store ISO `YYYY-MM-DD`), `vendor_name`, and `document_total` (handle `₹`, `Rs.`, `INR`, Indian commas). Support label variants (`PO Number`, `Order No.`, `P.O. #`, `Purchase Order No.`, `Grand Total`).
  3. **L2 Extraction (Line Items):** Parse SKU, multi-line/wrapped descriptions, quantity, unit price, and line total into editable rows.
  4. **Server-Side Checks (`src/lib/po-validator.ts`):** Validate required fields, positive numbers, line math (`qty × unit_price == line_total` within ₹1), PO math (`sum(line_totals) == document_total` within ₹1; show `"Line items not checked"` if empty), and DB unique constraint on `po_number` (return friendly duplicate error without leaking the other creator's PO).

- [ ] **Phase 5 — Frontend UI (Clean & Self-Explanatory)**
  1. Build Login screen, Role-aware Dashboard (`My POs` for Creators, `Pending Approvals` for Approvers, both tabs for `lead1`), and PDF Upload dropzone.
  2. Build PO Review & Detail page: editable header + line-item table (locked for Approvers and for `SUBMITTED`/`APPROVED` POs), inline validation error highlights, "View Original PDF" link, Approve/Reject modal (requiring rejection reason), and read-only Action History timeline.
  3. Format all displayed dates as `DD-MM-YYYY` and amounts in `₹` with Indian comma grouping.

- [ ] **Phase 6 — End-to-End Verification & Optional OCR Challenge**
  1. Test all 4 sample PDFs (`sample_1_digital.pdf`, `sample_2_mismatch.pdf`, `sample_3_resent.pdf`, `sample_4_garbled.pdf`) on the live deployed URL.
  2. Test all 7 server-side RBAC rules using `creator1`, `creator2`, `approver1`, and `lead1` via both UI and direct `curl` API calls.
  3. *(Optional)* Add OCR fallback (`tesseract.js` or vision API) for `sample_4_garbled.pdf`, ensuring OCR output passes the exact same validation checks.

- [ ] **Phase 7 — Submission Readiness**
  1. Export the full, unedited AI conversation transcript into `/ai-session/`.
  2. Update top of `README.md` with Candidate Name, Admission Number, Live URL, and final implemented scope / known limitations.
  3. Push incremental commits to public GitHub repo named `<AdmissionNumber>_mCaffeine_FDE` with zero secrets in git history.

---

## 🔐 Test Logins & Pre-seeded Accounts

Per the assignment specification, the server strictly enforces role separation across four predefined accounts:

| Username / Email | Role | Password | Purpose & Audit Test Case |
| :--- | :--- | :--- | :--- |
| `creator1` / `creator1@mcaffeine.local` | `Creator` | `Password@123` | Creates, drafts, edits, and submits POs. |
| `creator2` / `creator2@mcaffeine.local` | `Creator` | `Password@123` | Validates data isolation: cannot view or edit `creator1`'s POs. |
| `approver1` / `approver1@mcaffeine.local` | `Approver` | `Password@123` | Decides (Approve/Reject) submitted POs across all creators. |
| `lead1` / `lead1@mcaffeine.local` | `Creator + Approver` | `Password@123` | Strict separation test: **cannot approve/reject any PO raised by themselves**. |

---

## 🏗️ Architecture & Request Journey

### High-Level System Architecture

```mermaid
flowchart TD
    subgraph Client ["Client Browser (Next.js / React)"]
        UI["Review Form & Dashboard"]
        Upload["PDF File Picker"]
    end

    subgraph Server ["Backend API & Services"]
        AuthMiddleware["JWT / Session Auth & RBAC Guard"]
        Parser["PDF Extraction Engine (pdf-parse / pypdf)"]
        Validator["Server-Side Business & Math Rule Engine"]
        StorageService["Object Storage Client (S3 / Supabase / Cloudflare R2)"]
    end

    subgraph Data ["Persistence Layer"]
        DB[("PostgreSQL / Neon / Supabase DB")]
        Bucket[("Encrypted Cloud Object Storage")]
    end

    Upload -->|"1. Multipart Upload (PDF)"| AuthMiddleware
    AuthMiddleware -->|"2. Authenticate & Verify Role"| Parser
    Parser -->|"3. Extract text & detect quality"| Validator
    Validator -->|"4. Calculate math & check DB unique constraint"| StorageService
    StorageService -->|"5. Store original PDF"| Bucket
    StorageService -->|"6. Persist PO draft, lines, & action log"| DB
    DB -->|"7. Return normalized PO & validation flags"| UI
```

### Detailed Request Journey: Upload to Decision

```text
1. User (Creator) selects a PDF and clicks "Upload":
   └── Browser issues POST /api/pos/upload (multipart/form-data with session token).

2. Ingestion & Authentication:
   └── Server validates session. If invalid/missing -> 401 Unauthorized.
   └── Role guard verifies caller has 'Creator' permissions -> 403 Forbidden if not.

3. PDF Parsing & Quality Detection:
   └── File buffer is inspected. Text layer extracted in memory.
   └── Garbage detection heuristic checks printable ASCII / dictionary word ratios.
       ├── If garbled or zero text: returns { extraction_method: "manual_fallback", status: "unreadable" }
       └── If valid text layer: regex and tabular parser extract PO number, date, vendor, line items, and totals.

4. File Archival:
   └── Original PDF is dispatched to Cloud Storage (Supabase Storage / Cloudflare R2 / AWS S3) under a UUID path.
   └── Returns an immutable storage URL/key.

5. Business & Math Validation (Server-Side):
   └── Parses amounts (handles "₹", "Rs.", "INR", commas).
   └── Checks: quantity > 0, unit_price > 0.
   └── Checks: line_total == quantity * unit_price (within ₹1.00 tolerance).
   └── Checks: calculated_total == sum(line_totals) (within ₹1.00 tolerance).
   └── Checks: calculated_total == document_total (within ₹1.00 tolerance).
   └── Checks: Unique PO number constraint against DB.

6. Database Persistence:
   └── Saved as status = 'DRAFT' linked to creator ID.
   └── Initial entry recorded in `action_history` (action: 'CREATED', actor: creator_id).

7. Response Returned:
   └── 200 OK returned with parsed payload, validation errors (if any), and signed PDF viewing link.
```

---

## 🚦 State Machine & Server-Enforced Rules

Each Purchase Order follows a deterministic, unidirectional lifecycle enforced exclusively at the database and API controller layer:

```
                  ┌──────────────────────┐
                  │        DRAFT         │◄─────────────────────────┐
                  └──────────┬───────────┘                          │
                             │                                      │
                             │ Creator submits                      │
                             ▼                                      │
                  ┌──────────────────────┐                          │
                  │      SUBMITTED       │                          │
                  └──────┬────────┬──────┘                          │
                         │        │                                 │
     Approver (≠ Creator)│        │ Approver (≠ Creator)            │
     approves            │        │ rejects (with required remark)  │
                         ▼        ▼                                 │
              ┌────────────┐    ┌────────────┐                      │
              │  APPROVED  │    │  REJECTED  │                      │
              │  (FINAL)   │    └──────┬─────┘                      │
              └────────────┘           │                            │
                                       │ Creator edits and resubmits│
                                       └────────────────────────────┘
```

### Server Enforcement Matrix

| From Status | Action | Permitted Actor | Target Status | Rules & HTTP Status Enforced |
| :--- | :--- | :--- | :--- | :--- |
| **DRAFT** | Edit / Delete | Creator only | `DRAFT` | Blocked if submitted or approved. 403 if accessed by another user. |
| **DRAFT** | Submit | Creator only | `SUBMITTED` | Math checks & required fields must pass. Duplicate PO rejected with 409. |
| **SUBMITTED** | Approve | Approver (≠ Creator) | `APPROVED` | **Atomic conditional update** (`UPDATE WHERE id = ? AND status = 'SUBMITTED'`). If actor == creator -> 403. If already approved -> 409. |
| **SUBMITTED** | Reject | Approver (≠ Creator) | `REJECTED` | Reason string cannot be blank (400 if empty). If actor == creator -> 403. |
| **REJECTED** | Edit & Resubmit | Creator only | `SUBMITTED` | Creator edits existing record (no duplicate creation). Updates action log. |
| **APPROVED** | Any | None | — | **Final immutable state.** Any mutation attempt returns 400 / 409. |

### HTTP Status Code Decisions
- **`401 Unauthorized`**: Request missing an active session, invalid JWT, or unauthenticated user.
- **`403 Forbidden`**: Authenticated user lacks permission (e.g., Creator trying to approve, Approver trying to edit PO details, Creator viewing/editing another creator's PO, or `lead1` approving their own PO).
- **`404 Not Found`**: Resource does not exist, or accessed by an unauthorized creator (chosen to prevent enumeration of PO existence).
- **`409 Conflict`**: Duplicate PO number constraint violation or concurrency collision (e.g., race condition on double approval).
- **`422 Unprocessable Entity` / `400 Bad Request`**: Validation failure (math mismatch, missing rejection reason, missing mandatory fields).

---

## 📄 PDF Text Extraction, Quality Detection & OCR Strategy

### 1. Readable vs. Unreadable Heuristic
The parser evaluates incoming PDFs using a three-tier quality gate:
1. **Byte & Text Layer Inspection:** Extracts characters using `pdf-parse` / `pypdf`.
2. **Density & Printable Ratio:** Calculates `printable_ascii_count / total_chars`. If text contains high Unicode control characters or gibberish symbols (like in `sample_4_garbled.pdf`), printable ratio falls below 60%.
3. **Keyword Anchor Verification:** Checks for essential domain tokens (`PO`, `Order`, `Total`, `Date`, `Vendor`, `Quantity`, `Price`).
   - If anchors are absent or character set is corrupted $\rightarrow$ Marked as **Unreadable**.
   - Displays clear banner: *"This PDF cannot be read automatically (scanned or corrupted text layer). Please enter the details manually."*

### 2. OCR Architecture (Roadmap / Challenge Design)
To extend the engine for scanned documents (`sample_4_garbled.pdf`):
- **Pipeline:** PDF $\rightarrow$ Render to 300 DPI Canvas/PNG via `pdf2image` / `pdfjs-dist` $\rightarrow$ Contrast & Grayscale Preprocessing $\rightarrow$ OCR Engine (Tesseract.js / AWS Textract / Google Cloud Vision) $\rightarrow$ Regex / Spatial Key-Value Extractor.
- **Why pure regex fails on scans:** OCR introduces noise (e.g., `0` vs `O`, `1` vs `l`, missing decimal points). 
- **Safety Fallback:** All OCR numbers must still pass strict line-item and document-total mathematical parity before allowing submission.

---

## 🛠️ Local Development & Quickstart

### Prerequisites
- Node.js `v20+` or `v22+`
- Hosted PostgreSQL database (**Neon PostgreSQL**)
- Cloud object storage (**Supabase Storage** with a private `uploads` bucket)

### 1. Installation
```bash
git clone <repo-url>
cd <repo-folder>
npm install
```

### 2. Environment Configuration
Copy `.env.example` to `.env` (never commit `.env`) and fill in your credentials:
```env
NODE_ENV=development
APP_URL=http://localhost:3000

DATABASE_URL="postgresql://<user>:<password>@<neon-host>/<dbname>?sslmode=require"
JWT_SECRET="<64-char-random-hex-secret>"

SUPABASE_URL="https://<your-project>.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="<your-supabase-service-role-key>"
SUPABASE_STORAGE_BUCKET=uploads
```

### 3. Database & Storage Configuration
- **Neon PostgreSQL (Prisma):** Set `DATABASE_URL` to your Neon pooled connection string. Run `npm run db:generate` to generate the Prisma client (and `npm run db:migrate` once Phase 1 models are added).
- **Supabase Storage:** Create a **private** bucket named `uploads`. Keep `SUPABASE_SERVICE_ROLE_KEY` strictly on the server—never expose it in frontend code or `NEXT_PUBLIC_*` variables.

### 4. Running & Verifying Locally
```bash
# Start development server on http://localhost:3000
npm run dev

# Verify production build & TypeScript types
npm run build
npx tsc --noEmit

# Health check (verifies live Neon PostgreSQL connection)
# GET http://localhost:3000/api/health
```

---

## 🧪 Testing Against Brief Sample Files

| Sample File | Expected Test Outcome | Verification Command / Flow |
| :--- | :--- | :--- |
| `sample_1_digital.pdf` | Parses PO `PO-2026-001`, Date `15-11-2026`, Vendor `ABC Industries`, 3 line items. Math balances (₹1,24,500). Status: `DRAFT`. | Upload via UI $\rightarrow$ Verify auto-filled table. |
| `sample_2_mismatch.pdf` | Parses PO `PO-2026-003`. Line total is ₹1,24,500, printed total is ₹1,42,500. **Flags math mismatch error**. Blocks submission until corrected. | Upload via UI $\rightarrow$ Verify error flag on Total. |
| `sample_3_resent.pdf` | Re-sent with same PO number `PO-2026-001`. DB rejects with unique constraint error: **"PO number already exists"**. | Upload after sample 1 $\rightarrow$ Verify 409 rejection. |
| `sample_4_garbled.pdf` | Text layer contains corrupted characters. Heuristic detects unreadable text. Displays manual entry fallback without garbage data. | Upload via UI $\rightarrow$ Verify clean manual form. |

---

## 🩺 Monitoring, Health Check & Incident Response

### `/api/health` Endpoint Specification
- **Method:** `GET /api/health`
- **Success Response (200 OK):**
  ```json
  {
    "status": "OK",
    "timestamp": "2026-11-27T17:00:00.000Z",
    "database": "connected",
    "storage": "connected",
    "uptime_seconds": 1420
  }
  ```
- **Failure Response (503 Service Unavailable):**
  ```json
  {
    "status": "ERROR",
    "database": "disconnected",
    "error": "Connection timeout to primary database pool"
  }
  ```

### Interview Incident Scenario: "Approve Button Failing on Monday Morning"
**Root Cause Investigation Playbook:**
1. **Health Check Inspection:** Query `/api/health` immediately. Check if database connection pool is exhausted or responsive.
2. **Host Log Inspection:** Check application server logs filtered by timestamp and `/api/pos/:id/approve`. Look for uncaught 500s or DB transaction timeouts.
3. **Audit Rule Tracing:** Check if the user attempting approval is the creator (`lead1` self-approval rule triggering a 403) or if another approver already approved/rejected the record (409 concurrency lock).
4. **Credential / Token Expiration:** Verify whether the hosted database or object storage API tokens paused or rotated over the weekend.

---

## 📋 Comprehensive Track 1 vs. Track 2 Comparison

| Dimension | Track 1: FDE Assignment | Track 2: SWD Assignment |
| :--- | :--- | :--- |
| **Primary Domain** | Enterprise Engineering / Internal Tooling | Storefront Theme & Multi-Store E-commerce APIs |
| **Core Architecture** | Full-stack web app, REST API, RBAC, PDF parsing, Cloud DB | Liquid Theme Section, Node.js GraphQL API, Event-Driven Audit Engine |
| **Focus Area** | Business logic, state consistency, audit trails, math validation | Shopify APIs, Webhook HMAC, Multi-store ingestion, Storefront Liquid |
| **Artifacts in Folder** | 4 sample test PDFs + Full 9-page Brief | 10-page Brief (`SWD_Assignment.pdf`) |

---

## 📝 Known Limitations & Next Steps
- **OCR Integration:** Current implementation focuses on resilient digital text-layer parsing with manual fallback for scans. Next step is deploying Tesseract OCR in a worker container.
- **Webhook Alerts:** Extend approval and rejection status changes to post instant notifications via Slack or email webhooks.
- **Multi-Currency:** Currently tuned for INR (₹) formatting and integer paise precision; future iterations will support multi-currency conversion tables.
