<div align="center">

# CraftMyFunnel AI

<table align="center"><tr><td><pre>
      _.-~~~~~~~~~~~~~~~~~~~-._
    .-'                       '-.  *
    (                           )
     '-._                   _.-'
      \ '~--.._________..--~' /
       \      \       /      /
  *     \      \     /      /
         \      \   /      /
          \     |   |     /
           \    |   |    /
            \   |   |   /
             \__|   |__/
                |   |
                |   |
                |  /
                | /
                |/
</pre></td></tr></table>

**Turn buyer signals into follow-ups your team can stand behind.**

[![CI](https://github.com/Convospanai-outreach/fullstack/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Convospanai-outreach/fullstack/actions/workflows/ci.yml)
![Status: controlled beta](https://img.shields.io/badge/status-controlled%20beta-b8860b)
![Node 22](https://img.shields.io/badge/node-22-339933)
[![License: FSL-1.1-ALv2](https://img.shields.io/badge/license-FSL--1.1--ALv2-blue)](LICENSE.md)

[Website](https://craftmyfunnel.live) · [About](#about) · [What works today](#what-works-today) · [Quick start](#quick-start) · [Runtime Topology](#runtime-topology) · [Contribute](#contributing)

</div>

## About

Most outreach tools help you send more. CraftMyFunnel AI is built around a harder question: **should this message go at all?**

It brings leads, buyer signals, replies, landing pages and AI-assisted drafts into one workspace, with approval for AI-written messages (on by default), opt-out checks, audit trails and spending limits. Messages you write yourself are sent without a per-message approval, unless your team turns that on for WhatsApp. It is for small teams who want help with outreach without handing their reputation to a bot.

It is a real product, running in the open, and still being sharpened. If that sounds like your kind of problem, [come and help](#contributing).

> [!IMPORTANT]
> **Before you use or build on this**
> - It is in **controlled beta**. Expect rough edges and breaking changes.
> - It is **source-available, not open source**: use it and change it, but do not offer it as a competing product. See [License](#license).
> - You are responsible for how you contact people. See [Responsible use](#responsible-use).

## What works today

✅ in the product · 🔑 needs your own provider account or keys · 🚧 optional or off by default · ✋ done by a person, on purpose

| Area | What you get | Status |
| --- | --- | --- |
| Leads and pipeline | Import, stages, scoring, activity history, open tasks | ✅ |
| Buyer signals | Intent signals turned into follow-up context you can review, or into a new lead | ✅ |
| Inbox and approvals | Replies in one place; AI-written messages wait for a person unless your team turns that off | ✅ |
| Landing pages | Templates, lead capture, event tracking. A submitted form becomes a lead | ✅ |
| Reports | New leads, wins and revenue by channel, ad spend and cost per lead, product sales and refunds | ✅ |
| Team | Email invitations, roles and view-only members | ✅ |
| Stricter checks | Hold leads that do not match your audience, and AI messages that fail a second check | 🚧 |
| Growth Pulse | One page and a Monday email: what changed this week and what to do next | 🚧 |
| Email outreach | Gmail, SMTP or Resend sending, with unsubscribe and suppression handling | 🔑 |
| WhatsApp and Instagram | Webhooks, reply flows, delivery and read status. Outbound WhatsApp is off by default | 🔑 |
| Enrichment | Find and fill in contact details | 🔑 |
| LinkedIn | A Chrome extension that saves what you select, and a queue of suggested messages. You send each one yourself | ✋ |
| Calling | A call queue with outcomes your callers record | ✋ |
| Remote MCP access | Let an AI assistant work with your workspace over MCP ([setup](docs/MCP_INTEGRATION.md)). On in the hosted product, off by default when you run it yourself | ✅ |
| Edge runtime | Private execution service for edge or hardware-backed tasks | 🚧 |

What we do **not** claim: guaranteed meetings, fully autonomous outreach, or automated LinkedIn sending from our servers.

## Quick start

You need Node 22 and Docker.

```bash
git clone https://github.com/Convospanai-outreach/fullstack.git
cd fullstack
npm install
npm run beta:start
```

This brings up or reuses Postgres, Redis, `apps/api` (port 3001) and `apps/web` (port 3000). Use `npm run beta:start:all` to include the optional edge runtime. Features that call outside services need your own keys: see [`apps/api/.env.example`](apps/api/.env.example) and [`apps/web/.env.example`](apps/web/.env.example).

Useful checks:

```bash
npm run readiness:audit --workspace apps/api
npm run lint --workspace apps/web
npm run test:coverage --workspace apps/web
npm run test:e2e --workspace apps/web -- e2e/auth.spec.ts e2e/dashboard.spec.ts
```

## Runtime Topology

```mermaid
flowchart TB
    subgraph People[People and their tools]
        User[Signed-in users]
        Visitor[Website and landing page visitors]
        Ext[Chrome extension on LinkedIn]
        Agent[AI assistants that speak MCP]
    end

    CF[Cloudflare: DNS, CDN, bot protection]

    subgraph Vercel[Vercel]
        Site[apps/site: public website]
        Web[apps/web: Next.js product app]
    end

    subgraph Inbound[Webhooks in]
        Signals[Buyer signal sources]
        Meta[WhatsApp, Instagram and Facebook lead ads]
    end

    subgraph Oracle[Oracle Cloud: two VMs running Docker images from GHCR]
        API["api-main: apps/api Fastify and /mcp"]
        Worker[api-worker: background workers and Chromium]
    end

    DB[(Supabase Postgres: data and job queue)]

    subgraph Optional[Optional, off unless configured]
        Redis[(Redis cache)]
        Edge[apps/edge-fastapi, private]
        Mautic[Your own Mautic server]
    end

    subgraph External[External services]
        AI[AI providers and Jev]
        Mail[Gmail, SMTP and Resend]
        Pay[Razorpay, plus Dodo Payments behind a flag]
        GH[GitHub: CMS content pull requests]
        Obs[Sentry and PostHog]
    end

    User --> CF
    Visitor --> CF
    Ext --> CF
    CF --> Site
    CF --> Web
    Site -->|public APIs| Web
    Web -->|"/api/proxy"| API
    Web --> DB
    Web --> GH
    Web --> Obs
    Agent -->|"OAuth, /mcp"| API
    API -->|signed MCP relay| Web
    Signals --> API
    Meta <--> API
    API -->|data, queued jobs| DB
    Worker -->|claims jobs| DB
    Worker --> AI
    Worker --> Mail
    API --> AI
    API --> Mail
    API --> Pay
    API --> Obs
    API -.-> Redis
    API -.-> Edge
    Worker -.-> Mautic
```

How a change reaches production:

| Service | Built by | Deployed by |
| --- | --- | --- |
| `apps/site` | `Site Build` in CI | Vercel, on every merge to `main` (project `craftmyfunnel-site`). It does not wait for CI. `deploy-site.yml` still deploys the old Render copy, then clears Cloudflare's cache; neither changes the live site, because its DNS no longer goes through Cloudflare's CDN |
| `apps/web` | `Web Build` in CI | Vercel, on every merge to `main` (project `fullstack`). It does not wait for CI |
| `apps/api` | `docker-ghcr.yml` pushes an image to GHCR | `deploy-oracle.yml` on merge to `main`, once CI has passed for that commit |
| Database schema | not built | `deploy-oracle.yml` applies pending migrations before it updates the API. To apply one earlier, for example before a web deploy that needs it, run `web-prisma-migrate.yml`; it waits for a reviewer's approval |

These files are in [`.github/workflows`](.github/workflows), and each one explains itself at the top. [docs/DEPLOYMENT_RUNBOOK.md](docs/DEPLOYMENT_RUNBOOK.md) is older and partly historical.

## Repository layout

| Path | Role |
| --- | --- |
| `apps/site` | Public marketing site, content and SEO |
| `apps/web` | Signed-in product UI, customer landing pages, the CMS (`/cms`), selected route handlers |
| `apps/api` | Core API, background workers, webhooks, AI runtime integration, health checks |
| `apps/api/src/extension` | Chrome extension ([its README](apps/api/src/extension/README.md)) |
| `apps/edge-fastapi` | Optional private edge runtime |
| `packages/db` | Shared database schema and client |
| `packages/toon-core` | Shared serialization helpers for AI context |
| `workers` | Small Cloudflare Workers: landing pages on connected domains, `robots.txt`, a keep-awake ping |
| `deploy/oracle` | Infrastructure for the API VMs |
| `deploy/aws/mautic` | Optional template for running your own Mautic server. The hosted product does not use it |

## Documentation

| Read | For |
| --- | --- |
| [docs/README.md](docs/README.md) | The documentation index |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the system fits together |
| [MASTER_SYSTEM_ARCHITECTURE.md](MASTER_SYSTEM_ARCHITECTURE.md) | The long version |
| [OPEN_ITEMS.md](OPEN_ITEMS.md) | Open work and known risks |

Some documents are historical. The code, the CI results on `main` and the health endpoints (`/health` on the API, `/api/health` on the web app) are the source of truth.

## Contributing

Help is welcome, and small help counts. You do not need to understand the whole system.

**Good places to start**
- Try the quick start and tell us exactly where it broke or confused you.
- Fix or simplify a document.
- Add a test for behaviour that has none.
- Improve accessibility or plain-language copy in the product.
- Propose a connector or integration you actually need.

**How**
1. For anything bigger than a small fix, open an [issue](https://github.com/Convospanai-outreach/fullstack/issues) or a [discussion](https://github.com/Convospanai-outreach/fullstack/discussions) first.
2. Branch from `main`, keep one topic per pull request, and include a test when behaviour changes.
3. Never commit secrets or real customer data.

**What to expect**
- `main` feeds a live service, so review is careful. It may take a while, and not every change will be merged.
- Contributions are accepted under the same [license](#license) as the rest of the code.

Not a coder? A star, a clear bug report or an honest account of how you do outreach all help.

## Security

Please do **not** open a public issue for a vulnerability. [Report it privately](https://github.com/Convospanai-outreach/fullstack/security/advisories/new).

## Responsible use

Only contact people you have a lawful basis to contact, honour every opt-out, and follow the anti-spam and privacy laws that apply to you, as well as the terms of LinkedIn, WhatsApp, Instagram and your email provider. The built-in checks help; they do not make you compliant on their own, and nothing here is legal advice.

## License

CraftMyFunnel AI is copyright 2026 Sudhisha Digital Private Limited, under the [Functional Source License 1.1, ALv2 Future License](LICENSE.md) (FSL-1.1-ALv2).

In short:
- You may use, change and share the code for any purpose except a **competing use**: offering it to others in a commercial product or service that replaces it or does much the same.
- Two years after a version is made available, you may also use that version under Apache 2.0.
- The CraftMyFunnel AI name and logo are not licensed to you.
- Third-party components keep their own licenses.

This summary is not the license; [LICENSE.md](LICENSE.md) is what applies. For anything it does not allow, [ask us](https://github.com/Convospanai-outreach/fullstack/discussions).
