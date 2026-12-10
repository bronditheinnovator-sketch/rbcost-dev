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
- `004_rpc_sesi_proyek_dan_budget.sql`: creates initial RPC functions in `public` and grants selected functions to `authenticated`.
- `005_storage_policy_public_helper.sql`: routes Storage RLS checks through a narrowly scoped `public` helper because client roles do not have `USAGE` on internal schema `rbcost`.
- `frontend/js/api/supabase-client.js`: currently a placeholder; `callRpc` returns function metadata rather than making a network request.
- `frontend/js/app.js`: currently uses simulated roles and does not restore a real Supabase session.
- `worker/src/index.js`: currently serves `APP_HTML` or a placeholder; static asset integration is not configured.
- `scripts/build-bundle.mjs`: currently emits `dist/worker-bundle.html`; this output is not yet connected to Cloudflare deployment.

Repository migrations do not prove the live Supabase project has the same schema or migration history.

## Work packages and acceptance criteria

### 1. Repository and configuration baseline

- [x] Adopt `rbcost` as the canonical internal schema in architecture documentation.
- [x] Clarify that frontend RPC functions live in `public`.
- [x] Identify `rbcost_uji` references as legacy inventory/handoff material.
- [ ] Verify every active code/config reference and remove stale identifiers where safe.
- [ ] Confirm the Cloudflare build/deploy method and configure static assets.

**Acceptance:** README, architecture docs, SQL migrations, RPC catalog, and runtime config agree on the internal schema and RPC location.

### 2. Database permission baseline

- [ ] Inspect live Supabase project URL/ref and migration history.
- [ ] Confirm API exposed schemas include `public` and do not include internal `rbcost`.
- [ ] Confirm only intended `public.rbcost_*` functions are executable by `authenticated`.
- [ ] Confirm `anon` cannot execute protected application RPCs.
- [ ] Confirm direct table grants remain revoked.
- [x] Add a scoped public helper for Storage policy checks (migration `005`; still requires live authenticated-user testing).
- [ ] Verify users cannot access files in projects where they are not members.

**Permission design:** The browser should not need direct access to `rbcost.*` tables. Migration `005` adds a narrowly scoped `public.rbcost_storage_can_access_project` SECURITY DEFINER predicate for Storage RLS, avoiding direct client USAGE on `rbcost`. This is a repository change only; test it using authenticated sessions in staging before applying to production. Do not broadly grant access to all helper functions.

**Acceptance:** Authenticated users can call only approved application RPCs and access only files belonging to projects they are allowed to access. Direct table operations remain denied.

### 3. Authentication and RPC integration

- [ ] Add/configure the Supabase JavaScript client.
- [ ] Implement Google OAuth using PKCE and approved redirect URLs.
- [ ] Restore session on page load and handle refresh/sign-out/expired sessions.
- [ ] Call `public.rbcost_sesi` after authentication.
- [ ] Remove simulated role selection as an authorization mechanism.
- [ ] Implement standardized loading, success, and error states.
- [ ] Never ship a service-role key to the browser.

**Acceptance:** A real authenticated test user can sign in, refresh the page without losing the session, call `rbcost_sesi`, and see only their own profile and authorized project list.

### 4. First end-to-end test screen

Implement a small session/project diagnostic screen before building the operational modules. It should show:
- authentication state (signed out / signed in),
- user name/email returned by `rbcost_sesi`,
- projects returned by the RPC,
- a clear error if the user is not registered or has no project access.

Do not expose internal tokens or secret values in the UI or console.

**Acceptance:** The screen proves the browser → Supabase Auth → public RPC → internal `rbcost` database path end-to-end.

### 5. Cloudflare delivery

- [ ] Keep source modules in `frontend/`.
- [ ] Choose and document one build output strategy.
- [ ] Configure Cloudflare static assets to serve the build output.
- [ ] Ensure public config contains only Supabase URL, publishable/anon key, and non-secret settings.
- [ ] Verify root route and static assets in a deployed preview.

**Acceptance:** The deployed preview loads the same frontend build tested locally; no HTML secret injection or service-role key is used.

## Live project prerequisites

The repository connection does not provide access to the user's Supabase project or Cloudflare account. Before applying SQL or configuring OAuth/deployment, obtain or connect:
- Supabase project URL/ref and access to its SQL Editor or management tooling.
- Confirmation of whether the target project is empty, staging, or already contains data.
- Google OAuth provider configuration/authorized redirect access.
- Cloudflare account/project access and intended hostname.

Never paste a service-role key into chat or commit it to GitHub. Use the Supabase dashboard/secret manager for sensitive credentials.

## Out of scope for this milestone

- Rebuilding all operational modules.
- Migrating production data from Google Sheets.
- Mekari integration.
- Production rollout to all users.
