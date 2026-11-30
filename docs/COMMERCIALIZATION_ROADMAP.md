# Life OS — Commercialization Roadmap (Browser-Only SaaS)

This document records the strategic decision, architecture, infrastructure choices, and execution roadmap for commercializing Life OS as a browser-first, multi-tenant cloud application with **zero upfront infrastructure costs** and **zero OS code signing warnings**.

---

## 1. Executive Strategy & Decision

### Context & Goals
* **Problem:** Desktop binaries (Tauri/PyInstaller) face high conversion friction due to Windows SmartScreen ("Windows protected your PC") and Apple Gatekeeper warnings unless expensive code signing certificates ($100–$300/yr) and developer accounts are purchased.
* **Goal:** Launch Life OS commercially with **zero upfront cost**, **zero download/install friction**, and a seamless onboarding experience for non-technical users.
* **Core Decision:** Pivot commercial distribution to a **Hosted Web App (SaaS)** using **PostgreSQL with Shared Multi-Tenancy (`user_id`)**.

### Why PostgreSQL + Shared Multi-Tenancy (Strict & No-BS)
1. **Database-per-User is a Maintenance Trap:**
   While spinning up thousands of isolated SQLite databases (e.g. via Turso) sounds appealing for privacy, executing Alembic schema migrations and data repairs across thousands of individual database files introduces severe operational headaches for a solo developer.
2. **One Permanent Migration:**
   Adding multi-tenancy requires adding ownership (`user_id`) to top-level entities regardless of database engine. Pointing directly to managed PostgreSQL means paying the migration tax **once**. The architecture will never need to be rewritten again, scaling seamlessly from 1 to 500,000+ users.
3. **Global Product Analytics:**
   A single multi-tenant database allows standard SQL queries to track aggregate product usage, active users, and business metrics without needing complex external event pipelines.

---

## 2. Zero-Cost Infrastructure Stack

The entire cloud SaaS stack runs within generous, permanent free tiers until generating thousands of dollars in revenue:

```
                                  [ User Browser ]
                                         │
                                         ▼ (HTTPS)
                 ┌───────────────────────────────────────────────┐
                 │    Frontend: Cloudflare Pages ($0 / mo)       │
                 │    • React + Vite + Tailwind v4 + HeroUI v3   │
                 │    • Global CDN, custom domain SSL            │
                 └───────────────────────┬───────────────────────┘
                                         │
                   ┌─────────────────────┴─────────────────────┐
                   ▼ (OAuth / Session)                         ▼ (REST API / Bearer JWT)
         ┌───────────────────┐                       ┌───────────────────┐
         │ Auth: Clerk       │                       │ Backend: Fly.io   │
         │ • $0 up to 10k MAU│                       │ • $0 free compute │
         │ • Google/Apple/PW │                       │ • FastAPI + Uvicorn│
         └───────────────────┘                       └─────────┬─────────┘
                                                               │ (SQLAlchemy 2.0)
                                                               ▼
                                                     ┌───────────────────┐
                                                     │ DB: Neon/Supabase │
                                                     │ • $0 free tier    │
                                                     │ • Managed Postgres│
                                                     └───────────────────┘
```

| Layer | Provider | Free Tier Limits | Role & Benefit |
| :--- | :--- | :--- | :--- |
| **Frontend** | **Cloudflare Pages** | Unlimited requests & bandwidth, free custom domain SSL | Fast static edge hosting; connects directly to GitHub repo. |
| **Authentication** | **Clerk** (or Supabase Auth) | **10,000 Monthly Active Users (MAU)** free | Pre-built Google/Apple/Email login UI; issues signed JWTs to frontend. |
| **Backend API** | **Fly.io** (or Render) | 3 shared-CPU VMs free (Fly) / 750 free hours (Render) | Runs containerized FastAPI Python backend with automatic SSL. |
| **Database** | **Neon** or **Supabase** (Postgres) | 500MB – 1GB storage, built-in connection pooling | Managed PostgreSQL; scales seamlessly with zero maintenance. |
| **Payments / MoR** | **Lemon Squeezy** | **$0 monthly fee** (5% + $0.50 per successful sale) | Merchant of Record: handles global VAT/sales tax, invoicing, and subscriptions. |
| **AI Features** | **Google GenAI (BYOK)** | Free tier / user pays Google directly | Users supply their own Gemini API key for Phase 9 AI, keeping dev cost at $0. |

