# CraftMyFunnel Architecture Wiki

## Short Version

CraftMyFunnel runs as a four-app monorepo. Hosting is shown in the [README topology](../../README.md#runtime-topology).

- `apps/site` - public marketing website
- `apps/web` - signed-in Next.js product app and customer landing pages
- `apps/api` - public Fastify API and worker runtime
- `apps/edge-fastapi` - optional private FastAPI edge runtime

The required path is **site + web + API + Postgres**. Redis is optional: without it, caching and rate limits are per process. Edge is optional and should stay private unless there is a deliberate reason to expose it.

## Current Flow

```mermaid
flowchart LR
  Visitor --> Site[apps/site]
  Visitor -->|landing pages| Web[apps/web]
  User[Signed-in user] --> Web
  Site -->|public APIs| Web
  Web --> API[apps/api]
  Signals --> API
  Agents[AI assistants] -->|MCP| API
  API --> Postgres[(Postgres)]
  Postgres -->|job queue| Worker[API worker]
  API -. optional .-> Redis
  API -. optional private .-> Edge
```

## Ownership Rules

### Site owns

- marketing pages, site content and SEO

### Web owns

- dashboard
- setup flows
- public landing rendering
- browser-facing auth/session UX

### API owns

- business mutations
- Prisma/data access
- workers
- webhooks
- governance and audit
- AI runtime enforcement
- the MCP endpoint ([MCP_INTEGRATION.md](../MCP_INTEGRATION.md))
- readiness, health, and metrics

### Edge owns

- optional isolated execution
- hardware or browser-adjacent private work

## Product Positioning Guardrail

Describe the product as helping teams prepare, review, manage, and track outreach and landing workflows.

Do not describe the current system as guaranteeing meetings, fully autonomously running outreach, or charging only on outcomes unless those claims are implemented and verified.

## Current Readiness Read

Use [OPEN_ITEMS.md](../../OPEN_ITEMS.md) and the CI results on `main`.

## Source Of Truth

For longer versions, use:

- `README.md`
- `MASTER_SYSTEM_ARCHITECTURE.md`
- `docs/ARCHITECTURE.md`
- `docs/PRODUCTION_READINESS_ASSESSMENT_2026-06-02.md`
