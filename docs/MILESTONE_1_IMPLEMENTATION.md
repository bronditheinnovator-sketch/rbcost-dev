# Milestone 1 — Technical Foundation

## Keputusan yang sudah dikunci

- Frontend-to-backend: **direct browser-to-Supabase**.
- Canonical internal database schema: **`rbcost`**.
- Browser calls approved RPC functions in API schema **`public`** (for example `public.rbcost_sesi`).
- The internal `rbcost` schema is not intended to be exposed through PostgREST.
- Cloudflare serves the frontend; it is not an API proxy.
- Storage bucket: private `rbcost-bukti`.

## Target architecture

```text
Browser
  ├── Supabase Auth (Google OAuth + PKCE)
  ├── Supabase PostgREST (public.rbcost_* RPC only)
  └── Supabase Storage (private bucket + RLS)

Cloudflare
  └── Static frontend hosting

Supabase PostgreSQL
  └── internal schema rbcost (tables, helper functions, audit log)
```

## Current repository baseline

- `001_init_core_tables.sql`: creates schema `rbcost` and core tables.
- `002_security_and_helpers.sql`: revokes client table/schema access and creates helper functions.
- `003_storage_bucket.sql`: creates private bucket and project-based Storage policies.
- `004_rpc_sesi_proyek_dan_budget.sql`: creates initial RPC functions in `public`; budget transfer idempotency is serialized with an advisory transaction lock and the key is validated against actor, project, categories, amount, and reason.
- `supabase/tests/test_004_rpc_rollback.sql`: now covers same-payload retry and rejects reuse of an idempotency key with a different payload.
- `005_storage_policy_public_helper.sql`: adds a scoped helper in non-exposed `storage_private`, replaces Storage policies, revokes client EXECUTE on internal helpers, and fixes the audit trigger search_path.
- `frontend/js/api/supabase-client.js`: now initializes Supabase JS with publishable key, API schema `public`, PKCE, persisted sessions, OAuth, sign-out, and RPC calls.
- `frontend/js/app.js`: now restores sessions, removes simulated role selection, calls `public.rbcost_sesi`, and renders the first profile/project diagnostic screen.
- `frontend/index.html`: includes Google sign-in, session diagnostics, and a gated module shell.
- `worker/src/index.js` and `worker/src/config.js`: expose `/api/config` and `/health`; the publishable key is intentionally returned to the browser.
- `worker/wrangler.toml.example`: configures Workers Static Assets from `../dist` and Worker-first routes for `/api/*` and `/health`.
- `scripts/build-bundle.mjs`: now emits `dist/index.html`.
- `.github/workflows/ci.yml`: runs domain tests and the frontend build.

Repository migrations do not prove the live Supabase project has the same schema or migration history.

## Work packages and acceptance criteria

### 1. Repository and configuration baseline

- [x] Adopt `rbcost` as the canonical internal schema in architecture documentation.
- [x] Clarify that frontend RPC functions live in `public`.
- [x] Identify `rbcost_uji` references as legacy inventory/handoff material.
- [x] Set runtime API schema to `public` and internal database schema to `rbcost`.
- [x] Configure Cloudflare Workers Static Assets to serve `dist/index.html`.
- [x] Add CI workflow for unit tests and static build.
- [x] Verify GitHub Actions unit tests and static build.
- [ ] Verify deployed preview.

**Acceptance:** README, architecture docs, SQL migrations, RPC catalog, and runtime config agree on the internal schema and RPC location.

### 2. Database permission baseline

- [x] Inspect live Supabase project/ref and migration history.
- [x] Confirm direct table grants remain revoked for `anon` and `authenticated`.
- [x] Identify 19 tables with RLS disabled and record advisor finding.
- [x] Identify internal helper functions with default EXECUTE grants.
- [x] Inspect Storage bucket and policy definitions.
- [ ] Reconcile live migration history with existing objects.
- [ ] Confirm API exposed schemas; keep `rbcost` and `storage_private` non-exposed.
- [ ] Apply and verify migration `004` to create public RPC API.
- [ ] Apply and verify migration `005` to harden Storage and helper permissions.
- [ ] Decide and test RLS defense-in-depth for all internal tables.
- [ ] Verify Storage access with authenticated test users.

**Permission design:** The browser must not directly access `rbcost.*` tables. Approved RPC functions in `public` perform identity and project checks. Storage policies use a narrowly scoped helper in non-exposed `storage_private`. Migration `005` is repository-only and must be tested with authenticated sessions before production.

**Acceptance:** Authenticated users can call only approved application RPCs and access only files belonging to projects they are allowed to access. Direct table operations remain denied.

### 3. Authentication and RPC integration

