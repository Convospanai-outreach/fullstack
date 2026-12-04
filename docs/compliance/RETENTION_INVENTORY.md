# Retention inventory

What the code deletes today, read from the source. It chooses no retention period. Every period is
`[OWNER TO FILL]` in `packages/ui/legal-facts.json`.

## Daily sweep

`apps/api/src/workers/handlers/retentionSweep.ts`, run once a day by `workers/worker-manager.ts`.
It only counts and logs unless `RETENTION_ENABLED=true`. Whether production sets it was not checked.
Each default below is a code default that an env var overrides, not a published period.

| Data category | Table | Rows the sweep matches | Code default | Period to publish |
|---|---|---|---|---|
| Background jobs and delivery queue records | Job | Succeeded or dead-lettered | 90 days | [OWNER TO FILL] |
| Background jobs and delivery queue records | OutboxEvent | Relayed | 30 days | [OWNER TO FILL] |
| Notifications | Notification | Read | 90 days | [OWNER TO FILL] |
| AI usage records | LLMUsageLog | All | 365 days | [OWNER TO FILL] |
| Email events | EmailEvent | All | 365 days | [OWNER TO FILL] |
| Landing page events | LandingEvent | All | 365 days | [OWNER TO FILL] |
| Server error records | ServerError | All | 30 days | [OWNER TO FILL] |
| Partner referral clicks | ReferralClick | Not linked to a referral | 90 days | [OWNER TO FILL] |

## Other deletion

| Data category | What the code does | When | Period to publish |
|---|---|---|---|
| Audit logs | `apps/api/src/scripts/archive-audit-logs.ts` deletes AuditLog rows older than 90 days (it deletes, it does not copy them elsewhere) | Only when someone runs it; no schedule was found | [OWNER TO FILL] |
| Connected-app (MCP) change requests and credentials | `apps/api/src/mcp/maintenance.ts` deletes change requests past their 7-day retention, expired codes and grants, and unused clients older than 7 days | Maintenance run | 7 days for change requests, already stated on /privacy |
| Leads | Deleted when a user deletes them (`/api/leads/[id]`, bulk delete) | On request | [OWNER TO FILL] |
| Account and workspace records | No automatic deletion found. /data-deletion asks people to email | By hand | [OWNER TO FILL] |
| Leads, campaigns and messages | No age-based deletion found. The sweep deliberately leaves Activity alone | Never automatically | [OWNER TO FILL] |

`/p/[slug]/data-deletion` only shows the page owner's deletion steps and contact. It deletes nothing.

## AI providers the code calls

| Provider | Called from (`apps/api/src`) | On the public list |
|---|---|---|
| OpenAI | `lib/aiService.ts` | Yes |
| Anthropic | `lib/aiService.ts` | Yes |
| Google Gemini | `lib/aiService.ts` | Yes |
| TypeSafe | `lib/ai/jev.ts` | Yes |
| DeepSeek | `lib/aiService.ts`, `modules/creator-funnel/playbookWizard.ts`, when `DEEPSEEK_API_KEY` is set | No, owner to confirm |
| Any OpenAI-compatible host | `lib/aiService.ts`, when `OPEN_MODEL_API_KEY` and `OPEN_MODEL_BASE_URL` are set | No, owner to confirm |

Firecrawl (`modules/email-campaigner/research/firecrawl.ts`) is a research service the code also calls and is
not on the public sub-processor list. Owner to confirm whether it belongs there.