---

## 3. Financial Model & Unit Economics at Scale

At 5,000 paying subscribers ($5/month = **$25,000/month MRR**):

| Cost Item | Monthly Cost | % of Revenue |
| :--- | :--- | :--- |
| Managed PostgreSQL (Neon / Supabase Pro) | ~$25 – $50 | 0.1% – 0.2% |
| Backend Compute (Fly.io dedicated VMs) | ~$20 – $40 | 0.1% – 0.16% |
| Frontend Hosting (Cloudflare Pages) | $0 | 0.0% |
| Clerk Authentication (>10k MAU overage) | ~$100 – $150 | 0.4% – 0.6% |
| Lemon Squeezy Transaction Fees (5% + $0.50) | ~$1,500 | 6.0% |
| **Total Infrastructure Overhead** | **~$150 – $240** | **< 1.0%** |
| **Net Developer Margin** | **~$23,200 / month** | **~93%** |

---

## 4. Implementation Steps: Converting to Cloud SaaS

### Step 1: Multi-Tenancy Data Model
Add `user_id: str` (indexed) to all top-level roots of ownership:
* `life_areas.user_id`
* `tasks.user_id` (specifically inbox tasks where `project_id` and `life_area_id` are NULL)
* `routines.user_id`
* `duration_presets.user_id` and `block_templates.user_id`

*Rule:* Child entities (projects, sections, routine steps, block items, metrics) inherit tenant ownership through their foreign keys to their parent life area or project.

### Step 2: Switch to Managed PostgreSQL
1. Create a free project on [Neon](https://neon.tech) or [Supabase](https://supabase.com).
2. Update `app/core/config.py` and `app/db.py`:
   * Point `DATABASE_URL` to the Postgres connection string (`postgresql+psycopg://...`).
   * Enable connection pooling (`pool_size=10`, `max_overflow=20`).
3. Update Alembic:
   * Remove SQLite-specific `render_as_batch=True` where standard Postgres `ALTER TABLE` handles constraints natively.
   * Generate clean initial Postgres migration.

### Step 3: Clerk Authentication Integration
1. **Frontend:**
   * Wrap React root with `<ClerkProvider publishableKey="...">`.
   * Add `<UserButton />` to the sidebar/navigation rail.
   * Attach Clerk session JWT to Hey API client outgoing request interceptor:
     ```ts
     const token = await window.Clerk?.session?.getToken();
     request.headers.set('Authorization', `Bearer ${token}`);
     ```
2. **Backend:**
   * Add a FastAPI dependency `get_current_user` that verifies Clerk's RS256 JWKS public key.
   * Filter all read/write queries by `current_user.id`.

### Step 4: First-Run Onboarding Seed
On first login (when `get_current_user` sees a user with 0 life areas):
* Automatically seed 3 default Life Areas (e.g. *Career & Wealth*, *Health & Energy*, *Personal & Growth*).
* Seed 1 sample Project with 3 tasks and 1 sample morning routine so the app feels populated and intuitive immediately.

### Step 5: Monetization & Checkout
* Embed Lemon Squeezy overlay checkout modal in the app Settings screen.
* Pricing Tiers:
  * **Free:** Core planning (Life Areas, Projects, Tasks, Calendar).
  * **Pro ($5/mo or $48/yr):** Advanced Routines & Streaks, Block Runner widget, Metric Targets, Speech Improvement Studio plugin, and Gemini AI assistant.
