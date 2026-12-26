# CraftMyFunnel Master System Architecture

## Purpose

This is the repo-level source of truth for the system that actually exists today. It replaces older descriptions that referred to a separate "managed runtime" control-plane topology that is no longer the primary shape of this repository.

## Deployable Services

CraftMyFunnel is a monorepo with **four deployable apps**:

1. `apps/site` - public marketing website (Next.js), hosted on Render at `craftmyfunnel.live`
2. `apps/web` - signed-in product app (Next.js), hosted on Render at `app.craftmyfunnel.live`
3. `apps/api` - public Fastify API and worker runtime, run as two Docker containers (`api-main`, `api-worker`) on Oracle Cloud VMs
4. `apps/edge-fastapi` - optional private FastAPI edge runtime

Also in this repo: the Chrome extension (`apps/api/src/extension`, published through the Chrome Web Store), small Cloudflare Workers (`workers/*`), and an optional template for running your own Mautic server (`deploy/aws/mautic`), which the hosted product does not use.

Shared code lives in `packages/*`: `packages/db` and `packages/toon-core`.

## Production Topology

The topology diagram and the table of how each service is deployed are in the README: [Runtime Topology](README.md#runtime-topology). They are kept in one place so that two copies cannot disagree.

### Public surfaces

- `apps/site`
- `apps/web`
- `apps/api`, including the MCP endpoint at `/mcp`

### Private or internal surfaces

- Supabase Postgres
- Redis (optional)
- the `api-worker` container
- `apps/edge-fastapi`
- provider secrets and signing keys

## Architectural Boundaries

### `apps/site`

Owns the public marketing pages, site content and SEO. It has no database access: public API calls are rewritten to `apps/web`, and old marketing URLs on the app redirect here.

### `apps/web`

Owns:

- authenticated dashboard and setup flows
- the CMS (`/cms`)
- public landing-page render path
- lightweight route handlers that are appropriate to run in the web app
- API proxy and browser-facing auth/session behavior

Should not become the home of core business mutations that belong in the API service.

### `apps/api`

Owns:

- core business APIs
- Prisma/database access
- workers and background job dispatch (the job queue is a Postgres table)
- the MCP endpoint for AI assistants; campaign and lead tools owned by the web app are called through a signed, one-use relay ([MCP integration](docs/MCP_INTEGRATION.md))
- buyer-signal intake and normalization
- AI generation path, guardrails, usage logging, and credit enforcement
- governance, audit, feature flags, and operational readiness checks

This is the system-of-record backend.

### `apps/edge-fastapi`

Owns only optional edge concerns:

- private edge execution
- hardware-adjacent or browser-adjacent workloads
- local or isolated runtime behavior when explicitly enabled

It should remain optional for the main web/API launch path.

## Core Request Flows

### 1. Authenticated product flow

1. User signs in to `apps/web`
2. Web middleware/session checks run
3. Business operations go to `apps/api`
4. API validates team context, roles, flags, and payloads
5. API reads/writes Postgres and may queue work

### 2. Public landing flow

1. Visitor requests `/p/[slug]` from `apps/web`
2. Published landing content is rendered from stored state
3. Lead capture and event tracking flow into `apps/api`
4. A worker turns each submitted form into a lead, or merges it into an existing one
5. Landing HTML is sanitized before public render

### 3. Buyer-signal flow

1. External signal source posts to API webhook endpoints
2. API validates source and payload
3. Signal is normalized and matched to a lead; a person can create a lead from an unmatched one
4. Hot signals can enqueue review-first follow-up refresh work
5. Human review remains the safe default for outbound actions

### 4. AI generation flow

1. Route validates auth, team scope, and input size
2. `aiInputGuardrails` evaluates the request
3. `aiService` reserves estimated credits
4. Model provider call executes
5. usage, cost, and settlement are persisted
6. bounded output returns to the caller

## Data Ownership

### Required

- **Postgres**: required for auth, data, workflow state, governance, and readiness checks

### Optional

- **Redis**: optional, for caching and shared rate limits; the job queue does not use it, and the runtime falls back to per-process limits without it

### Persistence rules

- API is the primary owner of business-state writes
- web should treat the API as the boundary for most product mutations
- edge should not introduce an alternate source of truth

## Cross-Cutting Controls

- role-aware access control
- feature-flag gating
- audit logging
- prompt guardrails
- credit reservation and settlement
- HTML sanitization on public landing render
- readiness, health, and metrics endpoints
- optional infra degradation for Redis

## Current Readiness View

Open work, owner-side setup and known risks are tracked in [OPEN_ITEMS.md](./OPEN_ITEMS.md). Use that file, CI results on `main` and the health endpoints (`/health` on the API, `/api/health` on the web app) rather than dated snapshots.

## Documentation Contract

When the runtime shape changes, update these files together:

1. `README.md`
2. `MASTER_SYSTEM_ARCHITECTURE.md`
3. `docs/ARCHITECTURE.md`
4. `docs/context/ARCHITECTURE.md`
5. `docs/context/LAUNCH_READINESS.md`
6. the current readiness assessment in `docs/`
