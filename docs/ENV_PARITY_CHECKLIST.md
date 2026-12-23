# Environment Parity Checklist

Use this file to keep Local, GitHub Actions, Render, Supabase, Redis/Upstash, payment, email, WhatsApp, and AI provider configuration aligned.

## Classification

- A: Required for base app deploy
- B: Required for auth
- C: Required for database
- D: Required only when feature enabled
- E: Future or not implemented

## Base App

| Variable | Class | Notes |
| --- | --- | --- |
| `NODE_ENV=production` | A | Required for production runtime. |
| `NEXTAUTH_SECRET` | A | Required - NextAuth/Google is the sole auth path. |
| `NEXTAUTH_URL` | A | Required - NextAuth/Google is the sole auth path. |
| `GOOGLE_CLIENT_ID` | A | Google OAuth client ID - sole sign-in provider, open signup. |
| `GOOGLE_CLIENT_SECRET` | A | Google OAuth client secret, same client as above. |

## Database

| Variable | Class | Notes |
| --- | --- | --- |
| `DATABASE_URL` | C | Supabase Postgres runtime URL. Use pooled connection when appropriate. |
| `DIRECT_URL` | C | Direct Supabase Postgres URL for migrations. |

Do not run destructive migration commands against production. Use `prisma migrate status`, `prisma migrate deploy`, and `prisma generate`.

## Cache And Queue

| Variable | Class | Notes |
| --- | --- | --- |
| `REDIS_URL` | D | Optional unless queue/cache features are enabled. |
| `UPSTASH_REDIS_REST_URL` | D | Optional Upstash path. |
| `UPSTASH_REDIS_REST_TOKEN` | D | Optional Upstash path. |

## Email And Google Workspace

| Variable | Class | Notes |
| --- | --- | --- |
| `SMTP_HOST` | D | Required only for SMTP send. |
| `SMTP_PORT` | D | Required only for SMTP send. |
| `SMTP_SECURE` | D | Required only for SMTP send. |
| `SMTP_USER` | D | Required only for SMTP send. |
| `SMTP_PASSWORD` | D | Required only for SMTP send. `SMTP_PASS` is also accepted as a fallback alias. |
| `SMTP_FROM_NAME` | D | Required only for SMTP send. |
| `SMTP_FROM_EMAIL` | D | Required only for SMTP send. |
| `GOOGLE_CLIENT_ID` | D | Required only for Google Workspace OAuth. |
| `GOOGLE_CLIENT_SECRET` | D | Required only for Google Workspace OAuth. |
| `GOOGLE_SEARCH_CLIENT_ID` | D | `apps/api`. Google search terms in setup. A client in a separate Google Cloud project from `GOOGLE_CLIENT_ID` (Google combines grants per project), with only `webmasters.readonly`. The button stays hidden until all three `GOOGLE_SEARCH_*` values are set. |
| `GOOGLE_SEARCH_CLIENT_SECRET` | D | Secret of the client above. |
| `GOOGLE_SEARCH_REDIRECT_URI` | D | `https://<web app host>/setup`, exactly as registered on that client. |

## WhatsApp

| Variable | Class | Notes |
| --- | --- | --- |
| `WHATSAPP_ENABLED` | D | Keep `false` until provider is selected and verified. |
| `WHATSAPP_ACCESS_TOKEN` | D | Meta Cloud API system access token — used for both message sending (`WhatsAppService`) and template listing (`TemplateGuard`). |
| `WHATSAPP_PHONE_NUMBER_ID` | D | Meta Cloud API phone number ID, used for sending messages. |
| `WHATSAPP_WABA_ID` | D | Meta Cloud API WhatsApp Business Account ID — a distinct resource ID from the phone number ID, used only for template listing. |

