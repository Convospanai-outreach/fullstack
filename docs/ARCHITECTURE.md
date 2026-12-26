# CraftMyFunnel Architecture

## Executive Summary

CraftMyFunnel is a monorepo with a public website, a product web app, a public API with background workers, and an optional private edge runtime. The required path is **site + web + API + Postgres**; Redis and edge are optional. What runs where is shown in the [README topology](../README.md#runtime-topology).

This document is intentionally grounded in the current repo, not in older planned topologies.

## Services

| Service | Path | Purpose | Required for launch |
| --- | --- | --- | --- |
| Site | `apps/site` | Public marketing pages, site content, SEO | Yes |
| Web | `apps/web` | Dashboard, setup, customer landing pages, CMS, some route handlers | Yes |
| API | `apps/api` | Business APIs, workers, Prisma, webhooks, [MCP endpoint](MCP_INTEGRATION.md), AI runtime path, readiness checks | Yes |
| Edge | `apps/edge-fastapi` | Private edge execution and hardware-adjacent work | No |
| Shared package | `packages/toon-core` | Shared AI/context utilities | Indirectly |

## Runtime Layers

### 1. Experience layer

Owned by `apps/web`, except the marketing pages, which are in `apps/site`.

- signed-in product UI
- setup and launch configuration
- public landing pages
- browser-facing auth/session handling

### 2. API and workflow layer

Owned by `apps/api`.

- route handlers
- Fastify server bootstrap
- team-aware mutations
- worker dispatch
- webhook intake
- readiness and observability endpoints

### 3. Domain layer

Key module groups inside `apps/api/src/modules` include:

- campaigns and outreach
- landing-agent
- intel/signals
- governance and audit
- billing and usage
- knowledge and RAG
- conversation/caller/whatsapp compliance
- settings, onboarding, and team management

### 4. Persistence and infra layer

- Postgres through Prisma
- a Postgres table as the job queue
- Redis as an optional cache and shared rate limiter
- external providers for LLMs, SMTP, CRM, and billing

## Current Request Patterns

### Web -> API

Most business operations should cross the service boundary into `apps/api`, even when initiated from `apps/web`.

### Public landing -> API

Public pages render in `apps/web`, but capture, event tracking, and downstream workflow state belong in `apps/api`. A worker turns each submitted form into a lead.

### Webhook -> API

Signal ingestion and operational webhooks terminate at `apps/api`, which owns validation and persistence.

### API -> Edge

Optional private hop. The launch path must still work when edge is absent.

## AI Runtime Contract

The active contract is:

1. input validation
2. prompt and size guardrails
3. estimated credit reservation
4. provider call
5. usage logging
6. credit settlement or refund

Important implementation notes:

- AI generation should go through `apps/api/src/lib/aiService.ts`
- guardrails are centralized in `apps/api/src/lib/aiInputGuardrails.ts`
- chargeable team contexts must enforce reservation and settlement in the runtime path

## Security And Governance Posture

Current high-confidence controls:

- role-gated sensitive configuration routes
- team scoping
- audit-log path
- landing HTML sanitization before public render
- readiness endpoints with runtime checks
- optional-infra degradation for Redis

Open risks are tracked in [OPEN_ITEMS.md](../OPEN_ITEMS.md).

## Source Of Truth

Use these docs together:

- `README.md`
- `MASTER_SYSTEM_ARCHITECTURE.md`
- `docs/PRODUCTION_READINESS_ASSESSMENT_2026-06-02.md`
- `docs/context/ARCHITECTURE.md`
- `docs/context/LAUNCH_READINESS.md`