- [x] Implement Supabase JS client initialization with publishable key and API schema `public`.
- [x] Implement Google OAuth PKCE sign-in call.
- [x] Implement persisted session restoration, sign-out, and auto-refresh configuration.
- [x] Implement RPC bridge restricted to `rbcost_*` function names.
- [x] Remove simulated role selection as an authorization mechanism.
- [ ] Configure Google provider and redirect allow-list in Supabase.
- [ ] Create first Auth user and bootstrap the first RBCost admin.
- [ ] Verify `public.rbcost_sesi` after migration `004` is applied.
- [x] Implement initial loading and error states for authentication/profile.
- [x] Ensure browser configuration uses only publishable key; never ship service-role key.

**Acceptance:** A real authenticated test user can sign in, refresh the page without losing the session, call `rbcost_sesi`, and see only their own profile and authorized project list.

### 4. First end-to-end test screen

Implemented a first session/project diagnostic screen before building operational modules. It shows:
- user identity and project list returned by `rbcost_sesi`,
- a clear error if the RPC is unavailable or the user is not registered.

Do not expose internal tokens or secret values in the UI or console.

**Acceptance:** The screen proves the browser → Supabase Auth → public RPC → internal `rbcost` database path end-to-end.

### 5. Cloudflare delivery

- [x] Keep source modules in `frontend/`.
- [x] Configure build output as `dist/index.html`.
- [x] Configure Workers Static Assets and Worker-first routes for `/api/*` and `/health`.
- [x] Expose only public bootstrap configuration from Worker.
- [ ] Configure Cloudflare environment values and deploy preview.
- [ ] Verify root route, `/api/config`, `/health`, and static assets.

**Acceptance:** The deployed preview loads the same frontend build tested locally; no HTML secret injection or service-role key is used.

## Live project prerequisites

Supabase access is connected and the active `rbcost-v2` project has been inspected read-only. Cloudflare account access is not yet connected. Before live changes:
- Approve the migration-history reconciliation plan after reviewing the existing objects against migrations `001`–`003`.
- Configure/confirm Google OAuth provider credentials and exact redirect allow-list.
- Create the first Google Auth user, then bootstrap the first RBCost admin only after migration `004` is approved and applied.
- Connect or provide Cloudflare account/project access and the intended hostname before deployment.

Never paste a service-role key into chat or commit it to GitHub. Use the Supabase dashboard/secret manager for sensitive credentials.

## Out of scope for this milestone

- Rebuilding all operational modules.
- Migrating production data from Google Sheets.
- Mekari integration.
- Production rollout to all users.


## Live Supabase inspection — 2026-12-10

**Target inspected:** project `rbcost-v2`, ref `ukguintglygrjgznaxqv`, region `ap-southeast-2`, PostgreSQL 17.12, status `ACTIVE_HEALTHY`. A separate `rbcost-uji` project exists but is inactive and was not modified.

### What exists

- Internal schema `rbcost` exists with 19 application tables.
- Supabase table inspection reports **0 rows for all 19 application tables** (`pengguna`, `proyek`, `akses_proyek`, `produk`, `kategori_budget`, `budget_item`, `pengajuan`, `pemesanan`, and the remaining core tables).
- Supabase Auth currently has zero users.
- Private Storage bucket `rbcost-bukti` exists, with a 10 MB limit and allowed MIME types JPG, PNG, WebP, and PDF.
- Initial Storage policies exist for SELECT, INSERT, and DELETE.

### Blocking differences from intended baseline

1. Supabase migration-history listing returns **zero migrations**, even though the 19 application tables and internal helper functions exist. Live objects may have been created outside tracked migrations or migration history has not been reconciled. Do not replay baseline migrations blindly.
2. The live `public` schema currently has **zero functions**. `public.rbcost_sesi` and the RPCs in migration `004` do not exist, so the diagnostic flow cannot complete yet.
3. `auth.users` and `rbcost.pengguna` are empty. Google OAuth provider configuration and first-admin bootstrap remain prerequisites.
4. Live Storage policies still call `rbcost.boleh_proyek` and `rbcost.is_admin` directly. Migration `005` has not been applied.
5. All 19 internal tables have RLS disabled. However, direct SQL inspection confirms `anon` and `authenticated` have neither USAGE on schema `rbcost` nor direct privileges on its tables. The Supabase advisor description of unrestricted table access does not match current grants. RLS remains a defense-in-depth gap and requires a deliberate policy decision.
6. Internal helper functions currently inherit default EXECUTE privileges. Schema USAGE blocks direct client calls today; migration `005` explicitly revokes client EXECUTE as additional hardening.
7. Supabase security scan reports mutable search_path on `rbcost.tolak_ubah_audit`; migration `005` sets it to `pg_catalog`.

### Live changes made

**None.** All live inspection queries were read-only. No migrations, RLS changes, Auth users, or Storage policy changes were applied. SQL rollback tests have not yet been run against the live project because the public RPC migration is not present.