Normalized on 2026-09-12: both `WhatsAppService.ts` and `TemplateGuard.ts` now read `WHATSAPP_ACCESS_TOKEN` for the token (previously `TemplateGuard.ts` read `WHATSAPP_API_TOKEN`). `WHATSAPP_WABA_ID` is kept as its own variable since it identifies a different Meta resource than `WHATSAPP_PHONE_NUMBER_ID`.

## Billing

| Variable | Class | Notes |
| --- | --- | --- |
| `BILLING_ENABLED` | D | Keep `false` until test checkout and webhook are verified. |
| `RAZORPAY_KEY_ID` | D | Server-side billing key. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | D | Browser publishable key used by checkout UI. |
| `RAZORPAY_KEY_SECRET` | D | Server-side secret. |
| `RAZORPAY_WEBHOOK_SECRET` | D | Required for webhook verification. |

## AI Providers

| Variable | Class | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | D | Required only for Gemini generation. |
| `OPENAI_API_KEY` | D | Required only for OpenAI generation. |
| `ANTHROPIC_API_KEY` | D | Required only for Anthropic generation. |

AI calls should continue through the API service boundary so guardrails, billing, credit checks, and usage logging remain intact.

## Content Assets And Edge Runtime

| Variable | Class | Notes |
| --- | --- | --- |
| `CONTENT_ASSETS_ENABLED` | D | Keep `false` until service is live. |
| `CONTENT_ASSET_API_URL` | D | Required only when content asset generation is enabled. |
| `EDGE_RUNTIME_ENABLED` | D | Keep `false` unless private runtime is deployed and monitored. |
| `EDGE_NODE_URI` | D | Optional edge runtime endpoint. |
| `EDGE_NODE_URL` | D | Optional edge runtime endpoint alias. |
| `ON_PREM_AI_ENDPOINT` | D | Optional on-prem AI endpoint. |
| `EDGE_API_KEY` | D | Optional edge runtime credential. |

## Extension And CRM

| Variable | Class | Notes |
| --- | --- | --- |
| `EXTENSION_GATEWAY_ENABLED` | D | Keep `false` until Chrome extension sync is verified. |
| `EXTENSION_API_KEY` | D | No longer used: the Chrome extension connects from the web app (`/extension/connect`) and authenticates with a per-user sync token. Can be removed. |
| `EXTENSION_IDS` | D | Web only, optional. Comma-separated unpacked/dev extension IDs allowed on `/extension/connect`; the Chrome Web Store build is built in. |
| `CRM_ENRICHMENT_ENABLED` | D | Keep `false` until provider credentials and tests exist. |
| `HUBSPOT_ACCESS_TOKEN` | D | Required only for HubSpot sync. |
| `SALESFORCE_CLIENT_ID` | D | Required only for Salesforce sync. |
| `SALESFORCE_CLIENT_SECRET` | D | Required only for Salesforce sync. |
| `PIPEDRIVE_API_TOKEN` | D | Required only for Pipedrive sync. |
| `APOLLO_API_KEY` | E | Future enrichment provider. |
| `PEOPLE_DATA_LABS_API_KEY` | E | Future enrichment provider. |
| `PROXYCURL_API_KEY` | E | Future enrichment provider. |
| `NETJANA_ENABLED` | E | Keep `false`; integration is planning or provider-gated. |
| `NETJANA_URL` | E | Future or provider-gated. |
| `NETJANA_HMAC_SECRET` | E | Future or provider-gated. |

## Environment Targets

Local:

- May use local Postgres and Redis.
- Optional providers can remain unset.

GitHub Actions:

- Provision Postgres and Redis only in workflows that need them.
- Do not require optional provider credentials for build-only workflows.

Render:

- Set build timeout to 30 minutes.
- Provide base, auth, and DB variables before smoke deployment.
- Keep optional feature flags disabled until provider smoke tests are ready.

Supabase:

- Confirm pooled runtime URL and direct migration URL.
- Confirm latest migration `20260614173000_add_llm_usage_actor`.

Clerk:

- Confirm production publishable key and secret key.
- Confirm callback URLs match production app URLs.
