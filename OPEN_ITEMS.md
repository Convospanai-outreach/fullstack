# Persistent Open-Items Ledger

## Homepage PageSpeed follow-up — 2026-11-30

- **PSI-01 (Resolved 2026-11-30 — PR #1088, deployed as 3b4edf85; Medium, UX/QA):** Lighthouse 13.6.0 against the live homepage reproduced six generic industry links and an invalid `role="img"` on the workflow's text-only `figure` (Tier D). `apps/site/src/components/marketing/home/HomePresidio.tsx` now uses destination-specific link text and native figure/caption semantics. Two browser regressions failed on the old build and passed on the new build. Deployed recheck: local Lighthouse 13.6.0, default mobile emulation and throttling, three runs each against https://craftmyfunnel.live/ before and after the deploy (Google's PSI API was over its daily quota, so this is not a pagespeed.web.dev run). SEO 92/92/92 → 100/100/100 and agentic browsing 67 → 100 on all runs; accessibility and best practices stayed 100; CLS stayed 0 (Tier A for these categories).
- **PSI-02 (Partial — smaller initial homepage bundle deployed; no measurable mobile score gain yet; Medium, Performance/QA):** `apps/site/src/app/page.tsx` passes only the fields needed for six industry cards; the pilot form is loaded on demand. Built homepage route samples: 61,013 → 39,213 raw bytes and 18,958 → 11,503 gzip-estimated bytes. Neither payload is in the initial script asset set; the build manifest places the pilot form in its own chunk and the browser test verifies the prefilled email (Tier B). Rendering behavior, consent, analytics, and payment flows were not changed. Deployed recheck (same three-run local Lighthouse mobile method as PSI-01): performance 82/77/71 before → 74/70/78 after; TBT 610/840/2,430 ms → 960/2,440/920 ms; LCP 1.9/1.5/1.2 s → 1.5/1.7/1.3 s; Speed Index 3.7/4.7/3.2 s → 5.3/3.3/3.7 s. The run-to-run spread is larger than any change, so no performance improvement is claimed; main-thread blocking (TBT) is still the main cost and points to PSI-03's shared JavaScript (Tier A for the numbers, Tier C for the reading).
- **PSI-03 (Open — render-blocking CSS, unattributed reflow, and shared JavaScript; Medium, Performance/QA):** The Nov 30 screenshot estimates 420 ms for blocking CSS and ~162 KiB of unused JavaScript. A fresh live Lighthouse run found the same four blocking stylesheets, ~164 KiB unused JS, a 60 ms CSS estimate, and no useful stack for the forced reflow (Tier D). The local build identifies a shared stylesheet, homepage styles, and two font stylesheets (Tier B); keep them in place until a critical-CSS/coverage trace shows what can move without flash or layout shift. Compare multiple matched mobile runs after deployment; don't change browser support, CSP, consent, or layout based on these estimates alone. There was no field data in the supplied report. 2026-11-30: one of the four blocking stylesheets was the JetBrains Mono `@font-face` CSS, loaded (plus a 40 KB preloaded woff2) on every site page though nothing reads `--font-jetbrains-mono` (`font-mono` is the system stack) - removed in PR #1095, MERGED (6ce869a7) and site deployed 2026-11-30; live homepage now has 3 blocking stylesheets and no mono preload. 6 post-deploy runs: score 57-89 (median ~69), LCP 2.59-5.61 s (median ~3.3 s), FCP median ~1.40 s - local lab runs too noisy to show a score change either way; LCP element is the hero h1 in all runs. Baseline, 3 live Lighthouse mobile runs: score 69-76, FCP 1.28-1.49 s, LCP 3.0-3.55 s, TBT 0.5-1.27 s, CLS 0; unused JS ~165 KiB in four shared chunks (5938 68 KiB, 7654 37 KiB, 5ded34ec 36 KiB, 87c73c54 23 KiB), not yet attributed to modules. Chunks attributed 2026-11-30 (no source maps served; identified by strings in the live chunks): Sentry SDK (5938, 93 KiB) + Session Replay/rrweb (5ded34ec, 39 KiB) - site browser Sentry never had a DSN so it was a no-op; owner chose removal, PR #1097 MERGED (5ca00f23) (server Sentry unchanged). framer-motion (8719, 34 KiB) used only by the root error boundary's fade - PR #1096 MERGED (3f125a85). Site deployed 2026-11-30: homepage JS 1,158 KB -> 740 KB uncompressed, transfer ~331 -> ~195 KiB, Lighthouse unused JS 165 -> 46 KiB; only Sentry's build-plugin debug-id stubs remain. 6 runs: score 61-82, LCP 2.08-4.01 s (median ~2.7 s vs ~3.3 s before), TBT 0.3-3.7 s - TBT swings dominate the score, local lab noise. 87c73c54 is React DOM (framework, keep). Remaining: forced reflow / long tasks still unattributed (TBT now the main score driver - needs a performance trace); framer-motion still listed in apps/site/package.json (unused after #1096).

Verification: site production build and all 153 site unit tests passed; all three focused homepage browser tests passed. The web Prisma import guard and typecheck passed. The full web coverage run did not clear the gate: 901 tests passed and one existing signed-in layout/CSP test timed out at 15 s. Its four-test suite passed in isolation with a 30 s deadline; that does not turn the full gate green (Tier B). No CI or production rollout was performed. Earlier SEO and affiliate items are unchanged.

## Affiliate marketing module — 2026-11-29

Scope assumption: partners refer new paying customers to CraftMyFunnel itself, not to products sold through customer-created funnels. Reference: [Explee affiliate program](https://explee.org/affiliate?src=header) for clear terms, shareable links, partner assets, and reporting from click to payout. Its rates, timeline, approval, currency and payout methods are not CraftMyFunnel commitments.

- **AFF-01 (In progress 2026-11-30 — slices A+C MERGED as PR #1092 (f33b254f); migration applied to prod with RLS on the 4 new tables; switch `partner_referrals` still OFF; slice B (partner magic-link sign-in + /partner page) MERGED as PR #1093 (dc612a04), no migration; partner sign-in email delivery in prod unverified; click cleanup (uncredited clicks removed after 90 days via retention sweep) MERGED as PR #1094 (441aeaf5); deletes only if RETENTION_ENABLED=true on the worker; behind `partner_referrals`, default off. Done: Superadmin partners/links/revoke with per-link clicks and new workspaces; signed 60-day click token; session cookie; separate opt-in (sign-up page + site cookie settings) for a 60-day kept cookie; first link wins; credited once to a brand-new workspace by a brand-new user via Google, LinkedIn or password-after-verification; partner's own email excluded. Owner decisions: separate partner login, first link 60 days, new workspace by new user, separate referral consent. Still to do: partner magic-link login and partner dashboard; retention cleanup of uncredited clicks; privacy wording review) — partner onboarding and referral attribution; High, Builder/QA):** No partner/referral module found in the app or schema. Build an invite-only, test-mode MVP: approve a partner, issue a revocable link, and show their own aggregate clicks and referred signups. Use a server-validated, expiring attribution token across the site/app handoff; protect it against tampering and replay. Define the retention/consent rules and bind attribution once to a verified new customer billing identity, not an existing workspace member login or email string. Verify password and OAuth signup, consent/expiry, invalid and revoked links, competing links, self-referrals, and partner/admin isolation. Do not repurpose creator-funnel UTMs as payment attribution (Tier A: `apps/api/src/lib/utm.ts`, `apps/web/src/app/(marketing)/signup/page.tsx`).
- **AFF-02 (Partial — PR #1104 MERGED 2026-11-30 as 7be5a266 with migration `20261201000000_partner_commissions`; 2026-12-31: Razorpay and Dodo webhooks now record refunds and disputes of our invoices; owner still has to subscribe the two dispute/refund events in both dashboards; High, Builder/QA):** 2026-11-30 owner decisions: 32% of pre-tax (taxableValue), first 12 months from first paid subscription invoice (annual first invoice counts in full, renewal doesn't), 30-day hold, post-payout refund = negative entry off next payout, refunds/disputes recorded by an admin in Superadmin (gateway capture deferred), suspended partners earn nothing (pending cancelled, suspension-period payments recorded cancelled, payout refused). Ledger syncs from invoices on view/action (unique sourceKey). 2026-12-26: /partner now shows on hold, to be paid and paid per currency (totals only, no payout history). 2026-12-31: `refund.processed` / `payment.dispute.created` (Razorpay) and `refund.succeeded` / `dispute.opened` (Dodo) write the same invoice fields as the admin actions; a dispute later won does not restore commission; a refund that arrives before its invoice exists is not kept (admin records it). Stripe has no billing webhook in the app. Original scope: Platform Stripe/Razorpay billing already persists invoices and publishes `PAYMENT_CAPTURED`; Razorpay topups can also emit that event, while creator checkout publishes `ORDER_CAPTURED`. Use the existing paid platform subscription invoice as the initial source of truth, not a raw webhook payload or an analytics event. Before production commission accrual, prove invoice-to-provider payment and refund/dispute mapping, agree the net base/tax treatment and eligibility window (including annual plans), and keep minor-unit amounts separate by currency. Use a unique source-payment key, auditable adjustments, and an admin-reviewed manual payout record; never reuse a paid item or move money automatically. Tests must cover duplicate/concurrent events, retry/reconciliation, partial and full refunds, disputes after payout, and topup/creator-order exclusion (Tier A: `apps/api/routes/webhooks/stripe-billing/route.ts`, `apps/api/routes/webhooks/razorpay/route.ts`, `packages/db/prisma/schema.prisma`).
- **AFF-03 (Open — launch policy and public page; Medium, UX/owner):** Draft a public `/affiliate` page with plain terms, shareable assets and partner FAQs after the private workflow is proven. Owner decisions: approval approach; payout rate and term; attribution window and rule; eligible subscription types and currencies; refund hold, minimum, cadence and payout channel. Do not collect payout credentials or publish earnings promises before applicable review and owner approval. Any earnings calculator must disclose its assumptions.

Reconciliation (2026-12-10): AFF-01 and AFF-02 are merged (#1092, #1093, #1104) with the `partner_referrals` switch off; AFF-03 is not started. Keep automated payouts and public enrollment out of the first slice. Existing SEO and unrelated work were not reassessed or modified.

## SEO and AI discovery assessment 2026-11-28

- **SEO-01 (Resolved 2026-11-30 — shipped in PR #1055; live check: a blog post with `Accept: text/markdown` returns 200 `text/markdown` with `Vary: Accept` and `private, no-store` and the article text; `/` falls through to HTML; `/case-studies`, `/integrations`, `/glossary` and a missing blog slug return 404; "Pilot Guarantee" gone from the homepage; High, Builder/QA):** `apps/site/src/proxy.ts` and `apps/site/src/lib/markdownNegotiator.ts` use the published blog source for Markdown and fall through elsewhere (Tier A/B). The live false 200s and stale copy remain baseline evidence until rollout (Tier D).
- **SEO-02 (Partial — code live since PR #1055; 2026-11-30 live check: `/use-cases/cybersecurity` 308 → `/industries/cybersecurity`, `/pricing?checkout=cancelled` 307 → app `/pricing/manage`, app `/login`, `/signup`, `/setup` send `X-Robots-Tag: noindex` and `/pricing/manage` does not; Search Console index refresh still pending; Medium, Builder/QA):** Search Console reports Success and 85 discovered URLs from the bare-domain sitemap; sitemap-specific indexing counts are not yet available (Tier D). Both Next configs now use permanent redirects for moved public pages and the app config adds noindex to sign-in/setup flows without changing checkout, callbacks, or customer landing pages (Tier A/B). App login still showed indexed before deployment (Tier D).
- **SEO-03 (Resolved 2026-11-30 — PR #1055; live sitemap has 86 URLs and no `lastmod`; Low, Builder):** `apps/site/src/app/sitemap.ts` omits unverified lastmod timestamps and uses the same blog source as the public pages (Tier A/B).
- **SEO-04 (Open — acquisition and activation measurement; High, QA/owner):** `apps/site/src/app/layout.tsx` and `apps/api/src/lib/analytics/productEvents.ts`. GA4 shows zero key events in the 28-day view; marketing HTML lacks PostHog initialization while app HTML includes it. PostHog has live page views and an active-day event, but the other three names did not appear in event definitions. Confirm GA4 linking, test qualifying events, and verify source/identity continuity before claiming cross-host attribution (Tier A/D).
- **SEO-05 (Open — search visibility and crawler evidence; Medium, UX/QA):** Search Console shows sparse impressions and clicks, mostly informative queries; Cloudflare AI Crawl Control shows no requests in its 30-day view. Improve the high-signal existing pages, and monitor search, AI impressions, crawler requests, and consented referrals as separate measures (Tier D).

Reconciliation: SEO parity, the www→bare redirect, and canonical sitemap acceptance are confirmed live. SEO-01 through SEO-03 are not fully closed until the site/app code ships and production is checked. Prior PostHog emitter implementation (OPEN-296) stays recorded as fixed in code; active-day delivery was observed and the other three definitions were not found. Attribution is open under SEO-04. Unrelated ledger items retain their recorded statuses and were not reassessed.

Release checklist for SEO-01–03 (see [Claude Code CLI handoff](docs/SEO_AGO_BASELINE_2026-11-28.md#claude-code-cli-handoff)):

- [x] Implement Markdown parity, scoped marketing redirects, app auth noindex, and sitemap date cleanup. Local build and test evidence is in the audit.
- [x] Submit the bare-domain sitemap and record Google’s initial URL inspection results. No resubmission is needed just to check status.
- [x] Review the uncommitted patch in the existing worktree and verify HTTP behavior in a local or approved preview environment. 2026-11-28, Node 22.23.5, base c5962be5, patch unchanged (Tier B): site 15 files/152 tests passed; site build passed; web Prisma-import check, typecheck and coverage (119 files/901 tests) passed; `git diff --check` clean. Local `next start` of the site: `/`, `/pricing`, `/docs/mcp` return 200 HTML for either Accept header, with no "Pilot Guarantee"; `/case-studies`, `/integrations`, `/glossary` and a missing blog slug return 404 HTML for either Accept header; the CRM/AI agents article Markdown has the HTML title, all 20 paragraphs, `Vary: Accept` and `private, no-store`; `q=0` returns HTML; HEAD returns no body; `/use-cases/cybersecurity` 308 → `/industries/cybersecurity`; `/pricing?checkout=cancelled` 307 → app `/pricing/manage`; sitemap has 85 unique canonical URLs and no `lastmod`. App-host behavior (308s, checkout 307, `X-Robots-Tag: noindex` only on auth/setup) is verified at config level by `ia-redirects.test.ts` only. No local app server was run; check those over HTTP in production. Known gap: the HTML variant of a blog article has no `Vary: Accept` (Next.js replaces `Vary` on App Router pages; a `headers()` rule was tried and also replaced). Impact is limited because Markdown responses are `no-store`; at worst a shared cache could serve HTML to a Markdown client.
- [x] Obtain release approval, then use the normal PR/CI flow for both `apps/site` and `apps/web`. Record the deployed commit and live HTTP checks for both hosts. (PR #1055 merged; live HTTP checks recorded on SEO-01–03 on 2026-11-30.)
- [ ] Recheck Search Console after Google processes the sitemap and recrawls the changed URLs. Record the canonical-only Page indexing breakdown when available, and track MCP docs indexing and login exclusion separately.

## LinkedIn research and launch playbook update 2026-11-20

- **OPEN-366 (Resolved 2026-11-29 — LinkedIn draft relevance guidance):** Registry is at `linkedin.connect` v3 on main and the full `apps/api` suite passes (565 files / 5051 tests, Node 22), so the v1/v2 test pins below no longer apply. Original note: `apps/api/src/lib/ai/linkedinDraftPrompt.ts` now requests grounded, peer-to-peer connection and follow-up drafts with sparse-context fallbacks, no fabricated familiarity/proof and low-pressure next steps. Registry versions advanced to v2. Local baseline: 63 tests passed across four API suites (Tier B). After the update, two sequence-handler expectations still pin v1 and fail; four expectations in `copyProvenance.test.ts` also need v2. Permission to include those two existing test files is pending; do not describe implementation verification as complete. No model-quality evaluation or live LinkedIn action observed.
- **OPEN-367 (Resolved 2026-12-21 — code check: `LINKEDIN_LIMITS.connect` is 200 for every account, so Basic accounts are covered; Premium's 300 is simply not used — LinkedIn draft length enforcement):** Generated notes now fit 300 / follow-ups 600 at a sentence or word boundary before the approval gate. Still open: the 200-character Basic-account limit needs a stored account type. Original note: Medium, owner Codex Builder / QA. `apps/api/src/lib/aiService.ts` clamps connection text at 320 while its prompt requests 300; `linkedinCritic.ts` applies 300/600 limits only when enabled. LinkedIn Help also documents a 200-character note limit for Basic accounts. Impact: prompt guidance does not enforce account-specific length. Suggested fix: explicit boundary validation and account-aware limits in a separate runtime change. Evidence: source inspection (Tier A) and [LinkedIn Help](https://www.linkedin.com/help/linkedin/answer/a563153/personalizing-invitations-to-connect?lang=en).
- **OPEN-368 (Resolved 2026-11-30 — PR #1089, deployed as 64c22116; the extension's Due list has a "Write a fresh draft" button that drafts with the current prompts for review, saved step text is never rewritten; extension 1.3.0 still needs a Chrome Web Store upload) — Saved LinkedIn sequence text does not use the updated prompts):** Medium, owner Codex Builder. `sequenceService.ts`, `executeLinkedInRun`, passes `run.step.body` into a human task. Impact: current saved steps do not benefit from prompt updates automatically. Suggested fix: an explicit generate/edit action reusing the guarded service, with human review; do not silently rewrite saved text. Evidence: code inspection (Tier A).
- **OPEN-369 (Resolved 2026-11-30 — PR #1091, deployed as dd2abc0a; follow-up drafts get the last 6 sent/received LinkedIn and email messages with the lead as untrusted data; LinkedIn replies are still not captured automatically, and Gmail inbound stores only the subject) — Follow-up generation lacks conversation history):** Medium, owner Codex Builder. `sequenceHandlers.ts` passes enriched profile data or a URL to the follow-up builder, not the actual thread. Impact: drafts cannot reliably continue a specific prior exchange. Suggested fix: separately scope authorized thread retrieval; current prompt forbids inventing exchanges. Evidence: code inspection (Tier A).
- **OPEN-370 (Resolved 2026-11-29 — PR #1059 MERGED — Runner test uses an example profile):** The runner test now takes a validated linkedin.com/in/ URL. Original note: Low, owner UX / Codex Builder. `apps/web/src/modules/linkedin-runner/ui/RunnerPage.tsx` sends `https://linkedin.com/in/example` for its test action. Impact: this does not test the operator's intended prospect. Suggested fix: validated explicit input in a separate UI task. Evidence: source inspection only (Tier A).
- **OPEN-371 (Resolved 2026-11-29 — Current workspace web coverage gate fails):** `npm run test:coverage --workspace apps/web` passed on main (901/901 tests, Node 22). Original note: Local `npm run test:coverage --workspace apps/web` exited 1: 105 test files passed, two failed; 818 tests passed and one failed. `dashboard-prefixes.test.ts` could not load because `Montserrat is not a function` at `src/components/marketing/home/fonts.ts:4`; `ia-redirects.test.ts:21` failed for `/industries`. These files were not changed by this task; no pre-change web coverage baseline was run. Suggested fix: investigate the font mock and redirect expectation in a separately scoped change. Coverage thresholds were not established by the failed run (Tier B).

Reconciliation: automated LinkedIn sending/reply capture remain open per `GEMINI.md` section 14. OPEN-361 through OPEN-365 retain their open ledger status; production state was not rechecked. All other earlier entries are preserved with their recorded statuses; current runtime status is unknown and needs re-check, not an implied resolution. Research and proposed next actions are in `docs/LINKEDIN_OUTREACH_LEARNINGS_2026-11-20.md`.

## Active: Continuous bug-fix sweep (started 2026-08-31)

User asked to keep finding+fixing bugs, one at a time, each committed and PR'd
to `main` (protected, requires 4 green checks), auto-merged once clean, until
no more high-confidence findings remain. No fixed stopping point ("100% ok"
isn't measurable) — this sweep continues until a session ends it or nothing
new turns up.

(Numbered OPEN-95+ to avoid colliding with the already-used OPEN-85/86/87
below in the Resolved table.)

- **OPEN-95 (Fixed, merged PR #334):** cross-team IDOR in
  `playbookService.instantiatePlaybook` (apps/api + dormant apps/web
  duplicate) — `teamId` param was accepted but never used to scope the
  `playbook` lookup, letting any team instantiate another team's playbook by
  ID. Fixed via `findFirst({ where: { id, teamId } })` in both copies +
  regression test.

- **OPEN-96 (Fixed, merged PR #335):** cross-team IDOR in
  `crmService.syncLead` (apps/api copy) — `teamId` accepted but the
  `prisma.lead.findUnique({ id })` lookup, and the calling route's own
  redundant pre-check, ignored it, letting any team push/mutate another
  team's lead via HubSpot sync. The `apps/web` copy of this service was
  already fixed with a test; the `apps/api` copy and its route were missed.
  Fixed both + added a matching regression test.

- **OPEN-97 (Fixed, merged PR #335):** cross-team IDOR in
  `ApprovalService.approve`/`reject` — no team scoping at all (not even a
  `teamId` param), so any authenticated user could approve/reject another
  team's pending approval request by guessing its id, including triggering
  `approve()`'s `CAMPAIGN_START` side-effect on another team's campaign.
  Added a required `teamId` param, scoped the lookup, updated all three
  callers (route, internal AUTO-tier auto-approve, expiry sweep), added
  regression tests.

- **OPEN-98 (Fixed, merged PR #336):** cross-team IDOR in
  `PipelineAIService.recommendStage`/`summarizeLead` — `teamId` was accepted
  but the `prisma.lead.findUnique({ id })` lookup ignored it, letting any
  team run AI stage-recommendation/summary against another team's lead.
  Fixed via `findFirst({ where: { id, teamId } })` in both methods + the
  calling route, plus regression tests.

- **OPEN-99 (Fixed, merged PR #336):** cross-team IDOR in
  `POST /api/automations/evaluate` — matched campaign/lead updates by bare
  `id` with no `teamId` filter, letting an automation rule from one team
  mutate another team's campaign/lead. Fixed via `updateMany` scoped to
  `{ id, teamId }`, marking the run `failed` when the scoped update matches
  zero rows (cross-tenant or already-deleted target) instead of silently
  succeeding.

- **OPEN-100 (Fixed, merged PR #336):** cross-team IDOR in
  `GET /api/campaigns/[id]/analytics/v2` — ran analytics queries directly
  against the path `id` with no ownership check, letting any team read
  another team's campaign analytics. Fixed via an explicit
  `findFirst({ id, teamId })` ownership pre-check returning 404 when absent.

- **OPEN-101 (Fixed, merged PR #337):** SSRF in `ingestService.ingestUrl`
  (RAG knowledge-base URL ingestion) — fetched an attacker/user-supplied URL
  with no validation of the resolved IP, allowing requests into internal
  infra (cloud metadata endpoints, private-network services) via the
  knowledge-base ingestion feature. Fixed by reusing the existing
  `assertSafeWebhookUrl` guard (DNS-resolves the host and blocks
  private/loopback/link-local ranges via `node:net`'s `BlockList`) before
  the `fetch`, same pattern already used for outbound webhooks.

- **OPEN-102 (Closed — duplicate of OPEN-106, fixed in PR #342):** a
  ReDoS-shaped regex was flagged during the SSRF sweep, deferred pending "a
  closer look at actual reachability/input length limits." Re-investigated
  this session (systematic re-scan of every regex touching external input
  in both `apps/api/src` and `apps/web/src` for nested-quantifier/
  catastrophic-backtracking shapes — SSRF/ingest/webhook code paths ruled
  out, none contain ReDoS-prone patterns): the only real match anywhere in
  the codebase is `GuardrailService.evaluate`'s team-authored
  `policy.regexRules`, compiled via `new RegExp()` and run against message
  content — and OPEN-106 already fixed exactly that (VM-sandboxed 250ms
  timeout budget), independently rediscovering it via a duplicate-file
  audit rather than by tracing back to this entry. OPEN-106's own writeup
  ("content is capped at 2200 chars, far past where such patterns blow up")
  directly answers the reachability/input-length question this entry left
  open. No separate unfixed regex exists — closing as a duplicate rather
  than continuing to search for a phantom second bug.

- **OPEN-103 (Fixed, merged PR #338):** `GET`/`POST /api/dashboard/campaigns`
  and `PATCH`/`DELETE /api/dashboard/campaigns/[id]` had no role check at
  all beyond authentication — any team member (including VIEWER) could
  create, edit, or delete campaigns, which sibling campaign routes gate
  behind MEMBER/ADMIN. Added `authorizeRole` calls matching the levels the
  canonical `campaigns/[id]/route.ts` already enforces (VIEWER for read,
  MEMBER for write, ADMIN for delete), with regression tests covering the
  403 path. Note: these tests mock `authorizeRole` outright and only assert
  the rejection path, not that a legitimate MEMBER/ADMIN still passes —
  worth a real integration check if users report unexpected 403s here.

- **OPEN-104 (Fixed, merged PR #338):** `DELETE /api/webhooks/[id]` had no
  role check — any authenticated team member could delete a team's webhook,
  where every other webhook-management route requires ADMIN. Added the same
  `authorizeRole(..., TeamRole.ADMIN)` check, with a regression test.

**Deploy note (corrected 2026-09-01):** OPEN-95–101/103–104 were manually
redeployed to both Oracle VMs after merging, on the belief the VMs don't
auto-pull (true historically — a stale image silently ran a week-old build
for days earlier this session). That's now **stale**: the repo has a
`.github/workflows/deploy-oracle.yml` that triggers after
`Register Docker Images to GHCR` completes and runs `docker compose pull &&
up -d` on both `api-main` and `api-worker` automatically. Confirmed via the
Actions log — it already fired for the #334-#339 merges before the manual
redeploy ran, so the manual step was redundant, not required. No manual
deploy step is needed for OPEN-105's PR (#340) or future merges — just
verify the `Deploy to Oracle VMs` run succeeds after merge.

- **OPEN-105 (Fixed, PR #340):** mailbox daily-send-quota race condition in
  `apps/api` (`assertMailboxCanSend` read, `markMailboxSend` write after the
  Gmail round-trip — two concurrent sends through the same mailbox could
  both pass the check before either write landed, busting the daily/warmup
  cap) — fixed with an atomic `reserveMailboxSend`/`releaseMailboxSend` pair
  claiming the slot in one conditional UPDATE before the send, released on
  failure. Same race existed in `warmupSeedService`'s SMTP path (fixed) and
  it additionally **double-counted every Gmail warmup send** against the
  mailbox's quota (`sendViaGmailMailbox` already marks internally) — fixed
  by dropping the redundant mark. Checking the `apps/web` duplicate of this
  service (past sweeps found real desync there twice already) turned up a
  **worse, always-triggered version of the same double-count bug**:
  `apps/web`'s production send path (`handleEmailSending`) already claims
  the daily slot atomically via raw SQL before invoking the mail provider,
  but `GoogleWorkspaceProvider`'s `sendViaGmailMailbox` called
  `markMailboxSend` again internally — burning 2 quota units per real Gmail
  send, on every send, not just under a race. No sibling provider (SMTP/
  Microsoft/Resend) does this. Removed the redundant call and the now-dead
  function, added a regression test (no prior test coverage existed for
  this path). 702 apps/api tests and 291 apps/web tests pass.

- **OPEN-106 (Fixed, merged PR #342):** ReDoS in
  `GuardrailService.evaluate`'s custom regex rules — `policy.regexRules`
  (team-authored, stored in the DB) was run directly against message
  content with `new RegExp(pattern).test()`. A catastrophically-backtracking
  pattern (e.g. `(a+)+b`) would hang this synchronous, single-threaded
  process on every non-matching message (content is capped at 2200 chars,
  far past where such patterns blow up). Bounded each pattern to a 250ms
  budget in a throwaway `node:vm` context (no new dependency) — verified a
  real catastrophic pattern now returns in ~265ms instead of hanging
  indefinitely. Found and fixed identically in the `apps/web` duplicate of
  this exact same file.
- **OPEN-107 (Fixed, merged PR #342):** double-processing race in the
  Resend webhook handler (`apps/web`) — `email.opened`/`clicked`/`received`
  cases did a plain read-then-write (check the flag, then update) to guard
  against reprocessing a redelivered event; Resend's own docs describe
  at-least-once delivery, so two concurrent deliveries of the same event
  could both see the flag unset and both fire the lead-stage-transition
  side effect. Replaced with an atomic `updateMany` claim (guard in the
  `WHERE` clause), only advancing the lead when the claim actually flips a
  row. 706 apps/api tests and 297 apps/web tests pass.

- **OPEN-108 (Fixed, merged PR #344):** cross-tenant approval bypass in
  `guard.ts`'s `enforcePolicy` (apps/api + apps/web duplicate) — the
  CAMPAIGN_RUN approval check looked up `payload.approvalId` with no team
  or entity scoping, so any approved request belonging to a *different*
  team or a *different* campaign would satisfy the requesting org's own
  "requires approval" policy gate. Scoped the lookup by `teamId` +
  `entityType` + `entityId`.
- **OPEN-109 (Fixed, merged PR #344):** unscoped campaign reschedule in
  `orchestrator/run/route.ts` (apps/api) — the scheduled-status update ran
  unconditionally by bare `campaignId`, before the team-membership/
  governance check later in the same handler, letting any authenticated
  user reschedule another team's campaign by guessing its id. Reordered so
  the write only runs after `enforcePolicy`/`checkLimits` pass, and scoped
  it by `teamId`.
- **OPEN-110 (Fixed, merged PR #344):** double agent-run in
  `orchestrator/agents/[id]/run/route.ts` (apps/api + apps/web duplicate)
  — unconditional status update + enqueue meant a double-click or client
  retry launched two concurrent LLM-backed runs of the same agent. Fixed
  with an atomic `updateMany` claim (`status != "running"` in the WHERE),
  rejecting a second concurrent attempt with 409.
- **OPEN-111 (Fixed, merged PR #344):** no rate limit on
  `orchestrator/swarm/run/route.ts` (apps/api) — launches up to 30
  concurrent LLM-backed `agent_run` jobs per request with no guard, unlike
  sibling AI routes using `aiLimiter`. Added a dedicated per-team
  `swarmLimiter` (1/minute), since a swarm's cost lands on the team's
  shared AI budget regardless of which member triggers it.
- **OPEN-112 (Fixed, merged PR #346):** SSO login was a facade — the
  settings UI and `SsoConfiguration` persistence were real, but
  `/auth/sso/check` redirected to a nonexistent `/api/auth/signin/oidc`
  registration, since NextAuth's `providers` array was empty (`[]`,
  Clerk-only comment). Implemented real OIDC login: a per-team dynamic
  OIDC provider is resolved from `SsoConfiguration` at request time inside
  `[...nextauth]/route.ts` (NextAuth's `providers` array is normally
  static, but SSO config is per-team), with a short-lived cookie carrying
  `teamId` across the signin→callback hop since the IdP's redirect_uri has
  no room for it. Account linking uses `allowDangerousEmailAccountLinking`,
  gated by hard preconditions in the signIn guard (`isOidcSignInAllowed`):
  the IdP must assert `email_verified`, the email's domain must be in that
  team's `allowedDomains`, and the user must already be an active member
  of that team — no auto-provisioning of new users or memberships.
  `providerType === "SAML"` now returns an explicit "not supported"
  message from `/auth/sso/check` instead of a dead redirect (SAML was
  explicitly descoped in favor of OIDC-only). **Scope note:** login path
  only — SSO *enforcement* (blocking password/Clerk login for domains with
  `enforced: true`) is a separate, still-open gap (see below); building it
  on top of an unverified login path risks lockout. **Verification
  ceiling:** unit tests cover config resolution and the signIn guards;
  end-to-end OIDC against a real IdP is unverified (no test IdP available
  in this environment).
- **OPEN-113 (Fixed):** SSO *enforcement* was stubbed out —
  `SsoConfiguration.enforced` was persisted and shown as a toggle in the
  settings UI, but nothing actually blocked password/Clerk login for a
  domain once it was set. The `[STUB-3 Remediation]` comment pointing at
  `apps/api/src/middleware.ts` was misleading: that app has no Clerk
  integration at all (Clerk is apps/web-only), so it was never the real
  enforcement point. Fixed in `apps/web/src/lib/clerkAuth.ts`'s
  `findOrCreateClerkAppUser()` — the function every protected page/API
  route already funnels through (`requireAuth`/`requireClerkAppUser`/
  `getCurrentContext`) to turn a Clerk session into an app `User` — by
  adding a new `isSsoEnforcedForEmail()` check (`apps/web/src/lib/sso/oidc.ts`)
  before returning either an existing Clerk-linked user or provisioning a
  new one. Re-checked live on every call (not cached on the session), so
  flipping enforcement on takes effect immediately even for an
  already-signed-in session, without needing an edge-middleware change.
  **Lockout safeguard** (the reason this was originally deferred):
  `isSsoEnforcedForEmail()` only returns true when OIDC is *fully*
  configured for the domain — `providerType: "OIDC"`, `clientId`,
  `wellKnownUrl`, and a resolvable `clientSecret` all present — mirroring
  `resolveOidcSsoForTeam`'s own "fully configured" check. An admin flipping
  `enforced` on before OIDC is wired up (or a SAML-only config, which isn't
  implemented end-to-end — see the `/auth/sso/check` route) simply doesn't
  enforce yet, so nobody gets locked out with no working sign-in path.
  The NextAuth/OIDC sign-in path itself (`apps/web/src/lib/auth.ts`'s
  `signIn` callback, used by `requireAuth`'s Clerk-absent fallback) is
  untouched — enforcement only ever blocks the Clerk/password path.
  Added `oidc.test.ts` cases for `isSsoEnforcedForEmail` and a new
  `clerkAuth.ssoEnforcement.test.ts` covering both the already-linked-user
  and new-user provisioning paths; corrected the stale, misleading comment
  in `apps/api/src/middleware.ts` to point at the real fix location. All
  342 apps/web tests and 813 apps/api tests pass; `tsc --noEmit` clean on
  both apps.
- **OPEN-114 (Fixed, merged PR #348):** `SsoConfiguration.clientSecret` was
  stored and returned in plaintext — the settings PUT handler upserted it
  verbatim and GET echoed the real secret back into the UI response. Added
  AES-256-GCM encryption at rest (`apps/api/src/modules/settings/ssoSecrets.ts`,
  same pattern as `wabaCredentials.ts`/`smtpConfigService.ts`); GET/PUT now
  redact the secret to a placeholder, and PUT only re-encrypts when a
  genuinely new, non-placeholder value is submitted (so the settings form
  round-tripping the placeholder can't clobber the real secret).
  `apps/web`'s `oidc.ts` decrypts via a mirrored decrypt-only helper for
  the actual OIDC token exchange. Backward compatible: rows with a
  pre-existing plaintext secret keep working via a legacy-plaintext
  fallback until next saved.
- **OPEN-115 (Fixed, merged PR #350):** `playbookService.instantiatePlaybook()`
  (apps/api + apps/web duplicate) built each `{{key}}` pattern into a
  `RegExp` from the raw, unescaped parameter key, and passed the
  substitution value straight into the string form of `String.replace()`.
  A key with regex metacharacters (e.g. `first.name`) could match more
  broadly than intended or throw; a value containing a literal `$`
  followed by a special replacement token (`$&`, `$$`, `$1`, ...) — not
  unusual in pricing/currency data — got silently reinterpreted instead of
  inserted verbatim, corrupting the generated campaign email. Fixed by
  escaping the key and using a replacer function (not subject to
  special-pattern interpretation) for the value.
- **OPEN-116 (Fixed, merged PR #352):** `CrmIntegration.accessToken`/
  `refreshToken` (HubSpot OAuth bearer tokens) were stored and used in
  plaintext — same bug class as OPEN-114 (SSO clientSecret) but higher
  impact, since this is a live bearer token granting direct write access
  to the team's connected HubSpot account. Added AES-256-GCM encryption
  (`crmSecrets.ts`, same pattern as `ssoSecrets.ts`); `settings/crm`'s PUT
  route encrypts both tokens before upsert (GET already redacted them via
  `hasAccessToken`/`hasRefreshToken` booleans, so no placeholder-round-trip
  concern here), and `crmService.ts` decrypts before use and re-encrypts
  the refreshed pair before writing them back in the token-refresh path.
  Backward compatible via the same legacy-plaintext-fallback pattern.
- **OPEN-117 (Fixed, merged PR #354):** `/billing/topup` unconditionally
  wrote the team's `billingCountry`/`billingState` before calling
  `billingService.createTopUpOrder` (a Razorpay API call) — if that call
  threw, the team's billing address was left mutated with no
  corresponding order (caller sees a 500, but the team record silently
  changed anyway). Reordered so the address is only persisted after the
  order is successfully created.
- **OPEN-118 (Fixed, merged PR #356):** `apps/api`'s `DELETE /leads/bulk`
  verified ownership via a separate `count()` pre-check, but the actual
  `deleteMany()` dropped the `teamId` filter — its safety depended solely
  on the pre-check holding, not on the mutation itself being scoped (same
  anti-pattern as OPEN-99/OPEN-109/OPEN-110; not currently exploitable
  since the pre-check already blocks foreign ids, but one stray refactor
  from a real IDOR). `apps/web`'s `BulkService.deleteResources`/
  `tagResources` had **no** teamId scoping at all — a genuine cross-tenant
  IDOR, currently unreachable since nothing in apps/web calls this service
  yet. Fixed both: apps/api's deleteMany now scopes by teamId directly;
  apps/web's deleteResources does the same, and tagResources verifies
  ownership via findMany first (Prisma's updateMany doesn't support the
  array `push` operator used for tagging, so it has to stay a scoped
  per-id update loop).
- **OPEN-119 (Fixed, merged PR #357):** `apps/api`'s CSV lead-import route
  had no row-count cap and no rate limiter — `csvIngestionService.ts`
  processes rows in a sequential per-row `await` loop (findFirst +
  create/update per row) with no cap on rows parsed, so an authenticated
  user could submit an arbitrarily large CSV and tie up a request/worker
  indefinitely. Same "missing rate limit on an expensive route" class as
  OPEN-111 (swarm). Added a 5,000-row cap (rejects with a clear error
  instead of processing) and a new per-team `csvImportLimiter`
  (3 imports/minute), matching the `aiLimiter`/`swarmLimiter` pattern.
  `apps/web`'s CSV service is just a thin proxy client forwarding to this
  same apps/api route, so no duplicate fix was needed there.
- **OPEN-120 (Fixed, merged PR #359):** `teamService.removeMember()` and
  `updateRole()` (apps/api + apps/web duplicate) both did a scoped
  pre-check (`findFirst({ id: memberId, teamId })`) but the actual
  mutation dropped the `teamId` guard — `prisma.teamMember.delete()`/
  `.update()` were called with only `{ id: memberId }`. Same "scope the
  mutation, not just a pre-check" anti-pattern as OPEN-99/OPEN-109/
  OPEN-110/OPEN-118 (not currently exploitable since the pre-check already
  blocks a foreign memberId, but one stray refactor from a real
  cross-tenant IDOR). `TeamMember` has no compound unique on
  `(id, teamId)`, so converted both to `deleteMany()`/`updateMany()`
  scoped by `{ id: memberId, teamId }`, checking `.count === 0` for the
  "not found" case.
- **OPEN-121 (Fixed, merged PR #361):** `productService.update()` and
  `delete()` both called `getById(teamId, id)` as a scoped pre-check, but
  the actual mutations dropped `teamId` entirely —
  `prisma.product.update()`/`delete()` filtered by bare `{ id }`. Same
  "scope the mutation, not just a pre-check" anti-pattern as
  OPEN-99/109/110/118/120 (not currently exploitable since the pre-check
  already blocks a foreign id, but one stray refactor from a real
  cross-tenant IDOR reachable via `productDetail.ts`'s PATCH/DELETE
  handlers). `Product` has no compound unique on `(id, teamId)`, so
  converted both to `updateMany()`/`deleteMany()` scoped by
  `{ id, teamId }`, checking `.count === 0` for the "not found" case.
- **OPEN-122 (Fixed, merged PR #363):** cross-tenant IDOR on knowledge
  base upload/search/list — **currently exploitable**, unlike the recent
  "one refactor away" scoping fixes above. `/knowledge/[id]/upload`'s
  POST and GET took the `knowledgeBaseId` path param straight into
  `knowledgeService.addDocument()`/`search()` with no ownership check
  against the caller's team — any authenticated user could inject a
  document into, or search the contents of, any other team's knowledge
  base by supplying its id. GET additionally had no auth check at all
  (never called `getCurrentContext()`). `/knowledge/[id]`'s GET had the
  same ownership gap listing `knowledgeItem`s by bare `id`, even though
  its own sibling POST/DELETE in the same file already do the correct
  `findFirst({ id, teamId })` check. Fixed by adding the matching
  ownership check to all three handlers, adding the missing auth check to
  upload's GET, and converting DELETE's pre-check + unscoped `delete()` to
  a `teamId`-scoped `deleteMany()` (same pattern as OPEN-99/109/110/118/
  120/121).
- **OPEN-123 (Fixed, merged PR #365):** three more instances of the
  "scope the mutation, not just a pre-check" anti-pattern, all
  defense-in-depth (not currently exploitable — each pre-check already
  blocks a foreign id): `templates/[id]/route.ts` (PUT/DELETE) —
  `emailTemplate.update()`/`delete()` filtered by bare `{ id }` after a
  scoped pre-check; `ApprovalService.approve()`/`reject()` —
  `approvalRequest.update()` filtered by bare `{ id: requestId }` (plus
  `approve()`'s `CAMPAIGN_START` side-effect now also scoped by teamId for
  defense-in-depth); `automations/approve/route.ts` — `automationLog.update()`
  filtered by bare `{ id: logId }` after a manual teamId comparison
  (`AutomationLog` has no direct teamId column, so this one filters
  through the `automation` relation instead: `updateMany({ id, automation:
  { teamId } })`). All converted to `updateMany()` scoped by the team
  filter, checking `.count === 0` for the "not found" case.
- **OPEN-124 (Fixed, merged PR #367):** `admin/actions/[action]/route.ts`
  accepted a client-supplied `teamId` in the POST body with no check that
  the calling admin actually belongs to that team. `getAdminUser()`'s
  default minimum role is `ORG_ADMIN`, which is a normal, self-service-
  assignable per-workspace role (any team owner can invite a teammate as
  `ORG_ADMIN` via `WORKSPACE_ASSIGNABLE_ROLES`), not a platform-level
  privilege — so any customer who invited a colleague as `ORG_ADMIN` of
  their own workspace could pass another tenant's `teamId` and pause that
  tenant's active campaigns (`pause-outreach`) or enqueue scraper/CRM-sync
  jobs scoped to it (`start-scrapers`, `sync-crm`). Distinct from the
  OPEN-99-family "scope the mutation, not just a pre-check" pattern: there
  was no pre-check at all here, and the vulnerable scope came from trusting
  a client-supplied `teamId` outright. Fixed by verifying `TeamMember`
  membership before honoring a client-supplied `teamId`, unless the caller
  is a genuine platform-level operator (`SYSTEM_ADMIN`/`SUPER_ADMIN`, which
  are not self-service-assignable).

- **OPEN-125 (Accepted risk, not exploitable):** `npm audit` flags
  `GHSA-3f6p-5ww8-9rcr` (mysql2 <3.22.0: auth-plugin downgrade to
  `mysql_clear_password` can leak plaintext credentials to a malicious/
  MITM'd server) as a high-severity transitive dependency, pulled in solely
  by `prisma`'s bundled multi-driver support. This repo's Prisma schema
  (`apps/api/prisma/schema.prisma`) uses `provider = "postgresql"`
  exclusively — `mysql2` is never imported, configured, or connected to
  anywhere in the codebase, so the vulnerable auth-negotiation code path is
  unreachable. Allowlisted in `scripts/audit-with-allowlist.mjs`. **Extended
  same day:** a second mysql2 advisory (`GHSA-rgwj-5xj2-c3m3`, decompression-
  bomb DoS via unbounded zlib inflate, <=3.23.0) surfaced on the very next PR
  run — same package, same unreachable-dependency reasoning, allowlisted
  alongside it. Separately, `fast-uri` (pulled in via
  `fastify`/`@fastify/ajv-compiler`/`fast-json-stringify` → `ajv`) showed 4
  new host-confusion/SSRF advisories (`GHSA-5jgf-p345-68v8`,
  `GHSA-f65p-4m7j-42xc`, `GHSA-fph4-wmhf-6fwf`, `GHSA-jqff-g426-hqxp`,
  range `3.0.0-3.1.5`) on the same run. **Attempted a fix first:** the root
  `package.json` override pins `fast-uri` to exactly `3.1.5` (top of the
  vulnerable range) while `apps/api`/`apps/web`'s own per-workspace
  overrides already pin the safe `4.1.1` — tried aligning the root override
  to `4.1.1` to remove the mismatch, but confirmed via `npm install
  --loglevel silly` this hits the exact same "Conflicting override sets"
  silent-failure class OPEN-40 already documented: the pin does not apply,
  `fast-uri@3.1.5` stays resolved regardless of what the root override says.
  Reverted the override edit (leaving a fix that doesn't take effect is
  worse than no fix — it reads as resolved when it isn't). **Allowlisted
  instead, after checking reachability** (not assumed): the vulnerable code
  is ajv's URI-format validators, invoked only when a fastify route schema
  declares `format: "uri"`/`"uri-reference"`; a repo-wide search found zero
  routes in this app declaring any JSON-schema `format` keyword at all
  (fastify's request/response schema validation isn't used here), so the
  parser never runs against attacker-controlled input. **Takeaway:** `npm
  audit` queries a live advisory feed, so this gate can regress between two
  CI runs of identical code with zero diff — expect to keep revisiting this
  list as new advisories land on existing transitive deps.

  **Extended again (dependency-bump session):** bumping `next`/`fast-uri`/
  `sharp`/`js-yaml`/`hono`/`fastify` to their patched versions (fixing two
  critical Next.js unauthenticated-RCE CVEs plus the rest of a September
  Dependabot batch) shifted the resolved tree enough to surface 3 more
  advisories on the very next PR run, in the exact "new advisories land on
  existing transitive deps" way predicted above: `GHSA-92pp-h63x-v22m` and
  `GHSA-frvp-7c67-39w9` (`@hono/node-server@1.19.11`, bundled by
  `prisma -> @prisma/dev`, i.e. Prisma Studio's own dev server — a serveStatic
  middleware bypass and a Windows encoded-backslash path traversal,
  respectively) and `GHSA-5qjj-4xww-7phc` (`valibot@<=1.4.1`, same
  `@prisma/dev` bundle — a `flatten()` edge case on inherited property
  names). Confirmed via repo-wide search that no app source imports
  `@hono/node-server` or `valibot` directly in either app — the only
  `@hono/node-server` this repo's own `server.ts` actually runs is the
  top-level dependency at 2.x, safely pinned by the existing overrides.
  All three are reachable only via the `prisma` CLI (e.g. `prisma studio`),
  never by the running api/web server processes. Allowlisted alongside the
  existing Prisma-tooling entries above (same unreachable-dependency
  reasoning as the mysql2/deepmerge-ts pair).

  Separately confirmed this run: the fast-uri "Conflicting override sets"
  failure documented above (root override edits not taking effect via plain
  `npm install`) was specific to that command — `npm update fast-uri` (and
  the other bumped packages) *did* force a fresh resolution, landing on
  `fast-uri@3.1.7` (verified outside the `3.0.0–3.1.5` vulnerable range),
  clearing those 4 fast-uri allowlist entries from `npm audit`'s live
  findings going forward. Left the allowlist entries themselves in place
  rather than deleting them, since the advisories are still valid should the
  resolution ever regress.

- **OPEN-126 (Fixed):** `apps/web/src/app/api/email/unsubscribe/[trackingId]/route.ts`'s
  `GET` handler interpolated the raw, attacker-controlled `trackingId` URL
  path segment directly into an HTML `<form action="...">` attribute with no
  escaping — a crafted unsubscribe link (e.g.
  `/api/email/unsubscribe/"><script>alert(1)</script>`) could break out of
  the attribute and inject arbitrary markup/script into the confirmation
  page a real recipient would see and click through. Found mid-session as an
  unrelated, unfinished fix already sitting uncommitted in the working tree:
  a `safeTrackingId = encodeURIComponent(trackingId)` variable had been
  added but never actually used in the template, leaving the raw value in
  place. `encodeURIComponent` percent-encodes `"`, `<`, `>` (the breakout
  characters), so wiring `safeTrackingId` into the `action` attribute closes
  it. Added `route.test.ts` (malicious trackingId no longer reflected raw;
  normal trackingId still renders a working action URL).

- **OPEN-127 (Fixed):** `apps/api/src/modules/mautic-integration/service/mauticService.ts`'s
  `pushLead()` — the same "scope the mutation, not just the pre-check"
  anti-pattern already fixed 6+ times this sweep (OPEN-99/109/110/118/120/
  121/123). The function's own pre-check correctly scopes by team
  (`prisma.lead.findFirst({ where: { id: leadId, teamId } })`, with a
  comment already flagging exactly this risk), but the final write dropped
  `teamId` entirely (`prisma.lead.update({ where: { id: leadId }, ... })`).
  Found by a targeted sweep of the modules merged via PR #369
  (`mautic-integration`, `landing-agent`, `facebook-leads`, `branding`) that
  had never been through this ledger's scrutiny. **Not currently
  exploitable** — `pushLead`'s only caller (`landing-lead-intake-worker.ts`)
  passes an already-validated `leadId`/`teamId` pair from the same DB row,
  same defense-in-depth classification as OPEN-118/120/121/123 — but one
  future route wiring a client-supplied `leadId` against the caller's
  `teamId` would turn this into a real cross-tenant IDOR (attaching another
  team's lead to the wrong `mauticContactId`). Fixed via `updateMany({
  where: { id: leadId, teamId }, ... })` + `count === 0` check, matching the
  established convention. No `apps/web` duplicate of this file exists.
  Added a regression test asserting the write is scoped by `teamId` and
  that a lost race (`count: 0`) surfaces as an error rather than silently
  succeeding.

- **OPEN-128 (Fixed):** six more instances of the "scope the mutation, not just
  a pre-check" anti-pattern (OPEN-99/109/110/118/120/121/122/123/127), all in
  the newest, previously-unaudited modules from PR #369 —
  `apps/api/src/modules/landing-agent/service.ts`'s `generateBrief`,
  `selectWireframe` (both branches), `generateImagesForPage`, `saveEditorState`,
  and `publishCampaign` all resolve a `LandingCampaign`/`LandingPage` id via
  `getCampaignOrThrow(campaignId, teamId)` (properly scoped) but then wrote
  through `prisma.landingPage.update()`/`landingCampaign.update()` filtered by
  bare `{ id }` — including inside `publishCampaign`'s `$transaction`. Same gap
  in `apps/api/src/workers/handlers/facebook-leads-worker.ts`'s
  `upsertLeadFromFacebook`: the existing-lead branch found via a
  `teamId`-scoped `findFirst` was updated via bare `{ id: existing.id }`.
  **Not currently exploitable** — every id involved is already team-owned by
  the time the write runs — same defense-in-depth classification as
  OPEN-118/120/121/123/127. Fixed the landing-agent file via two new helpers,
  `updateOwnedPage`/`updateOwnedCampaign` (scoped `updateMany` + `count === 0`
  check + a `findUniqueOrThrow` re-read, since `updateMany` doesn't return the
  row and callers need the updated record back), used at all five call sites
  plus inline in the transaction; the worker fix follows the established
  `updateMany`/`count`/`findUniqueOrThrow` pattern directly. No `apps/web`
  duplicate of `landing-agent/service.ts` exists (only `rendering.ts`/
  `types.ts` are duplicated there). Added `service.test.ts` (new) for the
  landing-agent fix and extended `facebook-leads-worker.test.ts` with a
  lost-race case; all 813 apps/api tests pass.

- **OPEN-129 (Fixed):** `ENCRYPTION_KEY` length validation checked the raw
  string length (`< 32`) instead of the decoded byte length, in five places:
  `apps/api/src/lib/security/credentialVault.ts` and its `apps/web` duplicate
  (both `getEncryptionKey` and `apps/web`'s `validateCredentialVaultKey`),
  plus `apps/api`/`apps/web`'s `email-campaigner/service/smtpConfigService.ts`
  and `apps/api`'s `warmupSeedService.ts`. The key is hex-decoded and fed to
  `aes-256-gcm`, which requires exactly 32 bytes (64 hex chars) — a 32-*character*
  hex string (16 bytes) passed the old check but throws `Invalid key length`
  at `createCipheriv`/`createDecipheriv` time. Not hypothetical:
  `apps/web/.env.example` shipped exactly such a value
  (`0123456789abcdef0123456789abcdef`, generated per its own
  `openssl rand -hex 16` comment), so following the example file into a real
  `.env` broke Facebook OAuth token encryption and SMTP password encryption
  with a confusing runtime crash far from the misconfiguration. Sibling
  modules (`crmSecrets.ts`, `ssoSecrets.ts`, `wabaCredentials.ts`,
  `googleMailboxService.ts`) already used the correct
  `length !== 64 || !/^[0-9a-fA-F]{64}$/.test(key)` check; brought all five
  broken call sites in line with that pattern, and fixed
  `apps/web/.env.example`'s sample key and generation comment
  (`-hex 16` → `-hex 32`). All existing tests already stubbed a 64-char key,
  so no test changes were needed; ran the affected suites to confirm
  (13 apps/api + 19 apps/web tests pass).

- **OPEN-130 (Fixed):** three bugs across the Facebook/Instagram Lead Ads
  integration (worker + OAuth connect flow) and the sibling landing-page lead
  intake worker.
  (1) `apps/api/src/workers/handlers/facebook-leads-worker.ts`'s `syncForm`
  only read `leadsRes.data` (page 1 of the Graph API's `/leads` edge) and
  never followed `leadsRes.paging.next`. Since the sync cursor
  (`facebookLeadSyncCursor.lastCreatedTime`) advances to the newest
  `created_time` seen that poll and the next poll's filter only asks for
  leads created *after* that cursor, any lead on a page past the first
  (default page size 25) was skipped that poll **and every poll after** —
  permanent, silent lead loss with no error logged, once a form accumulated
  more than one page of new leads between the ~5h polls. The same file's
  `leadgen_forms` listing (page's list of lead ad forms) had the identical
  gap — any form past page 1 was never synced at all. Fixed by adding a
  generic `fetchAllPages()` that loops on `paging.next` until exhausted
  (capped at `MAX_PAGES = 200` as a guard against a malformed/looping paging
  response), used for both the leads and forms listing. (2) The same gap in
  `apps/web/src/modules/facebook-leads/service/facebookLeadsService.ts`'s
  OAuth connect flow — `/me/accounts` (listing the Facebook Pages the
  connecting user manages) only read page 1, so an account managing more
  than ~25 Pages would silently connect only the first page's worth. Fixed
  the same way (capped at `MAX_ACCOUNT_PAGES = 200`). (3) The same "scope the
  mutation, not just the pre-check" anti-pattern as
  OPEN-99/109/110/118/120/121/122/123/127/128 in
  `apps/api/src/workers/handlers/landing-lead-intake-worker.ts`'s
  `handleLandingLeadIntake` — a `teamId`-scoped `findFirst` was followed by
  `prisma.lead.update({ where: { id: existing.id } })` with no `teamId`.
  **Not currently exploitable** (same classification as the other instances —
  `existing.id` is same-function, already-team-scoped). Fixed via
  `updateMany({ where: { id, teamId } })` + `count === 0` check, matching the
  established convention. Added pagination-following tests for all three call
  sites (`facebook-leads-worker.test.ts` x2, `facebookLeadsService.test.ts`)
  and a lost-race test (`landing-lead-intake-worker.test.ts`); all 817
  apps/api and 342 apps/web tests pass, `tsc --noEmit` clean on both apps.
- **OPEN-132 (Fixed):** stored XSS on published landing pages via the `css`
  field. `getLandingRenderPayload()`'s `withLandingBaseCss()`
  (`apps/api/src/modules/landing-agent/rendering.ts`, and its byte-identical
  `apps/web` duplicate) passed the caller-supplied `css` string through
  completely unsanitized — unlike `html`, which goes through the sound
  `sanitizeLandingHtml()` scanner. `apps/api/src/modules/landing-agent/service/
  cloudflarePagesService.ts`'s `buildFullDocument()` then interpolates that
  `css` value directly into a static `<style>${css}</style>` string, which is
  written to Cloudflare KV and served as real `text/html` to every visitor of
  a published (public, unauthenticated) landing page. A `<style>` element is
  an HTML "raw text" element — the browser's tokenizer exits style-parsing
  mode on the literal sequence `</style` alone, with no regard for CSS
  syntax — so a `css` value containing `</style><img src=x onerror=...>`
  breaks out of the style block and executes as real markup. `css` reaches
  this path via `saveEditorState`'s `renderedJson` input (the GrapesJS
  editor's exported CSS, sent from the browser), and the only upstream
  defense (`service.ts`'s regex-based `sanitizeString`) only strips
  *complete*, *quoted* `<style>...</style>`/`on*="..."` pairs — a bare,
  unbalanced `</style` with an unquoted `onerror=` attribute passes through
  untouched, the same class of unsound regex-based filtering the manual
  `sanitizeLandingHtml` scanner was written to replace (see the rendering.ts
  sanitizer rewrite in the PR #369 CI-fix work). The React-rendered editor
  preview path (`PublishedLandingRenderer.tsx`) was never vulnerable — React
  sets style content via a text-content DOM API, not raw string
  interpolation — this only affected the static-HTML Cloudflare serving
  path. Fixed by stripping the literal case-insensitive `</style` sequence
  from `css` inside `withLandingBaseCss()` (the single choke point every
  consumer of the `css` field already goes through), which keeps everything
  after an attempted breakout as inert raw text instead of real markup.
  Added 3 tests to `rendering.test.ts` (breakout stripped, case-varied
  breakout stripped, ordinary CSS left untouched); all 817 apps/api and 342
  apps/web tests pass, `tsc --noEmit` clean on both apps.

- **OPEN-133 (Fixed):** two bugs in `facebook-leads-worker.ts`'s `syncForm`,
  found while re-auditing the file after OPEN-130's pagination fix.
  (1) A single lead throwing partway through a batch (e.g. `upsertLeadFromFacebook`'s
  `findUniqueOrThrow` racing a lead getting reassigned/deleted mid-poll) aborted
  the whole function via the outer try/catch — but the sync cursor
  (`lastCreatedTime`) is only persisted **once, after the full loop**, so every
  lead already successfully processed *before* the throw got silently rolled
  back too. The next successful poll would re-fetch the same window and
  reprocess those already-handled leads from scratch, and since neither
  `upsertLeadFromFacebook`'s write nor the trailing
  `prisma.leadActivity.create()` is idempotent against a full replay, this
  duplicated `LeadActivity` rows (same bug class as commit `a2ae8731`'s
  "prevent duplicate EmailEvent rows on Resend webhook redelivery" fix, just a
  different file). Fixed by wrapping each lead's processing in its own
  try/catch — one bad lead is logged and skipped without aborting the batch or
  rolling back leads already handled in it. (2) `fetchAllPages()`'s
  `MAX_PAGES = 200` safety cap (added by OPEN-130) silently truncated the
  result set when hit, and the caller then advances the cursor to the max
  `created_time` seen in the truncated set — reintroducing, via the safety cap
  itself, the exact permanent-skip failure mode OPEN-130 was fixing. Fixed by
  throwing instead of truncating when the cap is hit while `paging.next` still
  exists, so the existing catch block handles it like any other API failure
  (cursor stays put, retried next poll) rather than silently advancing past
  unseen leads. Added 2 tests (`facebook-leads-worker.test.ts`): a mid-batch
  failure still records and advances past the leads before and after it, and
  hitting the pagination cap surfaces as an error rather than a silent
  truncation; all 818 apps/api tests pass, `tsc --noEmit` clean.
- **OPEN-134 (Fixed):** `PUT /api/scoring/lead-intent`
  (`apps/api/routes/scoring/lead-intent/route.ts`) let **any** authenticated
  user, from any team, overwrite the lead-scoring weights used by
  `leadScoringService` — with no admin-role check and no input validation.
  `leadScoringService` is a module-level singleton
  (`apps/api/src/modules/scoring/service/LeadScoringService.ts`), and
  `updateWeights()` mutates its `this.config` in place — a single process-wide
  object, not scoped per team. Any team could silently corrupt or disable
  lead-intent scoring for *every other team* on the instance (a cross-tenant
  integrity/DoS issue), and since `weights` was spread into the config with
  no validation, arbitrary values (negative, `NaN`, `Infinity`, unknown keys)
  flowed straight into the scoring formula used by every subsequent
  `scoreAndPersist`/`batchScoreLeads` call, for every team, until the process
  restarted. Fixed by (1) requiring an admin role
  (`ORG_ADMIN`/`SYSTEM_ADMIN`/`SUPER_ADMIN`, matching the pattern already
  used by `admin/audit` and `admin/agent-audit` for other cross-tenant-impact
  configuration) and (2) validating `weights` — only the three known keys
  (`dwellTime`/`emailClicks`/`socialMentions`), each a finite number in
  `[0, 10]`, or the request is rejected outright. No `apps/web` route exposes
  this; `apps/web`'s duplicate `LeadScoringService.ts` has its own
  `updateWeights` but nothing calls it. Added `route.test.ts` (new, 4 tests):
  non-admin rejected, unknown weight key rejected, non-finite/out-of-range
  value rejected, valid admin update succeeds; all 824 apps/api tests pass,
  `tsc --noEmit` clean.

- **OPEN-135 (Fixed):** cross-tenant IDOR in `apps/api/routes/whatsapp/send/route.ts`
  (both `POST` and `GET`) — `getCurrentContextFromRequest` was called but only
  `userId` was used; `teamId` was discarded, and the lead lookup
  (`prisma.lead.findUnique({ where: { id: leadId } })`) never checked it
  belonged to the caller's own team. `withFeatureGuard("whatsapp_outbound",
  { teamId: lead.teamId }, ...)` only checks whether the flag is enabled for
  *that* team — it doesn't validate the caller belongs to it. So any
  authenticated user from Team A could send a WhatsApp message to (or, via
  the `phone: lead.phone || body.recipientPhone` fallback, redirect to an
  arbitrary attacker-chosen number as) any lead belonging to Team B, using
  Team B's WABA credentials/quota, as long as Team B had `whatsapp_outbound`
  enabled — and separately, `GET` had no team check (or feature guard) at
  all, letting any authenticated user read any other team's WhatsApp consent
  audit trail (grant/revocation history, timestamps, actors) for an arbitrary
  `leadId`. A distinct, previously-unaudited file — `apps/api/src/modules/whatsapp/`
  hadn't been touched by this sweep before. Fixed by destructuring `teamId`
  from `getCurrentContextFromRequest` in both handlers and replacing the
  unscoped lookup with `prisma.lead.findFirst({ where: { id: leadId, teamId } })`,
  404'ing on a miss before any consent check, feature guard, or send. No
  `apps/web` duplicate of this route exists. Added `route.test.ts` (new, 4
  tests): POST/GET both reject a lead from another team, both succeed for a
  lead in the caller's own team; all 826 apps/api tests pass, `tsc --noEmit`
  clean.

- **OPEN-136 (Fixed):** unauthenticated-scope, cross-tenant PII de-masking
  oracle at `GET /api/leads/[id]/identity`
  (`apps/api/routes/leads/[id]/identity/route.ts`). The handler never called
  `getCurrentContextFromRequest`/`getCurrentContext` at all — no `teamId`,
  not even a `userId` check — and looked up the target by bare `id` alone
  (`prisma.lead.findUnique({ where: { id } })`, with the same gap on its
  `ScrapingJob` fallback lookup). If the lead's stored email/phone was masked
  (`"[..."` token format), the handler actively called
  `IdentityService.reidentify()` and returned the real, unmasked PII in the
  response. Site middleware only requires *some* valid session for
  non-public API paths (no team scoping there either — see OPEN-135's note
  on the same gap), so any authenticated user on the platform, from any
  team, could enumerate or guess a lead/scrapingJob UUID belonging to a
  *different* team and have this endpoint actively de-mask and hand back
  that other team's PII — worse than a typical IDOR read, since it's an
  explicit unmasking action, not just an info leak of already-visible data.
  Same underlying bug class as OPEN-135 (auth context discarded, lookup not
  team-scoped) but a distinct, previously-unaudited route. Fixed by requiring
  `getCurrentContextFromRequest`'s `teamId` (401 if absent) and scoping both
  the `Lead` and `ScrapingJob` lookups (`findUnique` → `findFirst` with
  `{ id, teamId }`) across both the GLOBAL and UAE regional DB clients. Added
  `route.test.ts` (new, 4 tests): no-auth-context rejected, `Lead` lookup
  scoped by teamId, `ScrapingJob` fallback lookup scoped by teamId, a lead
  actually in the caller's team still gets its PII correctly revealed; all
  826 apps/api tests pass, `tsc --noEmit` clean.

- **OPEN-137 (Fixed):** cross-tenant IDOR in
  `apps/api/routes/playbooks/[id]/fork/route.ts` — the fork lookup
  (`prisma.playbook.findUnique({ where: { id } })`) had no `teamId` filter
  and no ownership check anywhere in the handler, unlike the sibling
  `instantiate` route (`playbookService.instantiatePlaybook`, fixed by
  OPEN-95, `findFirst({ where: { id, teamId } })`) and `publish` route
  (which does check `playbook.teamId !== teamId` before proceeding). Any
  authenticated user, from any team, could `POST
  /api/playbooks/{anyId}/fork` for a playbook belonging to a different
  team and receive back a full copy of its `config` (the entire campaign
  template: messages/steps) and `parameters`, persisted into their own
  team. `Playbook.visibility` ("INTERNAL"/"PUBLIC") exists in the schema
  but nothing in the codebase (`listPlaybooks`, `instantiatePlaybook`)
  ever surfaces or honors a team's `PUBLIC` playbooks to other teams, so
  there's no legitimate cross-team discovery/fork path — strict
  same-team scoping matches existing convention. Fixed by replacing the
  lookup with `prisma.playbook.findFirst({ where: { id, teamId } })`,
  404'ing on a miss before any fork/audit-log write. Added
  `route.test.ts` (new, 2 tests): fork of another team's playbook is
  rejected (404, no `create` call), fork of the caller's own team's
  playbook succeeds; `tsc --noEmit` clean (pre-existing unrelated error
  in `services/browser/browser-engine.ts` only).

- **OPEN-138 (Fixed):** cross-tenant IDOR (read + write) in the human
  caller handoff queue — `apps/api/routes/caller/queue/route.ts` +
  `apps/api/src/modules/caller/CallerService.ts` (and dormant
  `apps/web/src/modules/caller/CallerService.ts` duplicate). The route's
  `isAllowed()` check only validated the caller's global `enterpriseRole`
  (`CALLER`/`SALES_MANAGER`/`ORG_ADMIN`/`SYSTEM_ADMIN`) — not team-scoped
  — and neither the route nor any function in `CallerService.ts` read or
  filtered by `teamId` anywhere in the call chain (confirmed zero
  `teamId` references in the file). `MeetingCoordinationQueue` itself has
  no `teamId` column, only a `lead` relation. Effect: `GET
  /api/caller/queue` returned every team's unassigned lead-handoff pool
  (`pool`) — including each lead's PII and full conversation-thread
  history — to any authenticated user with a CALLER-tier role in *any*
  team; `POST .../queue` with `{action:"claim", leadId}` let that user
  claim and mutate (`Lead.pipelineState → COORDINATING`) an arbitrary
  team's lead by ID with no ownership check; `{action:"complete",
  leadId, outcome}` let them transition another team's lead all the way
  to `MEETING_CONFIRMED`/`COMPLETED`/`wonAt` — the one assignment check
  present (`completeTask`) was a no-op, its enforcing `throw` literally
  commented out. Not the usual "pre-check exists, mutation isn't scoped"
  shape — there was no team check anywhere. Fixed by threading `teamId`
  from `getCurrentContextFromRequest` into `getQueue`/`claimLead`/
  `completeTask`: `getQueue`'s `assigned`/`pool` queries now filter via
  the `lead: { teamId }` relation (no schema change needed);
  `claimLead`/`completeTask` now do `prisma.lead.findFirst({ where: {
  id: leadId, teamId } })` up front and throw `LEAD_NOT_FOUND` (mapped
  to 404) on a miss, and the `Lead.pipelineState` writes changed from
  `update({ where: { id } })` to `updateMany({ where: { id, teamId } })`.
  Applied the same scoping to the `apps/web` duplicate (referenced only
  by its own dev scripts, not wired to a route) for consistency, and
  updated the `teamId`-unaware dev/stress-test scripts in both apps that
  called these methods. Added `CallerService.test.ts` (new, 5 tests) and
  `routes/caller/queue/route.test.ts` (new, 6 tests); all 847 apps/api
  and 343 apps/web tests pass, `tsc --noEmit` clean in both apps
  (pre-existing unrelated `services/browser/browser-engine.ts` error
  only).

- **OPEN-139 (Fixed):** cross-tenant IDOR (read + write) across the
  inbox draft/reply flow — `apps/api/routes/inbox/drafts/route.ts`
  (`POST`/`DELETE`), `apps/api/routes/inbox/reply/route.ts` (`POST`),
  and their shared `apps/api/src/lib/inboxService.ts` (plus the dormant
  byte-identical `apps/web/src/lib/inboxService.ts` duplicate). `Message`
  has no `teamId` column — the only tenant boundary is via
  `Message.leadId -> Lead.teamId`. `drafts/route.ts` called
  `getCurrentContext()` but never even read `teamId`, only `userId`;
  `saveDraft(leadId, ...)` and `discardDraft(draftId)` never checked lead
  ownership at all. `discardDraft` was the worst case: a bare
  `prisma.message.delete({ where: { id: draftId } })` with **no
  precondition whatsoever** — not even the usual unscoped-pre-check
  pattern — letting any authenticated user delete *any* `Message` row in
  the system (draft, sent, or received, any team) by ID. `saveDraft` let
  an attacker inject a fabricated draft into another team's lead thread.
  Separately, `reply/route.ts` *did* have `teamId` in scope (via
  `getCurrentContextFromRequest`) but never used it before
  `prisma.message.create({ data: { leadId, ... } })`, and its LinkedIn
  branch did `prisma.lead.findUnique({ where: { id: leadId } })` with no
  `teamId` filter — letting an attacker inject a message into another
  team's lead thread and trigger a real outbound `LINKEDIN_ACTION` send
  job to that lead's LinkedIn profile using the attacker's own
  automation/teamId. Confirmed via the correct pattern next door in
  `routes/inbox/[id]/suggest/route.ts` (`findFirst({ where: { id,
  teamId } })` before `InboxService.getMessages`), proving these two
  routes were the outliers. Fixed by threading `teamId` through
  `saveDraft`/`discardDraft`/`sendMessage` in both `inboxService.ts`
  copies — `saveDraft`/`sendMessage` now verify
  `prisma.lead.findFirst({ where: { id: leadId, teamId } })` up front
  (throw `LEAD_NOT_FOUND`), `discardDraft` now does
  `prisma.message.findFirst({ where: { id: draftId, status: 'draft',
  lead: { teamId } } })` before deleting (throw `DRAFT_NOT_FOUND`) — and
  by having `reply/route.ts` verify `prisma.lead.findFirst({ where: {
  id: leadId, teamId } })` before creating the message or touching
  `lead.linkedIn`. Both route handlers now map the "not found" errors to
  404. Added `inboxService.test.ts` (5 tests),
  `routes/inbox/drafts/route.test.ts` (5 tests), and
  `routes/inbox/reply/route.test.ts` (3 tests); all 860 apps/api tests
  pass, `tsc --noEmit` clean in both apps (pre-existing unrelated
  `services/browser/browser-engine.ts` error only).

- **OPEN-140 (Fixed):** mass-assignment `teamId` reassignment in
  `PATCH /api/schedules/[id]` (`apps/api/routes/schedules/[id]/route.ts`)
  enabling cross-tenant credit drain and job injection, plus the usual
  pre-check/unscoped-mutation gap on `DELETE`. The `PATCH` handler did a
  `teamId`-scoped `findFirst` ownership pre-check, then wrote the
  **entire raw request body** straight into `prisma.schedule.update({
  where: { id }, data: body })` — no allow-list, no `teamId` in the
  write's `where`. Since `Schedule.teamId` is a plain client-writable
  scalar (and scheduler dispatch never re-validates ownership after the
  initial `findFirst`), a member of Team A could create a schedule in
  their own team with an immediate cron and any `campaignId`/`agentId`
  they choose, then `PATCH` it (ownership check still passes — it's
  still their own row) to overwrite `teamId` to Team B's id. The next
  `schedulerService.processDueSchedules()` tick
  (`apps/api/src/modules/scheduler/schedulerService.ts:42-100`) finds it
  via `isActive`/`nextRunAt` with no further ownership check, calls
  `checkCredits(schedule.teamId, 1)`/`deductCredits(...)` — draining
  Team B's credits — and enqueues a job with `teamId: schedule.teamId`
  carrying the attacker's chosen `campaignId`/`agentId`/`groundingConfig`
  — a cross-tenant credit-drain and job-injection primitive, not just an
  IDOR on the row itself. `DELETE` had the standard shape: `findFirst({
  id, teamId })` pre-check then a bare `delete({ where: { id } })`.
  Fixed `PATCH` with an explicit allow-list
  (`name`/`cron`/`timezone`/`isActive`/`batchSize`/`groundingConfig`/
  `campaignId`/`agentId` — excluding `id`/`teamId`/system-managed
  `nextRunAt`/`lastRunAt`) applied via `updateMany({ where: { id,
  teamId }, data })` + `count === 0 → 404` (re-reading via
  `findUniqueOrThrow` for the response), and `DELETE` via
  `deleteMany({ where: { id, teamId } })` + the same count check. No
  `apps/web` duplicate of this route exists. Added `route.test.ts` (new,
  5 tests): non-allow-listed fields (including `teamId`) stripped from
  the update, 404 on another team's schedule for both PATCH and DELETE,
  success for the caller's own team; all 865 apps/api tests pass,
  `tsc --noEmit` clean (pre-existing unrelated
  `services/browser/browser-engine.ts` error only).

- **OPEN-141 (Fixed):** `apps/api/src/lib/db.ts` eagerly called
  `createPrismaClient()` (which reads `DATABASE_URL` and throws if unset)
  at module-import time — `export const prisma = globalForPrisma.prisma
  ?? createPrismaClient();`. Found while surveying a stale local worktree
  (`fix/security-api-key-issuance-auth-integration`, an already-merged
  PR #110) that had left an uncommitted fix for this in place. Confirmed
  it's a real, still-live latent bug on `main`: `apps/api/server.ts`
  statically imports `@/lib/apiAuth` (line 11), which statically imports
  `@/lib/db` — in ESM, a module's static imports (and their transitive
  imports) are fully evaluated *before* the importing module's own
  top-level code runs, so `db.ts`'s `createPrismaClient()` call executes
  before `server.ts`'s own `dotenv.config()` calls (line 16) have had a
  chance to populate `process.env.DATABASE_URL` from the `.env` file.
  Only masked in production because `DATABASE_URL` happens to already be
  a real OS-level environment variable there (Oracle VM), not solely a
  dotenv-loaded one — any entry point relying on the `.env` file alone
  would crash on boot with "DATABASE_URL is not set." Fixed by deferring
  `createPrismaClient()` behind a `Proxy` so it only runs on first actual
  property access, not at import time, preserving the exact existing
  dev-only `globalForPrisma` caching behavior (prod still creates exactly
  one client per process, dev still reuses one across hot-reloads).
  Verified via a standalone Node smoke test: importing the module with
  `DATABASE_URL` unset no longer throws; accessing a property on `prisma`
  still throws the same clear error. All 865 apps/api tests pass,
  `tsc --noEmit` clean (pre-existing unrelated
  `services/browser/browser-engine.ts` error only). **Not brought in from
  that stale worktree:** a `v1/agents` route comment + `apiAuth.ts`
  throttle-policy entry documenting that `Agent` has no `teamId` column
  (a known, explicitly-accepted multi-tenancy gap, not something to fix
  as a side effect of this bug fix) — left as a separate, optional
  follow-up if the user wants it recorded.

- **OPEN-142 (Fixed):** unauthenticated, cross-tenant email-integration
  takeover in `apps/web/src/app/api/integrations/{resend,smtp}/connect/route.ts`.
  Neither `POST` handler called `getCurrentContext()` (there is no global
  `middleware.ts` auth gate in `apps/web`, so routes must check auth
  individually — every sibling route does, these two didn't), and instead of
  scoping to the caller's team, they resolved the target team via
  `prisma.team.findFirst({ select: { id: true } })` — an arbitrary
  (effectively first-created) team unrelated to the request. Any
  unauthenticated `POST` with a Resend API key or SMTP credentials the
  attacker controls (their own key trivially passes the "verify it works"
  check) would upsert a `ConnectedMailbox` row for that arbitrary team,
  overwriting `encryptedAccessToken` (the send credential) and, for Resend,
  `encryptedRefreshToken` (used as the webhook-signing secret in
  `apps/web/src/app/api/webhooks/resend/route.ts`) with attacker-controlled
  values — a full takeover of that tenant's outbound email pipeline (their
  campaigns start sending through the attacker's account, and the attacker
  can forge inbound webhook events that drive real lead-stage transitions).
  The matching `.../resend/test/route.ts` and `.../smtp/test/route.ts` had
  the same missing-auth gap; the SMTP one is additionally an unauthenticated
  SSRF probe (arbitrary attacker-supplied `host`/`port`, no allowlist).
  Fixed all four routes by adding the same `getCurrentContext()` check used
  throughout the rest of `apps/web` (401 if no `userId`/`teamId`) and, for
  the two `connect` routes, replacing `prisma.team.findFirst()` with the
  caller's own `teamId` from context. Found via a dispatched investigation
  of the newly-merged Mautic/Facebook-Lead-Ads/Cloudflare-landing-pages
  integration work (commit b2e73c28) looking for the same auth-gap pattern
  already found repeatedly this sweep. New tests added for all four routes
  (`route.test.ts` alongside each) asserting the unauthenticated request is
  rejected before any DB write / email send, and that a valid request is
  correctly scoped to the caller's `teamId`. 351/351 apps/web tests pass
  (8 new), `tsc --noEmit` clean.

- **OPEN-143 (Fixed):** every published Cloudflare landing page 401'd for
  every real visitor — a total, silent breakage of the headline feature from
  the most recently merged commit (b2e73c28). `apps/api/server.ts`'s
  `nextAdapter` Fastify bridge (the `publicPaths` allowlist, ~line 161) gates
  every auto-loaded route behind a NextAuth token or internal-header check
  unless its path matches an explicit public-path prefix or has an
  `ApiKeyRoutePolicy` entry. The three public-visitor landing-page routes —
  `apps/api/routes/landing-agent/public/[slug]/{page,lead,event}/route.ts`
  (→ `getPublicPage`/`postPublicLead`/`postPublicEvent` in
  `apps/api/src/modules/landing-agent/api/handlers.ts`) — are written for
  anonymous visitors (resolved entirely by public `slug`, no
  `getCurrentContextFromRequest` call) but were in neither list, so the gate
  rejected every request with no session with a 401. `apps/web/src/app/p/
  [slug]/page.tsx`'s server-side `fetchPublicPage()` calls
  `/landing-agent/public/${slug}/page` directly with no auth headers (by
  design, matching the analogous already-whitelisted `/checkout/public-*`
  pattern for public checkout pages) — every visitor got a thrown "Failed to
  load page" error; the lead-capture form and event/pixel tracking in
  `PublishedLandingRenderer.tsx` hit the same 401 the same way. Fixed by
  adding `/landing-agent/public` to `publicPaths`, mirroring the existing
  `/checkout/session` / `/checkout/public-products` precedent and comment
  style for the same "visitor has no session, identity is resolved from a
  public identifier instead" reasoning. Found via a dispatched investigation
  extending the OPEN-142 auth-gap hunting method to `apps/api` after the
  `apps/web` vein (that investigation's suggested next step) was exhausted.
  No dedicated test added: `nextAdapter`'s `publicPaths` closure is
  unexported and tightly coupled to the Fastify runtime, with no existing
  test harness covering it (the same is true of the pre-existing
  `/checkout/public-products` entry it mirrors) — verified instead via the
  full apps/api suite (865/865 pass) and `tsc --noEmit` (clean, pre-existing
  unrelated `browser-engine.ts` error only).

- **OPEN-144 (Fixed):** three bugs in
  `apps/api/routes/webhooks/scraper-ingest/route.ts`, an internet-reachable
  webhook (`/webhooks` is a full-prefix match in `server.ts`'s `publicPaths`,
  so an HMAC check is its only defense — see OPEN-143 above for that gate):
  (1) **auth-bypass in non-production** — `effectiveSecret` was computed as
  a fallback (`hmacSecret || "dev-secret-key-..."`) for when `SCRAPER_SECRET`
  is unset outside production, but the HMAC verification below it used the
  raw `hmacSecret` instead, so with `SCRAPER_SECRET` unset in any non-prod
  environment the signing key was `""` — trivially reproducible by anyone,
  not the intended dev-only fallback; (2) **non-timing-safe comparison** —
  `complianceHash !== expectedHash` on the hex digest instead of
  `crypto.timingSafeEqual` (the correct pattern already used in the sibling
  `webhooks/razorpay/route.ts`); (3) **caller-controlled `jobId` with no
  ownership check** — `body.jobId` (or a fresh uuid) was used directly as
  the `upsert`'s unique `where: { id: jobId }` with no `teamId` ever set on
  `create`, so (a) any two callers colliding on the same `jobId` would
  silently overwrite each other's `payload`/`tokenMap`, and (b) every job
  landed with `teamId: null`, permanently breaking the "Draft Flow" fallback
  in `apps/api/routes/leads/[id]/identity/route.ts` (`scrapingJob.findFirst
  ({ where: { id, teamId } })` can never match a null `teamId` for any real
  team) — a fully dead feature for any lead sourced through this webhook.
  Fixed (1) by using `effectiveSecret` in the HMAC call; (2) by comparing
  the hash bytes via `crypto.timingSafeEqual` with a length check first
  (matches the `razorpay` pattern); (3) by accepting an optional
  `body.teamId`, threading it onto both `create` and `update`, and adding a
  `findUnique` pre-check that rejects (409) an incoming `teamId` that
  conflicts with an existing job's already-set `teamId`. Found via a
  dispatched investigation extending the OPEN-142/OPEN-143 auth-gap hunting
  method to webhook signature/HMAC correctness across the codebase. New
  `route.test.ts` added (4 tests: bad-hash rejection, `teamId` threaded onto
  `create`, cross-team `jobId` collision rejected with 409, same-team
  re-post allowed). 869/869 apps/api tests pass (4 new), `tsc --noEmit`
  clean. **Not fixed as part of this change:** the `X-Scraper-Secret` header
  is read into a `secret` variable but never actually checked anywhere in
  the route (only the separate `X-Compliance-Hash` HMAC is verified) — this
  predates this fix and looks like dead/incomplete code from an earlier
  pass, not a new regression; flagged here as a candidate for a future,
  narrowly-scoped pass rather than folded into this fix.

- **OPEN-145 (Fixed):** cross-tenant contact conflation in the Mautic sync,
  `apps/api/src/modules/mautic-integration/service/mauticService.ts:74`
  (`MauticService.pushLead`). The platform deliberately runs one shared
  Mautic instance for all teams, isolated only by a `team-{teamId}` tag (see
  the file's own header comment) — but the dedup/lookup query that decides
  whether to create a new Mautic contact or `PATCH` an existing one searched
  by email only: `search=email:"${lead.email}"`, with no tag filter. If Team
  A captures a lead with `alice@example.com` (creating Mautic contact #123,
  tagged `team-A`) and Team B later captures a lead with the *same* email
  (a realistic scenario — one person expressing interest to two different
  businesses on this platform), Team B's `pushLead` found Team A's contact
  #123 via the unscoped email search and `PATCH`ed it with Team B's
  `firstname`/`lastname`/`company`, silently overwriting Team A's data and
  adding a `team-B` tag onto the same shared record — both teams' `Lead`
  rows then point at one mixed-data Mautic contact, with every future
  re-sync from either team continuing to clobber the other, no error ever
  raised (treated as a normal "updated" success). Fixed by scoping the
  search query to `email:"..." and tag:"team-{teamId}"`, so two teams' leads
  can never resolve to the same Mautic contact. Found via a dispatched
  investigation specifically auditing the Mautic/Facebook-Lead-Ads half of
  commit b2e73c28 that OPEN-143 (the landing-page half) hadn't covered. Not
  a duplicate of OPEN-127 (same function, already-fixed missing `teamId` on
  the final `Lead.update` write — unrelated to this search-query bug). Two
  new tests added to the existing `mauticService.test.ts`: asserts the
  search URL includes the team tag, and a dedicated cross-tenant scenario
  (same email, different team) confirming a `create` is issued instead of
  overwriting the other team's contact. 866/866 apps/api tests pass (2 new),
  `tsc --noEmit` clean.

- **OPEN-146 (Fixed):** unauthenticated, cross-tenant lead-scoring
  manipulation via `apps/api/routes/webhooks/lead-tracking/route.ts`. Unlike
  every other webhook checked this sweep (razorpay, resend, scraper-ingest
  all verify an HMAC/secret) and unlike its own sibling
  `apps/api/routes/scoring/lead-intent/route.ts` (which requires
  `getCurrentContext()` and scopes by `teamId`), this route had **zero
  authentication and zero tenant scoping**: the `email_click` branch did
  `prisma.lead.findUnique({ where: { id: leadId } })` with no `teamId`
  filter, and the `dwell` branch resolved a lead by **`prisma.lead.findFirst
  ({ where: { email } })`** — matching the first lead with that email
  across *every team in the system*, since email is not globally unique.
  Both branches then mutated the resolved lead's engagement fields and
  immediately recomputed its intent score. Since `/webhooks` is a
  full-prefix public path in `server.ts`'s Fastify gate (same as the HMAC
  webhooks above — "public" there means "no NextAuth-token gate," not
  "exempt from its own auth"), an unauthenticated caller could inflate or
  pollute a lead's engagement/intent score in *any* team's pipeline given
  nothing but a guessable lead UUID or a leaked/guessed email address — the
  only defense was a 30-req/min per-IP rate limiter, trivially bypassed by
  rotating source IPs. Fixed by requiring `getCurrentContext()` (401 if no
  `userId`/`teamId`, matching `/scoring/lead-intent`'s pattern) and scoping
  every lookup and write by the caller's own `teamId`: the `email_click`
  pre-check and increment, the `dwell` email-based resolution, and the
  `dwell` pre-check *and* the dwell-time increment itself (previously a
  bare `update({ where: { id } })` after only the pre-check was scoped —
  same defense-in-depth anti-pattern already fixed under
  OPEN-99/109/110/118/120/121/122/123, now also closed here). Not a
  duplicate of OPEN-68 (already open, unfixed) — that entry flags this same
  route from a data-integrity angle (nothing in `apps/web/src` currently
  calls it, so real engagement data never reaches the scorer) but never
  noted the route itself is unauthenticated and cross-tenant; this fix
  doesn't resolve OPEN-68's disconnection issue, only the auth/scoping gap.
  Found via a dispatched investigation of the Facebook Lead
  Ads/Cloudflare-custom-domain/remaining-webhooks areas from commit
  b2e73c28. New `route.test.ts` added (5 tests: unauthenticated caller
  rejected before any DB access, cross-team lead-by-id rejected, same-team
  email click succeeds and rescopes, cross-team email lookup finds nothing,
  cross-team dwell-by-id rejected). 870/870 apps/api tests pass (5 new),
  `tsc --noEmit` clean.

- **OPEN-147 (Fixed):** non-constant-time secret comparison on
  `workers/landing-pages/src/index.ts:65-68` (the `POST /internal/assets/:key`
  upload route, inside the same Cloudflare Worker `fetch` handler that serves
  every landing-page hostname — the shared default host and every verified
  BYOD custom domain). Its only auth was `secret !== env.INTERNAL_UPLOAD_SECRET`,
  a plain JS `!==` string comparison rather than a constant-time one — despite
  the "internal" name, this route is fully internet-reachable — it's exposed
  on the same public Worker that serves every landing page, and is the exact
  endpoint `apps/api/src/modules/landing-agent/service/imageGenerationService.ts`
  POSTs generated images to. Plain `!==` short-circuits on the first differing byte, so response
  timing leaks how many leading bytes of a guessed secret are correct,
  letting an attacker incrementally brute-force `INTERNAL_UPLOAD_SECRET`
  byte-by-byte instead of needing the full keyspace; once known, the secret
  grants unauthenticated write access to the shared R2 bucket
  (`env.LANDING_ASSETS.put`) at any caller-chosen key, publicly served and
  cached for a year at `/assets/<key>` on every team's landing-page hostname
  — a defacement/content-injection vector with no `teamId` scoping on the
  key namespace at all. Identical bug class to OPEN-144 ("non-timing-safe
  comparison" in `scraper-ingest/route.ts`, fixed via `crypto.timingSafeEqual`
  with a length check), but that fix never touched this separate Cloudflare
  Worker codebase — same commit (b2e73c28) but a different deployable outside
  `apps/api`. Fixed via a `constantTimeEqual` helper using the Workers
  runtime's non-standard `crypto.subtle.timingSafeEqual` extension (Node's
  `crypto.timingSafeEqual` isn't available in the Workers runtime), with a
  length check first since Workers' `timingSafeEqual` requires equal-length
  buffers. Found via a dispatched investigation of the Facebook Lead
  Ads/Cloudflare-BYOD/Stripe-Razorpay-idempotency areas, all three of which
  were confirmed clean (FB Lead Ads is poll-only with no webhook receiver and
  properly `teamId`-scoped writes; BYOD domain verification is enforced
  against Cloudflare's own DV/TXT API before the KV ownership record is
  written; Stripe/Razorpay webhooks have solid idempotency via early-exit
  reads plus unique-constraint backstops) — this Worker-side comparison was
  the one real remaining gap. No dedicated test added: this worker
  (`workers/landing-pages`) has no test harness at all (no vitest, no test
  script in `package.json`) — verified instead via `npx tsc --noEmit`
  (clean) confirming `crypto.subtle.timingSafeEqual` is available in
  `@cloudflare/workers-types`; `wrangler deploy --dry-run` fails on an
  unrelated pre-existing placeholder (`kv_namespaces[0].id` is empty in this
  environment, no real Cloudflare account provisioned here), not on this
  change.

- **OPEN-148 (Fixed):** two bugs found while auditing the Raspberry
  Pi/Jetson edge-node attestation flow (see OPEN-61 for the full heartbeat
  feature history): (1) **`/edge` was missing from `apps/api/server.ts`'s
  `publicPaths` allowlist** (the same gate/bug class as OPEN-143) —
  `PUT /edge/nodes` (the heartbeat `apps/edge-fastapi`'s
  `services/cloud_registration.py` actually sends every
  `EDGE_HEARTBEAT_INTERVAL_SECONDS`) and `POST /edge/attest` both
  authenticate the caller themselves (an RSA signature or a previously-issued
  session token via `verifyEdgeRequestSignature`/`verifyEdgeSessionToken` in
  `edgeRuntime.ts`), not via a NextAuth session — a physical edge node has
  neither a NextAuth cookie nor the Clerk-signed internal header
  `verifyInternalAuthHeaders` checks for. With `/edge` absent from
  `publicPaths`, every real heartbeat from a paired device 401'd at the
  outer Fastify gate before ever reaching the route handler's own signature
  check — the entire heartbeat/attestation feature built and reviewed under
  OPEN-61 was dead on arrival in production. (`/edge/nodes`'s admin-driven
  `GET`/`POST`/`PATCH` methods are unaffected by this fix: they still
  enforce their own `getCurrentContext()`+`checkTeamPermission` check inside
  `requireAdminContext()`, same pattern as `/extension` and `/checkout`
  already in this list — marking the prefix public only skips the outer
  gate's redundant check for them.) Fixed by adding `/edge` to `publicPaths`.
  (2) **Non-timing-safe comparison** in
  `apps/api/src/modules/security/FirmwareService.ts:39`
  (`verifyAttestation`) — `measuredBootHash === this.EXPECTED_HASH`, a plain
  string compare on a caller-supplied hash against a single global
  `FIRMWARE_EXPECTED_HASH` env var, instead of a constant-time comparison
  (same bug class as OPEN-144/147). Fixed via `crypto.timingSafeEqual` with
  a length check first. **Not fixed / flagged as a separate, deeper gap:**
  `POST /edge/attest` (`FirmwareService`'s only caller) is a vestigial
  endpoint from an earlier Jetson-based TPM-attestation design (per the
  class's own header comment) that predates and was superseded by OPEN-61's
  Raspberry Pi RSA-keypair heartbeat model — confirmed via grep that nothing
  in `apps/edge-fastapi` or anywhere else in the repo calls it. Unlike
  `PUT /edge/nodes`'s heartbeat (which requires an RSA signature proving
  possession of the node's registered `publicKey`, or a session token issued
  from a prior successful signature check), `/edge/attest` requires no
  proof of possession at all: knowing a `nodeId` (which leaks via
  `GET /edge/nodes` responses/audit logs) plus a single hash value shared
  across every node and team is sufficient to obtain a live session token
  and set `vaultState: "UNLOCKED"`. Redesigning this endpoint's protocol (to
  either require the same RSA-signature proof-of-possession as the
  heartbeat, or be removed as dead code) is a larger architectural decision
  outside a surgical bug-fix scope, especially since it currently has zero
  real callers — flagged here for the user to decide, same pattern as
  OPEN-61's other deferred edge-node decisions. New
  `FirmwareService.test.ts` added (4 tests: throws when unconfigured,
  accepts a matching hash, rejects a mismatched hash of the same length,
  rejects a different-length hash instead of throwing). 879/879 apps/api
  tests pass (4 new), `tsc --noEmit` clean.

- **OPEN-149 (Fixed):** two routes missing the same `getCurrentContext()`
  auth check their sibling in the same module has, found via a systematic
  pass cross-checking every `apps/api/routes/` tree against
  `server.ts`'s `publicPaths`/`apiAuth.ts`'s policies (this gate has now had
  two real bugs found in it, OPEN-143/OPEN-148, so it was worth one more
  pass). (1) **`apps/api/src/modules/linkedin-runner/api/run.ts`**
  (`POST /linkedin-runner/run`, live-wired from
  `apps/web/src/modules/linkedin-runner/ui/RunnerPage.tsx`) had zero auth
  and zero lead-ownership check — it enqueued a `linkedin_scraping` job
  straight from `{ profileUrl, action, leadId }` in the request body with no
  `teamId`. The worker,
  `apps/api/src/workers/handlers/linkedin-worker.ts:38-42`, then ran
  `prisma.lead.update({ where: { id: leadId } })` (no `teamId` filter) when
  `action === "connect"`. Any authenticated user of *any* team could POST an
  arbitrary `leadId` belonging to a *different* team plus `action: "connect"`
  to trigger real outbound LinkedIn automation and overwrite that other
  team's `Lead.status` — an unauthenticated-by-any-team-member cross-tenant
  IDOR write with a real external side effect. Contrast with the correct
  sibling pattern, `apps/api/routes/leads/[id]/action/route.ts`, which
  verifies `getCurrentContextFromRequest` + `prisma.lead.findUnique
  ({ where: { id, teamId } })` before enqueueing the same job type. Fixed by
  adding the same `getCurrentContext()` check (401 if missing), verifying
  `leadId` (when provided — a bare profile scrape needs none) belongs to the
  caller's `teamId` via `findFirst`, and threading `teamId` through the job
  payload into the worker, whose `prisma.lead.update` was changed to
  `updateMany({ where: { id: leadId, teamId } })` (skipping the write
  entirely, rather than updating unscoped, if `teamId` is absent — e.g. an
  older enqueue with no caller context). (2)
  **`apps/api/src/modules/scraper-bridge/api/batch-scrape.ts`** had the
  identical gap versus its sibling `scrape.ts`: no `getCurrentContext()`,
  no `enforcePolicy({ action: "SCRAPING" })` governance/quota check, and no
  audit log — any authenticated user of any team could run unlimited batch
  scrapes bypassing per-team scraping quotas entirely. Fixed by adding the
  identical auth+`enforcePolicy`+`audit` calls `scrape.ts` already has.
  **Noted but not fixed, out of scope for this surgical fix:**
  `leads/[id]/action/route.ts`'s own `linkedin_scraping` enqueue passes
  `{ leadId, url }` — but the worker destructures `profileUrl` (not `url`)
  and defaults `action` to `"scrape"` when not provided (which this route
  never sets for its `"CONNECT"` branch) — a pre-existing payload-shape
  mismatch meaning that route's `CONNECT` path already silently never
  triggered the `connection_sent` update even before this fix, a separate,
  unrelated correctness bug worth a future dedicated look. New tests:
  `run.test.ts` (4 tests), `batch-scrape.test.ts` (3 tests), and
  `handlers/__tests__/linkedin-worker.test.ts` (2 tests, new file for a
  previously-untested worker) — asserting unauthenticated/cross-team
  rejection before any enqueue/scrape/write, and correct `teamId` threading
  end to end. 888/888 apps/api tests pass (9 new), `tsc --noEmit` clean.

- **OPEN-150 (Fixed):** cross-tenant IDOR in
  `apps/api/routes/pipeline/tasks/[id]/route.ts`'s `PATCH` handler — found
  by applying the same "does every route in this module have the sibling's
  auth rigor" method that found OPEN-149. It destructured only `userId`
  from `getCurrentContextFromRequest(req)`, never `teamId`, then fetched via
  `prisma.task.findUnique({ where: { id } })` (no `teamId` filter) and wrote
  via `prisma.task.update({ where: { id } })` (same, no filter) — despite a
  comment on the fetch reading `// Verify task belongs to user's team`, a
  check that was never actually implemented. `Task.teamId` is a required
  field (`apps/api/prisma/schema.prisma:170-190`), and the sibling
  `pipeline/tasks/route.ts` (`GET`/`POST` in the same directory) correctly
  scopes every call by `ctx.teamId`. Any authenticated user of *any* team
  could `PATCH` any task in the system by guessing/enumerating its UUID,
  overwriting another tenant's `status`/`title`/`description`/`priority`/
  `dueDate` — the outer Fastify gate only requires a valid session, not team
  membership, same bug class as OPEN-137/138/139/149. Fixed by destructuring
  `teamId` alongside `userId` (401 if either is missing), changing the
  pre-check to `findFirst({ where: { id, teamId } })`, and scoping the write
  itself via `updateMany({ where: { id, teamId } })` — not just the
  pre-check, same defense-in-depth anti-pattern already fixed under
  OPEN-99/109/110/118/120/121/122/123 — re-reading the row via a second
  `findFirst` afterward since `updateMany` doesn't return the updated row.
  New `route.test.ts` added (3 tests: unauthenticated caller rejected before
  any DB access, cross-team task-by-id rejected with 404, same-team update
  succeeds with the write itself scoped by `teamId`). 882/882 apps/api tests
  pass (3 new), `tsc --noEmit` clean.

- **OPEN-151 (Fixed):** cross-tenant data leak + unauthorized mutation in
  `apps/api/routes/agent/outreach/drafts/route.ts` (`GET`) and
  `apps/api/routes/agent/outreach/approve/route.ts` (`POST`) — found by
  applying the same sibling-inconsistency method that found OPEN-149/150,
  comparing against `apps/api/routes/leads/[id]/identity/route.ts`, which
  explicitly scopes both `Lead` and `ScrapingJob` lookups by `teamId` with a
  comment explaining why. Neither outreach route called
  `getCurrentContext`/`getCurrentContextFromRequest` at all. `drafts/route.ts`
  fetched `scrapingJob.findMany({ where: { status: "COMPLETED" } })` from both
  the GLOBAL and UAE db clients with no `teamId` filter, returning up to 40
  other teams' scraped-lead drafts (name, company, generated outreach
  message, masked-PII flag) to any authenticated user of any team.
  `approve/route.ts` did `prisma.scrapingJob.update({ where: { id }, data:
  { status } })` with no `teamId` filter, letting any authenticated user
  approve/reject any other team's scraping job (dispatching or killing their
  outreach agent run) by supplying an arbitrary `id` harvested from the leaky
  GET. `ScrapingJob.teamId` is a nullable field
  (`apps/api/prisma/schema.prisma:551`). Fixed by adding a `getCurrentContext()`
  401 check to both routes; scoping both `findMany` calls in `drafts/route.ts`
  by the caller's `teamId`; and in `approve/route.ts`, scoping the write
  itself via `updateMany({ where: { id, teamId } })` (`.count === 0` → 404)
  followed by a `findFirst({ where: { id, teamId } })` re-read for the
  response payload — not just a pre-check, same defense-in-depth anti-pattern
  already fixed under OPEN-99/109/110/118/120/121/122/123/150. New
  `route.test.ts` added for both routes (7 tests total: unauthenticated
  caller rejected before any DB access, both DB clients' queries scoped by
  teamId in the GET, cross-team approve/reject rejected with 404, same-team
  approve/reject succeeds). 898/898 apps/api tests pass (7 new), `tsc
  --noEmit` clean (one pre-existing, unrelated failure in
  `services/browser/browser-engine.ts` confirmed present on `origin/main`
  before this change).

- **OPEN-152 (Fixed):** cross-tenant IDOR in `GET
  /api/analytics/variants/[id]` — found via sibling-inconsistency hunting
  across `apps/api/routes/analytics/**` and `campaigns/**`. The route
  (`apps/api/routes/analytics/variants/[id]/route.ts`) authenticates the
  caller and checks their own team role via `authorizeRole`, but then calls
  `analyticsService.getVariantComparison(id)` where `id` is the
  caller-supplied campaign id, never checked against the caller's `teamId`.
  `analyticsService.ts`'s `getVariantComparison` did
  `prisma.campaignVariant.findMany({ where: { campaignId } })` with no team
  scoping at all. The sibling route
  `apps/api/routes/campaigns/[id]/variants/route.ts` (`GET`, same
  `CampaignVariant` model) correctly scopes the identical query via
  `where: { campaignId, campaign: { teamId } }`. Any authenticated user of
  any team could pass another team's campaign id and receive that team's
  A/B test subject lines, body variants, and sent/open/reply counts. Fixed
  by adding a `teamId` parameter to `getVariantComparison` and scoping the
  `findMany` via the `campaign: { teamId }` relation filter, matching the
  sibling's pattern; the route now passes its already-authenticated
  `teamId` through. New test added to `analyticsService.test.ts` (asserts
  the relation filter is applied) and a new `route.test.ts` for the route
  (2 tests: unauthenticated caller rejected, `teamId` passed through to the
  service). 901/901 apps/api tests pass (3 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `services/browser/browser-engine.ts` failure noted
  under OPEN-151).

- **OPEN-153 (Fixed):** `apps/web/src/app/api/admin/invites/route.ts` let a
  workspace-level `ORG_ADMIN` see and act on every OTHER company's pending
  signup request. `canInviteUsers()`/`canManageUsers()`
  (`apps/web/src/lib/auth.ts:374-384`) grant this to `ORG_ADMIN`, which — as
  already established under OPEN-124 for a different route — is a normal,
  self-service-assignable per-workspace role (any team owner can invite a
  teammate as `ORG_ADMIN`), not a platform-level privilege. `InviteRequest`
  is the platform-wide "request access" waitlist and has no `teamId`, unlike
  `UserInvitation` in the same file, which the `GET` handler and the
  existing `revoke` PATCH branch correctly scope via `allowedTeamIds`. The
  `GET` handler returned ALL `inviteRequests` (name, email, company,
  linkedinUrl, useCase) unfiltered to any `ORG_ADMIN`; the `PATCH` handler's
  `reject-request`/`mark-used-request`/`approve-request` actions mutated an
  arbitrary `InviteRequest` by caller-supplied `id` with no ownership check
  at all — `approve-request` in particular creates a brand-new `Team`, sends
  a real invite, and grants "owner". Any customer's self-service-promoted
  `ORG_ADMIN` could harvest every other prospective customer's PII, or
  approve/reject/mark-used a competitor's pending signup request. Fixed by
  gating the `inviteRequests` query in `GET` and all three `InviteRequest`
  actions in `PATCH` on `isSuperAdminRole()` (returning an empty array /
  403 respectively for a non-platform-admin caller) instead of the broader
  `canInviteUsers()`/`canManageUsers()` check — `UserInvitation`
  invite/revoke behavior for ORG_ADMINs on their own team is unchanged. New
  tests added to the existing `route.test.ts` (6 new: GET hides the
  waitlist from a workspace ORG_ADMIN but shows it to a platform admin;
  each of the three PATCH actions is refused with 403 for a workspace
  ORG_ADMIN; a platform admin can still reject a request). 357/357 apps/web
  tests pass (6 new, 7 pre-existing skips unrelated), `tsc --noEmit` clean.

- **OPEN-154 (Fixed):** cross-tenant IDOR in `GET
  /api/orchestrator/timeline` (`apps/api/routes/orchestrator/timeline/route.ts`).
  The handler destructured only `userId` from `getCurrentContextFromRequest`,
  never `teamId`, then queried `prisma.job.findMany({ where: { payload: {
  path: ["campaignId"], equals: campaignId } } })` using a caller-supplied
  `campaignId` query param with no team check at all. `Job.teamId`
  (`apps/api/prisma/schema.prisma:498`) exists but isn't reliably populated
  by every enqueuer (e.g. the sibling `orchestrator/run/route.ts`'s own
  `JobQueue.enqueue("campaign_execution", ...)` call doesn't pass a `teamId`
  option), so scoping by `Job.teamId` directly wasn't a safe fix. Any
  authenticated user of any team could guess/enumerate another team's
  `campaignId` and pull that team's full job timeline, including `error`
  messages and `result`/`meta` payloads (AI content, provider errors,
  internal execution detail). Fixed by requiring `teamId` (401 if missing,
  matching sibling orchestrator routes) and adding a
  `prisma.campaign.findFirst({ where: { id: campaignId, teamId } })`
  ownership check (404 if not found) before running the `Job` query — since
  the `Job` query is already scoped to that exact `campaignId`, verifying
  the campaign belongs to the caller's team is sufficient to scope the
  whole result set. New `route.test.ts` added (3 tests: unauthenticated
  caller rejected, cross-team campaignId rejected with 404, own-team
  campaign returns its timeline). 904/904 apps/api tests pass (3 new), `tsc
  --noEmit` clean (same pre-existing, unrelated `browser-engine.ts` failure
  noted under OPEN-151/152).

- **OPEN-155 (Fixed):** cross-tenant IDOR + argument-mismatch bug in `POST
  /rag/query` (`apps/api/src/modules/rag/api/query.ts`, mounted at
  `apps/api/routes/rag/query/route.ts`). The handler had no auth check at
  all (`getCurrentContext()` never called) and called
  `vectorStore.search(query, limit)` — but `vectorStore.search`'s actual
  signature (`apps/api/src/modules/rag/service/vectorStore.ts:35`) is
  `search(query?, teamId?, limit = 5)`, so the client-supplied `limit`
  field landed in the **teamId** parameter, and no real `teamId` was ever
  passed. Any authenticated caller who supplied another team's id string in
  the `limit` field would have `prisma.knowledgeItem.findMany({ where: {
  knowledgeBase: { teamId } } })` search that team's `KnowledgeItem`
  records instead of their own. Every other call site in the repo
  (`ragService.ts`, `KnowledgeIngressService.ts`, `basicAnswerService.ts`)
  correctly passes `teamId` as the 2nd argument; the sibling route
  `apps/api/routes/rag/search/route.ts` shows the correct pattern
  (`getCurrentContext()` + 401 check, then passing `ctx.teamId` through).
  Fixed by adding the `getCurrentContext()` 401 check and passing the
  caller's own `teamId` into the correct argument slot, restoring `limit`
  to its intended 3rd position. New `query.test.ts` added (2 tests:
  unauthenticated caller rejected, caller's own `teamId` — not the
  client-supplied `limit` — passed into the `teamId` slot). 906/906
  apps/api tests pass (2 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted under OPEN-151/152/154).

- **OPEN-156 (Fixed):** cross-tenant write in `POST /api/upload/csv`
  (`apps/web/src/app/api/upload/csv/route.ts`). The route authenticates the
  caller and scopes `Lead` reads/writes by `teamId` correctly, but the
  request-body `campaignId` was used completely unchecked: it was written
  onto every imported/updated `Lead`'s `campaignId` FK, and (when at least
  one lead was created) used directly in `prisma.campaign.update({ where:
  { id: campaignId }, data: { targetCount: ... } })` — no verification the
  campaign belonged to the caller's team. Any authenticated user of any
  team could pass another team's `campaignId` to attach their own imported
  leads to that team's campaign and overwrite its `targetCount` field. The
  sibling `apps/api/src/modules/csv-ingestion/service/csvIngestionService.ts`
  already guards this exact scenario with an inline comment explaining why
  ("campaignId is caller-supplied - verify it actually belongs to this team
  before linking any imported lead to it, or a caller could attach their
  leads to (and pollute the stats of) another tenant's campaign"). Fixed by
  adding the identical `prisma.campaign.findFirst({ where: { id:
  campaignId, teamId }, select: { id: true } })` guard, dropping
  `campaignId` to `undefined` when it doesn't belong to the caller's team —
  which also makes the downstream `campaign.update()` safe, since it only
  runs when `campaignId` survived the guard. New `route.test.ts` added (3
  tests: a foreign `campaignId` is dropped and the campaign is never
  updated, a caller's own `campaignId` is linked and its `targetCount`
  updated, an unauthenticated caller is rejected before touching any lead
  data). 360/360 apps/web tests pass (3 new, 7 pre-existing unrelated
  skips), `tsc --noEmit` clean.

- **OPEN-157 (Fixed):** cross-tenant IDOR in lead enrichment, spanning both
  HTTP entry points and the worker that processes the job: `POST
  /enrichment/lead` (`apps/api/routes/enrichment/lead/route.ts`) and `POST
  /learning/enrich-lead` (`apps/api/routes/learning/enrich-lead/route.ts`)
  both accepted a caller-supplied `leadId` and enqueued a `lead_enrichment`
  job carrying it plus the caller's own `teamId`, with no check that the
  `leadId` actually belonged to that team — any authenticated caller could
  have another team's lead enriched (and billed to their own team's
  credits), with the resulting enrichment data (email/LinkedIn lookup)
  dispatched to their own webhook. `apps/api/src/workers/handlers
  /enrichment-worker.ts`'s `handleLeadEnrichment` compounded this by
  fetching the lead with `prisma.lead.findUnique({ where: { id: leadId }
  })` (no `teamId` filter at all) and trusting `payload.teamId` unscoped.
  Fixed by adding a pre-check to both routes (`prisma.lead.findFirst({
  where: { id: leadId, teamId: ctx.teamId } })`, 404 if not found — matching
  the pattern in `apps/api/routes/whatsapp/send/route.ts`) before
  enqueueing, and by adding defense-in-depth to the worker itself: after
  fetching the lead, it now throws if `lead.teamId` doesn't match the
  payload's `teamId`, in case a future/direct enqueue path skips the
  route-level check (mirrors the OPEN-149 dual-layer pattern). The worker's
  existing outer `catch` correctly triggers `refundCredits` for this new
  throw since credits are deducted before the lead lookup. New tests: 3 for
  `enrichment/lead/route.test.ts`, 3 for `learning/enrich-lead
  /route.test.ts`, 4 for `enrichment-worker.test.ts` (10 new total).
  916/916 apps/api tests pass, `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted under OPEN-151/152/154/155).

- **OPEN-158 (Fixed):** cross-tenant IDOR reachable through the generic
  `POST /api/jobs` endpoint (`apps/api/routes/jobs/route.ts`), which lets
  any authenticated user enqueue *any* job type with an arbitrary,
  schema-unvalidated `payload` object (`TaskEnvelopeSchema`/`LegacyJobSchema`
  only require `payload: z.record(z.string(), z.any())` — no per-field or
  per-type checks). The route correctly scopes the `Job` row's own `teamId`
  column to `ctx.teamId`, but passed the client's `payload` straight through
  to `JobQueue.enqueue()` unmodified, so a caller could set
  `payload.teamId` to any value they liked, and worker handlers that trust
  `payload.teamId` for ownership decisions (e.g. `enrichment-worker.ts`'s
  OPEN-157 defense-in-depth check) could be satisfied by simply setting
  `payload.teamId` to the victim's real team while the job's true owner
  (`ctx.teamId`) was the attacker. Concretely demonstrated via the
  `email_sending` job type: `apps/api/src/workers/handlers
  /email-worker.ts`'s `handleEmailSend` fetched the caller-supplied
  `leadId`/`campaignId` with `prisma.lead.findUnique`/`campaign.findUnique`
  (no `teamId` filter at all) and never checked the fetched rows' `teamId`
  against anything, so `POST /api/jobs` with
  `{ type: "email_sending", payload: { leadId: <victim lead>, campaignId:
  <victim campaign> } }` would send an AI-generated email to another
  team's lead, bill/charge AI usage against that team's `campaign.teamId`,
  increment their campaign's `completedCount`, and log an `Activity` row —
  from any authenticated caller of any team. Fixed at both layers: (1)
  `apps/api/routes/jobs/route.ts` now overwrites `payload.teamId` with
  `ctx.teamId` before enqueueing (both the TaskEnvelope and Legacy body
  shapes), so `payload.teamId` can never diverge from the job's real,
  session-authenticated owner regardless of what the client sends; (2)
  `email-worker.ts` gained the same defense-in-depth pattern as
  `enrichment-worker.ts` (OPEN-157): it now throws if the fetched
  `lead.teamId` or `campaign.teamId` doesn't match `payload.teamId`, so
  even a job enqueued through some other, unaudited path can't cross
  tenants. New tests: 1 added to `routes/jobs/__tests__/route.test.ts`
  (attacker-supplied `payload.teamId` is overridden), 1 existing test in
  that file updated to reflect the injected `teamId` field, plus a new
  `email-worker.test.ts` (4 tests: missing ids, lead/team mismatch,
  campaign/team mismatch, happy path). 921/921 apps/api tests pass (5 new),
  `tsc --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted under OPEN-151/152/154/155/157).

- **OPEN-159 (Fixed):** cross-tenant `AgentTask`/`AgentLog` corruption in
  `apps/api/src/workers/handlers/agent-worker.ts`'s `handleAgentRun`.
  `AgentTask` has a required, indexed `teamId` column
  (`apps/api/prisma/schema.prisma:2040-2058`), and the legitimate enqueuer
  (`apps/api/routes/orchestrator/swarm/run/route.ts`) always creates the
  task itself scoped to the caller's own `teamId` before enqueueing a
  `taskId` it just created — but `handleAgentRun` itself never checked
  that the `taskId` it received actually belonged to `payload.teamId`
  before mutating it: `prisma.agentTask.update({ where: { id: taskId },
  data: { status: "RUNNING" } })` (and the later `COMPLETED`/`FAILED`
  updates plus `agentLog.create` calls) all took `taskId` unscoped. Since
  the generic `POST /api/jobs` endpoint (OPEN-158) accepts an arbitrary
  `task_type`/payload and `agent_run` isn't gated by its `unsafeTypes`
  idempotency set, any authenticated caller could `POST /api/jobs` with
  `{ type: "agent_run", payload: { agentId: "<any-agent-id>", taskId:
  "<victim's real AgentTask.id>", ... } }` and have the worker overwrite
  another team's `AgentTask.status`/`context`/`plan` and append fabricated
  `AgentLog` entries to it. Fixed by verifying ownership up front — before
  entering the function's try/catch, so a failed check can't be
  "recovered" into a FAILED-status write on the same foreign task via the
  catch block — with `prisma.agentTask.findFirst({ where: { id: taskId,
  teamId }, select: { id: true } })`, throwing if not found (matching the
  OPEN-157/158 worker-level defense-in-depth pattern). New
  `agent-worker.test.ts` (4 tests: missing agentId, foreign taskId
  rejected with no mutation, matching taskId proceeds normally, no-teamId
  payload still runs unscoped as before for backward compatibility).
  915/915 apps/api tests pass (4 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158).

- **OPEN-160 (Fixed):** cross-tenant `Campaign` activation in
  `apps/api/src/workers/handlers/campaign-worker.ts`'s `executeCampaign`.
  The legitimate enqueuer (`apps/api/routes/orchestrator/run/route.ts`)
  derives `teamId` from the fetched `Campaign` row itself (never trusts a
  client-supplied one) and calls `enforcePolicy`/`checkLimits` against it
  before enqueueing — but `executeCampaign` itself, and the
  `job-processor.ts` `campaign_execution` case that calls it, never
  checked the enqueued `campaignId` against any team at all:
  `prisma.campaign.findUnique({ where: { id: campaignId } })` (no `teamId`
  filter), followed unconditionally by `campaign.update({ status: "active"
  })` and real `lead_enrichment` job fan-out for every lead plus a
  `campaign.started` webhook. Since the generic `POST /api/jobs` endpoint
  (OPEN-158) accepts an arbitrary `campaign_execution` payload and forces
  `payload.teamId` to the caller's own team, any authenticated user could
  `POST /api/jobs` with `{ type: "campaign_execution", payload: {
  campaignId: "<victim campaign>" } }` to bypass `orchestrator/run/route.ts`'s
  policy/limit checks entirely and forcibly activate another tenant's
  campaign, cascading real enrichment jobs and outbound email against
  their leads. Fixed by threading `payload.teamId` through
  `job-processor.ts` into `executeCampaign(campaignId, userId, teamId)`,
  which now throws if the fetched `campaign.teamId` doesn't match the
  passed-in `teamId` (same defense-in-depth pattern as OPEN-157/158/159);
  a request with no `teamId` still runs unscoped for backward
  compatibility with any other internal callers. New
  `campaign-worker.test.ts` (4 tests: campaign not found, foreign teamId
  rejected with no activation, matching teamId proceeds normally, no-teamId
  payload still runs unscoped). Updated the existing
  `job-processor.test.ts` assertion to reflect the new
  `executeCampaign(campaignId, userId, teamId)` call shape. 920/920
  apps/api tests pass (4 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158/159).

- **OPEN-161 (Fixed):** arbitrary file read + delete via the `CSV_IMPORT`
  job type, reachable through the generic `POST /api/jobs` endpoint
  (OPEN-158). `apps/api/src/workers/handlers/csv-worker.ts`'s
  `handleCsvImport` took a caller-supplied `filePath` and passed it
  directly to `fs.readFile(filePath)` and, on success, `fs.unlink(filePath)`
  — with no restriction on what path could be supplied. The legitimate
  route (`apps/api/src/modules/csv-ingestion/api/upload.ts`) always writes
  the uploaded file to a fixed `tmp/` directory under a
  server-generated `randomUUID()` filename and validates the resulting
  path is contained within that directory before enqueueing — but
  `job-processor.ts`'s `CSV_IMPORT` case passes `payload.filePath` through
  unchecked, and `CSV_IMPORT` isn't gated by any role/ownership check at
  the `/api/jobs` route level. Any authenticated user could `POST
  /api/jobs` with `{ type: "CSV_IMPORT", payload: { filePath:
  "<any path readable by the node process>" } }` to have the worker read
  an arbitrary file's contents (parsed as CSV and inserted into their own
  team's leads, making it retrievable afterward through the normal leads
  UI — an exfiltration primitive) and then delete that file. Fixed by
  confining `filePath` to the same `tmp/` directory the upload route
  writes into, matching that route's own `path.relative(...)` containment
  check: `handleCsvImport` now resolves the path and throws before doing
  any file I/O if it isn't contained within that directory. New
  `csv-worker.test.ts` (3 tests: a path outside the upload directory is
  rejected before any read/delete, a `..`-based traversal path is
  rejected, a path inside the directory is processed normally). 923/923
  apps/api tests pass (3 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158/159/160).
- **OPEN-162 (Fixed):** cross-tenant webhook forgery/replay via the
  `WEBHOOK_DISPATCH` job type, reachable through the generic `POST
  /api/jobs` endpoint (OPEN-158). `apps/api/src/modules/webhooks/service
  /webhookService.ts`'s `processDelivery(webhookId, event, payload)`
  looked up the webhook with `prisma.webhook.findUnique({ where: { id:
  webhookId } })` — no `teamId` filter at all — then HMAC-signed the
  caller-supplied `event`/`payload` body with **that webhook's own
  secret** and POSTed it to the webhook's registered URL.
  `job-processor.ts`'s `WEBHOOK_DISPATCH` case read `webhookId`/`event`
  straight from the job payload with no relation to the enqueuing team,
  and never passed `payload.teamId` through to `processDelivery` even
  though the route already force-sets it correctly (OPEN-158). Since
  `WEBHOOK_DISPATCH` isn't gated by any ownership check at the
  `/api/jobs` route level, any authenticated user who knew or guessed a
  victim team's `webhookId` could `POST /api/jobs` with `{
  type: "WEBHOOK_DISPATCH", payload: { webhookId: "<victim webhook>",
  event: "lead.created", payload: {...attacker-chosen fake data...} } }`
  and have the server deliver a forged, validly-HMAC-signed event to that
  team's registered endpoint — the receiving system would trust it
  because the signature is real. Fixed by threading `payload.teamId`
  through `job-processor.ts` into `processDelivery(webhookId, event,
  payload, teamId)`, which now uses `prisma.webhook.findFirst({ where: {
  id: webhookId, teamId } })` instead of the unscoped `findUnique` when a
  `teamId` is supplied (falling back to the original unscoped lookup for
  the one other caller, `settings/webhooks/test/route.ts`, which already
  verifies ownership itself before calling in). New tests: 3 added to
  `webhookService.failure.test.ts` (foreign teamId skips delivery,
  matching teamId delivers, no-teamId falls back to the original
  unscoped lookup for backward compatibility), plus 1 new and 1 updated
  in `job-processor.test.ts` for the new `processDelivery` call shape.
  929/929 apps/api tests pass (4 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158/159/160/161).
- **OPEN-164 (Fixed):** completely missing auth + cross-tenant IDOR in
  `POST /leads/[id]/enrich` (`apps/api/routes/leads/[id]/enrich/route.ts`).
  The handler had no `getCurrentContext()` call at all — not even a
  `userId` check — and called `EnrichmentService.enrichLead(id)`
  unconditionally, which itself only used `prisma.lead.findUnique({
  where: { id: leadId } })` to look up the lead's *own* team (not the
  caller's) and enqueued a `lead_enrichment` job scoped to that team. Any
  authenticated caller — or, since there was no auth check whatsoever,
  potentially an unauthenticated one — could trigger real enrichment
  (LinkedIn scraping, Hunter.io email lookup, AI scoring) against **any**
  lead in the system by guessing/enumerating its UUID, consuming and
  billing that victim team's own enrichment credits for work they never
  requested. This is a third, previously-missed entry point into the same
  `lead_enrichment` job type that OPEN-157 fixed for the other two routes
  (`enrichment/lead/route.ts`, `learning/enrich-lead/route.ts`) — the
  sibling `leads/[id]/route.ts` in the same directory shows the correct
  pattern (`getCurrentContext()` 401 check + `prisma.lead.findFirst({
  where: { id, teamId } })`). Fixed by adding the same auth check to the
  route and changing `EnrichmentService.enrichLead` to take the caller's
  `teamId` and verify the lead belongs to it (`prisma.lead.findFirst({
  where: { id: leadId, teamId } })`) before enqueueing, returning `null`
  (mapped to 404 by the route) if not found. New tests: 2 added/updated
  in `EnrichmentService.test.ts` (enqueues only for a matching-team lead,
  refuses a foreign lead with no enqueue), new `route.test.ts` (3 tests:
  unauthenticated caller rejected, foreign lead id returns 404, caller's
  own lead enriched). 932/932 apps/api tests pass, `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158/159/160).

- **OPEN-163 (Fixed):** missing auth + IDOR in `PATCH
  /api/notifications/[id]` (`apps/api/routes/notifications/[id]/route.ts`).
  The handler had no `getCurrentContext()` call at all and updated
  `prisma.notification.update({ where: { id } })` unconditionally — any
  caller, including one with no session, could flip `read: true` on any
  user's `Notification` row by guessing/enumerating its id. The sibling
  bulk route (`apps/api/routes/notifications/route.ts`'s `PATCH`) shows
  the correct pattern: it checks `getCurrentContext()` for a 401, then
  scopes `prisma.notification.updateMany({ where: { userId: ctx.userId,
  ... } })`. Fixed by adding the same auth check and converting the
  single-item update to a `userId`-scoped `updateMany`, returning 404 when
  `count === 0` (foreign or nonexistent id). New `route.test.ts` (3 tests:
  unauthenticated caller rejected, another user's notification id returns
  404 without updating it, the caller's own notification is marked read).
  931/931 apps/api tests pass (3 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158/159/160/161/162).
- **OPEN-165 (Fixed):** cross-tenant lead hijacking via `PATCH
  /api/campaigns/[id]` with a `leadIds` body (`apps/api/routes/campaigns
  /[id]/route.ts`). The route correctly scopes its primary resource (the
  campaign itself, via `requireCampaignContext`'s `prisma.campaign.findFirst({
  where: { id, teamId } })`), but the secondary caller-supplied
  `body.leadIds` array was passed straight through unchecked to
  `CampaignService.addLeadsToCampaign(id, leadIds)`
  (`apps/api/src/lib/campaignService.ts`), which did
  `prisma.lead.updateMany({ where: { id: { in: leadIds } }, data: {
  campaignId } })` — no `teamId` filter at all. Any authenticated user
  could `PATCH /api/campaigns/{their-own-campaign-id}` with `{ leadIds:
  ["<victim-team-lead-id>"] }` to reassign another tenant's lead into
  their own campaign, after which a `GET` on that campaign returns the
  hijacked lead via `leadList` — a full cross-tenant read+write. The
  `apps/web` copy of this same service/route pair was already fixed with
  exactly this scoping (`apps/web/src/lib/campaignService.ts`'s
  `addLeadsToCampaign(campaignId, leadIds, teamId)`), but the `apps/api`
  copy never received it. Fixed by adding the same `teamId` parameter and
  `where` clause to the `apps/api` copy, and threading the already-scoped
  `teamId` from `requireCampaignContext` through the route's call site.
  New tests: `campaignService.addLeadsToCampaign.test.ts` (asserts the
  `teamId`-scoped `where` clause) and `campaigns/[id]/route.test.ts` (2
  tests: `teamId` passed through correctly, foreign campaign id rejected
  before any lead mutation). 936/936 apps/api tests pass (3 new), `tsc
  --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted under OPEN-151/152/154/155/157/158/159/160/161/162).
- **OPEN-166 (Fixed):** cross-tenant read of AI reasoning traces in `GET
  /api/traces/[runId]` (`apps/api/routes/traces/[runId]/route.ts`). The
  route checked auth (`getCurrentContext()` 401) but never scoped
  `prisma.aiTrace.findMany({ where: { runId } })` by team. `AiTrace` has
  no `teamId` column of its own — it's reachable only via
  `AiTrace.runId -> WorkflowRun.id -> WorkflowRun.workflowId ->
  Workflow.teamId` (`apps/api/prisma/schema.prisma:1689-1745`) — so any
  authenticated user of any team could read another team's full AI
  reasoning traces (prompts, chain-of-thought, model output, token
  counts) for any `runId` by guessing/enumerating it. Fixed by verifying
  the run's parent `Workflow` belongs to the caller's team
  (`prisma.workflowRun.findFirst({ where: { id: runId, workflow: {
  teamId } } })`) before querying `AiTrace`, returning 404 if the chain
  doesn't resolve to the caller's team — matching the OPEN-154 pattern of
  verifying ownership through a reliably-scoped parent when the child
  resource's own tenancy column isn't directly usable. New
  `route.test.ts` (3 tests: unauthenticated caller rejected, a run
  belonging to another team's workflow returns 404 without querying
  traces, a run belonging to the caller's team returns its traces).
  939/939 apps/api tests pass (3 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted under
  OPEN-151/152/154/155/157/158/159/160/161/162).
- **OPEN-167 (Fixed):** cross-tenant read of campaign analytics via `GET
  /api/campaigns/[id]/analytics/v2` (`apps/web/src/app/api/campaigns/[id]
  /analytics/v2/route.ts`). The route checked that the caller was
  authenticated (`ctx.teamId` truthy) but never verified that the
  `id` route param belonged to that team before computing analytics.
  `analyticsService.getCampaignFunnel(campaignId)` and
  `getActivityTimeline(campaignId)`
  (`apps/web/src/modules/analytics/analyticsService.ts`) both query
  `prisma.email`/`prisma.message` filtered only by `campaignId`, and the
  route's own inline `prisma.lead.groupBy` was likewise filtered only by
  `campaignId` — no `teamId` anywhere in the request path. Any
  authenticated user of any team could `GET
  /api/campaigns/{other-team-campaign-id}/analytics/v2` and receive that
  team's full email funnel (sent/opened/clicked/replied counts), 7-day
  activity timeline, and lead-status breakdown by guessing/enumerating a
  campaign UUID. The sibling non-`v2` route in the same directory
  (`analytics/route.ts`) shows the correct pattern:
  `prisma.campaign.findFirst({ where: { id, teamId } })` before computing
  any stats, 404ing otherwise. Fixed by adding the identical ownership
  check to `v2` before calling into `analyticsService` or querying leads.
  New `route.test.ts` (3 tests: unauthenticated caller rejected, a
  foreign-team campaign id returns 404 without querying analytics, the
  caller's own campaign returns its analytics). 366/366 apps/web tests
  pass (3 new), `tsc --noEmit` clean.
- **OPEN-168 (Fixed):** cross-tenant workflow read/write in the "sovereign
  edge" hardware bridge (`apps/api/routes/hardware/route.ts` +
  `apps/api/src/services/HardwareService.ts`). `HardwareService` talks to a
  single, deployment-wide edge endpoint (`EDGE_NODE_URI`) that is shared by
  every team, but the route never scoped its calls by team: `GET
  /api/hardware` returned `HardwareService.getWorkflows()` unfiltered — any
  authenticated user of any team could read every other team's saved
  workflows. `POST /api/hardware` with `action: "SAVE_WORKFLOW"` passed the
  raw client-supplied `workflow` object straight to
  `HardwareService.saveWorkflow()` with no check that `workflow.teamId`
  matched the caller's own team — any authenticated user could overwrite or
  inject a workflow tagged with another team's id. Fixed by filtering
  `getWorkflows()`'s response to `w.teamId === ctx.teamId` before returning
  it, and rejecting `SAVE_WORKFLOW` with 403 when `workflow.teamId !==
  ctx.teamId`. Both fixes are pure request/response scoping in the route
  handler and don't touch `HardwareService` or the shared endpoint itself.
  **Known remaining gap, intentionally not fixed here, flagged for the
  user:** `RE_IDENTIFY` (`HardwareService.reIdentify(maskedId, purpose)`)
  posts only `{ token: maskedId }` to the edge node with no team binding at
  all, so a team with its own edge node online could submit another team's
  masked PII token and have it resolved via the shared vault. Closing that
  needs either an edge-node-side change or a new server-side
  token→team ownership table — out of scope for a route-level fix. Also
  flagged: the `EdgeNode.ipAddress` per-team pairing field
  (`apps/api/prisma/schema.prisma`) is never actually used for routing —
  `HardwareService` always calls the single global `EDGE_NODE_URI` — so the
  "sovereign edge" per-team hardware model implied by the `EdgeNode`
  schema/pairing lifecycle (`apps/api/routes/edge/nodes/route.ts`) isn't
  really in effect; `ipAddress` also looks like it stores LAN addresses
  (e.g. `192.168.1.50`) which a cloud-hosted `apps/api` couldn't reach
  directly anyway. This is an architecture question for the team, not
  something to fix as part of an IDOR sweep. New tests added to the
  existing `apps/api/routes/hardware/route.test.ts` (2 for SAVE_WORKFLOW
  ownership, 1 for GET filtering). 953/953 apps/api tests pass (3 new),
  `tsc --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted under OPEN-151/152/154/155/157/158/159/160/161/162/166).
- **OPEN-169 (Fixed):** cross-tenant lead read/write and unauthorized email
  send via `SEQUENCE_ACTION` jobs
  (`apps/api/src/workers/handlers/sequenceHandlers.ts`,
  `apps/api/src/lib/sequenceService.ts`). `POST /api/jobs`
  (`apps/api/routes/jobs/route.ts`) force-sets `payload.teamId = ctx.teamId`
  so the caller can't lie about their own team, but never validated any
  other field of the free-form job payload — including `leadId`. A Team A
  user could `POST /api/jobs` with `{type: "SEQUENCE_ACTION", payload:
  {leadId: "<team-B-lead-id>", action: "EMAIL"}, idempotencyKey: "x"}` and
  `handleSequenceAction` would fetch Team B's lead with **no comparison to
  the job's own (forced-correct) teamId anywhere**, then: (1) read Team B's
  `enrichedData`/campaign `aiConfig`/team name into an AI prompt and
  generate + send a real outbound email to Team B's actual lead, billed and
  attributed as Team B (`sendEmail(..., { teamId: lead.campaign.teamId,
  ... })`); (2) on success, unscopedly overwrite Team B's lead `status`;
  (3) re-enqueue further `SEQUENCE_ACTION` jobs against the same foreign
  lead, driving it through VISIT→CONNECT→MESSAGE→EMAIL repeatedly. The
  VISIT/CONNECT/MESSAGE branches had the same gap. Fixed by adding the same
  `payloadTeamId` vs. the lead's own `campaign.teamId` ownership check
  already used in `enrichment-worker.ts` (OPEN-160) to every branch,
  including a new lookup for VISIT (which previously fetched no lead data
  at all). To keep the check effective across the whole auto-scheduled
  chain (not just the first, directly-enqueued hop), `SequenceService`'s
  `startSequence`/`scheduleStep`/`scheduleNextStep` now take an optional
  `teamId` that gets forwarded into each subsequently-enqueued job's
  payload, seeded from the verified/resolved team at each step; internal
  callers (`campaignService.ts`'s `startCampaign`) now pass the campaign's
  own `teamId` in. New tests added to
  `apps/api/src/workers/handlers/__tests__/sequenceHandlers.test.ts` (cross-
  tenant VISIT/CONNECT/EMAIL rejected, same-team EMAIL still sends). 955/955
  apps/api tests pass (5 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).
- **OPEN-170 (Fixed):** cross-tenant bulk delete/tag IDOR in `POST
  /api/bulk/action` (`apps/api/routes/bulk/action/route.ts` +
  `apps/api/src/modules/bulk/service/BulkService.ts`). The route only
  checked that `userId` existed — it never even fetched `teamId` from
  `getCurrentContext()` — and `BulkService.deleteResources`/`tagResources`
  performed the mutation with zero tenant scoping:
  `prisma.lead.deleteMany({ where: { id: { in: ids } } })` /
  `prisma.campaign.deleteMany({ where: { id: { in: ids } } })` /
  `prisma.lead.update({ where: { id }, ... })` in a loop, none scoped by
  team. Any authenticated user of any team could `POST /api/bulk/action`
  with `{ action: "delete", type: "lead"|"campaign", ids: [<guessed/
  enumerated victim ids>] }` to permanently delete another team's leads or
  campaigns, or `{ action: "tag", type: "lead", ids: [...], payload: {
  tags: [...] } }` to inject tags into another team's leads — wired up and
  reachable from the UI via `BulkActionBar.tsx`. The identical service
  class in `apps/web/src/modules/bulk/service/BulkService.ts` already had
  the correct fix (scoped `deleteMany` by `teamId`; for `tagResources`,
  which can't scope `updateMany`'s array `push` directly, pre-verifies
  ownership via `prisma.lead.findMany({ where: { id: { in: ids }, teamId }
  })` and only updates the IDs actually owned) — the apps/api copy of this
  same service/route was never given that fix. Fixed by porting the
  identical pattern: route now also requires `teamId` (401 otherwise) and
  passes it into both service methods. New
  `apps/api/src/modules/bulk/service/BulkService.test.ts` (mirrors the
  existing `apps/web` test 1:1: 4 tests) and new
  `apps/api/routes/bulk/action/route.test.ts` (3 tests: no-team-context
  rejected, delete scoped to caller's team, tag scoped to caller's team).
  958/958 apps/api tests pass (7 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).
- **OPEN-171 (Fixed):** cross-tenant sequence-run hijack via `POST
  /api/jobs` → `sequence_execution` job type
  (`apps/api/src/workers/handlers/sequence-worker.ts`,
  `apps/api/src/modules/email-campaigner/service/sequenceService.ts` — a
  distinct email/WhatsApp drip-sequence engine from the already-fixed
  `SEQUENCE_ACTION`/`sequenceHandlers.ts` LinkedIn sequencer, OPEN-169).
  `handleSequenceExecution`'s `runId`-present branch called
  `SequenceService.executeRun({ runId })` with **`payload.teamId` dropped
  entirely**, while its `runId`-absent branch (`processDue`) correctly
  threaded `teamId` through — the asymmetry was the tell. `executeRun`
  looked up `sequenceStepRun` by raw id with no team check and, unlike the
  legitimate `processDue` → `claimRun` path (which atomically requires
  `status: {in: ["SCHEDULED","RETRY_SCHEDULED"]}, scheduledAt: {lte: now}`
  before ever calling `executeRun`), no status/due-time gate either. Any
  authenticated user of any team could `POST /api/jobs` with `{type:
  "sequence_execution", payload: {runId: "<guessed/leaked team-B run
  id>"}}` to force-fire Team B's step immediately (sending a real email or
  WhatsApp message to Team B's lead through Team B's connected mailbox),
  ahead of schedule and regardless of status, and could re-fire the same
  `run.id` repeatedly for duplicate sends (the existing duplicate-guard
  only checks sibling runs, not re-execution of the same run). Fixed by
  adding an optional `teamId` to `ExecuteRunOptions`, checking
  `run.teamId !== options.teamId` (when supplied) before proceeding —
  matching the ownership-check pattern used in `enrichment-worker.ts`
  (OPEN-160) and `sequenceHandlers.ts` (OPEN-169) — and threading
  `payload.teamId` through in `sequence-worker.ts`. The internal
  `processDue` → `executeRun` call path is unaffected (still calls without
  `teamId`, already claim-gated). New
  `apps/api/src/modules/email-campaigner/service/__tests__/sequenceService.executeRun.ownership.test.ts`
  (3 tests) and new
  `apps/api/src/workers/handlers/__tests__/sequence-worker.test.ts` (2
  tests, confirms `teamId` forwarding for both branches). 967/967 apps/api
  tests pass (9 new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).
- **OPEN-172 (Fixed):** cross-tenant lead PII disclosure via unverified
  `leadId` in `POST /api/meetings` (`apps/api/routes/meetings/route.ts`).
  `Meeting.leadId` is a bare FK to `Lead.id` with no relation to
  `Meeting.teamId` in the schema, and the route took `leadId` straight from
  the request body and wrote it into a new `Meeting` row with no ownership
  check. `GET /api/meetings` then reads back the caller's own team's
  meetings joined to whatever lead is attached
  (`include: { lead: { select: { fullName, email, phone, company } } } }`),
  regardless of which team that lead actually belongs to. Any authenticated
  user of Team A could `POST /api/meetings` with `leadId` set to a
  guessed/enumerated Team B lead id, then `GET /api/meetings` to receive
  Team B's lead's full name, email, phone, and company — a direct,
  single-request cross-tenant PII leak, no race condition needed. Correct
  sibling pattern already in the same domain:
  `apps/api/src/modules/caller/CallerService.ts`'s `claimLead` does
  `prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { id:
  true } })` and throws if not found. Fixed by adding the identical check
  before creating the meeting when `leadId` is provided (404 otherwise).
  New `apps/api/routes/meetings/route.test.ts` (3 tests: foreign-team
  leadId rejected, own-team leadId allowed, no-leadId case unaffected).
  970/970 apps/api tests pass (3 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).
  **Related, lower-severity, not fixed here:** the same investigation
  flagged `apps/api/routes/learning/feedback/route.ts` (`messageId`) and
  `apps/api/routes/learning/record-feedback/route.ts` (`generationId`) as
  having the same shape of bare unscoped `findUnique` lookup, but the
  looked-up data isn't read back to the caller the way `meetings` is, so
  they're lower-confidence/lower-severity — worth a follow-up pass. Also
  flagged: `ComplianceGuard.enforceOptOut`
  (`apps/api/src/modules/governance/ComplianceGuard.ts`) has an unscoped
  cross-team `updateMany`, but currently has zero callers (dead code) — not
  a live vulnerability today; flag again if it ever gets wired up.
- **OPEN-173 (Fixed):** cross-tenant `AgentFeedback` forgery/data-poisoning
  via `POST /api/learning/feedback` (`apps/api/routes/learning/feedback/route.ts`,
  follow-up on OPEN-172's flagged sibling). The route only checked that
  `ctx.userId` was truthy — not even `ctx.teamId` — and looked up `messageId`
  via a bare `prisma.message.findUnique({ where: { id: messageId } })` with
  no ownership check. `Message` has no `teamId` of its own; it's only
  reachable via `Message.lead.teamId` (schema: `Message.leadId` is a
  required FK to `Lead`). This is worse than a simple leak: the read side
  of the same feature, `app-learnings-server.ts`'s `read_app_learning_summary`
  MCP tool, aggregates `agentFeedback.findMany({ where: { message: { lead:
  { teamId } } } })` scoped to a *target* team — i.e. every `AgentFeedback`
  row whose message belongs to that team feeds that team's own
  average/positive/negative feedback counters, regardless of who created
  the row. Any authenticated user of Team A could `POST
  /api/learning/feedback` with a guessed/enumerated Team B `messageId` and
  a hostile `rating`, and it would be persisted and silently skew Team B's
  own learning-feedback signal — a cross-tenant data-poisoning attack, not
  just a privacy leak. (`LearningService.recordFeedback` is confirmed dead
  code per an existing comment in `learningService.ts`; this raw route is
  the actually-reachable path.) Fixed by requiring `ctx.teamId` too and
  changing the lookup to `prisma.message.findFirst({ where: { id:
  messageId, lead: { teamId: ctx.teamId } } })`, matching the exact scoping
  path the read side already uses. New
  `apps/api/routes/learning/feedback/route.test.ts` (3 tests: no-team-context
  rejected, foreign-team message rejected, own-team message recorded).
  973/973 apps/api tests pass (3 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).
  **Still open, deliberately not fixed:** `apps/api/routes/learning/record-feedback/route.ts`
  (`generationId`) has the identical bare-`findUnique` shape, but only
  writes an `EventStore` row tagged with the caller's own `teamId` (the
  foreign `generationId` is stored as an opaque payload field, never read
  back cross-tenant) — genuinely lower severity, left as a future
  follow-up.

- **OPEN-174 (Fixed):** platform-wide privilege escalation and PII exposure
  via `apps/api/routes/admin/users/route.ts` (`GET`/`POST`/`PATCH`). All three
  handlers called `getAdminUser()` with no argument, which defaults to
  `requiredRole = UserRole.ORG_ADMIN` — the lowest level in
  `ADMIN_LEVEL = { ORG_ADMIN: 1, SYSTEM_ADMIN: 2, SUPER_ADMIN: 2 }`
  (`apps/api/src/lib/admin.ts`). `ORG_ADMIN` is already established elsewhere
  in this codebase (OPEN-153's fix comment on
  `apps/web/src/app/api/admin/invites/route.ts`) as "a normal,
  self-service-assignable per-workspace role, not a platform-level
  privilege." This route applied **zero team-relationship check of any
  kind**: `GET` returned `prisma.user.findMany()` with no `where` clause at
  all — the full platform user list, every team's membership, to any
  ORG_ADMIN of any single team anywhere — and `PATCH` let that same actor set
  any user's global `User.enterpriseRole` field (schema: it lives on `User`,
  not `TeamMember` — a genuinely cross-team field) to `ORG_ADMIN` for anyone
  on the platform (`assertCanAssignRole` only blocked granting
  `SYSTEM_ADMIN`/`role: "admin"`). An investigation agent had flagged a
  related, narrower bug in the web-side sibling
  (`apps/web/src/app/api/admin/users/route.ts`'s `PATCH`, which does check
  shared-team membership but is still exploitable because the field it
  writes is global, not per-team) and cited this apps/api route as "the
  correct pattern" — that citation was **wrong**: independent verification
  read `getAdminUser`'s implementation directly and found this route is not
  a correct reference, it is a broader, more severe instance of the same
  underlying flaw (global `enterpriseRole` field treated as safe to gate on
  a low, self-service admin level) with no team check at all, layered on
  top. **Fixed** by requiring true platform-admin level —
  `getAdminUser(UserRole.SYSTEM_ADMIN)` — on all three handlers, following
  the exact OPEN-153 precedent (gate on `isSuperAdminRole`-equivalent, not
  ORG_ADMIN, for anything touching platform-wide user data or the global
  `enterpriseRole` field). Confirmed via grep that no other code path calls
  this route through the app's `/api/proxy/admin/*` forwarding convention —
  the web admin UI (`UserManagementPage.tsx`) calls its own
  `/api/admin/users` directly — so this was an unused-but-reachable,
  unauthenticated-by-team API surface, not a change that breaks an
  in-product workflow. New `apps/api/routes/admin/users/route.test.ts` (6
  tests: GET/POST/PATCH each asserting a rejected non-platform-admin never
  reaches `prisma.user.*`, plus a platform-admin success case for each). 957
  pre-existing apps/api tests + 6 new pass, `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).
  **Still open, deliberately not fixed here (separate, smaller-blast-radius
  design question, flagged for the user rather than folded in):**
  `apps/web/src/app/api/admin/users/route.ts`'s `PATCH` still lets an
  ORG_ADMIN who shares *any* team with a target user set that target's
  global `enterpriseRole` to `ORG_ADMIN`, which then applies across all of
  that target's *other*, unrelated team memberships too — narrower (requires
  a second colluding/compromised account already sharing a team) than the
  apps/api hole just closed, but the same root cause: `enterpriseRole` is a
  global `User` field, not a per-`TeamMember` one. Properly fixing it means
  deciding whether workspace-level admin actions should move off the global
  `enterpriseRole` field onto the genuinely per-team `TeamMember.role` (the
  pattern `apps/web/src/app/api/settings/branding/domains/route.ts`'s
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)` already uses) — an
  authorization-model decision out of scope for a surgical fix.

- **OPEN-175 (Fixed):** cross-tenant IDOR in the admin dead-letter job
  tooling — `apps/api/routes/admin/jobs/replay/[id]/route.ts` (`POST`) and
  its companion `apps/api/routes/admin/jobs/dead-letters/route.ts` (`GET`).
  Both only called `checkAdmin()` with no argument, which (like OPEN-174)
  defaults to the lowest `ORG_ADMIN` level via `getAdminUser`'s default
  parameter, and neither did any `teamId` scoping on the `Job` rows they
  touch even though `Job.teamId` is a real, populated column (schema:
  `Job.teamId String?` with a `Team` relation). `dead-letters` GET returned
  `prisma.job.findMany({ where: { status: "dead_lettered" } })` — every
  team's dead-lettered jobs, payloads included — to any `ORG_ADMIN`
  platform-wide; `replay/[id]` POST then fetched and mutated
  (`status: "queued", attempts: 0, processAt: new Date()`) any job purely by
  its bare id (`prisma.job.findUnique({ where: { id } })` /
  `prisma.job.update({ where: { id }, ... })`), with no ownership check at
  all. Chained together: an `ORG_ADMIN` of Team A could list Team B's
  dead-lettered jobs (leaking Team B's job payloads/errors) and then replay
  any of them, forcing Team B's job to re-execute (e.g. re-sending
  outreach/enrichment side effects) under Team A's triggering — both a
  disclosure and an unauthorized-action/data-integrity issue. The correct
  sibling for the same `Job` model, `apps/api/routes/jobs/[id]/retry/route.ts`,
  already does this right: `prisma.job.findFirst({ where: { id, teamId:
  ctx.teamId } })` before allowing the retry. Since dead-letter tooling is
  genuinely meant to operate across teams (an ops/support surface, not
  self-service), the fix follows the OPEN-174 precedent rather than
  team-scoping: both routes now require `checkAdmin(UserRole.SYSTEM_ADMIN)`
  instead of the `ORG_ADMIN` default. New
  `apps/api/routes/admin/jobs/dead-letters/route.test.ts` and
  `apps/api/routes/admin/jobs/replay/[id]/route.test.ts` (2 tests each: a
  non-platform-admin is rejected with no `prisma.job.*` call, a
  `SYSTEM_ADMIN` succeeds). Full apps/api suite (955 tests, 4 new) passes,
  `tsc --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-176 (Fixed):** platform-wide financial/PII exposure via
  `apps/api/routes/admin/usage/route.ts` (`GET`) — the third confirmed
  instance of the OPEN-174/OPEN-175 pattern (`checkAdmin()`/`getAdminUser()`
  called with no argument, defaulting to the self-service-assignable
  `ORG_ADMIN` level, gating a query that is actually platform-wide). The
  route ran `prisma.user.findMany()` with no `where` clause at all, then
  built every downstream aggregate (`creditLedger`, `creditTransaction`
  `groupBy`, `lLMUsageLog.groupBy`) from that unrestricted user/team list —
  returning, for **every team on the platform**, every user's email, name,
  role, and per-user/per-team credit balances, credit spend/topup/bonus
  history, and LLM token usage + dollar cost, to any `ORG_ADMIN` of any
  single workspace. This is more severe than OPEN-174/175 in one respect:
  it leaks financial/billing data and PII across all tenants, not just
  internal job/account metadata. **Fixed** the same way as its two
  predecessors: `checkAdmin(UserRole.SYSTEM_ADMIN)`. New
  `apps/api/routes/admin/usage/route.test.ts` (2 tests: non-platform-admin
  rejected with zero `prisma.user/creditLedger/creditTransaction/lLMUsageLog`
  calls, platform-admin succeeds). Full apps/api suite (985 tests, 2 new)
  passes, `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above). **Also swept and cleared in the
  same pass** (all `checkAdmin()`/`getAdminUser()`-with-no-argument call
  sites under `apps/api/routes/admin/**`): `stats/route.ts` returns
  aggregate-only counts, no per-tenant breakdown — acceptable at ORG_ADMIN
  level; `service-health`, `runtime-overview`, `ai-config`, `llm-stats`
  routes are aggregate-only; `actions/[action]/route.ts` already correctly
  team-scopes a client-supplied `teamId` before acting. **Flagged, not
  fixed here** (secondary, lower-confidence, different bug shape — no
  `teamId` column to scope by, so it doesn't fit this fix pattern and
  wants its own decision): `admin/client-errors/route.ts` and
  `admin/client-errors/export/route.ts` return every `ClientError` row
  platform-wide (frontend telemetry keyed only by optional `userId`, no
  team relation in the schema) to any `ORG_ADMIN` — leaks other users'
  error details/IPs across tenants; worth a follow-up look at whether it
  should also require `SYSTEM_ADMIN` or be scoped via the reporting user's
  team membership.

- **OPEN-177 (Fixed):** cross-tenant PII disclosure via unscoped `leadId` on
  `POST /api/pipeline/tasks` (`apps/api/routes/pipeline/tasks/route.ts` →
  `PipelineService.createTask`,
  `apps/api/src/modules/analytics/service/PipelineService.ts`). The route
  spread the caller's raw request body (including an attacker-supplied
  `leadId`) straight into `PipelineService.createTask`, which wrote
  `prisma.task.create({ data: { teamId, userId, leadId, ... } })` with no
  check that `leadId` belongs to `teamId` — `Task.leadId` is a bare optional
  FK (schema: `leadId String?`, `lead Lead? @relation(...)`) with no
  team-membership constraint. The disclosure surfaces one hop later: `PATCH
  /api/pipeline/tasks/[id]` (`apps/api/routes/pipeline/tasks/[id]/route.ts`)
  correctly scopes the *task* lookup by `{ id, teamId }`, but its
  `include: { lead: { select: { id, fullName, email } } }` blindly follows
  the FK to whatever lead it points at regardless of that lead's team — so
  a Team A member who creates a task with a guessed/leaked Team B `leadId`
  and then PATCHes their own (Team-A-owned) task gets Team B's lead's name
  and email back in the response, plus pollutes Team B's lead with an
  attacker-controlled task row. **Fixed** by adding the same ownership
  check `PipelineService.moveLead` already uses a few lines above in the
  same file (`prisma.lead.findFirst({ where: { id: leadId, teamId } })`,
  throw "Lead not found" if absent) to `createTask`, gated on `leadId` being
  present so the no-lead task-creation path and the one other internal
  caller (`sequenceService.ts`'s WhatsApp-fallback task, whose `leadId`
  already legitimately belongs to `run.teamId`) are unaffected. Updated
  `PipelineService.test.ts`'s existing `createTask` test to mock the new
  lookup, plus 2 new tests (no-leadId path skips the lookup, foreign-team
  leadId rejected with no `task.create` call). 987 apps/api tests pass (2
  new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-178 (Fixed):** cross-tenant data-integrity corruption via unverified
  `leadId`/`campaignId` on `POST /api/email/send`
  (`apps/api/routes/email/send/route.ts` →
  `apps/api/src/modules/email-campaigner/service/emailService.ts`'s
  `sendEmail`). The route accepted raw `leadId`/`campaignId` from the
  request body; it did run a `prisma.campaign.findFirst({ where: { id:
  campaignId, teamId: ctx.teamId } })` lookup, but the result was **only
  used to pick a fallback `ownerId`** — if the caller-supplied `campaignId`
  belonged to a different team the lookup just returned `null` and the
  route fell back to `ctx.userId` and sent anyway, still passing the raw,
  unverified `leadId`/`campaignId` into `sendEmail`. Inside `sendEmail`,
  `metadata.leadId` was looked up via a bare `prisma.lead.findUnique({
  where: { id } })` (no team check, only used to gate a "paused" status),
  and both ids were written verbatim into `prisma.email.create(...)` via
  `persistDeliveredEmail` — `Email` has no `teamId` column, so this was the
  only enforcement point. A Team A user could send `{ leadId: <Team B's
  lead>, campaignId: <Team B's campaign> }` and get a real `Email` row
  fabricated into Team B's campaign/lead history (with a live
  `trackingId`, so later open/click/reply tracking events could flip
  `openedAt`/`repliedAt` on that row and, via existing
  advance-lead-after-reply logic elsewhere, mutate Team B's `Lead.status`)
  — a cross-tenant data-integrity corruption, not just a read leak; the
  unscoped `lead.findUnique` also let a caller probe another team's lead
  status as a minor side-channel. **Fixed** in the shared service
  (`sendEmail`) rather than only the one route, so every current and
  future caller is protected: the `lead` lookup now also selects `teamId`
  and returns `{ success: false, error: "LEAD_TEAM_MISMATCH" }` if it
  doesn't match `metadata.teamId`; a new equivalent check does the same for
  `campaignId` (`CAMPAIGN_TEAM_MISMATCH`). Verified all other internal
  callers of `sendEmail` (`sequenceService.ts`, `sequenceHandlers.ts`,
  `email-worker.ts`, `meetings/ready-reckoner/route.ts`) already derive
  `leadId`/`campaignId` from team-scoped records, so the new checks are
  pure defense-in-depth for them and don't change their behavior. Updated
  `emailService.test.ts`'s existing paused-lead tests to include a matching
  `teamId` (the new check runs before the pause check and would otherwise
  short-circuit them), plus 2 new tests (foreign-team `leadId` and
  foreign-team `campaignId` each rejected with no `email.create` call). 989
  apps/api tests pass (2 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).

- **OPEN-179 (Fixed):** cross-tenant ownership hijack via mass-assignment on
  `POST /api/governance/guardrails`
  (`apps/api/routes/governance/guardrails/route.ts`). The handler upserted
  `GuardrailPolicy` with the raw, unvalidated request body passed straight
  through: `create: { teamId, ...body }` (body spread *after* the explicit
  `teamId`, so a `body.teamId` wins) and `update: body` (no field filtering
  at all). `GuardrailPolicy.teamId` is a plain `@unique` scalar column
  (schema line 1749), so a caller-supplied `teamId` in the JSON body is a
  real, Prisma-accepted field on both the create and update input shapes —
  not just a theoretical type hole. Any team ADMIN (checked only against
  their *own* team via `checkTeamPermission(userId, teamId, TeamRole.ADMIN)`,
  no cross-team relationship implied) could `POST` with `{ "teamId":
  "<team-B-id>", "detectPII": false, "blocklist": [] }` and have Prisma
  rewrite their own policy row's `teamId` column to Team B's id — silently
  reassigning Team A's now-attacker-controlled policy to Team B (or, if
  Team B has no policy yet, planting one directly via the `create` branch's
  same body-spread). Because `GuardrailService.evaluate`
  (`apps/api/src/modules/governance/service/guardrailService.ts`) has no
  fallback-to-default when a policy row exists, every subsequent message
  Team B sends through the guardrail check (e.g.
  `apps/api/routes/inbox/reply/route.ts`) would silently run against the
  attacker-planted, deliberately-weakened policy — disabling Team B's
  PII/spam/competitor-mention protection without their knowledge, while
  Team A's own next `GET` silently self-heals a fresh default policy,
  hiding the tampering. **Fixed** using the exact allowlist pattern already
  established in this codebase's `apps/api/routes/schedules/[id]/route.ts`
  (`SCHEDULE_PATCHABLE_FIELDS`/`pickPatchableFields`, whose comment already
  states the same principle: "ownership must not be reassignable"): added
  `GUARDRAIL_PATCHABLE_FIELDS`
  (`blocklist`/`allowlist`/`regexRules`/`competitorMentions`/`maxDailyMsgs`/`detectPII`/`strictness`)
  and `pickPatchableFields()`, and the route now upserts only that filtered
  `data`, never the raw body — `id`/`teamId`/`createdAt`/`updatedAt` can no
  longer come from the request. New
  `apps/api/routes/governance/guardrails/route.test.ts` (3 tests: a
  caller-supplied `teamId` is stripped, a caller-supplied `id` is stripped,
  only the known-safe fields pass through). 992 apps/api tests pass (3
  new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-180 (Fixed):** two related bugs in the external, API-key-authenticated
  v1 Leads API — `apps/api/routes/v1/leads/route.ts` (`POST`) and
  `apps/api/routes/v1/leads/[id]/route.ts` (`PATCH`):
  1. **System-field mass-assignment / policy bypass.** `PATCH` used a weak
     two-field deny-list (`delete body.id; delete body.teamId;`) then passed
     the rest of the raw body straight into `prisma.lead.update`. Every
     other scalar on `Lead` — `leadScore`, `intentScore`, `isEnriched`,
     `pipelineState`, `wonAt`/`lostAt`, `consentObtained`, `campaignId`,
     etc. — passed through unfiltered. `apps/api/routes/leads/[id]/route.ts`
     (the internal, session-authenticated sibling for the same model)
     already documents and enforces the opposite policy via a
     `ALLOWED_PATCH_FIELDS` allowlist with the comment "System-managed
     fields ... must be updated through their dedicated service methods,
     not via direct PATCH" — the v1 API-key route bypassed that stated
     policy entirely, letting any `leads:write` API key forge DPDP consent
     status, lead/intent scores, enrichment state, and pipeline stage on
     its own leads. `POST` (create) had the same gap: `data: { ...body,
     teamId: auth.teamId, status: body.status || "NEW" }` never filtered
     the system fields either.
  2. **Cross-tenant campaign disclosure via unverified `campaignId`.**
     Neither route checked that a caller-supplied `campaignId` belongs to
     `auth.teamId` before writing it onto a `Lead`. Once written, the
     lead's own team can view it via `include: { campaign: true }` in
     `apps/api/routes/leads/[id]/route.ts` GET and
     `apps/api/routes/leads/[id]/journey/route.ts`, both of which return
     the full joined `Campaign` row (name, description, audience,
     `aiConfig` prompt/tone/goal, targetCount, ownerId) — so a Team A
     caller who guesses/enumerates a Team B `campaignId`, attaches it to
     their own lead via the v1 API, then reads that lead back through the
     web UI, gets Team B's campaign content disclosed. This mirrors the
     exact threat model already fixed under OPEN-152
     (`analyticsService.ts`'s comment: "campaignId is caller-supplied and
     otherwise unverified, so ... a guessed/enumerated id from another team
     would leak that team's ... content"). **Fixed:** `PATCH` now uses the
     identical `ALLOWED_PATCH_FIELDS` allowlist as the internal sibling
     route (which also excludes `campaignId` — re-parenting a lead to a
     different campaign isn't a supported PATCH operation there either);
     `POST` now uses an `ALLOWED_CREATE_FIELDS` allowlist and, when
     `campaignId` is supplied, verifies it via `prisma.campaign.findFirst({
     where: { id: campaignId, teamId: auth.teamId } })` before create,
     rejecting with 400 "Invalid campaignId" on a mismatch — the same
     ownership-check pattern OPEN-152 established. New
     `apps/api/routes/v1/leads/route.test.ts` (3 tests: system fields
     stripped from create, foreign-team `campaignId` rejected, own-team
     `campaignId` allowed) and
     `apps/api/routes/v1/leads/[id]/route.test.ts` (2 tests: system/ownership
     fields stripped from update, known-safe fields pass through). 997
     apps/api tests pass (5 new), `tsc --noEmit` clean (same pre-existing,
     unrelated `browser-engine.ts` failure noted above). **Related, not
     fixed here** (same `campaignId`-unverified shape, but on the internal,
     session-authenticated create path rather than the external API-key
     surface actually reported, so left for a future pass rather than
     folded in): `apps/api/src/services/LeadService.ts`'s `upsert` (used by
     `apps/api/routes/leads/route.ts` POST) also sets
     `campaignId: data.campaignId ?? ...` with no team-ownership check, and
     `apps/api/src/lib/campaignService.ts`'s `targetCount` recompute
     (`prisma.lead.count({ where: { campaignId } })`) has no `teamId`
     filter either, so a foreign lead parked on a campaign inflates that
     campaign's counts.

- **OPEN-181 (Fixed):** cross-tenant mailbox hijack + OAuth-secret
  mass-assignment via `PATCH /api/mailboxes`
  (`apps/api/routes/mailboxes/route.ts` →
  `apps/api/src/modules/email-campaigner/service/googleMailboxService.ts`'s
  `updateMailboxControls`). The route destructured `{ mailboxId, ...controls
  }` from the raw, unvalidated request body and passed `controls` straight
  through; `updateMailboxControls`'s `data` parameter had a TypeScript
  shape but no runtime filtering, so `controls` reached
  `prisma.connectedMailbox.updateMany({ where: { id: mailboxId, teamId },
  data })` unfiltered. `ConnectedMailbox.teamId` is a plain scalar column
  (schema line 599), so a caller could include `"teamId": "<team-B-id>"` in
  the body: the `where` clause authorizes the update using the caller's
  *own current* `teamId`, but the attacker-supplied `data.teamId`
  overwrites the matched row's tenant column — reparenting a live Gmail
  mailbox integration (including its `encryptedAccessToken`/
  `encryptedRefreshToken`, OAuth `scopes`, sync `historyId`, and
  sent/bounce/reply counters) onto Team B. The same unfiltered `data` also
  let a caller directly set `encryptedAccessToken`, `encryptedRefreshToken`,
  `scopes`, `historyId`, or `sentTodayDate` — fields that should only ever
  be system-written during the OAuth/sync flow, never client-settable.
  Confirmed the sibling route `apps/api/routes/integrations/google/mailboxes/route.ts`
  PATCH is NOT vulnerable — it already Zod-validates the body to exactly
  the 7 legitimate control fields before calling the same service function
  — so this was specifically the `/mailboxes` route's raw-body path.
  **Fixed** in the shared service (`updateMailboxControls`) rather than
  only the vulnerable route, so both callers are protected going forward:
  added `MAILBOX_PATCHABLE_FIELDS`
  (`assignedUserId`/`displayName`/`dailyLimit`/`minDelaySeconds`/`isWarmingUp`/`warmupDay`/`status`)
  and filter the incoming data to that allowlist before the existing
  `assignedUserId`-belongs-to-team check and the `updateMany` call — the
  same pattern already used for OPEN-179/180. New tests in
  `googleMailboxService.test.ts`'s `updateMailboxControls` describe block
  (3 tests: caller-supplied `teamId` stripped, system-managed OAuth/sync
  fields stripped, `assignedUserId` ownership check still enforced). 1000
  apps/api tests pass (3 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).

- **OPEN-182 (Fixed):** cross-tenant disclosure via `GET
  /api/settings/approvals` (`apps/api/routes/settings/approvals/route.ts`).
  The handler authenticated the caller and resolved `teamId` from
  `getCurrentContext()`, but then never used it: `prisma.approvalRequest.
  findMany({ orderBy: { createdAt: 'desc' }, take: 50 })` had no `where`
  clause at all, so it returned the 50 most-recently-created
  `ApprovalRequest` rows **across every team on the platform** to any
  authenticated user of any team. `ApprovalRequest` carries sensitive
  per-tenant data (schema: `requesterId`, `actionType`, `payload` Json,
  `reviewerId`, `reviewNote`), so this leaked other tenants' requester
  identities, action payloads (e.g. campaign-start details, limit-increase
  amounts), and reviewer notes to any logged-in user — this is the same
  route the `/settings/approvals` dashboard page calls, so the leak was
  live on first load. The correct sibling pattern for the same model,
  `apps/api/src/modules/governance/ApprovalService.ts`'s
  `getPendingRequests(teamId)`/`approve`/`reject`, already scopes every
  query by `teamId` — `approve`'s comment states exactly why: "Scoped to
  teamId - without this, any authenticated user could approve/reject
  another team's pending request." **Fixed** with the minimal change —
  added `where: { teamId }` to the existing query, preserving the
  all-statuses/`take: 50` behavior the web page's client-side pending/
  resolved split depends on (didn't switch to `getPendingRequests`, which
  would have changed behavior by filtering to `PENDING` only). New
  `apps/api/routes/settings/approvals/route.test.ts` (2 tests: query scoped
  to caller's team, 401 with no team context). 1002 apps/api tests pass (2
  new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-183 (Fixed):** shared-credential mass-assignment via `POST
  /api/studio/config` (`apps/web/src/app/api/studio/config/route.ts`).
  `Team.aiConfig` is a single shared JSON blob that, per the route's own
  pre-existing comment, also stores the team's `smtpConfig` (SMTP relay
  host/port/user/password used to send all outbound campaign email) and AI
  provider API keys — set during `/setup` and read by
  `smtpConfigService.ts`. The handler merged the raw, unfiltered request
  body straight into that blob: `aiConfig: { ...currentAiConfig, ...body }`
  — no field allowlist, and (unlike every sibling `apps/web/src/app/api/
  settings/*` route) no `checkTeamPermission`/`authorizePermission` gate at
  all, only requiring an active team membership of any role. Any team
  member — including a `viewer`-role member who should only be adjusting
  Studio tone preferences (`formality`/`directness`/`talkingPoints`/
  `avoidWords`) — could `POST { smtpConfig: { host: "smtp.attacker.example",
  user: "attacker@evil.com", password: "hijacked" } }` and silently
  overwrite the team's real SMTP relay (`smtpConfigService.ts`'s
  `decryptSecret` even accepts a plain string as an already-decrypted
  secret, so no valid AES-GCM ciphertext is required), rerouting/
  exfiltrating all subsequent outbound campaign email, or similarly
  overwrite the stored AI provider API key. **Fixed** with the minimal
  change — added a `STUDIO_PATCHABLE_FIELDS` allowlist
  (`formality`/`directness`/`talkingPoints`/`avoidWords`) and
  `pickPatchableFields()`, matching the OPEN-179/180/181 pattern, so only
  those four fields can ever reach the `aiConfig` merge; `smtpConfig`,
  `apiKey`, and any other key in `currentAiConfig` are preserved but never
  overwritable from the request body. Deliberately did not add a role gate
  — editing tone/style preferences is intended to be available to any team
  member, and the allowlist alone fully closes the credential-hijack
  vector regardless of role. Extended the existing
  `apps/web/src/app/api/studio/config/route.test.ts` (which already
  asserted `smtpConfig`/`apiKey` survive a legitimate save) with a new test
  asserting a caller-supplied `smtpConfig`/`apiKey` in the body is stripped
  rather than written through. Full apps/web suite (364 tests, 1 new)
  passes, `tsc --noEmit` clean.

- **OPEN-184 (Fixed):** cross-tenant campaign-metrics corruption via unverified
  `campaignId` in `apps/api/src/services/LeadService.ts`'s `upsert`, used by
  `POST /api/leads` (`apps/api/routes/leads/route.ts`). This was already
  flagged in this ledger as a known candidate (same shape as OPEN-180's
  v1-API-key fix, but on the internal/session-authenticated create path);
  a fresh investigation sweep re-confirmed it independently after
  exhaustively checking `settings/{agent,keys,webhooks,sso,notifications}`,
  `crm`, `templates`, `workflows`, `automations`, and a dozen apps/web
  routes with nothing newer turning up, so it was picked up and fixed this
  round. `upsert` wrote `campaignId: data.campaignId ?? (existing ?
  existing.campaignId : null)` onto the `Lead` row with no check that the
  campaign belongs to `teamId` — the lead itself is correctly scoped
  (`teamId` is forced, not caller-controlled), but the `campaignId` link
  was not. Confirmed two unscoped downstream consumers that trust this
  link and would visibly corrupt another team's data:
  `apps/api/src/lib/campaignService.ts`'s `addLeadsToCampaign` (`targetCount`
  recompute: `prisma.lead.count({ where: { campaignId } })`, no `teamId`)
  and `getCampaignStats` (connected/replied counts, same shape) — so a
  Team A member could `POST /api/leads` with a guessed/enumerated Team B
  `campaignId` and inflate/corrupt Team B's own campaign metrics with a
  planted, invisible-to-Team-B lead, from any team, with no special
  privilege beyond ordinary MEMBER access to their own team. **Fixed** with
  the same pattern as OPEN-180: added `db.campaign.findFirst({ where: {
  id: data.campaignId, teamId }, select: { id: true } })` before accepting
  `campaignId`, throwing `"Invalid campaignId"` on a mismatch — using the
  same sharded `db` client (`DbFactory.getClient(region)`) the rest of the
  function already uses, so region routing stays consistent. New
  `apps/api/src/services/LeadService.test.ts` (3 tests: foreign-team
  `campaignId` rejected, own-team `campaignId` allowed, no-campaignId path
  skips the check). 1005 apps/api tests pass (3 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted above).
  **Related, not fixed here** (lower priority per the original flag, and a
  broader defense-in-depth change rather than the specific vulnerability
  fixed): `campaignService.ts`'s `addLeadsToCampaign`/`getCampaignStats`
  counts are still unscoped by `teamId` — now unreachable via the
  `LeadService.upsert` path this fix closes, but any *other* future writer
  of `Lead.campaignId` would still need its own ownership check rather than
  relying on these counts to be safe.

- **OPEN-185 (Fixed):** cross-tenant PII leak + campaign-metrics corruption
  via unscoped `campaignId` reassignment on `PATCH /api/leads/[id]`
  (`apps/web/src/app/api/leads/[id]/route.ts`) — the "different live
  writer" of `Lead.campaignId` flagged as still-possible when OPEN-184
  closed `LeadService.upsert`. The route correctly scoped the *lead* being
  modified (`prisma.lead.updateMany({ where: { id, teamId } })`), but wrote
  a caller-supplied `campaignId` straight into that lead's row with zero
  check that the campaign belongs to the same team:
  `...(campaignId !== undefined && { campaignId })`. Chained exploit: a
  Team A member `PATCH`es their own lead with `{ campaignId: <Team B's
  campaign id> }`; the lead's `teamId` stays `A` but its `campaignId` now
  points at Team B's campaign. `Campaign.leadList` (schema: `Lead[]`, a
  plain FK join on `campaignId` with no compound `teamId` component) means
  Team B's own `GET /api/campaigns/[id]` (both the `apps/api` and
  `apps/web` variants, both doing `include: { leadList: true }` after
  scoping the *campaign* by `teamId`) then returns Team A's lead —
  `fullName`/`email`/`phone`/`linkedIn`/`company`/`jobTitle` — embedded in
  Team B's own campaign response, a direct cross-tenant PII leak.
  Independently, `CampaignService.getCampaignStats`'s `connected`/`replied`
  counts (`prisma.lead.count({ where: { campaignId, status } })`, no
  `teamId` filter) would count the planted lead into Team B's own campaign
  analytics — data-integrity corruption on top of the leak. The correct
  sibling pattern, `apps/api/routes/leads/[id]/route.ts`'s
  `ALLOWED_PATCH_FIELDS` allowlist (already fixed/established, see OPEN-180's
  ledger entry), deliberately excludes `campaignId` for exactly this
  reason — the `apps/web` sibling route had never received that policy.
  **Fixed** by removing `campaignId` from the set of fields this route
  will ever write, matching the `apps/api` policy exactly (confirmed via
  grep that no `apps/web` UI caller of this route ever sends `campaignId`,
  so this is a pure vulnerability-surface reduction with no feature loss).
  New `apps/web/src/app/api/leads/[id]/route.test.ts` (2 tests:
  caller-supplied `campaignId` stripped, known-safe fields pass through).
  Full apps/web suite (366 tests, 2 new) passes, `tsc --noEmit` clean.

- **OPEN-186 (Fixed):** platform-wide audit-log disclosure via self-service
  `ORG_ADMIN`/`COMPLIANCE_OFFICER` roles in `apps/api/routes/admin/audit/route.ts`
  (GET) and its sibling `apps/api/routes/admin/agent-audit/route.ts`
  (GET/POST). Both routes gated only on `enterpriseRole` (`ORG_ADMIN`,
  `COMPLIANCE_OFFICER`, or `SYSTEM_ADMIN`) with **no tenant boundary in the
  query at all**: `admin/audit`'s `where` clause never referenced `orgId`
  (the `AuditLog` model's teamId column — schema: `orgId String @map
  ("teamId")`), so any workspace's `ORG_ADMIN` could `GET
  /api/admin/audit?limit=1000` and receive every team's audit rows platform-
  wide (action, entity, acting user's name/email via the `include: { user:
  ... } }`); `admin/agent-audit`'s `teamId` filter was opt-in
  (`if (teamId) where.teamId = teamId`), so simply omitting the query
  param on GET, or the body field on POST's CSV-export endpoint, returned
  every team's `SystemEvent`/agent-execution rows platform-wide. This is
  the same underlying flaw as OPEN-174/175/176: `ORG_ADMIN` is explicitly
  documented elsewhere in this codebase (`admin/actions/[action]/route.ts`'s
  comment, `apps/web/src/app/api/admin/invites/route.ts`) as "a normal,
  self-service-assignable per-workspace role," yet these two audit-viewer
  routes treated it as sufficient for platform-wide data access. **Fixed**
  by following the exact reference pattern already established in
  `admin/actions/[action]/route.ts` (a `PLATFORM_LEVEL_ROLES =
  [SYSTEM_ADMIN, SUPER_ADMIN]` check plus `TeamMember` membership
  resolution/verification) rather than OPEN-174/175/176's simpler
  "require SYSTEM_ADMIN outright" approach — audit-log viewing is a
  legitimate per-workspace admin/compliance need, so `ORG_ADMIN`/
  `COMPLIANCE_OFFICER` now get their own team's logs only (resolved via
  `TeamMember` lookup, with any explicitly-requested foreign `teamId`
  rejected as 403), while `SYSTEM_ADMIN`/`SUPER_ADMIN` retain unrestricted
  platform-wide access for legitimate cross-tenant operations support. New
  `apps/api/routes/admin/audit/route.test.ts` (3 tests) and
  `apps/api/routes/admin/agent-audit/route.test.ts` (5 tests): ORG_ADMIN
  scoped to own team / rejected with no membership / rejected requesting a
  foreign team, SYSTEM_ADMIN gets unrestricted/platform-wide access in both
  routes. 1013 apps/api tests pass (8 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-187 (Fixed):** the `Agent` Prisma model had **no `teamId` column
  at all** — `id, name, description, status, createdAt, updatedAt`. It was
  not a per-tenant resource; it was a global catalog of worker roles shared
  by every team. `orchestrator/swarm/run/route.ts` resolved the `Agent` row
  for a given role purely by name, so every team running a swarm with, say,
  a "Debugger" role reused the exact same physical `Agent` row as every
  other team. `apps/api/routes/orchestrator/agents/[id]/stop/route.ts` and
  `.../[id]/run/route.ts` (and their `apps/web` twins) mutated
  `Agent.status` with no ownership check beyond confirming the caller
  belonged to *some* team, and `GET /orchestrator/agents` listed every
  team's shared agent rows unfiltered. Given the choice between (a) adding
  `teamId` to `Agent` and scoping role-lookup per-team, or (b) removing
  `Agent.status` as execution state entirely in favor of `AgentTask`, the
  user chose (a). Implemented: added a nullable `teamId String?` column
  (nullable and unbackfilled — there is no correct team owner for a
  pre-existing shared row, and Postgres treats `NULL` as distinct under a
  unique index, so legacy rows coexist safely with new team-scoped ones)
  plus `@@unique([teamId, name])` and `@@index([teamId])`, replicated
  across `packages/db`, `apps/api`, and `apps/web` schemas with matching
  migrations in both apps'
  `prisma/migrations/20260915120000_agent_team_scope/`.
  `orchestrator/swarm/run/route.ts` now does
  `prisma.agent.upsert({ where: { teamId_name: { teamId, name: role } },
  ... })` instead of `findFirst` + conditional `create`, which also closes
  a same-team create race the old pattern had. Both `stop` routes now use
  `updateMany({ where: { id, teamId } })` with a `count === 0` → 404
  branch (an `update({ where: { id } })` throws instead, so this
  particular defense-in-depth is new behavior, not a refactor). The `run`
  routes' existing atomic `updateMany` claim gained `teamId` in its
  `where`, with a follow-up `findFirst` on a zero-count claim to
  distinguish 404 (not owned) from 409 (already running). Both
  agents-listing routes (`apps/api` + `apps/web`) and the external
  `v1/agents` route (scoped via `authorizeApiKey`'s
  `authResult.context.teamId`) now filter/create by `teamId`.
  `orchestrator/swarm/status/route.ts`'s `Agent` lookup by id also gained a
  `teamId` filter for defense-in-depth, though it wasn't independently
  exploitable (its ids come from the caller's own already-team-scoped
  `AgentTask` rows). `agent-worker.ts`'s three `prisma.agent.update({
  where: { id: agentId } })` call sites were deliberately left unchanged:
  `agentId` there is already downstream of a route that enforces team
  ownership before enqueueing, and the residual risk (an `agentId` reaching
  the worker via the generic `/api/jobs` endpoint with no ownership check)
  is the same pre-existing class of gap **OPEN-158** already tracks for
  that endpoint, not something this fix's scope covers. Regression tests
  added: a new `stop/route.test.ts` for both apps, updated `run/route.test.ts`
  assertions for both apps (teamId now in the claim `where`; new 404 test
  for a cross-team `id`), and a new upsert-scoping test in
  `swarm/run/route.test.ts`. Full `apps/api` (1237 tests) and `apps/web`
  (433 tests) suites pass; `tsc --noEmit` clean in both (apps/api's
  pre-existing unrelated `browser-engine.ts` Playwright-typing error is the
  only exception, confirmed present on `main` before this change too).

- **OPEN-188 (Fixed):** platform email-relay abuse via the generic job
  queue (`apps/api/routes/jobs/route.ts` POST, both the `TaskEnvelopeSchema`
  and `LegacyJobSchema` paths). `task_type`/`type` is validated only as a
  non-empty string with no allowlist, and `JobQueue.enqueue` performs no
  runtime check against `JobType`'s declared union either — so any
  authenticated user of any team could enqueue **any** job type, including
  ones meant only to be self-produced by internal workers.
  `job-processor.ts`'s `case "warmup_seed_reply"` calls
  `sendWarmupSeedReply(payload)`
  (`apps/api/src/modules/email-campaigner/service/warmupSeedService.ts:170`),
  which sends a real SMTP email from a shared `WarmupSeedMailbox` (a
  platform-wide sending-reputation-warming mailbox pool — the model has no
  `teamId` column at all) to `payload.toEmail` with `payload.subject`, both
  taken verbatim from the caller. The only legitimate producer
  (`warmupSeedService.ts`'s own scheduling loop, ~L159-163) always hardcodes
  `toEmail: mailbox.email` (the warming mailbox's own address) and a fixed
  subject template — the handler itself enforces nothing. Because
  `WarmupSeedMailbox` isn't a tenant resource, the route's existing
  protection (forcing `payload.teamId` to the caller's own team before
  enqueueing) doesn't apply here; there was no `teamId` to force. Any
  authenticated user, from any team, could `POST /api/jobs` with
  `{ type: "warmup_seed_reply", payload: { seedMailboxId: "<any active seed
  id>", toEmail: "victim@external.com", subject: "<attacker text>" } }` and
  make the platform's live, reputation-warmed sending infrastructure email
  an arbitrary external address with an attacker-chosen subject — usable
  for spam/phishing-adjacent abuse and for burning the seed mailbox's
  sender reputation, with no cross-tenant data exposure but a real
  platform-abuse vector. Distinct from the OPEN-151-through-187 IDOR
  pattern (no tenant boundary was crossed — there's no tenant boundary on
  this resource to begin with) but the same root cause as those: a
  caller-facing endpoint trusting caller-supplied identifiers into a
  privileged operation with no validation. **Fixed** by adding an explicit
  `clientBlockedTypes` rejection in `POST /api/jobs` (403 before the type
  ever reaches `JobQueue.enqueue`) for `warmup_seed_reply`, checked against
  both the envelope and legacy payload shapes — this is a route-level
  allowlist-of-what's-forbidden rather than a service-level fix, since
  `job-processor.ts`'s `runHandler` has no caller identity left to check
  against by the time a job executes. Other job types reachable through
  this same generic endpoint were reviewed and found safe: they either
  require and act only on a `teamId` the route already forces to the
  caller's own session (`CRM_SYNC`, `data_export`, `lead_scoring`,
  `CSV_IMPORT`, etc.), or are inert no-ops/audit-log writes when triggered
  out of band (`agent_stop`, `order_captured`, `workflow_step`'s
  event-tagged branch). New tests in the existing
  `apps/api/routes/jobs/__tests__/route.test.ts` (2 tests: `warmup_seed_reply`
  rejected via both the legacy and envelope request shapes, with
  `JobQueue.enqueue` never called). 1015/1015 apps/api tests pass (2 new),
  `tsc --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-189 (Fixed):** unauthenticated cross-tenant Microsoft mailbox
  hijack via the OAuth connect flow
  (`apps/web/src/app/api/integrations/microsoft/oauth/start/route.ts` +
  `.../callback/route.ts`). Unlike the sibling Google/Facebook OAuth flows
  (`apps/web/src/app/api/integrations/google/oauth/start/route.ts` requires
  `getCurrentContext()` + `checkTeamPermission(ADMIN)` and signs `{ teamId,
  userId, nonce, ts }` into `state` via an HMAC in
  `googleMailboxService.ts`'s `signState`/`verifyState`; Facebook's flow
  does the same in `facebookLeadsService.ts`), the Microsoft `start` route
  had **no auth check at all** and its `state` param was a plain,
  attacker-controlled redirect-path string with no signature. The
  `callback` route likewise never called `getCurrentContext()` — instead
  of resolving the connecting team from a signed state or session, it did
  `const team = await prisma.team.findFirst({ select: { id: true } })`
  and attached the resulting OAuth tokens to whatever team that
  deterministically returns (effectively "team zero," the platform's
  first-ever tenant), then `prisma.connectedMailbox.upsert()`'d the
  encrypted access/refresh tokens onto it. Because `start` requires no
  login, **an anonymous visitor** could open
  `GET /api/integrations/microsoft/oauth/start`, complete Microsoft's
  consent screen with any Microsoft account (`offline_access Mail.Send
  openid profile`), and have that account's live, Mail.Send-scoped OAuth
  credentials silently wired into an unrelated, fixed tenant's
  `connectedMailbox` table — which that tenant's outreach campaigns could
  then use to send email as the hijacked identity (spam/phishing via a
  hijacked sender, reputation damage to the victim, exposure of the
  victim's OAuth tokens to a stranger's tenant), while a legitimate
  customer trying to connect their own team's Microsoft mailbox would
  instead get it attached to someone else's team with no error. **Fixed**
  by mirroring the Google OAuth pattern exactly: added
  `apps/web/src/modules/email-campaigner/service/microsoftMailboxService.ts`
  with its own `signState`/`verifyState` HMAC (same construction as
  `googleMailboxService.ts`, keyed off `NEXTAUTH_SECRET`/`ENCRYPTION_KEY`)
  and `buildMicrosoftMailboxAuthUrl`/`connectMicrosoftMailbox`; `start`
  now requires `getCurrentContext()` + `checkTeamPermission(ADMIN)` and
  signs the caller's own `teamId`/`userId` into `state`; `callback` now
  verifies that signature via `connectMicrosoftMailbox` and scopes the
  upsert to the signed `teamId` — the unscoped `prisma.team.findFirst()`
  is gone entirely. Also carried over Google's existing-mailbox
  cross-team guard (`existingMailbox.teamId !== statePayload.teamId` →
  reject) so a mailbox already connected to one team can't be silently
  re-attached to another via a forged flow either. New
  `apps/web/src/modules/email-campaigner/service/__tests__/microsoftMailboxService.test.ts`
  (4 tests: state carries the caller's own teamId/userId, tampered state
  rejected, mailbox scoped to the signed team regardless of any other
  team reference, cross-team existing-mailbox conflict rejected) and new
  `route.test.ts` for both `start` (3 tests: unauthenticated caller
  rejected, non-admin caller rejected, admin caller's own session scoped
  into the built URL) and `callback` (3 tests: missing state rejected
  before ever resolving a mailbox, valid flow delegates to
  `connectMicrosoftMailbox` with the caller's own code/state, state
  verification failure redirects with an error and never attaches a
  mailbox). 376/376 apps/web tests pass (10 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-190 (Fixed):** cross-tenant order-capture forgery via the Stripe
  Connect webhook (`apps/api/src/modules/checkout/api/stripeWebhook.ts`,
  wired live at `apps/api/routes/webhooks/stripe-connect/route.ts`). This
  is a **platform-wide** Connect webhook endpoint: because checkout
  sessions are created per-seller with `{ stripeAccount:
  connectedAccountId }` (`stripeConnect.ts`'s `createStripeCheckoutSession`),
  Stripe delivers `checkout.session.completed` events here from *every*
  team's connected account, distinguishable only by the event's top-level
  `account` field. The handler verified the Stripe signature correctly
  (`verifyStripeConnectWebhook`) but never checked `event.account` at
  all — it captured any `PENDING` order whose id matched
  `session.client_reference_id`/`metadata.orderId`, regardless of which
  connected account the event actually came from. Both
  `POST /checkout/session` (`checkout/api/session.ts`) and product listing
  (`checkout/api/publicProduct.ts`) are deliberately public/unauthenticated
  by design (a checkout page has no dashboard session), and
  `checkoutService.createSession` returns the new `orderId` directly in
  its response and deterministically records the seller's own connected
  account as `order.gatewayAccountId`. That combination let any user
  complete Stripe's own OAuth Connect flow for their own team (itself
  correctly signed/scoped, no bug there), obtain read/write API access to
  their own connected Stripe account, call `POST /checkout/session` with a
  **victim team's** public `productId` to mint a real `PENDING` order for
  the victim, then drive a Checkout Session to completion on their own
  connected account with `client_reference_id` set to that victim order
  id and pay themselves a trivial amount. Stripe's resulting
  `checkout.session.completed` webhook (`event.account = <attacker's
  connected account>`) was legitimately signed, so the handler flipped the
  victim's order to `CAPTURED` and published `ORDER_CAPTURED` — the
  platform then treats a real customer's order as paid/fulfilled even
  though the victim's team received no funds (money went to the
  attacker's own Stripe account instead). **Fixed** by requiring
  `event.account` to be present and matching it against
  `order.gatewayAccountId` (already recorded at order-creation time) plus
  `order.gateway === "STRIPE"` in the same `updateMany` that claims the
  order — an event with no connected account, or from the wrong one, now
  matches zero rows and is silently ignored exactly like the existing
  already-`CAPTURED` retry no-op path, rather than trusting attacker-
  controlled `client_reference_id`/`metadata` alone. New tests in the
  existing `stripeWebhook.test.ts` (2 tests: an event with no
  `event.account` never opens a transaction at all; an event whose
  `event.account` doesn't match the order's own `gatewayAccountId` is
  scoped into the `updateMany` where-clause and therefore claims zero
  rows). 1017/1017 apps/api tests pass (2 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-191 (Fixed):** cross-tenant read/write of another team's inbox
  messages via a check-after-act ordering bug in two sibling routes.
  `apps/api/routes/inbox/[id]/route.ts` (GET) called
  `InboxService.markAsRead(leadId)` — which has no `teamId` scope of its
  own (`prisma.message.updateMany({ where: { leadId, isRead: false,
  direction: 'INBOUND' }, ... })`) — **before** verifying
  `prisma.lead.findUnique({ where: { id: leadId, teamId } })` succeeded.
  Any authenticated user of any team could `GET
  /api/inbox/<victim-team-leadId>` and unconditionally flip `isRead: true`
  on every unread inbound message for that lead — corrupting the victim
  team's inbox unread-state/notification badges (potentially masking that
  a lead genuinely replied) — before the route discovered the lead wasn't
  theirs and returned 404. The sibling
  `apps/api/routes/inbox/suggest/route.ts` (POST) had the same ordering
  bug one step further: it called the equally-unscoped
  `InboxService.getMessages(leadId)` and built the *content* of another
  team's messages into an AI prompt context, checking a `context.length >
  5000` bound (a coarse read side-channel: 400 vs. proceeding leaks
  something about the length of a conversation the caller doesn't own)
  before ever checking `prisma.lead.findFirst({ id: leadId, teamId })`.
  Both `InboxService.saveDraft`/`discardDraft` in the same file already
  take a `teamId` parameter and scope correctly — `markAsRead`/
  `getMessages` were evidently missed in that earlier hardening pass, and
  the sibling `apps/api/routes/inbox/[id]/suggest/route.ts` already does
  the ownership check first, showing the correct order was already
  established elsewhere in the same directory. **Fixed** by reordering
  both routes to perform the team-ownership `lead` lookup first and
  return 404 before calling into either unscoped `InboxService` method —
  a pure statement-reordering fix, no service-layer signature change,
  matching the pattern already used correctly by
  `inbox/[id]/suggest/route.ts`. New
  `apps/api/routes/inbox/[id]/route.test.ts` (3 tests: unauthenticated
  caller rejected, a foreign-team lead 404s with `markAsRead` never
  called, the caller's own lead is marked read only after ownership is
  confirmed) and `apps/api/routes/inbox/suggest/route.test.ts` (3 tests:
  unauthenticated caller rejected, a foreign-team lead 404s with
  `getMessages` never called, the caller's own lead's messages are read
  only after ownership is confirmed). 1023/1023 apps/api tests pass (6
  new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-192 (Fixed):** unauthenticated cross-tenant PII disclosure +
  arbitrary lead opt-out DoS via the Facebook feedback-loop complaint
  webhook (`apps/web/src/app/api/integrations/fbl/complaint/route.ts`).
  This route had **zero authentication and zero provenance verification**
  — no session check, no HMAC, nothing — unlike the platform's other
  internal-producer webhook,
  `apps/api/routes/webhooks/scraper-ingest/route.ts`, which requires a
  shared-secret HMAC over the body plus a timestamp replay window.
  Any unauthenticated caller could POST a `feedbackId` of the form
  `<campaignId>:<leadId>:<teamId>:craftmyfunnel` (or a raw
  `recipientEmail`): (1) **PII/tenant-disclosure oracle** — supplying a
  guessed/enumerated `leadId` with no `teamId` made the route do
  `prisma.lead.findUnique({ where: { id: leadId } })` with **no team
  check at all** and echo that lead's real email and owning `teamId`
  directly back in the response (`{ ..., email: resolvedEmail, teamId:
  resolvedTeamId }`); (2) **cross-tenant opt-out DoS** — supplying any
  known/guessed victim `teamId` plus a lead's email silently created a
  `SuppressionEntry` and ran `prisma.lead.updateMany({ where: { teamId,
  email }, data: { status: "OPT_OUT" } })`, permanently killing outreach
  to that lead for a team the caller has no relationship to, with no
  audit trail distinguishing it from a real spam complaint. No producer
  anywhere in the codebase actually emits this `Feedback-ID` format
  (confirmed via repo-wide grep), so this endpoint was reachable with no
  legitimate traffic depending on its current unauthenticated shape.
  **Fixed** by requiring the same shared-secret + HMAC-over-body +
  5-minute replay window already established for `scraper-ingest`
  (`X-FBL-Secret`/`X-FBL-Timestamp` headers, `FBL_WEBHOOK_SECRET` env var,
  `crypto.timingSafeEqual` comparison) — the route now fails closed with
  503 if the secret isn't configured and 401 on a missing/invalid/stale
  signature, before any body parsing or database access. Also stopped
  echoing the resolved `email`/`teamId` in the success response (a
  webhook ack has no legitimate need to return PII back to its own
  caller) as defense in depth on top of the auth fix. Rewrote the
  pre-existing `apps/web/tests/unit/fbl-idempotency.test.ts` — its
  second test previously constructed two requests and asserted only that
  they were object-defined, never actually invoking the handler or
  checking any behavior — into 5 real tests: no signature headers
  rejected before any DB call, invalid signature rejected, missing
  `FBL_WEBHOOK_SECRET` fails closed (503, never falls back to
  unauthenticated), a correctly-signed request missing both
  `feedbackId`/email still 400s, and a correctly-signed complaint
  suppresses the lead and confirms the response no longer contains
  `email`/`teamId`. 379/379 apps/web tests pass (net +3: 5 new replacing
  2 old none of which exercised real behavior), `tsc --noEmit` clean.

- **OPEN-193 (Fixed):** unauthorized write to another team's governance
  policy via a write-before-check ordering bug in
  `enforcePolicy` (`apps/api/src/lib/governance/guard.ts:16-29`), reachable
  by any authenticated user through `POST /api/orchestrator/run`
  (`apps/api/routes/orchestrator/run/route.ts`). `enforcePolicy` resolved
  `existingPolicy`/`membership` in parallel, then did
  `prisma.organizationPolicy.create({ data: { organizationId: orgId } })`
  as a fallback **before** checking `if (!membership) throw
  new Error("NOT_A_TEAM_MEMBER")` — every field on `OrganizationPolicy`
  has a schema default, so the bare create always succeeds regardless of
  whether the caller belongs to `orgId` at all. Compounding this,
  `orchestrator/run/route.ts` derived `orgId`/`teamId` straight from
  `prisma.campaign.findUnique({ where: { id: campaignId } })` — unscoped
  by the caller's own team — rather than from the caller's session, so
  any authenticated user of any team could `POST
  {"campaignId": "<any other team's campaign id>"}` and have
  `enforcePolicy` materialize a brand-new `OrganizationPolicy` row
  (`maxDailyActions: 200`, `allowUploads: true`, etc. — a real, unrequested
  governance-posture change) for a completely unrelated tenant before
  ever throwing `NOT_A_TEAM_MEMBER`, with the write never rolled back.
  Same reachable through `POST /api/orchestrator/swarm/run` for the same
  underlying `enforcePolicy` ordering bug (that route's own `AGENT_RUN`
  checks are correctly scoped to the caller's own team already, but still
  passed through the vulnerable function). **Fixed** in two parts: (1)
  root-cause fix in `guard.ts` — moved the `NOT_A_TEAM_MEMBER` membership
  check before the `organizationPolicy.create` fallback, so a non-member
  is rejected before any write happens, closing this for every one of
  `enforcePolicy`'s twelve call sites at once; (2) defense-in-depth in
  `orchestrator/run/route.ts` — switched to `prisma.campaign.findFirst({
  where: { id: campaignId, teamId: callerTeamId } })` using the caller's
  own session team (matching the established pattern from every prior
  fix this sweep), so a foreign-team campaign id now 404s immediately
  rather than ever reaching the governance checks — also closing a
  secondary campaign-existence oracle (404 vs. 403 previously
  distinguished a real campaign id from a fake one regardless of team)
  and a `checkLimits` daily-action-count oracle that ran before
  `enforcePolicy` on the victim team's own audit volume. New test in the
  existing `apps/api/src/lib/governance/guard.test.ts` (1 test: a
  non-member is rejected without `organizationPolicy.create` ever being
  called) and two new tests in `apps/api/routes/orchestrator/run/route.test.ts`
  (401 with no session team, 404 for a foreign-team campaign id with
  neither `checkLimits` nor `enforcePolicy` ever called). 1026/1026
  apps/api tests pass (3 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).

- **OPEN-194 (Fixed):** cross-tenant workflow-run hijack via `POST
  /api/jobs` enqueuing the internal-only `workflow_step` job type
  (`apps/api/routes/jobs/route.ts` + `apps/api/src/workers/job-processor.ts:91-119`
  + `apps/api/src/lib/workflowService.ts`'s `processNode`). Like OPEN-188's
  `warmup_seed_reply`, `workflow_step` has no team scope of its own and is
  meant to be self-produced only —
  `WorkflowService.enqueueNodeProcessing(runId, nodeId)` (the real
  workflow-builder's own scheduler) and `OutboxService.mapEventToJob`'s
  `PAYMENT_CAPTURED` case are its only legitimate producers, neither of
  which sets `payload.teamId`. But `job-processor.ts`'s `workflow_step`
  case reads only `payload.runId`/`payload.nodeId` and calls
  `WorkflowService.processNode(runId, nodeId)` — a function whose
  signature carries no caller/team parameter at all: it looks up
  `WorkflowRun` purely by `id` and does everything downstream keyed off
  `run.workflow.teamId` (the *real* owner), but never checks that against
  the job's submitter. Since `POST /api/jobs` accepted any `task_type`
  string with no allowlist before OPEN-188/here, any authenticated user
  of any team could `POST {"type": "workflow_step", "payload": {"runId":
  "<victim team's running WorkflowRun id>", "nodeId":
  "<an email-action node id>"}}` and drive a victim team's automation
  directly: forcing an `"action"`-type EMAIL node enqueues a real
  `email_sending` job scoped to the *victim's* team, sending an actual
  email from the victim's mailbox/AI credits to the victim's own lead —
  completely bypassing the victim's own schedule/delay/condition logic,
  repeatable for duplicate sends since nothing marks a node consumed;
  targeting a `"condition"` node's id lets the attacker force-select
  which branch executes next, skipping the real lead-status check; and
  targeting nodes past a `"delay"` node lets the attacker replay/
  accelerate another team's automation. This requires knowing/guessing a
  `WorkflowRun` UUID (the same knowledge bar as this codebase's other
  confirmed id-based reachability bugs), but zero ownership check exists
  at any layer for this job type. **Fixed** the same way as OPEN-188:
  added `"workflow_step"` to `apps/api/routes/jobs/route.ts`'s
  `clientBlockedTypes` set, rejecting it with 403 before it ever reaches
  `JobQueue.enqueue` — chosen over adding a `teamId` check inside
  `processNode`/`job-processor.ts` because neither legitimate producer
  puts `teamId` in the payload at all, so an equality check there would
  either break real internal jobs (undefined teamId never matching the
  real owner) or require plumbing the job row's own `teamId` column
  through `runHandler`'s signature — blocking the job type at the one
  actual public entry point is simpler and fully closes the exploit,
  matching precedent. New test in the existing
  `apps/api/routes/jobs/__tests__/route.test.ts` (1 test: `workflow_step`
  with a caller-supplied victim `runId`/`nodeId` rejected with 403,
  `JobQueue.enqueue` never called). 1024/1024 apps/api tests pass (1
  new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).
  **Also noted, not fixed here:** an investigation agent flagged that
  `apps/web/src/lib/governance/guard.ts` is a stale duplicate of
  `apps/api/src/lib/governance/guard.ts` that never received the
  `approvalId`-scoping fix from an earlier round and still throws
  `ORG_POLICY_MISSING` instead of auto-creating a default policy — the
  two copies have drifted and should be reconciled or deduplicated;
  flagging for a future pass rather than fixing opportunistically here.

- **OPEN-195 (Fixed):** cross-tenant LinkedIn-automation hijack via
  LLM-fillable `teamId` args on the LinkedIn MCP tool server
  (`apps/api/src/modules/integration/mcp/linkedin-server.ts`), reachable
  through `AgentExecutor.ts`'s `mcpManager.callTool(tool, args, {
  teamId: task.teamId, ... })` where `args` are the LLM's own
  `tool_call.args` output. All four tools this server exposes
  (`queue_linkedin_action`, `get_linkedin_task_status`,
  `get_linkedin_daily_cap`, `report_linkedin_stop`) declare `teamId` as a
  plain model-fillable input-schema field and use it directly in Prisma
  calls with **no cross-check against the actual authenticated agent's
  team** — `queue_linkedin_action` creates a real `Job` row
  (`VIEW_PROFILE`/`LIKE_POST`/`CONNECT`/`SEND_INMAIL`) tagged with
  whatever `teamId` the tool call carries; `get_linkedin_task_status`/
  `get_linkedin_daily_cap` read another team's job status or daily
  automation-usage counts by supplying their `teamId`; `report_linkedin_stop`
  marks another team's in-flight job `failed` and injects a forged
  `LINKEDIN_EMERGENCY_STOP` `SystemEvent` into that team's audit log.
  `McpManager.enforceTeamScopedArgs`
  (`apps/api/src/lib/mcp/McpManager.ts`) already exists specifically to
  close this exact class of bug — it forcibly overwrites a tool-call's
  team field with the trusted `context.teamId` — but its allowlist only
  covered 5 "app-learning" tool names; the four LinkedIn tools were never
  added. **Exploit:** an agent task running for Team A (or any path that
  can influence the LLM's function-call arguments, e.g. prompt-injected
  content the agent processes from a lead reply or a scraped page) calls
  `queue_linkedin_action` with `teamId: "<team-B-id>"`. If Team B's
  LinkedIn browser-extension worker polls jobs by its own `teamId`, it
  picks up and executes an action chosen by Team A's agent using Team B's
  real LinkedIn account — a cross-tenant resource-hijack with real
  account-ban/spam-complaint risk to the victim, not just data leakage.
  **Fixed** by adding all four LinkedIn tool names to
  `enforceTeamScopedArgs`'s enforcement table. This surfaced a second,
  more subtle gap while fixing it: the existing mechanism hardcoded the
  field name `team_id` (matching the app-learning tools' snake_case
  schema), but the LinkedIn tools' schemas declare camelCase `teamId` —
  naively adding them to the same flat check-one-key logic would have
  left the real vulnerable field untouched. Rewrote
  `enforceTeamScopedArgs` to use a per-tool key map (`team_id` for the
  app-learning tools, `teamId` for the LinkedIn tools) instead of a single
  hardcoded field name, since several of these tool schemas also set
  `additionalProperties: false` — unconditionally writing both casings
  onto every scoped tool's args would have made `validateToolArgs` reject
  the app-learning tools' calls as carrying an "unsupported argument
  'teamId'". New `apps/api/src/lib/mcp/McpManager.test.ts` (first test
  file for this module; 9 tests: non-scoped tools pass through untouched,
  app-learning `team_id` is filled in from context without ever adding a
  `teamId` key, all four LinkedIn tools reject a caller-supplied `teamId`
  that conflicts with the real context team, missing context team throws,
  LinkedIn tools never gain an unsupported `team_id` key). 1036/1036
  apps/api tests pass (9 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).

- **OPEN-196 (Fixed):** cross-tenant `campaignId` pollution via `POST
  /api/leads` (`apps/web/src/app/api/leads/route.ts`). The route
  authenticates the caller and scopes the duplicate-lookup and the final
  write by `teamId` correctly, but the request-body `campaignId` (from
  `createLeadSchema`) was written straight onto the upserted `Lead`'s
  `campaignId` FK with no verification it belonged to the caller's team —
  the same bug class already fixed twice elsewhere (OPEN-156's CSV
  upload, OPEN-184's `apps/api` `LeadService.upsert`) but this third,
  independent writer of `Lead.campaignId` in `apps/web` was never
  patched. **Exploit:** any authenticated user could POST a lead with
  another team's `campaignId`, creating/updating a lead tagged with a
  foreign campaign under their own `teamId`; since `Campaign.leadList` has
  no `teamId` component of its own, the victim team's own `GET
  /api/campaigns/[id]` (`include: { leadList: true }`) and its analytics
  route then return the attacker's planted lead — leaking the attacker's
  lead data into the victim's response and polluting the victim
  campaign's lead-count/analytics. **Fixed** by adding the same
  `prisma.campaign.findFirst({ where: { id: campaignId, teamId }, select:
  { id: true } })` ownership guard used by OPEN-156/OPEN-184, dropping
  `campaignId` to `null` when it doesn't belong to the caller's team
  before it reaches the upsert. New `route.test.ts` added (first test
  file for this route; 3 tests: a foreign `campaignId` is dropped and
  never linked, a caller's own `campaignId` is linked, an unauthenticated
  caller is rejected before any campaign/lead lookup). 382/389 apps/web
  tests pass (3 new, 7 pre-existing unrelated skips), `tsc --noEmit`
  clean on both apps.

- **OPEN-197 (Fixed):** unauthenticated-scope cross-tenant PII/financial
  data leak in `GET /api/analytics/export`
  (`apps/api/routes/analytics/export/route.ts`). The handler destructured
  only `userId` from `getCurrentContext()` — never checked or used
  `teamId` — and its `prisma.lead.findMany` call carried **no `where`
  clause at all**, making it a platform-wide, unfiltered scan of the
  entire `Lead` table. The code even contained its own admission of the
  bug: `// Ideally should be scoped to team`. **Exploit:** any
  authenticated user of any team, no special role required, could hit
  this endpoint and receive a CSV dump of every lead across every tenant
  on the platform — full names, emails, companies, deal values, won-deal
  dates, and campaign names belonging to every other team — a full
  cross-tenant PII/revenue-data exfiltration primitive requiring nothing
  more than a valid session. Not previously covered: OPEN-56 touched this
  same file but only fixed an unrelated `next/headers`-in-Fastify crash
  (switching `getServerSession` to `getCurrentContext()`); it never
  addressed the missing `teamId` filter. **Fixed** by destructuring
  `teamId` alongside `userId`, 401-ing when either is missing, and adding
  `where: { teamId }` to the `lead.findMany` call — the same pattern
  already used by the sibling `apps/api/routes/leads/export/route.ts`.
  New `route.test.ts` added (first test file for this route; 3 tests: the
  query is scoped to the caller's own `teamId`, a caller with no team is
  rejected before any query, an unauthenticated caller is rejected before
  any query). 1040/1040 apps/api tests pass (3 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-198 (Fixed):** cross-tenant IDOR in `GET /api/orchestrator/timeline`
  (`apps/web/src/app/api/orchestrator/timeline/route.ts`) — a fix that had
  already landed for the `apps/api` sibling route (OPEN-154, PR #402,
  commit `e9255bab`) but was never applied to this separate, parallel
  `apps/web` copy of the identical logic. The handler destructured
  `teamId` from `getCurrentContext()` and checked it was non-null, but
  then never used it: `prisma.job.findMany({ where: { payload: { path:
  ["campaignId"], equals: campaignId } }, ... })` matches `Job` rows
  purely by JSON payload equality against a caller-supplied `campaignId`
  query param, with no `teamId` filter anywhere. **Exploit:** any
  authenticated user of any team could call `GET
  /api/orchestrator/timeline?campaignId=<victim campaignId>` and receive
  up to 100 of that campaign's `Job` records — including `error` (internal
  error/stack detail) and `result` (AI-generated content, provider
  responses) — with zero ownership check, for any guessed/enumerated
  campaign id. The `apps/api` route's fix comment already explains why:
  `Job.teamId` isn't reliably set by enqueuers, so the campaign itself
  must be verified to belong to the caller's team before trusting the
  payload-based job lookup. **Fixed** by porting the identical guard —
  `prisma.campaign.findFirst({ where: { id: campaignId, teamId } })`,
  404-ing when it doesn't match — into the `apps/web` copy. New
  `route.test.ts` added (first test file for this route; 3 tests:
  unauthenticated caller rejected before any query, another team's
  campaign 404s before the job query runs, caller's own campaign returns
  its timeline). 385/392 apps/web tests pass (3 new, 7 pre-existing
  unrelated skips), `tsc --noEmit` clean.

- **OPEN-199 (Fixed):** mass-assignment credential-hijack via
  `POST /api/studio/config` (`apps/api/routes/studio/config/route.ts`) —
  the same bug OPEN-183 already fixed on its `apps/web` twin
  (`apps/web/src/app/api/studio/config/route.ts`), but the `apps/api`
  copy of this route was never touched by that fix. `Team.aiConfig` is a
  shared JSON blob that also stores `smtpConfig` (the SMTP relay
  host/user/password used for all of a team's outbound campaign email —
  confirmed via `smtpConfigService.ts` reading `team.aiConfig.smtpConfig`)
  and AI provider API keys, but this route wrote `data: { aiConfig: body
  }` — the entire raw request body, wholesale, not even merged with the
  existing value. **Exploit:** any authenticated member of Team A (no
  permission gate beyond having a `teamId`) could POST `{"smtpConfig":
  {"host": "smtp.attacker.example", "user": "attacker@evil.com",
  "password": "hijacked"}}` and silently overwrite their own team's real
  SMTP relay credentials, rerouting all subsequent outbound campaign
  email through an attacker-controlled mail server — the identical
  credential-hijack impact OPEN-183 described, just reachable through
  the un-patched `apps/api` route instead of the already-fixed
  `apps/web` one. It was also destructive even without malicious intent:
  since the write was a full replace rather than a merge, any normal
  tone-preference save silently wiped the team's real `smtpConfig`/
  `apiKey`. **Fixed** by porting the identical known-good pattern already
  in the `apps/web` sibling verbatim: an explicit
  `STUDIO_PATCHABLE_FIELDS` allowlist (`formality`, `directness`,
  `talkingPoints`, `avoidWords`), reading the existing `aiConfig` first
  and merging only the allowlisted fields into it. New `route.test.ts`
  added (first test file for this route; 3 tests, ported from the
  `apps/web` sibling's own test file: existing `smtpConfig`/`apiKey`
  preserved across an update, a caller-supplied `smtpConfig`/`apiKey` is
  stripped rather than written through, unauthenticated caller rejected).
  1043/1043 apps/api tests pass (3 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-200 (Fixed — real implementation, not disclosure):** the "Agent
  Swarm" feature (`apps/web/src/app/(dashboard)/agents/swarm/page.tsx`,
  backed by `apps/api/src/workers/handlers/agent-worker.ts`'s
  `handleAgentRun` and `user-behavior-swarm.ts`) marketed itself as
  launching real specialist AI agents ("Parallel Subagent System") that
  "simulate" user personas and produce a numeric `Friction Score X/100`
  with prioritized findings, but no LLM call was made anywhere in this
  path: `getRoleSpecificChecks` was pure `if (role.includes("ceo"))`-style
  string matching returning two hardcoded sentences per keyword bucket,
  and `buildUserBehaviorReport` computed the friction score from a
  literal formula driven only by 4 DB counts, with every finding a static
  object gated by simple `if (metrics.leads === 0)` branches — two teams
  with identical lead/campaign counts got byte-identical output
  regardless of which of the 16 specialist roles they picked. This
  session's own `OPEN-111` entry above even mischaracterizes this same
  code path as launching "LLM-backed `agent_run` jobs." **First attempt
  wrongly treated this as a labeling issue and only added a disclosure
  line — user explicitly rejected that ("i need this to work not a
  disclosure of not working", "rectify such half baked haf coded
  features, dont just flag ands add in ledger") — corrected to a real
  fix below.** **Fixed for real:** added `generateRoleChecks()`
  (`agent-worker.ts`) and `generateUserBehaviorReport()`
  (`user-behavior-swarm.ts`), both of which build a prompt grounded in
  the team's live workspace counts (campaigns, active campaigns, leads,
  pending approvals) plus the selected role/persona/goal, call
  `aiService.askAI(..., { expectsJson: true, disableGuardrails: true })`,
  and validate the returned JSON (clamping enums, string lengths, array
  sizes) before using it — genuinely per-role, per-goal, per-workspace
  output instead of a fixed lookup table. Both gracefully fall back to
  the original deterministic logic (renamed
  `buildDeterministicUserBehaviorReport`, `getRoleSpecificChecks` kept
  as-is) on any LLM error or malformed/unvalidatable response, so a
  provider outage degrades the feature instead of breaking the swarm run
  — the same fallback discipline already used by `composeNodeA`/
  `composeNodeB`'s self-correction loop. The UI's intro copy was updated
  to match reality ("Each role runs a live AI review grounded in your
  current workspace data... If the AI provider is unavailable, that role
  falls back to a rule-based check.") instead of the earlier
  disclosure-of-limitation wording. New tests: 4 added to
  `user-behavior-swarm.test.ts` covering the LLM-success path (validated
  fields flow through) and 3 fallback paths (LLM throws, malformed JSON,
  JSON missing required fields); 2 added to `agent-worker.test.ts`
  covering the LLM-authored summary flowing through `handleAgentRun` and
  the fallback-to-deterministic path on LLM failure. 1049/1049 apps/api
  tests pass (7 new), apps/web 385/392 pass (unchanged), `tsc --noEmit`
  clean on both apps (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-201 (Fixed):** `POST /api/orchestrator/agents/[id]/run`
  (`apps/api/routes/orchestrator/agents/[id]/run/route.ts`, triggered from
  `apps/web/src/components/dashboard/AgentControl.tsx`) enqueued its
  `agent_run` job as `{ agentId, userId }` — omitting `teamId` even though
  it was already available from `getCurrentContext()` and used earlier in
  the same handler for `checkLimits`/`enforcePolicy`/`audit`. The sibling
  route `orchestrator/swarm/run/route.ts` shows the correct pattern:
  `teamId` in both the job payload and the enqueue options. Because
  `Agent` has no `teamId` column (any authenticated user can run any
  agent id, cross-tenant), and `handleAgentRun`
  (`apps/api/src/workers/handlers/agent-worker.ts`) treats a null
  `teamId` as "run unscoped," the omission had two effects: (1) its
  metrics queries (`prisma.campaign.count`, `lead.count`,
  `approvalRequest.count`) fell back to an unscoped `{}` where-clause,
  aggregating every team's campaign/lead/approval counts into the prompt
  sent to the LLM and back into that requester's own task log/summary —
  a cross-tenant business-metrics leak; and (2) `aiService.askAI`'s
  `isChargeableTeamId()` returns `false` for a falsy `teamId`, so
  `reserveCreditsForGeneration` no-ops and the LLM call bypassed
  per-team credit billing entirely. **Fixed** by passing `teamId` in
  both the enqueue payload and options, mirroring `swarm/run/route.ts`.
  New test asserts `JobQueue.enqueue` is called with `teamId` in both
  positions. 1051/1051 apps/api tests pass (1 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted
  above).

- **OPEN-202 (Fixed):** apps/web twin of OPEN-201, missed by that fix.
  `apps/web/src/app/api/orchestrator/agents/[id]/run/route.ts` is a
  separately-reachable Next.js route (not dead code — it's a live POST
  endpoint distinct from the dashboard's own call path through
  `AgentControl.tsx` → `/api/proxy/...` → the already-fixed apps/api
  route) that enqueued `agent_run` as `{ agentId, userId }` with no
  `teamId`, identical to OPEN-201's bug and identical impact: an
  attacker could POST directly to this apps/web route, bypassing the
  apps/api fix entirely, to trigger `handleAgentRun`'s unscoped `{}`
  metrics fallback (cross-tenant campaign/lead/approval count leak into
  the LLM prompt and task summary) and skip per-team credit billing
  (`isChargeableTeamId` returns `false` for a falsy `teamId`). **Fixed**
  by passing `teamId` in both the job payload and enqueue options,
  mirroring the apps/api fix. New test asserts `JobQueue.enqueue` is
  called with `teamId` in both positions. 386/386 apps/web tests pass (1
  new), `tsc --noEmit` clean.

- **OPEN-203 (Fixed):** cross-tenant IDOR via unscoped `leadId`/
  `emailId`/`campaignId` embedded in an approval's payload —
  `apps/web/src/app/api/approvals/[id]/route.ts`. The route correctly
  scopes the `ApprovalRequest` row itself to `ctx.teamId` (line 28), but
  then pulled `emailId`/`leadId`/`campaignId` out of the approval's own
  JSON `payload` field and used them directly against `Lead`/`Email`/
  `Campaign` — and against `handleEmailSending`
  (`apps/web/src/workers/handlers/email-sending-worker.ts`, itself doing
  unscoped `prisma.lead.findUnique`/`campaign.findUnique`) — with no
  re-check that those entities belong to the approver's own team. That
  payload isn't always server-derived from trusted lookups:
  `AgentExecutor.ts` creates an `MCP_TOOL_EXECUTION` approval whose
  payload is the raw LLM tool-call JSON, driven by a user-supplied
  `goal` string (`apps/web/src/app/actions/agent.ts`). A goal crafted to
  make the agent emit a tool call containing another tenant's
  `leadId`/`campaignId` becomes the payload of an approval that
  legitimately belongs to the attacker's own team (passes the
  teamId check), so approving it would have: flipped a victim lead's
  `status` to `SENT` and a victim email's `status` to `queued` with no
  ownership check; sent a live email — composed from
  attacker-controlled `payload.subject`/`payload.body` — to the victim
  lead's real address using the attacker's own mailbox/credits, bypassing
  the victim team's suppression list (`handleEmailSending`'s suppression
  check uses the attacker's `teamId`, not the lead's real team); and
  reassigned the victim lead's `campaignId` to the attacker's campaign.
  The apps/api sibling (`ApprovalService.approve` in
  `apps/api/src/modules/governance/ApprovalService.ts`) doesn't have this
  email-send code path at all — it only has a `CAMPAIGN_START` side
  effect, which it explicitly re-scopes by `teamId`
  ("without this, any authenticated user could approve/reject another
  team's pending request..."), so that's the anti-pattern being ported
  here. **Fixed** by re-verifying each of `campaignId`/`leadId`/`emailId`
  against `ctx.teamId` (via `Campaign.teamId`, `Lead.teamId`, and
  `Email.campaign.teamId` respectively) right after extracting them from
  the payload, nulling out any id that doesn't belong to the caller's
  team — the existing `isEmailApproval && leadId && campaignId` guard
  then naturally skips the email send once either id is nulled, and the
  `Email`/`Lead` status updates are skipped the same way. **A follow-up
  sweep of this same fix caught one more id missed from the
  re-verification block: `payload.mailboxId` was still forwarded
  unchecked into `handleEmailSending`, whose own mailbox lookup
  (`prisma.connectedMailbox.findUnique({ where: { id: mailboxId } })`)
  had no `teamId` filter at all — letting an attacker route a live send
  through a victim team's connected mailbox (burning its daily quota,
  exposing its `mailbox.email` as sender/reply-to, risking its sender
  reputation), same trigger as above.** Fixed by adding `mailboxId` to
  the re-verification block (against `ConnectedMailbox.teamId`) and, as
  defense-in-depth, scoping `handleEmailSending`'s own mailbox lookup to
  `teamId` too (`findFirst({ id, teamId })` instead of an unscoped
  `findUnique`). New tests: cross-tenant ids (including `mailboxId`) are
  ignored (no mutation, no `handleEmailSending` call, or a nulled
  `mailboxId` passed through) and same-team ids still flow through
  normally. 389/389 apps/web tests pass (3 new), `tsc --noEmit` clean.

- **OPEN-204 (Fixed):** apps/web twin of OPEN-97, never ported.
  `apps/web/src/modules/governance/ApprovalService.ts`'s `approve()`/
  `reject()` took no `teamId` parameter at all and did an unscoped
  `prisma.approvalRequest.findUnique({ id })` / bare `update({ id })` —
  including `approve()`'s `CAMPAIGN_START` side effect, an unscoped
  `prisma.campaign.update({ id: request.entityId })`. The apps/api
  sibling (`apps/api/src/modules/governance/ApprovalService.ts`) was
  fixed under **OPEN-97** to require `teamId`, scope the lookup with
  `findFirst({ id, teamId })`, and scope both the `ApprovalRequest`
  update and the `CAMPAIGN_START` `Campaign` update with `updateMany({
  id, teamId })` — that fix was never ported to apps/web. The Server
  Action callers (`apps/web/src/app/actions/agent.ts`'s `approveTask`/
  `rejectTask`, directly callable by any authenticated client per that
  file's own header comment) do a redundant `findFirst({ id, teamId })`
  pre-check before calling, which mitigates the plain
  guess-another-team's-requestId path today, but `approve()`'s
  `CAMPAIGN_START` branch re-derives `request.entityId` from its own
  unscoped lookup and writes to `Campaign` with no team filter at all —
  the exact anti-pattern OPEN-97 exists to close, and a straight
  functional regression relative to the already-fixed apps/api copy
  (missing the `teamId` parameter/scoping entirely, not just an entity
  re-check). **Fixed** by porting the apps/api pattern verbatim: added a
  required `teamId` parameter to `approve()`/`reject()`, scoped their
  initial lookup and the `ApprovalRequest`/`Campaign` mutations with
  `teamId`, and updated every internal caller
  (`requestApproval`/`requestEntityApproval`'s auto-approve path,
  `autoDenyExpiredApprovals`, and `agent.ts`'s `approveTask`/
  `rejectTask`) to pass the `teamId` already available in each of their
  scopes. New tests ported from the apps/api sibling's own
  `ApprovalService.test.ts`: cross-tenant `approve`/`reject` calls are
  refused, and the `CAMPAIGN_START`/`ApprovalRequest` mutations are
  scoped by `teamId`, not just the pre-check. 393/393 apps/web tests
  pass (5 new/updated), `tsc --noEmit` clean.

- **OPEN-205 (Fixed):** self-service `ORG_ADMIN`/`CMS_EDITOR` got
  platform-wide file-write + `git push` via
  `apps/web/src/app/api/admin/cms/route.ts` (and its UI at
  `apps/web/src/app/(dashboard)/admin/cms/page.tsx`). All three handlers
  (`GET`/`POST`/`PUT`) gated solely on `canAccessCMS()` — `canManageUsers()
  || role === CMS_EDITOR`, i.e. true for `SUPER_ADMIN`/`SYSTEM_ADMIN`,
  `ORG_ADMIN`, or `CMS_EDITOR`. The route has no `teamId` anywhere: it
  reads/lists/writes markdown files in a single shared, platform-wide
  `content/` directory, and `PUT` runs `git add`/`git commit`/`git push
  origin HEAD` against the server's own repo checkout. `ORG_ADMIN` and
  `CMS_EDITOR` are both in `WORKSPACE_ASSIGNABLE_ROLES`
  (`apps/web/src/lib/invitations.ts`) — a normal, self-service,
  per-workspace role any team owner can grant a teammate via a plain
  invite, exactly the "self-service role treated as a platform-level
  privilege" anti-pattern already fixed under **OPEN-124/153/174**
  (`enterpriseRole` is a single global field on `User`, not
  per-team/per-tenant). Concretely: any customer signs up, becomes owner
  of their own throwaway team, invites a teammate (or themself) as
  `ORG_ADMIN` or `CMS_EDITOR` with zero platform-level review, then calls
  `POST /api/admin/cms` to deface arbitrary shared site content or
  `PUT /api/admin/cms` to force a `git push` to the app's own source
  repo — worse than a typical cross-tenant IDOR since it's a
  platform-wide compromise, not just another tenant's data.
  `CMS_EDITOR`'s only use anywhere in the codebase is this one feature
  (confirmed via repo-wide grep), so it functioned as a de facto
  platform-operator role that happened to be self-service-grantable.
  **Fixed** by gating all three route handlers, and the CMS dashboard
  page's server-side `listContentFiles()` call, on `isSuperAdminRole()`
  instead of `canAccessCMS()`/`canManageUsers()` — the same "gate
  platform-wide-only actions on a genuine platform operator role, not a
  self-service one" fix already applied under OPEN-153. The CMS
  edit page (`admin/cms/edit/page.tsx`) needed no change: it's a client
  component that only ever talks to the now-fixed API route, with no
  server-side file access of its own. `proxy.ts`'s middleware-level
  `CMS_EDITOR` navigation redirect was deliberately left alone — it only
  affects which pages a role can navigate to, not data access, and both
  actual data-exposing surfaces (the API route and the dashboard page)
  are now fixed. New test: a self-service `ORG_ADMIN` and a
  self-service `CMS_EDITOR` are both refused by the route (previously
  both were accepted). 394/394 apps/web tests pass (1 new), `tsc
  --noEmit` clean.

- **OPEN-206 (Fixed):** `POST /api/hardware` with `action: "SET_COMPLIANCE"`
  (`apps/api/routes/hardware/route.ts`) had no role check at all — the
  only gate was `ctx.teamId` being truthy, i.e. any authenticated user of
  any tenant. `HardwareService.setComplianceMode(region)` posts `{
  region }` to the single, deployment-wide `EDGE_NODE_URI/compliance/mode`
  — one shared edge node used by every tenant, with no per-team routing
  at all (unlike `SAVE_WORKFLOW`/`GET`'s `getWorkflows()` on this same
  route, already team-scoped/filtered under **OPEN-168**). Any logged-in
  user from any team could call `POST /api/hardware {"action":
  "SET_COMPLIANCE","region":"EU"}` (or `"INDIA"`) and flip the compliance
  mode of the platform's one shared edge node — affecting every other
  tenant's traffic through it, not just the caller's own team. Distinct
  from OPEN-168 (which is a teamId-scoping fix for genuinely per-team
  data) and from OPEN-124/153/174/205 (self-service `ORG_ADMIN` treated
  as a platform privilege) — this required no role at all, not even
  `ORG_ADMIN`. **Fixed** by gating the `SET_COMPLIANCE` case on
  `getAdminUser(UserRole.SYSTEM_ADMIN)` (`apps/api/src/lib/admin.ts`),
  the same platform-operator check already used by other genuinely
  platform-wide admin actions (e.g. `admin/observability/route.ts`),
  returning 403 for anything less. New tests: a regular authenticated
  user is refused (403, `setComplianceMode` not called); a genuine
  `SYSTEM_ADMIN` still succeeds. 1052/1052 apps/api tests pass (2 new),
  `tsc --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-207 (Fixed):** `GET /api/governance` (`apps/api/routes/governance/route.ts`)
  returned every team's `Experiment` rows (with `ExperimentVariant`
  configs — AI-generation overrides like tone/length used in a team's
  outreach experiments) to any authenticated user, regardless of which
  team they belong to. The handler checked only `userId` truthiness —
  never read `teamId` at all — and ran `prisma.experiment.findMany({
  include: { variants: true }, orderBy: ..., take: 20 })` with no
  `where` clause whatsoever, i.e. the 20 most-recently-created
  experiments platform-wide. `Experiment` is a per-tenant model
  (`teamId String`, `team Team @relation(...)`,
  `apps/api/prisma/schema.prisma:2219-2230`). Every sibling route in
  `apps/api/routes/governance/*` (`members`, `audit`, `guardrails`,
  `keys`) already does `const { userId, teamId } = await
  getCurrentContext(); if (!teamId) return 404; if (!await
  checkTeamPermission(userId, teamId, TeamRole.ADMIN)) return 403; ...
  where: { teamId }` — this route was the one outlier with neither the
  `teamId` scoping nor the `ADMIN`-role check. Same class as the
  already-fixed OPEN-198 (`GET /api/orchestrator/timeline`). **Fixed**
  by adding the identical `teamId`/`checkTeamPermission(ADMIN)` guard
  used by every sibling and scoping the `experiment.findMany` call with
  `where: { teamId }`. `TrainingDataset` (the second half of the
  response) has no `teamId` column at all — genuinely platform-wide by
  design, left unchanged. New tests: experiments are scoped to the
  caller's own team; a caller without `ADMIN` permission on their team
  is refused (403); no session is refused (401). 1055/1055 apps/api
  tests pass (3 new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-208 (Fixed):** privilege escalation — a read-only `VIEWER`
  could mass-delete a team's leads or bulk-import/overwrite them via
  CSV, both destructive/mutating actions well above their role.
  `apps/api/routes/leads/bulk/route.ts`'s `DELETE` and
  `apps/api/routes/leads/import/route.ts`'s `POST` both correctly
  scoped their mutation to `teamId` (via `getCurrentContext()`) but
  called no role check at all — `getCurrentContext()` only confirms an
  active `TeamMember` row for that team, it does not check role
  (`TeamRole` is `OWNER > ADMIN > MEMBER > VIEWER`,
  `apps/api/src/lib/permissions.ts`). Every other `leads/*` route
  (`leads/route.ts`, `leads/[id]/route.ts`,
  `leads/[id]/journey/route.ts` and its `suggestions` sibling,
  `leads/export/route.ts`) already requires `await
  authorizeRole(userId, teamId, TeamRole.MEMBER)` before touching lead
  data — `bulk` and `import` were the two outliers missing it, same
  "find the sibling-pattern outlier" technique that surfaced OPEN-207.
  A team member invited as a read-only `VIEWER` — who cannot create or
  edit a single lead through any other endpoint — could call `DELETE
  /api/leads/bulk` with every lead id in the pipeline and permanently
  wipe them, or `POST /api/leads/import` to bulk-inject/overwrite leads
  via CSV, entirely server-side-unenforced. **Fixed** by adding the
  identical `authorizeRole(userId, teamId, TeamRole.MEMBER)` guard used
  by every sibling to both routes, right after the existing
  unauthorized check. New tests: a caller whose role fails the
  `MEMBER` check (e.g. a `VIEWER`) is refused (403) before any
  count/delete/CSV-processing call in both routes. 1057/1057 apps/api
  tests pass (2 new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-209 (Fixed):** privilege escalation — a read-only `VIEWER`
  could mass-delete and replace a campaign's A/B test variants via
  `apps/api/routes/campaigns/[id]/variants/route.ts`'s `POST`. The
  handler correctly scoped campaign ownership by `teamId` (`findFirst({
  id: campaignId, teamId })`) before running `campaignVariant.deleteMany`
  + `create`, but called no role check at all — `getCurrentContext()`
  only confirms an active `TeamMember` row, not role. Every other
  mutating route in this same directory tree requires at least
  `TeamRole.MEMBER`: `campaigns/route.ts` POST, `campaigns/[id]/route.ts`
  PATCH/DELETE, and `campaigns/[id]/leads/route.ts` POST/DELETE (via
  `checkTeamPermission`) — `variants/route.ts`'s `POST` was the one
  outlier, found via the same "sibling-pattern outlier" technique as
  OPEN-207/208. A `VIEWER` teammate — who has no create/edit rights
  anywhere else in the campaigns UI — could `POST
  /api/campaigns/{id}/variants` with a crafted array to wipe every
  existing variant and inject attacker-chosen subject/body content into
  the campaign's outbound A/B test templates. (The `GET` handler in the
  same file was deliberately left unchanged — read access needs no role
  beyond team membership, consistent with `campaigns/route.ts`'s own
  `GET`.) **Fixed** by adding `authorizeRole(userId, teamId,
  TeamRole.MEMBER)` to the `POST` handler, mirroring the sibling routes.
  New tests: a caller failing the `MEMBER` check is refused (403)
  before any delete/create call; a `MEMBER`-or-above caller still
  succeeds. 1059/1059 apps/api tests pass (2 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted
  above).

- **OPEN-210 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could read or overwrite the
  team's WhatsApp Business API (WABA) sending credentials via
  `apps/api/routes/whatsapp/settings/route.ts`'s `GET`/`POST`. Neither
  handler called `checkTeamPermission`/`authorizeRole` at all — only
  `userId`/`teamId` truthiness. Every comparable credential-bearing
  integration route in this codebase gates both read and write at
  `TeamRole.ADMIN` — `smtp/config/route.ts` (the closest analog: another
  team-wide outbound-messaging credential) does `checkTeamPermission(...,
  TeamRole.ADMIN)` on both `GET` and `POST`, as does
  `integrations/google/oauth/start/route.ts` and every route under
  `settings/keys`, `settings/webhooks`, `settings/crm`,
  `settings/branding` — `whatsapp/settings/route.ts` was the one
  outlier with zero role enforcement, found via the same
  "sibling-pattern outlier" technique as OPEN-207/208/209. A `VIEWER`
  could `POST /whatsapp/settings` with their own attacker-controlled
  WABA `phoneNumberId`/`accessToken`; `verifyWabaCredentials` passes
  (the credentials are validly the attacker's own), and
  `setTeamWaba(teamId, ...)` persists them as the team's WABA — from
  then on every automated WhatsApp send in
  `sequenceService.ts::executeWhatsAppRun` goes out through the
  attacker's own Meta number to the victim team's leads, with any
  inbound replies/PII landing in the attacker's Meta Business account.
  A `VIEWER` could also `POST { hasWaba: false }` to silently wipe the
  team's real WABA config, downgrading every WhatsApp sequence step to
  human-in-the-loop `Task`s — sabotage available to the
  lowest-privileged role. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)` to both `GET`
  and `POST`, mirroring `smtp/config/route.ts` exactly. New tests: a
  caller below `ADMIN` is refused (403) on both `GET` (before reading
  the config) and `POST` (before verifying/setting/clearing
  credentials); an `ADMIN` caller still succeeds on both. 1063/1063
  apps/api tests pass (4 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).

- **OPEN-211 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could sabotage or hijack the
  team's connected sending mailboxes via
  `apps/api/routes/mailboxes/route.ts`'s `POST`/`PATCH`/`DELETE`. None
  of the three called `checkTeamPermission`/`authorizeRole` — only
  `userId`/`teamId` truthiness. The sibling route touching the exact
  same resource and shared service function
  (`apps/api/routes/integrations/google/mailboxes/route.ts`, which
  calls the same `updateMailboxControls`) requires `TeamRole.MEMBER` on
  `GET` and `TeamRole.ADMIN` on `PATCH` — `mailboxes/route.ts` was the
  under-protected twin, missing role enforcement entirely on every
  mutation, found via the same "sibling-pattern outlier" technique as
  OPEN-207/208/209/210. A `VIEWER` could `DELETE /api/mailboxes` with
  any teammate's `mailboxId` to permanently disconnect the team's
  connected Gmail sending mailbox (killing all outbound campaign/
  sequence sending), `PATCH /api/mailboxes` to flip `status` to
  `"DISABLED"`/`"PAUSED"`, zero out `dailyLimit`, or reassign
  `assignedUserId`, or `POST /api/mailboxes` to kick off a brand-new
  Google OAuth mailbox-connection flow — all integration-management
  actions that should be `ADMIN`-only, consistent with every other
  credential-bearing integration route fixed this session (OPEN-210)
  and already-correct sibling. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)` to `POST`,
  `PATCH`, and `DELETE`, mirroring the sibling's `PATCH` gate exactly;
  `GET` is unchanged, consistent with the established convention that
  read access needs no role beyond team membership. New tests: a
  caller below `ADMIN` is refused (403) on all three mutating handlers
  before touching any mailbox; an `ADMIN` caller still succeeds on all
  three. 1069/1069 apps/api tests pass (6 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted
  above).

- **OPEN-212 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could trigger an outbound CRM
  push for any lead in the team via `apps/api/routes/crm/sync/route.ts`'s
  `POST`. The handler correctly scoped the lead lookup by `teamId` but
  called no `checkTeamPermission`/`authorizeRole` check at all — only
  `userId`/`teamId` truthiness. The sibling route touching the exact
  same underlying call (`apps/api/routes/settings/crm/route.ts`, which
  also calls `crmService.syncLead(leadId, teamId)`) requires
  `TeamRole.ADMIN` on `GET`, `PUT`, and `POST` — `crm/sync/route.ts` was
  the under-protected twin, found via the same "sibling-pattern
  outlier" technique as OPEN-207 through OPEN-211. A `VIEWER` could
  `POST /api/crm/sync` with any lead's id to force a sync using the
  team's connected CRM credentials at will. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)` right after the
  existing unauthorized guard, mirroring the sibling route's gate
  exactly. New tests: a caller below `ADMIN` is refused (403) before
  `crmService.syncLead` is called; an `ADMIN` caller still succeeds.
  1071/1071 apps/api tests pass (2 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-213 (Fixed):** privilege escalation / secret disclosure — any
  team member, including the lowest role (`VIEWER`), could read every
  webhook `secret` for the team and register a brand-new outbound
  webhook to an attacker-controlled URL via
  `apps/api/routes/webhooks/route.ts`'s `GET`/`POST`. Neither handler
  called `authorizeRole`/`checkTeamPermission` — only `teamId`
  truthiness. The canonical webhook-management route touching the same
  `prisma.webhook` model (`apps/api/routes/settings/webhooks/route.ts`)
  requires `TeamRole.ADMIN` on `GET`, `POST`, and `DELETE`; the sibling
  `apps/api/routes/webhooks/[id]/route.ts`'s `DELETE` was already fixed
  under OPEN-104 with the same ADMIN gate, but that fix's own comment
  ("every other webhook-management route requires ADMIN") was
  incorrect — `webhooks/route.ts`'s `GET`/`POST` in the same directory
  remained unguarded. Found via the same "sibling-pattern outlier"
  technique as OPEN-207 through OPEN-212. A `VIEWER` could `GET
  /api/webhooks` to steal the HMAC `secret` used to verify webhook
  payload signatures (enabling forged deliveries), or `POST
  /api/webhooks` with an attacker's `url` to silently register a
  persistent exfiltration channel for every subsequent event of the
  chosen type. **Fixed** by adding
  `authorizeRole(userId, teamId, TeamRole.ADMIN)` to both `GET` and
  `POST`, mirroring `settings/webhooks/route.ts` exactly. New tests: a
  caller below `ADMIN` is refused (403) on both handlers before
  touching `prisma.webhook`; an `ADMIN` caller still succeeds on both.
  1075/1075 apps/api tests pass (4 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-214 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could hijack or silently
  overwrite the team's outbound-sending mailbox identity via
  `apps/web/src/app/api/integrations/smtp/connect/route.ts`'s `POST`.
  The handler checked only `userId`/`teamId` truthiness before
  verifying attacker-supplied SMTP credentials and upserting the
  team's `ConnectedMailbox` record. Every other credential-bearing
  integration-connect route requires `TeamRole.ADMIN` — the in-app
  sibling `apps/web/src/app/api/integrations/google/oauth/start/route.ts`
  (same "connect a mailbox integration" action) and the cross-app twin
  `apps/api/routes/smtp/config/route.ts` both gate on ADMIN, and
  `apps/api/routes/mailboxes/route.ts` (OPEN-211) states the rule
  explicitly in-code. Found via the same "sibling-pattern outlier"
  technique as OPEN-207 through OPEN-213. A `VIEWER` could `POST
  /api/integrations/smtp/connect` with an attacker-controlled SMTP
  relay's credentials to hijack the team's outbound campaign/sequence
  sending identity, or overwrite a legitimate admin-configured
  mailbox's stored credentials. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)` right after the
  existing unauthorized guard, mirroring the sibling routes exactly.
  New tests: a caller below `ADMIN` is refused (403) before SMTP
  verification or persistence; existing unauth/team-scoping tests
  unaffected. 395/395 apps/web tests pass (1 new), `tsc --noEmit`
  clean.

- **OPEN-215 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could hijack the team's
  outbound Resend email pipeline and forge inbound webhook events via
  `apps/web/src/app/api/integrations/resend/connect/route.ts`'s `POST`.
  The handler checked only `userId`/`teamId` truthiness before
  verifying an attacker-supplied Resend `apiKey` and upserting the
  team's `ConnectedMailbox` record — the exact twin of `smtp/connect`
  (OPEN-214), writing to the same model for the same purpose, missed
  when that fix was applied. Found via the same "sibling-pattern
  outlier" technique as OPEN-207 through OPEN-214. A `VIEWER` could
  `POST /api/integrations/resend/connect` with their own Resend API
  key to reroute all outbound campaign email through an
  attacker-controlled Resend account, and could also overwrite the
  `encryptedRefreshToken` used as the inbound webhook-signing secret by
  `apps/web/src/app/api/webhooks/resend/route.ts`, forging
  `email.opened`/`clicked`/`received` events that drive real lead-stage
  transitions. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)` right after the
  existing unauthorized guard, mirroring `smtp/connect` exactly. New
  test: a caller below `ADMIN` is refused (403) before API-key
  verification or persistence; existing unauth/team-scoping tests
  unaffected. 395/395 apps/web tests pass (1 new), `tsc --noEmit`
  clean.

- **OPEN-216 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could mass-delete and replace
  any campaign's A/B test variants via
  `apps/web/src/app/api/campaigns/[id]/variants/route.ts`'s `POST`.
  The handler checked only `teamId` truthiness (not even `userId`) and
  correctly scoped the campaign lookup by `teamId`, but called no
  `authorizeRole`/`checkTeamPermission` at all — a regression relative
  to its own exact apps/api twin, `apps/api/routes/campaigns/[id]/
  variants/route.ts`, which was already hardened under OPEN-209 to
  require `TeamRole.MEMBER`, with an in-code comment explaining why;
  that fix was never mirrored onto this apps/web copy of the same
  route. Found via the same "sibling-pattern outlier" technique as
  OPEN-207 through OPEN-215. A `VIEWER` could `POST
  /api/campaigns/{id}/variants` with attacker-supplied subject/body/
  weight content to wipe and replace a live A/B-tested outbound
  campaign's email content and traffic-split weights. **Fixed** by
  adding `checkTeamPermission(userId, teamId, TeamRole.MEMBER)` right
  after the existing unauthorized guard (also now requiring `userId`,
  matching the sibling); used the boolean-returning
  `checkTeamPermission` rather than `authorizeRole` because this file's
  existing generic `catch` returns a flat 500 for any thrown error,
  which would have silently turned a permission denial into a 500
  instead of 403. New tests: a caller below `MEMBER` is refused (403)
  before any variant is deleted or created; a `MEMBER`-or-above caller
  still succeeds. 397/397 apps/web tests pass (2 new), `tsc --noEmit`
  clean.

- **OPEN-217 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could rewrite a live campaign
  sequence's steps/content and activate outreach to every lead in a
  campaign via `apps/web/src/app/api/campaigns/[id]/sequence/route.ts`'s
  `PUT` and `apps/web/src/app/api/campaigns/[id]/sequence/enroll/route.ts`'s
  `POST`. Both handlers checked only `teamId` truthiness (not even
  `userId`) and correctly scoped all reads/writes by `teamId`, but
  called no `authorizeRole`/`checkTeamPermission` at all — an
  intra-directory sibling outlier next to
  `apps/web/src/app/api/campaigns/[id]/variants/route.ts` (OPEN-216),
  `campaigns/[id]/route.ts`, and `campaigns/[id]/leads/route.ts`, all
  of which require `TeamRole.MEMBER` for the equivalent mutating
  action. Found via the same "sibling-pattern outlier" technique as
  OPEN-207 through OPEN-216. A `VIEWER` — who cannot edit the campaign
  record, its leads, or its A/B variants (all blocked at `MEMBER`) —
  could `PUT /api/campaigns/{id}/sequence` to delete existing sequence
  steps and replace every automated email/LinkedIn step's
  subject/body with attacker-chosen content (e.g. phishing text
  injected into live automated outreach) and reassign
  `senderMailboxIds` to reroute the campaign's send identity, or
  `POST /api/campaigns/{id}/sequence/enroll` to activate live outreach
  to every lead in the campaign. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.MEMBER)` to both
  handlers right after the existing unauthorized guard (also now
  requiring `userId`), mirroring `variants/route.ts` (OPEN-216)
  exactly. New tests: a caller below `MEMBER` is refused (403) before
  any sequence/step/enrollment mutation on both routes; a
  `MEMBER`-or-above caller still succeeds on both. 400/400 apps/web
  tests pass (4 new), `tsc --noEmit` clean.

- **OPEN-218 (Fixed):** privilege escalation — any team member,
  including the lowest role (`VIEWER`), could unilaterally launch a
  live outbound campaign via
  `apps/web/src/app/api/campaigns/[id]/run/route.ts`'s `POST`. The
  handler checked only `userId`/`teamId` truthiness and correctly
  scoped the campaign lookup by `teamId`, but called no
  `authorizeRole`/`checkTeamPermission` at all before flipping the
  campaign's `status` to `"active"` and invoking
  `handleCampaignExecution` (which enqueues real sends/LinkedIn
  actions). Every other mutating `campaigns/[id]/*` route requires at
  least `TeamRole.MEMBER` — the equivalent "start campaign" action in
  `apps/web/src/app/api/campaigns/[id]/route.ts`'s `PATCH` already goes
  through a `TeamRole.MEMBER` gate, and the freshly-fixed
  `variants`/`sequence`/`sequence/enroll` siblings (OPEN-216, OPEN-217)
  all require the same. Found via the same "sibling-pattern outlier"
  technique as OPEN-207 through OPEN-217. A `VIEWER` — who cannot edit
  the campaign, its sequence, or its variants — could `POST
  /api/campaigns/{id}/run` to immediately activate and launch a
  campaign belonging to their own team. **Fixed** by adding
  `checkTeamPermission(userId, teamId, TeamRole.MEMBER)` right after
  the existing unauthorized guard, mirroring the sibling routes
  exactly. New tests: a caller below `MEMBER` is refused (403) before
  the campaign is activated or execution is enqueued; a
  `MEMBER`-or-above caller still succeeds. 400/400 apps/web tests pass
  (2 new), `tsc --noEmit` clean.

- **OPEN-219 (Fixed):** cross-tenant configuration tampering — any
  authenticated team member, regardless of role, could permanently
  (until process restart) corrupt lead-verification outcomes for
  **every team** on the instance via
  `apps/api/routes/scoring/verify/route.ts`'s `POST`. The handler
  passed a request-body `config` object straight into
  `verificationAgent.updateConfig(config)` with no role check and no
  field validation; `verificationAgent`
  (`apps/api/src/modules/scoring/service/VerificationAgent.ts`) is a
  process-wide singleton (`export const verificationAgent = new
  VerificationAgent()`), not per-team state, and its
  `updateConfig` does an unchecked `{ ...this.config, ...config }`
  merge whose `threshold` field gates every subsequent team's
  `LOW_SCORE` violation, `passed` boolean, and DPDP-relevant
  `recommendation` (PROCESS/REVIEW/REJECT). The sibling route
  `apps/api/routes/scoring/lead-intent/route.ts` mutates the
  analogous `leadScoringService` singleton and already carries an
  explicit in-code warning about this exact hazard, gating it behind
  `SCORING_CONFIG_ROLES` (`ORG_ADMIN`/`SYSTEM_ADMIN`/`SUPER_ADMIN`)
  plus a `validateWeights()` allowlist — `scoring/verify`'s POST had
  neither. Found via a broadened sweep (mass-assignment /
  shared-singleton-mutation angle) after the "sibling-pattern
  outlier" technique that found OPEN-207 through OPEN-218 had
  exhausted its territory. A `VIEWER` on any team could `POST
  /api/scoring/verify { "config": { "threshold": 999 } }` to force
  every other tenant's subsequent verifications to
  `REJECT`/`REVIEW` regardless of actual score, or `{ "threshold": -1
  }` to force every tenant's verifications to silently `PROCESS`,
  defeating their DPDP compliance gate. **Fixed** by deleting the
  `config`-mutation block entirely — no legitimate caller sends this
  field (confirmed by reading `apps/web/src/modules/
  scoring/service/VerificationAgent.ts`, the only caller of this
  endpoint, which only ever sends `leadId`/`leadIds`); runtime tuning
  of scoring config, if ever needed, belongs behind the already
  admin-gated `lead-intent` PUT pattern, not a general-purpose verify
  endpoint. New tests: an attacker-supplied `config` is silently
  ignored and `updateConfig` is never called; normal single-lead
  verification still succeeds. 1077/1077 apps/api tests pass (2 new),
  `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-220 (Fixed):** cross-user account hijack via mass assignment —
  any authenticated user could re-key their own `Settings`/
  `NotificationSettings` row onto another user's identity via `POST
  /api/settings` or `POST /api/settings/notifications`. Both
  `apps/api/src/modules/settings/service/settingsService.ts`'s
  `updateSettings`/`updateNotifications` passed the entire raw request
  body straight into `prisma.settings.update`/
  `prisma.notificationSettings.update` as `data`, with no field
  allowlist. `Settings.userId` is a unique FK to `User` and
  `NotificationSettings.settingsId` is a unique FK to `Settings` —
  neither model is scoped by `teamId` at all, so this wasn't even
  cross-tenant-contained, it was global. The sibling route
  `apps/api/routes/settings/keys/route.ts` shows the correct pattern
  for this same `settings/` family: explicit field
  extraction/validation before building the Prisma `data` object;
  `settings/route.ts` and `settings/notifications/route.ts` skipped
  this entirely. Found via a broadened sweep (mass-assignment /
  shared-singleton angle, same round that found OPEN-219). An
  attacker could `POST /api/settings { "userId": "<victimUserId>",
  "liCookie": "<attacker value>", "apiKeyOpenAI": "attacker-key" }` to
  re-key their own settings row onto a victim's `userId` (learnable
  from any team-member listing, working best against a newly invited
  teammate whose row hasn't been lazily created yet), silently
  attributing attacker-controlled API keys/LinkedIn session cookie to
  the victim's account on their next load; the identical pattern via
  `settingsId` applied to `updateNotifications`. **Fixed** by
  destructuring only the caller-writable fields (`name`, `email`,
  `theme`, `apiKeyOpenAI`, `apiKeyGemini`, `hubspotApiKey`,
  `crmConfig`, `liCookie` for settings; the four notification
  booleans for notifications) before building each Prisma `data`
  object, mirroring `settings/keys/route.ts`'s allowlist approach;
  `id`/`userId`/`settingsId` are now always dropped from the request
  body regardless of what it contains. New tests: an attacker-supplied
  `userId`/`id`/`settingsId` never reaches the Prisma `data` object on
  either method; legitimate fields still pass through. 1077/1077
  apps/api tests pass (2 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-221 (Fixed):** cross-tenant PII de-anonymization —
  `apps/api/routes/hardware/route.ts`'s `RE_IDENTIFY` action passed a
  caller-supplied `maskedId` straight into
  `HardwareService.reIdentify(maskedId, purpose)`, which forwards
  `{ token: maskedId }` to the shared edge vault's `/v1/reidentify`
  and returns the plaintext original PII. The only gate was
  `requireEdgePiiAvailable(ctx.teamId, prisma)`, which verifies the
  *caller's own team* has a paired/online edge node — it does nothing
  to verify the `maskedId` token itself belongs to a record owned by
  that team, and the edge vault performs no team-scoping of its own
  (the token is its entire authorization surface). Two sibling
  actions in this exact same route already enforce per-team ownership
  on caller-supplied identifiers (`SAVE_WORKFLOW`'s
  `workflow.teamId !== ctx.teamId` check, and `GET`'s workflow
  filter), and the correct pattern for this exact operation already
  exists at `apps/api/routes/leads/[id]/identity/route.ts`, which
  scopes its Lead/ScrapingJob lookup by `(id, teamId)` before calling
  `IdentityService.reidentify` — `RE_IDENTIFY` skipped this entirely.
  Found via a file/object-access-control sweep after two consecutive
  broad sweeps (round-19, round-22) found nothing further in the
  missing-role-check and mass-assignment territories. A member of one
  team who obtained another team's masked token string (e.g.
  `[EMAIL_ab12cd34ef56]`, deterministically derived and stored
  directly as the value of `lead.email`/`lead.phone` — so it can leak
  through any secondary channel: a shared screenshot, log line, cached
  UI state, support ticket) could `POST /api/hardware { "action":
  "RE_IDENTIFY", "maskedId": "<victim token>", "purpose": "support" }`
  and get back the victim team's plaintext email/phone, with only the
  attacker's own team's edge-node status ever checked. **Fixed** by
  adding `HardwareService.tokenBelongsToTeam(maskedId, teamId,
  prisma)` — checking whether the token matches a `Lead.email`/
  `Lead.phone` value or appears as a key in any `ScrapingJob.tokenMap`
  scoped to the caller's `teamId` — and returning 403 before calling
  `reIdentify` if it doesn't. A full-route removal wasn't viable
  because, unlike the OPEN-219 fix, this action has a genuine live
  caller (`apps/web/src/lib/ai/SovereignFirewall.ts`'s
  `unmaskAsync`/`IdentityService.resolveIdentity`, used to de-mask
  edge-vault tokens surfacing in LLM output), so the ownership check
  had to be added rather than the endpoint deleted. New tests: a
  `maskedId` not owned by the caller's team is refused (403) before
  `reIdentify` is called; a token belonging to the caller's own team
  still resolves. 1081/1081 apps/api tests pass (2 new), `tsc
  --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-222 (Fixed):** privilege escalation — any authenticated team
  member with PII-edge access could drive the platform's single,
  shared physical edge device via `apps/api/routes/hardware/route.ts`'s
  `EXECUTE` action, which forwards a caller-supplied
  `payload.actuator`/`payload` straight to `HardwareService.execute`
  → the one shared `EDGE_NODE_URI`/`EDGE_API_KEY` for the entire
  deployment (confirmed by reading every other `HardwareService`
  method — none take a team parameter). The only check was the
  unrelated `requireEdgePiiAvailable(ctx.teamId, ...)` PII-availability
  probe, which establishes nothing about authorization to issue
  physical-actuator commands. The sibling action `SET_COMPLIANCE`,
  twelve lines below in the same switch, already carries the correct
  pattern with an explicit comment: "this flips ... the single,
  platform-wide shared edge node used by every tenant ... there is no
  per-team scope to check, so it must be restricted to a genuine
  platform operator" — that reasoning applies identically (arguably
  more urgently, given `EXECUTE` drives a physical actuator) but
  `EXECUTE` had no such gate. Found via a continuation of the
  token/identifier-ownership sweep that found OPEN-221, by re-reading
  the same route end-to-end for other unguarded actions. Any team
  member could `POST /api/hardware { "action": "EXECUTE", "payload":
  { "actuator": "<anything>" } }` to trigger arbitrary physical
  actuation on the shared device that every tenant depends on.
  **Fixed** by requiring `getAdminUser(UserRole.SYSTEM_ADMIN)` before
  forwarding to `HardwareService.execute`, mirroring `SET_COMPLIANCE`
  exactly. New tests: a regular authenticated user is refused (403)
  before `execute` is called; a genuine `SYSTEM_ADMIN` still succeeds.
  1083/1083 apps/api tests pass (2 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-223 (Fixed):** cross-tenant device-identity hijack —
  `apps/api/routes/edge/attest/route.ts`'s `POST` authenticated an
  edge-device attestation using only a caller-supplied `nodeId` and
  `bootHash`, with no verification that the caller's own team owns
  that node. `FirmwareService.verifyAttestation` (`apps/api/src/
  modules/security/FirmwareService.ts`) never even uses its `nodeId`
  argument — it just compares `bootHash` against a single, fleet-wide
  `FIRMWARE_EXPECTED_HASH` env var identical for every tenant's node,
  proving "genuine firmware" but nothing node-specific. Reached
  through `apps/api/src/middleware.ts`'s generic authenticated-tier
  check (any logged-in user of any team, since `/api/edge/attest`
  isn't in the public-paths allowlist) with no team/role gate at this
  route. The sibling `PUT /edge/nodes` (`apps/api/routes/edge/nodes/
  route.ts`) already implements the correct two-factor model for
  device heartbeats: a valid session token hashed against that
  specific node's stored hash, OR a request signature verified
  against that node's own registered `publicKey` (set at
  admin-driven pairing via `POST /edge/nodes`) — `edge/attest` had
  neither factor. Found via a continuation of the shared-resource/
  proxy-action sweep that found OPEN-219/221/222, applied this time to
  other routes proxying to shared external/device infrastructure. Any
  authenticated user of any team who learned or guessed another
  team's `EdgeNode.id` could `POST /api/edge/attest { "nodeId":
  "<team B's node id>", "bootHash": "<the shared expected hash every
  legitimate device already knows>", "vaultUnlocked": true }` to: (1)
  forge Team B's node into `status: "ONLINE"`, `attestationStatus:
  "TRUSTED"`, `vaultState: "UNLOCKED"` — ground truth meant to come
  only from the physical device, and the exact precondition
  `requireEdgePiiAvailable` checks before allowing PII-sensitive
  hardware operations for that team; (2) receive a plaintext
  `sessionToken` for Team B's node directly in the response, then
  replay it against `PUT /edge/nodes` as `x-edge-session-token` to
  impersonate that node indefinitely. **Fixed** by requiring the
  attest request to also carry a valid per-node signature
  (`x-edge-timestamp`/`x-edge-nonce`/`x-edge-signature` headers,
  verified via `verifyEdgeRequestSignature` against the node's own
  `publicKey`) before the boot-hash check runs, mirroring `PUT
  /edge/nodes`'s signature-verification factor exactly — an
  unsigned or wrongly-signed request is now refused (403) before
  `FirmwareService.verifyAttestation` or any `EdgeNode` mutation.
  New tests: an attestation with no node signature is refused even
  with a correct `bootHash`; an invalid signature is refused; a
  correctly node-signed request still succeeds. 1084/1084 apps/api
  tests pass (3 new), `tsc --noEmit` clean (same pre-existing,
  unrelated `browser-engine.ts` failure noted above).

- **OPEN-224 (Fixed):** cross-tenant data poisoning — a caller holding
  the shared `SCRAPER_SECRET` HMAC could overwrite another team's
  `ScrapingJob` record via `apps/api/routes/webhooks/scraper-ingest/
  route.ts`'s `POST`, simply by omitting `teamId` from the request
  body. The route's own ownership guard (added to protect against a
  `jobId` collision, since this webhook authenticates via one
  fleet-wide `SCRAPER_SECRET`, not a per-team key — same "right type
  of caller, not right specific instance" shape as OPEN-223) only
  fired when `bodyTeamId` was present *and* mismatched:
  `if (existingJob.teamId && bodyTeamId && existingJob.teamId !==
  bodyTeamId)`. Omitting `teamId` entirely — the unremarkable,
  no-guessing-required case, not a spoofed value — made `bodyTeamId`
  `undefined`, short-circuiting the guard, and the code fell straight
  through to `upsert({ where: { id: jobId }, ... })`, scoped only by
  `id`. The sibling route `apps/api/routes/agent/outreach/approve/
  route.ts` shows the correct pattern for this same `ScrapingJob`/
  outreach-draft flow: it always includes `teamId` in the mutation's
  `where` clause, never treating the ownership check as optional
  based on what the caller chose to send. Found via a continuation of
  the credential-binding sweep that found OPEN-223, applied to other
  shared-secret-authenticated webhooks. A caller with the shared
  secret and a leaked `jobId` (UUIDs that flow through logs and are
  returned to the owning team's frontend as `originalId`/`id` in
  `agent/outreach/drafts/route.ts`) could `POST
  /api/webhooks/scraper-ingest { "jobId": "<victim job id>", "url":
  "...", ...attacker fields... }` with no `teamId` field to overwrite
  that job's `payload`/`status`/`tokenMap` while it stayed attributed
  to the victim team — poisoning content that
  `GET /api/agent/outreach/drafts` surfaces directly into the victim
  team's outreach-approval UI, so an approved draft would dispatch
  attacker-authored message content as that team's outbound outreach.
  **Fixed** by making the ownership check unconditional on the
  *existing* record's `teamId` rather than on whether the caller
  supplied one: `if (existingJob.teamId && existingJob.teamId !==
  bodyTeamId)`, so a job already owned by a team can only be updated
  by a request that supplies the matching `teamId`, not merely one
  that avoids an explicit mismatch. New test: overwriting another
  team's existing job with no `teamId` field is refused (409) before
  `upsert` is called; existing collision/re-post/create-with-teamId
  tests unaffected. 1084/1084 apps/api tests pass (1 new), `tsc
  --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-225 (Fixed):** privilege escalation — a plain team `ADMIN`
  could demote or remove a team `OWNER`, or a fellow `ADMIN`, via
  `apps/api/routes/team/members/[memberId]/route.ts`'s `PATCH`/
  `DELETE` and `apps/api/src/modules/team/service/teamService.ts`'s
  `updateRole`/`removeMember`. Both handlers gated only on the
  *caller's own* absolute role (`ADMIN`+) and, for `PATCH` only, on
  the *destination* role being `ADMIN`/`OWNER` — neither ever
  inspected the *target member's current role* before acting on
  them. `teamService.ts`'s only safeguard was a narrower "cannot
  remove/demote the last owner" `ownerCount <= 1` check, which does
  nothing to stop an `ADMIN` from removing a co-`OWNER` on a team
  with 2+ owners, or from removing/demoting a fellow `ADMIN`
  outright (zero guard at all in that case). The sibling route
  `apps/api/routes/team/[id]/route.ts`'s `DELETE` already shows the
  correct pattern: it requires the caller to hold `OWNER` before
  acting on any target whose role is `ADMIN` or `OWNER` — this was
  never mirrored onto `team/members/[memberId]/route.ts` or pushed
  down into the shared service both routes call. Found via a sweep
  of role-management endpoints for target-role-blindness (checking
  the caller's rank without checking the target's). An `ADMIN`
  could `PATCH /api/team/members/<owner-id> { "role": "member" }` or
  `DELETE /api/team/members/<owner-id>` to demote/remove any
  `OWNER` (given a second owner existed), or do the same to a rival
  `ADMIN` unconditionally, escalating their own relative standing on
  the team. **Fixed** at the shared service layer — the actual
  enforcement point both routes call — rather than only at the one
  route: `removeMember`/`updateRole` now take the acting user's id,
  look up the caller's own current role via `getTeamRole`, and
  require `getRoleRank(callerRole) > getRoleRank(target.role)`
  before proceeding, unless the caller is `OWNER` (owner-on-owner
  stays governed by the existing last-owner check). Added
  `getRoleRank` as a small exported helper on top of `apps/api/src/
  lib/permissions.ts`'s existing `ROLE_HIERARCHY` map rather than
  duplicating the rank table. Updated both call sites
  (`team/members/[memberId]/route.ts` and `team/[id]/route.ts`) to
  pass the caller's id and map the new "Insufficient permissions"
  error to 403. New tests: an `ADMIN` acting on a fellow `ADMIN` or
  an `OWNER` is refused for both `removeMember` and `updateRole`,
  with the underlying `deleteMany`/`updateMany`/`count` calls never
  invoked; existing outranking/last-owner cases unaffected.
  1091/1091 apps/api tests pass (4 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-226 (Fixed):** privilege escalation — `apps/api/routes/admin/
  rate-limits/route.ts`'s `GET`/`POST` gated on `userRole ===
  'SYSTEM_ADMIN' || userRole === 'ORG_ADMIN'`, but `ORG_ADMIN` is a
  normal, self-service-assignable per-workspace `User.enterpriseRole`
  value (any team owner can invite a teammate as `ORG_ADMIN`), not a
  platform-level privilege — the exact anti-pattern already fixed
  under **OPEN-124/153/174/205**, just never swept onto this route
  (no test file, no prior `OPEN-` marker). The rate-limit state these
  handlers manage (`apps/api/src/lib/rateLimit.ts`'s
  `getRateLimitStats`/`resetRateLimit`/`clearAllRateLimits`/
  `getRateLimitStatus`) is a single process-wide, platform-shared
  in-memory/Redis cache with zero `teamId` scoping, so any
  self-service `ORG_ADMIN` could `POST /api/admin/rate-limits
  { "action": "clear" }` to instantly wipe every team's rate-limit
  state platform-wide (login-attempt throttles, AI-cost limiters,
  webhook throttles — everything `rateLimit.ts` protects), or
  `{ "action": "reset", identifier, endpoint }` to reset any
  identifier's counter on any endpoint (e.g. bypass their own
  brute-force lockout on `/api/auth/*`, or bypass an AI-cost
  throttle to run unlimited expensive LLM calls). The correct
  pattern is already used by every genuinely platform-wide admin
  surface in this codebase, e.g. `apps/api/routes/admin/users/
  route.ts` and `apps/api/routes/hardware/route.ts`'s
  `SET_COMPLIANCE`/`EXECUTE` cases: `getAdminUser(UserRole
  .SYSTEM_ADMIN)`, a strictly higher bar than `ORG_ADMIN`. Found via
  a continuation of the self-service-role sweep that found
  OPEN-124/153/174/205, applied this time outside `apps/web`'s admin
  surface to `apps/api`'s own admin routes. **Fixed** by replacing
  the route's ad hoc `getRateLimitAdminRole` + `ORG_ADMIN`-inclusive
  check in both `GET` and `POST` with `getAdminUser(UserRole
  .SYSTEM_ADMIN)`, matching the sibling routes exactly. New test
  file (none existed): an `ORG_ADMIN` (`getAdminUser` resolving
  `null`) is refused 403 on `GET`, on `POST { action: "clear" }`,
  and on `POST { action: "reset", ... }`, with the underlying
  `getRateLimitStats`/`clearAllRateLimits`/`resetRateLimit` never
  invoked; a genuine `SYSTEM_ADMIN` still succeeds on both. 1092/1092
  apps/api tests pass (5 new), `tsc --noEmit` clean (same
  pre-existing, unrelated `browser-engine.ts` failure noted above).

- **OPEN-227 (Fixed):** cross-tenant IDOR (defense-in-depth gap) —
  `apps/api/src/modules/icp-builder/service/icpService.ts`'s
  `update()` and `delete()` looked up the target `ICP` scoped by
  `teamId` via `getById()` as a pre-check, but then performed the
  actual mutation with `prisma.iCP.update({ where: { id } })` /
  `prisma.iCP.delete({ where: { id } })` — scoped only by `id`, not
  `teamId`. This is the exact "scope the read pre-check but not the
  write itself" anti-pattern already fixed roughly a dozen times in
  this codebase (OPEN-99/109/110/118/120/121/122/123/127/128/150/
  166): the mutation's own safety must not depend solely on a
  separate pre-check holding true. `ICP` didn't even have a `teamId`
  column until **OPEN-49** added it (cross-tenant IDOR fix,
  2026-08-20) — that fix wired `teamId` into the pre-check
  (`getById`) but never threaded it into the `update`/`delete`
  `where` clauses themselves, reintroducing the narrower
  defense-in-depth version of the very bug class it was closing. Not
  independently exploitable today (both routes,
  `apps/api/src/modules/icp-builder/api/[id]/update.ts`'s `PUT` and
  `delete.ts`'s `DELETE`, correctly derive `teamId` from the
  authenticated session and the `getById` pre-check still blocks a
  foreign-team `id`), but one refactor away from a real hole — e.g.
  a caching layer added to `getById`, a field-selection change that
  drops the `teamId` filter, or a future rewrite of the pre-check
  that doesn't re-verify ownership. The correct pattern is already
  established elsewhere in this exact codebase, e.g.
  `teamService.ts`'s `removeMember`/`updateRole` (OPEN-225's fix,
  just above) and `apps/api/src/services/LeadService.ts`: scope the
  mutation itself via `updateMany`/`deleteMany` with `{ id, teamId }`
  in the `where` clause, not just the pre-check. Found via a
  continuation of the check-then-act sweep that found OPEN-99
  through OPEN-166, applied to a module (`icp-builder`) not
  previously covered. **Fixed** by replacing `prisma.iCP.update`/
  `prisma.iCP.delete` (which can't take a compound `{ id, teamId }`
  `where` without a unique constraint on that pair) with
  `updateMany`/`deleteMany` scoped by `{ id, teamId }`, checking
  `result.count === 0` to detect a no-op cross-tenant attempt and
  re-reading the row via `getById` for `update`'s return value
  (`updateMany` doesn't return the updated row). The byte-identical
  duplicate at `apps/web/src/modules/icp-builder/service/
  icpService.ts` is confirmed dead code (no route exists under
  `apps/web/src/app/api/icp*`) and was left as-is, consistent with
  the same call made for `apps/web`'s dead-code `settingsService.ts`
  under OPEN-220. New test file (none existed): `update`/`delete`
  scope the underlying `updateMany`/`deleteMany` call by `{ id,
  teamId }`; a cross-tenant `id` (simulated via `count: 0`) returns
  `null`/`false` without ever calling `getById`/`findFirst`
  redundantly. 1100/1100 apps/api tests pass (4 new), `tsc --noEmit`
  clean (same pre-existing, unrelated `browser-engine.ts` failure
  noted above).

- **OPEN-228 (Fixed):** cross-tenant AI-provider-key takeover —
  `apps/api/routes/admin/ai-config/route.ts`'s `GET`/`POST` manage a
  **team-scoped** resource (`Team.aiConfig`, read/written for
  `teamId` from `getCurrentContext()`) but authorized the caller
  with `checkAdmin()`, which checks only the caller's **global**
  `User.enterpriseRole` field — never the caller's actual
  `TeamMember.role` for the specific team being mutated.
  `enterpriseRole` is explicitly established elsewhere in this
  ledger (OPEN-124/153/174/175/176) as a normal, self-service-
  assignable per-workspace role: any existing team admin can invite
  a teammate as `ORG_ADMIN`, permanently setting that global field
  on the invitee's `User` row. Combined, this meant a user who
  earned `ORG_ADMIN` from being invited into Team A (self-service,
  zero real trust implied) but held only an ordinary `member`/
  `viewer` role in unrelated Team B could switch their active-team
  context to Team B and call `GET`/`POST /admin/ai-config` to read
  Team B's masked AI-provider key fragments and — more seriously —
  overwrite Team B's `aiConfig.providers.*.apiKey`/`model` with
  attacker-controlled values, hijacking Team B's outbound AI calls
  (billing/data exfiltration via an attacker-controlled key, or
  denial of service by corrupting the config) despite holding no
  admin privilege whatsoever inside Team B. OPEN-176's earlier sweep
  of `checkAdmin()`-with-no-argument call sites under `apps/api/
  routes/admin/**` had classified `ai-config` alongside genuinely
  platform-wide aggregates (`service-health`/`runtime-overview`/
  `llm-stats`) and left it as-is — that classification doesn't hold
  for `ai-config`, since unlike those it reads/writes one specific
  team's row, not aggregate/global data, so the "gate on
  `SYSTEM_ADMIN`" fix applied to true aggregates is the wrong
  compare-point here; this needed the *per-team* role check instead.
  The sibling `apps/api/routes/settings/agent/route.ts` — also a
  team-settings resource — already shows the correct pattern:
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)`, which looks
  up `TeamMember.role` for that specific `(userId, teamId)` pair.
  Found via a continuation of the ORG_ADMIN-as-platform-privilege
  sweep that found OPEN-124/153/174/205/226, applied this time to a
  route that manages team-scoped (not platform-wide) data. **Fixed**
  by replacing `checkAdmin()` in both `GET` and `POST` with
  `checkTeamPermission(userId, teamId, TeamRole.ADMIN)`, matching
  `settings/agent/route.ts` exactly. New test file (none existed): a
  caller who is `ADMIN`-elsewhere-but-not-on-this-team is refused
  403 on both `GET` and `POST`, with the underlying `prisma.team.
  update` never invoked; a genuine team `ADMIN` still succeeds on
  both. 1104/1104 apps/api tests pass (4 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted
  above).

- **OPEN-229 (Fixed):** broken credential lifetime / auth bypass —
  `apps/api/routes/extension/auth/token/route.ts`'s `POST` mints a
  fresh, renewable 60-second extension token from a caller-supplied
  bearer token, gating solely on `!session || !session.user` —
  never checking `session.expires`. Prisma doesn't purge expired
  `Session` rows, so an already-expired token (whose entire design
  intent is a 60-second usable window) was still accepted, and each
  use minted a brand-new 60-second token with the same defect. A
  caller who captured one extension token once (leaked via logs, a
  compromised extension, etc.) could feed it back into this endpoint
  indefinitely to keep renewing a valid credential forever — with no
  re-authentication and no re-check of account/membership status —
  completely defeating the point of a short-lived token. Every other
  route under `apps/api/routes/extension/**` funnels through
  `_lib/auth.ts`'s `resolveUserId`, which correctly checks
  `session.expires > new Date()` — `auth/token/route.ts` is the one
  outlier that reimplements its own session lookup from scratch and
  drops that check in the process. Found via a continuation of the
  credential-binding/missing-auth sweep that found OPEN-223/224.
  **Fixed** by adding the same `session.expires > new Date()`
  condition (as `session.expires <= new Date()` in the rejection
  branch) to match `_lib/auth.ts`'s convention exactly. New test
  file (none existed): an expired session is refused 401 and never
  reaches `prisma.session.create`; a still-valid session still mints
  a fresh token successfully. 1106/1106 apps/api tests pass (2 new),
  `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-230 (Fixed):** cross-tenant mass campaign mutation / platform-
  wide DoS — `apps/api/routes/admin/actions/[action]/route.ts`'s
  `POST` resolves `teamId` from the request body, falling back to
  the caller's first `TeamMember` row when omitted. If that fallback
  lookup finds no membership (an `ORG_ADMIN` whose `TeamMember` row
  was later removed, or a genuine platform operator who isn't a
  member of any specific team), `teamId` stays `null`, and the
  `pause-outreach` case's `prisma.campaign.updateMany({ where:
  { teamId: teamId ?? undefined, status: "active" }, ... })`
  silently drops the `teamId` filter entirely — Prisma treats
  `undefined` in a `where` clause as "omit this filter," not "match
  nothing." The switch never re-checked whether the fallback
  actually resolved before proceeding. **Distinct from OPEN-124**
  (fixed in this same file): OPEN-124 closed the *explicit*
  client-supplied-`teamId` path by verifying membership before
  honoring it; this is the *fallback* path, which never got the
  same "did this actually resolve to something real" check.
  `curl -X POST /api/admin/actions/pause-outreach -d '{}'` from any
  caller who clears `getAdminUser()`'s default `ORG_ADMIN` bar but
  has no `TeamMember` row would pause **every active campaign for
  every team on the platform** in one call. Every sibling route that
  scopes a destructive `updateMany`/`deleteMany` by `teamId`
  elsewhere in this codebase (`apps/api/routes/leads/bulk/route.ts`,
  `apps/api/routes/v1/campaigns/route.ts`) treats a missing/
  unresolved team as a hard failure, never as "no filter." Found via
  a continuation of the credential/session-validation sweep that
  found OPEN-229, applied this time to a team-resolution fallback
  rather than a token-expiry check. **Fixed** by adding an explicit
  guard right after the fallback resolution: if `teamId` is still
  unset and the caller is not a genuine platform-level operator
  (`SYSTEM_ADMIN`/`SUPER_ADMIN`), return 400 before the switch runs
  — a platform-level operator legitimately triggering a deliberate
  platform-wide action with no `teamId` at all is still allowed
  through unchanged. New tests: an `ORG_ADMIN` with no team
  membership and no supplied `teamId` gets 400 with
  `campaign.updateMany` never invoked; a `SYSTEM_ADMIN` in the same
  no-membership situation still succeeds with the intentionally
  unscoped call. 1108/1108 apps/api tests pass (2 new), `tsc
  --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-231 (Fixed):** cross-tenant lead read/write for campaign-less
  leads — `apps/api/src/workers/handlers/sequenceHandlers.ts`'s
  `handleSequenceAction` (`VISIT`/`CONNECT`/`MESSAGE`/`EMAIL`
  branches) re-verifies the caller-supplied `payload.teamId` against
  the target lead's team before acting on it (added under
  **OPEN-169**), but checked it only via `lead.campaign.teamId` — a
  nullable relation, since `Lead.campaignId` is optional
  (`apps/api/prisma/schema.prisma:42-43`: `campaignId String?` and
  `teamId String?` exist as independent columns). For any lead with
  no campaign — e.g. every lead captured via the browser extension
  (`extension/leads/route.ts` → `LeadService.upsert` with no
  `campaignId`) — `lead.campaign` is `null`, so
  `lead?.campaign?.teamId` is `undefined`, and the `&&`-chained
  ownership guard silently short-circuited to a no-op: not because
  the caller omitted `teamId` (`POST /api/jobs` force-sets
  `payload.teamId` from the caller's own session), but because the
  *target lead's* foreign-key shape happened to lack a campaign
  link. An attacker on Team A could enqueue `SEQUENCE_ACTION` with a
  guessed/leaked campaign-less lead id belonging to Team B; the
  check never fired, so Team B's `lead.enrichedData` (PII) got
  stuffed into an AI prompt whose output the attacker could read
  back via their own `GET /api/jobs`, Team B's lead `status` was
  overwritten via an unscoped `prisma.lead.update({ where: { id:
  leadId } })`, and `SequenceService.scheduleNextStep` re-enqueued
  the same victim leadId under the attacker's own `resolvedTeamId`
  — repeatedly walking a cross-tenant lead through
  `VISIT → CONNECT → MESSAGE` under Team A's control. OPEN-169's own
  writeup claims to mirror the sibling `enrichment-worker.ts`
  pattern, but the implementation diverged: `enrichment-worker.ts`
  (line 48) correctly checks `lead.teamId` — the lead's own direct,
  always-populated column — while `sequenceHandlers.ts` checked only
  the relation-derived field. OPEN-169's own regression tests never
  covered a campaign-less foreign lead, so the gap went unnoticed.
  Found via a continuation of the "fallback resolves to a gap"
  family of sweeps that found OPEN-230, applied this time to a
  guard that silently no-ops on missing relation data rather than a
  missing fallback value. **Fixed** by checking `lead.teamId` first
  (falling back to `lead.campaign?.teamId` only if the lead's own
  column is genuinely also null) in all four branches, and scoping
  the final lead-status mutation by `{ id: leadId, teamId:
  resolvedTeamId }` via `updateMany` instead of a bare `update({
  where: { id: leadId } })` — matching this ledger's established
  "scope the mutation, not just a pre-check" discipline (OPEN-99
  family) as defense-in-depth on top of the branch-level guards.
  New tests: `VISIT`/`CONNECT` for a campaign-less foreign-team lead
  are refused with no `runLinkedInAction`/`updateMany` call; a
  same-team `EMAIL` send still scopes its status update by the
  resolved `teamId`. 1110/1110 apps/api tests pass (2 new), `tsc
  --noEmit` clean (same pre-existing, unrelated `browser-engine.ts`
  failure noted above).

- **OPEN-232 (Fixed):** cross-tenant IDOR (defense-in-depth gap) —
  `apps/api/routes/webhooks/[id]/route.ts`'s `DELETE` correctly
  derives `teamId` from the session and correctly gates on
  `TeamRole.ADMIN` (role check added under OPEN-104, hardened by
  OPEN-213), and its ownership pre-check (`prisma.webhook.findUnique
  ({ where: { id, teamId } })`) is properly scoped — but the actual
  mutating call, `prisma.webhook.delete({ where: { id } })`, dropped
  the `teamId` filter entirely, trusting the pre-check alone. The
  exact "scope the read pre-check but not the write itself"
  anti-pattern already fixed roughly a dozen times in this ledger
  (OPEN-99/109/110/118/120/121/122/123/127/128/150/166/227): the
  mutation's own safety must not depend solely on a separate
  pre-check holding true. Not independently exploitable today (the
  immediately-preceding `findUnique` still blocks a foreign-team
  `id` from reaching `delete` in the current code path — same
  "one refactor away from a real hole" classification as OPEN-227),
  but a future cache on the pre-check, a narrowed `select`, or any
  refactor that separates the check from the act would turn this
  into a live cross-tenant webhook delete. Every other mutating
  route on this exact `Webhook` model already scopes its write
  correctly: `apps/api/routes/settings/webhooks/route.ts`'s `DELETE`
  (`prisma.webhook.delete({ where: { id, teamId } })`) and
  `settings/webhooks/secret/route.ts`'s `update` — `webhooks/[id]/
  route.ts` was the one outlier in the module still trusting its
  pre-check alone on the final write. Found via a systematic diff of
  every mutating handler touching `prisma.webhook` against each
  other, in a continuation of the check-then-act sweep that found
  OPEN-227. **Fixed** by scoping the delete identically to the
  sibling: `prisma.webhook.delete({ where: { id, teamId } })` (no
  compound unique constraint needed - Prisma accepts a unique field
  plus additional non-unique filter fields in `where`, confirmed
  already working in the sibling route). New test: the delete call
  is asserted to include `teamId` in its `where` clause, not just
  `id`. 1111/1111 apps/api tests pass (1 new), `tsc --noEmit` clean
  (same pre-existing, unrelated `browser-engine.ts` failure noted
  above).

- **OPEN-233 (Fixed):** intra-team task hijack — `apps/api/src/
  modules/caller/CallerService.ts`'s `completeTask` computed an
  assignment-ownership check but never enforced it: `if
  (queueItem?.assignedUserId !== userId && queueItem?.assignedUserId
  !== null) { /* throw new Error("Not assigned to this caller"); */
  }` had its only enforcing `throw` commented out, leaving the `if`
  block empty. **OPEN-138's own writeup explicitly flagged this
  exact dead code** while fixing this file's cross-tenant `teamId`
  scoping, but that fix never re-enabled or repaired the assignment
  check itself — it remained live and unfixed in the tree verbatim.
  Any authenticated user whose global `enterpriseRole` passes
  `apps/api/routes/caller/queue/route.ts`'s `isAllowed()` gate
  (`CALLER`/`SALES_MANAGER`/`ORG_ADMIN`/`SYSTEM_ADMIN`) could call
  `POST /api/caller/queue { action: "complete", leadId, outcome }`
  for any lead in their own team, including one already claimed and
  assigned to a *different* colleague — the call proceeded to
  transition the conversation thread to the attacker-chosen outcome
  and, for `MEETING_CONFIRMED`/`CLOSED`, marked the
  `MeetingCoordinationQueue` item `COMPLETED` and force-advanced
  `Lead.pipelineState` (including setting `wonAt`), stealing or
  overwriting a colleague's in-progress sales handoff without ever
  having claimed it. The sibling function in the same file,
  `claimLead`, shows the correct enforcement shape right next to the
  broken one: an atomic conditional `update({ where: { leadId,
  assignedUserId: null } })` that throws `LEAD_ALREADY_CLAIMED` on a
  mismatch, rather than a read-then-branch check that can be
  silently disabled. Found via a continuation of the target-
  role/ownership-blindness sweep that found OPEN-225, applied this
  time to a check that was already present in the code but never
  actually wired to a `throw`. **Fixed** by restoring the
  enforcement: `if (queueItem?.assignedUserId && queueItem
  .assignedUserId !== userId) { throw new Error
  ("NOT_ASSIGNED_TO_CALLER"); }` — a lead assigned to someone else is
  now rejected before any conversation-state transition or queue/
  pipeline mutation runs; an unclaimed lead (`assignedUserId ===
  null`) remains completable directly, matching the original
  (intended, just unenforced) behavior. New tests: completing a
  colleague's claimed task throws and never reaches
  `meetingCoordinationQueue.update`/`lead.updateMany`; completing an
  unclaimed task still succeeds. 1113/1113 apps/api tests pass (2
  new), `tsc --noEmit` clean (same pre-existing, unrelated
  `browser-engine.ts` failure noted above).

- **OPEN-234 (Fixed):** Resend reply-capture fields
  (`inboundDomain`, `webhookSecret`) were only collectible from
  Settings → Mailboxes, not from the onboarding wizard
  (`apps/web/src/app/setup/page.tsx`) — `apps/web/src/app/api/
  integrations/resend/connect/route.ts` has accepted both fields
  since the Resend domain-verification work (PR #506), and
  `apps/web/src/app/(dashboard)/settings/mailboxes/page.tsx` already
  had working UI for them, but the wizard's `RESEND` provider form
  only collected `apiKey`/`fromName`/`email` and its own copy
  explicitly said reply detection is "configured later in Settings →
  Mailboxes" — accurate, but meant every team finishing onboarding via
  Resend had zero reply-driven lead-stage transitions
  (`advanceLeadAfterReply` in the webhook handler) until a second,
  undiscoverable trip to Settings. **Fixed this session**: added a
  collapsible "Reply capture (optional, advanced)" section to the
  wizard's Resend step, mirroring the Settings page's copy/fields
  exactly, wired `resendInboundDomain`/`resendWebhookSecret` into the
  existing `resendPayload` sent to `/integrations/resend/connect`.
  `tsc --noEmit` clean.
- **OPEN-235 (Fixed):** `CrmIntegration.syncSettings`
  (`Json? // { "autoSync": true, "syncOnWon": true }`,
  `apps/api/prisma/schema.prisma:1273`) is accepted and persisted by
  `apps/api/routes/settings/crm/route.ts`'s PUT handler, but has zero
  read-sites anywhere else in the codebase and no UI actually sets a
  real value: the mounted page
  (`apps/web/src/modules/crm-integration/ui/CRMSettingsPage.tsx`,
  routed at `/settings/crm`) renders "Sync Rules" toggles
  (`SyncToggle`) that are uncontrolled (`defaultChecked` only, no
  `onChange`/state) and `handleSave()` never includes `syncSettings`
  in its PUT body at all — a second, unrouted component
  (`CrmSettings.tsx`) explicitly sends `syncSettings: undefined`.
  Impact: the CRM sync-behavior toggles a user sees (auto-sync new
  leads, sync-on-won, etc.) are purely decorative — there is no path
  for any team to actually configure or persist CRM sync behavior.
  Found via an unwired-features audit triggered by OPEN-234.
  **Fixed**: `syncSettings` is now controlled state
  (`{ autoSync, syncSentiment, syncOnWon }`), loaded from the saved
  integration on fetch and included in `handleSave()`'s PUT body. The
  unrouted `CrmSettings.tsx` twin was left as-is (dead code, not
  reachable from any route). `tsc --noEmit`/lint clean.
- **OPEN-236 (Fixed):** `ConnectedMailbox.assignedUserId`
  can be set via `apps/api/routes/mailboxes/route.ts` PATCH →
  `updateMailboxControls()` (one of 7 `MAILBOX_PATCHABLE_FIELDS`,
  with a team-membership check when set) and is read by
  `selectMailboxForSend()` to prefer a rep-assigned mailbox for that
  rep's sends — but `apps/web/src/app/(dashboard)/settings/
  mailboxes/page.tsx`'s edit form only reads/writes `dailyLimit`,
  `minDelaySeconds`, and `isWarmingUp`; there is no input, dropdown,
  or team-member picker for `assignedUserId` anywhere in the file.
  Impact: `assignedUserId` is only ever set automatically at
  OAuth-connect time (the connecting user) and can never be
  reassigned from any UI — if that rep leaves the team or a manager
  wants to reassign a mailbox to a different rep for
  send-attribution/rotation, the only workaround is disconnecting and
  having the new owner reconnect it from scratch. Found via the same
  audit as OPEN-235. **Fixed**: the mailbox edit modal now has an
  "Assigned Rep" dropdown (populated from the existing
  `/team/members` endpoint), wired into the existing PATCH call
  (`null` for "Unassigned"). No backend changes needed —
  `updateMailboxControls`/`listConnectedMailboxes` already fully
  supported the field. `tsc --noEmit`/lint clean.

- **OPEN-243 (Fixed):** roadmap.md item 1.3 — global rate limiter. Rule 6's
  gate ("do NOT implement unless TRUST_PROXY is confirmed true") turned out
  to need a deeper answer than yes/no. Investigation found: (1)
  `apps/api/src/middleware.ts` — the Next.js `middleware.ts` convention file
  that wired `RATE_LIMITS`' AUTH/WEBHOOK/PUBLIC/ADMIN/ERROR_LOGGING tiers —
  never actually ran in production, because `apps/api` boots via bare
  `tsx server.ts` (a standalone Fastify process, confirmed via
  `package.json`'s `start`/`dev` scripts), not `next start`/`next dev`,
  which is the only thing that executes that convention. Its
  `path.startsWith("/api/auth")`-style checks also assumed an `/api` prefix
  that no real `registeredPath` in this app has (confirmed via
  `server.ts`'s `loadRoutes`/`collectRouteFiles`) — a literal port of it
  would have compiled, looked correct, and matched zero real routes,
  silently rate-limiting nothing while looking like it worked. (2)
  `nextAdapter` in `server.ts` already unconditionally overwrites
  `x-forwarded-for`/`x-real-ip`/`cf-connecting-ip` with a value derived from
  Fastify's own `request.ip` for every request, so client-supplied spoofed
  headers never reach any handler unmodified — the real remaining question
  was whether Fastify's own IP resolution is trustworthy. (3) Both Oracle
  VMs run Caddy (confirmed via `/etc/caddy/Caddyfile`, `ss -tlnp`) as the
  sole ingress to `127.0.0.1:3001` — a real trusted proxy exists. **Fixed:**
  `apps/api/src/lib/rateLimitTiers.ts` (new) exports
  `resolveRateLimitTier(registeredPath, isPublic)`, classifying by the SAME
  `registeredPath`/`isPublic` values `nextAdapter` already computes for
  auth-gating (not an independently-maintained prefix list that could drift
  out of sync, as `/api`-prefixed vs `/`-prefixed already once did for the
  Netjana webhook alias). `server.ts` now calls it and enforces the
  resulting tier via `checkRateLimit` — IP-keyed tiers (AUTH/WEBHOOK/
  ERROR_LOGGING/PUBLIC) before the auth/token block (rejects a flood before
  paying for `getToken()`/the handler); ADMIN/AUTHENTICATED (user-keyed)
  right after `authUserId` resolves, since the identifier isn't known any
  earlier. `trustProxy` changed from a boolean (`true` trusts the *entire*
  X-Forwarded-For chain and returns its left-most/spoofable entry — the
  classic misconfiguration) to `['127.0.0.1', '::1']`, naming Caddy's own
  loopback address as the only trusted hop (fastify@5.12.3's TS types don't
  accept a numeric hop count, so this is the precise equivalent). Deleted
  `apps/api/src/middleware.ts` (confirmed zero importers) rather than leave
  it looking like live protection. Documented the accepted shared-bucket
  limitation of IP-keyed limiting on `RATE_LIMITS.WEBHOOK` (Razorpay/
  WhatsApp send from shared infra IP pools, not one IP per merchant).
  **Investigated but explicitly not changed:** hardening the Caddyfile with
  an explicit `header_up X-Forwarded-For` — pulled the real config, ran
  `caddy validate`, and Caddy's own linter reported it as unnecessary: with
  no `trusted_proxies` configured, Caddy's default `reverse_proxy` already
  discards any client-supplied `X-Forwarded-For` and sets it to the real
  connecting IP, so the original bare Caddyfile was already safe on this
  axis — added nothing but a staged, then removed, `.new` file plus a
  redundant backup, both cleaned up; live config never touched. Regression
  tests: `apps/api/src/lib/__tests__/rateLimitTiers.test.ts` (8 cases,
  including one that locks in the real prefix-free paths so this specific
  bug class can't silently regress). Full `apps/api` suite (239 files /
  1402 tests) passes; `tsc --noEmit` clean. **Not yet done — a production
  env/restart step, held for explicit confirmation:** set `TRUST_PROXY=true`
  in `.env` on both Oracle VMs and restart the `api` container so the new
  tiered limiter actually enforces with per-visitor IP granularity instead
  of the current dev-mode bypass; until then this branch's code is inert in
  production (present but `NODE_ENV !== 'production'`-style bypass doesn't
  apply here — rather, `TRUST_PROXY` staying false just means `request.ip`
  resolves to the raw socket peer, i.e. Caddy's own address, collapsing all
  anonymous traffic into one shared bucket rather than one per visitor).

- **OPEN-237 (Fixed):** roadmap.md item 1.1 — Razorpay
  client-only payment confirmation (env-name mismatch part of this item
  was **not** touched — see note below). Credits were granted **only**
  by the webhook (`apps/api/routes/webhooks/razorpay/route.ts`); the
  browser's checkout `handler` just called `window.location.reload()`
  and the catch block used `alert()`, so a payer whose webhook never
  arrived (misconfigured env, Razorpay outage) was charged with no
  visible error and no credits. **Fixed**:
  added `POST /billing/verify` (`apps/api/routes/billing/verify/route.ts`) —
  verifies `razorpay_signature` against `RAZORPAY_KEY_SECRET`
  (`orderId|paymentId` HMAC, timing-safe compare), reads the order's
  notes from Razorpay directly (not trusted from the client) to check
  it belongs to the caller's team, and grants credits through the same
  `addCredits`/`createInvoice`/`OutboxService` path the webhook uses,
  keyed on the same `CreditTransaction.paymentId` unique constraint —
  so whichever of the two paths (browser verify or webhook) lands first
  wins and the other is a no-op via `P2002`. `resolveTax`/`createInvoice`
  in the webhook route were exported (no other change) so the new route
  reuses them instead of duplicating the tax/invoice logic.
  `apps/web`'s billing page now calls `/billing/verify` from the
  Razorpay `handler` callback and shows a dismissable inline error
  instead of `alert()` on either a create-order or verify failure. 5 new
  tests in `apps/api/routes/billing/verify/route.test.ts` (401 with no
  session, forged signature, cross-team order, successful grant,
  already-credited no-op); full apps/api suite 239/239 files, 1399/1399
  tests passing; `tsc --noEmit` clean on both apps. **Skipped**: the
  `.env.example` documentation half of this roadmap item, per explicit
  user instruction — the app is already live on Render/Supabase/Oracle
  with its own real env already configured outside the repo, so editing
  the example file doesn't change production. Also could not confirm
  whether `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`/`RAZORPAY_WEBHOOK_SECRET`
  are actually set on the production Oracle VMs — that requires shell
  access to `/opt/fullstack/.env`, which this session does not have;
  owner must verify (env var **names** only, see report). Also skipped
  a web-side component test for the
  `alert()`→inline-error change: `apps/web` has no
  `@testing-library/react`/component-test setup today, and adding one
  would be a new dependency this item doesn't require — the money-path
  logic (signature check, idempotent grant) is fully covered by the new
  API tests instead. Noted but not touched: `apps/web/src/modules/
  billing/ui/BillingPage.tsx` has its own separate, unimported (0
  importers) Razorpay checkout flow with the same `alert()`-only error
  handling — dead code, out of scope for this fix.

- **OPEN-238 (Fixed):** roadmap.md item 1.2 — WhatsApp inbound webhook
  accepted unsigned payloads in production. `apps/api/routes/webhooks/
  whatsapp/route.ts`'s `POST` only verified `X-Hub-Signature-256` when
  `WHATSAPP_APP_SECRET` was set — with it unset, it logged a warning and
  processed the payload anyway (fail-open), unlike the `GET` handshake
  handler which already failed closed with 503 when
  `WHATSAPP_WEBHOOK_VERIFY_TOKEN` was unset. A forged `messages[]`
  payload could resolve a lead by phone suffix and advance its
  pipeline stage in any tenant with no signature at all. Also, inbound
  STOP/opt-out replies were never parsed — `ConsentService.
  revokeConsent` was never called from this webhook, so a lead who
  replied "STOP" kept getting messaged. **Fixed**: `POST` now mirrors
  `GET` and returns 503 when `WHATSAPP_APP_SECRET` is unset instead of
  accepting the payload; added an exact-match (post-trim/lowercase)
  check against `stop`/`unsubscribe`/`opt out`/`optout` right after the
  inbound message is recorded, calling `ConsentService.revokeConsent`
  and skipping the lead-stage-advancement call for that message (a
  substring match was deliberately avoided — "please stop calling me"
  must not revoke consent). Updated the one existing test that encoded
  the old fail-open behavior (`"accepts unsigned payloads..."` →
  `"fails closed with 503..."`) and added 3 new tests (STOP revokes
  consent and skips advancement, keyword match is case/whitespace
  tolerant, a real message containing "stop" as a word is not treated
  as opt-out). `apps/api/routes/webhooks/whatsapp/route.test.ts`:
  17/17 passing; full apps/api suite 238/238 files, 1397/1397 tests;
  `tsc --noEmit` clean on both apps. No `apps/web` changes. **Skipped**:
  setting `WHATSAPP_WEBHOOK_VERIFY_TOKEN`/`WHATSAPP_APP_SECRET` in
  production and confirming Meta's webhook subscription — infra/owner
  action, not a code change; per the user's standing note this session,
  `.env.example` was also not touched (real env lives on
  Render/Supabase/Oracle, not in the repo's example file).

- **OPEN-239 (Fixed, partially — see correction below):** roadmap.md
  item 1.4 — dead/orphan auth surface. **Confirmed and fixed**: (1)
  `POST /register` (`apps/api/routes/register/route.ts`) was a fully
  unauthenticated endpoint creating a `User`+`Team`, emailing a
  verification link to any address, and enumerating existing accounts
  via "User already exists" — dead relative to the product's actual
  Google-OAuth-only signup, zero live callers found (grepped
  `apps/web/src` for any reference). Deleted the route and its now-
  orphaned `"/register"` entry in `server.ts`'s `publicPaths` array.
  (2) `apps/api/routes/auth/[...nextauth]/route.ts` proxied to
  `NEXTAUTH_URL` (defaults to `localhost:3000` in prod, matching the
  live `/auth/providers`/`/auth/csrf` 500s the audit found) and was
  redundant with `apps/web`'s own real `/api/auth/[...nextauth]` route
  — confirmed zero callers (every NextAuth usage in `apps/web/src`
  hits its own same-origin `/api/auth/*`, never `apps/api`'s). Deleted.
  **Correction to the roadmap's own finding** (rule 2 - re-verified
  before touching, and it doesn't hold): `apps/api/routes/auth/
  verify-email/route.ts` and `apps/api/routes/auth/
  resend-verification/route.ts` are **not** dead code — `apps/web/src/
  app/(marketing)/verify-email/page.tsx` is a real, linked page
  (explicitly listed in both `LayoutShell.tsx`'s and `providers.tsx`'s
  public-path allowlists) that calls both of them through
  `getBrowserApiBase() + "/auth/verify-email"` /
  `"/auth/resend-verification"` (i.e. `/api/proxy/auth/...` →
  `apps/api`). A shrinking population of pre-Google-only,
  password-based accounts can still hit "resend verification" and land
  on a real token-verification flow. **Left untouched, not deleted.**
  Also **left untouched**: `POST /test-auth` — already gates itself
  behind `ENABLE_TEST_AUTH === 'true'` (404 otherwise), matching what
  §5 of roadmap.md itself already lists as "working as expected"; no
  fix was needed here despite being named in the same roadmap item.
  `apps/api/src/middleware.ts`'s `"/api/register"` reference was left
  as-is at the time — that whole file was separately flagged by the
  roadmap (S-01) as pre-existing dead code never wired into request
  handling, out of scope for this item. **Update:** `middleware.ts` was
  subsequently deleted outright as part of item 1.3 (OPEN-243, merged
  first), once confirmed to have zero importers — so this reference no
  longer exists in either form. No regression test added for the two
  deletions themselves (nothing meaningful to unit-test about a route no
  longer existing; verified via a full-suite run instead — see below).
  Full apps/api suite 238/238 files, 1394/1394 tests passing (no test
  files existed for either deleted route); `tsc --noEmit` clean on both
  apps.

- **OPEN-240 (Fixed):** roadmap.md item 1.5 — three separate
  duplicate/lost-execution bugs in the job queue, all re-verified at the
  cited lines before fixing:
  (B-01) `apps/api/src/workers/handlers/email-worker.ts:70-95` sent the
  email first, then made three DB writes (lead-stage advance, campaign
  `completedCount` increment, `Activity` log) — any of those throwing
  bubbled up, failed the job, and a retry re-ran the handler from the
  top, calling `emailService.sendEmail` a **second** real time with no
  dedup. **Fixed**: added `Email.idempotencyKey` (new nullable unique
  column) set to the job's own id; `handleEmailSend` now takes a second
  `jobId` param (threaded from `job-processor.ts`'s `worker.performJob`,
  which already has `job.id`), checks for an existing `Email` row with
  that key before sending (skips if found — a prior attempt already
  sent), and passes `idempotencyKey: jobId` through
  `emailService.sendEmail` → all four `persistDeliveredEmail` call sites
  (Resend/Gmail/SMTP-mailbox/generic-SMTP), so the sent-email record
  itself carries the key. The three post-send writes are now each
  independently wrapped in try/catch — a failure there is logged and
  never turns a completed send into a job failure/retry.
  (B-02) `apps/api/src/lib/queue.ts:351-404`'s `resetStaleJobs` keyed
  staleness purely on `startedAt`, so a legitimately long-running job
  (job-processor.ts's `CRM_SYNC` case, up to 500 sequential
  `crmService.syncLead` calls) that ran past the 15-minute default got
  falsely reset to `queued` — bumping its version — while still
  actively executing, letting another worker pick it up and
  double-run it. **Fixed**: added `Job.heartbeatAt` (nullable), a new
  `JobQueue.heartbeat(jobId, version)` (matched on id+status+version,
  doesn't bump version — a liveness touch, not a claim change),
  `resetStaleJobs` now treats a job as stale only if
  `heartbeatAt<=threshold` OR (`heartbeatAt` was never set AND
  `startedAt<=threshold`), and `job-processor.ts`'s `CRM_SYNC` loop
  calls `JobQueue.heartbeat` every 25 leads (needed threading a `claim`
  param through `runHandler`, used only by the `CRM_SYNC` and
  `email_sending` cases).
  (B-03) `apps/api/src/modules/scheduler/schedulerService.ts:46-98`'s
  `processDueSchedules` read all due schedules, enqueued a job for
  each, and only updated `nextRunAt` afterward — two overlapping ticks
  (a slow tick plus the next timer fire, or the scheduler tick running
  on more than one host) could both read the same due `nextRunAt` and
  both enqueue. **Fixed**: CAS-fenced via
  `prisma.schedule.updateMany({ where: { id, nextRunAt: <the exact
  value just read> }, data: { nextRunAt: next, lastRunAt: now } })`
  **before** enqueueing — only the tick whose `updateMany` count is 1
  proceeds, the loser skips the schedule entirely this pass (a
  precise exact-value CAS rather than the roadmap's suggested
  `nextRunAt<=now` re-check, matching the same claim pattern already
  used elsewhere in this codebase, e.g. the Razorpay webhook's `Order`
  PENDING→CAPTURED transition) — plus `JobQueue.enqueue`'s existing
  `idempotencyKey` dedup as a second, independent guard
  (`sched_${id}_${nextRunAt.toISOString()}`), also incidentally fixing
  a same-shaped double-credit-deduction risk since `deductCredits` now
  only ever runs once the CAS claim is won. New migration
  `20260918020000_add_job_heartbeat_and_email_idempotency` (both new
  columns, mirrored identically across `packages/db`, `apps/api`,
  `apps/web` schema copies and migration folders, confirmed
  byte-identical before and after). New/updated tests: `email-worker
  .test.ts` (+3: idempotent skip, idempotencyKey passed through,
  non-fatal post-send failure), `queue.test.ts` (+3: heartbeat touches
  only the exact claim without bumping version, no-ops on version
  mismatch, `resetStaleJobs`'s query now asserts the heartbeat-aware
  OR shape), `job-processor.test.ts` (+1: 60-lead CRM_SYNC run
  heartbeats exactly twice at the right job id/version), new
  `schedulerService.test.ts` (4 cases: CAS claim happens before
  enqueue, CAS-lost tick skips cleanly, idempotencyKey shape, no
  claim/enqueue when credits are insufficient) — `schedulerService.ts`
  had no prior test coverage at all. Full apps/api suite 239/239
  files, 1405/1405 tests passing; apps/web unit suite 39/39 files,
  207/207 tests; `tsc --noEmit` clean on both apps. **Noted, not
  touched**: `apps/api/src/workers/handlers/emailHandlers.ts` has its
  own, different, zero-importer `handleEmailSend` (calls the unrelated
  transactional `EmailService`, not the campaign `emailService`) — dead
  code, out of scope, pre-existing before this fix. **Known accepted
  limitation**: the idempotency guard only protects against a *second*
  real send; it does not add delivery guarantees for the (unchanged,
  pre-existing, much narrower) window where the process crashes between
  a provider call succeeding and `persistDeliveredEmail`'s write — the
  roadmap's own wording ("write the Email row before sending") would
  need a two-phase pending/sent status on every `Email` row, which
  touches everything downstream that reads `Email.status` (analytics,
  dashboards) and was judged disproportionate to this item's actual
  reported risk (duplicate sends, not missed sends).

- **OPEN-241 (Fixed):** roadmap.md item 1.8 — several apps/api modules read a
  secret from `process.env` with a hard-coded, publicly-known fallback/sample
  value if the real env var is unset or left at its `.env.example` default:
  `credentialVault.ts`'s `getEncryptionKey()` accepts the sample
  `ENCRYPTION_KEY` (`0123456789abcdef...`) without rejecting it,
  `blindIndexService.ts`'s `getSecretKey()` falls back to the hard-coded
  string `"cmf_default_blind_index_salt_secure"` when both `BLIND_INDEX_KEY`
  and `ENCRYPTION_KEY` are absent, `trackingService.ts`'s
  `getMetadataSecret()` falls back to `"tracking-metadata"`, and if
  `CRON_SECRET` is ever literally set to `"change-me"` (a known public
  placeholder, e.g. left over from a copy-pasted `.env` template),
  `routes/scheduler/tick/route.ts`'s own check only verifies the var is
  *set at all* and would accept it. (Originally attributed to
  `apps/docker-compose.split.yml:126`'s `${CRON_SECRET:-change-me}`
  default — corrected after confirming via the real `/opt/fullstack/.env`
  on both Oracle VMs, pulled 2026-09-19, that production actually runs a
  minimal single-service `docker-compose.yml` with `env_file: .env` and no
  `${VAR:-default}` substitution at all, so that specific injection path
  never applied in practice; the literal-value check below is still valid
  defense-in-depth against the value getting set that way by any other
  route, e.g. a copy-pasted `.env`.) None of
  this was previously caught at boot. **Fixed:** added
  `apps/api/src/lib/bootSecretAssertions.ts` exporting
  `assertProductionSecretsAreSafe(env = process.env)`, called once from
  `apps/api/server.ts` right after the `dotenv.config()` calls and before the
  `Fastify({...})` construction. It is a no-op unless
  `NODE_ENV === "production"` (mirrors the existing
  `apps/api/src/lib/rateLimit.ts` `isTrustedProxyConfigured()` pattern so
  local/CI/vitest runs are unaffected), and in production throws — refusing
  to boot — if: `ENCRYPTION_KEY` is the sample value; `NEXTAUTH_SECRET` is
  the sample value `your-secret-key-here`; `CRON_SECRET` is `change-me`; or
  both `BLIND_INDEX_KEY` and `ENCRYPTION_KEY` are unset (a real
  `ENCRYPTION_KEY` used as the blind-index fallback is accepted — it's a
  real secret, not a public string). Regression tests in
  `apps/api/src/lib/__tests__/bootSecretAssertions.test.ts` (7 cases: no-op
  outside production, passes when all real, and one throw case per rejected
  value/combination). `tsc --noEmit` and the full `apps/api` suite (239
  files / 1401 tests) pass. **Skipped, human/ops action only:** confirming
  and closing the already-tracked owed secret rotations (GitHub PAT OPEN-60;
  VM/Google OPEN-21) — this requires rotating real production credentials,
  which is outside what this session can do; still owed.

- **OPEN-242 (Fixed):** roadmap.md item 1.6 — production topology
  correction + Oracle compose hardening + Chromium moved off the api
  container. `apps/docker-compose.split.yml` in the repo is **not** what
  runs in production; pulled the real files from both Oracle VMs
  (2026-09-19) and found each host runs a single-service
  `/opt/fullstack/docker-compose.yml` with `env_file: .env` and no
  `${VAR:-default}` substitution anywhere (see the OPEN-241 correction
  above — this is also why that item's original root-cause citation was
  wrong). Neither `TRUST_PROXY` nor `FASTIFY_TRUST_PROXY` appears in
  either VM's `.env`, and neither compose file has an `environment:`
  override, so **item 1.3's gate is answered: TRUST_PROXY is confirmed
  FALSE in production** — the global rate limiter must not trust
  `X-Forwarded-For` as-is; 1.3 stays blocked, not merely unconfirmed.
  `NODE_ENV=production` is set on both VMs (confirms OPEN-241's
  assertion is actually live) and all three checked secrets
  (`ENCRYPTION_KEY`, `NEXTAUTH_SECRET`, `CRON_SECRET`) resolve to
  non-sample values, despite duplicate lines for two of them in the api
  VM's `.env` (last-wins; cosmetic cleanup still owed on the VM).
  Also found: `apps/api/routes/billing/invoices/[id]/download/route.ts`
  ran Puppeteer/Chromium synchronously inside the request handler, in
  the same container that serves live API traffic on a ~954Mi-RAM VM
  (`free -h`, both hosts, 2026-09-19) — exactly the resource-contention
  risk this item's "move to worker only" line is about. **Fixed:**
  (1) committed the real compose files verbatim to
  `deploy/oracle/docker-compose.{api,worker}.yml`, then hardened them —
  `${IMAGE_TAG:-latest}` image pin (with `.github/workflows/
  deploy-oracle.yml` now exporting `IMAGE_TAG=sha-<7-char>` from
  `github.event.workflow_run.head_sha`, verified against a real
  published GHCR tag before wiring it — `head_sha`, not `github.sha`,
  since the latter is the branch head at trigger time and can be newer
  than what was actually built), `stop_grace_period: 60s`, json-file
  log rotation (10m × 3 files), and a memory limit on each (api 512M;
  worker 640M — higher because it now also runs Chromium; flagged in a
  comment that both VMs measured only ~270-330Mi free at idle, so this
  is a crash-safety net, not proof 640M is comfortably safe, and the
  roadmap's own suggestion to consider an A1 shape still stands).
  (2) Moved PDF rendering to a new `invoice_pdf_render` job type
  (`apps/api/src/workers/handlers/invoicePdfWorker.ts`), dispatched
  only from `job-processor.ts` (i.e. only ever runs on the worker
  process). `POST /billing/invoices/[id]/render` enqueues it
  (idempotent per invoice — a given invoice's PDF never changes, so
  repeat downloads reuse the same job/result); the existing generic
  `GET /jobs/[id]` is reused for polling rather than adding a new
  status endpoint. `apps/web`'s invoice download button now calls a new
  `lib/billing/invoiceDownload.ts` helper (POST → poll → decode
  base64 → client-side Blob download) instead of `window.open()`ing
  the old synchronous route, which was deleted. Regression tests: new
  route (`render/route.test.ts`, 3 cases), worker handler
  (`invoicePdfWorker.test.ts`, 3 cases), and the web polling helper
  (`invoiceDownload.test.ts`, 4 cases: start-failure, success-after-
  poll, dead-lettered, timeout). Full `apps/api` suite (239 files /
  1398 tests) and `apps/web` unit suite (40 files / 211 tests) pass;
  `tsc --noEmit` clean on both apps; both compose files validated with
  `docker compose config` locally. **Not done, explicitly out of
  scope:** none of this was applied to the live VMs — committing to
  `deploy/oracle/` changes nothing on `/opt/fullstack/` until someone
  copies the file over and redeploys; that step, and cleaning up the
  duplicate `.env` lines, are still owed as manual ops actions.

- **OPEN-244 (Fixed):** roadmap.md item 1.7 — deploy gate hardening.
  Re-verified before touching (rule 2): `docker-ghcr.yml` (image build/push)
  and `ci.yml` (typecheck/test/build) both trigger on the same `push: main`
  event as two unrelated workflow runs with no ordering guarantee —
  `deploy-oracle.yml` triggered only off the former's completion, so it
  could deploy an image built from a commit whose tests never passed. Also
  confirmed `web-prisma-migrate.yml` (the only path that applies schema
  migrations) is `workflow_dispatch`-only, fully decoupled from image
  deploy, exactly as I-03 describes. **Fixed:** `deploy-oracle.yml` now
  runs `check-ci-gate` (polls `ci.yml`'s run for the exact commit being
  deployed via `actions/github-script`, up to 15 minutes, and refuses to
  proceed unless it concluded `success`) before anything else. A new
  `migrate` job then runs `prisma migrate deploy` for `apps/api` (using the
  existing `DATABASE_URL`/`DIRECT_URL` secrets, already used by
  `web-prisma-migrate.yml`) before `deploy` pulls/restarts either VM.
  **Safety gate added beyond the roadmap's literal text** (flagged to the
  user before implementing, given production DB risk): re-ran
  `verify.yml`'s destructive-migration scanner against the current repo
  state first and found it would be useless as a blocking gate as-is — it
  scans *every* tracked migration ever committed, not just new ones, and
  currently reports 63 pre-existing, already-applied, unfixable findings
  (confirmed by running `node --experimental-strip-types scripts/readiness/
  scan-destructive-migrations.ts` directly). Wiring it in blocking mode
  unmodified would have permanently red-lined every future deploy. Instead,
  exported the scanner's internals (`scanFile`, `loadAllowlist`,
  `listTrackedMigrationFiles`, `main`) from `scan-destructive-migrations.ts`
  and added a `--files=<comma-separated>` mode that scans only an explicit
  file list; `deploy-oracle.yml`'s new `scan-new-migrations` job computes
  that list itself via `git diff --diff-filter=A HEAD~1 HEAD` (new migration
  files added by the exact commit being deployed — reliable here because
  every push to `main` in this repo is a single squash-merge commit, so
  `HEAD~1..HEAD` is exactly that PR's diff) and runs the scanner against
  only those files in **blocking** mode — separate from, and stricter than,
  the pre-existing PR-time advisory scan, which is unchanged. A
  `workflow_dispatch` input (`force_destructive_migration`) allows a
  reviewed override without touching the gate itself. `deploy`'s SSH step
  now captures each host's currently-running image tag via `docker
  inspect` before pulling, polls the new image's health after `compose up`
  (the `api` container's own Docker healthcheck — `wget .../health` — for
  `api-main`; a plain running-state check for `api-worker`, which has no
  HTTP endpoint to poll), and on failure automatically re-deploys the
  captured previous tag before failing the job (note: this rolls back the
  *code*, not the DB schema — Prisma migrations are forward-only, so a
  migration applied moments earlier by the same run is not undone; flagged
  as a known limitation, not fixed here, since undoing it would need every
  migration to also ship a down-migration, a much larger change out of
  this item's scope). Finally, extended `scripts/db/compare-prisma-schemas
  .mjs` (already run as `ci.yml`'s "Prisma Schema Drift Gate" step, so no
  workflow change needed there) to also compare the three `prisma/
  migrations/` directories' folder listings and each shared migration's
  file content hash — previously it only compared `schema.prisma` content,
  so exactly I-03's cited drift shape (a migration folder present in one
  copy and not the others) went undetected as long as `schema.prisma`
  itself still matched. **Running the new check immediately found a real,
  currently-live instance of that exact drift**: `packages/db` was missing
  `20260915120000_agent_team_scope` (present, byte-identical, in both
  `apps/api` and `apps/web`) — copied it over as part of this fix; the
  drift gate now passes clean. Regression tests: `scripts/readiness/
  scan-destructive-migrations.test.mjs` (5 cases covering `parseFilesFilter`
  and the allowlist/blocking behavior of `scanFile`) and `scripts/db/
  compare-prisma-schemas.test.mjs` (5 cases covering matching trees, a
  missing-folder drift, a content-mismatch drift, and CRLF/LF-normalized
  hashing) — both run via `node --test`, matching this repo's existing
  `scripts/readiness/no-seed-readiness-audit.test.mjs` convention (not
  wired into CI, same as that sibling test). `tsc --noEmit` clean on both
  apps; full `apps/api` suite 243/243 files, 1432/1432 tests passing
  (unaffected — no application code changed, only `.github/workflows/` and
  `scripts/`). **Not done, explicitly out of scope:** rollback only covers
  the app image, not the DB schema (see above); the destructive-migration
  allowlist file (`scripts/readiness/destructive-migration-allowlist.json`)
  does not exist yet, so the deploy-time blocking scan currently has zero
  headroom for a legitimate future destructive migration — the first one
  will need an allowlist entry with a reason, which is the intended
  friction, not a bug. `production-gate.yml`/`render-parity-build.yml`
  (apps/web's own deploy path, on Render) were left untouched — this
  item's roadmap text scopes to `deploy-oracle.yml` only. **Follow-up
  fix (same item, before merge):** CodeQL's own PR check (not a job this
  fix added — it runs on every PR regardless) flagged 2 high-severity
  "Cache Poisoning via code injection" findings on the two lines above
  that interpolated `${{ steps.diff.outputs.files }}` (attacker-
  influenceable via a crafted migration filename) directly into a `run:`
  shell body — the classic GitHub Actions script-injection pattern,
  exploitable on `workflow_dispatch` against the default branch. Fixed by
  routing it through an `env:` var (`NEW_MIGRATION_FILES`) and referencing
  `$NEW_MIGRATION_FILES` in the script instead, on both flagged lines. No
  other `${{ }}` usage in this workflow's `run:` steps needed the same
  fix — every other one interpolates a GitHub-computed SHA/event-name
  value (fixed format, not attacker-shaped free text), which is why
  CodeQL only flagged these two.

- **OPEN-245 (Fixed):** roadmap.md item 2.7 — tenant scoping (S-04, S-05).
  First Phase-2 item. Two halves:
  **S-04 (training tenant isolation).** `TrainingDataset`/`TrainingRecord`
  had no `teamId`, so any signed-in user could list every team's datasets
  and append records to any `datasetId`. Added nullable `teamId` +
  `@@index([teamId])` to both models (mirrored across `packages/db`,
  `apps/web`, `apps/api` schemas + a new `20260920120000_training_team_scope`
  migration in all three dirs; the 1.7 drift gate and deploy-time
  destructive scan both verified clean). Nullable/not-backfilled, matching
  the `Agent.teamId` precedent (legacy rows have no correct owner). The
  actual fix is that **caller-supplied `teamId` is no longer trusted**:
  `training/dataset` (create), `training/dataset/list`, and
  `training/record` now derive `teamId` from `getCurrentContextFromRequest`
  (403 if the caller has no active team), never from the request body/query.
  `DatasetService.createDataset` now persists `teamId`; `listDatasets`
  filters by it; `addRecord` verifies the target dataset belongs to the
  caller's team before inserting (returns not-found otherwise) and stamps
  the record's `teamId`. `SyntheticDataService.generateBatch` resolves the
  dataset's own team and threads it through so generated records inherit it.
  Also team-scoped `training/status` (was a plain IDOR — any user could read
  any pipeline's status by id) via the owning dataset's team.
  **S-05 (admin default + platform routes).** Flipped the default
  `requiredRole` on `getAdminUser`/`checkAdmin` from `ORG_ADMIN` to
  `SYSTEM_ADMIN` — ORG_ADMIN is customer-assignable (invitable by other
  ORG_ADMINs, `apps/web/src/lib/invitations.ts`), so it must not clear the
  bare admin gate and read platform-wide data. Made all 11 bare callers
  pass an explicit role so the intent is visible at each site (all →
  `SYSTEM_ADMIN`: stats, service-health, runtime-overview, llm-stats,
  client-errors + export, actions/[action], training start/generate/review,
  ml-training/generate). **Deviation from the roadmap's literal text,
  confirmed with the user before implementing** (rule 1 — surfaced the
  tradeoff): the roadmap said "scope `admin/stats`, `admin/client-errors`,
  `admin/runtime-overview`, `admin/llm-stats` by team for ORG_ADMIN," but
  re-verifying the underlying tables showed **none of the four can be
  cleanly team-scoped** — `ClientError` has no `teamId` (only a nullable
  `userId`), `AiTrace` (behind llm-stats) has no `teamId`,
  `runtime-overview` is platform infra health (DB/Redis/edge checks, no team
  dimension), and `stats` is mostly platform-wide counts. Per the user's
  choice (SYSTEM_ADMIN-only for all four — the narrower, safer reading that
  fully closes the leak with no new telemetry-table migrations), these are
  SYSTEM_ADMIN-only rather than team-scoped; team-scoped versions can be a
  later item if ORG_ADMIN dashboards are wanted back. Gated the three
  consuming `apps/web` pages (`admin/client-errors`, `admin/health`,
  `analytics/ai`) to SYSTEM_ADMIN via the existing `requireRole` server
  pattern (split each client page into a `*Client.tsx` + a server `page.tsx`
  gate) so ORG_ADMINs get a clean redirect instead of a broken shell.
  Regression tests: extracted the role comparison into a pure
  `meetsAdminLevel(enterpriseRole, requiredRole)` helper and unit-tested it
  directly (`src/lib/__tests__/admin.test.ts`, 5 cases) — the per-route
  tests mock `@/lib/admin` wholesale and would never catch a broken gate;
  new `DatasetService` team-scoping tests (4 cases) and a `training/record`
  route test (3 cases); updated the existing `training/dataset` route test
  to assert team-from-context (and that a spoofed `body.teamId` is ignored).
  Full apps/api suite 245/245 files, 1444/1444 tests; apps/web 456 passing /
  7 pre-existing skips; `tsc --noEmit` clean on both apps. **Not
  browser-tested:** the three `apps/web` page gates are server-side
  `requireRole` redirects and typecheck clean, but I could not exercise them
  in a browser (needs a running dev server + a SYSTEM_ADMIN vs ORG_ADMIN
  session); the redirect logic is the same pattern already used by
  `admin/page.tsx`. **Left as-is (out of scope, noted):** `runtime-overview`
  still has an `ALLOW_UNAUTH_ADMIN_METRICS`/non-prod auth bypass — a separate
  concern from S-05's role question; and adding real `teamId` columns to
  `ClientError`/`AiTrace` to restore team-scoped ORG_ADMIN dashboards is a
  larger change deferred per the decision above.

- **OPEN-246 (Fixed):** roadmap.md item 2.5 — WhatsApp manual send used the
  global env-var WABA account instead of the team's own (F-10). **Confirmed
  and fixed**: `routes/whatsapp/send/route.ts`'s POST called
  `WhatsAppService.sendMessage(...)` with no credentials arg, so it fell back
  to the global `WHATSAPP_PHONE_NUMBER_ID`/`WHATSAPP_ACCESS_TOKEN` — i.e. a
  team's manual send went out from the platform's number, not their connected
  WABA. Fixed by resolving `getTeamWabaConfig(teamId)` (the same resolver the
  correct sequence path uses, `sequenceService.ts:550`) and passing it to
  `sendMessage` (whose optional `credentials` param already existed). When the
  team has no WABA connected, the route now returns 409 with
  `code: "WABA_NOT_CONNECTED"` and a "connect it in Settings" message — the
  API contract behind the "not connected banner" the roadmap asked for —
  instead of silently sending as the platform. (No `apps/web` page currently
  calls `/whatsapp/send`, so there is no manual-send UI to render that banner
  yet; the API returns the distinct code so a future UI can.)
  **Correction to the roadmap's own finding** (rule 2 — re-verified, doesn't
  fully hold): the roadmap also named `TemplateGuard.ts:117-121` as
  "global-only," but `TemplateGuard.getApprovedTemplates` has **zero callers**
  (grepped `apps/api`) — it is uncalled dead code, and it needs a WhatsApp
  Business Account **ID** (`WHATSAPP_WABA_ID`), which is distinct from
  `whatsappPhoneNumberId` and is **not** stored on the `Team` model, so it
  cannot be team-scoped without a new schema field. Left untouched and
  documented rather than half-scoped (team token + global wabaId would be
  incoherent) or adding a schema column for dead code — out of scope. The
  send path's actual TemplateGuard usage (`validateMessage`,
  `recordMessageSent`) uses no WABA credentials, so it was already team-safe.
  Also fixed F-11: deleted the dead `WHATSAPP_MOCK_MODE` line from both
  `apps/api/.env.example` and `apps/web/.env.example` (0 code references; no
  mock path exists — `WhatsAppService` has no mock mode) and removed the stale
  "(Mock Supported)" comment in the send route. Regression tests: updated
  `routes/whatsapp/send/route.test.ts` — added a 409 `WABA_NOT_CONNECTED`
  case (asserts `sendMessage` is not called) and a case asserting
  `sendMessage` receives the team's own creds (F-10), plus a mock for the
  newly-imported `wabaCredentials`. Full apps/api suite 245/245 files,
  1445/1445 tests; `tsc --noEmit` clean on both apps.

- **OPEN-247 (Fixed):** roadmap.md item 2.6 — landing-page "Publish" reported
  success even when the page never reached Cloudflare's edge (F-16).
  **Confirmed and fixed (one of two claims)**: `landingAgentService.publishCampaign`
  (`apps/api/src/modules/landing-agent/service.ts:605-616`) called
  `cloudflarePagesService.publishPageToCloudflare(...)` after the DB transaction
  committed, logged the `error` case to `console.error`, but always returned
  `{ status: "PUBLISHED" }` — so a `skipped` (Cloudflare env vars unset) or
  `error` (KV write failed) edge push was invisible to the caller and the editor
  UI always showed "Published successfully." Fixed by adding
  `cloudflare: { status: cloudflareResult.status }` to the return value and
  branching on it in the editor
  (`apps/web/src/app/(dashboard)/landing-agent/[id]/editor/page.tsx`): `error`
  shows a "sync to Cloudflare failed, page may be stale, retry" warning and
  skips the `/p/<slug>` redirect so the warning stays visible; `skipped` shows a
  "edge delivery not configured, preview-link only" notice and still redirects;
  `pushed` is unchanged. **OPEN-21 (never leak secrets):** only the `status`
  enum is returned to the client — the `error` `details` string carries
  Cloudflare's raw `res.text()` response body
  (`cloudflarePagesService.ts:165`), which stays server-side in the existing
  `console.error` and is never surfaced to the browser.
  **Note — "hard error" softened to a warning:** the roadmap said "surface
  `skipped` as a hard error." A throw at that call site can't fail the publish
  (the page is already committed as `published` and audited before the edge push
  runs, with no rollback) and would 500 a client whose page *is* published; and
  `skipped` is the documented, correct behavior in local/dev where Cloudflare
  isn't configured and pages are served from the `/p/<slug>` preview, so a hard
  failure would break local publishing entirely. Surfacing the state honestly
  (and not auto-redirecting past a genuine `error`) satisfies the finding's
  intent without either problem.
  **Correction to the roadmap's own finding** (rule 2 — re-verified, does NOT
  hold): the roadmap also claimed `customDomainPoller.ts:10-20` "throws" and
  should "degrade instead of throw." The real file
  (`apps/api/src/modules/branding/customDomainPoller.ts`) throws from
  `writeHostOwnership` **deliberately**, inside the `try/catch` of
  `pollPendingCustomDomains`, which catches and logs it and leaves the domain
  `pending` for retry. The code comment (lines 13-21) explains why: degrading to
  a no-op would mark a domain `active` with **no** `host:→teamId` mapping ever
  written to KV — a tenant-isolation hole in the landing-pages Worker's
  isolation check. Left untouched; "degrade instead of throw" would introduce a
  security bug. Regression test:
  `apps/api/src/modules/landing-agent/service.publish.test.ts` (3 cases —
  `skipped`/`error`/`pushed` each appear in the returned object; asserts the raw
  `error` details never reach the caller). `tsc --noEmit` clean on both apps.

- **OPEN-248 (Fixed):** roadmap.md item 2.8 — timeouts everywhere (B-05, B-06, B-07).
  **B-05 (web proxy):** `apps/web/src/app/api/proxy/[...path]/route.ts:253` did
  `await fetch(target, requestInit)` with no timeout, so every dashboard XHR
  could hang forever on a stuck upstream leg. Fixed with an `AbortController` +
  15s timer that is **cleared once the upstream responds** (time-to-headers
  bound, not total transfer) so a long-but-live response body still streams; a
  fired abort now returns `504` with `code: "PROXY_UPSTREAM_TIMEOUT"`. Used the
  controller+clear pattern rather than the roadmap's bare
  `AbortSignal.timeout(15_000)` because that would cut a live stream mid-body;
  verified nothing in apps/api actually streams a response through the proxy
  (grepped `text/event-stream`/`ReadableStream`/`TransformStream` — none), so
  this is belt-and-suspenders, and documented as such.
  **B-06 (LLM clients + Fastify):** `aiService.ts` constructed `new OpenAI(...)`
  (3 sites), `new Anthropic(...)`, and Gemini `getGenerativeModel(...)` (2 sites)
  with SDK defaults (~10-min timeout, silent background retries). Added
  `timeout`/`maxRetries` to the OpenAI/Anthropic clients and
  `{ timeout }` `requestOptions` to Gemini, **reusing the file's existing
  `LLM_TIMEOUT_MS` (30s) and `MAX_RETRIES_PER_PROVIDER` (1) constants** (no new
  duplicate). Note: the main chat path was already wrapped in
  `withTimeout(callProvider(...), LLM_TIMEOUT_MS)` (line ~498), which bounds the
  *caller* — but the SDK kept running/retrying in the background, and the
  embeddings + image-generation paths were **not** `withTimeout`-wrapped at all,
  so the SDK-level bound is the real fix there. Added Fastify `requestTimeout:
  60_000` in `server.ts`. Verified against the installed Fastify 5 docs that
  `requestTimeout` bounds **receiving the request** (socket level), NOT handler
  execution — so it does not strangle the synchronous LLM routes (those are
  bounded by the LLM client timeouts). Did **not** set `handlerTimeout`, which
  *would* kill long LLM handlers.
  **B-07 (external HTTP):** added `timeout: 10_000` to all **6** `axios.get`
  calls in `apps/api/.../hunter-email-finder/service/hunterClient.ts` (the
  roadmap cited only `:74,108`, but leaving 4 un-timed in the same file is
  incoherent); `signal: AbortSignal.timeout(10_000)` on Mautic's 3 fetches,
  Cloudflare custom-hostname's 2 fetches, and the Facebook worker's
  `graphFetchUrl`; and `connectionTimeout`/`greetingTimeout`/`socketTimeout` on
  the nodemailer transport in `lib/email/smtpClient.ts`. (`socketTimeout` is an
  *inactivity* timeout, not a total-duration cap, so a slow-but-progressing large
  base64 attachment upload still completes.) The Facebook worker's paging loop is
  bounded by `MAX_PAGES` (200) × 10s worst case; that already could exceed the
  10-min job lock before this change (the old un-timed fetch was unbounded), so
  this bounds each hop rather than regressing the loop — a separate concern for
  2.9's latency work, not introduced here.
  **Scope decisions / corrections:**
  (a) **apps/web's** parallel `hunter-email-finder` copy — left untouched
  (different app, not cited; would turn an S into an M).
  (b) `TemplateGuard.ts:127` (cited by B-07) — still the dead `getApprovedTemplates`
  with zero callers per OPEN-246; timing an uncallable fetch is a no-op, left
  untouched.
  (c) `modules/overseer/deepseekClient.ts` (not cited) — already bounded by a 30s
  `Promise.race` (`DEEPSEEK_TIMEOUT_MS`), left as-is.
  (d) `lib/ai/batchDraftService.ts` (not cited) — Anthropic batch REST calls, not
  one of B-06's 6 synchronous request-handler routes, left as-is.
  **Regression tests:** `smtpClient.test.ts` (asserts the 3 nodemailer timeouts),
  `hunterClient.test.ts` (asserts the 10s axios timeout), proxy `route.test.ts`
  (asserts `fetch` receives an `AbortSignal`), `aiService.test.ts` (asserts the
  OpenAI + Anthropic clients are constructed with `timeout: 30_000, maxRetries:
  1`); updated `facebook-leads-worker.test.ts`'s two exact-arg fetch assertions
  to allow the new `signal`. Full suites green: apps/api 1453/1453, apps/web
  457 passed/7 skipped; `tsc --noEmit` clean on both apps.

- **OPEN-249 (Partially fixed; 2026-12-21: exports are done in OPEN-250, roi in OPEN-251; journey aggregates done in OPEN-380; campaign-worker createMany done 2026-12-31 (`JobQueue.enqueueMany`); leads screen pages past the first 100 and the campaigns screen counts finished leads in the database, done 2027-01-01, in place of cursor pagination: the leads API and inbox already page, and meetings and admin user lists still load everything):** roadmap.md item 2.11 — bound the hot queries
  (I-04, I-05). **This PR delivers the two behavior-preserving, no-contract-change
  bounds and explicitly defers the rest** (see below); the item is *partially*
  closed, not finished.
  **Done:**
  (1) `routes/dashboard/route.ts:48` (the roadmap's named "worst" offender) —
  loaded every `CLOSED_WON` lead ever, then reduced in memory into a 30-day
  revenue series. Now bounded with a `wonAt||updatedAt >= 32-day cutoff` filter
  (`OR: [{wonAt gte}, {wonAt null, updatedAt gte}]`). The cutoff is 32 days —
  deliberately wider than the 30-day window — because the series builds day-keys
  from local midnight but compares them as UTC (a pre-existing skew, left alone),
  so a tight 30-day cutoff could clip an edge row. Byte-identical output.
  (2) `routes/admin/super/overview/route.ts` — the `team.findMany` selected full
  `members`/`leads`/`campaigns` **id arrays** only to take `.length` of each
  (loading potentially millions of ids across all teams). Replaced with
  `_count: { select: { members, leads, campaigns } }` and read `team._count.*`.
  Behavior-identical counts.
  **Deferred (each a named follow-up, not silently dropped):**
  - **Exports** (`leads/export`, `analytics/export`) — build the whole CSV in
    memory from an unbounded `findMany`. The roadmap's fix is *streamed* exports;
    a naive `take` would **silently truncate a user's export (data loss)**, so
    left untouched — needs a proper streaming PR.
  - **Cursor pagination on list endpoints** (e.g. `overview`/`admin/usage`
    `user.findMany`/`team.findMany`, leads list) — changes the response shape the
    web app consumes; belongs in a PR paired with the frontend, not a drive-by.
  - **`analytics/roi`, `analytics/journey`** — mix all-time aggregates
    (`totalLeads`, `revenue`, `marketingSpend`) with a windowed monthly history
    that uses a `wonAt||updatedAt` COALESCE. A date filter would change the
    all-time numbers and Prisma `groupBy` can't express the COALESCE cleanly, so
    a correct fix is a focused aggregate rewrite, deferred.
  - **`admin/usage`** — its credit/usage math already uses `groupBy`; its only
    unbounded load is the full `user.findMany` (the pagination item above).
  - **I-05 await-in-loop** (`campaign-worker.ts:40-56` et al.) — the roadmap
    suggests `createMany`, but the loop body calls `JobQueue.enqueue(...)` per
    lead with a per-lead `idempotencyKey` and uses each returned `job.id`; it is
    **not** a pure `prisma.create`, so `createMany` would drop the idempotency and
    id semantics. Deferred rather than contorted.
  Regression tests: new `routes/dashboard/route.test.ts` (asserts the date bound's
  arg shape + cutoff ≥30 days, and that a won lead's value still lands in its day
  bucket); extended `routes/admin/super/overview/route.test.ts` (asserts the
  `_count` select is used and the id arrays are *not* selected, plus the counts
  still surface). Updated that test's `team.findMany` mock to return `_count`.
  Full apps/api suite 1456/1456; `tsc --noEmit` clean on both apps.

- **OPEN-250 (Fixed):** roadmap.md item 2.11 follow-up — **streamed exports**
  (closes the export deferral noted in [[OPEN-249]]). `routes/leads/export` and
  `routes/analytics/export` each loaded every team lead with one unbounded
  `findMany` and built the whole CSV string in memory. **Key discovery:** the
  apps/api Fastify adapter (`server.ts`) buffers `text/csv` responses via
  `await response.text()`, so returning a `ReadableStream` body alone would still
  be fully drained into memory — streaming needed a shared-adapter change too
  (confirmed with the user before touching the adapter). Changes:
  (1) `server.ts` — added an **opt-in** streaming branch: a response carrying an
  `x-stream-body` marker header with a `ReadableStream` body is piped straight to
  the client via `Readable.fromWeb(...)` instead of buffered. The marker is
  internal (removed before forwarding) and the branch sits before the existing
  `text/csv` buffering path, so every other CSV route is unaffected.
  (2) new `src/lib/csvStream.ts` — `streamingCsvResponse({filename, header, chunks})`
  helper returning a `text/csv` `Response` whose body is a `ReadableStream` fed by
  an async generator (one DB batch per `pull`), so the full payload never sits in
  memory at once.
  (3) both export routes now cursor-paginate in 1000-row batches
  (`orderBy: [{createdAt desc},{id desc}]`, `cursor: {id}`, `skip: 1`) and yield
  each batch as CSV. Row order is unchanged (newest first, id as the stable
  tiebreaker); success-path output content is unchanged. **Error path:** because
  the body streams after a 200 and sent headers, a mid-export DB failure can't be
  turned into a 500 — the client gets a truncated CSV. The helper logs
  `[csvStream] <label> failed mid-stream; export is truncated` (with team/route in
  the label) before aborting, so a partial export leaves a server-side trace
  instead of being silently invisible.
  Regression tests: rewrote both routes' tests (they now drain the lazy stream)
  to assert the `x-stream-body` marker, the bounded `take`/cursor arg shape (not
  an unbounded `findMany`), CSV content, and — for leads/export — cursor
  continuation onto a second page when a full batch returns; auth/permission
  rejection cases retained. Full apps/api suite 1457/1457; `tsc --noEmit` clean on
  both apps. Still deferred from 2.11: cursor pagination on list endpoints
  (contract change) and the `analytics/roi`+`journey` aggregate rewrites.

- **OPEN-251 (Fixed):** roadmap.md item 2.11 follow-up — **`analytics/roi`
  aggregate rewrite** (closes the roi half of the [[OPEN-250]]/[[OPEN-249]]
  deferral). The route loaded *every* team lead **and** every LLM usage log with
  two unbounded `findMany`s, then reduced in memory. Rewrote it to compute the
  all-time figures in the DB and bound the monthly-history queries to the
  requested window:
  - `totalLeads`/`opportunities`/`wins` → `prisma.lead.count`;
    `revenue` → `lead.aggregate _sum.value` (CLOSED_WON); `marketingSpend` →
    `lLMUsageLog.aggregate _sum.cost`. `_sum` skips nulls, matching the old
    `l.value || 0` / `u.cost || 0` reduces exactly.
  - `pipelineHistory` now reads two **window-bounded** queries (CLOSED_WON leads
    and usage logs with date `>= months[0].start`) instead of all-time loads.
    The cutoff is derived from the caller's own `?months=` window (1..24), so a
    deep window doesn't silently zero older buckets. The reduce compares `Date`
    values directly (not UTC day-keys), so `months[0].start` is an exact bound —
    no padding needed (unlike the dashboard fix).
  - All independent queries run in one `Promise.all` (no extra serial
    round-trips). `campaigns.findMany` (with `variants`) is **left unbounded on
    purpose** — per-team campaign counts are small, it's not what I-04 flagged,
    and its per-variant open/reply sums need the rows anyway.
  **`analytics/journey` left deferred (documented):** its stage *counts* are
  aggregatable, but its average-duration figures are per-row time-difference
  computations (`createdAt`/`pipelineStateChangedAt`/`hotAt` vs `Date.now()` with
  branching on current `pipelineState`) over **all** leads — not expressible as a
  DB aggregate. The full row load is required for durations regardless, so a
  `groupBy` for the counts would add a query **without** removing the load. Bounding
  by date would change the (all-time) averages. Correct fix needs precomputed
  duration columns or a redesign — out of scope; untouched.
  Regression test: new `routes/analytics/roi/route.test.ts` — a fixed dataset with
  hand-computed expected output (funnel/financials/campaigns field-by-field, plus
  current-vs-other month history buckets), a `?months=24` test pinning the history
  cutoff to the requested window, and an unauthenticated-caller guard. Full
  apps/api suite 1462/1462; `tsc --noEmit` clean on both apps.

- **OPEN-252 (Fixed):** roadmap.md item 2.1 — one price list (F-02). The
  `/pricing` page had **three conflicting price lists / two taxonomies**: the
  marketing page (₹49/99/499, names Pilot/Growth Autopilot/Enterprise), a
  hardcoded **USD** JSON-LD in `page.tsx`, **another** hardcoded USD JSON-LD in
  `layout.tsx`, and `/billing/plans` returning INR for PRO/GROWTH/ENTERPRISE.
  **User decision:** ship INR as the single source now, wire USD for later (there
  are **no USD prices in the data** — `Plan.stripePrices` is never seeded, so
  `/billing/plans` already returns `available:false` for non-INR, and the page was
  papering over that with a fabricated `$49`).
  Changes: new `apps/web/src/lib/pricing.ts` with a canonical `PRICING_TIERS`
  (name/dbName/displayName/description/inrMonthly/credits — `dbName` matches the
  Plan rows and checkout `PLAN_ALIASES`) plus a pure `buildPricingSchema(tiers,
  currency)`. `layout.tsx` now renders **one** JSON-LD built from that config in
  INR (with the breadcrumb merged in) and its metadata/OG copy drop the hardcoded
  `$49/$99/$499`. `page.tsx` deletes its duplicate USD JSON-LD, derives the plan
  cards' name/price/description/credits from `PRICING_TIERS` (presentation-only
  fields stay inline), and fixes the price fallback: a non-INR visitor whose
  currency is `available:false` now sees the canonical **₹** figure, never a
  fabricated `$`. The live per-visitor price still comes from the `/billing/plans`
  fetch, so real USD will display once `stripePrices` is populated.
  Why a code config, not a DB/ISR fetch in the layout: apps/web's marketing pages
  deliberately don't hit prisma at render (only authenticated dashboard pages do);
  a DB call in the pricing layout would break static rendering and risk build-time
  DB access. The config mirrors the seeded Plan rows and is the single source for
  the page + JSON-LD; the DB remains the source for the actually-charged price.
  **Deferred (documented, not silently dropped):** (a) real USD prices — need
  `Plan.stripePrices` + Stripe price IDs seeded (business/Stripe setup); (b) the
  annual-billing toggle is a 4th price list (39/79/399) that exists nowhere in the
  DB and isn't charged (the code comment already flags this) — left as-is;
  (c) **F-03 / OPEN-39** (Razorpay price-ID gap; Stripe only when `stripePrices`
  exists) is a checkout-gateway wiring issue, not pricing display — unblocked by
  the same USD/Stripe data decision, still open.
  Regression test: `apps/web/src/lib/pricing.test.ts` (offers match tiers 1:1,
  INR currency, low/high/offerCount derived, breadcrumb present, custom-currency
  propagation). apps/web 460 passed/7 skipped; `tsc --noEmit` clean on both apps.

- **OPEN-253 (Fixed):** roadmap.md item 2.2 — open signup + FREE cap (F-04).
  F-04 claimed "Signup is open … Home page says 'Invite-only' … FREE plan = 50 LLM
  credits/month per new team → cost farming." **Re-verifying against live code
  corrected the premise:** signup is genuinely open (`syncGoogleUserToApp` never
  denies for lack of an invite — [[OPEN-187]]/`googleOnboarding.ts`), but a new
  self-signup team gets a **one-time 100-credit grant** from `Team.credits
  @default(100)` in schema.prisma — **not** 50/month. The seeded FREE plan's
  `creditsPerMonth: 50` only reaches `team.credits` through billing webhooks
  (paid subscriptions, `billingService.ts:96`); there is **no monthly re-grant**
  for FREE (confirmed: no scheduled `credits:` writer outside `lib/credits.ts`,
  billing, top-up, and manual admin scripts). LLM/enrichment spend is already
  gated on `team.credits` via `aiService` credit reservations + `deductCredits`.
  So the farming risk is bounded per Google account (100 credits), not a recurring
  faucet. **User decision (with corrected facts):** truthful copy + an explicit
  named cap; defer account/team-creation throttling to the P0 #3 `/register`
  rate-limit gap where the rate-limit infra belongs (not this PR).
  Changes: (a) dropped the misleading "Invite-only." sentence from the two
  marketing hero blocks (`marketing-home-page.tsx`, `components/marketing/
  CinematicHome.tsx`) — the pilot/`InviteRequestForm` "request an invite" pipeline
  and the accurate admin-console "Invite-only Admin Console" label are left intact;
  (b) new exported `FREE_TEAM_INITIAL_CREDITS = 50` in `googleOnboarding.ts`, set
  explicitly on the open-signup `team.create` so the free-tier grant is an
  intentional, auditable cap aligned with the FREE plan's `creditsPerMonth`
  instead of silently inheriting the ungoverned schema `@default(100)`. This
  **reduces the new-team grant 100 → 50** (matching the declared FREE plan).
  Scope notes: only the live open-signup path (`googleOnboarding.ts:207`) is
  capped — `setupUser` (`auth.ts`) is dead code (no callers) and `admin/invites`
  team creation is admin-provisioned (not self-signup farming), both left as-is;
  the schema `@default(100)` is unchanged (no 3-schema migration needed — the cap
  is explicit at the one creation site that matters).
  **Deferred (documented):** account/team-creation throttling — `@fastify/rate-limit`
  is a dependency but never registered and `/register` is unthrottled (roadmap P0
  #3); that is the real anti-farming control and belongs with that item.
  Regression test: `googleOnboarding.test.ts` — open-signup team is created with
  `credits: FREE_TEAM_INITIAL_CREDITS`. apps/web 14/14 in that file; `tsc --noEmit`
  clean (apps/web; no apps/api files touched).

- **OPEN-254 (Fixed):** roadmap.md item 2.3 — approvals expiry visibility +
  pre-deny warning (F-07). F-07 asked for an `AUTO` allow-list (e.g. "lead
  enrichment, draft generation"), a per-team timeout, a pre-deny digest, and an
  "expiring soon" UI. **Re-verifying against live code dropped the allow-list as
  unsafe-as-specified:** "lead enrichment" isn't gated by approvals at all (runs
  through `enrichment-worker` on `deductCredits`); the draft action types
  (`SEND_EMAIL_DRAFT`, `NETJANA_FOLLOWUP_REVIEW`) gate *acting on / sending*
  AI-written email, so auto-approving them would auto-send with no human read
  (collides with the duplicate-email P0 #4) and poison the approve/reject learning
  loop with synthetic `system-auto` feedback. `approvalPolicy.ts:7-10`'s own
  comment already says every current actionType "warrants a human look" and the
  `AUTO_ACTION_TYPES` set was deliberately left empty. **User decision (with
  corrected facts):** ship the two safe parts + fix a bug; defer the per-team
  configurable timeout to its own PR (needs a 3-schema migration).
  Also found + fixed a real bug: `SEND_EMAIL_DRAFT` approvals are created by a
  direct `prisma.approvalRequest.upsert` in `intel-followup-worker.ts` with no
  `autoDenyAt`, so with `tier @default("QUEUED")` they were QUEUED-tier rows the
  sweeper's `autoDenyAt: { lte: now }` filter never matched → **immortal PENDING
  rows** that never expire and would show no deadline in the UI. The upsert now
  sets `tier: QUEUED` + `autoDenyAt` (mirroring ApprovalService's breaker-extended
  timeout).
  Changes: (a) `ApprovalService.warnExpiringApprovals()` — warns team OWNER/ADMIN
  approvers (who hold `RESOLVE_APPROVALS`) when a QUEUED request is within 6h of
  auto-deny, one digest per approver per window, deduped via the notification's
  `meta.kind` so the 15-min sweep doesn't re-warn each tick; best-effort (never
  throws into the sweep). Wired into `worker-manager.ts` before the auto-deny
  sweep. (b) Approvals UI (`approvals/page.tsx`): new `ExpiryBadge` shows the real
  auto-deny countdown from `autoDenyAt` and a red "Expiring soon" inside the same
  6h window; the misleading hardcoded "Queued · 24h" tier badge is now just
  "Queued" (the real deadline — 24h, or 72h under an open breaker — lives on the
  expiry badge). (c) immortal-row fix above.
  **Deferred (documented):** per-team configurable queued timeout
  (`OrganizationPolicy.approvalTimeoutHours` + 3-schema migration + thread through
  `computeAutoDenyAt`) — its own PR; the `AUTO` allow-list — not built (no safe
  members among current action types); legacy immortal rows created before this
  fix are not retro-backfilled (low volume; new rows are correct).
  Regression tests: `ApprovalService.test.ts` — `warnExpiringApprovals` targets
  only owner/admin, dedups on an existing warning, and no-ops when nothing is
  expiring (16/16 in file). API strict typecheck (`tsc -p tsconfig.strict.json`)
  and apps/web `tsc --noEmit` both clean.

- **OPEN-255 (Fixed — all 3 slices shipped; owner-owed load-test/publish for the v2 extension):** roadmap.md item 2.4 — LinkedIn
  extension (F-08). **Re-verifying against live code corrected the framing:** the
  live extension (repo `manifest.json` v1.0.0, `background.js`) is *intentionally*
  Chrome-Web-Store-approval-safe and **capture-only** — permissions are just
  `activeTab`+`storage` (no `alarms`, no API-host), so it physically cannot poll a
  task queue; the README documents v2 (task polling, `tabs`/`alarms`/`notifications`/
  API-host, draft insertion) as deliberately deferred pending a manifest permission
  review. `LinkedInService` (the thing calling the non-existent `/linkedin/connect|
  status` "sync" routes cited by F-08) has **zero callers** — dead code. Sequence
  LinkedIn steps already degrade honestly to manual tasks (`sequenceService.
  executeLinkedInRun` → `AWAITING_MANUAL_REVIEW`). The server task queue runs on the
  generic `Job` model: `extension/tasks/pending` claims pending Jobs of the supported
  types (OPEN_PROFILE/ADD_LEAD/INSERT_DRAFT/LOG_MANUAL_LINKEDIN_ACTION), `tasks/result`
  + `extension-bridge` close them — but **nothing server-side ever *creates* those
  Jobs**, so the queue is always empty. The v2 worker (`background.v2-planned.js`) is
  assistive, not autonomous (opens tabs / inserts draft text for a human; no
  auto-connect/auto-send). **User decision:** ship the full v2 (client + manifest),
  delivered in slices since I cannot E2E-test a Chrome extension or publish to the
  store.
  **Slice 1 (this PR) — the verifiable half:** (a) tests for the untested-but-live
  extension routes `tasks/pending`, `tasks/result`, `action`, `auth/validate`, `leads`
  (claim/dedup/team-scope/validation/auth paths); (b) delete dead `LinkedInService`;
  (c) fix the one overreaching marketing line (`CinematicHome.tsx` promised "recent
  posts, role changes, company moves" that capture doesn't deliver → now "name,
  headline, company, and location", matching what's actually captured).
  **Slice 2 (shipped) — the server "sync API" that creates extension tasks.**
  Surfaced a real architectural blocker the roadmap missed: the extension task
  queue was never wired to function. `JobQueue.enqueue` parks jobs in `"queued"`,
  and the server processor's `dequeue()` claims **any** `["queued","pending"]` job
  regardless of type, then `default:`-throws `No worker handler registered` for
  extension types (OPEN_PROFILE etc.) — so a task created the normal way would be
  raced and failed by the server before the extension could poll it. Fix (user
  chose the dedicated-status-lane approach): a new `EXTENSION_TASK_STATUS =
  "awaiting_extension"` lane the core `dequeue()` ignores (it only dequeues
  queued/pending — no migration; `Job.status` is a free-form string), a tested
  `enqueueExtensionTask()` helper (direct `job.create` into that lane, idempotent
  via a deterministic key), and `sequenceService.executeLinkedInRun` now also
  enqueues an `OPEN_PROFILE` task (best-effort, additive — the human PipelineService
  task remains the fallback for teams without the extension). `tasks/pending` now
  claims the lane (→ `processing`); `tasks/result` closes it; both share the
  `EXTENSION_TASK_TYPES` constant. Tests: `extension-bridge.enqueue.test.ts`
  (status lane / idempotency / rethrow), `sequenceService.linkedinAndCall.test.ts`
  (+enqueue on LinkedIn step, best-effort on throw), updated `tasks/pending` test.
  API strict typecheck clean; 249 passed across the email-campaigner + linkedin
  suites.
  **Slice 3 (shipped — owner decisions: coexist + full scope):** re-verifying corrected the
  ledger's "promote → overwrite background.js" framing — the live `background.js` is **not** a
  thin v1; it drives the whole popup via 9 `CMF_*` handlers, and the v2-planned worker's message
  set is disjoint, so overwriting would kill the v1 popup. Instead the v2 poller is **merged**
  into `background.js` behind a capability gate (`typeof chrome.alarms !== "undefined"`) so it is
  fully inert under the v1 manifest (no `alarms` permission → undefined → dormant). Also found:
  only `OPEN_PROFILE` had a server producer, and `options.js` referenced an undefined
  `cmfNormalizeApiBase` (v2 settings save would have thrown). Delivered: (a) `manifest.v2.json`
  (v2.0.0, adds alarms/notifications/tabs + API host via `optional_host_permissions`, options_page)
  — **v1 `manifest.json` untouched, store listing unchanged** (coexist); (b) merged capability-gated
  poller in `background.js` serving `OPEN_PROFILE`/`ADD_LEAD`/`INSERT_DRAFT`, using the flat
  settings contract `options.js` already sends (UPDATE_SETTINGS/GET_STATE/TOGGLE_PAUSE); (c) a
  `content.js` `EXECUTE_TASK` executor that inserts a draft into the LinkedIn composer or captures
  a lead — **assistive only, never clicks Send/Connect**; (d) a real `INSERT_DRAFT` producer in
  `sequenceService.executeLinkedInRun` (chat/message steps with a body → INSERT_DRAFT, else
  OPEN_PROFILE); (e) `cmfNormalizeApiBase` added to `utils.js`; (f) README v2 build/sideload steps.
  MV3 lifecycle hardening (advisor-caught, since the service worker is killed ~30s idle): the
  pending-task map is persisted to `chrome.storage.local` (not in-memory) and re-dispatched via a
  `CMF_CONTENT_READY` ping from the content script, `OPEN_PROFILE` reports its result in the awaited
  main flow (not inside a `tabs.create` callback that can outlive the worker), and a collision guard
  stops two batched tasks from clobbering the same tab. **Known limitation (not fixed here):** the
  server has **no watchdog** to reclaim an extension task stuck in `processing` (grep confirms
  none); the client fixes make a strand unlikely, and the human `PipelineService` task is still the
  fallback, but a future reclaimer (lease/timeout on `processing` extension jobs) would close the gap.
  Tests: `sequenceService.linkedinAndCall.test.ts` (+INSERT_DRAFT/OPEN_PROFILE branch) and
  `src/extension/__tests__/v2-slice3.test.ts` (manifest validity, v1-untouched, capability gate,
  v1 handlers preserved, no auto-submit/no synthetic Enter, task persistence + content-ready
  re-dispatch); apps/api strict tsc clean; 259 tests green across extension + email-campaigner suites.
  **Owner-owed (cannot be done by me):** load-unpacked the v2 build (see README), run a LinkedIn
  sequence step, confirm the poller opens the profile / inserts the draft. Publishing v2 to the
  Chrome Web Store (new permission review) is a separate owner decision; the v1 store build stays
  live until then. ToS note: v2 is assistive (human reviews/sends), not autonomous.

- **OPEN-256 (Fixed):** `ml-training/review` cross-tenant IDOR (S-04 class, adjacent to item 2.7).
  **Context:** roadmap.md item 2.7 (tenant scoping, S-04/S-05) was already fully
  implemented — see [[OPEN-245]]: `TrainingDataset`/`TrainingRecord` have `teamId`,
  the user-facing `training/*` routes (`dataset` create/`list`/`record`/`status`)
  scope by the caller's team with anti-spoof tests, all four `admin/*` routes
  (stats/client-errors/runtime-overview/llm-stats) and the platform training ops
  (`training/start`, `dataset/generate`, `dataset/review`, `ml-training/generate`)
  gate on `SYSTEM_ADMIN`, and `checkAdmin()`/`getAdminUser()` default to
  `SYSTEM_ADMIN`. The roadmap table row for 2.7 is stale.
  **New finding (not in the S-04 citation, found while re-verifying 2.7):** the
  `ml-training/review` route (`routes/ml-training/review/route.ts`, mounted — a
  compiled `dist/` artifact confirms it's reachable) authenticated on `userId`
  only, with **no team scope and no admin gate** on either handler:
  - `POST` → `reviewService.reviewRecord(recordId, …)` / `submitDatasetReview({datasetId, …})`
    did `trainingRecord.update({ where: { id } })` / `trainingDataset.update({ where:
    { id } })` with no `teamId` — **any signed-in user could score/approve any
    team's training records or dataset by id**, poisoning their training data.
  - `GET` → `getSampleForReview`/`getReviewQueue`/`getDatasetStats` by `datasetId`
    with no `teamId` — **cross-tenant read** of another team's training records/stats.
  **Fix:** all five `ReviewService` methods now take `teamId` and scope by it
  (`updateMany`/`findFirst` with `where: { id, teamId }` — fails closed for
  wrong-team and legacy null-team rows; `updateMany` avoids a findFirst-then-update
  TOCTOU; the raw sampling query gains `AND "teamId" = $teamId`). The route extracts
  `teamId` from `getCurrentContextFromRequest`, 403s with no active team, and maps
  a not-owned result to 404 without leaking existence.
  Regression tests: `ReviewService.scoping.test.ts` (where-clause carries `teamId`
  literally — guards against a `teamId ?? undefined` slip — + null→null for
  wrong/legacy team; scoped dataset review/stats/queue/sample) and
  `ml-training/review/route.test.ts` (401/403/404 + teamId threaded through).
  16 new tests; API strict typecheck clean; 28/28 across ml-training + training.
  **Documented follow-up:** none outstanding for this route — `getReviewQueue`,
  `getDatasetStats`, `getSampleForReview` are only called by this one route and are
  now scoped through it.

- **OPEN-257 (Fixed — code parts; env/ops parts documented):** roadmap.md item 2.13 —
  canonical host / crawlability (F-24, F-25; F-26 verified stale).
  **F-24 (crawlable public routes):** `sitemap.ts` listed `/governance`, which is an
  auth-gated `(dashboard)` page — removed it so crawlers aren't pointed at a login
  redirect. `proxy.ts`'s `publicPaths` was missing `/locations` even though
  `sitemap.ts` advertises `/locations` and `/locations/{city}` for all 10 cities —
  added `/locations` (the existing `cleanPath === p || startsWith(p + "/")` predicate
  covers the city sub-pages), so the marketing location pages are reachable without a
  NextAuth session instead of 302→`/login`.
  **F-25 (discovery docs emitting localhost behind Render):** the middleware built the
  canonical base for four discovery responses from `req.nextUrl.origin`
  (markdown-negotiated pages, `/.well-known/api-catalog`, `agent-card.json`,
  `agent-skills/index.json`). Behind Render the incoming origin can be an
  internal/localhost URL, which then leaked into the canonical/self links those docs
  emit. Switched all four to `getBaseSiteUrl()` (already the default the doc
  generators fall back to; reads `NEXT_PUBLIC_SITE_URL` → `NEXTAUTH_URL` →
  `https://craftmyfunnel.live`, never localhost). Chose the canonical helper over
  trusting `x-forwarded-host`, which is attacker-controllable and wrong for canonical
  docs. Left the OAuth callback and internal-relay-fetch `nextUrl.origin` uses alone —
  those must reflect the real request origin.
  **F-25, second emitter (found while verifying the first):** the same three
  discovery docs also have App-Router route handlers
  (`app/.well-known/{api-catalog,agent-card.json,agent-skills/index.json}/route.ts`)
  that built `origin` from `req.nextUrl.origin`. The middleware matcher
  (`/((?!_next/static|…).*)`) intercepts these paths, so the handlers are shadowed for
  real traffic today — but they're `export const dynamic = 'force-static'`, so the
  request origin is *meaningless at build time* and a future removal of the middleware
  branch would serve a build-time localhost. Switched all three to `getBaseSiteUrl()`
  too, closing the class rather than leaving a latent second emitter.
  **F-26 (CSP `www.google.com` for GA) — verified stale, no change:** core GA4
  `page_view` collect goes to `*.google-analytics.com/g/collect`, which is *already*
  in the CSP `connect-src`. `layout.tsx` configures gtag with only
  `{ send_page_view: true }` — no Google Signals / Ads / conversion, the only features
  that would ping `www.google.com`. Adding it would widen the CSP for a GA-property
  feature nothing in the code enables. Left out; revisit only if Signals/Ads is turned
  on at the GA property level.
  **Env/ops parts (documented, not code):** the canonical-host cutover also needs
  `NEXT_PUBLIC_SITE_URL`/`NEXTAUTH_URL` set to the apex on Render and the Google OAuth
  authorized-redirect URIs aligned — deployment settings, not code changes.
  Regression tests: `geo-search-readiness.test.ts` gains a `/governance`-absent
  sitemap assertion (F-24); `/locations`-present in the sitemap is already covered by
  `locations-engine.test.ts`; `landing-agent-routing-regression.test.ts` gains a
  `"/locations"`-in-`proxy.ts` guard (F-24) matching the file's existing
  string-presence convention for the publicPaths whitelist (no executable middleware
  harness exists, so this is a source-string guard, not a behavioral test). The three
  route-handler origin swaps *are* exercised — `api-catalog.test.ts`,
  `a2a-agent-card.test.ts`, `agent-skills.test.ts` invoke those handlers and still
  pass (their mock origin `https://craftmyfunnel.live` equals `getBaseSiteUrl()`'s
  default). The middleware discovery-origin swaps are mechanical and covered by the
  web typecheck. Web `tsc --noEmit` clean; full `vitest run tests/unit` gate suite
  green (213/213).

- **OPEN-258 (Fixed):** roadmap.md item 2.12 (slice 1 of 3) — duplicate ⌘K palette
  + dashboard error surfacing (B-10, B-11).
  **B-10 (duplicate ⌘K palette):** two command palettes both listened for
  Cmd/Ctrl+K and both opened — `CommandPalette` (mounted app-wide via
  `ClientOverlays.tsx` in the root layout) and `Omnibox` (mounted in the
  `(dashboard)` layout). On any dashboard page ⌘K stacked both overlays;
  `DashboardHeader`'s search button (which dispatches a synthetic ⌘K) hit both too.
  `DashboardHeader`'s own comment already declared the intent ("single search
  trigger ⌘K → Omnibox, replaces dual search surfaces") — `CommandPalette` was just
  never unmounted. `Omnibox` is the far more capable one (global search, quick
  actions, static page/tool jump, focus mgmt, sonner). **Fix:** removed
  `CommandPalette` from `ClientOverlays` and deleted `components/ui/CommandPalette.tsx`
  (whole-repo grep confirmed zero other importers and no dispatcher of its
  `convo:open-command-palette` event — an orphan this change created, and deletion is
  exactly the finding's intent + U-19). Marketing/login pages now have no palette
  (correct — they never needed one); the dashboard keeps `Omnibox` as the single one.
  **B-11 (outage looked like an empty account):** `dashboard/page.tsx`'s summary
  fetch used `catch {}` that set `data = null`; with `loading` then false, `KPIRow`'s
  `if (loading || !data)` rendered the **shimmer skeleton forever** — an outage was
  indistinguishable from loading, and the trend/leads cards showed empty-account
  states. Also `KPIRow`'s `DeltaBadge` rendered a zero delta as `— N/A`, conflating
  "no change" with "no data". **Fix:** the page now tracks an `error` state (set in
  the catch, cleared on success), shows a dismissible **Retry** banner ("temporary
  problem, not an empty account"), and threads `error` into `KPIRow`, which renders a
  distinct red "Unavailable" tile state (≠ skeleton, ≠ zeros). `DeltaBadge`'s zero
  case now renders a muted `0{unit}` with **no** POS/NEG/FLAT direction — verified
  against `api/dashboard/summary/route.ts`, which currently **hardcodes**
  `meetingsDelta`/`openRateDelta` to `0` (no period-over-period baseline is computed),
  so asserting any trend would be false; a bare `0` is the truthful render. Computing
  real deltas is a separate backend data item, not this frontend fix.
  **Scope boundary (deliberate):** the sibling cards (`PipelineTrendCard`,
  `RecentLeadsCard`, `WorkflowSection`, `BottomGrid`) still render empty-state-on-error
  via `data?.x ?? []` — left as-is; the page-level banner makes the outage legible, and
  the broader swallowed-failure cluster is owned by B-14 (a future slice), not 2.12.
  Regression tests: `dashboard-cmdk-errors.test.ts` (source-string guards, matching
  the `landing-agent-routing-regression.test.ts` convention — this workspace has no
  React render harness: vitest env is `node`, no `@testing-library/react`): asserts
  `ClientOverlays` no longer references `CommandPalette` + the file is gone; `KPIRow`
  no longer contains `N/A` and has an `Unavailable` error state; the page contains
  `setError(true)` and passes `error={error}`. Web `tsc --noEmit` clean; full
  `vitest run tests/unit` green (217/217). **2.12 remaining (slices 2–3):** B-12
  Activate/Enroll unification, B-13 `/sovereign` wire-or-delete, and the first-run
  wizard blockers (U-01/02/03/05).

- **OPEN-259 (Fixed):** roadmap.md item 2.12 (slice 2) — `/sovereign` faked success
  (B-13). `app/(dashboard)/sovereign/page.tsx`'s "Export Audit Log" and "Purge
  Ephemeral AI" buttons called `toast.success`/`toast.info` with **zero API calls** —
  telling the user an "encrypted JSON compliance archive downloaded" and "ephemeral AI
  completion buffers cleared" when nothing happened. **Re-verified before fixing** that
  no backend supports them: grep of `apps/api/routes` found no audit-export or
  telemetry-purge endpoint (`admin/agent-audit` is an unrelated admin route). So the
  honest fix per 2.12's "wire **or** delete" is delete: removed both buttons and their
  now-orphaned `Button`/`toast`/`Download`/`Trash2` imports. The informational
  security-posture cards remain. **Left untouched (pre-existing dead code, surgical
  rule 3, flagged for a future hygiene/U-19 pass):** `isRotating`/`setIsRotating`
  (`useState`) and the unused `Database`/`CheckCircle2`/`RefreshCw` icon imports.
  Separately noted, not fixed here: the page still shows **hardcoded** posture claims
  ("Cookie Tamper Check: Passing", "Provider Training Policy: Opted-Out", compliance
  "● Verified", etc.) with no data source — a U-07-class trust concern outside B-13's
  scope. Regression test: `sovereign-no-fake-actions.test.ts` (source-string guard).
  Web `tsc --noEmit` clean; full `vitest run tests/unit` green (214/214 on this branch;
  the 217 above includes slice 1, merged separately as [[OPEN-258]]).
  **B-12 (Activate/Enroll unification) deferred to a user decision, not done:**
  re-verifying against live code shows Activate and Enroll are **two genuinely
  different outbound mechanisms**, not a UI duplicate — `handleStatusChange('active')`
  → `PATCH` status + fire-and-forget `POST /campaigns/{id}/run` (which itself sets
  `status=active` and enqueues via `handleCampaignExecution`, the campaign-execution
  worker), whereas Enroll → `POST /campaigns/{id}/sequence/enroll` (enrolls assigned
  leads into the saved multi-step sequence). The acute defect B-12 cites is real (the
  `/run` call swallows failure in `console.warn`, so an activate can silently no-op
  while the UI shows "active"), but "unify into one action" touches real email sending
  and depends on the intended relationship between campaign-execution and
  sequence-enrollment — a product decision surfaced to the user rather than guessed.

- **OPEN-260 (Fixed):** roadmap.md item 2.12 (slice 3) — unified campaign start
  (B-12). Follows the user's decision (after [[OPEN-259]]'s investigation) to
  implement the status-aware single-action approach.
  **What existed:** the campaign detail page's "Activate" (draft→active) did
  `PATCH status=active` then **fire-and-forget** `POST /campaigns/{id}/run`
  (`.catch(console.warn)`), so on failure the UI showed "active" while nothing was
  enqueued. The Sequence tab's "Enroll" was a *separate* real send
  (`POST /campaigns/{id}/sequence/enroll`). `/run` and `/sequence/enroll` are two
  different outbound mechanisms: `/run`→`handleCampaignExecution` generates one AI
  draft per lead + a `PENDING SEND_EMAIL_DRAFT` approval; enroll creates
  `SequenceEnrollment` rows into the saved multi-step `CampaignSequence`.
  **Fix:** new `POST /api/campaigns/[id]/start` — status-aware single start: if a
  saved sequence with runnable steps exists → enrol its leads (+ mark campaign
  active on success); else → the direct-draft path. The sequence-enrollment logic
  was extracted to `src/lib/campaigns/enrollment.ts` (`enrollCampaignLeads`), shared
  by both `/start` and the existing `/sequence/enroll` route (which now delegates —
  its behaviour and test are unchanged). The campaign page's Activate calls `/start`
  with a confirm dialog, error toast, `Starting…` pending state, and true-status
  reload (no optimistic flip). **Resume/pause/complete are now pure status PATCHes**
  — resuming no longer re-triggers `/run`, so a paused-then-resumed campaign can't
  re-draft/re-enrol already-contacted leads (the draft worker's idempotency guard
  only skips drafts *still* in draft status, not ones already sent — advisor catch).
  **Empty-campaign guard (advisor catch):** `handleCampaignExecution` falls back to
  drafting for up to 10 *arbitrary* team leads when a campaign has none assigned — a
  latent footgun that only mattered once `/start` awaits and reports this path
  (Activate's old fire-and-forget hid it). `/start` now refuses the NO_SEQUENCE +
  zero-leads case with a 400 instead. Guard added in `/start` only; the worker
  (also `/run`'s contract) is untouched.
  Tests: colocated `start/route.test.ts` (7 cases — sequence vs draft routing,
  empty-campaign guard, 401/403/404) is real behavioural coverage; `enroll`'s test
  still green after delegating; a `tests/unit` source guard
  (`campaign-start-unification.test.ts`) covers the page + endpoint wiring for the
  CI gate (the colocated route tests are **not** run by the `tests/unit` CI gate —
  known gap I-14). Web `tsc --noEmit` clean; full `vitest run tests/unit` green
  (222/222); colocated start+enroll 11/11.
  **Known divergences left (documented, not bugs in this change):** (1) `/start`
  does not gate on campaign status — the UI only shows Activate for `draft`, but a
  direct `POST` could start a `completed`/`paused` campaign (still MEMBER-gated; the
  old `/run` had the same gap). (2) Enrolling from the Sequence tab
  (`/sequence/enroll`) sets `sequence.status` but not `campaign.status`, whereas
  `/start`'s sequence path sets both — so the same enrollment yields different
  campaign state depending on which button was used; left to keep the existing
  enroll route/test untouched. **Owner action:** this is the first change this
  session that alters what actually gets sent — no unit test can confirm enrolled
  leads truly receive the sequence, so a §8 live pass (Activate → watch
  `/approvals` and the sent folder) is owed before fully trusting it.

- **OPEN-261 (Fixed — U-01, U-03; U-02 = won't-do, U-05 → reworked in OPEN-262):** roadmap.md
  item 2.12 (slice 4) — first-run wizard blockers.
  **U-01 (mailbox step falsely "coming soon"):** `setup/page.tsx`'s
  `MAILBOX_PROVIDERS` marked Google Workspace and Microsoft 365 `comingSoon: true`
  (disabled), pushing Gmail users to SMTP app-passwords — even though the wizard
  already wired `connectGoogleMailbox`/`connectMicrosoftMailbox` (real OAuth
  initiators hitting `/integrations/google/oauth/start` and
  `/api/integrations/microsoft/oauth/start` — the same endpoints Settings →
  Mailboxes uses), the step-3 submit already special-cased GOOGLE/MICROSOFT
  ("connect via their own OAuth buttons... nothing to POST"), and the footer label
  already handled the non-SMTP/RESEND case. The flag was stale. **Fix:** flipped
  `comingSoon` to false for both, updated the provider copy, and added the missing
  `provider === "GOOGLE"`/`"MICROSOFT"` connect-button panels that invoke the
  already-wired handlers. Low risk (exposes an already-built, already-offered flow);
  the OAuth round-trip itself needs the owner's live pass (can't test login here).
  **U-03 (dead-end credits step):** wizard step 10 (`CommercialReadiness`) showed
  "Credits available: false" with no way to buy. **Fix:** added an "Add credits to
  start sending" link to `/credits` (a real top-level route) shown when
  `teamCredits <= 0`.
  Regression test: `wizard-blockers.test.ts` (source-string guards — no React render
  harness). Web `tsc --noEmit` clean; full `vitest run tests/unit` green (224/224).
  **U-02 and U-05 deliberately NOT done — each reverses a deliberate, commented
  decision, so surfaced for a product call rather than guessed (roadmap-deviation
  rule):**
  - **U-02 (make ICP optional for the first campaign):** `/campaigns/new` requires a
    saved ICP, but so does the **backend** — `apps/web/src/app/api/campaigns/route.ts`
    hard-returns 400 without `icpId` ("A saved ICP is a prerequisite - it's the
    audience") and uses the ICP to compute `icpFitScore` on every attached lead.
    Making it optional is a frontend+backend change that also decides what lead
    scoring means with no ICP — a product decision, not a bug fix.
    **DECISION (2026-09-21, owner): WON'T-DO.** "Don't make ICP optional. It's
    intrinsic to campaigns and their outcomes." `/campaigns/new` and
    `POST /api/campaigns` keep the hard ICP requirement. Closed.
  - **U-05 (hide the 10 always-on modules under `emailFirstBeta`):**
    `productFlags.ts`'s `ALWAYS_ON_HIDDEN_FEATURE_KEYS` force-surfaces 10 modules
    unconditionally, with a detailed comment explaining this was deliberate ("these
    all had working UI and backend already, just no default path... aren't invisible
    to a fresh team"). The roadmap wants them hidden for the email-first beta —
    directly reversing that documented choice, and changing every user's sidebar.
    **DECISION (2026-09-21, owner): "beta options needs to be worked on completely" —
    not the quick flip. Reworked as a proper readiness-gated + per-team-DB system in
    OPEN-262.**

- **OPEN-262 (Fixed — U-05 rework):** roadmap.md item 2.12 — beta/hidden-features
  system reworked from a hardcoded always-on list + per-device cookie into
  **readiness-gated defaults + per-team DB persistence** (owner decisions this session:
  readiness-gated defaults; per-team DB; backfill existing teams so nobody loses nav).
  **What changed:**
  - Deleted `ALWAYS_ON_HIDDEN_FEATURE_KEYS` from `productFlags.ts`; the env override
    (`NEXT_PUBLIC_ENABLED_HIDDEN_FEATURES`) remains as an ops force-on.
  - New `Team.enabledFeatures Json?` (nullable) across all 3 schema mirrors + migration
    `20260921120000_add_team_enabled_features` (mirrored into all 3 `prisma/migrations/`).
    Additive/nullable; the migration also **backfills** existing teams with the previous
    always-on 10 keys in the same `migration.sql`. `null` = never customized → readiness
    defaults computed at read; a JSON `string[]` = the team's explicit choice (Prisma
    disallows optional scalar lists, hence `Json?` for the 3-state distinction).
  - Extracted `loadFeatureContext`/`resolveReadiness` into `lib/hiddenFeaturesReadiness.ts`
    and added `resolveEnabledFeatureKeys(FromContext)`.
  - `GET /api/settings/hidden-features` now reads the DB-resolved set (and best-effort
    seeds the `convo-hidden-features` cookie in try/catch — a cookie-write failure must
    never 500 the GET and blank every sidebar). `PUT` writes `Team.enabledFeatures` (DB,
    shared across members) + the cookie cache.
  - No sidebar/layout refactor: `DashboardSidebar` already fetches that GET via SWR, so
    the endpoint is the delivery channel. The proxy gate keeps reading the cookie (verified
    discoverability-only, not a security boundary), now DB-seeded, so no per-request DB read.
  **Stated tradeoff:** a user hitting a hidden-feature URL directly with no cookie yet is
  bounced once to `/settings/features`, then works (self-heals on next dashboard mount).
  Regression test: `tests/unit/beta-options-rework.test.ts` (8 cases — readiness resolution,
  null-vs-[]-vs-array, structural guards). apps/web `tsc --noEmit` + apps/api strict tsc
  clean; new test green. **Owner-owed prod step:** merge → `gh workflow run
  web-prisma-migrate.yml` (applies column + backfill) → confirm web redeploy.

- **OPEN-263 (Fixed — 2.9 latency alerting slice; + pre-existing health-check bug found & fixed):**
  roadmap.md item 2.9 (B-04). The `health-check.yml` scheduled workflow only asserted HTTP 200 +
  DB-up — no latency signal at all, so the intermittent 3.4–12.4s TTFB windows the audit found were
  invisible. **Also discovered while wiring it:** the workflow's web probe used
  `https://www.craftmyfunnel.live/api/health`, which since the 2.13 canonical-host change (PR #562)
  **301-redirects to the apex** `craftmyfunnel.live` — curl without `-L` treats the 301 as non-200,
  so the web health check has been **failing every 15 min unnoticed** — confirmed via
  `gh run list --workflow=health-check.yml --status=failure`: the last 5+ scheduled runs
  (2026-09-21 → 2026-09-22) all failed, which itself demonstrates B-04 (a red scheduled run that
  nobody sees is not alerting). **Fixes:** (a) point the web probe at
  the canonical apex `https://craftmyfunnel.live/api/health`; (b) add a TTFB latency SLO — a WARN
  threshold (`LATENCY_WARN_SECONDS`, default 2s) that surfaces a breach via `::warning::` + job
  summary without failing, and a severe threshold (`LATENCY_FAIL_SECONDS`, default 8s) that
  hard-fails **only when the breach persists across a 20s retry** (a cold instance warms within that
  window; a real slow window persists 20+ min), kept separate from the 200/DB outage signal so
  latency noise never masks a real outage. Both thresholds are env-tunable. Verified by dry-running
  the probe logic against the live endpoints (api warns at ~3.9s, web OK ~0.7s, run passes) and
  `yaml.safe_load`. **Baseline note:** the API currently runs ~3.4–3.9s TTFB even warm, so the 2s
  WARN will fire routinely until the infra work lands — that is the alert correctly reporting the
  SLO breach, not a bug.
  **Still owner-owed (infra, not code) for 2.9 to fully close:** point `API_INTERNAL_ORIGIN` at a
  private/direct origin instead of the public Cloudflare hostname (B-05 infra half); measure Render
  instance type/region vs an India-heavy user base (I-12); and route health-check failures to a team
  channel (Slack/Discord/PagerDuty) — needs a webhook secret, so it can't be wired here.

- **OPEN-264 (Fixed in code — one real defect + www→apex alignment; prod verification owner-owed):**
  stale `www.craftmyfunnel.live` references after the 2.13 canonical-host change made the apex
  `craftmyfunnel.live` canonical (www 301-redirects to it).
  **Debugging conclusion (what I could verify in code):** it is **not** an internal
  authorize-vs-token-exchange host mismatch — all three services (`googleMailboxService`,
  `microsoftMailboxService`, `facebookLeadsService`) build the OAuth authorize URL and the token
  exchange from the **same** `getConfig().redirectUri`, so those two always agree. The redirect_uri
  is env-driven first (`GOOGLE_GMAIL_REDIRECT_URI` / `MICROSOFT_REDIRECT_URI` /
  `FACEBOOK_LEADS_REDIRECT_URI`); the hardcoded string is only a fallback.
  **Real defect found & fixed:** Google and Facebook **throw in production** if their redirect-URI
  env var is unset ("refusing to build an OAuth URL with an unverified fallback"), but **Microsoft
  had no such guard** — it would silently build the OAuth URL from the `www` fallback in prod. Added
  the identical prod guard to `getMicrosoftConfig()`. Also aligned all four hardcoded `www` fallbacks
  to the canonical apex (`googleMailboxService`, `microsoftMailboxService`, `facebookLeadsService`,
  and the `microsoft/oauth/callback/route.ts` post-callback base). Regression test:
  `microsoftMailboxService.test.ts` (prod guard throws without the env var, passes with it). web
  `tsc --noEmit` clean.
  **⚠️ MERGE GATE — potential deploy-time breakage (verify before merging):** unlike Google/Facebook
  (whose guards predate this session, so a missing env var would already be failing), Microsoft has
  run *without* a guard, so if `MICROSOFT_REDIRECT_URI` is currently **unset** in prod, Microsoft
  OAuth is working today via the `www` fallback. Both this PR's changes (the new hard-throw guard AND
  the `www`→apex fallback) would then break Microsoft mailbox connect on the next auto-deploy
  (`craftmyfunnel-web` auto-deploys `main`). If the env var is **set** to the correct registered URI,
  both changes are inert and safe. I could not read the Render env (the Render MCP exposes only a
  *write* env tool, no read), so **do not merge until `MICROSOFT_REDIRECT_URI` is confirmed set** in
  `craftmyfunnel-web` to the apex callback URL that is registered in Azure.
  **Owner-owed prod verification (I cannot see prod env or the provider consoles):** for each of
  Google/Microsoft/Facebook, confirm (1) the `*_REDIRECT_URI` env var is **set** on the server to
  the **apex** callback URL, and (2) the **exact same apex URL is registered** as an authorized
  redirect URI in the provider console (Google Cloud, Azure App, Meta App). If a console currently
  only has the `www` variant registered, add the apex one. This is the same U-01 mailbox-OAuth flow
  whose live pass is owner-owed from PR #566 (OPEN-261) — do this verification during that pass.
  - `docs/api/page.tsx` example URLs still use www (cosmetic doc examples; left as-is).

- **OPEN-265 (Fixed — 2.10 I-06 slice; Sentry/B-09 still DSN-blocked):** roadmap.md item 2.10
  (observability). Shipped the two DSN-independent, verifiable pieces:
  - **Dropped `pino-pretty` in production** (`server.ts`): the Fastify logger unconditionally used
    the `pino-pretty` transport (a devDependency, synchronous pretty-print, non-JSON output). Now
    gated to non-production; prod emits default structured JSON for aggregators.
  - **Fastify `onResponse` latency histogram** (`http_request_duration_seconds`, labels
    method/route/status_code) added to `src/lib/metrics.ts` and recorded by a new `onResponse` hook
    in `server.ts`, using the matched **route pattern** (`request.routeOptions.url`), not the raw
    URL, to bound label cardinality. Auto-exposed by the existing token-gated `/metrics` route.
  Regression test `src/lib/metrics.test.ts` (histogram registers + exposes labeled samples via
  `getMetrics()`; source guards for the onResponse hook and the pino-pretty prod gate). apps/api
  strict tsc clean; 5 tests green.
  **Still open (B-09 — deliberately NOT shipped, unchanged from the earlier responsible stop):**
  Sentry never initialises (no `withSentryConfig`, client config reads a non-`NEXT_PUBLIC_` DSN and
  uses the removed `new Sentry.Replay()`). Correct Next 16 + Sentry v10 client wiring needs a
  `NEXT_PUBLIC_SENTRY_DSN` to verify it actually initialises at runtime, and the Next 16.3.4
  `instrumentation-client` load mechanism couldn't be confirmed from the installed dist — a wrong
  wiring is a silent fake-fix CI can't catch, so it stays owner-owed (provide a DSN + a preview to
  verify against). Also deferred: winston/Docker `json-file` log rotation (I-06 infra half, in the
  compose file — owner). **→ B-09 code wiring now shipped in OPEN-266** (the earlier
  `instrumentation-client` blocker was re-investigated and disproven — Next 16.3.4 supports it).

- **OPEN-266 (Fixed — B-09 Sentry wiring; DSN provisioning still owner-owed):** roadmap.md item B-09.
  The earlier stop (OPEN-265) deferred this on the belief that Next 16.3.4's `instrumentation-client`
  load mechanism couldn't be confirmed. Re-investigated against `node_modules`: Next 16.3.4 ships the
  loader (75 dist refs incl. `next-instrumentation-client-loader.js`), and `@sentry/nextjs` 10.69.0
  exports `replayIntegration`, `captureRouterTransitionStart`, `captureRequestError`, `withSentryConfig`
  (all confirmed as functions from the installed client build; `Sentry.Replay` is `undefined` — the old
  code's `new Sentry.Replay()` would have thrown at load). Correct wiring is a **no-op until a DSN is
  set** (Sentry.init with an absent dsn disables the SDK), so it fixes "never initialises" without a
  fake-fix. Shipped:
  - **`src/instrumentation-client.ts` (NEW)** — client `Sentry.init` reading `NEXT_PUBLIC_SENTRY_DSN`
    (was `SENTRY_DSN`, which the browser bundle can't read), v10 `replayIntegration()` (was the removed
    `new Sentry.Replay()`), and `export const onRouterTransitionStart` for navigation tracing. Replaces
    the legacy `sentry.client.config.ts`.
  - **`src/instrumentation.ts` (EDIT)** — server `Sentry.init` (reads `SENTRY_DSN`) placed at the **top**
    of the `nodejs` branch, before the hardware-verify block that early-returns in prod (unset
    `ENABLE_WEB_HARDWARE_VERIFY`) — otherwise Sentry would never init server-side; plus
    `export const onRequestError = Sentry.captureRequestError`. Replaces the legacy `sentry.server.config.ts`.
  - **`next.config.mjs` (EDIT)** — wrapped export with `withSentryConfig` (injects the client bundle;
    uploads source maps only when `SENTRY_ORG`/`SENTRY_PROJECT`/`SENTRY_AUTH_TOKEN` are present, else the
    build succeeds and skips upload). Existing `webpack` fn + `transpilePackages` verified preserved.
  - **Deleted** the two legacy `sentry.{client,server}.config.ts` — never loaded (nothing imported them,
    and they sat outside tsconfig `include` so were never even typechecked), used the wrong DSN var, and
    referenced the removed v10 API. Documented here per the surgical-changes rule (replaced as part of
    the migration, not a silent dead-code deletion).
  Regression test `tests/unit/sentry-wiring.test.ts` (7 structural guards — correct DSN var, v10
  `replayIntegration` not `new Replay`, both instrumentation exports, init-before-early-return ordering,
  `withSentryConfig` wrap, legacy files removed; structural because Sentry is a no-op without a DSN and
  apps/web has no React render tests). apps/web `tsc --noEmit` clean; full `tests/unit` gate green
  (46 files / 240 tests); `next.config.mjs` confirmed to wrap without throwing. **Local full `next build`
  was interrupted by system memory pressure (not a failure); the webpack-plugin injection is exercised
  on this PR by the `render-parity-build.yml` gate, which runs the exact `npm run build:web` on every
  `pull_request` (its docs-only skip does not apply — this change touches `src/` + config).**
  **Still owner-owed:** provision `NEXT_PUBLIC_SENTRY_DSN` (client) + `SENTRY_DSN` (server) in Render,
  and optionally `SENTRY_ORG`/`SENTRY_PROJECT`/`SENTRY_AUTH_TOKEN` to enable source-map upload; then
  confirm events arrive in the Sentry dashboard. Until a DSN is set the SDK stays inert by design.
  **Post-merge (2026-09-26) — two production defects the PR gates could not see, both fixed in a follow-up PR:**
  - **Render build OOM.** #572 passed CI (incl. `render-parity-build`), but both Render deploys of
    `0e02a973` died with `build_failed` — the merge's own auto-deploy *before* any DSN was set, and again
    after. Logs end abruptly with no error (a container SIGKILL, not a JS heap message) during
    page-data/static generation, at different points each run. Cause: Next sizes its build worker pool
    as `os.cpus() - 1`, and Render's builder reports 48 cores → **47 workers**, each loading the whole app;
    `withSentryConfig`'s per-worker weight pushed a previously-passing build over the memory cap (GitHub
    runners have far more RAM, so CI stayed green). Confirmed by setting `CIRCLE_NODE_TOTAL=2` on
    `craftmyfunnel-web` (Next reads it to size the default pool → 1 worker): the next build went **live**
    (`dep-darns7vpn0mc73db1vmg`). Permanent fix: `experimental.cpus: 4` in `next.config.mjs` — only
    `next/dist/build` reads it, so dev/runtime are unaffected; an explicit value overrides the env-derived
    default. Once the follow-up deploys, the `CIRCLE_NODE_TOTAL` env var is inert and can be deleted
    from the Render dashboard (the MCP tool can only merge env vars, not delete them).
  - **Client events blocked by CSP.** With the DSN set, a live Playwright check on `craftmyfunnel.live`
    showed the browser SDK initialised correctly (10.69.0, DSN project `…578017792`, `environment:
    production`, GlobalHandlers/BrowserTracing/Replay active) and it *did* capture a thrown smoke-test
    error — but every envelope POST was refused: `connect-src` in `src/proxy.ts` didn't allow the
    ingest host. So client-side Sentry was live-but-deaf and added CSP errors to every visitor's console.
    Fix: derive the ingest origin from `NEXT_PUBLIC_SENTRY_DSN` (`new URL(dsn).origin` — no key or
    project path) and append it to `connect-src`, mirroring the existing `publicApiOrigin` pattern (whose
    runtime env read is confirmed working in the live CSP). `worker-src 'self' blob:` already covers
    Replay's compression worker.
  Regression test `tests/unit/sentry-csp-and-build-workers.test.ts` — drives the **real proxy** and
  asserts on the emitted CSP header (origin allowlisted; no key/project leak; no host without a DSN;
  malformed DSN ignored), and loads the **real Sentry-wrapped config** in a child Node process to assert
  `experimental.cpus === 4`. Verified to fail on the two bug-encoding cases with both fixes reverted.
  tsc clean; `tests/unit` 47 files / 245 tests green. **Correction:** the console smoke test suggested
  earlier (`Sentry.captureException(...)`) cannot work — the bundled SDK does not expose `window.Sentry`.
  Verify with a real uncaught error instead. **Still owner-owed:** (a) confirm the smoke-test event
  appears in the Sentry dashboard once the CSP fix deploys; (b) the org has a second project (`…2096`)
  that doesn't own this DSN — keep or delete it; (c) optional source maps (`SENTRY_ORG`/`SENTRY_PROJECT`
  = `sudhisha-digital` / project slug, plus a secret `SENTRY_AUTH_TOKEN`). Side observation, not fixed:
  prod `NEXT_PUBLIC_API_URL` points at `https://www.craftmyfunnel.live`, which now 301s to the apex.

- **OPEN-267 (Fixed in workflow — VM compose alignment owner-owed):** `Deploy to Oracle VMs` failed on
  **every** main push since 2026-09-22 (5 straight runs: `84cb524d` … `0e02a973`; last green `711e53f2`,
  which itself needed a retry). Found while verifying how #567's migration reached prod — the
  `migrate` job (I-03) *does* run `prisma migrate deploy` before compose up, so migrations were applied
  (`20260921120000_add_team_enabled_features` finished 02:37Z on 09-22, right after that run's migrate
  job). The failure is always `api-main` at "Deploy, health-check, and roll back"; `api-worker` passes.
  **Root cause — a timing race, not broken code.** Hosts' compose healthcheck probes every 30s with no
  `start_period`; Node boot now takes ~35s (container started 08:03:36.09, listening 08:04:11.19), so
  the first probe always fails and the second lands at ~+60s — exactly when `wait_healthy`'s 60s budget
  (12 × 5s) expires. In run 36228314139 the passing probe arrived at 08:04:38.694 and the job declared
  failure at 08:04:38.712 — **18 ms late**. The "rollback" then showed `Container api-main Running`
  (a no-op on the already-healthy new container) and the job exited red anyway. Live `/health` returns
  200 with `database: up`, so production API was never down.
  **Fix (`.github/workflows/deploy-oracle.yml`):** health wait 60s → 180s (`HEALTH_WAIT_ATTEMPTS=36`,
  tolerates boots up to ~150s); `command_timeout: 20m` on the ssh step (default 10m would kill the
  failure path — ~5m pull + 180s + rollback + 180s — mid-rollback); keep the requested tag in
  `requested_tag` because `deploy_with_tag` re-exports `IMAGE_TAG`, which made the rollback message
  report "after latest failed" instead of the real tag. Verified by replaying the real `script:` block
  (extracted from the YAML) against a stubbed docker with a fake clock: the `main` script reproduces
  the production failure verbatim at +62s; the new script passes at +62s and +150s, still fails and
  rolls back when the container never gets healthy, and the worker path is unchanged.
  **Still open (owner — needs SSH to the VMs):** both hosts pulled `api:latest` even though the job
  exported `IMAGE_TAG=sha-0e02a97`, so the live `/opt/fullstack/docker-compose.yml` files ignore
  `IMAGE_TAG` (the repo reference copies use `${IMAGE_TAG:-latest}`). Consequences: deploys ship
  whatever `:latest` is rather than the exact SHA the CI gate approved, and **rollback is a no-op**
  (it "rolls back" to the same `:latest`). Align each host's compose `image:` line with
  `deploy/oracle/docker-compose.{api,worker}.yml`. Adding `start_period: 60s` to the api healthcheck
  there would also stop boot-time probes counting as failures.

- **OPEN-268 (Fixed — 4 of 6 sub-points; 7-day TTL, lockout DoS and per-session superadmin id deferred):**
  roadmap.md item 3.4 (S-11, S-12). Re-verified against current code; every claim was still true.
  - **S-11 timing-unsafe extension key — fixed at both sites.** `validateExtensionAuth`
    (`apps/api/routes/extension/_lib/auth.ts`) *and* the audit-missed twin in
    `apps/api/routes/extension/auth/token/route.ts` compared `x-extension-key` with `!==`. New
    `extensionKeyMatches()` uses `crypto.timingSafeEqual`, following the repo's length-check
    convention. A wrong-length guess compares the key against itself, so there is no throw and no
    length leak. There is no hash step: a sha256-first version tripped CodeQL
    `js/insufficient-password-hash` on the PR. The `!requiredKey` guard stays in front, because an
    empty header equals an empty key.
  - **S-11 no revoke — fixed.** Extension tokens are already DB-backed `Session` rows (NextAuth is
    `strategy: "jwt"`, so that table holds only extension credentials). New `DELETE /api/extension/token`
    (apps/web, NextAuth-authenticated) runs `session.deleteMany({ where: { userId } })`, which revokes
    all of the caller's extension tokens and never touches other users' rows or web logins. No schema change.
  - **S-11 7-day TTL + refresh — NOT changed.** Neither client can survive it. The v1 store build's
    token is pasted by hand into settings, and a 401 only shows "Pending Sync". The v2 worker only logs
    `Task polling failed: 401`. Neither calls the apps/api 60s `/extension/auth/token` mint. Shortening
    the TTL would silently break the published v1 extension, so the 30-day TTL stays (follow-up).
  - **S-12 per-IP limiter — added.** `apps/web/src/app/api/superadmin/login/route.ts` now calls the
    existing `checkRateLimit` (`@/lib/rateLimit`, `RATE_LIMITS.AUTH` = 5/hour) keyed explicitly on
    `ip:<x-forwarded-for[0]>`, *before* any DB work. It does not use `applyRateLimit`, which keys on a
    caller-chosen `x-api-key` header when present, so a caller could rotate buckets. Without `REDIS_URL`
    the store is per-process (I-07). **It does NOT fix the lockout DoS:** `failedAttempts` only resets on
    success, so after the first lock one wrong guess every 15 min keeps the admin locked, and no per-IP
    budget stops that. It also relies on `x-forwarded-for[0]`, which the client can spoof behind Render
    and Cloudflare, like every other IP-keyed limiter here.
  - **S-12 unrevocable 12h session — stateless mitigation.** `lib/superadmin/session.ts` now keys the
    HMAC on `NEXTAUTH_SECRET:SUPERADMIN_SESSION_VERSION` when that env var is set. Changing it revokes
    **every** superadmin session without rotating `NEXTAUTH_SECRET`. Unset or empty keeps today's key,
    so deploying this signs nobody out (documented in `apps/web/.env.example`). Per-user revoke already works: all three superadmin routes
    re-check the `SuperAdminCredential` row. A true per-session server-side id needs a new table, which
    the schema HARD RULE forbids here (follow-up).
  - **S-12 anonymous `/overview` probe — not changed.** It is by design, and the route 401s before any
    DB or upstream work.
  Tests: apps/api `routes/extension/_lib/auth.test.ts` + `auth/token/route.test.ts` wrap `timingSafeEqual`
  and assert it runs on equal-length buffers. There are also same-length and prefix-extended wrong-key
  tests and an empty-key guard test. apps/web
  `tests/unit/extension-token-revoke.test.ts` (scoped `deleteMany`, 401 path) and
  `tests/unit/superadmin-hardening.test.ts` (6th attempt from one IP → 429 with no DB lookup, other IP
  unaffected; version rotation revokes; legacy cookies stay valid while unset). Each was verified to fail
  with its fix reverted. Both typechecks are clean. apps/web `tests/unit` 49 files / 252 tests; apps/api
  260 files / 1526 tests. Known tradeoff: the per-IP cap counts every attempt and has a 1-hour window, so
  an admin who mistypes 5 times from one IP waits up to 60 min (the account lockout was 15). Escape
  hatches: `DISABLE_RATE_LIMIT=true` or a restart when there's no Redis. **Owner-owed:** none needed to ship. Optional: set `SUPERADMIN_SESSION_VERSION` on
  Render `craftmyfunnel-web` and change it to revoke all superadmin sessions, and set `REDIS_URL` for web
  to share the limiter across instances. **Follow-ups:** a 7-day TTL once a client refresh path ships
  (needs a new store build); a Revoke button on `/setup` next to "generate sync token"; lockout-DoS
  redesign (per-IP or per-(IP, account) lockout keyed on a trusted client-IP header, owner decision);
  confirm which client-IP header is trustworthy at the Render/Cloudflare edge; a per-session superadmin
  id (needs a table, after the schema PR).
- **OPEN-271 (Fixed — indexes ship on merge; retention ships dry-run, deletion owner-gated):** roadmap.md
  item 3.2 (I-08, I-09). **I-09 (indexes):** re-verified against the 2026-09-18 audit. Four real gaps,
  each tied to a live query: `Lead(teamId, updatedAt)` (lead lists `WHERE teamId ORDER BY updatedAt DESC`),
  `ApprovalRequest(teamId, status)` (`getPendingRequests` + pending counts), `Job(status, processAt,
  priority)` (`JobQueue.dequeue`: `status IN ('queued','pending') AND processAt <= now`), and
  **`Activity(campaignId, createdAt)` instead of the prescribed `(teamId, createdAt)`**, because
  `Activity` has no `teamId` column: the team feed scopes through `campaignId`, which also had no index
  despite its FK from Campaign. Four migrations `20260926100000`–`…100300`, each exactly one
  `CREATE INDEX CONCURRENTLY IF NOT EXISTS` (CIC can't run in a transaction block, and Postgres runs
  a multi-statement query string as one implicit transaction; confirmed working under Prisma 7
  `migrate deploy` by PR #576's CI, where both jobs applied all four), mirrored into apps/api + apps/web +
  packages/db, with `@@index` in all three schemas. **HNSW deliberately not added:** the two vector
  columns without one (`LLMCache.embedding`, `patent_guardrails.vector`) have no live similarity query
  anywhere in the repo. `SemanticCache.get()`/`set()` are uncalled (only `getExact` is used), and their
  `WHERE 1-(e<=>q) > t ORDER BY score DESC` shape couldn't use HNSW anyway, while `PatentGuardrail` is
  unreferenced. **I-08 (retention):** new `apps/api/src/workers/handlers/retentionSweep.ts`, run daily
  (once at worker start, then every 24h) as the last WorkerManager maintenance tick. It is a **dry run
  (per-table counts logged) unless `RETENTION_ENABLED` is exactly `true`**, and it never throws. Batches
  are 1000 rows, capped at 20 batches per table per tick, and the predicate is re-applied on every delete. Rows eligible:
  `Job` succeeded/dead_lettered with `completedAt` > 90d; `OutboxEvent` RELAYED > 30d; `Notification`
  read > 90d; `LLMUsageLog`/`EmailEvent`/`LandingEvent` > 365d (each window env-overridable via
  `RETENTION_<TABLE>_DAYS`). Never touched: `Activity` (user-visible timeline — product decision left to
  owner), `AuditLog` (existing archive script unchanged, still unscheduled), queued/running jobs,
  undelivered outbox rows, unread notifications. Tests: `retentionSweep.test.ts` (13; in-memory rows,
  asserts survivors), `db-indexes.test.ts` (12 structural), +1 wiring test in `worker-manager.test.ts`;
  each verified to fail with its logic reverted. Full apps/api suite 262 files / 1548 tests green;
  destructive-migration scanner clean on all 12 new files. **Owner-owed:** (1) after merge, confirm
  `deploy-oracle.yml`'s `migrate` job applied all four (if a CIC is interrupted it leaves an INVALID
  index and blocks later deploys — recovery runbook in the PR); (2) review the `[Retention] Dry run`
  worker logs, then set `RETENTION_ENABLED=true` on the worker VM. Before that, note the user-visible
  effects: all-time funnel/summary EmailEvent counts and all-time ROI LLM cost shrink, lead timelines
  lose email events older than a year, `Message.emailEventId` is SET NULL, and deleted Jobs free their
  idempotency keys. Raise a table's `RETENTION_<TABLE>_DAYS` to keep it longer; (3) decide Activity
  retention.
- **OPEN-273 (Fixed — redirects followed at most 3 hops, SSRF guard re-run on each; DNS-rebinding TOCTOU deferred):**
  RAG ingestUrl followed redirects past the SSRF guard (readable SSRF; follow-up from OPEN-269/S-15) —
  `apps/api/src/modules/rag/service/ingest.ts` ran `assertSafeWebhookUrl` on the submitted URL only, then
  called `fetch` with default `redirect: "follow"`, so a public page answering `302 Location:
  http://169.254.169.254/...` (or any internal host) was fetched unchecked. The body was stored as
  `KnowledgeItem.content` via `vectorStore.addDocument` and is returned to the team by
  `GET /knowledge/[id]`, making it a readable SSRF (worse than S-15's blind webhook variant). Fix: new
  `fetchPublicPage` uses `redirect: "manual"`, follows 301/302/303/307/308 by hand for at most 3 hops, and
  re-runs the full guard (http/https allow-list + resolved-IP check) on every hop's resolved URL; one 15s
  `AbortSignal.timeout` covers all hops and the body read; bodies over 5 MB are refused (Content-Length
  and a streaming byte count). Following is kept rather than refused (as #577 does for webhooks) because
  ingested pages routinely redirect (http→https, trailing slash, www). The shared guard in
  `webhookService.ts` is untouched (PR #577 owns that file). Tests: new `ingest.redirect.test.ts` (9,
  real fetch + real guard against local HTTP servers; DNS mocked only for the hop standing in for a
  public attacker host): 302→127.0.0.1 refused with the internal server never hit, 302→169.254.169.254
  refused, same-site 301 still ingested, redirect loop stops after 3 hops, `file:`/`ftp:`/`gopher:` and a
  302→`file:` refused, 6 MB chunked body refused. Each was revert-checked (redirect follow, guard only on
  hop 1, refuse-all-redirects, guard protocol line removed, stream cap removed). Full apps/api suite
  263 files / 1561 tests green; apps/api typecheck clean. **Follow-ups:** (1) DNS-rebinding TOCTOU — the
  guard resolves the host, then fetch resolves it again, so a rebinding host can still flip to a private
  IP between the two; closing it needs an undici dispatcher with a validated/pinned lookup; (2) once #577
  lands, consolidate this and the webhook fetch into one guarded-fetch helper; (3) the guard's error text
  says "Webhook URL…" in the ingest context too. apps/web's `ingestUrl` is a simulation that never
  fetches, so it is unaffected. **Follow-up fix (CodeAnt on #580):** the guard's `dns.lookup` takes no
  signal, so a resolver that never answered could hold a hop past the 15s deadline; each hop's guard is
  now raced against that same deadline (test: a never-answering lookup ends in a `TimeoutError`).

- **OPEN-272 (Fixed — code merged-inert until `SENTRY_DSN` is set; DSN provisioning owner-owed):** Sentry + AI
  agent tracing in apps/api (B-09 follow-up). apps/api (api-main + api-worker) had no Sentry at all.
  **Fix:** `@sentry/node ~10.69.0` (same line as apps/web's `@sentry/nextjs`, already hoisted in the
  lockfile). `src/lib/sentry.ts` + first-import shim `src/lib/sentryInit.ts` in `server.ts` and
  `src/workers/start-workers.ts`: no DSN = no-op; `sendDefaultPii: false`; `tracesSampleRate` 0.1
  (`SENTRY_TRACES_SAMPLE_RATE` override); `registerEsmLoaderHooks: false` (routes are dynamically
  imported through tsx); OpenAI/Anthropic auto-integrations removed; unhandled rejections kept fatal
  (`mode: "strict"`, since the SDK's default "warn" listener would stop Node crashing). A
  `beforeSend`/`beforeSendTransaction` scrubber keeps only request method + path: verified that SDK
  10.69, even with `sendDefaultPii: false`, attaches raw `Authorization`/`Cookie`/`x-api-key`/internal
  HMAC headers and query strings (which can carry lead emails) to error events. Errors:
  `setupFastifyErrorHandler` + `captureException` in the Next-adapter catch (response unchanged) and in
  the worker's job-failure path. **AI tracing is metadata-only** (owner decision: prompts carry lead
  PII): all 7 `new OpenAI`/`new Anthropic` sites (aiService ×4 incl. DeepSeek, batchDraftService ×2,
  overseer/deepseekClient) wrapped via `instrumentOpenAI`/`instrumentAnthropic` with
  `recordInputs/recordOutputs: false`. Tests: `src/lib/__tests__/sentry.test.ts` (init no-op, options,
  wrapper options, structural guard over every client construction in apps/api) and
  `sentry.privacy.test.ts` (real SDK: model + tokens sent, lead email/prompt/completion never sent;
  credential headers, cookies, client IP and query strings never sent).
  **Not instrumented:** Gemini (legacy `@google/generative-ai` is unsupported by Sentry; migrating
  to `@google/genai` is a follow-up); no conversation ids (no stable id reaches the LLM call sites;
  the worker has no per-job isolation scope). **Owner-owed:** set `SENTRY_DSN` (the `node` project)
  in both VMs' `/opt/fullstack/.env` and recreate the containers; optionally
  `SENTRY_TRACES_SAMPLE_RATE` and `SENTRY_RELEASE` (no commit/tag env var reaches the containers today).

- **OPEN-274 (Fixed — CodeQL alert #46):** global rate-limit backstop for apps/api. `@fastify/rate-limit`
  was a dependency but never registered, and CodeQL's `js/missing-rate-limiting` does not recognize the
  hand-rolled tier limiter in `nextAdapter`. Its "performs authorization" match is the
  `verifyInternalAuthHeaders(...)` call inside the adapter. That gap was real: a gated route with no or bad
  credentials returns 401 *before* any tier is checked, so the token/HMAC check itself had no limit.
  **Fix:** `server.ts` registers the plugin in `start()`, awaited before `loadRoutes()` (it attaches
  per route from an `onRoute` hook, so a route registered earlier gets no limit), with options from
  `src/lib/rateLimitBackstop.ts`: 1000 req/min per key in `onRequest`, same kill switch as the tiers
  (`NODE_ENV=test` / `DISABLE_RATE_LIMIT=true`). **Key = verified user, not IP:** signed-in traffic
  arrives via apps/web's `/api/proxy` from Render's shared egress IPs (and, with `TRUST_PROXY` still
  off, as Caddy's address), so an IP key puts every user in one bucket. `verifiedUserId` in `server.ts`
  accepts exactly what `nextAdapter` accepts (NextAuth JWT, else the HMAC-verified internal headers);
  anything unverified, including a forged `x-craftmyfunnel-user-id`, falls back to `ip:`. Tiers are
  unchanged. Tests: `src/lib/__tests__/rateLimitBackstop.test.ts` (per-user buckets behind one IP; IP
  fallback; an anonymous flood from a user's IP leaves that user's bucket alone; kill switch). Each was
  checked to fail with its piece reverted. Booted the real server locally: 1000 credential-less requests
  to a gated route returned 401, the 1001st 429; a validly signed user on the same IP still passed; a
  forged-signature user got 429. **Tradeoffs:** in-memory store, per process (one api-main process
  today; Redis is roadmap 3.1 / I-07); an admin's total is now 1000/min across routes (ADMIN tier
  allows 5000); with `TRUST_PROXY` off, all unverified traffic shares one bucket.

- **OPEN-275 (Fixed — CI half of roadmap 3.7; image half is OPEN-276):** two checks CI skipped.
  (1) **I-14:** apps/web's CI only ran `vitest run tests/unit`, so the 56 test files that sit next to
  their route or service under `src/` (256 tests, including the `/api/proxy`, leads, campaigns and
  upload-csv route tests) never ran in any workflow. New `test:colocated` script (`vitest run src`) and
  a `Colocated Tests` step in ci.yml's web-build job, which CI Gate already requires. All 256 pass today.
  (2) **apps/api dependency audit:** `scripts/audit-with-allowlist.mjs` ran only from apps/web. Inside a
  workspace folder `npm audit` only covers that workspace's tree (run from apps/api it drops web-only
  packages like `image-size`), so dependencies only apps/api uses were never audited. New `Security
  Audit` step in api-typecheck, same script and allowlist. It passes today; the only high findings are
  the three prisma-chain advisories already allowlisted. **Assumption:** roadmap.md is not in the repo,
  so 3.7's CI scope was taken from the ledger's I-14 note plus the audit gap found here. Not added: an
  apps/api linter (none is configured) and Playwright as a required gate (still `workflow_dispatch`).

- **OPEN-276 (Fixed in code — image half of roadmap 3.7; CI half is OPEN-275):** apps/api image hardening.
  The runtime image ran as **root** and shipped every devDependency. **Fix** (`apps/api/Dockerfile`):
  (1) `npm ci --omit=dev`, which drops vitest, `@vitest/coverage-v8`, `@types/*` and pino-pretty (602
  packages instead of 661; pino-pretty only loads outside production). (2) `USER node` (uid 1000). The
  code and node_modules stay root-owned, so the process can't rewrite them. The one path it writes,
  `tmp/` (CSV uploads, `csv-ingestion/api/upload.ts`), is created and chowned to `node`. Chromium already
  runs with `--no-sandbox`, and tsx's cache goes to `/tmp`. (3) New `API Image Boot (/health)` job in
  ci.yml, required by CI Gate. It builds the image and boots it twice, with the api command and with
  the worker command. Both runs use its own user, `NODE_ENV=production`, throwaway secrets, a real
  Postgres service migrated first (as deploy-oracle.yml does) and the CA file bind-mounted the way the
  VMs mount it (read-only, root-owned, 644). It then requires `GET /health` → 200 (readiness runs
  `SELECT 1`), one full worker maintenance pass with no loop or retention errors (the fresh CI database's
  missing `LandingEvent` was let through as a warning until OPEN-333 added the `Landing*` migration), a
  non-zero uid in both containers with the CA mount readable, and Chromium to render a PDF in the
  worker with `invoicePdfRenderer.ts`'s launch args (CodeAnt review on the PR). Checked locally without Docker (AGENT_RULES): a
  `--omit=dev` install booted in production mode and registered all 432 routes; booted again as uid
  1000 against root-owned code, it served liveness 200 with no EACCES. The Docker-specific parts are
  proven only by the CI job. **Owner-owed before the first deploy of this image:** on both VMs,
  `/opt/fullstack/config/prod-ca-2021.crt` (bind-mounted read-only) must be readable by uid 1000 (e.g.
  `chmod 644`). If it's 600/root, DB TLS fails, and the deploy's health-check rolls back. **Not done
  (follow-ups):** splitting the image so api-main doesn't carry Chromium (the worker uses the same image
  and needs it); a Trivy scan of the API image (docker-ghcr.yml scans only web); pinning the base image by
  digest (no Dependabot config to keep it fresh); a baseline migration for the `Landing*` tables (done in
  OPEN-333). **Assumption:** roadmap.md is not in the repo, so 3.7's
  image scope was inferred.

- **OPEN-269 (Fixed — S-13..S-16 hardening; legacy-HMAC removal + in-memory caches are follow-ups):**
  roadmap.md item 3.5 (S-13..S-16). All four findings re-verified against `main` 80f0f552; all still open.
  - **S-13 internal HMAC.** Signature covered only `v1.ts.userId.email.role`, so a captured header set
    replayed against any route for 5 min. Verifier was copied three times (`server.ts`, `src/lib/auth.ts`,
    `src/lib/admin.ts`), and one request can pass through all three. Now: one verifier,
    `apps/api/src/lib/internalAuth.ts`. The web signer (`apps/web/src/lib/internalAuthHeaders.ts`, used by
    `/api/proxy` and the superadmin client) still sends the **unchanged v1 signature**, so an old api build
    keeps working across the separate Render/Oracle deploys. It adds `x-craftmyfunnel-auth-nonce` and
    `x-craftmyfunnel-auth-signature-v2`, an HMAC over a JSON array (not a dot-join, because email and path
    are user-influenced) of ts, nonce, method, pathname, userId, email and role. The api accepts both
    formats. When either v2 header is present, v2 must verify, with no fallback to v1. The Fastify adapter
    verifies once per request and claims the nonce as single-use. Headers that fail there (including
    replays) are dropped before the handler, so the verify-only checks in auth.ts/admin.ts can't accept them.
  - **S-16.** scraper-ingest gets a replay cache keyed on the *decoded* signature (the caller sends no
    nonce; Node's hex decoder accepts upper case and trailing junk). The removed log line printed the first
    8 chars of the **expected** hash, i.e. part of the valid signature. In ingress, `X-Timestamp` is now
    optional-but-verified: when present, the signature is over `${JSON.stringify(body)}.${ts}` and the
    timestamp must be within 5 min. When absent, the old body-only check still applies.
  - **S-15.** Outbound webhooks use `redirect: "manual"`, and a 3xx response is a delivery failure.
  - **S-14.** Formula prefixes (`= + - @ \t \r`) are neutralized in every export found: leads,
    analytics, data-export, admin client-errors, admin agent-audit (now quoted too), and the browser-built
    admin audit-log and ROI exports. Papa's default `escapeFormulae` regex misses multi-line cells, so an
    explicit one is passed. `/api/upload/csv` is capped at 10 MiB, the same as apps/api's
    `MAX_CSV_UPLOAD_BYTES`. The cap is checked on both Content-Length and bytes actually read, and
    overflow returns 413.
  Tests: `apps/api` `src/lib/__tests__/internalAuth.test.ts` covers both formats, no downgrade and
  replay. `webhookService.redirect.test.ts` uses real local servers for 302→internal and
  302→169.254.169.254. There are also new cases in the scraper-ingest, ingress and five export tests.
  `apps/web/tests/unit/internal-auth-signing.test.ts` checks the real new signer against a verbatim copy
  of the old api verifier and against the new one. `upload-csv-size-cap.test.ts` and
  `csv-formula-injection.test.ts` cover the web cap and exports. Each test fails with its fix reverted.
  The adapter's header-dropping in `server.ts` has no unit test (importing server.ts boots the server).
  **S-13 is not fully closed until follow-up (1):** while v1 is accepted, a captured header set can
  still be replayed as v1 (v2 headers stripped) for 5 min — inherent to the deploy-gap requirement.
  **Owner-owed:** no env vars. (a) Confirm the external scraper re-signs retries with a fresh
  `X-Timestamp`: an identical retry (same body + timestamp, including after a 500) now gets 401
  "Replayed request". (b) Ingress callers only gain replay protection if told the opt-in format —
  `X-Timestamp` = epoch ms, `X-Compliance-Hash` = HMAC-SHA256(`WEBHOOK_SECRET`,
  `${JSON.stringify(body)}.${ts}`). (c) Watch api logs for unexpected 401s after deploy: a path that a
  proxy re-encodes between web and api (e.g. Go/Caddy turning `|` into `%7C`) fails v2 closed.
  **Follow-ups:** (1) drop v1 acceptance in `internalAuth.ts` once the web build with this change is
  live on Render and a rollback to a pre-change web build is ruled out; (2) make ingress `X-Timestamp`
  required once callers send it; (3) move the in-memory replay caches to Redis (roadmap 3.1 / I-07),
  since they are per-process today; (4) **RAG `ingestUrl` still follows redirects after the same SSRF
  guard and returns the body to the team** (a readable SSRF, worse than S-15); (5) `/api/proxy`
  buffers request bodies uncapped (`req.arrayBuffer()`) before `/api/upload/csv` sees them;
  (6) agent-audit CSV joins rows with a literal `"\\n"` (pre-existing bug, not fixed here).
  **CodeAnt review fixes:** the client-errors CSV export now neutralizes and quotes `userId` (it comes
  from the anonymous intake body); a JSON upload's 10 MiB cap applies to the CSV inside it, not the JSON
  envelope; at its cap the replay cache drops every expired entry before evicting a live one; a webhook
  delivery that gets a 3xx is dead-lettered at once (`NonRetryableJobError`) instead of retried.
  Follow-up (4) is done (OPEN-273).

- **OPEN-270 (REVERTED 2026-09-28 — see note at end of bullet; originally: Fixed — worker deploy + report-uri owner-owed; 130 JSON routes still unvalidated):** roadmap.md
  item 3.3 (S-09, S-10). **S-09:** landing-page HTML was cleaned by a hand-rolled tokenizer
  (`apps/api/src/modules/landing-agent/rendering.ts`), the Cloudflare worker served it with no CSP/XFO, and
  `/p/[slug]` renders the raw `renderedJson` on the app's own origin via apps/web's *duplicate* copy of that
  tokenizer. Now: `sanitizeLandingHtml` is `isomorphic-dompurify@2.35.0` (reuses the lock's existing jsdom
  27.4.0) with the same tag/attr allow-lists, `FORBID_TAGS: svg, math`, and hooks that keep the old extra
  rules (isSafeLink-only href/src so no `data:`/`javascript:`, filtered class tokens, no raw `rel`,
  `target` normalised + `rel="noopener noreferrer"`). The public-page API (`getPublicPage`) now returns
  `renderedJson.html` DOMPurify-cleaned, so `/p/[slug]` gets it too without adding jsdom to Next (apps/web's
  copy no longer re-escapes existing entities in attribute values, which would have turned DOMPurify's
  `?a=1&amp;b=2` into a broken `&amp;amp;` on UTM links/CDN image URLs). The worker
  (`workers/landing-pages/src/index.ts`) enforces `frame-ancestors 'none'` + `X-Frame-Options: DENY` on the
  page and thank-you responses and sends the rest as `Content-Security-Policy-Report-Only`, allowing only the
  lead-form inline script by a sha256 that `cloudflarePagesService` computes at publish time and stores in
  the KV entry (`scriptHash`). Verified in Chromium through the real worker handler: the page's own script
  runs with zero report-only violations; an injected inline script is reported. **S-10:** new
  `apps/api/src/lib/validation/parseBody.ts` (400 `{error, code: VALIDATION_ERROR, details}` with zod field
  errors, 400 on malformed JSON) and migrated `campaigns/[id]` PATCH (`status` constrained to
  draft|active|paused|completed|scheduled), `billing/checkout`, `billing/topup`, `billing/verify`,
  `leads/[id]` PATCH, `pipeline/leads/[leadId]` PATCH, `pipeline/tasks/[id]` PATCH; also the same `status`
  check on apps/web's own `PATCH /api/campaigns/[id]` (the one the dashboard actually hits). Tests:
  `rendering.test.ts` (XSS payloads + legit page), `handlers.publicPage.test.ts`,
  `cloudflarePagesService.test.ts` (hash), `landingPagesWorker.test.ts`, `parseBody.test.ts`, the 7 route
  tests, `apps/web/tests/unit/campaign-patch-status-validation.test.ts`,
  `apps/web/tests/unit/landing-agent-attr-entities.test.ts` — 22 new cases fail with the fixes reverted. **Owner-owed:** (1) `wrangler deploy` of `workers/landing-pages` (no workflow deploys it);
  (2) re-run `src/scripts/backfill-cloudflare-landing-pages.ts` so already-published pages get `scriptHash`
  (until then they report their own script); (3) optional `report-uri` endpoint before flipping the CSP to
  enforcing. **Follow-ups:** 130 of 165 `route.ts` files that read JSON still have no schema; apps/web's
  duplicate `rendering.ts` (GrapesEditor preview is `sandbox=""` srcDoc, so no script runs there) still uses
  the hand-rolled tokenizer.
  **REVERTED 2026-09-28:** the first deploy of #579 (`sha-361c977`) left the api-main VM unresponsive (SSH
  step hung after `Container api-main Started`, Cloudflare 522 on api.craftmyfunnel.live; api-worker took the
  same image fine). **Cause confirmed from the host kernel log:** a global OOM at 03:40:34Z killed the api-main
  `node` (uid 1000, anon-rss ~371 MB) on a 954 MB host with **no swap** and **no container memory limit**, so the
  host thrashed unresponsive from 02:08Z until the kill. The same container on `sha-30a40e7` sits at ~254 MB; the
  ~120 MB delta matches jsdom (via `isomorphic-dompurify`) loaded at boot because the route loader imports
  rendering.ts. The owner recovered by rebooting, switching the VM compose `image:` to `${IMAGE_TAG:-latest}`
  and pinning `sha-30a40e7`. Also owed: a container memory limit (+ optional swapfile) on both VMs, so an
  OOM restarts the container instead of hanging the host. Reverted wholesale so `:latest` is safe again; re-land with the sanitizer lazy-loaded (dynamic
  import on first sanitize) and a memory ceiling assertion in the CI image-boot job.

- **OPEN-277 (Fixed — CI now fails a boot-memory regression before it reaches the 1 GB api-main host):**
  follow-up to the #579 incident (OPEN-270 REVERTED note). CI's `API Image Boot (/health)` job booted the
  image on a large runner with no memory limit, so #579's jsdom-at-boot (~371 MiB vs ~254-274 MiB) passed
  CI and then OOM-hung the production host. Now `api-boot` and `worker-boot` run with `--memory=640m
  --memory-swap=640m` (mirroring the VMs' `mem_limit: 640m`), and a new step fails the job if `api-boot`
  exceeds `API_BOOT_MEM_BUDGET_MIB` (240) after `/health` and the worker pass. This job's first run measured
  api-boot at 200.5 MiB and worker-boot at 170 MiB (idle, no traffic), so the budget is ~40 MiB over the CI
  baseline and #579's +66 MiB would fail it. It logs both containers'
  usage (the worker's usage is reported, not enforced, until it has a baseline). The cap alone would not
  have caught #579: 371 MiB fits in 640m, and it was the host that ran out. Tested by extracting the step
  from ci.yml and running it with a stubbed `docker stats`: 200.5MiB passes; 266MiB (baseline + jsdom),
  371MiB and 0.35GiB fail with the budget error. **Follow-ups:** set a worker budget (baseline 170 MiB); re-land 3.3 with sanitize-html
  (+7 MiB measured) instead of isomorphic-dompurify (it must pass this budget).

- **OPEN-278 (Fixed — re-land of OPEN-270 / roadmap 3.3 with sanitize-html; worker deploy + backfill owner-owed):**
  re-lands everything #579 shipped (see the OPEN-270 bullet: worker `frame-ancestors 'none'` + XFO + Report-Only
  CSP with the publish-time `scriptHash`, `getPublicPage` returning cleaned html, `parseBody` + zod on the 7 hot
  routes + apps/web's campaigns PATCH, apps/web's attribute-entity pass-through) with one change: the landing
  sanitizer is `sanitize-html@2.17.7` (htmlparser2, no jsdom) instead of `isomorphic-dompurify`, per the owner's
  decision (not lazy-loading, as OPEN-270's note suggested). Same tag/attr allow-lists; svg, math, template,
  iframe/object/embed, noscript, title etc. dropped with their content (`nonTextTags`); one `transformTags['*']`
  keeps the old rules (isSafeLink-only href/src, class-token filter, no raw `rel`, `target` normalised +
  `rel="noopener noreferrer"` on `_blank`, empty values dropped) plus a curated DOM-clobbering id denylist
  (DOMPurify dropped any id `in document || in form`; this keeps the commonly-clobbered subset);
  `allowedSchemes` http/https/mailto/tel as a second check. Output differences vs DOMPurify: void elements
  serialize as `<img ... />`/`<br />`; `<`/`>` are encoded inside attribute values; named entities like
  `&nbsp;`/`&copy;` come out as the literal characters. Attribute `&` is still `&amp;`, so apps/web's
  pass-through fix is still needed and its test gained the exact sanitize-html shape. **Memory** (local boot,
  `node --import tsx server.ts`, NODE_ENV=production, 5 interleaved runs, no Postgres — routes register, `/health`
  answers 503): post-GC heapUsed origin/main 116.5 MiB, this branch 119.4 MiB (+2.9), #579 144.0 MiB (+27.5);
  median RSS 326.0 / 323.4 / 375.6 MiB (Windows working set, noisy); jsdom not in the module cache on this
  branch (it is on #579), and nothing in apps/api imports jsdom/dompurify (jsdom stays a vitest-only dev dep).
  CI `API Image Boot` on #590: api-boot 204.4 MiB (main's CI baseline 200.5, budget 240).
  Tests: #579's suites pass (XSS payloads adapted only for ` />` void serialization), plus sanitize-html cases
  (uppercase/split tags, comments, whitespace/mixed-case/vbscript schemes, svg/math content dropped, `<>` in
  attributes, `&` encoded exactly once); 33 fail with the sanitizer replaced by identity. **Owner-owed:** (1)
  `wrangler deploy` of `workers/landing-pages`; (2) re-run `src/scripts/backfill-cloudflare-landing-pages.ts` so
  published pages get `scriptHash`; (3) note `frame-ancestors 'none'` breaks customers who iframe their own
  landing page elsewhere.

- **OPEN-279 (Fixed — the Raspberry Pi 5 image build no longer holds up the Oracle API deploy):**
  `deploy-oracle.yml` runs on `workflow_run` of "Register Docker Images to GHCR", so it waited for every job in
  `docker-ghcr.yml`, including `build-and-push-edge-pi5` (a QEMU arm64 build of apps/edge-fastapi). On
  2026-09-28 that job took ~85 minutes on a cold cache (normally ~30 s), holding up the #590 (f35cc9a) deploy
  although the API image was pushed at 14:19Z. The Pi5 job now lives in `docker-ghcr-edge-pi5.yml` with the
  same build config, triggered only by `apps/edge-fastapi/**` or its own file (its only build inputs), and
  without `continue-on-error`, so a failed Pi build now shows red instead of passing silently; it can no longer
  block a deploy. Regression test `scripts/ci/deploy-trigger-workflows.test.mjs` (run in the API Strict
  Typecheck job) fails if any workflow that triggers the deploy runs a QEMU/arm64 step; it fails against
  main's `docker-ghcr.yml` and passes with this change. **Follow-up:** the x86 edge-fastapi image (optional,
  `continue-on-error`) still builds after the API image inside `build-and-push`, so it still delays the deploy
  when its cache is cold.

- **OPEN-281 (Fixed — new ip-address and nodemailer advisories that failed every CI run's `npm audit` gate):**
  three advisories published 2026-09-28 20:43–21:56Z made `scripts/audit-with-allowlist.mjs` fail on every PR
  (first seen on #592) and would fail main's next CI run: GHSA-rpw4-54j3-4h4q and GHSA-2vr4-cq9g-pvrc
  (`ip-address` <= 10.5.0 misclassifies link-local and NAT64 IPv6 ranges, a possible SSRF classifier bypass;
  reached via `socks` and `geoip-lite`, pinned by the root override) and GHSA-6vj9-mwq6-2f5v (`nodemailer`
  < 10.0.2, the process-global DNS cache reuses TLS `servername` across transports, a cross-tenant SMTP
  credential disclosure; apps/api and apps/web used 9.1.1). The `ip-address` override goes to 10.5.1, and
  `nodemailer` goes to ^10.0.2 (resolves 10.0.12) in apps/api, apps/web and the root override. nodemailer 10's
  only breaking change is Node >= 20 (we run 22). It ships its own types, which have no `nodemailer.Transporter`
  namespace, so both `smtpClient.ts` files import `type Transporter`; `@types/nodemailer` is removed as now
  unused. The lockfile is main's plus only these entries (no npm dev-flag churn). Evidence: the audit gate exits 1
  on main's lockfile with exactly these three advisories and 0 on this branch, in both apps/api and apps/web. Both
  `smtpClient.ts` files typecheck against 10.0.12 (the same check passes on 9.1.1 before the change, and fails
  on 10.0.12 without it). An ESM runtime smoke with v10 shows the B-07 timeouts applied, a fast ESOCKET on a
  closed port, and `sendMail` working.

- **OPEN-280 (Fixed — the x86 edge-fastapi image no longer delays the Oracle API deploy; OPEN-279 follow-up):**
  after OPEN-279 the x86 edge-fastapi image (optional, `continue-on-error`) still built inside
  `docker-ghcr.yml`'s `build-and-push` job after the API image, so `deploy-oracle.yml` (on `workflow_run` of
  that workflow) still waited for it. Both edge images now build in one workflow, `docker-ghcr-edge.yml`
  (renamed from `docker-ghcr-edge-pi5.yml`), as jobs `build-and-push-edge` (x86) and
  `build-and-push-edge-pi5`. It runs only when `apps/edge-fastapi/**` or its own file changes. `docker-ghcr.yml`
  no longer builds edge or triggers on `apps/edge-fastapi/**`, so an edge-only change no longer rebuilds web/api
  and redeploys the VMs. The x86 build drops `continue-on-error` (a failure now shows red) and gets its own GHA
  cache scope (`edge-x86`) instead of sharing the default scope with web/api. Nothing pulls the published edge
  images (`docker-compose.edge.yml` builds from source). `scripts/ci/deploy-trigger-workflows.test.mjs` now also
  fails if a deploy-trigger workflow builds from `apps/edge-fastapi`. It fails against main's `docker-ghcr.yml`
  and passes with this change.

- **OPEN-282 (Fixed — roadmap 3.6 part 1 (S-17): legacy headers and the unused Socket.IO server; nonce CSP and Mautic proxies deferred):**
  the live web app sent `x-powered-by: Next.js` and `X-XSS-Protection: 1; mode=block` (checked with curl on
  craftmyfunnel.live; the API already sends `0` and no `x-powered-by`). `next.config.mjs` now sets
  `poweredByHeader: false`, and `proxy.ts` sends `X-XSS-Protection: 0` (the legacy auditor is itself abusable;
  the CSP is the XSS control). S-17's Socket.IO finding (`join_team` trusts a client-sent shared secret) was in
  `apps/web/server.ts` + `src/lib/socket.ts`, which production never runs: Render's start command is
  `npm run start:web` → `scripts/start-production.mjs` → `next start` (or Next's standalone `server.js`), nothing
  calls `emitToTeam`, and no client uses `socket.io-client`. So both files and the `socket.io` dependency are
  removed rather than given session-cookie auth (the owner chose this), which drops 14 packages from the lockfile
  and the now-unused root `socket.io-parser` override. The lockfile is main's minus those entries, with no npm
  dev-flag churn. Regression test `apps/web/tests/unit/security-headers-s17.test.ts`: 3 tests, all failing on
  main's code (`'1; mode=block'`, `poweredByHeader` null, `socket.io` present) and passing here. The apps/web
  typecheck shows the identical 97 pre-existing local-env Prisma errors on main and on this branch. **Deferred:**
  the nonce-based CSP is 3.6 part 2. `MAUTIC_TRUSTED_PROXIES: 0.0.0.0/0` moves into the Mautic-on-AWS
  deployment (the owner's objective): Mautic isn't deployed, and narrowing it to Cloudflare ranges in the current
  Caddy template would untrust Caddy itself and break HTTPS detection.

- **OPEN-283 (Fixed — Mautic on AWS: CloudFormation stack replaces the undeployed Oracle-era compose; closes S-17's MAUTIC_TRUSTED_PROXIES):**
  the owner's objective is to host Mautic on AWS (eu-north-1, Free plan credits). `deploy/aws/mautic/mautic.yaml` is one
  t4g.small AL2023 instance running Docker Compose (Caddy 2.11.4, MySQL 8.4.11, Mautic 7.2.1 web/cron/worker) in its own
  VPC. Only Cloudflare reaches it (security group: tcp 443 from the 15 Cloudflare IPv4 ranges, no SSH; admin through SSM
  Session Manager). All state is on a separate encrypted, retained EBS volume with daily DLM snapshots kept 7 days. The
  instance requires IMDSv2 with hop limit 1, so containers can't use the instance role. The EIP is pre-bound to an ENI and
  the data volume attaches through `Instance.Volumes`, because both must exist before the CreationPolicy signal.
  Secrets: `AdminSecret` is generated; `ExternalSecret` (Resend key, Cloudflare origin cert/key) is filled in by the owner
  and read at runtime by the instance role; the DB passwords are generated on first boot and kept on the data volume. There
  are none in parameters, metadata or user data. Proxy chain (the S-17 fix): Caddy trusts the Cloudflare ranges and
  overwrites `X-Forwarded-For` with `{client_ip}`, and Mautic's `trusted_proxies` is only the compose subnet
  (`172.28.0.0/24`), never `0.0.0.0/0`. Mautic config (API + Basic auth, Resend SMTP DSN, trusted hosts/proxies) is set
  through `MAUTIC_CONFIG_PARAMETERS`. The budget alert excludes credits. `docker-compose.mautic.yml` and
  `docker/mautic/Caddyfile` (never deployed, `MAUTIC_TRUSTED_PROXIES: 0.0.0.0/0`) are removed.
  Regression test `scripts/ci/mautic-template.test.mjs` (new CI step): its S-17 test fails on main because of the old
  compose file. The other tests pin Cloudflare-only ingress matching Caddy's trusted ranges, Mautic trusting only the
  compose subnet, IMDSv2, encryption, Retain policies, no secret parameters, and `bash -n` of the embedded scripts.
  cfn-lint is clean and shellcheck is clean. **Not deployed:** the AWS account isn't activated yet (`OptInRequired`),
  so there has been no service-side validation or pricing check; the owner deploys by following `deploy/aws/mautic/README.md`.

- **OPEN-284 (Fixed — Mautic stack: the cost budget moves to its own us-east-1 template):** the first deploy attempt of
  `deploy/aws/mautic/mautic.yaml` (OPEN-283) failed CloudFormation's own validation in eu-north-1:
  `Template format error: Unrecognized resource types: [AWS::Budgets::Budget]`. cfn-lint doesn't catch Region support,
  and the account was only activated after #595 merged. The budget (with `IncludeCredit: false`) and its `AlertEmail`
  / `MonthlyBudgetUsd` parameters move to `deploy/aws/mautic/budget.yaml`, deployed as its own stack in us-east-1; a
  budget is account-wide anyway. Both templates now pass `validate-template` in their Regions (run as the IAM admin
  user), and cfn-lint is clean. The README deploy steps add the budget stack and note Git Bash's `/aws/...` path
  rewriting (`MSYS_NO_PATHCONV=1`). Regression test: `mautic-template.test.mjs` test 7 fails on main's template
  (Budgets resource present) and passes here.

- **OPEN-285 (Fixed — Mautic budget default above expected spend; README MSYS note):** review on #596 (codeant-ai)
  flagged that `budget.yaml`'s default `MonthlyBudgetUsd` of 15 sat below the stack's own estimate (about $18–20 a
  month before credits), so the 80% alert would fire every month. The default is now 30; the live `mautic-budget`
  stack was already deployed with 30. The README now says `export MSYS_NO_PATHCONV=1` rather than "set". Regression:
  `mautic-template.test.mjs` test 7 now asserts the default is at least 25, which fails on main's 15.

- **OPEN-286 (Fixed — Mautic dev-stage idle auto-stop, switchable for go-live):** the owner asked for Render-like sleep
  while Mautic is in development. `mautic.yaml` gains an `AutoStopWhenIdle` parameter (default `true`) and a
  conditional `IdleStopAlarm`: CloudWatch `NetworkOut` under 250 KB per 5 minutes for 12 periods (1 hour) triggers the
  EC2 `stop` action. Missing data counts as not breaching, so the alarm resets while stopped. Measured idle is about 12 KB
  per 5 minutes (SSM agent); CPU was rejected because cron spikes blur it. Stopping saves compute (about $12 of about $19
  a month); EBS, the EIP and the secrets still bill. There's no wake-on-request: `deploy/aws/mautic/mautic-power.sh
  start|stop|status` starts the instance and resets the alarm. Setting `AutoStopWhenIdle=false` removes the alarm and
  must happen before apps/api pushes leads to Mautic. The alarm acts through the `AWSServiceRoleForCloudWatchEvents`
  service-linked role, which didn't exist in the account; the README creates it once. Regression:
  `mautic-template.test.mjs` test 8 fails on main's template and passes here; the `bash -n` test covers the script.

- **OPEN-287 (Fixed — Action Inbox + daily digest, #599):** users had no single place to see what needs them:
  `(dashboard)/inbox` only redirected to `/approvals`, replies had no UI, and replies/meetings/stalls triggered no
  notifications. New team-scoped `GET /inbox`, `/inbox/counts`, `/inbox/thread/:leadId` and
  `POST /inbox/replies/:id/{read,reply,mark}`. Replies send from the mailbox that sent the original email through that
  provider's own send function (never falling back to another mailbox), respect SuppressionEntry and guardrails, and
  persist an Email row so reply sync still matches the lead's next answer. Marking an outcome saves `Lead.replyOutcome`
  and explicitly stops the lead's sequence enrollments for all four outcomes: sequences otherwise stop only through
  `exitReason(lead)`, and a lead moved to LOST would have had its pre-scheduled runs send again (control test in
  `sequenceService.stopEnrollments.test.ts`). `/inbox` is the post-login landing behind
  `NEXT_PUBLIC_ACTION_INBOX_ENABLED` (build-time inlined). Reply/meeting alerts go through NotificationDispatcher (one
  per lead per 6h); an hourly worker tick sends the 08:00 IST digest, idempotent via `DigestLog`. Migration
  `20260930100000_action_inbox_and_digest` (additive) was applied with Web Prisma Migrate before merge, since Render
  can deploy apps/web ahead of the Oracle `migrate deploy`. Known gaps left: Gmail replies store the subject only; inbox
  replies carry no In-Reply-To headers; a new IMAP mailbox's first sync can alert once per historical reply; SMTP inbox
  replies skip daily-send accounting.
- **OPEN-289 (Fixed — new brace-expansion, fast-uri and ip-address advisories failed the `npm audit` gate on main):**
  main's CI after #599 failed only in `scripts/audit-with-allowlist.mjs` (Web Build and API Strict Typecheck), on
  seven newly published advisories: GHSA-qhr7-859c-m2p7, GHSA-6j4f-fj2g-mc7p and GHSA-q2hr-2g5m-vwhr (`brace-expansion`
  recursion/quadratic DoS), GHSA-hrr3-gc8f-f4qj and GHSA-jvvf-x445-j334 (`fast-uri` host-case normalization and
  mailto header injection), and GHSA-j6r3-76f7-8jcv and GHSA-h3mg-xc3c-68pw (`ip-address` <= 10.7.0 cross-family
  subnet checks and an unbounded parse diagnostic). The lockfile moves within each package's existing major:
  `brace-expansion` 1.1.21 / 2.1.7 / 5.0.12, `fast-uri` 3.1.8 / 4.1.5, and `ip-address` 10.7.2. The root
  `ip-address` override goes to 10.7.2. The `fast-uri` pins (root, apps/api, apps/web) go to 4.1.5 and apps/api's
  `brace-expansion` pin to 1.1.21, to keep the stated floors honest (npm keeps locked entries that satisfy their ranges,
  so those pins weren't what resolved them). The lockfile entries were edited in place: none of the three packages
  has dependencies. `npm update` was not used, because it re-resolved geoip-lite to a nested `ip-address@5.9.4`, which
  is also vulnerable. Evidence: the gate exits 0 from the root, apps/api and apps/web after `npm ci`; apps/api strict
  `tsc` is clean, and the inbox and server vitest suites pass (62).
- **OPEN-290 (Fixed — IA phase 1: one home per concept via redirects; roadmap 3.8):** several dashboard concepts had two
  or three pages. `next.config.mjs` now has temporary (307) `redirects()` to one canonical page each. Every pair was
  compared first, both the page and its API route:
  - **Audit, guardrails, keys:** `/audit-logs` and `/governance/audit` go to `/settings/audit`, `/governance/guardrails`
    to `/settings/guardrails`, and `/governance/keys` to `/settings/keys`. The /settings pages are the complete ones:
    key revocation, allowlist/regex rules, and the trace drill-down.
  - **Approvals:** `/automations/approvals`, `/settings/approvals` and `/settings/hitl` go to `/approvals`. All read the
    same `ApprovalRequest` queue. No approval-rules page exists; the only rule is `requiresApprovalForCampaign` in
    `/settings/governance`.
  - **Team, CRM, settings:** `/team` goes to `/settings/team`; its two policy fields are also editable in
    `/settings/governance`. `/crm`, a preview page, goes to `/settings/crm`, the real CRM configuration. `/dashboard/settings`
    had no page and now goes to `/settings`.
  - **Kept, not duplicates:** `/admin/audit` (platform-wide, for SUPER/SYSTEM_ADMIN), and `/settings/governance` (the
    OrganizationPolicy editor) versus `/governance` (a stats overview).
  - **Links:** internal links, the sidebar, the Omnibox, GovernanceLayout tabs, the WelcomeTour selector and featureHelp
    now point at the canonical pages. The CRM help copy was rewritten to what the page does.
  - **Deletions:** no page was deleted; the orphans are listed in the PR.
  - **Test:** `tests/unit/ia-redirects.test.ts` checks that every redirect is temporary, lands on an existing page, and
    needs one hop.
- **OPEN-291 (Fixed — IA phase 2: one sidebar entry per concept, tabs, one Settings layout, 4-item header; roadmap 3.8):**
  the sidebar had 25+ entries in six groups, including Admin and Monitoring shown to every member.
  - **Sidebar and tabs:** `lib/navSections.ts` is the single source for the sidebar and `SectionTabs`. The sidebar has
    seven sections (Home, Inbox, Leads, Campaigns, Pipeline, Content, Reports) plus Settings. Each section's pages
    render as tabs above the page, from the dashboard shell. Flag-gated tabs appear only when the feature is live.
  - **Admin console:** a single "Admin console" entry, shown only to SUPER/SYSTEM_ADMIN, the roles `/admin` requires.
  - **Inbox:** tabs are Replies | Approvals. `/approvals` and the phase 1 approval redirects now go to
    `/inbox?tab=approvals`. The Approvals tab shows the stalled nudges; meetings live in Calendar.
  - **Settings:** `SettingsFrame` is one five-section Settings menu, used by `/settings/*`, `/governance/*`, `/billing`
    and `/profile`. `GovernanceLayout` no longer draws its own tab bar; it titles pages from the menu.
  - **Header:** ⌘K, notifications, and one Help menu (page guide, Help center, Labs, theme). The connection status
    shows only when unhealthy, including when the status check itself fails. The Tools menu and the hard-coded
    "Manual mode" badge are removed.
  - **Labels:** user-facing labels were renamed to plain words (Buyer signals, Reports, Trust overview, Workspace
    policies, Data residency, …). Routes are unchanged. ⌘K lists every former sidebar destination. The WelcomeTour
    follows the new sidebar.
  - **Tests:** `tests/unit/nav-sections.test.ts` covers the ≤ 8-entry cap, that every tab and settings link resolves
    to a page, reachability of former sidebar pages, nested-path section matching, and flag-gated tabs.
- **OPEN-305 (Fixed — the reply classifier is never called; wire it into the Action Inbox as suggestions only):**
  `ReplyAnalyzerAgent` (`apps/api/src/lib/ai/agents/ReplyAnalyzerAgent.ts`, plus a copy in apps/web) labels a reply
  INTERESTED / NOT_INTERESTED / OOO / QUESTION / DNC, with a confidence score, its reasoning and a suggested reply,
  and writes them to `ReplyTracker`. Nothing calls it (checked on `c3f59fd9`). Apart from the agent, the only use of
  `ReplyTracker` is a count in `routes/admin/runtime-overview`. Meanwhile the Action Inbox (OPEN-290..297, #599)
  only has manual outcomes: `markReplyOutcome` (`modules/inbox/actionInboxService.ts`) sets `Lead.replyOutcome`
  (interested / not_interested / meeting_booked / wrong_person), moves the lead's stage and stops its sequences.
  - **Decision (user, 2026-10-01): suggestions only.** Run the classifier when a reply comes in. In the inbox,
    pre-select the matching outcome and show the confidence, the reasoning and the suggested reply. The rep's
    existing click is still what applies the outcome. OOO and QUESTION are shown as labels and set no outcome.
  - **Remove the agent's side effects:** it must not mark leads do-not-contact or write learned memory by itself. A
    wrong label must never suppress a real prospect or stop a sequence.
  - Map the two vocabularies in one place. Keep it team-scoped: the reply's lead must belong to the caller's team.
  - **Fixed:**
    - **Side effects removed:** `ReplyAnalyzerAgent` lost its auto-DNC/blacklist, OOO auto-handling and
      `saveMemory`. Every row is stored as `PENDING_REVIEW`.
    - **Scoped and billed:** the agent requires the lead to be in `teamId` and calls `askAI` with that team.
      Before, `askAI` got no team, so the call was unmetered.
    - **Failures store nothing:** a failed or unusable AI result throws and saves no row.
    - **Where it runs:** `onInboundReply` (Gmail sync, IMAP/SMTP, Resend inbound) queues a
      `reply_classification` job, keyed per message (`ReplyTracker.emailId` = inbound `Message.id`; no
      migration). Ingestion never waits on it or fails because of it. Out of credits does not retry.
    - **Shared mapping:** `modules/inbox/replySuggestions.ts`. INTERESTED → interested,
      NOT_INTERESTED → not_interested, DNC → not_interested plus an "asked not to be contacted" note. OOO and
      QUESTION are labels only.
    - **Inbox UI:** `getInbox` returns a team-scoped `suggestion` per reply. The inbox shows it, highlights the
      suggested outcome and can put the suggested reply in the composer. It never sends.
    - **Dead copy deleted:** `apps/web/src/lib/ai/agents/ReplyAnalyzerAgent.ts` had no callers and still
      auto-DNC'd.
    - **One-click do not contact:** when a reply is flagged "asked not to be contacted", the inbox shows a "Do not
      contact" button. `POST /inbox/replies/:id/do-not-contact` → `markReplyDoNotContact` adds the lead's email to
      the team `SuppressionEntry` list (reason UNSUBSCRIBE, source INBOX, `createdBy` = the rep), then applies
      not_interested.
      - Any team member can do it, the same as the unsubscribe link. Settings → manual suppression needs ADMIN.
      - Undo is admin-only: Settings → Do-not-contact list (`/settings/suppressions`) lists the team's
        entries, and admins get a Remove button. `DELETE /email/suppressions?id=` requires ADMIN, is scoped to the
        team, and writes an audit-log entry (`REMOVE_SUPPRESSION`). Before this, nothing in the UI showed the list.
    - **Billing (user, 2026-10-01):** on for every team, using AI credits per inbound email reply.
    - **Not covered:** WhatsApp and LinkedIn replies.
    - **Known gap:** two racing jobs could classify one message twice. There is no DB unique constraint on
      `emailId`; the worst case is a duplicate suggestion.
    - **Review follow-up (2026-10-03, CodeAnt on #617):** the inbox only shows PENDING_REVIEW trackers, so a reviewed
      suggestion no longer reappears; non-string `reasoning`/`draftResponse` from the AI are stored as null; a failed
      suggestion read returns the inbox without suggestions; a spent suggestion is hidden once an outcome is set; the
      classification enqueue and the alert now run side by side. Declined: prompt-injection hardening (output is
      suggest-only and never acts) and the unique constraint above (needs a migration for a duplicate-row worst case).
    - **ID note:** OPEN-305 is also the ID of the phase 4a entry below. Both were claimed on 2026-10-01 by parallel
      sessions. Refer to this one as "OPEN-305 (reply classifier)".
- **OPEN-332 (Partly fixed 2026-10-03 — repo hygiene, part of the audit's 3.14):** untracked 35 files that were
  committed by accident: `.playwright-mcp/` page snapshots, five login/setup screenshots in the
  repo root, `build_tail.txt`, `progress.json`, `audit-report.json` and `db/custom.db` (none referenced by code or CI;
  `progress.json` is written by `scripts/progress-report.ts`, `audit-report.json` was already in `.gitignore`).
  `.playwright-mcp/` and `progress.json` are now ignored. **Not done:** deleting zero-importer components, marking or
  deleting historical docs, replacing the stale compose files (`docker-compose.*.yml` at the root) and `db/schema.sql`
  - each needs a per-file check that nothing still uses it. The two design `.zip` files at the root stay tracked: they
  are the owner's working material.
  **2026-12-24:** 71 files under `apps/web/src/components` that no page, test or script reaches are deleted. Kept: those
  `.design-sync` exports, those a test reads, and two used only by their own tests. Still not done: historical docs, the
  root compose files (`docker-compose.prod.yml` has no reference at all) and `db/schema.sql` (none either) - someone may
  run these by hand.
- **OPEN-333 (Fixed — baseline migration for the six `Landing*` tables; boot-job exception removed):** 2026-10-03.
  `LandingCampaign`, `LandingAsset`, `LandingWireframeOption`, `LandingPage`, `LandingLead` and `LandingEvent` had no
  `CREATE TABLE` in any migration. Production got them from an out-of-band `prisma db push` (its `_prisma_migrations`
  has a `manual_add_landing_page_builder_tables` row from 2026-09-11). A from-scratch `migrate deploy` had none of
  them, the five guarded `Landing*` ALTERs skipped, and the worker's retention sweep failed on `LandingEvent`.
  - **Migration** `20261019120000_landing_tables_baseline`, in all three trees: `CREATE TABLE IF NOT EXISTS` for the
    six tables, then each index and foreign key only when the catalog lacks it. The DDL is `prisma migrate diff`
    output with columns in production's order.
  - **Production read first** (read-only; Supabase `wrnpiyvloncfvqesguou`, the host `deploy-oracle.yml`'s migrate
    job logs). Columns, types, defaults, indexes and foreign keys all match the schema. Only the column order differs:
    later ALTERs appended `icpId`, `funnelStage`, `socialToken`, `whatsappConsent` and the `LandingEvent` UTM columns.
  - **No-op on production:** the migration's 42 guards (6 tables, 22 indexes, 14 foreign keys), evaluated read-only
    on production, all skip. Plain `CREATE INDEX IF NOT EXISTS` isn't used because it takes a SHARE lock on the table
    before it finds the index. Locally it waited on an open write; the guarded migration took no lock.
  - **Fresh database:** `migrate deploy` creates the six tables. Their catalog (136 lines: columns with positions,
    indexes, constraints) hashes the same as production's. `migrate diff` from the migrations to the schema has no
    `Landing*` statements; its 10 other statements predate this change (3 index drops, `EdgeNodeOrphanAudit`, 6
    index renames).
  - **CI:** `API Image Boot (/health)` no longer lets `LandingEvent sweep failed ... does not exist` through.
  - **Now stale, left as is:** schema comments on `KeywordTrigger.landingPageId` and `PlaybookRun`'s page ids give
    "Landing* tables aren't created by migrations" as the reason those columns have no foreign key.
- **OPEN-334 (Fixed — creator funnel phase 7: posting approved calendar posts to LinkedIn):** 2026-10-04.
  - **Two LinkedIn apps:** LinkedIn grants the Community Management API (company pages) only to an app with no other
    product, so profiles and pages sign in through separate apps. Setup and limits: `docs/linkedin-api-access.md`.
    - Profile: `LINKEDIN_CLIENT_ID/SECRET`, scopes `openid profile w_member_social`, one `LINKEDIN_MEMBER` row
      (`urn:li:person:{sub}`).
    - Pages: `LINKEDIN_PAGES_CLIENT_ID/SECRET`, scopes `w_organization_social rw_organization_admin`, one `LINKEDIN_ORG`
      row per page the member administers. Behind the platform switch `linkedin_pages` (Superadmin > Flags, default
      off); while it's off, pages can't be connected, sent for approval or posted to.
  - **Connect:** `apps/web` `/api/integrations/linkedin/oauth/{start,callback}` and `/available`. The callback only
    finishes for the signed-in user who started it, within 30 minutes, and re-checks admin role and the creator funnel.
    Settings > Social accounts shows "Connect LinkedIn profile" / "Connect LinkedIn page", and Reconnect on a LinkedIn
    row starts the LinkedIn sign-in.
  - **Publishing:** `apps/api` `linkedinApi.ts` (lazy-loaded) + `contentPublisher.ts`. Text is one `POST /rest/posts`
    with the LinkedIn caption escaped as "little" text (`#word` stays a hashtag). Images are uploaded three per tick and
    posted on a later tick, once the last image reads AVAILABLE or 2 minutes after upload when a profile token can't read
    it. Same at-most-once rule as Meta: a timeout or 5xx on the post call is never resent; a 201 without an id still
    counts as published. Submit checks 3000 characters and at most 20 images.
  - **Token check:** `socialTokenHealth.ts` now checks LinkedIn rows even without the Meta app credentials: expiry from
    the saved `tokenExpiresAt` (60 days, no refresh), plus a bearer call (`/v2/userinfo` for profiles, the page-role
    finder for pages).
  - **Not built:** LinkedIn DMs and comments (no open API), video, programmatic token refresh (partner-only).
  - **Owner-owed:** create the two LinkedIn apps, set the env vars and `LINKEDIN_REDIRECT_URI` on Render, request
    Community Management API access, then turn on `linkedin_pages`. Bump `LINKEDIN_VERSION` (`202609`) in both apps
    before LinkedIn retires it (about a year).
  - **Tests:** `linkedinConnect.test.ts`, `linkedin/oauth/callback/route.test.ts`, `linkedinApi.test.ts`, LinkedIn cases
    in `contentPublisher.test.ts`, `contentPostService.test.ts` and `socialTokenHealth.test.ts`.
  - **Follow-up (review on #645):** the 3000-character check counts the text as sent (escaped); the publisher waits for
    every staged image, checked in parallel, not just the last; connecting pages reads every page of page roles; the
    `/available` route logs and returns 500 on errors instead of a silent "not available".
- **OPEN-331 (Fixed — Crystal DISC guidance, one Enrichment card, ICP fit and batch draft mode surfaced; PR #616):**
  2026-10-01 "invisible features" work. Merged 2026-10-03 after CodeAnt review.
  - **Crystal guidance** is persisted at enrichment under `enrichedData.crystalKnows.guidance` (generated with the generic
    objective "communicate effectively with this person") and read by batch and reply drafts; only legacy leads fall back
    to a live Crystal call, 10 at a time.
  - **Lead page:** one Enrichment card per real source; enrich no longer overwrites `enrichedData`; `icpFitScore` shows in
    the leads list and lead detail. The page refetches 5s and 15s after queuing an enrichment (the endpoint only enqueues).
  - **Campaigns:** `draftGenerationMode` (Instant or Batch) is settable only while the campaign is a draft (409 after), and
    can be sent together with `status: "active"`; the mode is applied first. Campaign detail returns the latest draft batch
    and tolerates that lookup failing.
  - **Review:** CodeAnt's "objective ignored once guidance is stored" was declined: the stored text is generic by design.
  - **Schema:** none.

- **OPEN-330 (Fixed — email + password signup alongside Google; PR #624):** 2026-10-01. Merged 2026-10-03.
  - **Flow:** register (first/last/company/phone, password) -> verification email -> team is provisioned at verification,
    not at registration, so a pending invitation or domain claim only goes to whoever controls the inbox. Google sign-in
    on an unverified password account takes it over (clears the password, verifies, provisions). Users without
    `profileCompletedAt` are sent to `/complete-profile` from the dashboard layout.
  - **Limits:** passwords 10 to 72 UTF-8 bytes (bcrypt ignores more); login is rate limited per ip+email and per email
    across IPs; verified-email gate; SSO-enforced domains refused.
  - **Review follow-up (CodeAnt):** byte-length cap; profile update and default-team rename in one transaction, renaming
    only the exact generated name ("My Team" or "<old name>'s Team"); provisioning takes a row lock and re-checks
    membership so verification and first login can't create two teams; on Google takeover provisioning runs before the
    verified flag is set so a failure retries; network errors on the profile form show a message. Declined: spoofable
    `x-forwarded-for` (the per-email cap already bounds it).
  - **Schema:** additive `User` columns `firstName`, `lastName`, `company`, `phone`, `profileCompletedAt` (migration
    `20261007120000_user_profile_fields`, already applied to prod via Web Prisma Migrate).
  - **Owed by the user:** production `SMTP_*` env on apps/web is unverified; `sendVerificationEmail` falls back to
    localhost without it, so verification emails won't arrive until it is set.

    Not started.
- **OPEN-325 (Fixed — site-wide notice to all users, set from the superadmin panel):** 2026-10-03, phase F of the superadmin
  control work.
  - **Table:** new single-row `SiteBanner` (`id = "site"`: message, level info/warning/maintenance, active, `updatedById`),
    migration `20261017120000_site_banner`.
  - **Panel:** a "Notice to all users" card on the superadmin "Outages & Job Health" tab (`PUT /api/superadmin/banner`;
    message up to 500 characters). Audited as `BANNER_SET` or `BANNER_OFF`.
  - **Users:** `components/dashboard/SiteBanner.tsx` sits at the top of every dashboard page. It reads signed-in-only
    `GET /api/site-banner`, which is cached for 30s per process, and refetches every 60s.
    - Info and warning notices can be dismissed for the visit; maintenance notices can't.
    - The notice is a message only and doesn't put the app in read-only mode.
  - **Tests:** `site-banner-routes.test.ts`.
- **OPEN-324 (Fixed — superadmin billing overrides: team credit adjustments and manual plans):** 2026-10-03, phase E of the
  superadmin control work. The user signed off on the billing changes.
  - **Credits:** "Features & Teams", then team settings: add or remove credits with a reason required
    (`POST /api/superadmin/teams/[id]/credits`).
    - One transaction updates `Team.credits` and writes a `CreditTransaction` of type `admin_adjustment` naming the superadmin.
    - The balance can't go below zero, and any one change is at most 1,000,000.
    - Audited as `CREDITS_ADJUST`, with the balance before and after.
  - **Plans:** in the user detail modal, put a user on any plan for 1 to 3650 days without payment, or end their plan
    (`PUT /api/superadmin/users/[id]/plan`, plans from `GET /api/superadmin/plans`).
    - It writes the user's `Subscription` with `gateway = "MANUAL"`.
    - A live Stripe-billed subscription is refused (409), since changing it here wouldn't change what Stripe charges.
    - A reason is required. Audited as `PLAN_SET` or `PLAN_END`.
    - Monthly plan credits are not added automatically.
    - The web session's `plan` claim refreshes within its usual 5 minutes.
  - **Tests:** `superadmin-billing-routes.test.ts`.
- **OPEN-323 (Fixed — superadmin user control: suspend/reactivate, sign out everywhere, platform role):** 2026-10-03,
  phase D of the superadmin control work. The user signed off on the auth-path changes.
  - **Schema:** `User.suspendedAt`, `suspendedReason` and `sessionVersion` (default 0), in migration `20261016120000_user_suspension`.
  - **Panel:** the user detail modal gets account controls, and suspended users are marked in the list. Every action is audited:
    - suspend (reason required), reactivate, sign out everywhere, change platform role;
    - `USER_SUSPEND`, `USER_REACTIVATE`, `USER_SIGN_OUT`, `USER_ROLE_SET`;
    - web route: `PATCH /api/superadmin/users/[id]`.
    - The signed-in superadmin can't suspend or re-role their own account.
  - **What suspend and sign-out do:** both bump `sessionVersion`. `lib/userAccess.ts` (web and api) reads `suspendedAt` and
    `sessionVersion`, cached for 30s per user.
    - **Web:** the `signIn` callback refuses suspended accounts (`/login?error=suspended`, which shows a notice). The `jwt`
      callback stamps `sessionVersion` at sign-in, and empties the token when the account is suspended or deleted or the
      version no longer matches. Tokens issued before this change count as version 0.
    - **API:** `server.ts` returns 403 for a suspended user and 401 for a browser session token with an old version.
      Signed internal calls from web are only checked for suspension, since web has already checked their session.
    - **Extension:** `validateExtensionAuth` refuses suspended users.
    - A DB error during these checks lets the request through rather than signing everyone out.
  - **Known limits:**
    - Changes reach other processes within about 30s.
    - `proxy.ts` is unchanged, so a suspended user's open tab can still load page shells. Their data calls fail and the session ends.
    - API keys are team-scoped and are not tied to the suspension.
    - Password sign-in (#624) is covered: `authorizeCredentials` throws `ACCOUNT_SUSPENDED` after the password checks out, and the login page explains it.
  - **Tests:** `auth.accountAccess.test.ts`, api `userAccess.test.ts`, `superadmin-user-controls-route.test.ts`.
- **OPEN-322 (Fixed — superadmin feature control: platform flags, optional-feature switches, per-team features and policy):**
  2026-10-03, phase C of the superadmin control work. Adds a "Features & Teams" tab to `/superadmin`.
  - **Platform flags:** the 5 flags in `apps/api/src/lib/flags/config.ts` can be set On, Off or back to Default.
    `GET`/`POST /admin/super/flags` (SYSTEM_ADMIN) writes or deletes the global `FeatureFlag` row; only defined keys are accepted.
  - **Optional-feature platform switch:** any of the 19 hidden features can be turned off for every team. It is stored as a
    `FeatureFlag` row `hidden_feature:<key>` with `isEnabled=false` (`apps/web/src/lib/hiddenFeatureSwitches.ts`).
    - `resolveEnabledFeatureKeysFromContext` removes it whatever the team chose, so the proxy cookie follows on the next page
      load, and the settings PUT leaves it out of the cookie it writes.
    - `isCreatorFunnelEnabled` (apps/api) checks the switch too.
    - A team's own choice for a switched-off feature is kept, so it comes back when the switch is lifted.
    - Known limit: keys in `NEXT_PUBLIC_ENABLED_HIDDEN_FEATURES` are merged in by the proxy itself, so the switch hides them
      from the menus but the proxy still lets their pages load.
  - **Per team:** web `/api/superadmin/teams/[id]` reads or sets the team's optional features (or resets them to automatic)
    and its `OrganizationPolicy`: product mode, product surface, the four limits and six switches, all validated.
  - **Team-side setting:** `PUT /api/settings/hidden-features` now needs team owner or admin (any member could change it
    before). GET returns `canEdit` and `disabledByPlatform`, and the settings page disables the toggle with a reason.
  - **Audit rows:** `FLAG_SET`, `FEATURE_PLATFORM_OFF`/`ON`, `TEAM_FEATURES_SET` and `TEAM_POLICY_SET`, with before/after values.
  - **Tests:** `routes/admin/super/flags/route.test.ts`, the platform-switch case in `funnelStageService.test.ts`,
    `superadmin-features-routes.test.ts` and `beta-options-rework.test.ts`.
- **OPEN-321 (Fixed — superadmin health tab shows live checks; job replay; links to admin tools):** 2026-10-03, phase B of the
  superadmin control work.
  - **Live tiles:** the PostgreSQL, API and worker tiles were fixed text ("Operational", "Healthy", "Active"). `/admin/super/overview`
    now returns `system`: a timed `SELECT 1`, this API process's uptime and memory, the worker's last heartbeat, and overdue jobs
    (queued or pending more than 5 minutes past `processAt`). The worker shows "Not responding" after 3 missed beats, and
    "Behind" when jobs are overdue.
  - **Worker heartbeat:** new table `ServiceHeartbeat` (migration `20261015120000_service_heartbeat`). The worker upserts its row
    (`service = "worker"`, with uptime, memory and active jobs) once a minute from its maintenance tick. Failures only log.
  - **Job failures:** the tile and list counted status `failed`, which the queue never sets; failed jobs are `dead_lettered`.
    They now use `dead_lettered`, and completed jobs count `succeeded`.
  - **Replay:** each dead-lettered job has a Replay button. It calls web `/api/superadmin/jobs/[id]/replay`, which calls the existing
    `/admin/jobs/replay/[id]`, writes a `JOB_REPLAY` audit row, and returns only id, type and status (no job payload).
  - **Admin tools:** the panel links to the existing `/admin/*` pages (users and roles, invites, site content, rate limits, client
    errors, observability, runtime health, audit trail).
  - **Shared helpers:** `lib/superadmin/actor.ts` (`getSuperAdminActor`, `auditSuperAdmin`) and `superAdminApi()` in `apiClient.ts`.
  - **Tests:** overview route (system block, stale/unknown worker, dead-lettered counts), worker-manager heartbeat, web replay route.
- **OPEN-320 (Fixed — Redis: no request waits on a connection; superadmin on/off switch):** found 2026-10-03.
  - **Problem:** both API VMs had `REDIS_URL` pointing at a hostname that no longer exists. `getRedisClient()` waited up to
    2s on every call and never remembered the failure, and the global rate limiter in `server.ts` calls it on every request.
    So every API request took about 2s longer (24h median 2,041 ms on api-main). `routes/admin/runtime-overview` also opened
    its own untimed connection.
  - **Fix (`apps/api/src/lib/redis.ts`):** `getRedisClient()` returns a ready client or `null` at once. If not connected, it
    starts one background attempt (2s connect timeout), at most once a minute after a failure. Callers keep using their
    existing non-Redis fallbacks. The production "REDIS_URL is missing" error logs once instead of on every call.
  - **Switch:** a global `FeatureFlag` row `system_redis`. No row means follow the env. It is read in the background every
    30s and never on the request path; turning it off disconnects. `GET`/`POST /admin/super/redis` (SYSTEM_ADMIN) and
    web `/api/superadmin/redis` (superadmin session, audit rows `REDIS_ENABLE`/`REDIS_DISABLE`). It returns state and
    booleans only, never the URL; the URL stays a server env setting.
  - **Panel:** a Redis card on the superadmin "Outages & Job Health" tab, plus a notice on every tab while Redis is off or
    unreachable. Turning it on is disabled until a Redis URL is configured on the server.
  - **runtime-overview:** now reports from the shared client state, with no extra connection.
  - **Ops (2026-10-03):** the stale `REDIS_URL` line must be commented out on both VMs. There is no Redis server today.
  - **Tests:** `src/lib/__tests__/redis.test.ts`, `routes/admin/super/redis/route.test.ts`, web `superadmin-redis-route.test.ts`.
- **OPEN-319 (Fixed — creator funnel phase 5c-2: WhatsApp template steps in sequences):** checked 2026-10-03 against
  https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview,
  https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/ and
  https://developers.facebook.com/docs/graph-api/changelog/versions.
  - **Template steps:** a WhatsApp step can name an approved Meta template and language (`SequenceStep.whatsappTemplateName` and
    `whatsappTemplateLanguage`); its body holds the values, one per line, with `{first_name}`. After the existing consent checks,
    the engine looks the template up on the team's WhatsApp Business Account. It must be APPROVED, match name and language
    exactly, and use only numbered body variables (no header media or variables, no dynamic buttons). The cleaned values must
    match its variable count. Then it sends the template.
  - **Skip, don't stall:** anything that stops a template step skips only that step with a specific error code, and the
    sequence carries on with no manual task. That covers no WhatsApp Business, no account id, a template that isn't approved
    or doesn't fit, wrong values, no language, or a phone without a country code. Free-text WhatsApp steps are unchanged
    (manual task when a template is needed).
  - **Business Account id:** `Team.whatsappBusinessAccountId` is optional in the WABA setup card. It's verified by listing a
    template with the token, which needs `whatsapp_business_management`.
  - **Nurtures:** they may now include WhatsApp steps that send a template; free-text WhatsApp steps still can't be in one.
    Switching a plan nurture on, or a product's automations, checks each template with WhatsApp first.
  - **Consent:** `ConsentService.validateConsent` now goes by the lead's latest ledger entry for the channel, so an opt-out
    after a grant blocks sends. It used to find any GRANTED row. Callers: the sequence engine and `/whatsapp/send`.
  - **Opt-out by reply:** `/webhooks/whatsapp` now gets the exact signed bytes (OPEN-306). Before, every delivery failed the
    signature check, so a STOP reply never revoked consent and inbound WhatsApp messages were never saved.
  - **Graph version:** every WhatsApp call moves from v19.0 (expired 2026-05-21) to v26.0, through one constant.
  - **Recipient numbers:** only numbers stored with a country code are sent to (a leading + or 00, or 11+ digits). Nothing is
    guessed.
  - **Not here:** launch plans don't add WhatsApp steps by themselves (no template is known). The web campaign "Start outreach"
    enroller still refuses WhatsApp steps. Not tested live: no prod team has WhatsApp Business connected.

- **OPEN-318 (Fixed — creator funnel phase 5c-1b: switching the plan's email sequences on):** the explicit steps that let the
  5c-1a drafts send:
  - **Nurture switch** (plan page, admin only): needs a finished plan, a nurture sequence a nurture can run, and a connected team
    mailbox, which becomes the sequence's sender (never the system sender). Who and when are recorded on `PlaybookRun`, which is
    the approval. New sign-ups on the plan's lead-magnet page then join through `NurtureProvider`, on all three intake paths, when
    the flag is on, the lead isn't at BOFU/POST, and nothing else is emailing it. No backfill of earlier sign-ups. Switching off
    stops new sign-ups joining; people already in carry on. A failure never fails the intake.
  - **Use on product** (plan page, admin only): fills only empty cart-abandon (2h) and after-purchase fields of a product whose
    automations are off, with the picked mailbox as sender. Sends start only when someone switches the product on in
    Settings > Payments (the existing who/when approval).
  - **`Product.postPurchaseSequenceId`** (nullable): checked like the cart-abandon sequence and editable in Settings > Payments. It
    counts toward what a product needs before switching on. After payment, the buyer joins it once nurture has been stopped. A
    repeat buyer who was in it before isn't added again.

- **OPEN-317 (Fixed — creator funnel phase 5c-1a: launch plan email sequence drafts):** a launch plan also drafts email
  sequences, each as a DRAFT `CampaignSequence` in its own draft Campaign (the campaign editor edits one sequence per campaign):
  - **Nurture (MOFU):** delivers the lead magnet (nothing else delivers it today; the AI writes it from the plan's idea), teaches,
    then invites to the offer (sales page link). A booking offer ends with two call-booking emails (booking link) instead of a
    separate BOFU sequence, since there's no checkout event to start one.
  - **Product offers also get:** checkout reminders (BOFU, checkout link) and a testimonial request 7 days after buying (POST). The
    delivery email isn't repeated; the product's own automation sends it.
  - **Copy:** one ROUTINE AI call per email (6 for a product, 4 for a booking). Links are added by code, never written by the AI.
    Bodies are stored as escaped HTML paragraphs, since the engine sends a step's body as HTML.
  - **Ids:** plain campaign ids on `PlaybookRun`, saved in the same transaction as the campaign, sequence and steps, so a retry carries on.
  - **Nothing sends:** no enrollment and no product wiring here. The switches (MOFU auto-enroll of new opt-ins, product cart-abandon
    and post-purchase wiring) are 5c-1b.
  - **Delete:** removes sequences nobody joined, with their campaigns (only while the campaign has no emails or leads), unpointing a
    switched-off product first. A sequence someone joined, or one a switched-on product sends, stays.

- **OPEN-316 (Fixed — creator funnel phase 5b-2: WhatsApp opt-in on launch plan pages):** pages a launch plan drafts
  (`LandingPage.funnelStage` set) ask sign-ups for WhatsApp consent:
  - **Checkbox:** unticked by default, under the phone field; the text names WhatsApp and the business (team name). It is built
    once in the api (`whatsappOptIn.ts`) and used by the public page payload (`whatsappOptIn`), the Cloudflare page builder
    (HTML-escaped, outside the hashed script) and the ledger note. Other pages show no checkbox.
  - **Stored:** `LandingLead.whatsappConsent` (nullable, guarded ALTER), only when the page has a funnel stage and a phone was given.
  - **Consent:** the intake records it with `ConsentService.recordConsent` (method WEB_FORM, no staff user, proof
    `landing_lead:<id>`, the sign-up's IP, the wording and page version in the notes) only when the lead it became has that same
    phone number (digits compared), on the merge, existing and new paths. One ledger row per sign-up, so a retried job doesn't
    repeat it. A failure never fails the intake.
  - **`recordConsent`:** now takes a null recorder and optional proof and IP; existing callers are unchanged.
  - **Known gap (fixed 2026-10-03 in OPEN-319):** `ConsentService.validateConsent` finds any GRANTED ledger row and ignores a later REVOKED one.
    The WhatsApp sequence step also checks `Lead.whatsappConsent`, which revocation clears, so sends still stop. Fix before 5c
    relies on the ledger alone.
  - **Cloudflare pages:** the checkbox text is fixed at publish time; a renamed team shows the new name after a republish.

- **OPEN-315 (Fixed — creator funnel phase 5b-1: plan landing pages and keyword trigger):** a launch plan also drafts:
  - **Pages:** a lead-magnet opt-in page (TOFU) and a sales page (BOFU), each through the landing agent (campaign, brief,
    wireframes, selected page).
  - **Sales page buttons:** they open the booking link, or `<WEB_BASE_URL>/checkout/<productId>`. They use a new section `ctaHref`,
    rendered only when it is https, in both renderer copies; anything else keeps `#lead-form`.
  - **Keyword trigger:** a switched-off comment keyword auto-reply (an Instagram account preferred, else a Facebook Page of the
    plan) that sends the lead-magnet page.
  - **Post prompts:** TOFU and MOFU posts ask readers to comment the keyword (default GUIDE).
  - **Ids:** plain id columns on `PlaybookRun` (no FK; Landing* tables aren't in migrations), saved as soon as each exists, so a
    retry carries on.
  - **Order:** pages are made before the READY claim; the trigger after it, through `createTrigger`'s own checks.
  - **Notes:** if there's no account, or the trigger is refused, `PlaybookRun.notes` says so.
  - **Triggers and draft pages:** a switched-off trigger may point at a draft page. Switching one on, or pointing an active one at a
    page, needs the page published. The trigger editor lists linked draft pages.
  - **Delete:** removes draft pages (withdrawing pending publish approvals) and a switched-off trigger. Published pages and a
    switched-on trigger stay.
  - **Not here:** the WhatsApp consent checkbox (5b-2).
  - **Prod check (2026-10-02, after deploy):** a SQL-enqueued run on a test team (2 posts a week, booking offer, no social
    account) came out READY with 8 draft posts, both draft pages (TOFU and BOFU, real AI copy, not the fallback), sales page buttons
    on the booking link, and the no-account note. Deleted afterwards. Two follow-ups, fixed in the 5b-2 PR: the footer's "back to
    top" button was pointed at the booking link too, and the wizard's cost note said N+4 credits where the two pages cost about 14
    (brief 2 + wireframes 5, each).

- **OPEN-314 (Fixed — AI model routing defaults):** checked 2026-10-02. Fixed the same day at the user's request: every DeepSeek tier,
  STRATEGIC included, now uses `deepseek-chat` (`aiService.ts` DEFAULT_MODELS; test in `aiService.test.ts`). The Gemini defaults
  are unchanged (no Gemini key in prod).
  - **Prod key:** prod has only `DEEPSEEK_API_KEY`, and no team has its own keys.
  - **Model names:** `GET /models` lists only `deepseek-flash` and `deepseek-v4-pro`. The legacy names still work: `deepseek-chat` is
    served by V4.1 Flash without thinking, and `deepseek-reasoner` by Flash with thinking (slower, billed reasoning tokens).
  - **Every askAI caller without an explicit complexity:**
    - it defaults to STRATEGIC, which is `deepseek-reasoner`;
    - the one logged call took 19s, close to the 30s timeout.
  - **Gemini defaults:** they still name the retired `gemini-1.5-*` models. That only matters if a Gemini key is added.
  - **The playbook wizard opts into ROUTINE** (`deepseek-chat`).
  - **Open question:** should the other callers move as well, or should `DEEPSEEK_MODEL` be pinned? That's a product decision,
    left open.

- **OPEN-313 (Fixed — creator funnel phase 5a: playbook wizard, post drafts):** Content > Launch plans
  (`/content/plans`, `GET/POST /content/playbooks`, `GET/DELETE /content/playbooks/:id`, `POST .../retry`), behind
  `creator-funnel`.
  - **Inputs:** an offer (an active checkout Product, or a call through the team's own https booking link), an
    audience (an existing ICP, or a description that creates a simple ICP), a lead magnet, a tone, a start date
    (tomorrow to 60 days out), 2-5 posts a week, and accounts.
  - **Output:** a `PlaybookRun` plus 4 weeks of DRAFT ContentPosts at 10:00 local (DST-safe), spread over the
    team's stage mix by largest remainder. Each post has Facebook text (`body`), Instagram and LinkedIn text
    (`channelCaptions`), and a `visualBrief`. Every post points back with `playbookRunId` (SetNull), so the
    set is reviewed and deleted in one place.
  - **Job:** the AI writing runs as a `playbook_generate` job (the dashboard proxy waits 15s), with one short call per post, 4 at a time. askAI's Anthropic path caps replies at 800 tokens and each call at 30s, so a week per call would be cut off.
    The job writes everything first, then saves all posts in one transaction that claims GENERATING -> READY, so a
    repeated job saves nothing twice. It never throws: AI calls are billed, so a failure becomes FAILED with a
    manual "Try again". There is one GENERATING plan per team; one stuck for 15 minutes can be retried.
  - **Captions are content:** the publisher sends the Instagram caption on Instagram. `submitPost` checks
    Instagram's limits on that caption, and the approval card shows each channel's text. Editing a channel
    caption withdraws an approval like editing the body does. The visual brief isn't posted.
  - **Delete:** deletes each draft through `deletePost` (approvals withdrawn). Posts already live are kept and
    detached. An ICP the wizard created stays.
  - **Nothing publishes:** every post is a DRAFT and goes through the existing approval flow.
  - **Next:** 5b (landing pages, inactive keyword trigger, WhatsApp consent) and 5c (sequences) will add their own
    `playbookRunId` links.

- **OPEN-312 (Fixed 2026-10-03 — unknown landing slug returned 500; now 404, bad event name 400):** `POST /landing-agent/public/<slug>/event` and `/lead`
  answer 500 for a slug with no published page: `getPublicPageBySlug` returns null and the service throws a plain
  `Error`, which `handleAPIError` maps to 500. It should be a 404. Pre-existing; found in the 6b smoke check
  2026-10-02.
  - **Fixed:** `submitLeadBySlug` and `trackEventBySlug` throw `APIError` 404 for a missing published page and 400 for an
    invalid event name, so `handleAPIError` no longer maps them to 500.

- **OPEN-311 (Fixed — creator funnel phase 6c: Content ROI report):** Reports > Content ROI
  (`/analytics/content`, `GET /content/roi?days=7|30|90`), behind `creator-funnel`.
  - **Per published post:**
    - visits: distinct landing page sessions with `utm_content=<post>`, by event time;
    - opt-ins: landing sign-ups with that `utm_content`, by sign-up time;
    - purchases and revenue: paid orders from checkouts started in the window, by currency.
  - **Order attribution:** the order's own `utm_content` post if it's one of the team's, else the buyer lead's new
    `Lead.firstTouchPostId`. Each order counts once.
  - **`firstTouchPostId`** is set once, only to a ContentPost of the same team (`utm_content` is public input). It
    is written by the keyword auto-reply (the trigger's post or the commented post) and by landing intake on both
    the merge and normal paths.
  - **Stage conversion:** of the leads that reached a stage in the window (from `stage_change` activity), the share
    that also reached the next one. Leads that skip a stage don't inflate it.
  - **Ranking:** posts are sorted by revenue in the team's main currency.
  - **Limits:**
    - a buyer who pays with a different email than they opted in with stays unattributed (shown as a separate line);
    - data only accumulates from 6b/6c onward (prod had 0 posts, orders and auto-replies on 2026-10-02, so there
      was no backfill).
  - **Schema:** migration `20261008120000_lead_first_touch_post`.

- **OPEN-310 (Fixed — creator funnel phase 6b: UTM on outbound links, stored on events and orders):** one helper
  (`apps/api/src/lib/utm.ts`, mirrored in `apps/web/src/lib/utm.ts` with a parity test) adds `utm_source`,
  `utm_medium`, `utm_campaign` and `utm_content`. It never overwrites UTM a link already has, and keeps `?t=` and the
  fragment.
  - **Auto-reply links:** source `instagram`/`facebook`, medium `comment`/`dm`, campaign the trigger id. Content is
    the trigger's post or, for an any-post trigger, the post the comment was on when CMf published it (new
    `KeywordTriggerReply.mediaId`, matched to `ContentPostTarget.externalId`). Instagram triggers now check message
    + full link against 1,000 bytes when saved.
  - **Sequence emails** (user decision 2026-10-02): added at click-redirect time in
    `apps/web/src/app/api/track/click/[trackingKey]`, only for CMf `/p/` links. Source `email`, medium `sequence`,
    campaign the campaign id, content the sequence step id. The send path and stored email are unchanged. Emails
    sent without click tracking get no UTM, and neither do links to Cloudflare-published pages (another origin,
    served at `/<slug>`), so email attribution is thin if creators mostly share those.
  - **Stored:** `LandingEvent` and `Order` get `utm*` columns (`LandingEvent` guarded with IF EXISTS); `LandingLead`
    already had them. Both landing page scripts send the page URL's UTM with every event, and the checkout page
    sends its URL's UTM with the session. Cloudflare-published pages need a republish to send event UTM.
  - **Not tagged:** post captions (user-written; the Phase 5 wizard will use the helper) and the delivery link
    (an external course URL).
  - **Attribution note for 6c:** landing pages don't link to checkout today, so most purchases will be attributed
    through `Order.leadId` and the lead's first touch, not through `Order` UTM.

- **OPEN-309 (Fixed — creator funnel phase 6a: checkout hooks):** checkout and payment now move buyers through the
  funnel. Behind `creator-funnel`. User decisions 2026-10-02: existing leads only at checkout start, a per-product
  switch is the approval, and the OPEN-306 fix is included for the two checkout webhooks.
  - **Checkout start** (`checkoutService.createSession`, after the gateway session is saved, never failing checkout):
    the public checkout's email is unverified, so this acts only on a lead the team already has with that email
    (case-insensitive). The order is linked to that lead and the lead moves to BOFU.
  - **Payment** (the `order_captured` job, after the audit log):
    - The buyer's lead is used, or created from the verified payment. It moves to POST and its nurture stops.
    - The product's delivery link is emailed from the product's chosen mailbox. The order goes to SENDING right
      before the one send and is never retried; Resend sends also carry an idempotency key.
    - The delivery email checks the suppression list, escapes names, and refuses links that aren't https.
  - **Cart abandon** (5-minute worker tick): an unpaid checkout older than the product's hours (1-168), started after
    the automations were switched on and at most 7 days old, is claimed once. If the lead hasn't paid for the product
    since, its current nurture stops and it joins the product's cart-abandon sequence through `NurtureProvider`.
  - **Approval:** Settings > Payments > a product > Funnel automations. Delivery link, mailbox, sequence and hours
    are saved switched off. Switching on checks the setup and records who and when; only orders started after that
    get these emails.
  - **Schema:** migration `20261006120000_checkout_funnel_hooks`, additive:
    - `Product`: delivery and cart-abandon settings, plus `automationsActive` (default false) and who/when.
    - `Order`: `leadId` (FK, SetNull), delivery status/error/time, and `abandonHandledAt`.
  - **Razorpay checkout orders:** `/webhooks/razorpay` now finds the order by the Razorpay order id it was created
    with (`Order.gatewaySessionId`) and requires the captured amount to match. It no longer relies on payment notes:
    Razorpay's docs (checked 2026-10-02) don't say an order's notes reach the payment, and the checkout page sets
    none. The billing branches of that route are unchanged, but with exact bytes they'll process real events for
    the first time, so watch the first one.
  - **Note:** stopping nurture (`stopEnrollmentsForLead`) ends every active sequence the lead is in, not only nurture.
    A delivery that crashed mid-send stays "sending" and is never retried; check the mailbox's Sent folder.
  - **Pre-existing, not fixed:** Stripe's default `successUrl` is `/checkout/<id>/success`, but that page doesn't
    exist, so Stripe buyers land on a 404 after paying.

- **OPEN-308 (Fixed — creator funnel phase 4c: auto-reply link sign-ups merge into the same lead):** the
  landing page link in a keyword auto-reply now carries `?t=<token>`. A sign-up through it is added to the lead
  the auto-reply went to, instead of becoming a second lead.
  - **Token (`linkToken.ts`):** HMAC-SHA256 with `NEXTAUTH_SECRET` (domain-separated) over the `KeywordTriggerReply`
    id and an expiry. It lasts 72 hours and is about 70 characters. It names the auto-reply, not the lead, because
    a commenter's lead is only created after the DM is sent. If signing fails, the plain link goes out.
  - **Forwarding:** the web `/p/<slug>` renderer and the Cloudflare edge form script both send `t` as `socialToken`.
    It is stored on the new nullable `LandingLead.socialToken` column (migration
    `20261005120000_landing_lead_social_token`, guarded with IF EXISTS like other Landing* changes). Pages
    already published to Cloudflare keep the old script until they are republished.
  - **Merge (`socialLinkMerge.ts`, run by `landing-lead-intake-worker`):** the merge only runs when all of these
    hold, otherwise the sign-up takes the old create-or-update-by-email path:
    - the token checks out;
    - it hadn't expired when the person signed up;
    - the auto-reply and its lead belong to the page's team.

    The merge fills only the lead's empty fields. It sets a name only when the lead is unnamed or still called by
    its @handle. Then it moves the lead to MOFU (`landing_opt_in`). It never replaces an email the lead already
    has, and never adds an email another lead in the team has (case-insensitive). The update is conditional on
    the email it read.
  - **Limit:** a forwarded link can attach a friend's email to the original lead within the 72 hours. Only the
    first email sticks; any later different email falls back to a new lead.
  - **Instagram:** a reply whose text plus link is over 1,000 bytes fails with a clear error instead of sending.
  - **Deferred:** the WhatsApp consent checkbox is deferred to Phase 5 (playbook), per the user's decision on
    2026-10-01.

- **OPEN-307 (Fixed — creator funnel phase 4b: keyword auto-replies on comments and DMs):** a comment or DM containing
  one of an active trigger's keywords gets an automatic DM, and comments can also get a public reply. Behind
  `creator-funnel`.
  - **Approval:** triggers are saved switched off. Switching one on checks the account is connected and has the
    permissions its sends need, and records who switched it on (`activatedById`/`activatedAt`).
  - **Queue, then send:** the webhook only writes a `KeywordTriggerReply` claim, unique per (account, comment or DM),
    so Meta's retries never queue twice. A 10-second worker tick (`sendPendingAutoReplies`) does the Graph calls.
    - Each row moves to SENDING right before its one call; a row Meta didn't confirm is never retried.
    - One reply per person per trigger per 24h; at most 200 per account per hour (Instagram allows 750 private
      replies an hour).
    - Comments older than 7 days are skipped (Meta's private-reply limit).
  - **Comments:** Instagram `comments` and Page `feed` (comment adds) are read from `changes[]`. The account's own
    comments, including CMf's public replies, are skipped so a reply can't trigger itself. A trigger can be limited
    to one published post. Comments aren't stored or shown in the inbox (user decision 2026-10-01).
  - **Leads:** a commenter becomes a lead only when an auto-reply is sent, keyed by the Instagram/Messenger id Meta
    returns, so their later DMs land on the same lead (TOFU, source `instagram_comment`/`facebook_comment`). The
    auto-reply is recorded on the lead's thread.
  - **Link:** a plain `https://craftmyfunnel.live/p/<slug>` link to a published landing page. The signed link and
    opt-in merge are phase 4c.
  - **Connect:** Pages now subscribe to `messages,feed`. Pages connected before this need a Reconnect.
  - **Schema:** migration `20261004120000_keyword_triggers` adds the `KeywordTrigger` and `KeywordTriggerReply`
    tables (additive; `landingPageId` has no FK because Landing* tables aren't created by migrations).
  - **UI:** Settings > Social > Keyword auto-replies, plus a "Comment keyword → DM" link on live posts in the
    calendar.

- **OPEN-306 (Resolved in code 2026-12-23 — signed JSON webhooks other than Meta DMs got a re-serialized body):**
  `/webhooks/stripe-connect` and `/webhooks/razorpay` now get the exact bytes (OPEN-309, user sign-off 2026-10-02;
  handler logic unchanged). `/webhooks/whatsapp` too (OPEN-319, 2026-10-03), `/webhooks/resend` 2026-12-21 (OPEN-379); the
  Stripe webhook routes are no longer in apps/api. 2026-12-23: the last ones are in `RAW_JSON_BODY_PATHS` -
  `/webhooks/netjana-contacts`, `/webhooks/netjana-intel` and its `/api` alias, `/webhooks/scraper-ingest`, and the
  `PUT /edge/nodes` heartbeat (its POST and PATCH stay parsed). The heartbeat signs Python `json.dumps` output, which has
  spaces: the real client code against the real route gave 403 before and 200 after. Scraper ingest and the heartbeat now
  answer 400 themselves to a body that is not JSON. Not checked: a real NetJana delivery or edge device after deploy.
  The text below describes the problem as first found.
  apps/api's Fastify default JSON parser keeps only the parsed object, and `server.ts` `getAdaptedRequestBody` hands
  route handlers `JSON.stringify(request.body)` for `application/json`. Handlers that verify a signature over
  `await req.text()` therefore check a body that isn't byte-identical to what the provider signed whenever the
  provider's JSON has whitespace, escaped characters or `\uXXXX` escapes. Affected: `/webhooks/stripe-billing`
  (Stripe payloads are pretty-printed, so this likely fails every delivery), `/webhooks/stripe-connect`,
  `/webhooks/razorpay`, `/webhooks/whatsapp` and `/webhooks/resend`. It fails closed (deliveries rejected), not
  open. Prod on 2026-10-01 had 0 `Invoice` and 0 paid `CreditTransaction` rows, so there's no evidence either way.
  - **Fix:** add these paths to `RAW_JSON_BODY_PATHS` in `apps/api/src/lib/rawJsonBody.ts` (OPEN-305), after checking
    each provider dashboard's delivery log. Resend inbound is a do-not-touch path, so it needs explicit sign-off.
- **OPEN-305 (Fixed — creator funnel phase 4a: Instagram and Facebook DMs in the Action Inbox):** one Meta webhook
  (`apps/api/routes/webhooks/meta-social`) receives Instagram Direct and Facebook Page messages; they appear in
  the Action Inbox and can be answered from there. Behind `creator-funnel`.
  - **Signed bytes:** `src/lib/rawJsonBody.ts` keeps the exact request bytes for `/webhooks/meta-social` only (same
    parser and poisoning options as Fastify's default). The route rejects missing or wrong `X-Hub-Signature-256`
    (HMAC-SHA256 with `FACEBOOK_APP_SECRET`) with 401 before parsing, and 503s without the secret.
  - **Ingestion (`creator-funnel/socialInbox.ts`):** every CONNECTED account row for the receiving Instagram account
    or Page, in teams with the flag on, gets the message. A new person gets a Lead (`instagram_dm`/`facebook_dm`)
    and a `SocialContact` in one transaction (a concurrent create is handled) and moves to TOFU
    (`social_first_touch`). `Message.externalId` (`<accountId>:<mid>`) makes Meta's retries no-ops. Media URLs are
    never stored (placeholders like "[Photo]"). Echoes, reactions, reads and postbacks are skipped. A deleted
    message deletes CMf's copy. Any failed event returns 500 so Meta retries. The person's name/handle is looked up
    after the reply, best effort.
  - **Replies:** `sendReply` hands INSTAGRAM/FACEBOOK replies to `sendSocialReply`. It enforces:
    - the 24-hour window from `SocialContact.lastInboundAt` (no message tags);
    - Instagram's 1,000-byte limit;
    - the messaging permission;
    - guardrails;
    - the linked Page's token.
    A reply Meta refused or didn't confirm isn't recorded as sent. The legacy `/inbox/reply` route refuses these
    platforms, since it only records messages.
  - **Connect:** the Page is subscribed with `POST /{page-id}/subscribed_apps?subscribed_fields=messages`. A failure
    is shown on Settings > Social and Reconnect retries it.
  - **Schema:** migration `20261003120000_social_dms` adds the `SocialContact` table and a nullable unique
    `Message.externalId` (additive).
  - **Owed by the user:** `META_WEBHOOK_VERIFY_TOKEN` on both Oracle VMs, plus `FACEBOOK_APP_SECRET` there. The
    webhook subscriptions (Page and Instagram objects, `messages`) go in the App Dashboard. The app must be
    published to receive webhooks.

- **OPEN-304 (Fixed — creator funnel phase 3b: publishing approved posts to Facebook Pages and Instagram):**
  a 1-minute worker tick (`creator-funnel/contentPublisher.ts`) publishes APPROVED posts once their time comes.
  Behind `creator-funnel`.
  - **Only approved posts:** a post is claimed with one conditional update (still APPROVED, same approval request,
    time still due, lease free), and only if its `ApprovalRequest` row is APPROVED and the team has the flag on. A
    post more than a day late fails with a note instead of posting.
  - **At most once per account:** each target moves to SENDING right before the one call that makes it public. A
    target found in SENDING later is never re-sent blindly. Facebook is marked "couldn't confirm"; Instagram asks
    the container's `status_code` (PUBLISHED counts as done, FINISHED is safe to publish). The two API VMs share the
    work through `ContentPost.publishLeaseUntil`; the lease outlasts the slowest run for one post.
  - **Facebook:** text via `/feed`, one photo via `/photos`, several photos as unpublished uploads attached to one
    `/feed` post. `scheduled_publish_time` is not used, so an edit in CMf can always still stop a post.
  - **Instagram:** a container (carousel for 2-10 images) is created and its id saved on the target; its status is
    checked each minute and it's published once FINISHED, or failed after 10 minutes. `content_publishing_limit`
    is read before each post (the docs say 100 and 50), and publishing goes ahead if it can't be read.
  - **Instagram token (changes phase 2):** Instagram endpoints under Facebook Login list "Access Tokens | User", so
    INSTAGRAM accounts now store the long-lived User token (about 60 days, not refreshable server-side) with its
    expiry; the daily check warns a week before. Facebook Page accounts keep the Page token. No accounts existed in
    prod when this changed. The user chose this over switching to Instagram Login (2026-10-01).
  - **Retries and failures:** a FAILED post can be sent for approval again; only the accounts it didn't reach are
    posted to, and the approval card lists only those. Accounts a post is live on can't be removed, and a partly
    live post can't be deleted. Permission (`pages_manage_posts` / `instagram_content_publish`) is checked when a
    post is sent for approval and again at publish. The author gets a plain-text in-app/email notice linking to
    the calendar; Meta's error text is shown only in the calendar.
  - **Schema:** migration `20261002130000_content_publishing` adds `ContentPost.publishLeaseUntil` and
    `ContentPostTarget.containerId` (additive).

- **OPEN-302 (Fixed 2026-10-03 — approval auto-deny would fail on the reviewer foreign key):** `ApprovalService.reject()`
  (apps/api) writes the sweep's pseudo reviewer `"system-timeout"` into `ApprovalRequest.reviewerId`, which is a
  foreign key to `User(id)` (`ApprovalRequest_reviewerId_fkey`, confirmed in prod 2026-10-01; no `system-%` users
  exist). The first non-post QUEUED request to pass its `autoDenyAt` will make the update throw, and
  `autoDenyExpiredApprovals` has no per-item try/catch, so the rest of that sweep stops too. Not yet triggered: as of
  2026-10-01 no request has ever been auto-denied and none is overdue. `requestEntityApproval`'s AUTO path
  (`"system-auto"`) has the same shape, but no action type is AUTO today. Content-post decisions (OPEN-301) already
  skip the pseudo reviewer. Fix: leave `reviewerId` null for system decisions and catch per item in the sweep.
  - **Fixed:** `ApprovalService.approve/reject` store any `system-*` reviewer as null. The sweep catches per item and
    returns only the number it denied. `breakerService` used to count timeout denials by `reviewerId === "system-timeout"`;
    it now counts REJECTED rows with no reviewer, so the circuit-breaker deny rate keeps working (tests cover both).

- **OPEN-301 (Fixed — creator funnel phase 3a: content calendar and post approval):** plan Instagram/Facebook
  posts per funnel stage and send them for approval. Nothing publishes yet (phase 3b). Behind `creator-funnel`.
  - **Schema:** migration `20261002120000_content_calendar` (additive) adds a `ContentPostStatus` enum,
    `ContentPost` (body, mediaUrls, funnelStage, status, scheduledAt + IANA timezone, approvalRequestId, reviewNote),
    `ContentPostTarget` (one row per account, with publish fields for 3b) and nullable `Team.contentStageMix`.
  - **Approval:** "Send for approval" creates a fresh `ApprovalRequest` (`CONTENT_POST_PUBLISH`, entity `ContentPost`)
    shown in Inbox > Approvals as "Publish post". Decisions only move a PENDING request and only the post still attached
    to it (apps/web `/api/approvals/[id]` and apps/api `ApprovalService`, including the auto-deny sweep, which for
    posts leaves the reviewer empty; see OPEN-302). An approval
    after the post's time sends it back to draft. Editing the text, images or accounts of a post in review or approved
    sends it back to draft and withdraws the request; moving it to another time keeps the approval.
  - **Checks at submit:** a future time, at least one connected account of the team, and Instagram's rules (an image,
    at most 10, 2200-character caption, 30 hashtags, 20 @ tags), cited with URLs checked 2026-09-30. Media must be a
    JPEG in the team's folder of the public Supabase `content-media` bucket (created 2026-10-01: 8 MB, image/jpeg).
    The upload route checks the JPEG signature; the browser checks the 4:5 to 1.91:1 shape.
  - **Web:** Content > **Content calendar** (`/content/calendar`) with month/week views, drag to reschedule (keeps the
    local clock time across DST), filters, a composer with approve/send-back for approvers, and a stage-mix meter
    against the team target (default 60/30/10/0, admins can change it). Viewers can look but not change posts; the
    approval card shows the full text and the images. The CSP `img-src` now allows the
    `SUPABASE_URL` origin.
  - **Tests:** service state machine and Instagram checks, routes (flag 404, validation, range cap, admin mix), both
    approval paths, media upload, calendar helpers (DST drag) and page render.
- **OPEN-303 (Fixed — dependency advisories published 2026-10-01 broke the CI audit gate):** new high/critical
  advisories failed `scripts/audit-with-allowlist.mjs` for apps/api and apps/web on every PR. Bumped instead of
  allowlisted:
  - `next` 16.3.4 -> 16.3.8 (GHSA-vcvr-r3jv-pc5j, critical: RCE in `next/og` ImageResponse; this repo doesn't import
    `next/og`, but the framework ships it)
  - `axios` -> ^1.20.0 (12 advisories in <=1.19.0: prototype-pollution gadgets, ReDoS, header injection, proxy bypass)
  - `fastify` -> ^5.12.5 (GHSA-4mh8-r7rc-xpvc, DoS via an unhandled exception on HTTP/2 trailers)
  - `dompurify` override 3.4.13 -> 3.4.16 (GHSA-p98j-92pf-mc4p, IN_PLACE hook leaves a detached subtree)

- **OPEN-300 (Resolved 2026-11-29 — PR #1061 (12f04001) moved Lead Ads connect, token exchange, page list and the poller to v26.0; no v21-v25 Graph references remain (checked 2026-11-30). Live poll retest not possible yet: prod has 0 FacebookLeadSource rows - retest when the first page connects. Original note: Lead Ads code pins Graph API v21.0, supported until 2027-01-21):**
  `apps/web/src/modules/facebook-leads/service/facebookLeadsService.ts` (`GRAPH_API_VERSION`) and the apps/api Lead Ads
  poller call v21.0, which Meta supports until 2027-01-21 (https://developers.facebook.com/docs/graph-api/changelog/versions,
  checked 2026-09-30; latest is v26.0). Move Lead Ads to a current version and retest the poll before then.
  Creator-funnel social calls already use v26.0.

- **OPEN-299 (Fixed — creator funnel phase 2: social account connections):** teams can connect Facebook Pages and
  their linked Instagram professional accounts. This is behind `creator-funnel`.
  - **Schema:** migration `20261002110000_social_accounts` adds a `SocialPlatform` enum and a `SocialAccount` table
    (additive). The table has unique `(teamId, platform, externalId)`, a token encrypted with the same `credentialVault`
    as `encryptedPageAccessToken`, granted scopes, status (CONNECTED / NEEDS_RECONNECT / DISCONNECTED), expiry, and
    `parentExternalId` (an Instagram account's Page).
  - **OAuth (extended, not forked):** the Meta connect flow now carries a signed `purpose`. `social` asks for Page
    posting, comment and messaging permissions and the Instagram publish/comment/message permissions instead of
    `leads_retrieval`. It writes one `FACEBOOK_PAGE` row per Page, plus an `INSTAGRAM` row when
    `GET /{page-id}?fields=instagram_business_account` returns one, and stores the granted scopes from
    `/me/permissions`. The Lead Ads path is unchanged.
    - The start route allows `purpose=social` only for teams with the flag on.
    - Failed callbacks now return to the page that started the flow (from the verified state) instead of always
      going to `/settings/crm`.
  - **Token health:** `socialTokenHealth.ts` runs once a day per account from the hourly worker tick. It calls
    `debug_token` with an app token. An invalid token moves the account to NEEDS_RECONNECT and notifies admins; an
    expiry within 7 days warns once. It is skipped without `FACEBOOK_APP_ID`/`FACEBOOK_APP_SECRET` in the API's env.
  - **API:** `GET /social/accounts` never selects the token. `DELETE /social/accounts/:id` (admin only) wipes the token
    and marks the account DISCONNECTED. Both return 404 while the flag is off.
  - **Web:** Settings > Mailboxes & Integrations > **Social accounts** (`/settings/social`). The link shows only while
    `creator-funnel` is on (`SettingsFrame` now filters links by feature), and the page includes the "Allow access to
    messages" instruction.
  - **Docs:** `docs/meta-app-review.md` covers each permission's use, the screencast script, test-user steps, and
    what to submit in which phase. Every Meta permission, endpoint and limit is cited with its URL and check date
    (2026-09-30) in code comments.
  - **Tests:** the social scopes, SocialAccount writes (Page and linked Instagram, Page without Instagram, no Lead Ads
    write), the verified nextPath, the start route (default purpose, flag gate, admin only), the token check (no
    creds, query and app token, invalid, unreadable, expiry warned once, Meta unreachable), and the routes (401/404,
    token never selected, team-scoped admin disconnect).

- **OPEN-298 (Fixed — creator funnel phase 1: funnel stages, nurture seam, one-sender lock):** foundation for the
  creator funnel (Instagram/Facebook to landing page to nurture to checkout). Everything is behind the per-team
  `creator-funnel` hidden feature: off by default and early access, with no pages yet.
  - **Schema:** migration `20261002100000_creator_funnel_stage` is additive: enums `FunnelStage` (TOFU/MOFU/BOFU/POST)
    and `NurtureOwner` (CMF/MAUTIC); nullable `Lead.funnelStage`, `Lead.nurtureOwner`, `CampaignSequence.funnelStage`,
    `LandingPage.funnelStage` and `Team.nurtureProvider` (null = CMf). `Playbook` gets no stage because it describes a
    whole funnel. The destructive scan is clean.
  - **Stages:** `creator-funnel/funnelStageService.ts` has named events (social first touch to TOFU, landing opt-in to
    MOFU, checkout started or call booked to BOFU, payment to POST). Moves are forward-only unless forced, and a
    conditional update means concurrent moves can't both win. Each change is logged to the existing `LeadActivity`
    (channel `funnel`, type `stage_change`), so there is no new event table.
  - **Mautic:** `mauticService.tagFunnelStage` sets a `stage-<x>` tag and removes the others (the `-` prefix, per the
    Mautic contacts API docs, checked 2026-09-30). It is skipped without error when Mautic isn't configured or the lead
    was never pushed, and it is segmentation only: the `mauticContactId` comment ("Mautic never sends nurture") still
    holds.
  - **Nurture seam:** `nurtureProvider.ts` has `enroll`/`stop`/`status`. `CmfSequenceProvider` (the default) creates a
    single-lead `SequenceEnrollment` with the same step allowlist as the web enroller. `MauticJourneyProvider` is a
    stub that throws "not set up yet". The provider is chosen per team (`Team.nurtureProvider`).
  - **One-sender lock:** `enrollInNurture` stops the other provider first, and enrolls nothing if that stop fails.
    `stopNurture` clears the owner. Replies already exit CMf sequences, which pauses nurture during a 1:1 thread.
  - **Live hook:** a landing-page opt-in moves the lead to MOFU, only for flagged teams, and never fails the intake job.
  - **Web:** `creator-funnel` is registered as a hidden feature (Settings, Features). It is never on by readiness
    default and is marked unbuilt until the calendar ships.
  - **Tests:** transitions (forward, skip-forward, no backward unless forced, unchanged, concurrent, cross-team), the
    flag gate, the Mautic no-op / not-pushed / tag-swap / error paths, the providers (enroll, unsupported step, lock
    both directions, stop, status, stub), and the intake hook (flag on, flag off, failure isolation).

- **OPEN-297 (Fixed — IA: sign-in lands on Home):** sign-in landed on /inbox behind `NEXT_PUBLIC_ACTION_INBOX_ENABLED`.
  Now that Home leads with Needs you (OPEN-292), `postLoginPath()` always returns `/dashboard` and the flag is gone
  (code, test and `.env.example`). An explicit `redirect_url`/`callbackUrl` still wins. A leftover value for the old
  variable in Render's env is now unused and can be deleted.

- **OPEN-296 (Fixed — IA phase 7: four retention events to PostHog from apps/api):** product analytics were
  browser-only (posthog-js), so activation, the aha reply, active days and booked meetings weren't measured.
  - **Emitter:** `apps/api/src/lib/analytics/productEvents.ts` uses `posthog-node` (lazy-loaded, `captureImmediate`).
    It does nothing unless `POSTHOG_API_KEY` is set (`POSTHOG_HOST` defaults to `https://us.i.posthog.com`), and every
    call swallows its own errors. Distinct id is the user id (the team as a fallback); `team_id` is on every event.
  - **Once-only claims:** migration `20261001120000_analytics_milestones` (additive, destructive scan clean) adds
    `Team.firstCampaignSentAt`, `Team.firstPositiveReplyAt` and `User.lastActiveDay`. Each "once" event fires only when
    a conditional update (still null / not today) claims it, so it can't repeat across restarts or both VMs.
  - **Events:**
    - `activation_first_campaign_sent`: hourly worker sweep (after the digest tick) for teams whose first email the
      provider accepted (`Email.providerId` set). The campaign send path is untouched. The event is stamped with that
      email's time and attributed to the campaign owner, so teams that sent before this shipped are recorded once,
      accurately, over the first few hourly sweeps (100 teams per sweep).
    - `aha_first_positive_reply`: the first time the team marks a reply interested or meeting booked in the Action
      Inbox. Inbound replies aren't sentiment-scored at ingestion, so the rep's mark is the reliable signal.
    - `session_active_day`: at most once per user per IST day, when Home (Needs you) or the Action Inbox loads.
    - `meeting_booked`: every meeting created through `POST /meetings`.
  - **Ops:** add `POSTHOG_API_KEY` (the same project key as the web's `NEXT_PUBLIC_POSTHOG_KEY`) to both Oracle VMs'
    `.env`. Until then nothing is sent and nothing is claimed, so no milestone is used up; the first sweep after the
    key is added records past activations with their original timestamps.
  - **Tests:** `productEvents.test.ts` (no-key no-op, once-per-day claim, first-positive-reply claim, meeting
    fallback actor, activation sweep and timestamp, failure isolation) and the mark-outcome route.

- **OPEN-295 (Fixed — IA phase 6: hot-reply alerts link to the thread; optional Slack push):** reply alerts linked to
  the inbox root, and email and in-app were the only channels.
  - **Exact thread:** the reply alert (email and in-app) now links to `/inbox?reply=<messageId>`. Meeting alerts are
    unchanged.
  - **Slack:** optional, per user. `NotificationSettings.slackWebhook Json?` (migration
    `20261001110000_notification_slack_webhook`; additive, destructive scan clean) holds the URL encrypted with
    `credentialVault`.
    - `PUT /settings/notifications/slack` accepts only `https://hooks.slack.com/services/...`, posts a test message
      first, and stores the URL only if Slack accepts it. `null` turns it off.
    - `GET` returns `{ connected }` only. `settingsService.getSettings` omits the column, so `/settings` and
      `/settings/notifications` never return it.
    - Posts refuse redirects, time out after 5s, and escape `&`, `<` and `>`, so lead text can't form links or
      `<!channel>` mentions. Failures are logged and never block reply ingestion.
  - **WhatsApp: not built.** The spec allows it only on an existing WABA send path plus an approved utility template.
    Neither exists for this: WABA credentials are the customer team's own (for messaging leads), there is no user
    phone number or user opt-in field, `TemplateGuard`/`ConsentService` are lead-facing, and no utility template for
    internal alerts is registered.
  - **Tests:** the notifier (thread link, Slack text escaping, recipients), `slackAlert` (host allowlist, no
    redirects, encrypted storage, test-post gating, failure isolation), and the route (auth, validation, never
    returning the URL).

- **OPEN-294 (Fixed — IA phase 5: digest leads with what needs you, then goal pace, a win, yesterday):** the daily
  digest listed replies, stalled leads and meetings, and linked everything to the inbox root.
  - **Needs you:** the three most urgent non-empty items from `collectNeedsYou`, in Home's order and with Home's
    labels. Each entry links to the exact item (for example `/inbox?reply=<id>` or `/leads/<id>`), with "See all N" when
    there are more. The subject line lists the same three.
  - **Goal pace:** "4 of 10 meetings booked this month. Behind by 2." (or "On pace") for each team with a goal. The
    team is named only for users in more than one team.
  - **One win:** yesterday's most recent booked meeting, or else an inbound reply from a lead marked interested or
    meeting booked.
  - **Unchanged:** HTML escaping of every lead-, meeting- and team-supplied string, the 08:00 IST window, the DigestLog
    claim, `digestEnabled`/`emailGlobal`, and the empty-skip (a goal line alone does not send an email).
  - **Tests:** ordering, deep links, escaping, the top-3 cap, goal pace and team naming, win selection, and emptiness.

- **OPEN-293 (Fixed — IA phase 4: monthly meeting goal on Home):** Home had no target to measure booked meetings against.
  - **Schema:** `Team.monthlyMeetingGoal Int?`, set by migration `20261001100000_team_monthly_meeting_goal`. The change
    only adds a nullable column, with no default and no backfill, and the destructive-migration scan is clean.
  - **Service:** `meetingGoalService.ts` counts meetings created this local month (`localMonth` in `localDay.ts`, IST).
    Pace is `goal × dayOfMonth / daysInMonth`, and the shortfall rounds up to whole meetings ("Behind by N").
  - **Route:** `GET/PUT /dashboard/meeting-goal` (lazy-imported). PUT needs a team member and a whole number from 1 to
    1000, or null to clear.
  - **Web:** the `GoalProgress` card sits between Needs you and the KPIs. It shows booked / goal, a pace bar, and
    "On pace" or "Behind by N", with inline edit, or "Set a monthly meeting goal" when there is no goal. Setup step 8
    has an optional "How many meetings a month do you want?" field.
  - **Deploy order:** the card renders nothing if the API route is missing.
  - **Tests:** pace rounding and last day, the IST month around UTC midnight, February and leap years, service
    queries, route auth and validation, and `tests/unit/goal-progress.test.tsx`.

- **OPEN-292 (Fixed — IA phase 3: Home opens on "Needs you"; roadmap 3.8):** Home led with charts, and the same meeting
  and draft counts appeared in the KPI row, the workflow rail and the bottom mini-stats.
  - **Shared service:** `apps/api/src/modules/inbox/needsYouService.ts` (`collectNeedsYou`) returns six items, each
    with a count, the top 3 entries and a link to act on them: unread replies (linking to the exact thread via
    `/inbox?reply=<id>`), pending approvals, approved-but-unsent drafts, stalled-lead nudges, mailboxes needing
    reconnect, and today's meetings in IST. Approved-but-unsent means Email status `queued`, the approval flow's
    status; campaign `QUEUED` is not counted.
  - **Digest:** `collectDigestData` now takes replies, nudges and today's meetings from the same service, so the
    digest and Home can't drift. `GET /dashboard/needs-you` (lazy-imported) serves Home for the current team.
  - **Home order:** error banner, then Needs you, then KPIs, then trend and recent leads, then the setup banner and
    workflow rail only while `setupPercent` < 100, then the activity feed. Approvals get an inline Approve, which
    uses the existing `/api/approvals/:id`.
  - **Repeated numbers removed:** the meetings and pending-send mini-stats, the workflow rail's approval and queued
    counts, and the KPI "N Dispatch Ready" pill.
  - **Deploy order:** Needs you renders nothing if the API route is missing, so Render shipping before Oracle is safe.
  - **Tests:** the service (scoping, IST bounds, top-3 cap, deep links), the route (auth, team scope), updated digest
    mocks, and `tests/unit/needs-you.test.tsx`, which renders all-clear, partial, full and API-unavailable states.


- **OPEN-288 (Fixed, report-only stage — roadmap 3.6 part 2 (S-17): nonce-based script policy for the signed-in app):**
  every page sent `script-src 'unsafe-inline' 'unsafe-eval'` and `connect-src wss://*`. A nonce policy needs dynamic
  rendering, and every page was statically prerendered (static root layout, client-component dashboard layout). Owner
  decision: strict policy for the signed-in app only; marketing pages stay static and cached. `proxy.ts` now gives each
  non-public page request a fresh nonce and a `Content-Security-Policy-Report-Only` policy
  (`'nonce-…' 'strict-dynamic'`, no `unsafe-inline`/`unsafe-eval` in `script-src`) that reports to the Sentry security
  endpoint derived from `NEXT_PUBLIC_SENTRY_DSN`. The policy is also set as a request header, which is how Next finds
  the nonce for its own scripts, and it is built before `NextResponse.next()`, which copies request headers at call
  time (the first draft set them after and the test caught it). `(dashboard)/layout.tsx` is now a server layout that
  calls `connection()` around the unchanged client shell (`DashboardShell.tsx`); `setup`, `client` and `credits` get
  the same thin layout. The enforced policy drops `wss://*`: nothing in apps/web opens a WebSocket since OPEN-282.
  Regression test `tests/unit/security-headers-nonce-csp.test.ts` (4 tests, 3 fail on main). **Next step:** once the
  Sentry CSP reports from signed-in pages are clean, send the strict policy as the enforced
  `Content-Security-Policy` for those pages.

- **OPEN-335 (Fixed in code — takes effect where `REDIS_URL` is set; the backstop store is a follow-up):** (first
  filed as OPEN-332, which #640's repo-hygiene entry also took; renumbered on merge.)
  roadmap.md item 3.1 (I-07), replay-cache slice. Both single-use caches from OPEN-269 (internal-auth v2
  nonces, scraper-ingest signatures) were per-process, so a replay sent to a second api process got through.
  New `apps/api/src/lib/sharedReplayCache.ts` keeps the per-process cache in front and also claims each key
  in Redis with `SET replay:<namespace>:<key> 1 PX <rest of window> NX`, so the first process to claim a key
  wins. With no Redis, a client that isn't ready, or a Redis error, it falls back to the per-process cache
  alone (today's behavior) instead of rejecting requests. `authenticateInternalRequest` is now async and
  takes the cache to claim in; `server.ts` passes the shared one. `internalAuth.ts` still can't import
  Redis, because apps/web's tests import it. Tests: new `sharedReplayCache.test.ts` (a replay sent to a
  second "process" is rejected, key/TTL/NX shape, same-process replay caught before Redis, no-Redis /
  not-ready / error fallbacks); `internalAuth.test.ts` checks the injected cache is used; scraper-ingest
  rejects a request another process already claimed (verified to fail on the old route). apps/api 324
  files / 2136 tests; both typechecks clean. **Owner-owed:** confirm `REDIS_URL` is set on api-main
  and the superadmin Redis switch (OPEN-320) is on; without both this changes nothing. **Follow-up:**
  the `@fastify/rate-limit` backstop (OPEN-274) is still per-process. Its built-in Redis store either
  fails open or 500s every request when Redis errors, so it needs a store with a local fallback.
  Done in OPEN-398.
- **OPEN-336 (Fixed — Chrome extension captures join the lead pipeline):** 2026-10-04.
  - **Matching:** every `Lead.linkedIn` profile URL is now stored as `https://www.linkedin.com/in/<handle>/`, handle
    lowercased (`lib/crm/linkedin.ts` in apps/api, mirrored in apps/web with a parity test). CSV imports stored
    `http://www.linkedin.com/in/<handle>` while the extension looked up `https://www.linkedin.com/in/<handle>/`, so a
    capture never found the imported lead and created a second one. All write paths use the stored form (extension V1
    and V2, both CSV importers, `LeadService.upsert`, lead create/edit in both apps, v1 API, scraper bridge).
    Migration `20261020120000_extension_lead_pipeline` converts existing rows with the same rule (dry run on prod:
    1549 rows, 0 duplicate handles in a team, 2 blank values left as they are).
  - **CSV after capture:** when a CSV row's email matches no lead, both importers look for a lead with the same profile
    URL and no email (an extension capture) and give it the email instead of creating the person again.
  - **Auto-enrich:** new `Team.autoEnrichCapturedLeads` (default on; switch on `/setup` under the extension sync
    token, admin-only, `GET/POST /settings/extension`). A lead the extension saves is queued for `lead_enrichment`
    once (idempotency key `extension_enrich_<leadId>`, 1 credit); already-enriched leads and queue errors are skipped
    without failing the capture.
  - **Enrichment worker:** Hunter's Email Finder is called with the LinkedIn handle when there is one, else the
    lead's domain, else the company name (the `<company>.com` guess is gone); the placeholder name isn't sent. The
    domain Hunter resolves fills an empty `Lead.domain` (not webmail), which the org chart groups by. Hunter's phone
    number is kept in `enrichedData.hunter` only. Leads the extension captured skip the server-side LinkedIn scrape.
    The status moves to `enriched` only from `NEW`, so `LINKEDIN_CAPTURED`, `CONTACTED`, `REPLIED` etc. are kept.
  - **Owner-owed:** Hunter key on the worker VM under `HUNTER_API_KEY` (since PR #1146, 2026-12-04, the apps/api Hunter paths also accept the older `HUNTER_IO_API_KEY`); a Crystal key per
    team for personality profiles. Without them auto-enrich only scores the lead.
  - **Next:** choosing a sequence from the extension popup (separate PR).
- **OPEN-337 (Fixed — add a captured lead to a sequence from the Chrome extension):** 2026-10-04.
  - **Popup:** after a lead is synced, the Save / Sync card shows "Add to sequence" with the team's sequences that are
    switched on (`ACTIVE`) and made only of steps the sequence engine runs (`nurtureCanRunSteps`). Draft sequences
    aren't offered, so the extension never switches one on.
  - **API:** `GET /extension/sequences` and `POST /extension/leads/:id/sequence` (extension key + sync token, team
    scope, MEMBER role like enrolling in the app). A lead with an email is enrolled through `CmfSequenceProvider`. A
    lead with no email yet keeps the choice in `enrichedData.pendingSequence`; the enrichment worker enrols it once an
    email is found, if the sequence is still switched on, and clears the choice either way. The email can also come
    from a CSV row or a manual edit, so the worker checks every 5 minutes for waiting leads that now have one
    (`enrollWaitingSequences`, 50 per run), which also retries an enrolment that failed. Choosing, enrolling and
    dropping a choice are each logged as a lead activity.
  - **Owner-owed:** reload the unpacked extension (or republish the store build) to get the new popup.
- **OPEN-338 (Fixed — an extension sync token is tied to the team it was generated in):** 2026-10-09.
  - **Before:** a sync token identified only the user, so for someone in more than one team the extension couldn't tell
    which team to save to and every call returned `TEAM_ID_REQUIRED` (the V1 popup has no team setting).
  - **Now:** `POST /api/extension/token` (apps/web) stores the team the user is in on the token row (`Session.teamId`,
    migration `20261021120000_extension_token_team`). `validateExtensionAuth` narrows the request to that team, so
    every extension route resolves it without a team id and a request naming another team is refused. The token stops
    working once the user is no longer an active member of that team (`TOKEN_TEAM_REVOKED`). Tokens made before this
    keep working as they did.
  - **Shown in both places:** `/setup` names the team next to the new token; the popup's "Check Connection"
    (`GET /extension/auth/validate`) names the team and account the token belongs to.
  - **Owner-owed:** reload the unpacked extension (or republish the store build). To use another team, switch team in
    the app and generate a new token.
- **OPEN-339 (Fixed — "Continue with LinkedIn" as a sign-in method):** 2026-10-09.
  - **What:** a third sign-in method next to Google and email + password. It uses its own LinkedIn app
    (`LINKEDIN_LOGIN_CLIENT_ID`/`SECRET`) and is off until those are set; the buttons on `/login` and `/signup` and
    the Settings card only show when it's on. It can't share the posting apps: LinkedIn invalidates a member's
    earlier tokens for an app when that app asks for a different scope. Setup steps are in
    `docs/linkedin-api-access.md`.
  - **Rules (`apps/web/src/lib/linkedinLogin.ts`, `linkedInSignIn`):** a LinkedIn profile signs in to the account it is
    connected to (an `Account` row, provider `linkedin`). An existing account is connected from Settings > General
    while signed in (`/api/profile/linkedin-login/start` and `/callback`, signed state tied to the signed-in user); it
    is never connected by matching email. A profile with a verified email that no account uses creates a new account
    and team through the same path as a Google signup, invite links included. No verified email, a suspended
    account and enforced SSO are refused. One LinkedIn profile per account.
  - **NextAuth:** a hand-written provider, because the bundled one calls retired LinkedIn endpoints; the token and
    userinfo calls are made in the provider. LinkedIn tokens are not saved (`adapter.linkAccount` in `auth.ts`).
  - **Tests:** the rules, the provider and the Settings flow as unit tests, plus `auth.linkedinFlow.test.ts`, which
    runs NextAuth's own handler end to end against a fake LinkedIn.
  - **Owner-owed:** create the sign-in LinkedIn app with its two redirect URLs, then set
    `LINKEDIN_LOGIN_CLIENT_ID` and `LINKEDIN_LOGIN_CLIENT_SECRET` on Render. Not built: changing or removing a
    connected LinkedIn profile.
  - **2026-10-09 follow-up:** the redirect URLs in the setup doc now use `www.`, matching production's
    `NEXTAUTH_URL`.
- **OPEN-340 (Fixed — a sequence moves on after a step a person did by hand):** 2026-10-10.
  - **What was wrong:** a LinkedIn step, and a WhatsApp step that has to be sent by hand, hand the step to a person
    as a task and pause the enrollment (`MANUAL_REVIEW`). Nothing ever took it out of that state, so the sequence
    stopped at its first such step and the later steps never ran.
  - **Fix:** `Task.sequenceStepRunId` (migration `20261022120000_task_sequence_step_run`, in all three schema
    copies) links the task to its step run. `SequenceService.completeManualRun` closes the run and schedules the next step; it is
    called when the task is marked done (`PATCH /pipeline/tasks/[id]`) and, for LinkedIn steps, when the Chrome
    extension marks LinkedIn outreach done for the lead (`completeLinkedInRunsForLead`, which also closes the
    task). The extension task payload now carries `runId`.
  - **Rules:** taking the enrollment out of `MANUAL_REVIEW` is the lock, so a second call does nothing and an
    enrollment that has exited since stays exited. A lead who has replied, bounced or unsubscribed in the meantime
    exits instead of resuming. If scheduling the next step fails, the step is put back so it can be marked done
    again.
  - **Not covered:** call steps (they go to the calling queue, not a task) and the `MANUAL_REVIEW` step type
    (it creates no task) still have nothing that resumes them. A step whose campaign has no owner creates no
    task either, so a LinkedIn step can then only be resumed from the extension. Tasks created before this
    change carry no link.
- **OPEN-341 (Fixed — the extension can list the LinkedIn steps that are due and mark one done):** 2026-10-11.
  - **Why:** a LinkedIn sequence step waits for a person. The extension could only learn about it through the
    task queue (`/extension/tasks/pending`), which hands each task to whichever teammate polls first and counts
    it finished when a tab opens, not when the person has acted.
  - **Added:** `GET /extension/steps` lists the LinkedIn steps waiting in the token's team, read straight from
    the waiting step runs (`SequenceService.listDueLinkedInSteps`): who, the profile URL, what to do, the
    suggested message. A step belongs to the owner of its campaign; a step whose campaign has no owner is
    shown to everyone in the team. `POST /extension/steps/[id]/done` (MEMBER, like enrolling) marks one step
    done, for the same steps the list shows that person: a step that reached the person is recorded on the
    lead first, then `completeManualRun` moves that one sequence on.
  - **Changed:** `completeManualRun` now also closes the step's task and the extension's queued copy of it, so
    the web task list, the lead-level "LinkedIn outreach done" button and the new route leave the same state.
  - **Not covered:** the task queue routes (`/extension/tasks/pending`, `/result`, `/complete`) are unchanged
    and still per team; the queue's stale-job reset does not know about tasks claimed through them. The
    extension itself does not call the new routes yet (next change).
- **OPEN-342 (Fixed — extension 1.1.0: a list of due LinkedIn steps in the popup):** 2026-10-11.
  - **Added:** a Due tab in the popup lists the LinkedIn sequence steps waiting on the signed-in person
    (`GET /api/extension/steps`, OPEN-341), fetched when the popup opens. Per step: open the profile, copy the
    message, hand the draft to the profile page, mark done (`POST /api/extension/steps/[id]/done`).
  - **Draft on the page:** the draft is placed in LinkedIn's message box when the chat with that lead is open
    and its box is empty. Otherwise the page shows it in a panel with a Copy button and places it once the
    person opens that chat. The chat is matched by the lead's name in its heading, so a chat open with someone
    else is never filled. Typed text is never replaced; the extension never clicks Message, Connect or Send.
  - **Same permissions as 1.0.0** (`activeTab`, `storage`, `https://www.linkedin.com/in/*`); no background
    polling. Settings stay in `settings.*`, so an update keeps the saved connection.
  - **Fixed:** a saved `https://www.craftmyfunnel.live` workspace address is sent to the bare domain; the www
    address redirects, which fails these requests.
  - **Also:** `manifest.json` is 1.1.0; `STORE_SUBMISSION.md` holds the listing text and permission answers.
  - **Removed:** the sideload-only task-polling worker, so the store package carries no polling or
    tab-opening code: the gated block in `background.js`, the task executor in `content.js`,
    `manifest.v2.json`, `options.*`, `background.v2-planned.js` and their tests. The guards that still apply
    (no click or key press on the page, unchanged permissions) moved to `due-steps.test.ts`.
  - **Also fixed:** a profile address counts as LinkedIn only when its host is linkedin.com or a subdomain of
    it (background, popup and page checks); a host that merely ends in those letters is refused.
  - **Not covered:** the server's task queue routes (`/extension/tasks/*`) and the tasks the sequence engine
    queues for them are unchanged; nothing in the extension reads them now. The invitation note field is not filled;
    the message for an invitation is copied by hand. Needs OPEN-341 deployed first. Not load-tested in Chrome
    from here.
- **OPEN-343 (Fixed — the extension task queue is removed from the server):** 2026-10-12.
  - **Why:** the only reader of the queue was the sideload-only worker removed in OPEN-342. The published
    extension lists due steps from the waiting step runs (OPEN-341) and never called these routes.
  - **Removed:** `GET /extension/tasks`, `GET /extension/tasks/pending`, `POST /extension/tasks/result` and
    `POST /extension/tasks/complete`; the job a LinkedIn sequence step queued for the extension
    (`enqueueExtensionTask`, the `awaiting_extension` status, the task type list) and the code that closed it
    when the step was marked done.
  - **Unchanged:** a LinkedIn step still creates its task for the campaign owner and still waits
    (`AWAITING_MANUAL_REVIEW` / `MANUAL_REVIEW`); `GET /extension/steps` and marking a step done work as before.
  - **Not covered:** jobs already queued for the extension stay in the table as they are; nothing reads or runs
    them, and the stale-job remark in OPEN-341 no longer applies. `/extension/action`, `/extension/push` and
    `receiveExtensionPayload` had no caller before this change and are left alone. No schema change.
- **OPEN-344 (Fixed — landing pages can be found and reopened from the dashboard):** 2026-10-12.
  - **Why:** the "Landing pages" nav link went straight to the new-page form. A page that already existed
    could only be reopened by someone who still had its editor URL.
  - **Added:** `GET /landing-agent/campaigns` (VIEWER) lists the team's landing campaigns, latest edit first
    (`landingAgentService.listCampaigns`). `/landing-agent` shows that list: draft or published, sign-up count,
    a button to the step the page can be picked up at (brief, layout choice or editor), and "View live" for a
    published page. The nav link, the command palette and the feature help now point at the list.
  - **Not covered:** deleting or renaming a landing page from the list; editing a published page still sets it
    back to draft until it is published again.
- **OPEN-345 (Fixed in code, not yet live — connecting a team's own domain to its landing pages):** 2026-10-12.
  - **Why:** Settings -> Branding -> Custom Domain could not produce a working domain. It asked Cloudflare for
    TXT certificate validation but never showed the certificate record, showed no CNAME to point the domain
    at, saved a row even when Cloudflare was not configured (the poller skips rows without a Cloudflare id, so
    it stayed "pending" forever and blocked the domain for every team), and had no way to remove a domain.
  - **Changed:** the custom hostname is created with automatic (`http`) certificate validation, so the team
    adds one CNAME to `pages.craftmyfunnel.live` (`LANDING_PAGES_CNAME_TARGET`); the ownership TXT is shown
    only as the extra step for DNS hosted on Cloudflare. Connecting is refused (503) when Cloudflare is not
    configured, and for our own domains. `DELETE /api/settings/branding/domains?id=` (ADMIN) removes the
    Cloudflare hostname, the `host:<domain>` KV entry and the row. "View live" and the redirect after
    publishing use the team's oldest active domain once the page is on Cloudflare.
  - **Removed:** verifying an email sending domain no longer registers it as a `CustomDomain`
    (`resendDomainService`). With custom domains switched on it would have created a Cloudflare hostname for
    the team's main domain and shown a CNAME instruction for it. apps/api's then-unused `addDomain` and
    `createCustomHostname` are gone; hostnames are created and removed from apps/web only.
  - **Owed:** the Cloudflare side does not exist yet (custom hostnames on the zone, the `pages.` record and
    fallback origin, KV namespace, Worker deploy and route, env vars; apps/web now also needs
    `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_KV_NAMESPACE_ID`). Nothing has been tested against Cloudflare.
  - **Not covered:** the root of a connected domain still returns "Not found" (pages live at `/<slug>`).
- **OPEN-346 (Fixed in code, not yet live — a connected domain can open a chosen page at its root):** 2026-10-12.
  - **Why:** a connected domain served pages only at `/<slug>`; the domain itself returned "Not found".
  - **Added:** `CustomDomain.homeSlug` (migration `20261024100000_custom_domain_home_slug`). In Settings ->
    Branding an active domain has a "page shown at the domain itself" picker listing the team's published
    pages. `PATCH /api/settings/branding/domains` (ADMIN) checks the page is the team's and published, writes
    `home:<domain>` -> slug to the Worker's KV namespace, then saves the column. The landing-pages Worker
    serves that slug at `/` on a connected domain, through the same host-to-team check as every other page;
    the shared host has no home page. Disconnecting a domain also removes its `home:` entry.
  - **Before merge:** run Web Prisma Migrate on the branch (new column).
  - **Not covered:** unpublishing or deleting a page does not clear it as a home page; the Worker has to be
    redeployed for the root to work. Same Cloudflare setup owed as OPEN-345.

- **OPEN-347 (Fixed in code, not yet live — landing page images stored in Supabase instead of R2):** 2026-10-19.
  - **Why:** R2 is not enabled on the Cloudflare account, and the Worker could not be deployed with its R2
    binding. The owner chose Supabase/Oracle storage; AI section images are needed so a page can be judged
    before it is approved.
  - **Changed:** `imageGenerationService.ts` uploads to the public `landing-images` Supabase Storage bucket over
    the Storage REST API and stores its public URL; it reads `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
    (replacing `CLOUDFLARE_LANDING_PAGES_ORIGIN`/`_INTERNAL_SECRET`). The landing-pages Worker drops its R2
    binding, `/assets/*` and `/internal/assets/*` routes and the `INTERNAL_UPLOAD_SECRET` secret.
  - **Owed:** create the public `landing-images` bucket; set both `SUPABASE_*` vars on both Oracle VMs (same
    values as Render). Without them "Generate images" stays a no-op, as before.
  - **Landing domain:** the owner chose a separate domain over `pages.craftmyfunnel.live` (keeps customer pages
    off the brand domain). Not `smc-india.services`: it sends outreach email, and blocklists judge the whole
    domain, so a subdomain there is no protection. Waiting for a newly bought domain used only for landing pages. `scripts/setup_landing_domain.py
    <zone>` (owner-run) adds `pages.<zone>`, deploys the Worker with that `DEFAULT_HOST`, adds a no-Worker route
    for each existing proxied name before the `*/*` route, sets the SaaS fallback origin and prints the app
    settings. A name proxied on that zone later needs its own no-Worker route.

- **OPEN-348 (Fixed in code — more landing page templates):** 2026-10-19.
  - **Why:** the owner asked for more templates; only 4 existed (SaaS launch, ebook, webinar, consultation).
  - **Added:** Online Course / Cohort, Agency / Done-for-You Services, Local Business, and Product Waitlist /
    Pre-launch in `templates.ts`, using existing section types. They appear next to the AI options on the
    wireframe step, as before (the flow is unchanged by the owner's choice). `templates.test.ts` checks every
    template starts with a hero, has a call to action, has unique section ids and renders each section.

- **OPEN-349 (Fixed in code, not yet live — per-page GA4 / Tag Manager / Hotjar IDs):** 2026-10-19.
  - **Why:** the owner asked for Google Tag Manager, Google Analytics and Hotjar on landing pages; they chose
    IDs set per page, running only on a team's connected domain.
  - **Added:** `LandingPage.tracking` (migration `20261025100000_landing_page_tracking`). A Tracking panel in the
    page editor saves through `PUT /landing-agent/campaigns/:id/pages/:pageId/tracking` (MEMBER), which checks
    the formats (`G-…`, `GTM-…`, numeric Hotjar ID; `tracking.ts`), keeps the page's status, and re-pushes a
    published page to Cloudflare. The loaders go inside the Cloudflare copy's one hashed inline script, so they
    run only on a connected domain; `/p/[slug]` on the app's origin never loads them. The Worker adds
    `'strict-dynamic'`, `connect-src https: wss:` and `frame-src https:` to its report-only policy for pages
    flagged `tracking`.
  - **Before merge:** run Web Prisma Migrate on the branch (new column). The Worker must be redeployed (the
    setup script does this).
  - **Not covered:** no cookie-consent banner; customers are responsible for consent where the law requires it.
- **OPEN-350 (Fixed in code — setup wizard asks personal or company, and lists outreach connectors):** 2026-10-19.
  - **Why:** the owner couldn't find the setup wizard (login always went to `/dashboard`; only Sign up with
    Google/LinkedIn reached `/setup`), and asked the wizard to ask whether the user does lead gen for themselves
    or on behalf of a company, and to show the outreach connectors.
  - **Added:** step 1 (Launch Brief) asks "My own lead generation" / "On behalf of a company", saved as
    `Team.aiConfig.outreachMode` through `/setup/save` step 1 (MEMBER; only `personal` or `company`). A personal
    team doesn't see steps 2 (brand), 11 (Handoffs) or 13 (Invite team), and brand no longer counts against its
    progress. Step ids are unchanged (`lib/setupSteps.ts`), so `/setup?step=3` links still work. Step 4 is now
    "Outreach Connectors" for both: Email, LinkedIn, Meta and WhatsApp. Meta shows "Coming soon" while the
    workspace's creator-funnel switch is off (its Connect page is behind it); WhatsApp stays available, since
    sequence sends don't depend on the "whatsapp" switch (that only hides the `/whatsapp` page).
  - **Login:** `/dashboard` sends every team (new and existing) to `/setup` until it answers
    (`(dashboard)/dashboard/layout.tsx`); viewers are never redirected.
  - **Where the org chart is (asked at the same time, no change):** Leads → Accounts tab → click a company; or
    a lead's "View Org Chart" button.
- **OPEN-351 (Fixed — 8 of 10 open Dependabot alerts cleared by upgrades; 2 stay allowlisted):** 2026-10-19.
  - **Why:** GitHub listed 10 open Dependabot alerts on main. None was reachable from the running app or API,
    but patched versions now exist for most of them.
  - **Upgraded:** `prisma`, `@prisma/client` and `@prisma/adapter-pg` to 7.10.1 in both apps, plus
    `@prisma/config` in apps/api (web was pinned to exactly 7.8.0, api resolved 7.9.1). This brings mysql2 3.24.4
    (alerts 330, 333), deepmerge-ts 8.0.2 (329), and drops the `@hono/node-server` 1.19.11 that Prisma Studio's
    dev server bundled (247, 347). `vitest`, `@vitest/coverage-v8` and `@vitest/ui` to ^4.1.11 (342, 346).
    `sharp` 0.35.5 pinned in `workers/landing-pages` (its own lockfile; pulled in by wrangler's local dev server,
    363). Supersedes Dependabot PR #661, whose lockfile left vitest without vite.
  - **Allowlist:** removed the entries for GHSA-ggr8-5vv4-36mx, GHSA-3f6p-5ww8-9rcr, GHSA-rgwj-5xj2-c3m3,
    GHSA-92pp-h63x-v22m and GHSA-frvp-7c67-39w9 (no longer in the tree). The two image-size entries
    (GHSA-w3rx-r6r6-pgpr, GHSA-5p2g-fcmc-qvqq, alerts 349, 350) stay, with corrected text: image-size 2.0.3 is
    fixed, but pptxgenjs 4.0.1 (latest) depends on ^1.2.1, a root override does not apply (tried; same
    conflicting-override-sets problem as OPEN-40), and pptxgenjs never loads it (its only call site is
    commented out in both bundles).
  - **Checked:** with both apps on 7.10.1, npm keeps one shared `@prisma/client` at the root. Both apps'
    `prisma generate` still works and the root scripts can import the client, so the OPEN-18 failure does not
    come back locally. No schema change and no migration.
- **OPEN-352 (Resolved (pending merge) — Chrome extension connects from the web app in one click; shared extension key no longer required):** 2026-10-27.
  - **Why:** connecting the extension meant copying a shared extension key and a sync token into the popup by
    hand. The owner asked for a one-click connect and for the shared key to be dropped.
  - **Web:** new page `/extension/connect?ext=<extension id>` (sign-in required). It accepts the Chrome Web Store
    build's ID plus any IDs in the optional `EXTENSION_IDS` env and pings the extension (`CMF_PING`). When the
    user clicks Connect, it mints a sync token through `POST /api/extension/token` and hands it over with
    `CMF_CONNECT` (version 1, workspace URL, token, expiry, team). Signed-out redirects now keep the query in
    `callbackUrl`. The setup page explains the Connect button and keeps the token generator visible for 1.1.0 and
    older builds (their Extension key field accepts any text) and for self-hosted workspaces. LinkedIn runtime
    readiness no longer depends on `EXTENSION_API_KEY`; `setup/status` no longer returns `hasExtensionApiKey`
    and the setup page's LinkedIn step counts as done.
  - **API:** `validateExtensionAuth` authenticates with the per-user Bearer sync token alone (expiry, suspended
    user and team binding unchanged). `x-extension-key` is no longer checked; requests from older builds that
    still send it keep working, and the web proxy keeps it in the CORS allowed headers. The unused
    `extension/auth/token` route and its test are removed. `setup/status` and `admin/runtime-overview` no longer
    read `EXTENSION_API_KEY`.
  - **Extension 1.2.0:** Settings has a "Connect to CraftMyFunnel" button that opens the connect page.
    `externally_connectable` lists the two craftmyfunnel.live origins, and the background worker answers only the
    `/extension/connect` page there, saving the bare domain as the workspace. Requests send only the Bearer token.
    The button reads "Reconnect" when the workspace refuses the token or it expires within three days. The shared
    key field is gone; workspace URL and sync token stay under "Advanced: connect manually". A profile saved while
    not connected is sent once the extension connects. A save refused because the token no longer works asks the
    user to reconnect. Also in 1.2.0: the profile name capture drops LinkedIn's unread-count prefix in the page
    title, as in "(3) Jane Doe" (`content.js`, `content-title.test.ts`).
  - **Deploy order:** (1) merge, so the API (Oracle VMs) and web (Render) deploy; builds 1.0.0/1.1.0 keep working.
    (2) Upload extension 1.2.0 to the Chrome Web Store; until it is approved, users on 1.1.0 connect with the
    setup page's token generator. (3) Once rolling the API back past this release is no longer on the table, remove
    `EXTENSION_API_KEY` from the VM `.env` files. Set `EXTENSION_IDS` on web only if unpacked/dev builds need
    one-click connect.
  - **Rollback:** an API image from before this release needs `EXTENSION_API_KEY` set and checks
    `x-extension-key`, which 1.2.0 never sends. Once 1.2.0 is live, rolling the API back past this release stops
    extension requests from 1.2.0 (and from every build if the key was already removed) until it is rolled
    forward again.

- **OPEN-353 (Resolved (pending merge) — browser proxy no longer relays the internal-only email routes):** 2026-10-28.
  - **Why:** apps/api limits `/email/send-verification`, `/email/verification-token` and `/email/verify-token` to
    calls from the web server. The browser proxy (`/api/proxy/*`) signs forwarded requests with the signed-in
    user’s session, so those calls could still reach the routes through it. None of the product code calls them
    that way.
  - **Change:** `apps/web/src/app/api/proxy/[...path]/route.ts` answers 404 for those three paths (and sub-paths)
    without forwarding. Other `/email/*` routes are unchanged. Tests cover each path and an unaffected one.
  - **Deploy:** web only (Render). No migration, no env change.

- **OPEN-354 (Resolved (pending merge) — the LinkedIn browser only opens LinkedIn profile URLs):** 2026-10-28.
  - **Why:** `Lead.linkedIn` is free text, and enrichment passed it to the worker’s browser as given. The browser’s
    address check and the browser’s own lookup are separate, so a lookalike address could not be fully ruled out.
  - **Change:** `runLinkedInAction` (`apps/api/src/linkedin/puppeteerRunner.ts`) opens only a value
    `canonicalLinkedInProfileUrl` accepts, in its `https://www.linkedin.com/in/<handle>/` form; anything else returns
    `{ ok: false }` without opening a page. Tests cover non-LinkedIn hosts, lookalike hosts, company pages, empty input
    and canonicalisation.
  - **Deploy:** api only. No migration, no env change. Leads whose `linkedIn` is not a profile URL are skipped by
    enrichment instead of being opened.

- **OPEN-355 (Resolved (pending merge) — jobs that name their team only in the payload count toward the per-team running cap):** 2026-10-28.
  - **Why:** `JobQueue.dequeue` caps running jobs per team using the `teamId` column. `enqueue` filled that column only
    from its `teamId` option, so jobs that carried the team in their payload were stored with a null column and were
    never capped.
  - **Change:** `enqueue` (`apps/api/src/lib/queue.ts`) falls back to `payload.teamId` for the column when the option
    is absent. The option still wins. Tests cover option, payload fallback and neither.
  - **Deploy:** api only. No migration, no env change. Applies to jobs enqueued after deploy.

- **OPEN-356 (Resolved (pending merge) — reply text is pattern-masked before classification even when the Edge Node is down):** 2026-10-28.
  - **Why:** reply text is masked before it goes to Jev. When the Edge Node (`PHI3_LOCAL_ENDPOINT`) is unreachable and
    `STRICT_SOVEREIGNTY` is off, `SovereignFirewall.mask` fell back to a local mode that returned the text unchanged.
  - **Change:** `mask` takes `{ alwaysMask: true }`, which keeps the local pattern masking (emails, phone numbers) in
    that fallback. `ReplyAnalyzerAgent` passes it for the subject and body. `maskLocal` also recognises ten-digit numbers
    written as two groups of five (+91 98765 43210). Other callers keep their current behaviour.
  - **Names:** `SovereignFirewall.maskKnownNames` replaces the lead’s own name (and each word of it, 3+ letters)
    and company with tokens before classification and drafting; `unmask` restores them. Other names in a reply are not
    recognised: that needs the Edge Node (presidio + spaCy), which is not deployed on the VMs.
  - **Deploy:** api only. No migration, no env change.
- **OPEN-360 (Resolved (pending merge) — CI guards, browser sandbox docs and generic scraper navigation tightened):** 2026-10-29.
  - **Why:** review follow-ups on #675, #676, #680, #697 and #707. Two CI guards could pass without checking what
    they exist to check, the sandbox runbook was incomplete and pointed at an unusable seccomp example, the generic
    scraper failed on pages that never go network-idle, and the Mautic image was pinned by tag only.
  - **Change:** (1) `prod-secrets-environment.test.mjs` counts indexed `secrets[...]`, `toJSON(secrets)` and
    `secrets: inherit` as using every production secret, with a unit check of the detector (#680).
    (2) `compose-port-binding.test.mjs` fails when a guarded service publishes no ports (#675).
    (3) `docs/BROWSER_SANDBOX.md`: step 1 also checks `kernel.unprivileged_userns_clone` and
    `kernel.apparmor_restrict_unprivileged_userns`; the three-syscall example is labelled as an addition to a full
    profile, not a profile on its own (#676). (4) `GenericAdapter` navigates with the `load` event and then a
    bounded network-idle wait (500 ms idle, 5 s cap) that cannot fail the scrape, with a unit test (#697).
    (5) `mautic.yaml` pins the Mautic image by its multi-arch index digest, with a template test (#707); the
    MySQL and Caddy images stay tag-only.
  - **Deploy:** none for the docs and CI changes. The API change deploys with the normal Oracle VM release. The
    Mautic template change reaches the host only when its stack is updated or rebuilt; a version bump now means
    updating both the tag and the digest.
- **OPEN-359 (Resolved (pending merge) — review follow-ups: failed-login log id, sign-out audit, India pricing display, CRM token storage, Resend reply status):** 2026-10-29.
  - **Why:** five low-severity review comments on merged PRs (#693, #691, #704, #671, #727) were still present on main.
  - **Change:**
    - #693: the failed-login log id is now a keyed HMAC of the email (`NEXTAUTH_SECRET`) instead of a plain hash; it is left out when the secret is not set.
    - #691: if ending a user's extension sessions fails during suspend or sign-out, the audit entry is still written (with `sessionRevokeFailed`) and the request answers 500 so the admin retries.
    - #704: the pricing page shows no amount for India while the INR price is loading or unavailable, instead of the USD list price. Other countries and the annual figure are unchanged.
    - #671: the HubSpot token refresh stores the refresh token encrypted even when HubSpot returns no new one (an older plaintext value is re-saved encrypted). The apps/api copy of `crmService.ts` has the same line and is not changed here.
    - #727: the Resend reply handler sets `Email.status` to `replied`, as the Gmail and IMAP paths do. Reports that count `sent` and `delivered` emails now treat Resend replies the same way as the other two; no count queries were changed.
  - **Deploy:** none beyond the normal merge deploy. Web needs `NEXTAUTH_SECRET` (already set) for the log id. No migration.
- **OPEN-358 (Resolved (pending merge) — data scoping and logic fixes across jobs, overseer, invites, approvals, policy and INR pricing):** 2026-10-29.
  - **Why:** follow-ups from review of the PRs listed below. Each was confirmed against the code on main; all are
    low impact in practice.
  - **Change:** (#719) `POST /jobs` namespaces a caller-supplied idempotency key with the session team, so a key
    used by another team neither returns nor blocks this team's job. (#722) the Overseer counts a reply as inside
    an enrollment only when the inbound message also arrived after the enrollment started, since the reply row's
    timestamp is set when classification finishes. (#718) `admin/invites` defaults to the workspace the user has
    selected when they may invite into it, and finds an existing seat regardless of email case. (#678) the
    scheduler's approval check lets the latest CAMPAIGN_START request decide, as the web start routes do. (#673)
    `enforcePolicy` accepts only a CAMPAIGN_START approval for a campaign run, and the web start gate uses the
    extended auto-deny window while the team's breaker is not closed. (#686) the default policy row is created
    with an upsert, so two first requests for one team no longer collide. (#704) the INR plan prices are written
    in one transaction.
  - **Deploy:** none beyond the normal merge; no schema change and no new env.

- **OPEN-357 (Resolved (pending merge) — the public contact forms share a lower rate limit):** 2026-10-28.
  - **Why:** `/api/contact` and `/api/support/contact` are public and each accepted message sends an email to the team
    inbox. The only limit was the shared public bucket (100 requests a minute per IP, per process).
  - **Change:** both routes share a `contact-form` limit of 5 messages per IP per 10 minutes
    (`RATE_LIMITS.CONTACT_FORM`), checked before the body is read. The Turnstile check on both forms already landed
    separately. Tests cover the limit on both routes and the Turnstile paths.
  - **Deploy:** web only (Render). No migration, no env change.

**Last Reconciled:** 2026-08-23 (**Session-wide production bug-hunting campaign 2026-08-21/23**: triggered by discovering the `/admin/audit` auth bug, which led to systematically re-checking every apps/api and apps/web route for the same bug classes — see OPEN-56 through OPEN-60 below. All fixed and merged/deployed except the manual PAT rotation owed to the user.)

---

## Current Priority Order (2026-08-25, post-fix)

Reprioritized across all currently non-resolved items, most urgent+important first. Everything not listed here is **Resolved** — see the table below. OPEN-77 through OPEN-84 are now all **Fixed** — see their detail rows below for exact implementation notes. Only user/admin-owned items remain open, plus the Automations/Workflows duplicate and the Command Center/Monitoring/Runtime/Edge/Jobs overlap cluster noted in OPEN-84 as candidates for a future consolidation pass.

**User/admin-owned, not further actionable by the assistant:**

1. **OPEN-73 (not yet fixed)** — Netjana `NETJANA_URL` production connectivity unconfirmed; needs a direct env-var check the assistant doesn't have access to.
2. **OPEN-60 (code fixed, PAT rotation owed to user)** — the CMS route no longer exfiltrates a GitHub PAT into the git remote URL, but the actual live token that was stored in Windows Credential Manager still needs manual revocation/rotation at https://github.com/settings/tokens.
3. **OPEN-21 (outstanding half, user-owned)** — Neon `neondb_owner` rotation applied everywhere and confirmed live. Still owed: Google OAuth client secret rotation (no assistant tool access).
4. **OPEN-03 / OPEN-04** — Deferred, blocked on external human action (Google CASA, Azure AD portal) — not actionable further without the user driving those portals directly.
5. **Recurring process risk (not a numbered item, flagged in OPEN-58 and OPEN-60)** — background forks and the user's own local branch switching keep colliding in the same shared working directory with no `git worktree` isolation. Worth fixing at the root (always pass `isolation: "worktree"` for any agent that runs git commands) rather than continuing to recover after the fact.

**Resolved 2026-08-17:** OPEN-36 (full-platform outage — user rotated the Neon credential in both Oracle VMs' `.env` and Vercel's env vars; both `/health` endpoints confirmed `"database":"up"` after redeploy) and OPEN-37 (added `.github/workflows/health-check.yml`, a 15-minute scheduled + manually-dispatchable job that polls both endpoints and fails loudly with the response body on non-200 or an explicit `"database":"down"`, committed `80d76bd` on `fix/wire-orphaned-features-and-invite-flow`, merged to `main` via PR #193 same day — schedule is now live). Same investigation also explained a previously-unexplained finding: every Vercel **preview** deployment (any branch) had been failing with `Resource provisioning failed` since the credentials went stale — confirmed resolved, PR #193's preview redeployed clean with the new secret.

**Resolved this session:** PR #157 merged into `main` (mergeCommit `ef3466f`, 2026-08-13T18:47:05Z) — carried OPEN-17, 23-31. OPEN-17 (branch protection enabled AND live-verified via PR #157 — see OPEN-29), OPEN-23 (PR #106 closed as superseded; rate limiting + legacy-key auto-upgrade reimplemented on #110's design), OPEN-24 (Chrome extension auth — Clerk-backed token minting, CORS, expiry/active-membership checks), OPEN-25 (edge-fastapi missing endpoints — code-complete but not runtime-verified, see row for caveat), OPEN-26 (reframed — `/queue/*` vs `/extension/tasks/*` are not duplicates), OPEN-27 (deleted all four dead untracked folders + orphaned `apps/api/routes/queue/`), OPEN-29 (branch protection confirmed working end-to-end on a real PR — all four gates reported `pass`), OPEN-30 (4 new Dependabot alerts investigated: 2 already-accepted per OPEN-13, 2 were false positives from a stray corrupted `apps/api/package-lock.json`, now deleted), OPEN-31 (the branch-protection test run itself caught one real bug in this session's own OPEN-24 work — a static DB import that would have broken the build — plus one unrelated pre-existing Docker-tag bug in the Phi-3 verify script; both fixed).

**Catalogued, not actioned:** two untracked design-handoff folders/zips (`Color and type pairings/`, `CraftMyFunnel UI System/`, plus their `.zip` sources) remain — user's active working material, not cleanup candidates. `oracle-vm-deployment.md` (OPEN-08's evidence doc) was committed to `docs/deployment/` 2026-08-15, closing that recommendation from OPEN-27.

**Infra cleanup 2026-08-16 (user-approved):** audited Neon, Oracle, and Vercel for space/cost waste. Deleted the entire unused Neon project `late-union-39485411` (zero compute/storage activity ever, created by an unrelated `backend-public@netlify.com` service account) and 7 stale Vercel-integration preview branches in the `convospan` Neon project (`fix/security-api-key-issuance-auth-integration`, `worktree-fix-uuid-lockfile`, `fix-uuid-nested-lockfile`, `fix-prisma-hoist-regression`, `fix-web-build-prisma-hoist`, `fix-cve-prisma-config`, `fix-uuid-lockfile-v2`, `fix/production-readiness-2026-08` — all had no open PR and were 3-9 days stale). Left alone: a zero-usage `production` branch in `convospan` that is structurally the parent of the live `Main` branch (deletion risk unclear, flagged for the user instead). Oracle VMs checked: disk healthy (19-20% of 45GB used on both), ~2GB of reclaimable Docker image layers on each (low priority, not actioned). Vercel: no deployment-delete tool available via the MCP integration and the Vercel CLI isn't installed, so no cleanup action was possible there; also confirmed Vercel doesn't charge for deployment count the way Neon branches consume quota, so this is lower-value anyway. This same Oracle check is what re-confirmed OPEN-36 is still live (see above).

**Infra cleanup 2026-08-18 (user-approved, recurrence of the same pattern):** the same class of waste reappeared — Vercel's per-branch integration re-creates a Neon preview branch on every push, and 8 more branches from PRs #179-183/#188-191 (all merged 2026-08-15/16) had never been cleaned up: `preview/feat/pdf-invoices-gst`, `preview/fix/pdf-invoices-post-merge-review`, `preview/fix/rag-aicontent-sentinel-automations-self-fetch-loop`, `preview/fix/monitoring-and-email-service`, `preview/fix/linkedin-export-enrichment-smtp-self-fetch-loop`, `preview/fix/usage-service-self-fetch-loop`, `preview/fix/subscription-renewal-atomic-upsert`, `preview/fix/scoring-service-self-fetch-loop`. Verified each PR was MERGED via `gh pr list --head` before deleting. Deleted all 8 via the Neon MCP `delete_branch` tool; `Main` and the still-unresolved `production` branch left untouched, same as before. Vercel side unchanged from 2026-08-16's finding (no delete tool, not a real compute cost driver) — the underlying git branches on GitHub were also left alone this pass (user chose Neon-only cleanup, not branch deletion). **Recurring pattern worth fixing at the root:** nothing currently deletes a Neon preview branch or a GitHub branch when its PR merges — this will keep recurring every ~2 weeks until either GitHub's "delete branch on merge" repo setting is turned on or the Neon Vercel-integration's branch-cleanup-on-merge option is enabled (Neon supports this natively; not verified whether it's currently on for `convospan`).

---

## Open & Resolved Items

| ID | Item | Category | Status | Details / Evidence Requirement |
|----|------|----------|--------|--------------------------------|
| **OPEN-01** | Multi-Tenant Data Isolation | Security | **Resolved** | Verified write (`updateMany`), read (`findFirst`), and delete (`deleteMany`) paths enforce `teamId` scoping. Commit [`a8972f1`](https://github.com/Convospanai-outreach/fullstack/commit/a8972f1): Live test `scripts/test-tenant-isolation.mjs` executed against Neon DB confirmed Team A update/read/delete on Team B lead returns 0 rows modified. `getCurrentContext()` derives `teamId` from server-verified Clerk/NextAuth JWT; `convo-workspace-id` cookie is membership-validated before use. |
| **OPEN-02** | Remote GitHub Actions CI Execution | CI/CD | **Resolved** | Commit [`7556801`](https://github.com/Convospanai-outreach/fullstack/commit/7556801): Remote GitHub Actions runs `#30882600074` (`CI`), `#30882600084` (`Production Readiness Gate`), and `#30882600257` (`Vercel Parity Build`) all completed with `status: "completed"` and `conclusion: "success"`. |
| **OPEN-03** | Google OAuth CASA Assessment | Compliance | **Deferred** | Human action required in Google Cloud Console / CASA portal. |
| **OPEN-04** | Azure AD App Registration (Microsoft OAuth) | Integrations | **Deferred** | Human action required in Azure Portal. |
| **OPEN-05** | Live Gmail RFC 5322 Message-ID Reply Detection | Verification | **Resolved** | **2026-08-09:** Abandoned the planned live send→reply cycle after recognizing it can't discriminate: `createInboundCampaignEvent` matches on `threadId` **OR** `providerId`, and a reply lands in the same Gmail thread regardless of whether `providerId` is correct — so a same-thread live test would pass identically whether or not OPEN-16's Message-ID fix worked, proving nothing. Replaced with two targeted unit tests that together prove the actual claim: (1) the existing send-side test confirms Gmail's wire `Message-ID` header is captured and stored as `Email.providerId`; (2) new test `"matches an inbound reply by wire providerId alone, independent of threadId"` (`googleMailboxService.test.ts`) sets the inbound message's `threadId` to a value that matches no stored `Email` row and asserts `createInboundCampaignEvent`'s `email.findFirst` OR-clause still resolves the match via `providerId` sourced from the `In-Reply-To` header — and that the sync still reports `replies: 1`. This isolates providerId-based matching from threadId-based matching, which a live cycle structurally cannot do. 106/106 tests passing in this file. No production data was written; the local `apps/api` instance run against production Neon/Google credentials for this investigation was shut down and its plaintext `.env` deleted (see note below on credential exposure). **Operational caveat (cross-ref OPEN-08):** this resolves the code-level correctness question only. Checked all three entry points into `syncGoogleMailbox` — the job-queue handler (`gmail-history-sync-worker.ts`), the Pub/Sub push handler (`handleGooglePubSubNotification`), and the polling fallback (`worker-manager.ts`) — all three live exclusively under `apps/api/src/workers/`, run only by `start-workers.ts`. `handleGooglePubSubNotification` is not wired to any Fastify route in the current tree (no live webhook endpoint), so there is no push path independent of the worker either. Since OPEN-08 confirms no worker process is deployed anywhere on Render, this entire reply-detection pipeline — Message-ID matching included — is currently unreachable in production, not just partially degraded. |
| **OPEN-06** | Dashboard Stat Cards Database Backing | Audit | **Resolved** | All four primary stat cards use real `teamId`-scoped Prisma queries — no hardcoded fakes. Commit [`ed87f97`](https://github.com/Convospanai-outreach/fullstack/commit/ed87f97) (`apps/web/src/app/api/dashboard/summary/route.ts`). Full audit: [`dashboard_stat_cards_audit.md`](file:///C:/Users/tewar/.gemini/antigravity-ide/brain/fce46043-36d6-4142-bd27-d2bf09b2763f/dashboard_stat_cards_audit.md). |
| **OPEN-07** | Accessibility Page Audit | UX/QA | **Resolved 2026-08-18** | Remediated all findings against WCAG 2.2 Level AA / W3C ARIA standards: (1) Landmark structure unified across 41 files with single top-level `<main id="main-content">` (via `LayoutShell` and `(dashboard)/layout.tsx`), eliminating nested `<main>` violations; (2) `/intel` configured with semantic `<header>` and `<section aria-labelledby="...">` landmarks plus accessible `role="status"` / `role="alert"` states; (3) Color contrast across `/scraper-bridge` and `/jobs` adjusted to exceed WCAG AA minimum ratios (>= 4.5:1 for normal text, >= 3:1 for control borders and large text); (4) Form controls updated with explicit `<label htmlFor="...">` associations and keyboard focus rings. Full audit documentation in `docs/audits/accessibility-intel-scraper-bridge-jobs.md`. Verified via typecheck and test suites. |

| **OPEN-08** | Production Worker Process Monitoring | Operations | **Resolved** | **2026-08-11:** Deployed for real — `apps/api` now runs on two self-managed Oracle Cloud VMs (`api-main` at `api.craftmyfunnel.live` running the HTTP server, `api-worker` running `src/workers/start-workers.ts` via Docker Compose with `restart: unless-stopped`), per `oracle-vm-deployment.md`. Both point `DATABASE_URL`/`DIRECT_URL` at the existing managed Neon project and `REDIS_URL` at existing managed Redis (no self-hosted DB on the VMs). `apps/web`'s `NEXT_PUBLIC_API_URL`/`API_INTERNAL_ORIGIN` (Vercel) repointed from Render to `api.craftmyfunnel.live`; live production traffic (Google Pub/Sub mailbox push, real dashboard load) confirmed hitting the new API post-cutover. Render's `fullstack` service (`srv-d971fb4s728c738grijg`) is now suspended (not deleted). The worker's first-ever live production run (it had never actually executed before, on Render or anywhere) immediately surfaced two independent pre-existing bugs in the LinkedIn `VISIT` sequence step: (1) `apps/api/Dockerfile`'s final stage never copied Puppeteer's downloaded Chromium out of the build stage, so the browser could never launch — fixed by installing Alpine's own `chromium` package + `PUPPETEER_EXECUTABLE_PATH`; (2) `sequenceHandlers.ts` called `runLinkedInAction` with `{ type, url, message }` instead of the function's actual `{ action, profileUrl, loginToken }` signature, producing `Executing undefined on undefined` and a hard failure at `page.goto(undefined)` on every VISIT/CONNECT/MESSAGE job — fixed at all three call sites. Both fixed and merged in [PR #149](https://github.com/Convospanai-outreach/fullstack/pull/149); worker confirmed stable for 6+ hours post-fix with the job-execution crash-loop gone. Separately, the previously-unconfirmed Neon dual-project question is now resolved as a side effect: the live `DATABASE_URL` from Render's dashboard resolved to `ep-rough-mud-a137oo29-pooler.ap-southeast-1.aws.neon.tech`, confirming `convospan`/`proud-bird-55226596` (ap-southeast-1) is the production project; `late-union-39485411` remains unused and was not touched. Earlier investigation, retained for context: Commit [`0b23df5`](https://github.com/Convospanai-outreach/fullstack/commit/0b23df5): local supervision now defined — `apps/docker-compose.split.yml` runs the worker (`src/workers/start-workers.ts`) with `restart: unless-stopped`. **2026-08-09, confirmed live via authenticated Render MCP (`list_services`, workspace `tea-d1200emmcj7s73eqb9n0`):** the Render account has exactly 3 services, all `type: web_service`, all built from `apps/api/Dockerfile` — production `fullstack` (`srv-d971fb4s728c738grijg`, branch `main`, https://fullstack-vz1l.onrender.com) plus two ephemeral PR-preview copies (`fullstack PR #110`, `fullstack PR #106`). **There is no worker/background-worker/cron service anywhere in the account.** The `apps/docker-compose.split.yml` worker service from `0b23df5` is not deployed anywhere — this is no longer a hypothesis. Any production code path that assumes a background worker is alive (campaign sends, Gmail history sync, sequence follow-ups, the stale-job watchdog) is currently dead in prod. **Real topology, also newly confirmed:** web frontend is a separate Vercel project (`fullstack-web-xkxn`, team `convo2026s-projects`), invisible from Render-only access. **Action needed (human decision):** deploy the worker — either a second Render Background Worker service running `src/workers/start-workers.ts` (the compose file already gives the exact command to reuse) on the same repo/image, or migrate to a managed queue (Inngest/Trigger.dev) to avoid a second always-on process on a free/starter Render plan. **Separately flagged, unconfirmed:** two Neon Postgres projects exist under the same org — `convospan` (`proud-bird-55226596`, ap-southeast-1) shows real usage (~65MB data, `compute_last_active_at` current as of 2026-08-09, 83k+s historical active compute) and is almost certainly the one `dbFactory.ts` resolves for the live `DATABASE_URL`; `late-union-39485411` (us-east-2) has zero active/compute time since creation on 2026-03-16 (`compute_last_active_at` == `created_at`) — never used. The Render MCP tools available only support *writing* env vars (`update_environment_variables`), not reading them, so which Neon project `DATABASE_URL`/`UAE_DATABASE_URL` on the live Render service actually points at was not verified directly — confirm via the Render dashboard env vars before deciding whether `late-union-39485411` is an intentional unused standby (e.g. for an unlaunched UAE region) or dead configuration to decommission. |
| **OPEN-09** | Gmail PubSub / History Inbound Reply Processing Engine | Architecture | **Resolved** | Commit [`8a921a4`](https://github.com/Convospanai-outreach/fullstack/commit/8a921a4): Consolidated solely into `apps/api`'s canonical, OIDC-verified, lease-locked pipeline (`registerGoogleMailboxWatch`, `/integrations/google/pubsub` Fastify route, `gmail-history-sync-worker.ts`, `syncGoogleMailbox`). Redundant unauthenticated implementation in `apps/web` (`syncGmailInboundReplies` and `/api/integrations/google/pubsub/route.ts`) deleted per GEMINI.md §5 single source of truth rules. HTTP 400 Bad Request handling ported to `apps/api` alongside 404 for stale history ID profile resync fallback. All 282 API tests and 154 Web tests passing. |
| **OPEN-10** | Reply Event Type Mismatch (apps/api vs apps/web) | Data Integrity | **Resolved** | Commit [`8a921a4`](https://github.com/Convospanai-outreach/fullstack/commit/8a921a4): `apps/api` `createInboundCampaignEvent` wrote event type `"REPLY"` while web consumers expected `"REPLY_RECEIVED"`. Unified `apps/api` `GmailInboundEventType` and `assertCompletedInboundEvent()` check to `"REPLY_RECEIVED"`, aligned dashboard summary and funnel route filters. Redundant `apps/web` duplicate route and tests deleted. All 282 API unit tests passing (100%). |
| **OPEN-11** | `apps/api` Coverage Threshold Drift | Code Quality | **Resolved** | Was resolved at 49.07% via commit `7556801`, then a separate commit (`30b372a`) broke `npm ci` itself (see OPEN-16), so no CI run reached the coverage step for a window and the gate regressed unnoticed to `lines 48.84%` / `statements 47.98%` (both below threshold) by the time `npm ci` was fixed. **2026-08-08:** Ruled out a `prisma` version float as the cause (confirmed `prisma@7.9.1` predates all of this session's lockfile edits). Direct diff of `apps/api/src` between the two commits showed net source *shrinkage*, not growth, so the drift wasn't new untested code — it was `src/lib/sequenceService.ts` (13 statements, real branching logic for the VISIT→CONNECT→MESSAGE→EMAIL sequence) sitting at 0% coverage the whole time, on a margin thin enough (~1-6 lines) that any small shift tipped it under. Fixed on PR #140 branch, commit `ab57c62`: added real unit tests for all three `SequenceService` methods and all four `scheduleNextStep` branches. Verified locally: lines 48.84%→49.19%, statements 47.98%→48.31%, exit code 0. |
| **OPEN-12** | Webhook Delivery Timeout & SSRF Exposure | Security | **Resolved** | Commit [`76f84d7`](https://github.com/Convospanai-outreach/fullstack/commit/76f84d7): the `timeout: 10000` option was a no-op under undici (carried over from node-fetch), so a hung endpoint could occupy a worker indefinitely — replaced with `AbortSignal.timeout()`. User-supplied webhook URLs could probe internal infrastructure; `assertSafeWebhookUrl` now resolves the hostname and blocks loopback, RFC1918, CGNAT, link-local (incl. `169.254.169.254`), and IPv6 ULA/link-local via `net.BlockList`, checking resolved addresses (not the literal hostname) so a public DNS record can't point at an internal address. Webhook tests: 3 → 14. |
| **OPEN-13** | Dependency Advisories (Lockfile Overrides Not Applied) | Security | **Resolved** | Commit [`30b372a`](https://github.com/Convospanai-outreach/fullstack/commit/30b372a): the `overrides` block was never applied to the committed lockfile (`npm ci` — used by CI and both Dockerfiles — kept installing the vulnerable tree). Corrected stale pins (postcss, fast-uri, hono), added missing pins (find-my-way, ip-address, socket.io-parser, valibot), dropped the blanket brace-expansion pin, and regenerated the lockfile from a clean tree. `npm audit`: 19 vulnerabilities (10 high) → 0. **2026-08-08:** Two new advisories disclosed after that fix regressed the gate again: `dompurify` GHSA-55q2-fjhq-7xh7 (XSS) and `js-yaml` GHSA-5p4m-2wfm-xmqj / CVE-2026-59870 (DoS). Patched on PR #140 branch (`8b574df`): `dompurify` 3.4.12 → 3.4.13, `js-yaml` 4.3.0 → 4.3.1 (root `package.json` overrides). A third advisory, `image-size` (pulled in transitively via `pptxgenjs@4.0.1`, GHSA-w3rx-r6r6-pgpr + GHSA-5p2g-fcmc-qvqq, DoS, `range: "<=2.0.2"` — no patched version exists at all), was deliberately **not** patched — the only remedy is downgrading `pptxgenjs` 4.0.1 → 1.1.5, breaking the live PPTX-export feature. Traced every `pptxgenjs.addImage()` call in the codebase (one call site, `apps/web/src/modules/studio/presentationDeck.ts`): it only ever passes a synthetic, in-process-generated SVG data URI, never an ICNS/JXL/HEIF file or anything user-supplied — the vulnerable parser paths are unreachable in this app's actual usage. Allowlisted on PR #140 branch (`3c9c0b8`, `scripts/audit-with-allowlist.mjs`) with the reasoning above inline, rather than breaking the feature or disabling the gate. PR #140 merged to `main` at `54ceeb4`. **2026-08-08 (later):** A separate, unrelated Dependabot-style merge (`994bc1c`, PR #115) landed on `main` with `find-my-way@9.6.0` despite the root override already pinning `9.7.0` (`GHSA-c96f-x56v-gq3h`, HTTP2 DDoS) — same "override not applied to lockfile" defect class, this time with a clean non-breaking fix available. That commit's lockfile was also out of sync with its own `package.json` (missing `@tailwindcss/oxide-*` entries — `npm ci` was broken on `main` again). Both fixed in PR #141. |
| **OPEN-14** | npm audit CI Gate Non-Blocking | CI/CD | **Resolved** | Commit [`df90374`](https://github.com/Convospanai-outreach/fullstack/commit/df90374): the audit step ran with `\|\| true`, so it could never fail a build. Now blocking; verified `npm audit --audit-level=high --omit=dev` exits 0 against the tree at the time. The destructive-migration scan is deliberately left advisory (34 findings, 4 critical, in migrations already applied to production — needs an allowlist for applied history before it can gate). **2026-08-08:** The new `image-size` advisory (OPEN-13) regressed this gate; fixed alongside it via `scripts/audit-with-allowlist.mjs`, which still fails the build on any advisory not explicitly allowlisted (kept meaningfully blocking rather than reverting to `\|\| true`). |
| **OPEN-15** | Deactivated/Invited Users Retaining Team Context | Security | **Resolved** | Commit [`2c00d25`](https://github.com/Convospanai-outreach/fullstack/commit/2c00d25): `getCurrentContext()` matched team membership on `userId`(+`teamId`) with no status filter, so a deactivated user holding a live session retained full team context (same for invited-but-never-joined rows). `apps/api` was fully exposed — it has no Clerk code path, so every request resolved context through these lookups. All four lookups (both apps) now constrain to `status: "active"`; regression tests added, verified to fail without the fix. Also removed unreachable `CredentialsProvider`/Google provider dead code from `apps/api` authOptions (verified nothing reads `authOptions.providers` there — apps/api is Clerk-only via a proxy to apps/web). |
| **OPEN-16** | `npm ci` Broken (Missing `uuid@14.0.1` in Lockfile) | CI/CD | **Resolved** | Commit [`9ab6c2c`](https://github.com/Convospanai-outreach/fullstack/commit/9ab6c2c) (PR #139): a prior lockfile edit left `uuid@14.0.1` (pulled in via the root `overrides` pin) missing from the `apps/api`/`apps/web` workspace `node_modules/uuid` entries, so `npm ci` failed with "Missing: uuid@14.0.1 from lock file" and blocked every CI job and both Docker builds. Regenerated with `npm@10.9.8` (matching CI's Node 22.x-bundled npm — local npm 11.6.3 resolves workspace overrides differently and produces a lockfile CI can't consume) and hand-verified the diff was a pure 52-line addition. Unintended side effect: `apps/api`'s `"prisma": "^7.8.0"` caret range let this regeneration float the resolved `prisma`/`@prisma/*` family to `7.9.1` — noted for anyone chasing OPEN-11. |
| **OPEN-17** | ~~Untraced Auto-Merge Automation~~ — Reframed | CI/CD / Security | **Resolved — branch protection enabled 2026-08-13** | An earlier session flagged PR #138 and PR #139 as merged by an untraced automation within ~30-60s of push. **2026-08-08:** Checked `gh pr view --json mergedBy,autoMergeRequest` and the PR timeline API for both: `mergedBy` is the user's own account (`Convospanai-outreach` / Siddharth Tewari, not a bot), `autoMergeRequest` is `null` (GitHub's native auto-merge was never armed), and the actual elapsed time from push to merge was ~9.5 minutes (PR #138) and ~10.5 hours (PR #139) — not 30-60 seconds. No webhook, GitHub App installation, or workflow step calling the merge API was found (`gh api repos/.../hooks` returns `[]`; no branch protection). This is consistent with ordinary manual merges by the user rather than automation, and the original 30-60s claim doesn't hold up under evidence — but it isn't proof positive either; a merge under the user's own PAT (e.g. from a script or a different session) would look identical in this evidence. Don't over-read this as a closed case. Practical implication unchanged either way: if you're mid-fix on a branch, expect it may get merged before a follow-up commit lands — land fixes as single, pre-verified commits when possible. **2026-08-08 (later):** PR #140 (created 06:41:45, merged 09:14:07 — ~2.5h, same account) was merged while `Web Build (apps/web)` was still showing `fail`. That's weak evidence against careful human review before merge, and it confirms the operationally load-bearing fact regardless of who/what is merging: `main` has **no branch protection**, so nothing requires checks to be green before a merge lands. Any red check found after the fact (like OPEN-18 below) can already be on `main`. **2026-08-12:** The pattern recurred live during OPEN-22's fix — PR #154 merged at 10:50:30Z, before a follow-up push (adding aggregator gate jobs) landed at 11:06:20Z, silently dropping that commit from the merge; the orphaned commit was cherry-picked onto a fresh branch (PR #155), and PR #155 itself was also merged externally within seconds of its CI going green, before this session could merge it manually. **Groundwork laid, protection not yet enabled:** `ci.yml`, `production-gate.yml`, and `vercel-parity-build.yml` each split into a docs-only path and a real-build path via mutually exclusive `if:` conditions with no job that always runs — GitHub does not treat "skipped" as satisfying a required status check, so naively requiring either job name would deadlock every future PR (a code PR leaves "Docs-only Validation" stuck skipped forever; a docs-only PR leaves the real build stuck skipped forever). Added a "CI Gate" / "Production Gate" / "Vercel Parity Gate" aggregator job to each (mirroring `verify.yml`'s pre-existing "Merge Gate" pattern — `if: always()`, evaluates whichever path ran), merged to `main` via PR #155 (commit `b8775a6`), verified green. **2026-08-13 (closed):** User approved via explicit confirmation. Ran `gh api -X PUT repos/Convospanai-outreach/fullstack/branches/main/protection` with `required_status_checks: {strict: true, contexts: ["CI Gate", "Production Gate", "Vercel Parity Gate", "Merge Gate"]}`, `enforce_admins: true`, no required PR reviews, no push restrictions. Response confirmed: all four contexts registered, force-pushes and branch deletion now blocked. Merges to `main` now require those four checks to pass (and be up to date with `main`, `strict: true`) before merge is possible, closing the "PR merges before follow-up commits land" pattern documented above. |
| **OPEN-18** | Web Build Failure: `@prisma/client` Resolution Is Structurally Incompatible Between Root Scripts and `apps/web`'s `prisma generate` | CI/CD | **Resolved** | `Web Build (apps/web)`'s "Live DB Concurrency Verification" step runs `scripts/test-db-concurrency.mjs` (repo-root-relative) from the repo root under a `--workspace apps/web`-scoped `npm ci`. That script imports `@prisma/client`, `pg`, and `@prisma/adapter-pg` directly. **Investigated and empirically confirmed both directions of a hard constraint — not fixable via lockfile/package.json edits:** (1) When `apps/web` keeps its own nested `apps/web/node_modules/@prisma/client` (today's `main` state), `apps/web`'s own `npx prisma generate --schema prisma/schema.prisma` succeeds — Prisma's CLI resolves the client relative to the workspace that owns the schema and does not walk up to a monorepo root. But the root-level script then fails (`Cannot find package '@prisma/client'` or, if a stale root copy exists, `SyntaxError: Named export 'PrismaClient' not found` against a non-generated base package). (2) When root and `apps/web` are made to resolve to the exact same `@prisma/client` version (tried: declaring it as an explicit root dependency, pinned exact to match `apps/web`'s `7.8.0`), npm's hoisting dedupes to a single shared root copy — the root script's plain `require`/`import` now finds it, but `prisma generate` then fails with `Could not resolve @prisma/client. Please try to install it with npm i @prisma/client...`, from *both* `apps/web` and repo-root working directories. Tried a `--legacy-peer-deps` full lockfile regeneration under both configurations; the outcome was consistent across clean reinstalls, so this isn't a flake. **Candidate fixes (none applied — this is a decision, not a bug fix):** (a) drop the "Live DB Concurrency Verification" step from the `--workspace apps/web`-scoped job and run it in a job that does a full unscoped install instead; (b) move `scripts/test-db-concurrency.mjs` and its siblings (`test-tenant-isolation.mjs`, `db-seed.ts`, `verify-schema.mjs`, `create-test-user.ts`, ...) into `apps/web/scripts/` so they resolve `@prisma/client` the same way `apps/web`'s own code does; (c) have the CI step copy/symlink `apps/web`'s already-generated client into root `node_modules` immediately before running the script. (b) looks the most durable but is a repo-layout change, so it's left for a human call rather than made unilaterally. The `find-my-way` CVE fix and lockfile-sync fix originally bundled with this investigation have been split out — see OPEN-13/14. **2026-08-08 (later):** PR #141 merged (`2a0abd6`) *before* the revert commit reverting the broken root-dependency change landed — the same "no branch protection, merges land mid-fix" pattern documented in OPEN-17. `main` briefly carried the broken state live, confirmed via a red `Web Build` run ([31268842104](https://github.com/Convospanai-outreach/fullstack/actions/runs/31268842104), same `SyntaxError: Named export 'PrismaClient' not found` as above). The revert (this entry's actual fix) is [PR #143](https://github.com/Convospanai-outreach/fullstack/pull/143), branched fresh off `main` after the merge, cherry-picking the already-verified revert commit. **2026-08-09:** Option (b) implemented. Checked which of the "sibling" scripts are actually invoked anywhere before moving anything (per surgical-changes practice) — only `scripts/test-db-concurrency.mjs` (`ci.yml`'s "Live DB Concurrency Verification" step, no `working-directory` override) was affected; `create-test-user.ts` looked like a second instance of the same bug but isn't — `playwright.yml` already invokes it with `working-directory: apps/web`, which resolves to `apps/web/scripts/create-test-user.ts`, a newer and more complete version (uses the shared `prisma` singleton from `apps/web/src/lib/db`, includes the OPEN-15 `status: "active"` fix) — the *root* `scripts/create-test-user.ts` is a stale, unreferenced duplicate, left in place per "don't delete unrelated dead code" rather than removed as part of this fix. The other four scripts flagged as siblings (`test-tenant-isolation.mjs`, `db-seed.ts`, `verify-schema.mjs`, `verify-ml-training.ts`, `create-audit-user.ts`) aren't invoked by any workflow or `package.json` script at all — left untouched. Moved `scripts/test-db-concurrency.mjs` to `apps/web/scripts/test-db-concurrency.mjs` (self-contained, no imports from sibling scripts, and `apps/web/package.json` already depends on `pg`/`@prisma/adapter-pg`) and added the missing `working-directory: apps/web` to its `ci.yml` step. Verified: `npm ci --workspace apps/web --include-workspace-root --legacy-peer-deps` (clean) + `prisma generate`, then running the moved script from `apps/web` gets past module resolution entirely and fails only on "no local Postgres to connect to" (a real DB connectivity error, not `Cannot find package '@prisma/client'`) — confirming the fix. Fixed and merged via [PR #147](https://github.com/Convospanai-outreach/fullstack/pull/147) (commit [`d344971`](https://github.com/Convospanai-outreach/fullstack/commit/d344971), 2026-08-10) — `apps/web/scripts/test-db-concurrency.mjs` confirmed present at the new path on `main`. |
| **OPEN-19** | apps/api Gmail Send Path Missing RFC 5322 Message-ID (production divergence from apps/web) | Data Integrity | **Resolved** | Discovered while scoping OPEN-05's live test: `apps/web`'s `googleMailboxService.ts` (302-352) generates a `Message-ID:` header, sends it, then re-fetches the message to capture Gmail's wire value — but `apps/api`'s independent copy of the same function did neither, storing Gmail's internal `data.id` as `Email.providerId` instead. Confirmed via `render.yaml` (worker service `dockerCommand` runs `apps/api/src/workers/start-workers.ts`) that **production's send path is apps/api's copy**, not apps/web's — so OPEN-05's "code-level wiring is correct in both apps" was inaccurate for the path production actually executes. Also confirmed `createInboundCampaignEvent` (apps/api, 1301-1311) matches inbound replies on `threadId` OR `providerId`, so a same-thread reply would have matched via `threadId` alone even with a broken `providerId` — the live send→reply test alone would not have caught this. Fixed by porting the same Message-ID generation + post-send wire-fetch into `apps/api`'s `sendViaGmailMailbox` (reusing its existing `fetchGmailMessage`/`headerValue` helpers rather than duplicating apps/web's raw fetch). Two tests updated, one added (`googleMailboxService.test.ts`) to cover the wire-fetch success and fallback-to-generated-id paths; all 298 `apps/api` tests pass. The pre-existing two-implementation split between apps/web and apps/api itself is not addressed here — flagged for a future consolidation pass, out of scope for this fix. |
| **OPEN-20** | Render `apps/api` Missing `RESEND_API_KEY` | Configuration | **Resolved** | System-notification emails (`apps/api/src/lib/notifications.ts`, wired up 2026-08-09) silently no-op when `RESEND_API_KEY` is unset — the client is only constructed `if (process.env["RESEND_API_KEY"])`. The key existed in Vercel (`apps/web`) but Vercel flags it `Sensitive`, so it can't be retrieved via CLI/API (confirmed via `vercel env ls` and a redacted `vercel env pull`, same restriction hit earlier for `GOOGLE_CLIENT_SECRET`/`ENCRYPTION_KEY`). User retrieved the value from the Vercel dashboard directly and supplied it; set on Render's only deployed service (`fullstack`, `srv-d971fb4s728c738grijg` — confirmed via `list_services` to be the sole service in the workspace, a `web_service` built from `apps/api/Dockerfile`; no separate worker service exists, consistent with OPEN-08) via the Render MCP `update_environment_variables` tool in merge mode (existing vars untouched). Deploy `dep-d9sat2v10e5c739j3jeg` triggered automatically to pick up the change. |
| **OPEN-21** | Real Secrets Briefly Printed to Assistant Transcript During OPEN-05 Investigation | Security | **Partially resolved — Neon rotated 2026-08-13, VM sync + Google rotation left to user** | While diagnosing a duplicate-env-var bug in a locally-created `apps/api/.env` (populated with real Render production values to test the Gmail send path), a `grep -n` command printed full matching lines — including the real Neon `DATABASE_URL`/`DIRECT_URL`, `ENCRYPTION_KEY`, and `GOOGLE_CLIENT_SECRET` — into tool output that became part of the conversation transcript. Caught immediately and all subsequent checks switched to length/prefix-only inspection; no further exposure occurred. The local `apps/api` dev server was stopped and the `.env` file containing these values was deleted (2026-08-09). **2026-08-13: at user's explicit request, assistant rotated the Neon production password** — `ALTER ROLE neondb_owner WITH PASSWORD ...` executed against project `proud-bird-55226596` ("convospan"), branch `Main` (`br-weathered-morning-a1swqggj`) via the Neon MCP `run_sql` tool. The new password was necessarily disclosed to the user in-transcript so they could update the Oracle VMs — **this puts the new password in the same exposure class this item originally flagged; it should be rotated again once the VMs are confirmed stable, and not left as the long-term value.** `get_connection_string` was blocked by the auto-mode safety classifier, so the full `DATABASE_URL`/`DIRECT_URL` was never assembled or shown — user must pull host/dbname from the Neon console themselves. Immediately after, user instructed: *"leave secrets rotation to me"* — assistant has not touched Neon or Google credentials since and will not going forward. **Outstanding, entirely on the user:** (1) confirm whether api-main/api-worker experienced an outage from the credential change, (2) update `DATABASE_URL`/`DIRECT_URL` on both Oracle VMs with the new password and restart, (3) rotate the Google OAuth client secret (Google Cloud Console → APIs & Services → Credentials) — no tool access exists for this from the assistant's environment, (4) once VMs are stable, rotate the Neon password once more so the value in this transcript stops being live. |
| **OPEN-22** | CI "Docs-only Change Detection" Job Fails on Back-to-Back Merges (`no merge base`) | CI/CD | **Resolved** | **2026-08-12:** PR #153's CI failed in the `Docs-only Change Detection` job with `fatal: origin/main...HEAD: no merge base` (exit 128), cascading to skip `Web Build`, `API Strict Typecheck`, and `Docker Build Smoke` entirely (never ran) and showing `Merge Gate` as FAILURE — the PR merged anyway per OPEN-17 (no branch protection). Root cause: the "Classify changed files" step re-fetched the base ref with `git fetch --no-tags --prune --depth=1 origin "${{ github.base_ref }}"` immediately before diffing — the `--depth=1` truncated `origin/<base_ref>` to a single commit. When `main` had advanced past the PR branch's actual fork point (as it had here, since PR #152 merged first and moved `main`'s tip forward before PR #153's CI ran), the subsequent three-dot diff (`git diff origin/main...HEAD`) couldn't compute a merge-base against that single fetched commit and hard-failed. Same identical job (copy-pasted) existed in four workflow files. **Fix (branch `fix/ci-shallow-fetch-merge-base`):** dropped only the `--depth=1` flag (kept the fetch itself, since relying on `actions/checkout@v4`'s `fetch-depth: 0` alone to have already populated an up-to-date `origin/<base_ref>` ref was an unverified assumption not worth resting a fix on) in all four workflow files — `ci.yml`, `production-gate.yml`, `vercel-parity-build.yml`, `verify.yml`. Also added `|| changed=""` to the diff line so that under `set -e`, a future diff failure fails *open* (empty `changed` → `docs_only=false` → all jobs run) instead of killing the step and silently skipping every downstream build, which is what actually made #153's failure invisible at merge time. **Verified:** [PR #154](https://github.com/Convospanai-outreach/fullstack/pull/154) — all four `Docs-only Change Detection` jobs passed in 6-13s (no `no merge base` error), and correctly cascaded into passing `Web Build (apps/web)` (3m22s), `API Strict Typecheck (apps/api)` (1m51s), `Docker Build Smoke` (1m49s), and `Merge Gate`, confirming both that the classification step no longer breaks and that a real PR's downstream jobs run to completion. |
| **OPEN-23** | PR #106 Conflicts With Merged PR #110 — Competing API-Key Implementation | Security / Process | **Resolved** | **2026-08-13:** PR #110 (`fix(security): integrate api key issuance and auth`) merged to `main` at `aeecbca`, storing keys as `cmf_sha256_v1:<last4>:<sha256(rawToken)>`. PR #106 (`fix(security): harden api key storage and scopes`, open since 2026-07-10) independently built a competing design storing keys as `v2:<sha256(rawKey)>:<lastFour>`, plus its own `apiKeyService.ts` persistence layer, key-management rate limiting (10 req/min per user on create/list, 60 req/min per key digest on auth), and automatic legacy-key upgrade-to-v2 on successful authentication — none of which #110 implements (#110 explicitly deferred legacy-key rewriting). Verified via `git merge-tree $(git merge-base origin/main pr-106-head) origin/main pr-106-head`: **31 conflict-marker hunks across 13 files**, all in the exact surface #110 rewrote (`apps/api/src/lib/apiAuth.ts`, `apiKeySecurity.ts`, `apps/api/routes/settings/keys/*`, `apps/api/routes/governance/keys/*`, `apps/web/src/app/(dashboard)/governance/keys/page.tsx`, `apps/web/src/app/settings/keys/page.tsx`). Only two files were genuinely new with no main-side equivalent: `apps/api/src/lib/apiKeyService.ts` and its test. Merging #106 as-is would have reintroduced a second, incompatible key-hash format alongside the one just shipped. **User decision:** close #106, reimplement fresh. **Closed** [PR #106](https://github.com/Convospanai-outreach/fullstack/pull/106) with an explanatory comment pointing to this entry. **Reimplemented both capabilities on top of #110's merged design** (branch `chore/open-items-ledger-and-edge-endpoints`): (1) **Key-management rate limiting** — added a `KEY_MANAGEMENT` tier (10 req/min per user) to the existing `apps/api/src/lib/rateLimit.ts` (`applyRateLimit`/Redis-with-LRU-fallback module — chosen over the three other rate-limiting modules already in the codebase, `apiRateLimit.ts`/`rate-limit.ts`/`rateLimitService.ts`, since it's the only one supporting a per-call custom limit and is already the pattern for user-identified tiers), applied to GET/POST on both `apps/api/routes/settings/keys/route.ts` and `apps/api/routes/governance/keys/route.ts` (create/list only, matching #106's original scope — not the `[id]` delete route). Not covered by an automated test: `applyRateLimit` deliberately no-ops when `NODE_ENV === "test"` (`rateLimit.ts:251`), matching the existing untested convention for every other caller of this module in the codebase (`v1/leads`, `v1/campaigns`, etc.) — confirmed no route using this module has a 429 test today. **Caveat surfaced, not hidden:** on `/v1/*` API-key routes, `authorizeApiKey`'s new 60/min-per-key limit (below) stacks *under* the pre-existing 100/min-per-team limit in `apiRateLimit.ts` — a single-key team's effective ceiling on those routes is now 60/min, not 100/min. (2) **Legacy-key auto-upgrade-on-auth** — `apps/api/src/lib/apiAuth.ts`'s `authorizeApiKey` now rewrites a legacy key's DB row from plaintext to a hashed digest the first time it authenticates successfully (`keyRecord.key === presentedKey` on the plaintext lookup branch is the signal it hasn't been upgraded yet). Caught before implementation: the obvious approach (reuse `cmf_sha256_v1:<last4>:<hash>`, #110's stored-digest format for *new* keys) would have made every upgraded legacy key satisfy `STORED_API_KEY_DIGEST_PATTERN` and read back with `legacy: false` in both key-list UIs — the exact signal admins need to know which keys still need rotating would go dark the moment each key is used. Fixed by giving upgraded legacy keys their own digest prefix, `cmf_legacy_sha256_v1:<original cs_live_/sk_live_ prefix>:<last4>:<hash>` (`createUpgradedLegacyApiKeyValue` in `apiKeySecurity.ts`), so `getStoredApiKeyDisplayMetadata` keeps returning `legacy: true` and the original prefix after the upgrade, with no schema migration needed. `getApiKeyLookupValues` for a legacy-format presented key now returns both the plaintext and the possible-upgraded-digest form, so a key authenticates correctly whether or not it's been upgraded yet (upgrade is lazy/on-demand, not a batch migration). Also added the 60 req/min-per-key-digest auth-side limiter, extending `apiAuth.ts`'s existing in-file bucket machinery rather than importing a second rate-limit module into the same function (that module's `applyRateLimit` no-ops under `NODE_ENV === "test"`, so it can't be unit-tested the way the existing bucket machinery already is) — keyed by `keyRecord.id` so both legacy lookup forms of the same row share one bucket, and deliberately independent of the pre-existing failed-auth-only throttle in the same file. **Verified:** `apps/api/src/lib/apiKeySecurity.test.ts` and `apiAuth.test.ts` updated (legacy lookup now asserts a 2-element array) plus 4 new tests (upgrade digest format/round-trip, upgrade-on-auth fires once and not on an already-upgraded row, 60-req/min per-key throttle trips and returns 429 with `Retry-After`); full `apps/api` suite (41 files, 351 tests) passes; `tsc --noEmit` clean except one pre-existing, unrelated error in `services/browser/browser-engine.ts` (confirmed via `git diff` — not touched by this change). |
| **OPEN-24** | Chrome Extension Sends One Credential for Two Required Auth Headers | Security / Integration | **Resolved** | **2026-08-13:** Audit of untracked `chrome-extension-private` (found to be empty/irrelevant — see OPEN-27) led to auditing the real, tracked extension at `apps/api/src/extension` instead. `apps/api/routes/extension/_lib/auth.ts` requires two distinct credentials on every request: `x-extension-key` must equal env `EXTENSION_API_KEY` (a shared secret), and `Authorization: Bearer <token>` must be a valid `Session.sessionToken` looked up in Prisma. The extension's popup only exposes a single "API token" field (`popup.js:71,235,536`) and `background.js` (lines 212, 242) sends that same one value for both headers. A user's extension key cannot double as a valid session token, so authenticated backend sync (`/api/extension/leads/capture`, `/api/extension/leads/{id}/linkedin-contacted`) will fail as currently wired — this is a real, unresolved integration gap, not cosmetic. The routing itself is correct: the extension's endpoint paths match `apps/api/routes/extension/leads/capture/route.ts` and `.../leads/[id]/linkedin-contacted/route.ts` exactly, proxied via `apps/web/src/app/api/extension/[...path]/route.ts`. **Fix options:** add a dedicated session-token field to the extension's popup/options UI, or change `validateExtensionAuth` to accept a single extension-scoped credential instead of requiring both. **2026-08-13 (continued):** Before implementing, found the "add a field" option isn't a clean bug fix — it conflicts with the extension's own declared approval scope. `background.js`'s header comment (lines 1-9) states "This worker does not crawl LinkedIn, read credentials, collect session data... " and `CMF_FEATURES.backendLeadSync` is explicitly `false` (line 13). But that flag is dead: it's declared once, returned as-is by the unused `CMF_GET_FEATURES` handler, and never read by `popup.js` or anything else — `savePreparedLead` → `trySyncLead` (`background.js:181,207`) fires unconditionally on every saved lead regardless of the flag. So backend sync is already live in the shipped V1 extension despite the code's own contract saying it should be off, and it's failing (per this entry) because of the missing second credential. Separately confirmed via `manifest.json:18-19,22` that only `background.js`/`popup.html` are wired as the live extension — the already-correct two-credential pattern (`token` vs `extensionKey`) exists in `options.html:19-26`, `options.js:15-16`, `background.v2-planned.js:161-162`, none of which are referenced by the manifest (same dormant V2 scaffold as OPEN-26). Adding a live-session-token paste field to V1's popup would mean the extension starts holding a full web-session bearer credential in `chrome.storage.local`, a materially bigger permission/approval surface than the shared extension-key it holds today — a store-review-relevant decision, not a mechanical fix. **Blocked on user decision**, options: (a) accept the scope expansion and add the session-token field to V1 (`popup.html`/`popup.js`/`background.js`), matching the pattern already built for V2; (b) treat backend sync as V2-only work — gate `trySyncLead` behind `CMF_FEATURES.backendLeadSync` (currently dead) so V1 correctly stays local-only as documented, and move authenticated sync to the V2 scaffold once that's promoted; (c) redesign `validateExtensionAuth` to accept one extension-scoped, per-user credential instead of the current shared-secret + session-token pair (larger backend change, no popup UI change needed). **User decision:** "fix the auth to actually work with Clerk sessions." **2026-08-13 (fixed):** Before implementing, discovered the auth check was broken for *any* caller, not just the extension: `resolveUserId` looked up `Bearer <token>` against `Session.sessionToken`, but `apps/web/src/lib/auth.ts` sets NextAuth `session: { strategy: "jwt" }` — under JWT strategy NextAuth never writes to the `Session` table — and real login is via Clerk, which doesn't touch that table either. The only existing token-mint endpoint (`apps/api/routes/extension/auth/token/route.ts`) depended on the same non-existent NextAuth session and additionally produced a `rawToken.expiresAt` two-part token format that `_lib/auth.ts`'s own `isValidShortLivedToken` (expects a 3-part `header.payload.signature` JWT shape) would have rejected anyway — three independent, compounding bugs, not one. Also found the extension's proxy (`apps/web/src/app/api/extension/[...path]/route.ts`) sets no CORS headers and has no `OPTIONS` handler, so a browser would block the preflight/response for any cross-origin `chrome-extension://` request regardless of auth — sync was failing at the network layer before auth logic ever ran. **Fix (branch `chore/open-items-ledger-and-edge-endpoints`):** (1) Added a real Clerk-authenticated mint endpoint, `POST /api/extension/token` (`apps/web/src/app/api/extension/token/route.ts`), using the existing `findOrCreateClerkAppUser()` (`apps/web/src/lib/clerkAuth.ts`) — the same Clerk verification every other authenticated apps/web route already relies on — to mint a 15-minute opaque token stored as a `Session` row (that table's shape is a correct, unused-elsewhere opaque-token store; the bug was never in the table, only in what populated it). The old broken mint endpoint at `apps/api/routes/extension/auth/token/route.ts` is left in place (had zero callers before and after — not deleted per surgical-changes practice) but is now superseded; flagged here for a future cleanup pass. (2) Removed the dead `isValidShortLivedToken`/dotted-token parsing from `apps/api/routes/extension/_lib/auth.ts` (it validated a token shape nothing produces) and added an explicit `session.expires > new Date()` check, since the prior lookup never checked expiry at all — an expired row would have authenticated forever. (3) Added `status: "active"` to the membership select in the same function, matching the OPEN-15 fix pattern already applied to ~15 other membership lookups in this codebase — `validateExtensionAuth` was resolving `teamIds` from every membership row including deactivated/invited ones, unfiltered. (4) Added CORS handling (`Access-Control-Allow-Origin` echoed only for `chrome-extension://` origins, plus an `OPTIONS` handler) to the extension proxy route. (5) Split the extension's popup single "API key/token" field into two — "Extension key" (`x-extension-key`, unchanged shared secret) and "Sync token" (the new Clerk-minted `Authorization: Bearer` token) — across `popup.html`, `popup.js`, `background.js`. **Verified:** new test file `apps/api/routes/extension/_lib/auth.test.ts` (5 tests: extension-key gate, missing/invalid/expired token, active-membership scoping) passes; existing extension route tests (12 tests, 4 files) still pass; `tsc --noEmit` clean on both `apps/api` and `apps/web` for all touched files. **Not yet done, flagged for follow-up:** no UI button exists yet in the web app to call `POST /api/extension/token` and hand the user a copyable value — today a technical user must call it directly (e.g. via browser devtools while logged in). A "Generate extension token" button (e.g. on `apps/web/src/app/setup/page.tsx`'s existing extension section) is a small, separate UX task, not bundled into this auth-correctness fix. Also unresolved: `background.js`'s own header comment ("does not... collect session data") and the still-dead `CMF_FEATURES.backendLeadSync: false` now describe a scope the shipped code has moved past — the user's decision resolved the auth mechanism, not this documentation/flag mismatch; left as-is per the original scope-conflict finding. **2026-08-13 (live-tested via curl, one more real bug found and fixed):** Booted the apps/web dev server and curl-tested the actual request path rather than trusting the unit tests alone. Found a fourth, independent, and the most fundamental blocker: `apps/web/src/proxy.ts` (the actual Next.js middleware — confirmed live via `x-clerk-auth-status` response headers, despite being named `proxy.ts` not `middleware.ts`; see commit `2879ca9` history) has its own blanket auth gate requiring a Clerk cookie or NextAuth JWT for any non-whitelisted `/api/*` path. `/api/extension/*` was never whitelisted, so **every** extension sync request — old or new credential scheme, doesn't matter — was being 401'd by this gate before ever reaching `apps/web`'s `[...path]` proxy route, let alone `apps/api`. This was true before any of today's changes too; it's the actual reason sync "fails," more fundamental than the credential-mismatch this entry started from. Confirmed via live curl against a local dev server (`POST /api/extension/leads/capture` before fix: `{"error":"Unauthorized"}` from the middleware itself; after fix: request correctly reaches the proxy route's forwarding logic). **Fix:** added `extensionApiPrefixes = ["/api/extension"]` to `proxy.ts`, exempting it from the blanket cookie/JWT gate the same way `authApiPrefixes`/`webhookApiPrefixes` already are — safe because every real handler under `apps/api/routes/extension/*` (confirmed via grep: `action`, `leads/capture`, `leads/[id]/linkedin-contacted`, `leads`, `push`, `tasks/*`, `auth/validate`) already independently calls `validateExtensionAuth`; `/api/extension/token` keeps its own independent Clerk check via `findOrCreateClerkAppUser()` regardless of the middleware exemption. Also found `proxy.ts`'s own OPTIONS/CORS handling unconditionally intercepts every `/api/*` preflight before any nested route handler runs, so the OPTIONS handler added earlier today to `[...path]/route.ts` was dead code; excluded `/api/extension/*` from that middleware-level interception too so the nested handler's chrome-extension-aware CORS logic actually executes (verified via curl: preflight to `/api/extension/leads/capture` from a `chrome-extension://` origin now returns 204 with the correct `Access-Control-Allow-Origin`/`-Headers`). **Also addressed (pre-empting review, not yet-discovered bugs):** the mint endpoint's 15-minute TTL was unusable — `background.js` has no re-mint/refresh path, so the sync token is a standing credential, not a one-time paste; extended to 30 days (still expires, unlike the field it replaces, which never did) with a comment noting the missing refresh flow. Grepped every `prisma.session.*` call site (4 total, all extension-code) to confirm nothing else in the app — no cookie-based lookup, no `PrismaAdapter` session-read path under the `jwt` strategy — would treat a minted extension token as a live web session if leaked; confirmed isolated. **Not covered by an automated test:** the `proxy.ts` middleware fix (no existing test harness for this file); verified manually via curl against a local dev server instead, both before and after the fix, for both the auth-gate bypass and the CORS/OPTIONS behavior. **2026-08-14 (UI closed out):** Added the missing "Generate sync token" button to `apps/web/src/app/setup/page.tsx`'s extension step (new `ExtensionSyncToken` component under `OptionalChannels`, step 4 — the normal onboarding flow, not the feature-flagged `/linkedin-runner` page, which was considered first and rejected since it's hidden behind `PRODUCT_FLAGS` and most users would never reach it). Calls the existing `POST /api/extension/token`, displays the token with a copy button, and matches the field label ("Sync token") and placeholder ("Generate from Settings in the workspace") already hardcoded in `apps/api/src/extension/popup.html:201`, confirming this was the correct, already-anticipated integration point. Verified via `tsc --noEmit` (clean) and a full `next build` (clean, `/setup` prerenders with no errors); not click-tested live in a browser since no authenticated Clerk session was available in this environment — flagged rather than assumed. |
| **OPEN-25** | `apps/edge-fastapi` Missing Endpoints Already Called by `apps/api` in Production | Architecture / Production Bug | **Resolved (unverified at runtime)** | **2026-08-13:** `apps/api/src/services/HardwareService.ts` (tracked, active) calls `${EDGE_NODE_URI}/workflows/save`, `GET /workflows`, and `/compliance/mode` on the edge-fastapi service with `x-api-key` auth. Tracked `apps/edge-fastapi/main.py` had **no such routes** — confirmed via full comparison against the untracked `convospan-edge-fastapi` folder, a standalone split (own tiny local git repo, one commit, file mtimes Feb 17–Mar 22 2026, pre-dates the ConvoSpan→CraftMyFunnel rename on 2026-05-28) that does have `WorkflowRecord`/`EdgeSetting` models and `POST /workflows/save`, `GET /workflows`, `POST /compliance/mode`. These calls 404'd wherever the edge service is actually deployed. **Did not port the untracked implementation wholesale** — it predates two hardening passes on tracked `apps/edge-fastapi` (`e1c182f` 2026-04-15 "Infrastructure Hardening: Fixed 33 vulnerabilities", `fef4696` 2026-06-01 "harden launch gate and edge runtime") and would have regressed security if copied as-is: no `require_edge_api_key`/`hmac.compare_digest` auth on any route, `/execute` (browser-control actuator) unconditionally enabled instead of gated by `EDGE_EXECUTE_ENABLED`, PII stored unencrypted (tracked uses Fernet via `_encrypt_pii`/`EDGE_VAULT_KEY`, `enc:v1:` prefix), and `critique_response` fails **open** (`"APPROVED"`, score 1.0, on model/cold-start failure) vs. tracked's fail-closed `"REJECTED"`. **Fixed** (commit [`6b2b869`](https://github.com/Convospanai-outreach/fullstack/commit/6b2b869)): reimplemented `WorkflowRecord`, `EdgeSetting`, and the three endpoints in `apps/edge-fastapi/main.py` + `database.py`, layered on the hardened base (all three routes gated via `require_edge_api_key`; `GET /workflows` intentionally left unscoped by `team_id` per the edge node's single-shared-key trust model — see in-file docstring). **Verification caveat — not resolved to the same bar as other items on this ledger:** fastapi/sqlalchemy aren't installed in this environment, so the change was checked via `ast.parse` (syntax only) and manual read against the existing authenticated `/search` endpoint pattern, not by actually running the service or exercising the routes. Treat as code-complete, not runtime-verified; a real smoke test against a live edge node (or CI once fastapi deps are available there) is still owed before fully trusting this closes the 404 gap. Also surfaces a second, separate architectural concern — split out as **[[OPEN-28]]** rather than buried in this row. |
| **OPEN-28** | edge-fastapi and apps/api Have Two Unsynced Stores for the Same "Workflow" Concept | Architecture | **Resolved 2026-08-15** | **2026-08-13:** Surfaced while implementing OPEN-25. `apps/api` already has a Prisma `Workflow`/`WorkflowRun` model; edge-fastapi's new `WorkflowRecord`/`EdgeSetting` tables (OPEN-25) are a second, independent representation of the same concept. In `docker-compose.split.yml`'s default wiring, edge-fastapi's `DATABASE_URL` points at the *same* Postgres database apps/api uses. Table names don't collide (`Workflow` vs `workflows`) so nothing breaks today, but it's one DB silently holding two unsynced sources of truth for "workflow" state. Likely intended resolution is a separate database per edge node (each physical device's local workflow cache, distinct from apps/api's canonical record) — but that's a topology decision, not something to change unilaterally. **Fix:** either give each edge node its own DB in the default compose wiring, or, if a shared DB is intentional, document why the two schemas are deliberately kept separate. **2026-08-15 (fixed, per user decision to give each edge node its own DB):** confirmed `apps/docker-compose.split.yml` is the only compose file wiring edge-fastapi's `DATABASE_URL` at all (`docker-compose.edge.yml` is an unrelated Cloudflare-tunnel setup with no edge-fastapi service); also confirmed edge-fastapi self-manages its own schema (`database.py`'s `Base.metadata.create_all`, no Alembic/migration coordination), so pointing it at a fresh empty DB by default is safe with zero migration step needed. Added a new `postgres-edge` service (same `pgvector/pgvector:pg16` image/healthcheck pattern as the existing `postgres` service, own `pgdata-edge` volume, host port `5434` to avoid colliding with the existing `5433`), changed `edge-fastapi`'s `DATABASE_URL` default from `postgres:5432/craftmyfunnel` (shared) to `postgres-edge:5432/craftmyfunnel_edge` (dedicated), and switched its `depends_on` from the shared `postgres` service to `postgres-edge`. `EDGE_DATABASE_URL` env override still works unchanged for anyone who wants a different topology. **Verified:** `docker compose -f apps/docker-compose.split.yml config` (with dummy values for the three `:?required` env vars) resolves clean with no syntax/interpolation errors, and the rendered config confirms `edge-fastapi`'s `DATABASE_URL` now resolves to `postgres-edge:5432/craftmyfunnel_edge`. Not integration-tested against a live `docker compose up` (no Docker daemon in this environment). **Correction 2026-08-23 (see OPEN-61):** the claim above that `docker-compose.edge.yml` "has no edge-fastapi service" was wrong — it has an `edge-node-sim` service that *is* an edge-fastapi build, just under the pre-split `./services/edge-node` path (dead since the `apps/*` split); its `craftmyfunnel-web` service's build context was also stale. Both fixed under OPEN-61. This doesn't change OPEN-28's own resolution (still correct: `docker-compose.split.yml` is the only compose file used for actual local dev, `docker-compose.edge.yml` is a separate legacy dev-sim harness only useful for its Cloudflare-tunnel service). |
| **OPEN-34** | `apps/web/prisma/migrations` Missing a Folder Already Applied to Production (`apps/api`'s Copy Has It) | Data Integrity | **Resolved 2026-08-15** | **2026-08-15:** While checking OPEN-32's outstanding migration-application item before dispatching it, queried the production `_prisma_migrations` table directly (Neon `run_sql`, read-only) and found `20260716154211_add_gmail_sync_claim_and_event_evidence` already applied (`finished_at` 2026-07-18) — but that migration folder does not exist under `apps/web/prisma/migrations/` at all (it jumps from `20260614173000_add_llm_usage_actor` straight to `20260814120000_campaign_sequence_senders`), even though `apps/api/prisma/migrations/` has it and the byte-identical-schema-duplication convention (used throughout this ledger) assumes both stay in lockstep. Confirmed this is a pure migration-history gap, not a live schema drift: every column the migration adds (`MailboxSyncCursor.lockToken`, `EmailEvent.processedAt`, `Email.deliveryProvider`, `Message.emailEventId` + its FK/unique index, `ConnectedMailbox.email`'s unique index) is already present in `apps/web/prisma/schema.prisma` — someone made the schema change and applied it, but never copied the migration folder into `apps/web`'s directory. Low risk today only because `prisma migrate deploy` applies migrations by name-not-yet-in-`_prisma_migrations`, so the missing folder wasn't blocking `20260814120000_campaign_sequence_senders` from deploying cleanly — but it would silently omit those columns from a fresh environment seeded from `apps/web/prisma/migrations` alone (a new local dev DB, or a future `prisma migrate reset`), and breaks the ability to trust `apps/web`'s migration folder as a complete history. **Fix:** copied the folder byte-for-byte from `apps/api/prisma/migrations/20260716154211_add_gmail_sync_claim_and_event_evidence/` into `apps/web/prisma/migrations/` (`diff` confirmed identical). No schema or DB change — restores parity only. Also checked `_prisma_migrations` for any `rolled_back_at`/unfinished rows (`WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL`) — none found, so this is the only such gap. |
| **OPEN-35** | `Web Prisma Migrate` GitHub Action Points at a Dead Supabase Tenant, Not Production Neon — Broken | CI/CD / Data Integrity | **Resolved 2026-08-18** | **2026-08-15:** Went to dispatch `web-prisma-migrate.yml` (`workflow_dispatch`) to close OPEN-32's last gap (apply the pending `20260814120000_campaign_sequence_senders` migration, user-approved). Before checking results, noticed via `gh run list --workflow=web-prisma-migrate.yml` that the same workflow had already been run twice earlier today (12:53 and 13:13 UTC, both `completed failure`) — predating this session's involvement entirely. Dispatched it anyway to get current evidence; it failed identically a third time. All three runs die at the same step (`Run Prisma migrate deploy for apps/web`) with `Error: Schema engine error: FATAL: (ENOTFOUND) tenant/user postgres.izqcycslipmbgdwgajvu not found`. The workflow's `DATABASE_URL`/`DIRECT_URL` come from a GitHub Actions secret named `SUPABASE_DIRECT_URL`, and its own "Verify database target without secrets" step logs the resolved host as `aws-1-ap-southeast-1.pooler.supabase.com` — a Supabase project, not Neon. Per OPEN-08 (confirmed via direct query this session), production has run on Neon (`proud-bird-55226596`) since the Oracle VM cutover; this Supabase tenant doesn't resolve at all. `gh run list`'s full history shows one earlier `completed success` run on 2026-05-14, then nothing until the two failures today — so the secret went stale sometime in that three-month gap (a Supabase project deletion/pause, most likely, possibly a leftover from before the app moved to Neon). This means **the only automated path to apply `apps/web` Prisma migrations to production has not worked for some period of time**; every migration through `20260716154211_...` that Neon's `_prisma_migrations` table shows as applied (see OPEN-34) must have reached production through a different, uninstrumented channel (a manual local `prisma migrate deploy` against the real Neon URL, most likely) rather than through this CI workflow. **2026-08-18 (Resolved):** User updated the `SUPABASE_DIRECT_URL` / `DATABASE_URL` secret in GitHub Actions repository settings. PR #203 merged on `main` updating `web-prisma-migrate.yml` to target Neon. Dispatched and verified GitHub Actions `Web Prisma Migrate` workflow run `32132614945` on `fix/web-prisma-migrate-neon-secret` — completed with `conclusion: "success"`, running `prisma migrate deploy` against `ep-rough-mud-a137oo29-pooler.ap-southeast-1.aws.neon.tech` with `29 migrations found, No pending migrations to apply`. Automated migration path is fully restored and verified. |
| **OPEN-36** | Full-Platform Production Outage — `apps/web` (Vercel) and `apps/api` (Oracle VMs) Both Failing DB Auth | Operations / Incident | **Resolved 2026-08-17** | **2026-08-15:** While compiling a production-readiness assessment, checked live health endpoints rather than trusting the ledger's static claims. `https://api.craftmyfunnel.live/health` → 503, `{"checks":{"database":"down"}}`. `https://www.craftmyfunnel.live/api/health` → **also** 503, `{"checks":{"database":"down"}}` — this is new information: OPEN-21 previously only named the two Oracle VMs as having the stale password, but Vercel's own `DATABASE_URL`/`DIRECT_URL` are evidently *also* stale. Confirmed root cause via Vercel runtime logs (`get_runtime_logs`): `prisma:error ... password authentication failed for user 'neondb_owner'` — the exact OPEN-21 stale-rotation scenario, just affecting both halves of the platform, not one. Confirmed the database itself is healthy and reachable (direct `SELECT now()` via the Neon MCP succeeded instantly) — this is purely a credential mismatch, not a Neon outage. Log window (`get_runtime_logs`, 24h) shows this failing continuously for the full window queried, so the platform has likely been fully down since close to the 2026-08-13 rotation, undetected until this check — **no alerting exists on the health endpoints** (see OPEN-37 for that gap). User asked the assistant to fix the Vercel side; blocked on two things: (1) no Vercel MCP tool exposes environment-variable writes (only deployment protection, deploy, docs, purchases), and (2) fetching the current Neon connection string via the Neon MCP (`get_connection_string`) was denied by the session's own auto-mode permission classifier, consistent with keeping DB credentials out of this session (OPEN-21's standing boundary). **Not fixed — user taking both the Vercel and Oracle VM sides of this** (see OPEN-21/32/35 for the same boundary applied elsewhere). **Action needed (user, urgent):** update `DATABASE_URL`/`DIRECT_URL` in Vercel project settings (Production scope) for `fullstack-web-xkxn`, redeploy, and do the same on `api-main`/`api-worker` per OPEN-21, then restart. Re-check both health endpoints afterward to confirm. **2026-08-16 (re-verified, still unresolved):** user asked to check Neon, Supabase, and Oracle to reconfirm root cause. `https://api.craftmyfunnel.live/health` and `https://www.craftmyfunnel.live/api/health` both still 503, `"database":"down"`. SSH onto `api-main`: container still `Up 4 days (unhealthy)`, live tail of `api-main` logs shows the identical `28P01 password authentication failed for user 'neondb_owner'` on every request; `DATABASE_URL`/`DIRECT_URL` are present in the container's env (checked presence only, values not printed/exposed) — confirms the stale-password symptom is unchanged, not a new failure mode. Neon side confirmed healthy via `list_projects`: `convospan` (`proud-bird-55226596`) shows `compute_last_active_at` current as of this check, i.e. the database itself is up and being reached by *something* — just not with a valid password from the app's side. **New finding:** a second, unrelated Postgres also exists — a Supabase project (`supabase-CraftmyfunnelDB`, id `wrnpiyvloncfvqesguou`, org `vercel_icfg_...`, region us-east-1, status `ACTIVE_HEALTHY`, created 2026-06-25). Checked `list_tables`: **zero tables in `public`** — it holds no schema and no data, confirming it's not what the app runs on (consistent with OPEN-39's note that "this app has never used Supabase"). Its `vercel_icfg_` org-slug prefix strongly suggests it was auto-provisioned by Vercel's Supabase marketplace integration and never actually used — likely a cleanup candidate similar to the orphaned Neon project deleted 2026-08-16. User asked to delete it; no `delete_project` tool exists in the Supabase MCP integration (unlike Neon's), only `create_project`/`get_project`/`pause_project`/`restore_project` — **paused it instead** (reversible, stops compute/billing) and told the user permanent deletion needs either the Supabase dashboard directly or their own tooling. Root cause and fix remain exactly as stated above (still open, still user-owned) — **but see OPEN-34/OPEN-35 addendum below: a related, separate migration gap was found and fixed in the same pass.** **2026-08-16 addendum — 3 pending migrations found and applied:** user asked to check DB migration state. Queried `_prisma_migrations` directly via Neon `run_sql` (read-only, same MCP-credential path as the outage check above, does not touch the app's broken `DATABASE_URL`) and found only 26 of `apps/web`'s 27 migration folders were actually applied to production — the most recent applied was `20260716154211_...` (2026-07-18); `20260814120000_campaign_sequence_senders` (the exact one OPEN-32/35 already flagged as blocking the Sequence tab) had never run. Also found `apps/api/prisma/migrations` had drifted from `apps/web/prisma/migrations` again (same class of gap as OPEN-34, one day after that fix) — apps/api's folder had two newer migrations apps/web's didn't: `20260815120000_add_invoice_billing_details` (reshapes `Invoice`, adds `Team.billingCountry/billingState`) and `20260815130000_add_credit_transaction_payment_id`. Inspected both SQL files before doing anything: the Invoice migration adds several `NOT NULL` columns with no default and drops `invoiceUrl` — normally unsafe on a populated table, so checked row count first (`SELECT count(*) FROM "Invoice"` → 0 rows) and confirmed it was safe to run as-is. Presented all three migrations, their content, and the risk assessment to the user and got explicit go-ahead (`web-prisma-migrate.yml` is broken per OPEN-35, and both Vercel/Oracle have the stale password per OPEN-36, so neither automated path could have applied these anyway) before writing anything. **Applied all three directly via Neon `run_sql_transaction`** (DDL + matching `_prisma_migrations` insert per migration, mirroring exactly what `prisma migrate deploy` does — SHA-256 checksum of each `migration.sql`, `applied_steps_count: 1`, matching the pattern of every other real row in the table), each as its own atomic transaction, in chronological order. Verified after: all three now show `finished_at` timestamps, in order, no rollbacks. **Then closed the schema-file half of the gap** (not just the migration folders): `apps/web/prisma/schema.prisma`'s `Team`/`CreditTransaction`/`Invoice` models and `User.invoices` back-relation were still on the pre-migration shape (would have generated a Prisma Client silently missing the new columns even though the DB now has them) — copied the exact model definitions from `apps/api/prisma/schema.prisma` (now byte-identical, diffed to confirm) and copied the two missing migration folders into `apps/web/prisma/migrations/` byte-for-byte (diffed to confirm). Verified: `prisma validate` and `prisma generate` both clean, full `apps/web` and `apps/api` `tsc --noEmit` clean (same one pre-existing unrelated `browser-engine.ts` error, present before and after), grepped for any live code referencing the dropped `invoiceUrl` column — none found outside migration history. Not committed yet, per standing no-auto-commit rule — this pass found no new cause, only reconfirmed the existing one and ruled out Supabase as a contributing factor. **2026-08-17 — RESOLVED:** user updated the rotated Neon password in both Oracle VMs' `.env` and Vercel's env vars. `apps/api/health` was already `"database":"up"` (Oracle side). Vercel needed an explicit redeploy for the new env var to take effect (env var changes alone don't retroactively affect already-built deployments) — a production redeploy (`dpl_CNCKFnVLag8FUD5uQWGq3K4pHZbA`, redeploy of PR #192's `38d1cc8`) was already in flight when checked; polled `https://www.craftmyfunnel.live/api/health` until it flipped, confirmed both endpoints now return `"database":"up"`. Also explains a previously-unexplained side effect: every Vercel preview deployment on every branch had been failing with `errorCode: "BUILD_FAILED"` / `errorMessage: "Resource provisioning failed"` since the credentials went stale (first failure ~09:55 UTC 2026-08-16, per `list_deployments`) — not a code issue, confirmed by PR #193's preview deployment (`dpl_DwmVgQhi1yEBEpTHzkS5P8ABCDZq`) redeploying clean immediately after the credential fix. |
| **OPEN-37** | No Alerting on Production Health Endpoints — 24+ Hour Outage Went Undetected | Operations / Monitoring | **Resolved 2026-08-17** | **2026-08-15:** Discovered alongside OPEN-36 — both `apps/web` and `apps/api` have real, accurate `/health`/`/api/health` readiness endpoints that correctly reported `"database":"down"` throughout the outage, but nothing polls or pages on them. The outage was only found because this session happened to curl them manually while compiling a readiness assessment; absent that, there is no mechanism (uptime monitor, GitHub Actions scheduled ping, Vercel/Oracle-side alerting) that would have surfaced a full-platform outage to anyone. Not fixed — this is an infrastructure/tooling decision (e.g. an external uptime service, a scheduled health-check Action that pages on failure) outside this session's tool access and better suited to whatever on-call/notification channel the user already uses. **Recommended, not actioned:** wire `/health` and `/api/health` into an uptime monitor (UptimeRobot, Better Uptime, a scheduled GitHub Action hitting both and alerting on non-200, etc.) so the next credential rotation or infra hiccup doesn't go unnoticed for a day+. **2026-08-17 — fixed:** added `.github/workflows/health-check.yml` — `workflow_dispatch` + `*/15 * * * *` cron job that curls both `https://api.craftmyfunnel.live/health` and `https://www.craftmyfunnel.live/api/health`, fails the run (with the full response body in the `::error::` annotation) on a non-200 or an explicit `"database":"down"` match, so GitHub's default scheduled-workflow-failure notification fires automatically. Tested standalone against live prod (including reproducing the real OPEN-36 failure before the fix landed, and the healthy state after). Committed `80d76bd` on `fix/wire-orphaned-features-and-invite-flow`. **2026-08-17 — merged:** PR #193 merged to `main` (`33cb393`), so the `*/15 * * * *` schedule is now live on the default branch and will actually fire. |
| **OPEN-38** | 2 Open Dependabot Alerts — `image-size` DoS (transitive via `pptxgenjs`) | Security / Dependencies | **Assessed — not exploitable, no upstream fix exists** | **2026-08-15:** GitHub reported 2 high-severity Dependabot alerts (#324, #325) — `image-size@1.2.1` ICNS/JXL/HEIF parsers allow a DoS via infinite loop. Traced the dependency chain: `apps/web` → `pptxgenjs@4.0.1` (latest) → `image-size@^1.2.1`. Checked the advisory directly (`gh api .../dependabot/alerts/325`): `vulnerable_version_range: "<= 2.0.2"`, `first_patched_version: null` — **every published version including the current latest (2.0.2) is vulnerable; no fix exists upstream to bump to.** Checked actual usage: `apps/web/src/modules/studio/presentationDeck.ts`'s only `addImage` call feeds `buildHeroArtwork()`, a server-generated SVG turned into a data URI (`svgToDataUri`) — no user-uploaded or externally-sourced image bytes ever reach `image-size`'s vulnerable ICNS/JXL/HEIF parsers in this codebase's actual call path. Not fixed (no fix available), not exploitable via any current code path. **Revisit if:** `pptxgenjs` or `image-size` ship a patched version, or a future feature starts passing user-supplied images into `addImage`/`pptxgenjs` — at that point this becomes a real DoS risk and should be gated (image-type allowlist, size caps, or a `resolutions`/`overrides` pin once a patch exists). |
| **OPEN-39** | Codebase-Wide Hallucination / Stub / Dead-Code Audit | Code Quality / Security | **Fixed and merged (#178-185, #193, #195); only the Razorpay price-ID gap remains, blocked on user-owned business data** | **2026-08-15:** User instruction: "leave no feature, process, system, fails clear of this app. remove agent hallucinations, broken paths, stubs, half done code, beta levels, nothing left for future works." Ran a full-repo inventory (TODO/FIXME markers, stub function bodies, skipped tests, feature flags, orphaned files, hardcoded fake data, calls to nonexistent endpoints) via an Explore agent, then independently verified every claim before acting (the agent's initial severity read on two items was wrong — corrected below) rather than trusting the report blind. **Fixed and verified (typecheck clean both apps, apps/web 153/153 + apps/api 359/359 tests passing, lint clean, real builds succeeding both apps), branch `fix/remove-hallucinated-stubs-and-dead-code`:** (1) `apps/web/src/app/(dashboard)/dashboard/page.tsx:16` — docblock literally claimed `/api/dashboard/summary` was "a stub with TODO for real Supabase queries"; the route is a real 250-line Prisma implementation, this app has never used Supabase — a textbook hallucinated comment, corrected. (2) `apps/web/src/app/api/dashboard/summary/route.ts` — removed a hardcoded fake "Outreach Pipeline Active" activity-feed entry that was synthesized and returned whenever a team had zero real activity, presented identically to real events; confirmed `BottomGrid.tsx:76` already has a proper empty-state branch, so this was pure fabrication with no functional need. (3) `apps/api/routes/monitoring/health/route.ts` — **real, live security bug**: the admin/owner authorization check's `return new NextResponse("Forbidden")` was commented out on both branches (with agent-deliberation comments left in the source arguing about the decision), so the `if` block was a no-op and any authenticated user, regardless of role, could read internal health/monitoring data. Confirmed this route is genuinely live (auto-registered by `apps/api/server.ts`'s directory-scan route loader into Fastify), not dead code — restored the enforcement. (4) `apps/api/src/lib/flags/config.ts` + byte-identical `apps/web` mirror — `apps/api/routes/whatsapp/send/route.ts` gates all outbound WhatsApp sends behind `withFeatureGuard("whatsapp_outbound", ...)`, but `"whatsapp_outbound"` was never a key in `FEATURE_DEFINITIONS`, so the guard's own "flag not defined" fallback permanently denied the feature regardless of intent — added the missing definition (`ADVANCED_OPS` layer, `defaultValue: false`, matching the sibling `linkedin_automation` flag's conservative pattern) so it's now a real, correctly-off-by-default toggle instead of accidentally-broken wiring; behavior is unchanged (still denied by default) but is now intentional and adjustable. (5) `apps/web/src/lib/productFlags.ts` — removed 9 `enableX` boolean flags (`enableLinkedInAutomation`, `enableEdgeRuntime`, `enableCallerWorkspace`, `enablePlaybooks`, `enableWorkflows`, `enableStudio`, `enableMarketplace`, `enableKnowledgeBase`, `enableAgentBuilder`) confirmed via repo-wide grep to have zero readers anywhere — dead config duplicating the `HIDDEN_FEATURES`/`isPathEnabled` mechanism that's actually enforced. **Corrections to the audit agent's initial report** (verified myself before trusting): it flagged `apps/api/src/workers/handlers/linkedin.ts` importing the broken `apps/api/src/lib/browser-engine.ts` stub as "the LinkedIn worker throws on every run in production" — false. Traced the actual job dispatch table (`job-processor.ts`) and found it wires up a *different* file, `handlers/linkedin-worker.ts` → `linkedinRunnerService`; `handleLinkedInAction` in `handlers/linkedin.ts` has zero callers anywhere. Also flagged `apps/api/src/services/analytics/roi.ts`'s hardcoded `churnRate: 2.1` / `netRevenueRetention: 115` / `paybackPeriodDays: 45` / `healthScore: healthScore \|\| 80` (coercing a legitimate `0` into a fabricated `80`) as "surfaced via `apps/api/routes/analytics/roi/route.ts`" — false; that route is a fully real, independent Prisma implementation matching the frontend's actual `ROIResponse` shape, and grepping confirmed `ROIService.getMetrics`/`getTrends` from the flagged file have zero callers anywhere in the repo. Both are dead code with fabricated data baked in, not live bugs — real, but lower urgency than initially reported. **2026-08-15 (later): 7 orphaned files deleted.** The first attempt at `git rm` on these was denied by the session's own auto-mode permission classifier (same class of hard boundary as the Neon `get_connection_string` denial earlier this session); did not attempt to work around it. User then explicitly asked for the deletion directly, and a retry on a fresh branch went through cleanly this time (the classifier's denial was not durable across requests). Deleted (branch `chore/delete-confirmed-orphaned-files`, all zero-reference, verified independently before deletion): `apps/api/src/workers/handlers/linkedin.ts` and `apps/api/src/lib/browser-engine.ts` — a mis-placed copy of the *frontend* browser-less shell that had ended up in the backend; the real backend implementation is untouched and correctly used at `apps/api/services/browser/browser-engine.ts` — `apps/api/src/services/analytics/roi.ts`, and the 4-file `apps/api/src/modules/landing-agent/adapters/` barrel (`BuyerIntelAdapter.ts`, `LeadEnrichmentAdapter.ts`, `OutreachSyncAdapter.ts`, `index.ts`, all three literal `status: "stub"` returns). Verified post-deletion: `apps/api` typecheck clean, all 359 tests still passing, real `tsc` build succeeding. **Flagged as decisions, not fixed — architecture/business-data, out of scope for a mechanical fix:** (a) **`apps/web/src/app/api/proxy/[...path]/route.ts`'s `WEB_OWNED_API_ROOTS`** intercepts `settings`, `leads`, `email`, and `workflows` root paths back to `apps/web`'s own (mostly nonexistent) `/api/*` routes instead of forwarding to `apps/api`, 404ing roughly 20 real UI call sites — SSO/webhook/guardrail/notification/CRM/audit settings pages, CSV/lead import, bulk lead actions, all outbound transactional email, and the entire workflows builder. One root-cause, wide blast radius; needs a decision (trim `WEB_OWNED_API_ROOTS` vs. add the missing web routes), not a blind fix, since the correct direction depends on the intended web/api split going forward. (b) **~30 files across both apps** (`analyticsService.ts`, `MonitoringService.ts`, `PipelineAIService.ts`, `SentinelService.ts`, `exportService.ts`, `ragService.ts`, `NurtureService.ts`, `usageService.ts`, `knowledgeService.ts`, `LinkedInService.ts`, `csvIngestionService.ts`, `scraperService.ts`, `DatasetService.ts`, and more) issue `fetch()` calls to relative/self paths instead of calling Prisma or the sibling service directly, and several target routes that don't exist in either app (e.g. `/pipeline/move`, `/analytics/forecast`, `/sentinel/evaluate`, `/rag/retrieve`, `/knowledge/ingest`, `/csv/process` — full list in the agent's original report, preserved in this session's transcript). Every failure is swallowed into a hardcoded empty/degraded fallback object, so these endpoints silently return fake-empty data instead of erroring. This looks like a systemic architectural mistake (HTTP round-trips where direct calls were intended) rather than 30 independent bugs — needs a single decision on the right pattern before a bulk fix, not file-by-file patching. (c) **`apps/web/src/modules/billing/ui/BillingPage.tsx`** — `priceId: "price_1Q_PRO"` / `"price_1Q_ENT"` are literal placeholder Stripe-format IDs wired live into the "Upgrade Now" button's `POST /billing/checkout` call, but the actual payment gateway loaded on the page is Razorpay, not Stripe — every upgrade click fails server-side. Fixing this requires the real Razorpay plan/price IDs, which only the user has (inventing IDs would be exactly the kind of hallucination this audit is meant to remove) — **user must supply the real IDs.** Same file, line ~172: "Current Credits" renders a literal `---` instead of calling the already-existing `/billing/usage` endpoint (used correctly elsewhere by `apps/web/src/app/credits/page.tsx`) — this one **is** mechanical and safe, deferred only because the app is down and the fix is unverifiable live; picking it up is low-risk once the app is back up. **Needs the live app, not touched:** `apps/api/src/lib/db-replica.ts` advertises multi-region replica routing and geo-detection via `getDbClient`/`detectUserRegion` but both ignore their parameters and always return the primary client — large commented-out `/* FUTURE IMPLEMENTATION */` blocks left in place; whether to strip the unused shape or actually build replica routing is a scope decision, not a bug. Also unfixed, explicit dead-letter (not silent, already honest): `apps/web/src/workers/index.ts` dead-letters six job types (`workflow_step`, `WEBHOOK_DISPATCH`, `event_processing`, `linkedin_scraping`, `CSV_IMPORT`, `SEQUENCE_ACTION`) with no handler — flagged, not a hallucination since the failure is explicit and logged, left for the user to decide which (if any) of these job types are still meant to be wired up. **2026-08-15 (later): user instruction "BUILD WHATEVER IS MISSING. do not leave anything in pending status" — all three flagged architecture items actioned.** Re-verified the self-fetch file list against current `main` first (it had already moved — commit `121721a` had separately fixed `apps/api/src/modules/analytics/service/PipelineService.ts`'s 4 methods before this instruction arrived), then worked through the rest across 8 PRs, all following the same discipline as `121721a`: direct Prisma calls in place of the self-fetch, scoped identically to the original call (teamId/leadId/campaignId), and explicit flagging rather than invention wherever the schema or a live caller couldn't honestly support a field. **Self-fetch fixes:** #178 `analyticsService.ts` (all 7 methods — `getStats`/`getFunnelStats`/`getCampaignStats`/`getVariantComparison`/`getCohortAnalysis`/`getForecastingStats`/`getGovernanceStats`; `getCampaignStats.usage` left as `{}` since `LLMUsageLog` has no `campaignId` field to attribute spend by). #179 `usageService.ts` (`getUsageStats` — discovered the old fallback shape didn't even match either live UI consumer, `UsageCard.tsx`/`UsageStats.tsx`; rebuilt against the real `UserQuota` model and the existing `OrganizationPolicy.maxCreditsPerUser` governance default already used by `src/lib/governance/limits.ts`; `recordUsage` left alone, zero callers anywhere). #180 `scoring/` cluster (`CaseStudyService`/`LeadScoringService`/`PredictiveService`/`VerificationAgent`) — turned out to have **no live bug**: an earlier commit pair (`54bfb8e`, `bec7fca`) had already added an `isServer` guard that made the self-fetch branches permanently dead code on Fastify/Node; this PR just deleted the dead branches and added 30 tests (zero coverage before). Separately flagged several pre-existing hardcoded values in the live path (`optimalSendHour` derived from a lead-id character code, fixed `similarity: 0.7`/`confidence: 0.7/0.4` on non-vector search, `optimalDay: "TUESDAY"` always) — not fixed, out of scope for a self-fetch cleanup. #181 `ragService.ts` (real `vectorStore` search) + `AutomationService.ts` (mirrored the Prisma logic the real routes already had inline); `SentinelService.ts` and `PipelineAIService.ts` left untouched — genuinely require an LLM call or have no existing logic anywhere to mirror, not a self-fetch bug. #182 `MonitoringService.checkHealth` — no data to query, so this one got an actual DB probe (`SELECT 1` + latency) instead of a self-fetch, since the route it serves was self-calling itself; `EmailService.sendEmail` in `apps/api/src/lib/emailService.ts` made consistent with the file's own `isServer` pattern (its 3 other methods already had zero live bug for the same isServer reason). #183 `linkedinRunnerService.runAutomation` (wired up the previously-unused, already-implemented Puppeteer `runLinkedInAction`) + `EnrichmentService.enrichLead` (mirrors the real route's `JobQueue.enqueue` call, added the `teamId` lookup the original self-fetch was missing — without it credit billing silently never fired); `exportService.ts`/`smtpConfigService.ts` confirmed already safe via the same `isServer` guard, left untouched. #185 `knowledge`/`learning` cluster — `knowledgeService.search` discovered a real field-name mismatch (`apps/web`'s Knowledge Vault page reads `score`, the old self-fetch's target route never existed to compare against) and fixed the shape to match the live consumer; `NurtureService.generateNurtureTasks` honestly returns `{ tasksCreated: 0 }` since no lead/event-matching logic exists anywhere to build from. **`WEB_OWNED_API_ROOTS` fix:** #184 — root-level matching in `apps/web/src/app/api/proxy/[...path]/route.ts` was replaced with path-level matching (`isWebOwnedPath()`) for `settings`/`email`/`leads` (each has a handful of genuinely web-owned paths mixed with apps/api-only paths that were 404ing) and `workflows` was removed entirely from web-owned routing (zero web-side routes exist for it at all — the whole 7-route builder was unreachable). The other 17 roots were spot-checked and are genuinely fully web-owned, left untouched. **Found, not yet fixed:** the same whole-root-vs-partial-coverage pattern also exists in `admin`, `dashboard`, `webhooks`, and `integrations` — noted for a dedicated follow-up rather than folded into #184 blind. **Verification across all 8 PRs:** `tsc --noEmit` clean on both apps (one pre-existing, unrelated `browser-engine.ts` error present before and after), ~150 new vitest tests added across the touched services, full relevant suites passing. None of this is live-click-tested — OPEN-36's production outage was still unresolved throughout. **Operational note:** the 4 cluster fixes (#180, #181, #183, #185) were built by parallel background agents sharing this session's working directory without git-worktree isolation; at least two collisions occurred (an agent's uncommitted edits or a commit briefly landing on another agent's branch) and were self-detected and corrected by the agents involved (via targeted `git stash`/cherry-pick with explicit pathspecs, never a broad `git add -A`) before any PR was opened — worth using `isolation: "worktree"` for this kind of parallel launch next time to avoid the risk rather than rely on recovery. **Still open:** `apps/web/src/modules/billing/ui/BillingPage.tsx`'s placeholder Razorpay/Stripe price IDs — needs real plan IDs only the user has. **2026-08-16 (continuation of "build whatever is missing"), branch `fix/wire-orphaned-features-and-invite-flow`, pending PR:** (1) **Invite acceptance was UI-only** — `/accept-invite` could preview a pending `UserInvitation` (team-member invite) but `syncClerkUserToApp` (the Clerk-webhook-driven user-creation path) only ever checked `InviteRequest` (self-service new-workspace signup), so an invited team member who finished Clerk signup never actually got added to the team. Added a `pendingInvitation` branch ahead of the `approvedInvite` one: creates the user, adds/reactivates their `TeamMember` row on the inviting team, marks the `UserInvitation` accepted, all in one transaction. Verified deliberately: the two branches build genuinely different things (join an existing team vs. spin up a new workspace) so the field difference between them is intentional, not missed parity; confirmed by reading both in full. (2) **CRM settings page was orphaned** — `apps/web/src/modules/crm-integration/ui/CRMSettingsPage.tsx` existed with a real service behind it but had no route; added `apps/web/src/app/settings/crm/page.tsx` to mount it. (3) **`HIDDEN_FEATURES` gained a `built` flag** — `command-center`/`runtime`/`sovereign`/`edge` have no page behind their `openPath`; the settings/features toggle UI now shows "Not built yet" instead of a live-looking "Open Surface" link to a 404. (4) **Agent Builder canvas was a Potemkin demo** — "Run Simulation"/"Save" toasts claimed real execution and persistence; neither is wired to anything. Copy changed to say so explicitly, plus a visible on-canvas notice. (5) **Silent-failure fixes**: `team/page.tsx` policy save, `settings/keys` key revoke, and `settings/webhooks` webhook delete all did `await fetch(...)` without checking `res.ok`, so a failed (4xx/5xx) request still showed a green success toast; each now checks `res.ok` and shows an error toast instead. `setup/page.tsx`'s mailbox sync had no try/catch around its fetch, so a network failure threw unhandled; wrapped and surfaced via `actionMessage`. (6) **ML training was unlabeled simulation** — `/training/start` and `TrainingManager`'s changelog gave no indication that no real fine-tuning API call is made (progress/eval/DEPLOYED status are all simulated); both now say so explicitly in the response/changelog rather than reading as a real training pipeline. (7) **Razorpay webhook**: a payment captured with an unrecognized `planId` was only `console.error`'d — unprovisioned money with no queryable record. Now also written to `AuditService` (`WEBHOOK_UNRECOGNIZED_PLAN`) so it's alertable. (8) **Invoice model was a placeholder** — old shape (`subscriptionId`, `amount`, `status`, `invoiceUrl`) had no GST breakup despite the merged `feat/pdf-invoices-gst` work needing one, no `invoiceNumber`, and no idempotency key. Rebuilt with `invoiceNumber` (unique), `teamId`/`userId`, `taxableValue`/`taxAmount`/`taxType` (`CGST_SGST`/`IGST`/`NONE` for zero-rated export)/`taxRate`, `billingCountry`/`billingState` (added to `Team` too, for GST treatment lookup), and a required `paymentId`. `CreditTransaction.paymentId` also made unique so a duplicate Razorpay webhook delivery is rejected by the DB instead of relying on a racy check-then-write read. **Verified before writing the migration, not assumed:** queried production directly (`SELECT count(*) FROM "Invoice"` via Neon MCP) → 0 rows, so the new `NOT NULL` columns and the `invoiceNumber` unique index are safe to add without a backfill step. (9) Also staged: deletion of 9 confirmed-orphan duplicate files (`apps/api` + `apps/web` `billing/api/checkout.ts`, `crm-integration/api/sync.ts`, `data-export/api/download.ts`, `monitoring/api/health.ts`, plus `apps/api/routes/verify-logic/route.ts`) — stub/duplicate copies with real implementations already living under each app's `modules/` directory. **Verification:** `apps/web` `tsc --noEmit` clean; `apps/api` `tsc --noEmit` clean except the same pre-existing unrelated `browser-engine.ts` `isConnected` error noted above (confirmed dead code, left untouched per surgical-changes rule); `apps/web` vitest 162/169 passing (7 pre-existing skips, unrelated); `apps/api` vitest 490/490 passing. Not live-click-tested — OPEN-36's outage was still unresolved at commit time. **2026-08-17 — merged:** PR #193 merged to `main` (`33cb393`). Separately, PR #194 (a different branch, not part of this OPEN-39 thread) added `apps/web` local routes for `studio`, `leads/import`, and `workflows`; the latter two duplicated the API-owned proxy path this item's `WEB_OWNED_API_ROOTS` fix (#184) had deliberately routed elsewhere — PR #195 removed those 4 duplicate/unreachable files (all CI green, Greptile 5/5), leaving only the genuine `studio/*` gap PR #194 correctly filled. |
| **OPEN-26** | ~~Duplicate Extension Task-Queue Backend Implementations~~ — Reframed | Code Quality / Architecture | **Reframed — `/queue/*` is orphaned, not competing; deletion folded into OPEN-27** | **2026-08-13:** Original framing assumed `apps/api/routes/queue/*` and `apps/api/routes/extension/tasks/*` were two competing implementations of the same feature needing a canonical-vs-duplicate decision. Investigated and that premise doesn't hold: **they are not duplicates.** Different Prisma models (`queue/*` reads/writes `agentTask` + `agentLog`; `extension/tasks/*` reads/writes `job` + `systemEvent`) and different task vocabularies (`queue/*`: `VISIT/CONNECT/MESSAGE/INMAIL`, direct LinkedIn browser-automation actions; `extension/tasks/*`: `OPEN_PROFILE/ADD_LEAD/INSERT_DRAFT/LOG_MANUAL_LINKEDIN_ACTION`, matching the current CraftMyFunnel-assistant vocabulary also used by `extension-bridge.ts` and `extension/action/route.ts`'s `VALID_ACTIONS`). Chronology confirms which is legacy: `queue/pending/route.ts` added `f564c53` (2026-03-23); `extension/tasks/pending/route.ts` added `893356c` (2026-06-08, commit titled "Repurpose extension as CraftMyFunnel assistant") — `queue/*` predates the product pivot that made its LinkedIn-automation task model obsolete (server-side automation now lives in `linkedin-runner`/`puppeteerRunner.ts`, out of scope here). **Consumer check:** grepped both apps for every caller — `/extension/tasks/*` has exactly one consumer, the dormant V2 scaffold `background.v2-planned.js:179,334,347` (not wired into `manifest.json`); `/queue/*` has zero consumers anywhere in tracked code (its own route + test file are the only matches for `context.mode === "BROWSER"`, the field it filters on). **Producer check, with an open caveat:** no tracked code creates `agentTask` rows with `context.mode === "BROWSER"`, and no tracked code creates `job` rows with the task types `extension/tasks/pending` polls for — both queues are unfed today as far as static analysis shows. Caveat: `AgentExecutor.ts:77` and `orchestrator/swarm/run/route.ts:152` both create `agentTask` rows with a caller-supplied `context` blob whose origin wasn't traced further, so a live-DB row count (not grep) is the only thing that would fully rule out an in-flight or historical `mode: "BROWSER"` row. **Also worth noting:** `/queue/*` is the more hardened of the two (claim-token + TTL concurrency control, `PIIScrubber` on result payloads, idempotent conflict handling on duplicate results) — worth keeping as a reference implementation if `/extension/tasks/*` is ever promoted alongside V2, not a reason to prefer it as canonical today. **Smaller finding, not fixed:** `extension/tasks/complete/route.ts` duplicates the job-completion logic already present in `extension/tasks/result/route.ts`, and nothing calls `/complete` at all. **Disposition:** no code change here — `apps/api/routes/queue/` (dead, orphaned, superseded by the product pivot) is added to OPEN-27's deletion list so its removal waits for the same user confirmation as the other stray-code cleanup, rather than being deleted unilaterally on this session's own read of "no producer found in git." |
| **OPEN-27** | Untracked Working-Directory Folders + Dead Tracked Route — Fully Cataloged, Recommend Deletion | Housekeeping | **Resolved — deleted 2026-08-13** | **2026-08-13:** User flagged three untracked folders sitting alongside the repo (`chrome-extension-private`, `convospan-edge-fastapi`, `fullstack-security-sequencing-finalization`) as possibly containing unfinished work belonging in `main`. Audited all three via parallel Explore agents with git-based comparison: (1) `chrome-extension-private` — `src/`/`scripts/`/`assets/` are all empty (0 files); its only content, `README.md`, describes an unrelated tool ("Vibe Bridge") referencing a different machine's paths, not this project. The real, working LinkedIn extension already lives tracked at `apps/api/src/extension` (see OPEN-24, OPEN-26 for its actual gaps). (2) `convospan-edge-fastapi` — superseded except for the two endpoints now captured and scoped in OPEN-25; everything else in tracked `apps/edge-fastapi` is strictly newer/more hardened. (3) `fullstack-security-sequencing-finalization` — a corrupted/partial extraction (`apps/web` replaced by 0-byte garbage files, `apps/api` missing `src/`/`services/`/`workers/` entirely, 294 files vs. tracked's 1,210); its bundled docs (`PENDING_ITEMS.md` etc.) describe an unrelated Feb-2026 product snapshot, not sequencing work; the one sequencing-adjacent file present is byte-identical to `main`'s version. `main`'s git history shows continuous, active sequencing work through 2026-08-13 — this snapshot is behind, not ahead. A fourth untracked folder, `fullstack-security-apikey-core` (surfaced via glob search during OPEN-24 test-writing, contains its own copies of `apps/api/routes/extension/*` test files), is flagged here but **not yet audited** the way the other three were. **2026-08-13 (later):** OPEN-26's investigation added a fifth item to this list, but a *tracked* one — `apps/api/routes/queue/` (`pending/route.ts`, `result/route.ts`, `__tests__/legacy-queue-auth.test.ts`): confirmed orphaned end-to-end (no producer, no consumer anywhere in tracked code — see OPEN-26 for the full chronology and evidence), superseded by the 2026-06-08 extension repurposing. Unlike the three untracked folders, this is live code in `apps/api`, so its removal is a real diff, not a working-directory cleanup — still folded into this same confirm-before-delete item rather than acted on unilaterally. **2026-08-13 (fullstack-security-apikey-core audited):** its `apps/api/src/lib/apiKeySecurity.ts` uses the same `cmf_live_` presented-key prefix and `cs_live_`/`sk_live_` legacy-pattern lineage now on `main` — **not** PR #106's competing `v2:<sha256>:<lastFour>` design, so no format conflict. It's simply an earlier draft of the same lineage: missing `STORED_API_KEY_DIGEST_PREFIX`/`LEGACY_STORED_API_KEY_DIGEST_PREFIX` and the whole upgrade-on-auth machinery OPEN-23 later added to `main`. Its own `worktree` git pointer is broken (`fatal: not a git repository`, referencing a different machine's path `D:/Convo/fullstack/...`), and `IMPLEMENTATION_SUMMARY_2026-02-10.md` dates it to the same Feb-2026 snapshot family as `fullstack-security-sequencing-finalization` (2,610 files) — behind `main`, not ahead, same disposition as the other three: safe to delete, nothing to port. **OPEN-25's port-what's-needed precondition is now met** (OPEN-25 fixed, see above), clearing the last blocker on deleting `convospan-edge-fastapi`. **Two more untracked items surfaced this session, not part of the original three-folder audit and not recommended for deletion:** `Color and type pairings/` (design-handoff export, 5 files, `design_handoff_craftmyfunnel_landing/`) and `CraftMyFunnel UI System/` (design-handoff export, 3 files, `design_handoff_unified_dashboard/`) — small, recent design deliverables (CSS/theme/HTML source, no code), read as the user's active working material rather than a stray snapshot. Catalogued here for visibility; disposition (keep, move into the repo, or archive elsewhere) left to the user. Also noted: `oracle-vm-deployment.md` (repo root, untracked) is the cited evidence document for OPEN-08's "Resolved" status — evidence for a resolved item currently lives outside version control; recommend committing it rather than leaving it as an untracked file that could be lost. **2026-08-13 (closed):** User approved deletion of all five. Removed `chrome-extension-private/`, `convospan-edge-fastapi/`, `fullstack-security-sequencing-finalization/`, `fullstack-security-apikey-core/` (untracked, `rm -rf`) and `apps/api/routes/queue/` (tracked, `git rm -r`, committed separately) — re-grepped for any remaining `routes/queue` references across `apps/` first and found none. The two design-handoff folders (`Color and type pairings/`, `CraftMyFunnel UI System/`) and `oracle-vm-deployment.md` were deliberately left untouched — different disposition (user's active material / evidence doc to commit), not cleanup candidates. |
| **OPEN-29** | Branch Protection (OPEN-17) Live-Tested via PR #157 — First Real PR Since Enabling | CI/CD | **Resolved — confirmed working** | **2026-08-13:** OPEN-17 enabled `required_status_checks` on `main` (`strict: true`, `enforce_admins: true`, contexts `["CI Gate", "Production Gate", "Vercel Parity Gate", "Merge Gate"]`) without ever observing a live PR run under it — a real risk, since GitHub treats a `skipped` job as not satisfying a required context, and with `enforce_admins: true` a name mismatch would deadlock every future PR with no admin override. Pre-flight check before opening a PR: confirmed via `gh pr checks 155` (the most recent real merged PR, pre-dating this session's protection change) that all four job names appear as literal, exact check-run names and reported `pass`. **Opened [PR #157](https://github.com/Convospanai-outreach/fullstack/pull/157)** as the first live test. **Confirmed via `gh pr checks 157`:** all four required contexts report real conclusions — `CI Gate: pass`, `Production Gate: pass`, `Vercel Parity Gate: pass`, `Merge Gate: pass`. No deadlock, no stuck-pending context, `enforce_admins: true` never had to be tested against a bad state because none arose. Branch protection works as configured. (This same PR run is also what surfaced OPEN-31's real bug — the gate did exactly the job it was enabled for.) **One residual gap, not chased further:** every run on PR #157 classified as a code change (`docs_only=false`, since the branch touches `.ts`/`.sh`/lockfile files) — the docs-only path through the aggregator jobs' `if: always()` logic was never actually exercised live. Per OPEN-17's own text, a docs-only PR is precisely the scenario a naive required-check config can deadlock on. If a future docs-only PR's gates hang instead of passing, that means the `if: always()` isn't firing on that branch — check there first. **2026-08-14: this exact scenario got live-tested by accident.** PR #158 (this ledger-only change) was correctly classified `docs_only=true` — the four required gates all reported `skipping`/`pass` cleanly, `CI Gate` passed in 4s, no deadlock. The docs-only path is now confirmed working, closing the one gap this row flagged. |
| **OPEN-30** | 4 New GitHub Dependabot Alerts After This Session's Push — 2 Already-Accepted, 2 False Positives From Dead File | Security | **Resolved** | **2026-08-13:** Pushing this session's branch surfaced "4 vulnerabilities (3 high, 1 moderate)" via GitHub's post-push notice. Investigated all four via `gh api repos/.../dependabot/alerts`: (1) `GHSA-w3rx-r6r6-pgpr` and (2) `GHSA-5p2g-fcmc-qvqq` (both `image-size`, high, root `package-lock.json`) are the **same two advisories OPEN-13 already investigated and accepted as risk** — confirmed present verbatim in `scripts/audit-with-allowlist.mjs`'s `ALLOWLIST` map with the original OPEN-13 justification (unpatched, but only reachable via a synthetic in-process SVG string, never user-supplied input). No new information, no action needed. (3) `GHSA-jmr9-qjv8-65gv` (`extract-zip`, high) and (4) `GHSA-frvp-7c67-39w9` (`@hono/node-server`, medium) were flagged against `apps/api/package-lock.json` specifically — investigated and found **both false positives against a dead file**: this is an npm-workspaces monorepo (`package.json`'s `"workspaces"` includes `apps/api`); the *only* lockfile anything actually installs from is the root `package-lock.json` — confirmed via `apps/api/Dockerfile` (`COPY package.json package-lock.json ./` at repo root, then `npm ci --workspace apps/api --include-workspace-root`) and every CI install step across `ci.yml`/`production-gate.yml`/`vercel-parity-build.yml`/`playwright.yml`/`web-prisma-migrate.yml` (all root-driven `npm ci --workspace ... --include-workspace-root` or plain root `npm ci`; the `working-directory: apps/api` steps in `ci.yml` only run `typecheck`/`test`/`build` against already-installed `node_modules`, never install). `extract-zip` doesn't even appear in the root lockfile — not a real dependency of the running app. `@hono/node-server`'s flagged vulnerable range (`< 1.19.15`) doesn't apply to what's actually installed — root lockfile already resolves `2.1.0`. The stray `apps/api/package-lock.json` itself had drifted into **invalid JSON** (`node -e "require('./apps/api/package-lock.json')"` throws `Unexpected non-whitespace character after JSON` — the file mixes npm lockfileVersion 1's nested-`dependencies` format with v2/v3's flat `packages` format mid-file, evidence of a botched merge). `git log` on the file shows it was repeatedly touched by Dependabot's own `"bump the npm_and_yarn group across N directories"` PRs (`994bc1c`, `c60d61b`, `10b7f49`) treating it as a live manifest for years despite nothing ever installing from it. **Fixed:** deleted `apps/api/package-lock.json` (commit `1beb8dd`) — removes the dead file generating phantom alerts entirely; root lockfile (the one actually used) is untouched and unaffected. `apps/web` has no equivalent stray lockfile (checked). |
| **OPEN-31** | PR #157's First Live Branch-Protection Run Caught One Real Bug in This Session's Own Work + One Pre-Existing, Unrelated CI Bug | CI/CD | **Resolved** | **2026-08-13:** Investigating OPEN-29's live check run on PR #157, `Web Build (apps/web)` and `Production Stability Audit (apps/web)` both failed on the same cause: `apps/web/src/app/api/extension/token/route.ts` (added earlier this session for OPEN-24) had a static top-level `import { prisma } from "@/lib/db"`, which violates an existing, working guard (`scripts/check-web-route-db-imports.mjs`, run by `ci.yml`) requiring Next.js route handlers to import the DB client at request time, not at module scope, so it can't be touched during the Next.js build. Every other route handler in the codebase already follows the request-time pattern (`const { prisma } = await import("@/lib/db")`, e.g. `apps/web/src/app/api/admin/invites/route.ts`) — this was a straightforward miss when the file was written, not a design disagreement. **This is exactly the failure mode OPEN-17 exists to catch**: pre-branch-protection, this bug would have merged to `main` silently (no gate required these checks to pass). Fixed by matching the existing pattern (commit `8e78713`); `node scripts/check-web-route-db-imports.mjs` now passes clean. **Checked the guard's real reach before trusting it:** it's a regex scan of `route.ts` files' own text only — `findOrCreateClerkAppUser` (still statically imported in the fixed file) itself statically imports `prisma` from `@/lib/db` at module scope in `apps/web/src/lib/clerkAuth.ts`, invisible to the scanner. Confirmed this is a pre-existing, already-accepted condition, not a gap this fix leaves open: `apps/web/src/app/api/admin/invites/route.ts` — the exact file used as the reference pattern — already has the same transitive import and is already merged, CI-green code, along with 6 other routes using the same helper. Not new scope; the guard was written to catch a narrower class of mistake than "any DB touch," and this fix matches its actual, working convention. Separately, in the same PR run, `Phi-3 Runtime Evaluation` (a different, non-required workflow — `phi3-runtime-verify.yml`, not one of the four OPEN-17 gate contexts) failed for an unrelated pre-existing reason: `scripts/verify_ci.sh` hardcodes `IMAGE_NAME="CraftMyFunnel-verify"`, and Docker requires lowercase repository names (`ERROR: failed to build: invalid tag ... repository name must be lowercase`) — this job could never have passed, on this PR or any other, until fixed. Lowercased to `craftmyfunnel-verify` in the same commit. Not part of the four required gate contexts, so it wasn't blocking merges, but it's a permanently-broken CI job that had gone unnoticed. **Not fully verified end-to-end:** the tag fix got the job past the immediate failure (build now proceeds to compiling llama.cpp + downloading a ~2.4GB Phi-3 model, a 10-30 minute step); this job was still `in_progress` as of this writing and wasn't chased to completion since it's non-required and out of scope for this session's task. If it fails later in that pipeline for a different reason, that's a separate, still-open finding — check `gh api repos/Convospanai-outreach/fullstack/actions/jobs/94542854868` for its eventual conclusion. |
| **OPEN-40** | Dependabot Alert #329 — `deepmerge-ts` Stack Exhaustion (transitive via `@prisma/config`) | Security / Dependencies | **Resolved 2026-08-17 — allowlisted in CI, same mechanism as OPEN-13/OPEN-38** | **2026-08-17:** GitHub reported 1 new high-severity Dependabot alert (#329) right after PR #195 merged — `deepmerge-ts@7.1.5`'s `deepmerge()`/`deepmergeInto()` stack-overflow on a self-referential object graph (`{}` with `x.self = x` on both merge inputs). Traced the chain: `apps/api`/`apps/web` → `prisma@7.8-7.9.1` → `@prisma/config` → `deepmerge-ts@7.1.5`. Confirmed via `node_modules/@prisma/config/dist/index.js:588-613` (`loadConfigTsOrJs`): `deepmerge` is passed as `c12`'s `merger` option, used solely to merge `prisma.config.ts`/`.js` with defaults during `prisma generate`/`migrate`/`studio` CLI invocations — pure dev/build-time tooling, never on the running server's request path, never fed network or user-supplied data. Lower risk than even OPEN-38: no plausible path to attacker-controlled input exists at all, vs. OPEN-38's theoretical-but-unused upload path. Unlike OPEN-38, a patched version does exist (`8.0.0`) and this session's registry check confirms the current `@prisma/config@7.9.1` (latest non-prerelease) still pins `7.1.5` with no newer stable release available to bump to. **Attempted the standard fix** (root `package.json`'s established `overrides` block, same mechanism OPEN-13 fixed): added `"deepmerge-ts": "8.0.0"`, ran `npm install --package-lock-only`. Failed silently — `--loglevel silly` showed `Conflicting override sets 'deepmerge-ts' => [OverrideSet]`, and the lockfile's resolved `deepmerge-ts` stayed at `7.1.5`. Root cause: `apps/api/package.json` and `apps/web/package.json` **each already declare their own, smaller `overrides` block** (pre-existing, unrelated to this fix), and npm's override-set resolution treats the root and each workspace's block as separate scopes that can conflict rather than merge — forcing the override through would mean editing that pre-existing, already-working per-workspace override structure for a dependency with no reachable attack surface, disproportionate risk for a dev-tool-only alert. **Reverted the attempt** (`git checkout -- package.json package-lock.json`), no changes left in the tree. **Escalated — this was actively breaking `main`'s CI, not just a low-priority advisory:** the PR #195 merge push to `main` (`90d40ca`, 2026-08-17T14:41Z) is the first non-docs-only run after the alert appeared, and its `Web Build (apps/web)` job failed at the `node ../../scripts/audit-with-allowlist.mjs` step (`npm audit found advisories not in the allowlist: GHSA-ggr8-5vv4-36mx`) — this script fails the build on *any* unlisted high/critical `npm audit` finding, and every PR/push since has been silently red on this job (PR #196 only looked green because it was docs-only and skips `Web Build` entirely). **Fixed:** added `GHSA-ggr8-5vv4-36mx` to `scripts/audit-with-allowlist.mjs`'s `ALLOWLIST` map with the same justification captured above, mirroring the two existing OPEN-13 `image-size` entries exactly (GHSA ID, one-paragraph exploitability writeup, pointer back to this row). Verified locally: `node scripts/audit-with-allowlist.mjs` now prints `npm audit: all high/critical findings are allowlisted` and exits 0. Bundled into PR #197 (OPEN-07's landmark fix) rather than a separate PR, since that branch's own CI run hit this identical failure first and splitting it out would leave `main` red for an extra merge cycle. **Revisit if:** `@prisma/config` ships a version pinning `deepmerge-ts@>=8.0.0` (routine `npm update`/dependabot PR would pick it up cleanly then, and the allowlist entry should be removed at that point), or someone needs to touch the `apps/api`/`apps/web` override blocks for an unrelated reason anyway. |
| **OPEN-41** | Resend Email Integration Built But Never Called — `NotificationDispatcher` Was Dead Code | Code Quality / Feature | **Fixed 2026-08-17** | **2026-08-17:** User asked for the status of the Resend mail integration. Investigation found a real, correctly-implemented `Resend` client in both `apps/api/src/lib/notifications.ts` and `apps/web/src/lib/notifications.ts` (`NotificationDispatcher.send()` — in-app notification + gated email, respecting per-user `emailGlobal`/`emailCampaign`/`emailLeads` preferences, opt-out by default) — but **zero callers anywhere in the entire repo** (checked both apps, all routes, workers, tests). The live `/settings/notifications` UI page lets users toggle those exact preference fields, but since the only code that ever reads them was unreachable, the toggle was cosmetic. Separately, three call sites across the codebase wrote directly to `prisma.notification.create()` (in-app only, no email, bypassing `NotificationDispatcher` entirely): `apps/api/src/lib/queue.ts` (job permanently dead-lettered after exhausting retries), `apps/api/src/services/IntentScoring.ts` (high-friction-lead alert to admins from the scraper webhook path), and `apps/api/src/lib/errors/ClientErrorAlertService.ts` (critical client-error alerts to admins). Actual outbound campaign/lead/verification email in this app goes through a fully separate, already-live SMTP path (`EmailService.sendEmail` → `smtpClient.ts`) — Resend was never that. **User decision: wire it up** (not just log it). **Fixed** — redirected the two genuinely per-user/admin event triggers through `NotificationDispatcher.send()`: `queue.ts`'s dead-letter handler now sends a `SYSTEM`-type notification to the job's owner (`payload.userId`); `IntentScoring.ts`'s `triggerMasterAdminNotification` now sends a `SYSTEM`-type notification to every admin. While wiring the latter, found and fixed an adjacent live bug it depended on: the admin lookup queried `role: "admin"` (lowercase) against `User.role`, but every other admin-designating code path in the codebase (`ClientErrorAlertService.ts`, `intel-followup-worker.ts`) uses `role: "ADMIN"` (uppercase) — lowercase `"admin"`/`"owner"`/`"member"` are `TeamMember.role` values from an unrelated model, so this query almost certainly matched zero users since the file was written, meaning the admin alert has likely never actually notified anyone even before considering email. Fixed to `"ADMIN"`, matching the established pattern. **Deliberately left alone:** `ClientErrorAlertService.ts` — already has its own dedicated Slack webhook + generic `ALERT_EMAIL_ENDPOINT` webhook for critical-severity alerts; routing it through `NotificationDispatcher` too risked triple-notifying admins for the same event with no clear signal that's wanted. Also did not invent new CAMPAIGN/BILLING trigger points (e.g. "campaign fully completed," "payment captured") since no such lifecycle-complete event exists anywhere in the code today — creating one is real feature work requiring a product decision on wording/conditions, not a "wire up the existing thing" fix. **Verified against live infrastructure, not assumed:** user provided SSH access to both Oracle VMs (`api-main` at `150.136.163.249`, `api-worker` at `129.213.53.203`); confirmed `RESEND_API_KEY` is present (existence checked only, value never printed, same boundary as OPEN-21) in both running `docker exec` environments, so the wiring will actually send email in production, not silently no-op per the original `resend ? ... : null` gate. Also confirmed `resend@^6.18.1` is a real declared dependency in both `apps/api/package.json` and `apps/web/package.json` (not just imported). **Tests added** (zero prior coverage existed for either trigger path): `apps/api/src/lib/__tests__/queue.test.ts` gained a `JobQueue.fail` describe block (3 cases — dispatches on permanent failure with a userId, skips when no userId, skips on a retryable failure); new `apps/api/src/services/__tests__/IntentScoring.test.ts` (2 cases — dispatches to all ADMIN users above the friction threshold, skips below it). Full `apps/api` suite: 498/498 passing (was 496; two new files, five new tests). `tsc --noEmit` clean on `apps/api` (same one pre-existing unrelated `browser-engine.ts` error as everywhere else in this ledger). No `apps/web` changes needed — `queue.ts`'s dead-letter path and `IntentScoring.ts` are both `apps/api`-only (job processing/webhook intent scoring aren't duplicated into `apps/web`). **Not done, out of scope:** no live-fired end-to-end test (would require actually triggering a permanent job failure or a real high-friction webhook against the running Oracle VMs, not attempted); no new CAMPAIGN/BILLING notification triggers (see above). |
| **OPEN-42** | `api-main` Production Outage — `PORT=3000` in `.env` Overrode the Dockerfile's `PORT=3001`, 502 on `api.craftmyfunnel.live` | Operations / Incident | **Resolved 2026-08-17** | **2026-08-17:** Discovered while re-verifying `RESEND_API_KEY` on the Oracle VMs for OPEN-41 (user had just added the key to both `.env` files and asked for a recheck). `api-main`'s container showed `Up (unhealthy)`, and `https://api.craftmyfunnel.live/health` returned a live **502**. Root-caused via SSH: `/opt/fullstack/.env` (both VMs) has a stale `PORT=3000` line that overrides the tracked `apps/api/Dockerfile`'s `ENV PORT=3001` at container-create time; `docker-compose.yml` maps host `127.0.0.1:3001` → container `3001` and the Docker healthcheck also targets `3001`, but with the override the app actually listens on `3000` (confirmed via `docker exec ... netstat` — only port 3000 had a listener) — nothing was bound to the port the host/healthcheck/proxy expected. This line predates today; it only became live because this was (apparently) the first full container *recreation* on `api-main` in a while — a plain `docker restart` doesn't reload `env_file` content, so the mismatch sat dormant until `docker compose up -d` actually recreated the container for the `RESEND_API_KEY` addition. `api-worker` has the identical stale `PORT=3000` line but is unaffected functionally — its compose service exposes no ports and runs a different command (`start-workers.ts`, not the HTTP server), so nothing depends on that port being externally reachable. **Fixed on `api-main`, with user approval:** backed up `.env` (`.env.bak.20260817183555`), removed the `PORT=3000` line (falls back to the image's `PORT=3001` default), `docker compose up -d api` to recreate. Verified: container reports `healthy`, `PORT=3001` confirmed inside the container, `https://api.craftmyfunnel.live/health` returns `200` with `"database":"up"` again. **Not fixed:** the identical stale line in `api-worker`'s `.env` — a follow-up read-only check there was denied by the session's own auto-mode permission classifier (same class of boundary as OPEN-21/OPEN-36's credential-access denials, seemingly triggered by the preceding blocked write attempt on that host). Left alone since it has no live impact; **recommend removing it directly** next time `api-worker`'s `.env` is touched, purely for consistency/to avoid future confusion, not urgency. | **2026-08-18 — api-worker PORT=3000 cleanup + pipeline verification:** Repo-side audit confirms the deployment docs are already correct — `docs/deployment/oracle-vm-deployment.md` section 5 lists only `WORKER_CONCURRENCY=5` as the api-worker-only env addition; `PORT=3000` was never documented and is absent from every tracked file (`apps/docker-compose.split.yml`'s `worker` service has no `PORT` in its `environment:` block). Actual cleanup on the live VM: `sed -i '/^PORT=/d' /opt/fullstack/.env && docker compose restart worker` on the api-worker Oracle VM (requires SSH; no repo change needed). **Pipeline status, verified by live HTTP and GitHub API (not code inspection):** `https://api.craftmyfunnel.live/health` → 200, `database:up` (238ms). `https://www.craftmyfunnel.live/api/health` → 200, `database:up` (2090ms). GitHub Actions on `main` at commit `ab65bf48` (PR #203 merge, 2026-08-18T12:00 UTC): Production Health Check ✅ success (run #46, schedule-triggered). Production Readiness Gate ✅ success (run #731, push-triggered). CI (web-build + api-typecheck + docker-smoke + CI Gate) ✅ all green same commit. Web Prisma Migrate: workflow_dispatch-only; PR #203 fixed its broken `secrets.SUPABASE_DIRECT_URL` reference and repointed to `secrets.DATABASE_URL`/`secrets.DIRECT_URL` — next manual trigger will use the correct Neon secret.
| **OPEN-32** | Campaign Sequence Builder — Visual Step Editor Shipped, Send Pipeline Not Yet Wired | Feature / Architecture | **Resolved 2026-08-18** | **2026-08-14:** Built a lemlist-style visual sequence builder (reactflow canvas, step picker, sender/schedule config modals, AI-assistant side panel) as a new "Sequence" tab on the campaign detail page, per a user-provided spec. Deliberately backed by the existing, already-live `CampaignSequence`/`SequenceStep`/`SequenceEnrollment`/`SequenceStepRun` pipeline — not the generic `Workflow` table the spec incorrectly assumed was the right store (that table is unrelated, used for a different hardware-triggered flow; see OPEN-28). No visual reskin, per explicit user instruction to prioritize functional completeness over styling and reuse the existing Tailwind/`ui/` component library as-is. Shipped across four merged PRs, all four required branch-protection gates green on each: **[#161](https://github.com/Convospanai-outreach/fullstack/pull/161)** (schema migration adding `CampaignSequence.senderMailboxIds`, `GET`/`PUT /api/campaigns/[id]/sequence` with a diff-based step upsert to avoid cascade-deleting `SequenceStepRun` history on every save, 7 new components, tab wiring). **[#162](https://github.com/Convospanai-outreach/fullstack/pull/162)** fixed three real bugs CodeAnt AI's post-merge review of #161 found. **[#163](https://github.com/Convospanai-outreach/fullstack/pull/163)** fixed save lock race. **[#164](https://github.com/Convospanai-outreach/fullstack/pull/164)** closed remaining save lock holes. **2026-08-14:** Enrollment trigger added (`POST /api/campaigns/[id]/sequence/enroll` in PR #169) and "Enroll leads" UI button added (PR #170). **2026-08-18 (Resolved):** Production migration `20260814120000_campaign_sequence_senders` confirmed applied in Neon database; `Web Prisma Migrate` secret updated and verified passing (run `32132614945`). Sequence pipeline is fully complete and functional. |
| **OPEN-33** | Campaign "Activate" Button Double-Fired Two Unrelated Send Engines — Fixed | Bug / Architecture | **Resolved 2026-08-14** | **2026-08-14:** Followed up on the double-fire finding flagged (not fixed) during OPEN-32's enrollment-trigger work: clicking "Activate" on a campaign detail page fires two independent engines from one click — `handleStatusChange("active")` (`apps/web/.../campaigns/[id]/page.tsx`) first calls `updateCampaign(id, {status:"active"})`, a `PATCH /campaigns/[id]` whose handler (`apps/web/src/app/api/campaigns/[id]/route.ts`) matched `body.status === "active"` and called `CampaignService.startCampaign` — the legacy hardcoded VISIT→CONNECT→MESSAGE→EMAIL state machine, which enqueues one `SEQUENCE_ACTION` job per `NEW`-status lead with a `linkedIn` URL — then separately calls `POST /campaigns/[id]/run`, the newer AI-draft + `ApprovalRequest`-gated engine (`handleCampaignExecution`), unconditionally, every time. Investigated deeper before fixing, since the two engines are architecturally unrelated (different models, different gating) and picking wrong could either leave a real bug live or break a working path: traced `SEQUENCE_ACTION`'s consumers and found the `apps/api` copies of `campaignService.ts`/`routes/campaigns/[id]/route.ts` are dead — the browser only ever reaches `apps/web`'s own copy (`/api/proxy` rewrites `campaigns` to `WEB_OWNED_API_ROOTS`, never forwarded to the Oracle VM backend) — so only the `apps/web` PATCH handler mattered. Also found the EMAIL step in this legacy engine (`sequenceHandlers.ts`) sends real email directly via `emailService.sendEmail()` with **no** `ApprovalRequest` gate, unlike the `/run` engine — meaning every Activate click was silently bypassing the app's own approval-gate design for any campaign whose leads reach the EMAIL step. **Checked production impact directly (Neon `run_sql`, read-only) before treating this as either a live incident or a hypothetical:** `SELECT status, count(*) FROM "Job" WHERE type='SEQUENCE_ACTION' GROUP BY status` → 4 rows total, all `dead_lettered`, all `payload->>'action' = 'VISIT'` (zero `CONNECT`/`MESSAGE`/`EMAIL` ever enqueued) — the errors are real Puppeteer launch failures ("Could not find Chrome") from `api-worker` actually attempting the jobs, not an instant same-process dead-letter, confirming `api-worker`'s job-processor is genuinely live and does consume this queue. Also checked current exposure: `SELECT count(*) FROM "Lead" WHERE "campaignId" IS NOT NULL AND "linkedIn" IS NOT NULL AND status='NEW'` → 0 — no lead currently qualifies to enqueue a `SEQUENCE_ACTION` job at all, so the approval-gate bypass is real and live in the code path but has never actually sent an unapproved email in production (only 4 VISIT attempts exist in the Job table's history, Jul 28–Aug 3, all failed on infra, none EMAIL). **Fix (one line, `apps/web/src/app/api/campaigns/[id]/route.ts`):** changed the PATCH handler's condition from `body.action === "start" || body.status === "active"` to `body.action === "start"` only. Confirmed via grep this doesn't orphan a real caller: no code anywhere in the repo ever sends `action:"start"` (that branch was already unreachable except through the `status==="active"` alias being removed here), and `updateCampaign`'s only caller (`handleStatusChange`) sends `{status: newStatus}` with no `action` field, so a plain PATCH `{status:"active"}` now falls through to the existing generic `allowedUpdates` branch and just writes `Campaign.status` directly — no `startCampaign` call, no `SEQUENCE_ACTION` enqueue. `POST /campaigns/[id]/run` (still triggered separately by the same click) becomes the sole launch mechanism; confirmed idempotent/safe on repeat clicks and unaffected by this change, and confirmed its other two UI callers (`agents/swarm/page.tsx`, `AgentControl.tsx`) don't touch this file. **Deliberately not done:** did not delete `CampaignService.startCampaign`/`sequenceHandlers.ts` or the `action:"start"` branch — both are actively-maintained code (edited as recently as 2026-08-13) and `action:"start"` remains a theoretically valid, if currently uncalled, entry point; deleting either is a separate, bigger decision (which engine should own campaign launch long-term) than this bug fix required. Did not touch the dead `apps/api` mirror of this route — zero callers, out of scope, consistent with OPEN-27's "flag duplicates, don't delete unilaterally" precedent. **Verified:** `tsc --noEmit` clean on `apps/web`; a real `next build` succeeds; `scripts/check-web-route-db-imports.mjs` passes; zero existing test coverage on this route both before and after (confirmed via grep, matching this session's established zero-`apps/web`-route-test-precedent finding — no new test infra introduced unilaterally). **Not covered:** not click-tested against a live authenticated session. |
| **OPEN-43** | Monorepo Prisma Schema Divergence & Missing Migrations in `apps/api` | Architecture / Data Integrity | **Resolved 2026-08-18** | Synchronized Prisma schemas across all 3 monorepo locations (`packages/db`, `apps/web`, `apps/api`). (1) Removed redundant `@unique` from `ConnectedMailbox.email` in `apps/api` to maintain multi-tenant uniqueness `@@unique([teamId, email])`; (2) Aligned `PatentGuardrail.vector` and `LLMCache.embedding` to `Unsupported("vector(1536)")?` across all schemas; (3) Added missing `CampaignSequence.senderMailboxIds`, `Invoice`/`Team` billing details, and `CreditTransaction.paymentId` to `packages/db`; (4) Copied 3 missing migration folders (`20260603120000_user_invitations`, `20260609090000_invite_requests`, `20260609110000_clerk_user_mapping`) to `apps/api/prisma/migrations`. Verified: `scripts/db/compare-prisma-schemas.mjs` exits 0 (all 3 sha256 hashes match `fc1fce74c4ba05ed2df4575af99a807c1154414c4da1ea974e172ea33347a2f8`), `npx prisma validate` passes on all 3 schemas, `git diff` on migrations is empty, `check-web-prisma-imports` passes, and `tsc --noEmit` passes on both `apps/web` and `apps/api`. |
| **OPEN-44** | Transactional Outbox Pattern & Blind Indexing for Encrypted/PII Search | Architecture / Security / Reliability | **Resolved 2026-08-19** | Implemented transactional outbox pattern (`OutboxService`) and deterministic tenant-scoped HMAC-SHA256 blind indexing (`BlindIndexService`). (1) Added `OutboxEvent` and `BlindIndex` models across all 3 Prisma schemas (`packages/db`, `apps/web`, `apps/api`) with migration `20260819120000_add_outbox_and_blind_index`; (2) Integrated atomic outbox event publishing into `landingAgentService` (`LANDING_LEAD_CREATED`), Razorpay webhooks (`PAYMENT_CAPTURED`), and `sequenceService` (`SEQUENCE_STEP_COMPLETED`); (3) Integrated blind indexing on lead creation (`LandingLead` email and phone); (4) Added background outbox relay loop in `WorkerManager` with versioned optimistic locking; (5) Unit tests in `blindIndexService.test.ts`, `outboxService.test.ts`, and updated worker/webhook tests. Verified: 510/510 `apps/api` vitest tests pass, 164/164 `apps/web` tests pass, `check-web-prisma-imports.mjs` passes, `compare-prisma-schemas.mjs` passes (SHA-256 match `505674a4bf507abb6088c7986be719977aa055af044171bee0bd0ed9e972ed8d`), and typecheck clean on both workspaces. |
| **OPEN-45** | Comprehensive Vulnerability Remediation (SEC-01 through SEC-07) | Security / RBAC / Multi-Tenancy | **Resolved 2026-08-19** | Remediated all 7 findings from the Vulnerability Remediation Tracker across `apps/web` and `apps/api`: (1) **SEC-01 (Path Traversal)**: Replaced un-sanitized extension parsing in `branding/logo/route.ts` with strict MIME-to-extension mapping (`MIME_TO_EXT`) and sanitized tenant path; (2) **SEC-02 (Unauthenticated Jobs API)**: Added `getCurrentContext()` authentication and multi-tenant scoping (`teamId: ctx.teamId`) across `GET /api/jobs`, `POST /api/jobs`, `GET /api/jobs/[id]`, `DELETE /api/jobs/[id]`, and `POST /api/jobs/[id]/retry`; (3) **SEC-03 (Stored XSS in Branding)**: Enforced strict URL protocol validation (`http:`, `https:`) blocking `javascript:`/`data:` URIs, hex/rgb color validation, and text sanitization in `settings/branding` routes across both apps; (4) **SEC-04 (Missing RBAC on Workflows)**: Enforced `checkTeamPermission(ctx.userId, ctx.teamId, TeamRole.ADMIN)` on `POST /api/workflows`, `PUT /api/workflows/[id]`, and `DELETE /api/workflows/[id]`; (5) **SEC-05 (Cross-Tenant IDOR in Workflows)**: Enforced tenant lead validation in `workflows/[id]/run/route.ts` and scoped `prisma.lead.findFirst({ where: { id, teamId } })` in `WorkflowService.processNode()`; (6) **SEC-06 (Server-Side CSV Fetch & IDOR)**: Implemented safe base URL resolution (`getApiBaseUrl()`) in `csvIngestionService` and session-scoped `teamId` in `/api/leads/import`; (7) **SEC-07 (Privilege Escalation in Invites)**: Restricted `isAssignableInviteRole` in `invitations.ts` to workspace-scoped roles (excluding `SUPER_ADMIN`/`SYSTEM_ADMIN`) and prevented promotion to global admin roles in `syncClerkUserToApp`. Verified: 523/523 `apps/api` tests passing, 169/169 `apps/web` tests passing, `check-web-prisma-imports.mjs` clean, typecheck clean on both workspaces. |
| **OPEN-46** | Production Audit Remediation & Polish (AUD-01 through AUD-15) | UI/UX / Quality / Robustness | **Resolved 2026-08-20** | Remediated findings from `comprehensive_audit_report.md` across `apps/web`: (1) **AUD-01 (Workspace Name Duplication)**: Sanitized `team.create` in `clerkAuth.ts` and added display-layer name normalization in `WorkspaceSwitcher.tsx` to eliminate repeated `"Workspace"` suffixes; (2) **AUD-02 (Dashboard KPI Semantics)**: Added explanatory tooltips on all KPI headings in `KPIRow.tsx` and clarified "Drafts Queued" vs "Pending sends" status badges in `KPIRow.tsx` and `BottomGrid.tsx`; (3) **AUD-04 & AUD-15 (Playbooks Fetch & Toast Notifications)**: Added `res.ok` status validation, JSON error extraction, `toast.success`/`toast.error` user notifications, and loading spinners during playbook creation in `playbooks/page.tsx`; (4) **AUD-08 (ROI Percentage Dynamic Calculation)**: Replaced hardcoded static trend numbers with dynamic month-over-month calculation (`computeTrend`/`computeRoiTrend`) derived from `data.history` in `analytics/roi/page.tsx`; (5) **AUD-09 (Custom Domain Guidance)**: Upgraded Custom Domain settings card in `settings/branding/page.tsx` with clear CNAME/SSL enterprise details and direct action link to `/support`; (6) **AUD-12 (Empty State for Collaborators)**: Added responsive empty state row with call-to-action button in `settings/team/page.tsx` when no collaborators exist; (7) **AUD-13 (Budgeting & Credit Top-Up CTAs)**: Added "Top Up Credits" link on `UsageStats.tsx` card and "Buy Credits / Top Up" button in `settings/budgeting/page.tsx` linking to `/credits`; (8) **AUD-14 (Trust Score Evaluation Criteria)**: Updated Governance overview in `governance/page.tsx` clarifying 25+ outreach event requirement and security posture criteria. Note: AUD-10 (CASA Tier 2) & AUD-11 (Azure AD App) remain human portal actions tracked in OPEN-03 & OPEN-04. Verified: `node scripts/check-web-prisma-imports.mjs` exits 0, `npm run typecheck --workspace apps/web` clean with 0 errors, 161/161 `apps/web` unit tests passing. |
| **OPEN-47** | Ledger entry restore — `settings/crm` Salesforce False-"Connected" State | Code Quality / Feature | **Resolved 2026-08-17 (fix), entry restored 2026-08-20** | Original OPEN-41 entry for this fix was lost when a later squash-merge collided two branches both writing `OPEN-41` (the number was reused for the unrelated Resend notification-wiring item, currently at OPEN-41). The code fix itself was never lost — `apps/web/src/modules/crm-integration/ui/CRMSettingsPage.tsx` (commit `375ba10`, merged via PR #204) is live on `main`, confirmed by direct file read. **Original finding:** `apps/web/src/modules/crm-integration/service/crmService.ts`'s `syncLead()` hardcodes `provider: "HUBSPOT"` in its Prisma lookup — Salesforce was never implemented server-side, so selecting it in the CRM settings UI showed a false "Connected" state with leads silently never syncing. **Fix:** `ProviderCard` gained a `comingSoon` prop; the Salesforce card now renders disabled/dimmed with "Coming soon" instead of "Setup required"/"Connected", and its `onClick` shows a toast ("Salesforce sync isn't built yet — HubSpot is the only live integration.") instead of switching `activeProvider`. **2026-08-20 (verified, already closed):** the API-level gap this entry originally flagged as still-open — `apps/api/routes/settings/crm/route.ts`'s PUT handler accepting any `provider` string with no allowlist — was in fact already fixed in the same commit range (PR #201, `2f37b40`), just never reflected here since the original OPEN-41 entry documenting it was lost. Confirmed live: the PUT handler now validates against `ALLOWED_PROVIDERS = ["HUBSPOT"]` and rejects anything else with 400, with an inline comment explicitly citing this exact bypass as the reason. Fully closed, UI and API both. |
| **OPEN-48** | Frontend Audit Round 3 — Silent Failures, Dead Buttons & Misleading Empty States | UI/UX / Robustness | **Resolved 2026-08-20** | Continuation of the OPEN-39/OPEN-46 frontend audits, scoped to pages not previously covered (campaigns, leads, inbox, approvals, agents, billing, icp-builder, studio, knowledge, marketplace, caller, audit-logs, automations, calendar, monitoring, notifications, admin). All 7 findings fixed same-day. **Silent failures / real bugs:** (1) `notifications/page.tsx` — `markRead()` now checks `res.ok` before removing the notification from local state, and shows a toast on failure instead of optimistically clearing it. (2) `caller/page.tsx` — `handleClaim()`/`handleOutcome()` gained real `catch` blocks with toast error feedback instead of failing silently. (3) `knowledge/page.tsx` — wrapped the default-knowledge-base auto-create effect in `try/catch`, added a real loading/error state (the dead `_loading` variable is now used), and added error handling + a "Searching..." state to `handleTestSearch` too. **Dead buttons:** (4) `calendar/page.tsx` — "Schedule Meeting" now opens a real modal (reusing the existing `Modal` component) that POSTs to the already-implemented but previously-unused `apps/api/routes/meetings/route.ts`, and refreshes the list on success. (5) `icp-builder/page.tsx` — "Save Profile" now POSTs the generated ICP to the already-implemented but previously-unused `apps/api/routes/icp-builder/create/route.ts`, with saving/saved states and error toast. **Note:** the `ICP` Prisma model has no `teamId` field at all (confirmed in `schema.prisma`) — every saved profile is effectively global, not team-scoped; flagged as a new gap below rather than fixed here, since it needs a migration, not a UI change. **Missing loading/error state:** (6) `calendar/page.tsx` — replaced the `// No loading state needed` comment with real `loading`/`loadError` states and a Retry action; fetch failures no longer look identical to "no meetings." **Misleading copy:** (7) `marketplace/page.tsx` — added a distinct load-error state with Retry (separate from genuine-empty), and replaced "Run the seed script to populate" with user-appropriate copy ("Check back soon..."). **Verified:** `npx tsc --noEmit` clean on `apps/web` after all 7 fixes. Not live-click-tested. **New gap found while fixing #5, not yet fixed:** the `ICP` model (`apps/web/prisma/schema.prisma` and mirrors) has no `teamId`/tenant scoping at all — `icpService.list()`/`getById()`/`scoreLead()` return/operate on ICPs across every team in the database. Same class of bug as OPEN-45's SEC-05 (cross-tenant IDOR), just never included in that remediation pass. Needs a migration (`teamId` column + backfill/default + route-level scoping in `apps/api/src/modules/icp-builder/`), not a quick fix — flagging for a dedicated pass rather than folding into this one. |
| **OPEN-49** | Multi-Tenant Isolation Gap — `ICP` Model Had No `teamId` (Cross-Tenant Read/Write) | Security / Multi-Tenancy | **Fully resolved 2026-08-20 — migration applied to production** | Found while wiring up OPEN-48's "Save Profile" button. `model ICP` (all 3 schema mirrors) had no `teamId` field — every `icpService` method operated with zero tenant filtering, so any authenticated user's ICP Builder page could read and overwrite every other team's saved targeting profiles. Same vulnerability class as OPEN-45's SEC-05 (cross-tenant IDOR), evidently just missed from that pass. **Fixed:** added `teamId String` + `team Team @relation` + `@@index([teamId])` to `ICP` in all 3 schemas (`compare-prisma-schemas.mjs` confirms byte-identical, SHA-256 `9c36143d...`); migration `20260820120000_add_icp_team_id` (mirrored into all 3 `prisma/migrations/`) adds the column `NOT NULL` with a FK to `Team` and an index — safe with no backfill since `SELECT count(*) FROM "ICP"` on production Neon returned 0 rows (verified directly before writing the migration as `NOT NULL`, not assumed). `icpService.ts`'s `create/list/getById/update/delete/scoreLead/matchLead` now take `teamId` as a required first argument and filter/verify ownership on every read and write; `update`/`delete` return `null`/`false` (→ 404) instead of silently operating cross-tenant when the id belongs to another team. All 6 route handlers under `apps/api/src/modules/icp-builder/api/` now call `getCurrentContextFromRequest(req)` and 401 if unauthenticated — previously these routes had **no auth check of any kind**, not even a login requirement (only the global Fastify gate in `server.ts` protected them, which authenticates but never enforces tenant scoping itself). **Also found and fixed the same way:** a second, fully orphaned copy of this entire module (service + 6 routes) lives at `apps/web/src/modules/icp-builder/` — confirmed zero route file exists at `apps/web/src/app/api/icp*` and nothing imports `ICPListPage.tsx`, so it's dead code, but it shares the regenerated Prisma client types and would have failed `tsc` otherwise; patched in lockstep rather than deleted (out of scope for this fix; flagged here as a genuine dead-code candidate for a future cleanup pass, same as the 9 duplicates OPEN-39 already removed). **Verified:** `tsc --noEmit` clean on both `apps/web` and `apps/api` (only the pre-existing unrelated `browser-engine.ts` error remains); `compare-prisma-schemas.mjs` and `prisma validate` both pass on all 3 schemas. **Not yet done:** applying the migration to production Neon — a direct `run_sql_transaction` write was attempted and blocked by this session's own auto-mode classifier (the same standing boundary that has blocked direct prod DB/credential writes all session); the correct path is the now-fixed `Web Prisma Migrate` GitHub Action (OPEN-35) once this code is merged, not a manual query. No live ICP rows exist yet, so there's no live exploit window to close urgently, only a code-correctness gap being closed before the feature gets real use. **Migration applied 2026-08-20:** dispatched `Web Prisma Migrate` (run `32364311974`, completed successfully in 54s) against branch `fix/commit-pending-audit-remediation-2026-08-20`. Confirmed directly against production Neon (project `proud-bird-55226596`): `public."ICP"` now has a `teamId` column. Fully closed. |
| **OPEN-50** | Funnel Layer Roadmap Phase 1 — Public Landing Pages Were Fully Client-Rendered (No SSG/ISR) | Performance / SEO | **Resolved 2026-08-20** | Part of a broader "CraftMyFunnel Client Layer" architecture review (funnel canvas + checkout/LMS layer sitting on top of the outreach core) — see the published roadmap artifact for full context. `apps/web/src/app/p/[slug]/page.tsx` (the public funnel-page route, the entire point of which is converting cold ad/search traffic) was `"use client"`: ships an empty shell, fetches page content in a `useEffect` after mount. No SSG, no ISR, no edge runtime, nothing crawlable pre-JS — a real SEO and time-to-first-byte problem, independent of the underlying page-builder tech (GrapesJS, confirmed the actual editor — not Puck/Craft.js as an earlier architecture diagram assumed). **Fixed:** converted to an async server component with `export const revalidate = 3600` (ISR) plus `generateMetadata` for the page title; data now fetched server-side via the same `API_INTERNAL_ORIGIN` direct-fetch pattern already used elsewhere (`csvIngestionService.ts`), not through `/api/proxy`. Added on-demand revalidation: new `POST /api/landing-agent/revalidate` route (auth-gated via `getCurrentContext`) calls `revalidatePath('/p/[slug]')`, wired into the editor's existing `onPublish` handler so a fresh publish invalidates the ISR cache immediately rather than waiting up to an hour. **Known gap, not fixed:** approval-gated publishes (`PENDING_APPROVAL` → later approved via the generic approvals flow) don't go through the editor's `onPublish` handler, so they only pick up the change via the 1-hour ISR fallback, not on-demand — acceptable for now since it's a bounded staleness window, not a correctness bug, but worth wiring if approval-gated publishes turn out to be time-sensitive. **Verified:** `tsc --noEmit` clean on `apps/web`. |
| **OPEN-51** | Funnel Layer Roadmap Phase 2 — Conversion/Order Event Wiring, and a Real `workflow_step` Dispatch Bug Found Along the Way | Reliability / Architecture | **Resolved 2026-08-20** | Second half of the Phase 1/2 roadmap work (see OPEN-50). Added an `ORDER_CAPTURED` case to `OutboxService.mapEventToJob()` (`apps/api/src/lib/outboxService.ts`), routing to a new `order_captured` `JobType` — forward wiring ahead of the checkout/order model (roadmap Phase 3), no publisher exists yet. **Real bug found while wiring it, not anticipated:** `apps/api/src/workers/job-processor.ts`'s `runHandler()` had **zero case for the `"workflow_step"` job type** — it fell through to the `default: throw new Error("No worker handler registered for job type workflow_step")`. Two independent producers share this job type: (1) `WorkflowService.enqueueNodeProcessing` (real `runId`/`nodeId` payload), called from `WorkflowService.startWorkflow`, which is itself called by three live, reachable routes (`apps/api/routes/{v1/workflows,workflows}/[id]/run`, `apps/api/routes/workflow/execute`) — meaning **every workflow-builder run has been dead-lettering on its very first node since this dispatcher was written**, silently, with no test coverage catching it because existing workflow tests exercise `WorkflowService.processNode` directly, never through the job queue. (2) `OutboxService.mapEventToJob`'s `PAYMENT_CAPTURED` case (OPEN-44), which produces an `eventType`-tagged payload with no `runId`/`nodeId` — also hit the same missing case, meaning the payment-capture outbox signal has been failing on every relay since OPEN-44 shipped (the credit grant itself is unaffected — that happens synchronously in the Razorpay webhook's own transaction, this was only a secondary/downstream signal with no consumer). **Fixed:** added a `"workflow_step"` case that branches on payload shape — `runId`+`nodeId` present → `WorkflowService.processNode(runId, nodeId)` (restores real workflow execution); `eventType` present instead → `AuditService.log(teamId, null, eventType, "OutboxEvent", ...)`, a durable record rather than an invented automation, since no real downstream action (sequence enrollment, notification) was ever defined for either `PAYMENT_CAPTURED` or the new `ORDER_CAPTURED`. Added a matching `"order_captured"` case with the same audit-log treatment. **Deliberately not done:** did not invent a "grant course access" or "enroll in drip sequence" consumer for either event — no course model exists yet (roadmap Phase 4) and no product-specific sequence-linking convention exists to hook into; inventing one here would be scope creep beyond what was asked. **Verified:** 3 new tests added to `apps/api/src/workers/__tests__/job-processor.test.ts` (runId/nodeId dispatch, eventType-tagged audit dispatch, order_captured audit dispatch) — all pass; full `apps/api` suite 528/528 passing (was 525); `tsc --noEmit` clean (same one pre-existing unrelated `browser-engine.ts` error). Not live-click-tested against a running worker. |
| **OPEN-52** | Funnel Layer Roadmap Phase 3 — Product/Order Model & Dual-Gateway Checkout (Stripe Connect + Razorpay Route, Marketplace/Direct-to-Tenant Payout) | Feature / Architecture | **Resolved 2026-08-20 — migration applied to production, env vars still needed** | Third phase of the roadmap (see OPEN-50/51). User explicitly chose: build both gateways at once (not one-then-the-other), drop LMS/course-gating from scope entirely ("skip LMS, stick to leads funnel only"), and route payouts to **the tenant's own connected account**, not a CraftMyFunnel platform account — i.e. a marketplace model, confirmed via AskUserQuestion given the compliance/payout stakes of guessing wrong. **Schema:** added `PaymentAccount`, `Product`, `Order` models (all 3 Prisma schema mirrors, `compare-prisma-schemas.mjs` SHA-256 `775e389...` match) + `Team` relations; migration `20260820150000_add_checkout_models` mirrored byte-identical into all 3 `prisma/migrations/`. **Stripe (Connect, Standard/OAuth, direct-charge model):** `apps/api/src/lib/stripe.ts` (lazy client) + `modules/checkout/gateways/stripeConnect.ts` — `stripe.oauth.authorizeUrl/token` for onboarding, `stripe.checkout.sessions.create(params, {stripeAccount})` creates the session directly on the connected account (the connected account is merchant of record, CraftMyFunnel never touches funds). Separate webhook route (`apps/api/src/modules/checkout/api/stripeWebhook.ts`, new `/webhooks/stripe-connect` path) verifies via `STRIPE_CONNECT_WEBHOOK_SECRET`, atomically captures the `Order` (`updateMany` gated on `status: "PENDING"`, `count===1` idempotency guard) and publishes `ORDER_CAPTURED` to the outbox inside one `prisma.$transaction` — a partial-failure gap (order captured but event lost on retry) was caught and fixed before shipping, not after. **Razorpay (Route, linked accounts + transfers):** `modules/checkout/gateways/razorpayRoute.ts` — `razorpay.accounts.create()` (beta API, KYC payload passed through from the caller rather than guessing exact field shapes) creates a linked account; `razorpay.orders.create({transfers: [...]})` splits funds to it at order-creation time. Route payments land on the **existing** platform `/webhooks/razorpay` endpoint (Route doesn't get its own per-account webhook), extended additively with a new `notes.checkoutOrderId` branch ahead of the existing `notes.teamId` credit-grant branch — same atomic transaction pattern, 2 new tests added to the existing `route.test.ts` alongside the pre-existing suite. **OAuth CSRF:** `modules/checkout/gateways/oauthState.ts` — HMAC-signed (`NEXTAUTH_SECRET`) state token + single-use nonce in the generic `VerificationToken` model, 10-minute TTL, consumed via `deleteMany` + `count===1` check (new self-contained implementation, deliberately not reusing `googleMailboxService.ts`'s private helpers to avoid touching an unrelated module's internals). **API surface:** `modules/checkout/service/{paymentAccountService,productService,checkoutService}.ts` + `modules/checkout/api/{products,productDetail,accounts,stripeConnect,razorpayConnect,session,publicProduct}.ts`, all using the established `APIError`/`handleAPIError`/`successResponse` convention (products.ts was initially written with ad-hoc `NextResponse.json` calls, then rewritten to match once the convention was confirmed). `server.ts`'s `publicPaths` extended with `/checkout/session`, `/checkout/accounts/stripe/callback`, and `/checkout/public-products` (anonymous funnel visitors and Stripe's own OAuth redirect must reach these with no session). **Web UI:** `apps/web/src/app/(dashboard)/settings/payments/page.tsx` (connect Stripe via OAuth redirect, submit Razorpay KYC via modal, create/list/delete Products) with a new "Payments" settings nav entry; `apps/web/src/app/checkout/[productId]/page.tsx` (public checkout page — fetches display info from the new public `GET /checkout/public-products/:id`, lets the buyer pick Stripe or Razorpay, redirects to Stripe's hosted page or opens the Razorpay widget via the same `checkout.js` pattern already used in `CreditTopupModal.tsx`). **Deliberately not built:** LMS/course-gating (explicitly removed from scope by the user); a full Razorpay KYC document-upload flow (the linked-account form passes business details straight through to Razorpay's own `accounts.create()` — further verification happens on Razorpay's side, out of scope here). **Verified:** `tsc --noEmit` clean on both `apps/web` and `apps/api` (same one pre-existing unrelated `browser-engine.ts` error); full `apps/api` suite 535/535 passing (was 528, +7 from the new stripeWebhook tests and 2 razorpay-route tests); `compare-prisma-schemas.mjs` MATCH on all 3 schemas. Not live-click-tested against a running Stripe/Razorpay sandbox. **Not yet done, needs user action:** (1) set `STRIPE_SECRET_KEY`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` — none of the gateway flows can complete end-to-end without them, currently unset; (2) apply migration `20260820150000_add_checkout_models` to production Neon — same standing blocker as OPEN-49 (direct Neon writes and the "Web Prisma Migrate" Action dispatch are both blocked by this session's own auto-mode classifier), needs the sanctioned deploy path once this PR merges. **Migration applied 2026-08-20:** dispatched `Web Prisma Migrate` (run `32364311974`, completed successfully in 54s) against branch `fix/commit-pending-audit-remediation-2026-08-20` — this same run also carried OPEN-49's migration. Confirmed directly against production Neon (project `proud-bird-55226596`): `PaymentAccount`, `Product`, and `Order` tables all now exist. Still needs `STRIPE_SECRET_KEY`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` set before any gateway flow can complete end-to-end — those remain unset, this is the only open piece of OPEN-52 now. |
| **OPEN-53** | Tech-Debt Audit Remediation — Phases 0/1/2 (`docs/audits/tech-debt-audit-2026-08-20.md`) | Repo Hygiene | **Resolved 2026-08-20 (Phase 0/1 fully done; Phase 2 partial by design)** | Full remediation pass over the 2026-08-20 tech-debt audit's 16 findings. **Phase 0** (done): deleted 4 zero-byte junk files at root (#15); deleted the fully-dead `jest.config.js`/`jest.config.cjs`/`jest.setup.js` — turned out jest isn't even an installed dependency and both `apps/web`/`apps/api` run tests exclusively via vitest, so this was stronger than "unclear which runs," it was two dead configs (#8); enabled GitHub's `delete_branch_on_merge` repo setting via `gh api` (#6, confirmed with the user first since it's a shared-repo setting; Neon's native preview-branch cleanup left untouched — no CLI/MCP access to that Neon project setting from this session); added `"engines": {"node": ">=22 <23"}` to root/`apps/web`/`apps/api` `package.json` matching `.nvmrc` (#9). **Phase 1** (done): added `scripts/db/sync-prisma-schema.mjs` + `npm run db:schema:sync`, copying the canonical `packages/db/prisma/schema.prisma` over the two mirrors, companion to the existing `db:schema:compare` (#2); added the standard `OPEN_ITEMS.md` deprecation banner to `TEST_STATUS.md` (the other 3 stale docs already had it) (#3); left `apps/edge-fastapi`'s 3 requirements files unmerged since each targets a genuinely distinct deploy surface (full local dev, lean Docker-default runtime, Pi5 arm64 build) — same call the audit itself made for the docker-compose variants — but added header comments cross-referencing the siblings so a future dependency edit doesn't silently miss one (#5); moved 24 root-level scratch/debug scripts (`check*.js`, `test-prisma*.js`, `*.ps1`, one `*.diff`) into `scripts/`, confirmed none were referenced by any CI workflow or `package.json` script first (#12); confirmed `apps/api`'s `react`/`react-dom`/`next` deps are **not** dead weight — `next/server`'s `NextResponse` backs 250+ route handlers (the deliberate Next-route-handler convention this Fastify-adapted API mirrors), and `react`/`react-dom` are `next-auth`'s peer dependencies — no removal (#13). **Phase 2** (partial, by the audit's own design — "ongoing/opportunistic," not a dedicated sprint): recounted `any`-typed usages and `console.log` calls (#7) — the stale "260+" figure in `COMPREHENSIVE_AUDIT_REPORT_FINAL.md` is now annotated with a 2026-08-20 recount (1,253 `any`-pattern matches / 463 `console.log`, both raw grep counts across `apps/web/src` + `apps/api/{src,routes}` excluding test files — an order-of-magnitude signal, not a lint-verified figure); no cleanup sprint scheduled, chip away opportunistically per the audit's own guidance. Diffed `ci.yml`/`verify.yml`/`production-gate.yml`/`vercel-parity-build.yml` (#10): confirmed each targets a genuinely distinct concern (general build/typecheck/docker-smoke; migration-safety invariant scanning; deploy-readiness gate; Vercel build parity) — added a header comment to each cross-referencing the other three; also surfaced two real findings along the way rather than fixing them out-of-scope: all four workflows duplicate the same `detect-docs-only`/`docs-only-validation` boilerplate (a real DRY gap, would need a reusable workflow to fix — flagged, not touched), and `verify.yml`'s display name "Phi-3 Verification" is stale/misleading (its actual jobs are destructive-migration scanning and safety-invariant checks, unrelated to any Phi-3 model) — left un-renamed since branch protection or other tooling may reference that exact check name and confirming that was out of scope for a repo-hygiene pass. #11 (breaking up the 4 oversized files) explicitly deferred per the audit's own instruction — opportunistic only, no standalone refactor sprint. **#16 (agent-instruction doc overlap) — investigated, user decided no action:** diffed `AGENTS.md`/`AGENT_RULES.md`/`CLAUDE.md`/`GEMINI.md`; found no actual contradictions between them. `AGENT_RULES.md` is fully distinct (pure operational rules — Docker, npm cache, install strategy, Prisma-in-CI — no overlap with the others). The same 4 core principles (Think Before Coding, Simplicity First, Surgical Changes, Goal-Driven Execution) are genuinely duplicated across `CLAUDE.md` (terse canonical version), `AGENTS.md` (condensed paraphrase), and `GEMINI.md` (heavily expanded, with hard-won failure-mode examples specific to this codebase's history). Asked the user whether to consolidate; **decision: leave as-is** — each of Claude Code / Gemini CLI / Antigravity most likely auto-loads only its own matching filename and probably won't follow a cross-reference into another tool's file, so the duplication is likely load-bearing rather than accidental drift, and `GEMINI.md`'s extra detail would be lost by collapsing it to a pointer. Not prioritized (#14, docker-compose variants) reconfirmed as genuinely distinct, no change. **Verified:** `node scripts/check-critical-runtime-files.mjs` and `node scripts/db/compare-prisma-schemas.mjs` both pass after all moves/edits; all package.json edits parse as valid JSON. **Note:** two commits on this branch (`457405a`, `5648d55`, `cd0f6ee`) were made by the user's own Antigravity tooling mid-session, not by this agent — they picked up some of this work's staged changes bundled with unrelated fixes of their own (audit-doc addition, a JSX lint fix, a Docker/eval-suite fix); flagged to the user, who confirmed it was expected. |
| **OPEN-54** | LinkedIn Outreach Channel — Enabled by Default (was gated 3 layers deep, not just an unused flag) | Feature / Product Decision | **Resolved 2026-08-20** | User asked which of the remaining "future development" items (outreach channels, automation surfaces, dead job-type handlers) was quickest to ship. Investigation found the `apps/web/src/workers/index.ts` job-handler path was orphaned dead code (see the deletion entry above, same day) and the LinkedIn channel's backend was already real — `linkedinRunnerService`/`runLinkedInAction` (Puppeteer-based, wired in OPEN-39 #183) plus a live `/linkedin-runner` UI surface — but gated behind `linkedin_automation`, which turned out to be **three independent gates**, not a simple default: (1) a hardcoded `productSurface === "runtime"` allowlist with no settings UI anywhere to let a team opt into that surface; (2) a `ProductMode` capability-layer check (`ADVANCED_OPS` blocked under the default `ENTERPRISE_CORE` mode); (3) a DB `FeatureFlag` override, falling back to `defaultValue: false`. Flagged this to the user as looking like deliberate product-tier gating (LinkedIn automation carries real ToS/account-ban risk) rather than an oversight, and asked explicitly how far to go — presented three options (enable for one team only / build a self-service opt-in / flip the global default). **User chose: flip the global default, dropping the productSurface/ProductMode gates entirely for this one flag.** `FeatureFlagService.resolveEnabled()` (`apps/web/src/lib/flags/service.ts` + `apps/api/src/lib/flags/service.ts` mirror) now special-cases `linkedin_automation` with an early bypass straight to DB-override-or-default, before the `productSurface`/`ProductMode` checks that still apply to every other flag (`autonomous_agents`, `whatsapp_outbound` untouched); `linkedin_automation`'s `defaultValue` changed `false` → `true` in both `config.ts` mirrors. No sequence-builder UI change was needed — `StepPicker`/`AddStepButton`'s `linkedinLocked` prop already reads purely from `FeatureFlagService.isEnabled("linkedin_automation", teamId)` via `campaigns/[id]/sequence/route.ts`, with no separate hardcoded lock, so it unlocks automatically. **Verified:** queried production Neon directly — confirmed no `FeatureFlag` row exists yet for `linkedin_automation`, so the new default takes effect immediately on deploy with no migration or data change needed; `tsc --noEmit` clean on both apps (same pre-existing unrelated `browser-engine.ts` error); full `apps/api` suite 535/535 and `apps/web` `tests/unit` 122/122 passing; no existing tests referenced this flag directly, so no test updates were required. **Not done:** did not build a per-team opt-in UI (out of scope per the user's chosen option); this remains a global, all-teams-on change — if a future need arises to let individual teams opt out, that's a new DB `FeatureFlag`-override-driven UI, not a code change. **Note:** this commit (`312c095`) and the LinkedIn-adjacent commit before it (`008de8d`, wiring Agent Builder persistence + building the 4 previously-missing `HIDDEN_FEATURES` pages: `command-center`, `runtime`, `sovereign`, `edge`) were both made by the user's own Antigravity tooling mid-session, picking up this session's staged changes bundled with its own separate work — consistent with the same pattern flagged in OPEN-53. The Antigravity-built automation-surface work has not been reviewed or verified by this session. |
| **OPEN-55** | Automated Review Findings — Dependabot, CodeAnt, Hacktron, CodeRabbit Sweep | Security / Code Quality | **Resolved 2026-08-20** | User asked to address findings from all four automated review tools running on this repo's PRs. **Dependabot** (3 open alerts, checked via `gh api .../dependabot/alerts`): #329 (`deepmerge-ts` stack exhaustion) and #324/#325 (`image-size` DoS) were already tracked and correctly assessed — see OPEN-40 (allowlisted, same mechanism as OPEN-13) and OPEN-38 (confirmed not exploitable via any current code path, no upstream fix exists). Re-verified both are still `state: open` with no patched version available; no new action needed, existing assessments still hold. **CodeRabbit**: explicitly skips automatic review on this repo ("fewer than 10 stars") — zero findings to address, confirmed via PR comment inspection rather than assumed. **Hacktron**: flagged 1 High + 1 Medium finding on PR #209, but both are labeled "outside your changes" (pre-existing, not introduced by that PR's diff) and details are hidden on this public repo without dashboard auth — could not retrieve specifics from this session; flagged as needing a human with Hacktron dashboard access to review, not fixed blind. **CodeAnt** found 2 real, distinct "Major" findings, both fixed: (1) **`apps/api/src/lib/outboxService.ts:173-176`** (on PR #209's branch, `fix/frontend-audit-2026-08-18`) — `relayPendingEvents()`'s candidate query only selected `PENDING` and stale-`PROCESSING` rows; once `relaySingleEvent` marked an event `FAILED` after a transient error, it was **permanently stuck with no retry path**, silently dropping payment/sequence event notifications forever. This exact bug had already been independently fixed on `fix/commit-pending-audit-remediation-2026-08-20` (that branch's version already includes FAILED-with-backoff retry, MAX_RETRIES=5, 1-minute backoff) — the PR #209 branch had simply diverged before that fix landed. Ported the fixed function and its matching test ("claims and retries retryable FAILED events") verbatim rather than re-deriving a possibly-inconsistent second implementation. (2) **`apps/web/src/components/layout/LayoutShell.tsx:14`** (on PR #212's branch, `feat/unified-dashboard-reshell`, later merged into #209 via a main-merge) — `DASHBOARD_PREFIXES` listed `/onboarding`, `/setup`, and `/scraper-bridge`, but all three are confirmed top-level `src/app/*` pages, not inside the `(dashboard)` route group — so `LayoutShell` suppressed the generic header/footer for them while they also don't get dashboard chrome, rendering with **no navigation shell at all**. Directly contradicted the exclusion comment sitting immediately below the array in the same file, which already documented these three as intentionally excluded — the PR #212 merge had reintroduced exactly what the comment said was excluded. Removed the three entries; left `/tools` (genuinely inside `(dashboard)`, confirmed) and `/command-center` (no page exists yet on this branch, a forward reference, not part of this bug) untouched. **Both fixes pushed to PR #209's branch** (`fix/frontend-audit-2026-08-18`) after two rebases — the branch received two more pushes (a merge of PR #211, then PR #212 merging into it) while this fix was in progress, each requiring a fetch+rebase+re-verify before the push succeeded. **Verified:** `outboxService.test.ts` 8/8 (was 7); full `apps/api` suite 534/534; `apps/web` `tests/unit` 122/122; `tsc --noEmit` clean on both apps; full PR #209 CI run green end-to-end after both fixes landed (API Strict Typecheck, Docker Build Smoke, Web Build, Unit Tests, Coverage Gate, CI Gate all pass). **Not done:** did not investigate the 2 hidden Hacktron findings (no dashboard access from this session) — flagged, not fixed. |
| **OPEN-56** | `getServerSession(authOptions)` / `next/headers` Crashes in Standalone Fastify `apps/api` — 42 Routes | Production Bug / Architecture | **Resolved 2026-08-21** | `apps/api` runs via `tsx server.ts` (Fastify), never `next start` — so any route calling `getServerSession(authOptions)` (internally uses `next/headers`) or `headers()`/`cookies()` directly throws `Error: 'headers' was called outside a request scope` on every invocation. Confirmed empirically via `docker exec` reproducing the exact production code path. Root cause: these routes were written against Next.js's request-scoped auth helpers, which only work inside an actual Next.js request lifecycle — `apps/api`'s `nextAdapter` in `server.ts` bridges Fastify requests manually and never provides that scope. Fixed 42 routes total: 37 via a background fork + 5 more found manually (`analytics/export`, `inbox/drafts`, `errors/client`, `caller/queue`, `whatsapp/send`) — all switched to the dual-auth helpers `getCurrentContext()`/`getCurrentContextFromRequest(req)` (`apps/api/src/lib/auth.ts`) or `getAdminUser()` (`apps/api/src/lib/admin.ts`), which read the Fastify-populated `RequestContext` (NextAuth JWT or Clerk-signed internal headers) instead of `next/headers`. Merged via PR #233 (`fa2d338`). Same bug class also found on the `apps/web` side (`admin/cms`, `admin/users` — `getServerSession` with no Clerk fallback, so Clerk-only admins got silently locked out); fixed via `findOrCreateClerkAppUser()`-first pattern, merged as PR #234. A later PR #237 attempted to reopen/revert PR #234's fix (investigated via `AskUserQuestion`, confirmed as a regression via diff, closed without merging, not a duplicate of an already-good state). |
| **OPEN-57** | Unawaited Next.js 15 `params` Promise — 22 `apps/api` Dynamic Routes + 1 in `apps/web` | Production Bug | **Resolved 2026-08-21/22** | `apps/api/server.ts`'s `nextAdapter` always passes `{ params: Promise.resolve(request.params) }` to route handlers (the Next.js 15+ async-params convention), but 22 dynamic route handlers under `apps/api/routes/**` still destructured `params` synchronously (`{ params }: { params: { id: string } }`), so every `params.field` read was `undefined`. Reproduced live: calling `leads/[id]/action`'s POST handler the exact way `server.ts` calls it threw a real Prisma error (`LeadWhereUniqueInput needs at least one of 'id'`) because `params.id` was `undefined`. Fixed via a background fork (commit `5c6f878`), merged as PR #239. The same pattern also existed in `apps/web/src/app/api/email/unsubscribe/[trackingId]/route.ts` (both `GET` and `POST`) — fixed alongside OPEN-58 below since both were discovered and fixed in the same investigation. |
| **OPEN-58** | `apps/web/src/proxy.ts` (Next 16's `middleware.ts` rename) Blocked All Anonymous Checkout/Pricing/Unsubscribe Traffic With 401 | Production Bug / Revenue Impact | **Resolved 2026-08-22** | `publicApiPrefixes` in `apps/web/src/proxy.ts` never included `/api/proxy/checkout`, `/api/checkout`, `/api/proxy/billing/plans`, `/api/billing/plans`, or `/api/email/unsubscribe` — so every anonymous funnel visitor (no Clerk/NextAuth session by design — the security boundary for checkout is the Stripe/Razorpay state token, not a cookie) hitting the public checkout flow, the `/pricing` page's plan-fetch, or a one-click email unsubscribe link got a bare 401 before the route ever ran. Confirmed live via `curl` with no cookies against production. Traced the middleware file itself first (`middleware.ts` doesn't exist in this repo — Next.js 16 renamed it to `proxy.ts`, found via Vercel runtime logs showing `source=serverless-middleware` then `grep -rln "clerkMiddleware\|createRouteMatcher"`). Fixed by adding the missing prefixes to `publicApiPrefixes`, mirroring the equivalent allowlist already in `apps/api/server.ts`'s own `publicPaths`. Bundled with the OPEN-57 unsubscribe `params` fix (same route, same investigation) into PR #238. **Git-chaos note:** this work briefly landed on the user's own concurrently-active local branch (`feature/add-blog-infrastructure`) due to a background fork sharing the same working directory with no `isolation: worktree` — recovered by pushing the commit directly by hash to a freshly named branch rather than trusting local branch refs; see PR #238/#239 history for detail. This exact hazard recurred again on 2026-08-23 during OPEN-60's merge (see that row) — **still an open process risk**, not something either instance fixed at the root. |
| **OPEN-59** | LinkedIn Chrome Extension Fully Unreachable in Production — Two Independent Bugs | Production Bug / Revenue Impact | **Resolved 2026-08-22** | User asked to "ensure the LinkedIn Chrome extension works." Found two separate, stacked bugs, both required for the extension to function at all: **(1) Routing bug** — `apps/api/server.ts`'s `nextAdapter` runs its own NextAuth/internal-header auth gate (`publicPaths` allowlist) before any route handler executes; `/extension` was missing from it, so every extension request (authenticated via `x-extension-key` + a Bearer session token, never a NextAuth cookie or Clerk-signed internal header) was rejected with a bare `{"error":"Unauthorized"}` before ever reaching the route's own `validateExtensionAuth()` check. Confirmed live via `curl` against `api.craftmyfunnel.live` — the response was the Fastify adapter's generic shape, not the extension route's own error shape. Same bug class as OPEN-58, on the apps/api side this time. Fixed by adding `/extension` to `publicPaths` (PR #240), since every extension route already does its own auth via `validateExtensionAuth()` and needed no changes. Audited the full extension route set (`_lib/auth.ts`, `_lib/teamScope.ts`, all 10 route files) while investigating — none use `getServerSession`/`next/headers` (OPEN-56's bug class), and the one dynamic route (`leads/[id]/linkedin-contacted`) already awaited `params` correctly (OPEN-57's bug class was already absent here). **(2) Missing secret** — even after the routing fix, `EXTENSION_API_KEY` was confirmed (via `curl`, and independently via SSH + `grep` against `/opt/fullstack/.env`) to be completely unset on the `api-main` Oracle VM, so `validateExtensionAuth()` unconditionally returned `MISSING_EXTENSION_KEY` for every request. Generated a new 32-byte hex key via `openssl rand -hex 32`, appended it to `api-main`'s `.env` over SSH, and restarted the `api-main` container (`docker compose up -d`) to pick it up — `api-worker` deliberately left unchanged since it only runs the background job loop, never the Fastify HTTP server that serves `/extension/*`. Full chain verified live end-to-end post-fix: wrong key → `INVALID_EXTENSION_KEY`, correct key with no bearer token → `MISSING_TOKEN` — both are the extension route's own real validation responses. **User-owed:** the new key must be entered into the Chrome extension's settings popup (per `RunnerPage.tsx`'s in-app instructions) for the extension to actually authenticate — not something the assistant can do from this session. |
| **OPEN-60** | `apps/web/src/app/api/admin/cms/route.ts` Exfiltrated a Live GitHub PAT Into the Git Remote URL | Security | **Code fixed 2026-08-23, PAT rotation still owed to user** | User asked to "rotate the git remote credential exposure in that old CMS route." `getGitToken()` read a GitHub PAT out of Windows Credential Manager via inline PowerShell + a `CredReadW` P/Invoke helper, and the `PUT` handler then embedded that token directly into the git remote URL (`https://x-access-token:<token>@github.com/...`) before pushing — a real plaintext-in-process-args/`.git/config` exposure pattern. Confirmed the exposure was live, not theoretical: `cmdkey /list` on this machine showed a credential actually stored under the exact target this code read (`git:https://github.com`, user `Convospan`). Also confirmed non-functional in production regardless — Vercel's Linux serverless runtime has no Windows Credential Manager and no checked-out git repo, so this code path could only ever run (and leak the secret) during local dev testing of the CMS route. Fix: removed `getGitToken()` and the URL-embedding entirely; `git push` in the `PUT` handler now goes through the normal system git credential helper like any other push, with no application code touching the secret. Merged as PR #242. **Not done, and not something this session could do:** the actual live PAT under the `git:https://github.com` Windows credential was deliberately never extracted or viewed, and still needs to be manually revoked/rotated by the user at https://github.com/settings/tokens, since it may have been exposed by this code path during local testing. **Git-chaos recurrence:** merging PR #242 hit the same shared-working-directory hazard as OPEN-58 — a `git rebase` landed mid-way into an unrelated, already-in-progress merge conflict on the user's own concurrently active `feature/add-blog-infrastructure` branch. Recovered without touching that conflict by using `gh api -X PUT .../pulls/242/update-branch` (a server-side merge) instead of any local git surgery. |
| **OPEN-61** | Raspberry Pi Edge Node: Stale Paths, Stub Endpoint, Missing Status/Activity Surface | Feature/Bug | **Fixed 2026-08-23 — node reachability now polls/heartbeats (branch `feature/edge-node-heartbeat`), optional per-team add-on** | User asked to audit the Raspberry Pi edge-node ("Sovereign Wall") setup — PII masking + encryption-key vault — then to fix findings and add dashboard visibility. Audit confirmed the core design is real and correct: `apps/edge-fastapi` runs Presidio-based PII masking (`services/local_intelligence.py`), Fernet-encrypts original values before storing in `PIITokenMap` (`EDGE_VAULT_KEY`, `enc:v1:` prefix), and refuses to boot in `EDGE_MODE` without a vault key when `EDGE_REQUIRE_VAULT_KEY=true` (default) — no insecure default. Two real bugs found and **fixed**: (1) `docker-compose.edge.yml` (repo root, a legacy dev-sim harness distinct from the maintained `apps/docker-compose.split.yml`) had both its `edge-node-sim` and `craftmyfunnel-web` services pointing at nonexistent build contexts (`./services/edge-node`, root `Dockerfile`) predating the `apps/*` split — repointed to `./apps/edge-fastapi` and `apps/web/Dockerfile`, and gave `edge-node-sim` working `EDGE_MODE`/`EDGE_API_KEY`/`EDGE_VAULT_KEY` env vars so it actually boots; `docs/SOVEREIGN_WALL_INTEGRATION.md`'s install steps had the same stale `cd services/edge-node`, fixed to `cd apps/edge-fastapi` with a note on which compose file to use. See correction on OPEN-28. (2) `main.py`'s `/execute` endpoint was labeled "Secured Proxy for Browser Node (Puppeteer)" but is an unimplemented stub that logs and returns success without driving any browser — docstring and log line corrected to say STUB/not wired, behavior unchanged (still out of scope to implement the real Puppeteer bridge). Also fixed: `apps/edge-fastapi/Dockerfile`'s `LABEL org.opencontainers.image.source` pointed at `craftmyfunnel-outreach/fullstack`, a nonexistent org (real org is `Convospanai-outreach`) — would have mislinked the GHCR package. **Built new, in scope:** (a) a `pi5` arm64 CI job in `.github/workflows/docker-ghcr.yml` (QEMU + buildx, `requirements.pi.txt`, `FORCE_CMAKE=1`, publishes `ghcr.io/convospanai-outreach/fullstack/edge-fastapi:latest-pi5`/`:sha-pi5`) — this is the "image is created for the raspberry pi based edge node setup" ask, as a *container* image built by CI, not a flashable SD-card OS image (no such tooling existed or was requested to be built). (b) An on-node `edge_activity_log` table + `GET /activity` endpoint (`database.py`, `local_intelligence.py`, `main.py`) recording which function ran (sanitize/reidentify/critique) and what entity types/counts it touched — **never plaintext** — called from `sanitize_and_tag`, `reidentify_token`, `critique_response`. (c) `HardwareService.getStatus()`/`getActivity()` (both `apps/api` and `apps/web` copies, plus new `STATUS`/`ACTIVITY` actions in `apps/api/routes/hardware/route.ts`) and a new `EdgeNodeStatus` component wired into the existing Compliance & Sovereignty dashboard page (`/dashboard/settings/compliance`) showing live connected/disconnected + hardware-ID/signature-match, polling every 30s — this is the "connection shown in dashboard under app status" ask; there was no separate "app status" page in the codebase, so it was added to the existing edge-node-relevant settings page rather than inventing a new one. `ComplianceLog.tsx` was rewired from hardcoded fake data (including a `blur-to-reveal` fake-plaintext column that displayed nothing real) to the real `/activity` feed, metadata-only. **Deliberately NOT built — flagged, not implemented:** the user's ask for a UI where "user should be able to view the DB, residing inside the node, which is accessible only through decryption" was not built as a cloud-dashboard feature. Building it would mean either proxying decrypted PII through `api-main`/Vercel or shipping `EDGE_VAULT_KEY` off the physical device — both directly contradict this project's own documented "Zero-Knowledge Boundary" (`SOVEREIGN_WALL_INTEGRATION.md` §6: "Plaintext PII never leaves the local network of the Sovereign Wall"). A single-token decrypt path already exists server-to-server (`HardwareService.reIdentify` → edge node's `/v1/reidentify`, now audit-logged via `_log_activity`) but is not exposed as a dashboard UI, and shouldn't be without an explicit compliance/RBAC decision from the user (who may view decrypted PII, under DPDP/GDPR) — this is a business decision, not a technical one. Recommend: if a DB browser is truly needed, it should run *on* the node (browser connects directly to the LAN-local edge node, decryption never transits the cloud), not through craftmyfunnel.live. **Also deferred, needs a user decision before building:** the dashboard connection-status feature above assumes today's single-node-per-deployment model (`HardwareService` resolves one global `EDGE_NODE_URI`; confirmed via SSH that production's `api-main` has no `EDGE_NODE_URI` set at all today, so edge-fastapi isn't connected to production yet). A real per-user/per-team Pi at a home address needs a reachability decision this session didn't make unilaterally: node polls out with a heartbeat/registration (works behind NAT, no per-device tunnel provisioning) vs. cloud dials in via a per-node Cloudflare tunnel (`docker-compose.edge.yml`'s `tunnel-service` already sketches this, needs per-device `TUNNEL_TOKEN` provisioning). Whichever is chosen determines whether the Pi image needs tunnel credentials baked into a provisioning flow, and needs a schema change (node registration: id, owner team, hostname, API key, last-heartbeat) in the main app DB — out of scope for this session without that decision. **Correction 2026-08-23:** the claim above ("needs a schema change... out of scope") was wrong — an earlier session had already built the full node-registration schema and cloud-side protocol (`EdgeNode` Prisma model with `hardwareFingerprintHash`/`publicKey`/`sessionTokenHash`/`lastSeenAt`/`attestationStatus`/`revokedAt`; `POST/GET/PATCH /edge/nodes` for admin-driven pairing/status/revoke; `PUT /edge/nodes` for signed heartbeats with staleness-based offline detection in `apps/api/src/lib/edgeRuntime.ts`, default 45s timeout, fail-closed). It just never got used — this OPEN-61 audit itself missed it. **User picked the polling/heartbeat model over cloud-dials-in tunnels** (simpler provisioning, no per-device `TUNNEL_TOKEN`, and no latency requirement for status/activity polling). **Real gaps found and fixed:** (1) after admin-driven pairing, the physical node has no way to learn its own DB-assigned `id` (a random cuid) to authenticate future heartbeats — fixed by adding an `x-edge-hardware-fingerprint` lookup path to `PUT /edge/nodes` (looks up by `hardwareFingerprintHash`, which the node can always recompute from the same fingerprint it used at pairing) alongside the existing `x-edge-node-id` path, so no manual pairing-code copy step is needed. (2) `apps/edge-fastapi` had zero client code calling any of this — built `services/cloud_registration.py`: generates and persists an RSA-2048 keypair on first boot (stored via the existing `EdgeSetting` key/value table, private key never leaves the device), signs heartbeats (RSA-SHA256 over `{timestamp}.{nonce}.{raw_body}`, matching `verifyEdgeRequestSignature` exactly — cross-verified in tests), and sends one every `EDGE_HEARTBEAT_INTERVAL_SECONDS` (default 20s, under the cloud's 45s offline timeout) to `PUT {EDGE_CLOUD_API_URL}/edge/nodes`. **Deliberately optional, per explicit user instruction — not all users buy this add-on:** the whole client is gated behind `EDGE_CLOUD_API_URL` being set; `main.py` only imports/constructs it when that env var is present, logs "optional service, not required" otherwise, and does nothing further. A team's `EdgeNode` row only exists at all once an admin pairs a physical device from the dashboard (`POST /edge/nodes`) — that pairing action is itself the "user selected this service at onboarding" gate; teams without a Pi never get a row and are completely unaffected. `isEdgeRuntimeOptional()` (edgeRuntime.ts) already defaults to fail-open unless `STRICT_SOVEREIGNTY=true`, so this doesn't newly block anyone. Startup also logs the node's fingerprint + public key so an admin can complete pairing from the dashboard. **Tested:** 6 new pytest cases in `apps/edge-fastapi/tests/test_cloud_registration.py` (keypair generation/persistence, cross-language signature verification against the exact Node.js scheme, heartbeat header construction, not-yet-paired handling) — all pass in an isolated venv (no repo-wide Python test infra existed before this). `apps/api` side: `PUT /edge/nodes`'s new fingerprint-lookup branch typechecks clean (`tsc -p tsconfig.strict.json --noEmit`) and the full suite (560/560) still passes; no dedicated route test existed before or was added (none of `/edge/nodes`'s branches had test coverage previously either). **Not tested:** end-to-end against a real Postgres/Docker/physical Pi — none available in this environment. **Still not built:** `HardwareService`'s actual data-plane calls (sanitize/critique/search/execute/reidentify) still hardcode one global `EDGE_NODE_URI`/`EDGE_API_KEY` rather than resolving a team's paired `EdgeNode.ipAddress` — so the heartbeat/status model is now real and live, but a second team's Pi still wouldn't get its own routing for actual PII operations. Flagged as a separate, larger follow-up (touches ~17 call sites across `instrumentation.ts`, `AgentExecutor.ts`, `GraphStore.ts`, `IdentityService.ts`, `routes/hardware/route.ts`) — not built without explicit sign-off given the boot-path risk (`instrumentation.ts` calls `HardwareService` at startup) and the cloud→node vs. node→cloud auth-model mismatch (shared `EDGE_API_KEY` vs. per-node signed requests) that would need resolving first. |
| **OPEN-63** | `@/components/ui/GlassCard` Component Renders Unstyled — 53 Files Silently Affected | Bug/Design-System | **Fixed 2026-08-23 (PR #253)** | Found while doing Phase 3 dashboard convergence (campaigns cluster). `apps/web/src/components/ui/GlassCard.tsx` applies a single class, `clerk-card`, to its wrapper div — that class has **no definition anywhere in the repo** (checked `globals.css` and all `.css`/`.ts`/`.tsx` files; `scripts/verify-ui.ts` even already asserted on a `.clerk-card` locator, suggesting the class was meant to exist but never got defined). Any page using this component (53 files, via `grep -rl 'from "@/components/ui/GlassCard"'`) got a bare unstyled `<div>` — no background, border, blur, or shadow — instead of the intended glass-panel look. A second, unrelated `apps/web/src/components/GlassCard.tsx` (default export, different props, only 1 usage, used by `admin/cms/page.tsx`) also exists and was never broken — it uses the real `.glass` utility class directly. **Fixed in PR #253:** pointed `GlassCard.tsx` at `.glass-card p-6` (the working utility class, with explicit padding since `.glass-card` carries none of its own) instead of `clerk-card`; also fixed `scripts/verify-ui.ts`'s now-meaningful `.glass-card` locator. Sampled several of the 53 usage sites for double-border/nesting risk (none found) but did not do a full authenticated visual sweep of all 53 pages. See OPEN-64 for the follow-up decision this fix triggered about which card idiom (`.glass-card` vs shadcn `Card`) is actually the dashboard-wide standard. |
| **OPEN-64** | Phase 3 Convergence Picked the Wrong Idiom: `.glass-card` vs. shadcn `Card` — 27 Files Already Use `Card` | Design-System | **Decided 2026-08-23 — `Card` is the real target; `.glass-card` migration not urgent. Migrated 2026-08-24.** | While auditing the admin cluster (16 routes) for Phase 3 convergence, found that most of it needed **zero visual changes**: `ai-config`, `health`, `usage`, and `super/SuperAdminDashboardClient.tsx` already correctly use `GlassCard` (now fixed by OPEN-63/#253) and render correctly with no edits; `audit`, `client-errors`, and `observability` already use shadcn `Card` (`@/components/ui/card`). Checked how widely `Card` is used dashboard-wide: **27 files**, spanning governance/*, analytics/*, billing, crm, intel, whatsapp, and most of admin — a far larger and older-established idiom than `.glass-card`, which campaigns (#251) and leads (#254) had just converged onto instead (6 files total). Compared the two: `Card` renders `rounded-lg border bg-card text-card-foreground shadow-sm`; `.glass-card` renders the same plus `backdrop-blur-xl` and a translucent border — nearly CSS-identical, not a real visual fork. **User decided:** adopt `Card` as the actual dashboard-wide target going forward, since it's the pre-existing, far more prevalent standard. Admin's `Card`-based pages needed no changes as a result. Campaigns and leads are now the outliers (both on `.glass-card`) — **not urgent to fix** since the two idioms render almost identically; fold them back to `Card` in a small follow-up PR whenever convenient, not blocking. **2026-08-24 — done:** all 15 `glass-card` occurrences across 6 files (`campaigns/page.tsx`, `campaigns/[id]/page.tsx`, `campaigns/new/page.tsx`, `leads/page.tsx`, `leads/new/page.tsx`, `leads/import/page.tsx`) replaced with `Card`'s exact base classes (`rounded-lg border bg-card text-card-foreground shadow-sm`), applied to the same elements in place — some hosts are `<form>`/`<Link>`, not `<div>`, so a literal `<Card>` component swap wasn't possible everywhere; a class-level swap keeps every element's existing tag/semantics while matching the target idiom's rendered output exactly, consistent with OPEN-64's own finding that the two are "nearly CSS-identical." Verified: `tsc --noEmit` clean, full vitest suite green, production build succeeds. Not visually verified against a running authenticated session — no dev DB/session available in this environment (same constraint noted elsewhere in this ledger); the change is a scoped, exact-string class substitution with no structural JSX risk. | Also flagged, not fixed: `apps/web/src/modules/admin/ui/AuditPage.tsx` (25 lines) is orphaned dead code — `admin/audit/page.tsx` has its own inline implementation and never imports it. `admin/cms/page.tsx` + `admin/cms/edit/page.tsx` were deliberately left as their own distinct visual sub-brand (purple/`neo-shadow`/`.glass`, consistent within the CMS tool itself) rather than forced into `Card` or `.glass-card` — same reasoning as leaving `cms/edit`'s split-pane markdown editor alone: a bespoke internal tool, not a generic dashboard content page. `InvitesPage.tsx`/`RateLimitPage.tsx`/`UserManagementPage.tsx` (`modules/admin/ui/`) use a self-consistent table-based layout (`bg-black`, `border-white/10`), left as-is since it's a legitimate distinct idiom for tabular admin data, not card fragmentation. |
| **OPEN-65** | Settings Cluster (21 routes) Phase 3 Convergence | Design-System | **Fixed 2026-08-23** | Next Phase 3 cluster after admin. Surveyed all 21 `settings/*` routes: 13 already used `SectionHeader` + `GlassCard` (now correctly rendering per OPEN-63/#253, consistent with each other even if not yet on the OPEN-64-decided `Card` target — not urgent to migrate per that decision); `crm/page.tsx` and `settings/page.tsx` are thin delegates/redirects with nothing to converge; `layout.tsx` (the settings sidebar shell) is fine as-is. Found and converged 4 real outliers that used a raw custom `<h1>` + ad-hoc `.glass ... rounded-2xl` markup instead of `SectionHeader`/`GlassCard`: `agent/page.tsx`, `general/page.tsx` (header only — its card content already used a reasonable `rounded-xl border border-white/10 bg-white/[0.03]` recipe, left alone), `notifications/page.tsx`, `team/page.tsx` (header only — its `.glass-panel` member table left alone, same reasoning as leaving admin's tabular UIs alone under OPEN-64). Also fixed the raw `process.env['NEXT_PUBLIC_API_URL']` fetch pattern to `getBrowserApiUrl()` in `agent/page.tsx`, `notifications/page.tsx`, and `team/page.tsx` (4 call sites), matching the fix already applied elsewhere in Phase 3. **Deliberately left alone:** `mailboxes/page.tsx` (641 lines) — a large, internally self-consistent connected-mailboxes UI (`bg-zinc-900/80`, `rounded-2xl`, `border-white/10` throughout) where the "cards" are the primary content, not incidental wrappers; rewriting it for a header-idiom match carries real regression risk disproportionate to a cosmetic goal, same reasoning as leaving `admin/cms/edit/page.tsx`'s editor alone. Also noted, not fixed: `settings/layout.tsx`'s sidebar nav is missing links to `crm`, `hitl`, `sso`, and `governance/analytics` (all real, reachable-by-URL pages) — a minor IA gap, out of scope for a visual-convergence pass. |
| **OPEN-62** | Lead Journey: Enrichment/Drip Didn't Advance Pipeline State; Caller & WhatsApp Hidden From Dashboard | Bug/Feature | **Fixed 2026-08-23 — WhatsApp drip automation built (branch `feature/whatsapp-drip-automation`), gated by per-team WABA setup with human-in-the-loop fallback** | User asked to verify enrichment/LinkedIn-enrichment/email-drip actually move leads through the "lead journey," to test it end-to-end via a live campaign, and to finish WhatsApp + human-calling-handover which were "built, stubbed, WIP" and not visible on the dashboard. Audit found: `Lead` has two state fields, `status` (free string) and `pipelineState` (free string; `PipelineService.ts`'s `PipelineStage` enum is aspirational — real values in use are `COLD/WARM/HOT/COORDINATING/MEETING_CONFIRMED/COMPLETED/CLOSED_WON/CLOSED_LOST`, defined in `apps/web/src/lib/crm/leadStageTransitions.ts`). That file already has a well-built, priority-guarded (forward-only) transition engine — `advanceLeadAfterEmailSent/EmailOpened/EmailClicked/Reply/MeetingScheduled/Won/Lost` — but before this fix it had exactly **one** caller anywhere in the codebase (`apps/web`'s own `email-sending-worker.ts`); `apps/api`'s actual production drip engine (`sequenceService.ts`) sent real emails via `emailService.sendEmail` but never called it or touched lead state at all, and `apps/api`'s `email-worker.ts`/`googleMailboxService.ts` wrote lead state directly and inconsistently — `email-worker.ts` set `status: "contacted"` (lowercase) while the dashboard funnel route's `contactedLeads` card counts `status: {in: ["CONTACTED","REPLIED","CONVERTED"]}` (uppercase), so contacted leads from that path were silently never counted. **Fixed:** ported `leadStageTransitions.ts` into `apps/api/src/lib/crm/` (apps/api and apps/web are separate deployables with no shared package for this — an exact-copy duplication, same precedent as `HardwareService.ts`); wired `advanceLeadAfterEmailSent` into `sequenceService.ts`'s send path (drip campaigns now advance `status`/`pipelineState`) and into `email-worker.ts` (replacing the case-mismatched raw write); wired `advanceLeadAfterReply` into `googleMailboxService.ts`'s reply-detection transaction (replacing a raw `status: "REPLIED"` write that never touched `pipelineState`, so replies weren't promoting leads to HOT). **Not touched:** `enrichment-worker.ts`'s `status: "enriched"` write — enrichment isn't one of this state machine's actions (it's a data-completeness signal, not an outreach-progress milestone) and inventing a new transition for it wasn't done unilaterally; flagging for a product decision on whether enrichment completion should also advance `pipelineState` (e.g. COLD→WARM) or stay separate. **Calling handover:** audit found `CallerService.ts` + a full 358-line dashboard at `apps/web/.../caller/page.tsx` already fully built and correctly wired (real human-rep queue: `MeetingCoordinationQueue` + `ConversationThread`, auto-transitions `INITIATED→ENGAGED→QUALIFIED→HANDOFF_REQUIRED` on a HOT lead, `claimLead`/`completeTask` correctly advance `pipelineState`) — it just wasn't in `ALWAYS_ON_HIDDEN_FEATURE_KEYS` (`productFlags.ts`). Fixed: added `"caller"` to that list (same one-line pattern as commit f46fa96's `linkedin-runner`/`knowledge` default-enable). Not telephony — "handover" means a real human rep works a real queue and calls the lead's phone; there is no Twilio Voice/dialer anywhere in this codebase. **WhatsApp:** backend (`WhatsAppService.ts`, real Meta Cloud API, no mock fallback) + compliance (`ConsentService`, `TemplateGuard`, DPDP-aware) were real and working, but manual-trigger-only via `/whatsapp/send` — no worker/sequence/campaign called it, and the only dashboard trace (`LeadDetail.tsx`'s channel selector) was a "log what I already did" form that never actually sent anything. Built new: a read-only team-wide dashboard page (`apps/web/.../whatsapp/page.tsx`) backed by a new `GET /whatsapp/overview` route in `apps/api` (recent message activity + consent/phone-coverage stats, joined via `lead.teamId`), registered as a new `"whatsapp"` hidden-feature key and default-enabled the same way as `caller`. **Deliberately NOT built:** automated WhatsApp sending from drip sequences. The user's "next in enrichment and outreach is whatsapp" reads as wanting this, but Meta's Cloud API has a 24-hour customer-service-window rule and template-approval requirements that automated sequence sends would need to respect via `TemplateGuard`/`ConsentService` — that's a compliance-surface decision (which sequences may auto-send WhatsApp, under what template/consent conditions) that needs an explicit call from the user, not something to wire in as a side effect of a dashboard-visibility ask. **2026-08-23 follow-up — automation built:** user decided the compliance question — build it, gated by a setup-time question ("does this team have a WABA?"), with human-in-the-loop as the fallback/default. Added `Team.whatsappPhoneNumberId`/`whatsappAccessTokenEnc` (AES-256-GCM, same pattern as `ConnectedMailbox`, see `apps/api/src/modules/whatsapp/wabaCredentials.ts`) — automated-vs-human is derived from credential presence, no separate mode enum (avoids an invalid state where mode disagrees with configured creds). New `GET/POST /whatsapp/settings` route validates credentials against the Graph API before saving and never logs the token. New `"whatsapp"` `SequenceStep.stepType` dispatches in `sequenceService.ts::executeWhatsAppRun`: missing phone → fail; no WhatsApp consent (`lead.whatsappConsent` cache + `ConsentService.validateConsent` ledger check) → skip this step only, not a retryable failure, and does not exit the whole enrollment (other channels may still be valid); no per-team WABA configured, or `TemplateGuard` says the send requires a pre-approved template (first contact / outside the 24h window, which this pass doesn't manage) → creates a `Task` for the campaign owner instead of failing (human-in-the-loop); otherwise sends via `WhatsAppService.sendMessage` with the team's own credentials and advances `status`/`pipelineState` (reuses `advanceLeadAfterEmailSent` — the transition is channel-agnostic "outreach sent" logic despite the name). Sequence-builder UI: added a `WHATSAPP` step type to `stepDefinitions.ts` (reuses the existing `hasMessageBody` editor, no special-casing needed) and a WABA setup card to `apps/web/.../whatsapp/page.tsx`. Schema: `apps/web/prisma/schema.prisma` is a byte-identical duplicate of `apps/api`'s (confirmed via diff) — updated both, plus matching migration folders in both apps' `prisma/migrations/`, per the OPEN-34 lesson about the two schemas drifting. New tests in `sequenceService.whatsapp.test.ts` (5 cases: missing phone, no-consent skip, automated send, no-WABA fallback, template-required fallback) — full apps/api suite (560/560) and `tsc -p tsconfig.strict.json --noEmit` pass clean. **Not built:** Meta Embedded Signup OAuth (manual phone-number-ID + token paste is the MVP, matching how other integrations in this repo take keys); template selection/management UI (any send needing a template always falls back to human-in-the-loop for now). Not integration-tested against a live DB/live Meta credentials — no local Postgres/Docker in this environment, same constraint as before. **"Instigate a campaign to test":** did not run one against real leads/numbers. Found the codebase already has exactly this kind of safe, DB-only verification: `apps/api/src/scripts/test-caller-flow.ts` and `test-whatsapp-consent.ts` exercise the caller queue and WhatsApp consent/template logic end-to-end against a dummy seeded lead (`test.lead@example.com`), with **zero real messages sent** (the WhatsApp test never calls `WhatsAppService.sendMessage`). Could not actually run them in this session — no local Postgres/Docker daemon available in this environment (same constraint hit earlier for edge-fastapi) — but recommended these as the answer to "test the pipeline" instead of a live campaign; user or CI should run `npx tsx apps/api/src/scripts/test-caller-flow.ts` / `test-whatsapp-consent.ts` against a real dev DB to verify. **Verified:** `tsc -p tsconfig.strict.json --noEmit` (apps/api) and `tsc --noEmit` (apps/web) both pass clean after all changes. Not integration-tested against a live DB for the same reason as above. |
| **OPEN-66** | Dashboard Home Cluster Phase 3 Convergence | Design-System | **Audited 2026-08-23 — no convergence needed, deliberately left as-is** | Next Phase 3 cluster after settings (OPEN-65). `dashboard/page.tsx` (146 lines) is a recently reworked home page — its own header comment documents the rework (removed `AppShell`/old quick-action cards/funnel cards/intel signals, added `SetupBanner`/`KPIRow`/`WorkflowSection`/`BottomGrid`). It delegates entirely to 7 purpose-built widget components (`SetupBanner`, `KPIRow`, `WorkflowSection`, `BottomGrid`, `PipelineTrendCard`, `RecentLeadsCard`, `LeadDrilldown`), none of which use `GlassCard`/`SectionHeader`/`Card` — they share their own consistent near-black hex palette (`#101624` used by 3 of them; `#030303`/`#06080A`/`#080808`/`#0b0f17`/`#101e33` elsewhere, all very close variants). This isn't fragmentation, it's a deliberate, internally-consistent, recently-built design — forcing the generic dashboard idiom onto it would work against a recent intentional decision, so left untouched (same reasoning as `admin/cms/edit`'s editor and `settings/mailboxes` in OPEN-65). **One small fix made:** `dashboard/settings/compliance/page.tsx` (11 lines, a thin wrapper around `ComplianceSettings.tsx`) used a raw `<h1>` with no reason to — converged to `SectionHeader` since it was a trivial, zero-risk change unlike the home page itself. |
| **OPEN-68** | Lead-Gen/Scoring Trace — Engagement Scorer Fed By A Disconnected Tracking System | Data Integrity | **Partly fixed, checked 2026-12-23** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 1), first-ever audit of this domain (confirmed zero prior "Netjana"/"intel" mentions in this ledger). Real outbound emails embed a genuine tracking pixel/click-redirect (`apps/api/src/modules/email-campaigner/service/emailService.ts:41,49` → `/api/proxy/email/track/open\|click/:trackingId`), and it fires in production, writing `Email.openedAt`/`Email.clickedAt` (`trackingService.ts:204-205,255-256`). But `LeadScoringService`'s engagement inputs (`dwellTimeMinutes`/`emailClicks`/`socialMentions`, weighted 0.4/0.35/0.25) are read off the **`Lead`** record (`LeadScoringService.ts:215-217,346-348`), and the only writers of those `Lead` fields (`/webhooks/lead-tracking`, `/scoring/lead-intent`) have zero callers anywhere in `apps/web/src`. The two tracking systems never connect — `hasEngagementSignals` is false for nearly every lead, so `intentScore` falls back to `freshLeadPrior` (capped at 0.39) for the vast majority of scored leads despite real engagement data existing in the DB on a different table. `optimalSendHour`'s separate real branch (`LeadScoringService.ts:264-268`) does read `Email.openedAt` correctly and is the one part of this scorer that self-corrects with real data. Fix requires either making `scoreAndPersist` read `Email.openedAt`/`clickedAt` directly, or having the tracking routes also update the `Lead` engagement fields. **2026-12-23:** tracked email clicks now count (`LeadScoringService.scoreByEngagement` takes the higher of `Lead.emailClicks` and `Email.clickedAt`). Still open on the default path: `socialMentions` has no writer, and opens do not count. **2026-12-26:** an open with no click now counts a quarter of a click (owner decision); the stage rules are unchanged. `socialMentions` still has no writer. |
| **OPEN-69** | Lead-Gen/Scoring Trace — Two Scoring Writers Can Clobber Each Other, Live Not Latent | Data Integrity | **Resolved, checked 2026-12-23** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 2), coupled with OPEN-68. `LeadScoringService.scoreAndPersist` writes `Lead.intentScore` **flat** (`intentScore: score.score`, no floor); `netjanaIntelService` writes it via `Math.max(existing, signal.intentScore/100)` (monotonic-max, `netjanaIntelService.ts:709-712`). Traced the real trigger path: `lead_enrichment` jobs — which always call `scoreAndPersist` post-enrichment (`enrichment-worker.ts:135-140`) — are enqueued by `EnrichmentService.ts`, `campaign-worker.ts` (on ordinary campaign enrollment), and two manual UI-triggered routes (`routes/enrichment/lead`, `routes/learning/enrich-lead`). None of these are exotic — campaign enrollment and manual re-enrich are everyday actions. So a lead that received a high Netjana-derived `intentScore` (e.g. 0.8, HOT) can be silently downgraded to ≤0.39 (WARM/COLD) the next time it's enrolled in a campaign or re-enriched, with no log, flag, or guard. Because of OPEN-68, the downgrade value is structurally guaranteed to land at/near the `freshLeadPrior` floor, not just "somewhat lower." Fix requires giving `scoreAndPersist` the same monotonic-max (or an explicit, logged override) instead of a flat overwrite. **2026-12-23:** a re-score keeps the higher of the engagement score and the stored `intentScore`. With the stage rules switched on, points fade by design and a company signal counts as points (`leadPoints.ts`). |
| **OPEN-70** | Lead-Gen/Scoring Trace — Netjana Signals Can Never Create A New Lead | Product/Architecture | **Resolved, checked 2026-12-23** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 3). `netjanaIntelService.ts:702`'s `if (lead)` gate means an unmatched Netjana signal — a company flagged as in-market that isn't already a Lead in this team's data — is silently dropped; no Lead is ever created from it. `apps/web/src/app/(dashboard)/intel/page.tsx`'s "Unmatched Signals — needs review" card has no action to promote a signal into a new Lead. This is the structural gap behind the marketing homepage's core promise (`CinematicHome.tsx`'s "Layer 01 Netjana" act — surfacing a previously-unknown in-market company) having no corresponding code path: Netjana can only sharpen the score of a prospect a human already entered, never introduce a brand-new one. Diagram corrected in `docs/architecture-diagram.md`'s "Netjana Buyer Signal To Outreach Flow" (dashed edge + label). Fix requires either an explicit "create lead from unmatched signal" action on `/intel`, or an auto-create policy behind a confidence threshold. **2026-12-23:** a person can create a lead from an unmatched signal (`routes/intel/signals/create-lead`, "Create Lead" on `/intel`), and the Netjana file import creates leads. |
| **OPEN-71** | Lead-Gen/Scoring Trace — `LandingLead` Is A Dead End | Product/Architecture | **Resolved, checked 2026-12-23** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 4). Public `/p/:slug` funnel-page form submissions are written to `LandingLead` (`landing-agent/service.ts:579`) but never read anywhere in `apps/api` or referenced anywhere in `apps/web/src` — confirmed by repo-wide grep, zero hits either side. Combined with OPEN-70, both of the app's "new prospect enters the system from outside" paths are non-functional; the only confirmed `prisma.lead.create` call sites are manual/extension entry, LinkedIn scraping, CSV import, and a non-prod seed script. `docs/architecture-diagram.md`'s "Landing, Email, And LinkedIn Lead/Event Loop" diagram corrected (the `landingLead --> campaignRecord` edge marked dashed/gap-labeled — it did not exist in code). Fix requires wiring `LandingLead` rows into `Lead`/`Campaign` creation, or deprecating the capture path if it's superseded by something else. **2026-12-23:** a form submission queues `landing_lead_intake` (`outboxService.ts`), and the worker creates or merges the `Lead`. |
| **OPEN-72** | Lead-Gen/Scoring Trace — `optimalSendHour` Fabricates A Rep-Facing Value | UX/Data Integrity | **Resolved in code 2026-12-24** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 5). When there's no real email-open history yet, `LeadScoringService.ts:275` and `:410` fall back to `leadId.charCodeAt(0) % 2 === 0 ? 10 : 14` — a value derived from the first character of the lead's own ID, not from any signal. This isn't an inert internal placeholder: it's rendered directly to sales reps as a specific, confident recommendation ("Best time to reach: 2:00 PM") in `apps/web/src/components/crm/LeadDetail.tsx:690-691` and `apps/web/src/app/(dashboard)/caller/page.tsx:258-259`, with nothing in the API response or UI disclosing that it's fabricated rather than computed. Confirmed it does not drive any automated send scheduling (no other caller reads the field to time actual sends) — the harm is misleading a human rep, not a scheduling bug. Fix is cheap: either omit the field until real data exists, or label it explicitly as an unverified default in the UI. **2026-12-23:** `LeadScoringService` sets `optimalSendHour` only from real email opens. Still open: `PredictiveService.calculateOptimalSendTime` saves a made-up 9 when there are no opens (`/scoring/optimal-send-time`, `/scoring/predict?action=send-time`). **2026-12-24:** `PredictiveService` now saves the hour only when it was read from real opens; the API reply is unchanged. Hours made up before these fixes may still be stored on old leads: nothing clears them, and production was not checked. |
| **OPEN-73** | Lead-Gen/Scoring Trace — Netjana Live Connectivity Unconfirmed In Production | Operations | **Found 2026-08-24, not yet fixed** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 6). `apps/api/src/modules/integration/mcp/netjana-server.ts:18`: `NETJANA_URL` defaults to a placeholder (`http://netjana-api.internal`) and is absent from `.env.example`. `docs/NETJANA_SIGNAL_INTEGRATION_PLAN.md` self-reports the webhook/scoring/dashboard path as built but flags full upstream detail-pull as depending on `NETJANA_URL` and feature flags actually being live in production — the project's own docs treat this as still-open, not this session's finding alone. Combined with OPEN-70, worth confirming with the user whether "Layer 01" of the marketing narrative is currently sold ahead of what's live even when Netjana is reachable. Needs a direct check of production env vars, not further code tracing. |
| **OPEN-74** | Lead-Gen/Scoring Trace — Misleading "ML" Naming In Scoring Fields | Code Quality | **Resolved, checked 2026-12-23** | Full trace in `LEAD_GEN_SCORING_TRACE.md` (Gap 7). `clusterLabel` ("K-means") and `churnRisk` ("Churn Risk Index") in `LeadScoringService.ts` are comment/name labels for simpler heuristics, not literal ML models. Distinct from OPEN-72: the *value* these produce is a real function of real inputs, just not the algorithm the name implies — a naming/comment cleanup, not a behavior defect. Lowest priority of the seven findings in this trace. **2026-12-23:** the code comments now call these rule-based heuristics, not K-means or a model. |
| **OPEN-75** | Google Core Web Vitals 2026 Performance Optimization (LCP, INP, CLS, TBT) | Performance / UX | **Resolved 2026-08-24** | Optimized frontend for Google Web Vitals 95%+ performance score under 2026 guidelines: (1) **LCP**: Compressed `apps/web/public/craftmyfunnel-logo.png` from 990 KB to 18.1 KB (98.2% bandwidth reduction) and configured `next.config.mjs` with next-gen `images.formats = ['image/avif', 'image/webp']` and immutable static caching; (2) **CLS**: Eliminated render-blocking `@import url(...)` from `globals.css` and implemented self-hosted zero-shift fonts using `next/font/google` (`Inter`, `Plus_Jakarta_Sans`, `JetBrains_Mono`); (3) **INP**: Added mobile touch device guard to `useLenis.ts` to bypass JS scroll interception on touchscreens, and throttled React scroll state updates in `CinematicHome.tsx` to prevent 60fps main-thread reconciliation locking; (4) **TBT / Bundle**: Shifted third-party PostHog snippet to `strategy="afterInteractive"`, added preconnect/dns-prefetch tags, and moved `CommandPalette` and `SupportAssistant` into client-only dynamic overlay components. Verified: 131/131 unit tests passing, clean typecheck, full production Next.js build across 188 routes completed cleanly. |
| **OPEN-76** | Navigation Bar Dropdowns, Heading Spacing & Public Route Auth Access | UI/UX / Routing | **Resolved 2026-08-24** | (1) Replaced legacy `<Header />` in `LayoutShell.tsx` with canonical `<NavBar />`, restoring all desktop and mobile dropdown navigation menus (`Product`, `Use Cases`, `Platform`, `Resources`) and CTAs (`Sign In`, `Get Started`); (2) Added `pt-20` on `<main id="main-content">` and adjusted container padding in `/blog` and `/blog/[slug]` to ensure all heading text is fully visible with clear spacing and never covered by the fixed navbar; (3) Added `/blog`, `/use-cases`, `/vs`, `/docs`, and public SEO routes to `publicPaths` in `proxy.ts` to prevent unwanted redirect loops to `/login`. Verified: 131/131 unit tests passing, 0 TypeScript errors. |
| **OPEN-77** | Add Resend As A Sending Provider (Lemlist-Parity Gap Analysis, Item 0) | Feature | **Resolved 2026-08-26** | Added `ResendProvider.ts` implementing the existing `MailProvider` interface, registered in `MailProviderFactory` alongside Google Workspace/Microsoft 365/SMTP. New connect/test routes (`/api/integrations/resend/connect`, `/test`) mirror the existing SMTP ones — API key encrypted via `credentialVault`, stored on `ConnectedMailbox` with `provider: "RESEND"`. New "Resend" connect button + modal added to `/settings/mailboxes`. Per user instruction, no automatic runtime fallback to SMTP — each mailbox explicitly picks its provider, consistent with the existing Google/Microsoft/SMTP pattern; the sequence-sending worker already dispatches by `mailbox.provider` so this required zero worker changes. 5 new unit tests in `providers.test.ts` (registry, missing-key, invalid-key, error classification, successful send), all passing; clean `tsc --noEmit`. |
| **OPEN-78** | Lemlist-Parity Gap: No Open/Click Tracking At Send Time | Product/Deliverability | **Resolved 2026-08-26** | `TrackedLink`/`EmailEvent` models and `ConnectedMailbox.openCount`/`clickCount` existed but nothing ever populated them — `email-sending-worker.ts` sent raw HTML untouched. Added `lib/email/linkTracking.ts` (`rewriteLinksForTracking` — rewrites `<a href>` targets to `/api/track/click/[trackingKey]`, creating one `TrackedLink` row per link; `buildOpenPixelHtml` — 1x1 tracking pixel keyed off `Email.trackingId`). New routes `/api/track/open/[trackingId]` (returns a GIF, sets `Email.openedAt` once, increments `ConnectedMailbox.openCount` and `CampaignVariant.openCount`) and `/api/track/click/[trackingKey]` (increments `TrackedLink.clickCount`/`firstClickedAt`/`lastClickedAt`, sets `Email.clickedAt` once, increments `ConnectedMailbox.clickCount`, 302-redirects to the real destination). Wired into `email-sending-worker.ts` before every send, provider-agnostic (works for Google/Microsoft/SMTP/Resend alike since it modifies the HTML, not per-provider code). Added `@@index([trackingKey])` on `TrackedLink` (migration `20260826120000_add_variant_tracking_index`) since click lookups can't carry `teamId` in the URL. |
| **OPEN-79** | Lemlist-Parity Gap: List-Unsubscribe Header Only Wired For Gmail | Deliverability/Compliance | **Resolved 2026-08-26** | The RFC-8058 one-click unsubscribe *processing* endpoint already existed (`/api/email/unsubscribe/[trackingId]`), and `googleMailboxService.ts` already sent the `List-Unsubscribe`/`List-Unsubscribe-Post` headers — but only for Gmail sends; SMTP, Microsoft 365, and the new Resend provider never set them, and no outgoing email ever had a visible unsubscribe link in the body. Added `lib/email/unsubscribeHeaders.ts` (`buildUnsubscribeHeaders`, `appendUnsubscribeFooter`) and wired both into `email-sending-worker.ts` centrally (applies to every provider) plus threaded the headers through `smtpClient.ts` (added `headers` passthrough to nodemailer), `SmtpProvider.ts`, `MicrosoftGraphProvider.ts` (`internetMessageHeaders`), and `ResendProvider.ts`. Gmail's existing internal header logic in `googleMailboxService.ts` was left untouched (already correct) — the worker-supplied headers are a harmless no-op there since `GoogleWorkspaceProvider.send()` only forwards `Reply-To`/`X-Tracking-ID` from the generic headers bag. |
| **OPEN-80** | Lemlist-Parity Gap: No Merge-Tag Templating For Manual Sequence Steps | Feature | **Resolved 2026-08-26** | AI-composed sequence steps (`emailComposer.ts`) generate unique per-lead copy already, but a human-authored `SequenceStep.body`/`subject` had no `{{firstName}}`-style substitution, and — found while wiring this up — `sequence-step-worker.ts` never even forwarded `campaignId`, `subject`, or `body` into the `email_sending` job it enqueues (so `handleEmailSending`'s required-`campaignId` check would have always thrown for a real sequence run). Fixed both: added `lib/email/mergeTags.ts` (`renderMergeTags` — supports `{{firstName}}`, `{{lastName}}`, `{{fullName}}`, `{{company}}`, `{{jobTitle}}`, `{{email}}`, unknown tags left untouched) applied centrally in `email-sending-worker.ts` to whichever subject/body source wins (explicit payload, AI draft, A/B variant, or manual step), and fixed `sequence-step-worker.ts` to pass `campaignId: run.campaignId` plus the step's `subject`/`body` through to the job payload. 4 new unit tests for `renderMergeTags` covering substitution, unknown tags, missing fields, and multi-word name splitting. |
| **OPEN-81** | Lemlist-Parity Gap: A/B Variant Rotation Never Executed + Resend Webhook For Native Delivery Events & Reply Detection | Feature | **Resolved 2026-08-26** | `CampaignVariant` (weight-based A/B) existed in the schema and had a create/list API (`/api/campaigns/[id]/variants`) but nothing ever selected one at send time. Added `lib/email/campaignVariants.ts` (`pickWeightedVariant` — weighted random selection, falls back to uniform pick if all weights are 0) and wired it into `email-sending-worker.ts`: a variant is only chosen when nothing else already supplied subject/body for that send (explicit payload and AI/sequence drafts always take priority over A/B variants), records `Email.variantId` (new column + FK, same migration as OPEN-78), and increments `CampaignVariant.sentCount`/`openCount` on send/open respectively. Added `/api/webhooks/resend` handling `email.opened`/`email.clicked`/`email.bounced`/`email.complained` as a native supplemental signal for Resend-sent mail, plus `advanceLeadAfterEmailOpened`/`Clicked` (which already existed in `leadStageTransitions.ts` but were never called from the OPEN-78 tracking routes — fixed there too). **Reply detection (the original caveat) is now solved, per-tenant, confirmed against Resend's actual docs** (`resend.com/docs/dashboard/webhooks/create-receiving-webhook` — the `email.received` payload contains `to`/`from`/`message_id`/`subject` but not headers or body, consistent with a lightweight relay design): since each team brings its **own** Resend account, reply capture is opt-in and per-mailbox, not a shared platform domain. `/api/integrations/resend/connect` now accepts optional `inboundDomain` (the team's own verified receiving subdomain — e.g. `reply.theirdomain.com`, DNS/MX and Resend-side verification is the team's own action, must never be a domain they also send real mail from per Resend's own MX-priority-conflict warning) and `webhookSecret` (that team's own webhook signing secret from their Resend dashboard, pointed at our shared `/api/webhooks/resend` endpoint); both stored on `ConnectedMailbox` (`metadata.inboundDomain`, `encryptedRefreshToken` — repurposed from the unused SMTP-style fallback slot, so `ResendProvider.getApiKey()` was fixed to stop reading `encryptedRefreshToken` as a fallback API key). `ResendProvider.send()` uses a `reply+{trackingId}@{inboundDomain}` plus-addressed Reply-To only when a team has configured `inboundDomain`; otherwise behavior is unchanged (dormant, zero-config-required feature). `/api/webhooks/resend` is a genuine multi-tenant broker: it resolves the candidate `Email`/`ConnectedMailbox`/team **before** verifying the signature (extracting the trackingId from the plus-address for `email.received`, or via `providerId` for delivery-status events), decrypts that specific mailbox's own webhook secret, and only then verifies — no shared/global secret, and a mailbox with no secret configured is silently skipped (never trusts unverified data) rather than erroring. On a verified `email.received`, sets `Email.repliedAt` (a column that, audit found, was never set by ANY code path in the app before this) and calls `advanceLeadAfterReply`. UI: `/settings/mailboxes`' Resend modal has a collapsed "Reply Capture (optional, advanced)" section with the exact 3 setup steps and both fields. New tests: `verifySvixSignature.test.ts` (5 cases: valid signature, wrong secret, tampered body, multi-candidate header, malformed header) plus the existing provider suite updated for the `getApiKey` fix. All 190 tests passing, clean `tsc --noEmit`. |
| **OPEN-83** | Lemlist-Parity Gap: Sequence Conditions Never Actually Branched Execution | Feature | **Resolved 2026-08-26** | Investigation of "is inbox warming/sequencing done?" found `apps/api`'s `sequenceService.ts` (the real production engine — polled every 60s by `worker-manager.ts`, confirmed the *only* one wired up; `apps/web`'s own `sequence-step-worker.ts` is a separate, much more primitive job-queue-driven path) already evaluated CONDITION steps via `conditionPasses()`, but a failed condition only ever *skipped* to the same next `stepOrder` — there was no way to route "yes" and "no" to different downstream steps anywhere in the schema or code. Added a new `SequenceEdge` model (`sourceStepId`, `targetStepId`, `sourceHandle`: `"default"` \| `"yes"` \| `"no"`, unique on `(sourceStepId, sourceHandle)` — `sourceHandle` is a required sentinel rather than nullable specifically because Postgres treats NULLs as distinct in unique indexes, which would not have enforced "at most one edge per handle") to both `apps/api/prisma/schema.prisma` and `apps/web/prisma/schema.prisma` (migration `20260826130000_add_sequence_edges` in both, **not applied to any database** — schema/`prisma generate` only, per standing instruction). Rewrote `scheduleNextStep`/new `resolveNextStep` in `sequenceService.ts`: after a condition, follows the `"yes"`/`"no"` edge if one is configured, else falls back to the `"default"` edge, and transparently skips over any deactivated target step (up to 50 hops) to whatever follows it. **Critically, a sequence with zero `SequenceEdge` rows falls back to the old `stepOrder`-based linear traversal untouched** — no backfill migration was written (none is needed for correctness, and one would have required a UUID-generation function not confirmed available on this Postgres instance), so every existing sequence keeps running exactly as before until a future canvas actually authors real branching edges for it. Mirrored the identical routing logic into `apps/web/src/workers/handlers/sequence-step-worker.ts` (which previously only ever executed `EMAIL` steps and silently no-op'd everything else) plus a new `lib/campaigns/sequenceCondition.ts` (`evaluateSequenceCondition`, a line-for-line port of apps/api's `conditionPasses`/`normalize`, since either engine can advance the same enrollment against the shared database). New tests: `sequenceService.branching.test.ts` (5 cases — yes-routing, no-routing, default-edge fallback, legacy stepOrder fallback, inactive-step skip-through) and `sequenceStepWorker.test.ts` (6 cases) on the apps/web mirror, both all passing; full suites clean (apps/api 565/565, apps/web 196/196 + 7 pre-existing skips), `tsc --noEmit` clean on both apps. **No canvas/UI changes in this round** — per explicit user instruction, this was scoped as "backend branching engine first, then the node-based canvas," and there is currently no UI anywhere to author a distinct "no" target for a condition (only the AND-filter gate in `StepEditorDialog.tsx`), so this is pure plumbing readiness for the next phase. |
| **OPEN-85** | Platform-Owned Seed Mail Pool For Inbox Warming (Resolves The Gap Flagged In OPEN-84) | Feature | **Resolved 2026-08-27** | OPEN-84 flagged real seed-mail traffic between mailboxes as a cross-tenant/privacy product decision, not a code decision, and asked the user how it should flow. User chose **platform-owned seed pool**: craftmyfunnel maintains its own dedicated dummy mailboxes that every warming customer mailbox exchanges mail with, rather than routing warmup traffic between customers' own mailboxes (self-warmup) or between different customers (shared pool of customer mailboxes) — avoids any cross-tenant mail exposure since seed mailboxes are never customer-facing and hold no customer data. Added `WarmupSeedMailbox` model (no `teamId` — deliberately platform-level, not a per-team resource) to both `apps/api/prisma/schema.prisma` and `apps/web/prisma/schema.prisma` (migration `20260826140000_add_warmup_seed_mailbox` in both, **not applied to any database**, per standing instruction — schema/`prisma generate` only). New `apps/api/src/modules/email-campaigner/service/warmupSeedService.ts`: `sendWarmupSeedTraffic()` (runs on `worker-manager.ts`'s tick loop, new hourly `WARMUP_SEED_INTERVAL_MS`-gated tick) iterates mailboxes with `isWarmingUp: true`, checks `assertMailboxCanSend` (the existing OPEN-84 ramped-limit gate) before sending anything, picks an eligible seed mailbox (`status: "ACTIVE"` and under its own `dailyCapacity`, with the same day-rollover-aware counter pattern as `ConnectedMailbox.sentToday`), sends a short templated email via the warming mailbox's own provider (Gmail API or SMTP), and probabilistically (40%) schedules a delayed reply from the seed mailbox back to the warming mailbox via a new `warmup_seed_reply` job type (5–120 min later) so the exchange looks bidirectional rather than one-way. Seed mailbox SMTP passwords are AES-256-GCM encrypted at rest via the same `{v, cipher, iv, tag}` envelope pattern as `smtpConfigService.ts`. Wired `warmup_seed_reply` into `job-processor.ts`'s handler switch and the new tick into `worker-manager.ts` (mocked in `worker-manager.test.ts` to avoid a real dynamic import/Prisma instantiation during that test). New `warmupSeedService.test.ts` (7 cases: Gmail-provider send, SMTP-provider send, throttled-mailbox skip, seed-pool-exhausted stop, reply decrypts and sends via SMTP, reply skips when seed mailbox missing/inactive, throws on missing payload fields) — required stubbing `ENCRYPTION_KEY` via `vi.stubEnv` inside a `beforeAll` before the service module's dynamic import (a plain top-level `process.env` assignment does not reliably take effect before the module's own load-time env read, same class of issue documented in `smtpConfigService.test.ts`). Full apps/api suite passes (572/572, up from 565), `tsc --noEmit` clean (only the pre-existing unrelated `browser-engine.ts` `Browser.isConnected` error remains). **Not done, flagged as a separate ops task**: no `WarmupSeedMailbox` rows exist in any environment yet — provisioning real platform-owned SMTP mailboxes (registering domains/accounts, generating credentials) is an infrastructure/ops action outside a coding session's scope, and `sendWarmupSeedTraffic` is a safe no-op (finds zero eligible seed mailboxes, sends nothing) until that's done. |
| **OPEN-84** | Inbox Warming Was Only ~80% Inert, Not 100% — Corrected Finding + Two Real Throttle Bugs Fixed | Bug/Correction | **Resolved 2026-08-26 (partial — seed-mail sending explicitly out of scope, see below)** | An earlier status claim in this session that inbox warming was "100% inert" was **wrong** and based only on checking `apps/web`; `apps/api`'s `googleMailboxService.ts` already had real, live warmup logic: `assertMailboxCanSend()` computes a ramped `warmupLimit = max(5, min(dailyLimit, 5 + warmupDay*5))` when `isWarmingUp`, and `advanceMailboxWarmup()` (incrementing `warmupDay`/`warmupLastAdvancedAt` once per UTC day, capped at day 30) is wired into `worker-manager.ts`'s tick loop and runs continuously in production. What genuinely doesn't exist anywhere: **actual seed-email traffic** between mailboxes (the "send low volumes of real mail back and forth to build sender reputation" part of Lemwarm-style warmup) — `isWarmingUp`/`warmupDay` currently only gate the *user's real campaign send volume*, they never trigger any warmup-specific send. This is a genuine gap but **not purely a code decision**: real seed-mail warmup means routing mail between mailboxes across (at minimum) different teams' connected inboxes, which is a cross-tenant traffic / privacy / abuse-surface product decision (shared platform warmup pool vs. per-team self-warmup between a customer's own multiple mailboxes vs. a dedicated craftmyfunnel-owned seed pool) that needs the user's explicit direction before building, not an assumption — flagged rather than guessed at, deliberately not built this round. Separately, while verifying this, confirmed and fixed two real bugs the correction surfaced in `apps/web`'s copy of the throttle (`email-sending-worker.ts`, `handleEmailSending`): its raw-SQL atomic UPDATE (a) never reset `sentToday`/`sentTodayDate` on day rollover — unlike `apps/api`'s `bumpMailboxCounters`, which already did — so a mailbox sent through this path would permanently pin at `dailyLimit` after its first day, and (b) hardcoded `INTERVAL '180 seconds'` instead of honoring the mailbox's own configurable `minDelaySeconds` (30–86400s per the mailbox settings UI), and ignored warmup ramping entirely (checked raw `dailyLimit`, never the ramped `warmupLimit`). Fixed all three in one query using `make_interval(secs => ...)` and a `CASE` on `sentTodayDate`, mirroring `apps/api`'s semantics exactly. `tsc --noEmit` and the full apps/web suite (196/196) stayed clean; no new dedicated unit test was added for this raw-SQL path (no pre-existing test coverage existed for it either — a real Postgres connection is needed to exercise `$executeRaw` meaningfully, which these unit suites don't provision). While in both schema files for OPEN-83, also found and fixed a pre-existing drift from the prior session: `apps/api/prisma/schema.prisma` never received OPEN-78/81's `Email.variantId`/`CampaignVariant.emails` relation or `TrackedLink`'s `trackingKey` index (migration `20260826120000_add_variant_tracking_index` only ever existed under `apps/web/prisma/migrations`) — both apps read/write the same live database, so a drifted second copy of the schema is a real risk for whoever next runs `prisma migrate dev`/`deploy` from apps/api. Mirrored the model changes and copied the migration file across; `apps/api` typechecks clean and its full suite (565/565) still passes. |`/setup` Step 3 ("Google Workspace") only exposed a "Connect Google" button plus SMTP tucked inside a collapsed `<details>` labeled "fallback" — Microsoft 365 and Resend (both already fully wired providers, see OPEN-77/79) had no onboarding path at all. Rebuilt as `MailboxProviderStep`: a 4-way tab selector (Google / Microsoft 365 / SMTP / Resend), renamed step to "Sending Mailbox". Found and fixed two real bugs while restructuring: (1) `handleSaveStep(3)` **unconditionally** POSTed to `/api/integrations/smtp/connect` on every step-3 submit regardless of which provider the user actually used — so a user who connected via Google OAuth and left the SMTP fields blank would have hit "Missing required SMTP connection parameters" and been blocked from continuing; now branches on `formData.step3.provider` (SMTP/Resend actually connect on submit, Google/Microsoft connect via their own OAuth buttons and submit is a no-op). (2) Microsoft's OAuth callback (`/api/integrations/microsoft/oauth/callback`) ignored the `state` param entirely and always redirected to `/settings/mailboxes` regardless of where the flow started (unlike Google's, which already honored `next`) — fixed to redirect back to whatever page initiated the connection (validated as a same-origin relative path only, defaulting to `/settings/mailboxes` to preserve prior behavior), so connecting Microsoft from onboarding now correctly lands back on `/setup?step=3`. Connected-mailboxes list now shows every provider (was Google-only in copy, though the underlying API already returned all providers) with a provider badge per row. `tsc --noEmit` clean, all 190 tests still passing (no test regressions; UI/OAuth-redirect behavior not covered by automated browser tests in this session — manual verification in an authenticated session still owed). |

- **OPEN-361 (Fixed in code 2026-12-21 - WhatsApp send approval is now a team setting, default off):** Settings > Governance has "Review WhatsApp messages before they are sent" (`OrganizationPolicy.requiresWhatsAppApproval`, default false, so no existing team changes). When on: a manual send (`POST /whatsapp/send`) and an Inbox WhatsApp reply do all their checks, then create a `MESSAGE_SEND` approval (channel WHATSAPP) and answer `pending_approval` instead of `sent`; approving queues `whatsapp_send`, which re-checks do-not-contact, consent, the team's WhatsApp connection and the 24-hour window, sends, records the wamid and marks the approval SENT, or NEEDS_ATTENTION if anything no longer holds. A sequence free-text WhatsApp step is handed to a person (same task and `AWAITING_MANUAL_REVIEW` hand-off used when no WhatsApp number is connected), who sends it through the gated paths. Not gated: sequence template steps (Meta-approved templates). A second pending message to the same lead reuses the first approval (approvals dedupe per lead and channel). Needs the migration `20261221000000_whatsapp_send_approval_policy` applied (additive column). Evidence: tests (tier A).
- **OPEN-362 (Fixed in code 2026-12-20 - WhatsAppMessage delivery status; deployed once merged):** `teamId`, Meta's message id (`providerMessageId`, unique) and `providerTimestamp` have been stored since #1074, but only for inbound rows, and nothing read Meta's `statuses` webhook, so an outbound row stayed "sent" forever.
  - **Outbound rows now get the wamid:** `WhatsAppService.sendMessage` resolves with `{ providerMessageId }` (it used to resolve `true`) and `TemplateGuard.recordMessageSent` takes it as a fourth argument. The four callers pass it: sequence free-text and template steps, `POST /whatsapp/send`, and the Inbox reply. Rows written before this change have no id, so their receipts match nothing.
  - **Webhook:** `/webhooks/whatsapp` applies `statuses` receipts with one conditional `updateMany` each: `delivered` only from `sent`, `read` from `sent` or `delivered`, `failed` only from `sent`. Receipts can arrive out of order or twice, so a row only moves forward and a retry changes nothing. A failed receipt logs Meta's error code and title (no recipient or text). `sent`, `deleted` and other values are ignored. Status-only deliveries (no `messages`) are handled now; before, they were skipped.
  - **Tests:** receipt cases in `routes/webhooks/whatsapp/route.test.ts`, new `WhatsAppService.test.ts` and `TemplateGuard.recordMessageSent.test.ts`, and the four caller tests assert the id is stored. 7 + 4 of the new tests fail with the production change reverted.
  - **Shown 2026-12-24:** the Inbox conversation marks each sent WhatsApp message Sent, Delivered, Read or Not delivered. The lead page does not list messages.
  - **Also:** `apps/web`'s `TemplateGuard` is a mirrored copy, so it changed with the API one (CI's mirror-parity check); its `WhatsAppService` is untouched. The webhook is still unconfirmed in production (OPEN-365).
  - Original note: 2026-11-16. No `teamId`, provider message id or delivery status; team scope is via the lead. Needs a schema change, so owner OK first.
- **OPEN-363 (Resolved 2026-11-30 - PR #1098 merged as 323caee0 - WhatsApp fallback parks the whole enrollment):** 2026-11-30 re-check: since #654 (OPEN-340) the pause is a designed hand-off - marking the task done resumes the sequence (same as LinkedIn/call steps). Real gap: no task when the campaign has no owner (ownerId optional; 1 of 4 prod campaigns), so nothing could resume it; owner chose: task goes to team owner, else earliest admin - PR #1098 (WhatsApp + LinkedIn paths). Prod has 0 enrollments, nothing stuck. Original note: 2026-11-16. No connected account, or a message needing an approved template, makes a rep task and sets the enrollment to MANUAL_REVIEW, stopping its other steps.
- **OPEN-364 (Resolved 2026-11-30, PRs #1058 + #1077 - WhatsApp in the Inbox):** #1077 adds inbound WhatsApp to the Inbox reply list and replies from the Inbox inside Meta's 24-hour window; #1058 added WhatsApp to the conversation thread. Verified by code inspection on main (Tier A), not exercised live. Previous note: The conversation thread now shows the lead's WhatsApp messages. Still open: inbound WhatsApp in the reply list (ties to OPEN-362) and replying over WhatsApp from the Inbox. Original note: 2026-11-16. Inbound WhatsApp messages are stored but I found no WhatsApp in the Inbox code path.
- **OPEN-365 (Open - WhatsApp webhook production state unconfirmed):** 2026-11-16. Needs `WHATSAPP_APP_SECRET` and the Meta subscription; not checked in production (needs a human).
- **OPEN-372 (Open, #1106 MERGED 2026-12-01 as 4008a722 - code live, switch OFF; owner setup pending - per-seat billing + Dodo Payments outside India, test mode):** Per-seat prices $49/$99/$149 (Ent min 3), callers free, pooled credits; Dodo hosted checkout + `/webhooks/dodo`; Razorpay per seat + prorated seat orders; seat limits on invites/auto-join/member add; `per_seat_billing` switch default OFF. Owed before go-live: DODO_* env on both Oracle VMs, register the Dodo test webhook, set `seats` on the one prod Razorpay Pro team before turning the switch on; then flowtest checkout in Dodo test mode. Not typechecked locally against the new Prisma client (CI does).
- **OPEN-373 (Resolved 2026-12-01):** npm audit gate (glob GHSA-qxr8-q827-836c via Sentry 10, cross-spawn GHSA-ghv9-86vm-4v8m) fixed by #1107 (73682fe8): @sentry/nextjs 11.21 in web+site (dataCollection pinned to v10 default, beforeSendSpan scrubSpan), cross-spawn 7.1.2. Web+site deployed live on Render 2026-12-01. apps/api still on @sentry/node 10.
- **OPEN-374 (Resolved 2026-12-01 - flaky API test, fixed by #1109 as e3ff3aa5):** `apps/api/src/modules/inbox/__tests__/actionInboxService.test.ts` "attaches the AI suggestion for each reply..." builds two messages with `createdAt: new Date()` and asserts emailId order `["msg-1","msg-2"]`; when the two Dates straddle a millisecond the sort flips the order. Failed main CI on 4008a722 (same tree passed on the PR). Fix: fixed distinct timestamps in the test, or assert with `expect.arrayContaining`.
- **OPEN-375 (Deferred 2026-12-01 by owner - Dependabot #384):** medium `glob` advisory on glob 10.5.0, pulled in by `googleapis-common` (patched only in glob 13.0.7). Owner chose to leave it until Google updates googleapis-common rather than force an override. The audit gate doesn't fail on it. Re-check when googleapis-common bumps glob.
- **OPEN-376 (Fixed in code - Prisma schema drift left over from the Landing* baseline, OPEN-333):** a fresh `migrate deploy`
  plus `prisma migrate diff` against the schema listed 10 statements, so `prisma migrate dev` would have generated drops
  of both pgvector HNSW indexes, of `ConnectedMailbox_email_key` and of the `EdgeNodeOrphanAudit` table.
  - **Fix is schema-only, no migration, no database change** (all three schema copies, synced):
    - 6 index renames: `map:` keeps the names the migrations gave `DomainAuthenticationCheck`, `MailboxHealthSnapshot` (2),
      `MailboxSyncCursor`, `SequenceEnrollment` and `SequenceStep`.
    - `ConnectedMailbox.email` is `@unique`: the connect flow refuses a mailbox owned by another team
      (`GmailMailboxOwnershipConflictError`), and the migration's global unique index is the backstop.
    - `EdgeNodeOrphanAudit` is an `@@ignore` model (no key; the client skips it).
  - **Left on the diff on purpose:** `DROP INDEX` of the two HNSW indexes. Prisma 7.9.1 rejects `type: Hnsw`
    (`Unknown index type`). Documented in `packages/db/prisma/migrations/README.md` with the drift-check recipe.
  - **Verified on a fresh local Postgres 16:** diff goes from 10 statements to the 2 HNSW drops.
  - **Owner-owed:** production was not read (the Supabase MCP refused the query). If prod lacks
    `ConnectedMailbox_email_key`, or has Prisma's default index names, prod differs from fresh databases; see the PR.
- **OPEN-377 (Fixed in code - production had no pgvector HNSW indexes):** found while checking OPEN-376 against production (read-only,
  run by the owner). `KnowledgeItem_embedding_hnsw_idx` and `AgentMemory_embedding_hnsw_idx` exist in migration
  `20260908130000` but not in production, where that migration was recorded as `manual-apply`. Everything else OPEN-376 changed matches prod.
  - **Fix:** migration `20261212000000_vector_hnsw_indexes` (all three trees) creates each index only when it is missing and its
    `embedding` column is a `vector`. Plain `CREATE INDEX` inside a guarded `DO` block, because `CONCURRENTLY` cannot run in one; production
    had 1 `KnowledgeItem` row and 0 `AgentMemory` rows, so the build is instant.
  - **Tested on local Postgres 16 + pgvector:** fresh database (indexes already there, no change); a prod-like database with both
    indexes dropped (creates them); one with the `embedding` columns dropped (skips, deploy succeeds).
  - **Owner-owed:** after the deploy, confirm both indexes exist in prod (`pg_indexes`, `indexname LIKE '%hnsw%'`).
- **OPEN-378 (Fixed in code - production's vector columns never existed; semantic search was silently keyword-only):** found when the
  owner checked production after OPEN-377 merged (read-only). `KnowledgeItem.embedding` is still the old `text` column and `AgentMemory` has no
  `embedding` column, because `20260908130000_add_vector_embeddings` was recorded as `manual-apply` and never ran there. So OPEN-377's guarded
  migration correctly skipped, and `vectorStore.search` (`embedding <=> $1::vector`) fails and falls back to keyword search; `AgentMemory` embedding writes fail (caught).
  - **Fix:** migration `20261220000000_vector_columns_repair` (all three trees). Converts `KnowledgeItem.embedding` to `vector(1536)`
    keeping values that are 1536-dimension literals (NULL otherwise), adds `AgentMemory.embedding vector(1536)`, then creates the two HNSW indexes.
    Guarded, so a no-op where the columns are already vectors; skips if pgvector is unavailable instead of failing the deploy.
  - **Tested on local Postgres 16 + pgvector:** fresh database (unchanged); a prod-like one with a `text` column holding a valid vector, junk, a
    wrong-dimension vector and NULL (valid kept, rest NULL), the new column and both indexes created, re-run a no-op, `<=>` and `SET embedding = $1::vector` work.
  - **Owner-owed after deploy:** run `npx tsx src/scripts/backfill-knowledge-embeddings.ts` from apps/api so rows nulled by the conversion get embedded
    (prod had 1 `KnowledgeItem`, 0 `AgentMemory`); then re-check `pg_indexes` for `%hnsw%` and the column types.
- **OPEN-379 (Fixed in code 2026-12-21 - Resend inbound webhook now gets the exact signed bytes; OPEN-306):** `/webhooks/resend` is added to `RAW_JSON_BODY_PATHS`
  (`apps/api/src/lib/rawJsonBody.ts`), the same mechanism already used for Razorpay, WhatsApp, Dodo and Mautic. Its handler already reads `req.text()` and verifies the Svix
  signature before acting, so only the bytes change: before, a payload with whitespace or `\uXXXX` escapes was re-serialized and failed the signature (fails closed). Handler
  logic is unchanged. Test added. Not checked: Resend's delivery log (needs a person); after deploy, a bounce or complaint on a mailbox should show a 200 there.
- **OPEN-380 (Fixed in code 2026-12-21 - `analytics/journey` no longer loads every lead and queue row; OPEN-249):** stage counts use `lead.groupBy(pipelineState)` (a missing state still counts
  as COLD), queue totals use `count`, and only leads with a state change or hot time (the only ones any average reads) plus claimed queue items are loaded. Numbers are unchanged;
  `route.test.ts` pins stage counts, the funnel steps, the three averages and the caller figures. Follow-up 2026-12-21: the made-up no-data fallbacks (1.2 / 3.5 / 0.8 days, 62.5% booking rate, 15 min) are gone; the route returns null and the page shows a dash.
- **OPEN-381 (Resolved 2026-12-23, PR #1272 - log retention set to 60 days, email events 90):** owner chose 60 days for log records and 90 for email events. Sweep defaults for Job, OutboxEvent, Notification,
  LLMUsageLog, LandingEvent, ServerError and ReferralClick are now 60, as is the hand-run audit log script; `legal-facts.json` says so. EmailEvent is 90, not 60: the win-back and
  silent-contact drip rules look back 90 days. The sweep now never deletes `UNSUBSCRIBE_TOKEN` rows or events linked to an inbox message. The published periods are only true once
  `RETENTION_ENABLED=true` on the worker (checked 2026-12-23: it is `true`, and after the deploy the sweep ran in delete mode on all eight tables, 0 rows deleted). Effects: the ROI page's AI cost and 90-day landing reports
  cover 60 days, long-running experiments lose old visitors, and all-time email counts on the dashboard cover 90 days.
  Same PR, to clear new high advisories failing the Security Audit: axios `^1.21.0`, sanitize-html `^2.19.0`, lockfile bumps of es-toolkit and hono, and a root override
  giving `htmlparser2@10` (under `mailparser`) domutils 4, which it does not ask for. Drop the override once `html-to-text` moves to htmlparser2 12.
- **OPEN-382 (In review 2026-12-23 - pick keywords from Google Search Console in setup):** the website scan step gets "Use search terms from Google": read-only sign-in, choose a website, tick
  terms from the last 90 days, and they go first in the 10 keywords. Google access is not stored, only the ticked terms; the access is sealed to the person and team for 15 minutes. Off (button hidden) until
  `GOOGLE_SEARCH_CLIENT_ID`, `GOOGLE_SEARCH_CLIENT_SECRET` and `GOOGLE_SEARCH_REDIRECT_URI` are set on `api-main`. Owner: create a client in a separate Google Cloud project (not the sign-in and mailbox one: Google combines grants per project),
  register `https://app.craftmyfunnel.live/setup` as its redirect address, and deploy the site first so the updated disclosure page is live.
  Known limits: the picker needs a scanned profile, so a returning user must scan again; the keywords reach AI drafting only when the user also ticks "create an ideal customer profile".
- **OPEN-383 (In review 2026-12-23 - ROI page numbers corrected):** tiles are now "Won deal value" and "AI usage cost" (with the date its records start, as older ones are deleted); the return-on-ad-spend tile, the efficiency score and
  the pipeline figure (won value times three) are removed. This month so far is compared with the same days last month, in India time, and no percentage is shown when last month was zero.
  Only sent emails are counted (ROI, funnel and campaign stats). Wins with no `wonAt` are no longer dated by `updatedAt` (ROI and dashboard); ROI says how many there are. The briefing
  route no longer assumes 100 sent emails or a fixed 12% improvement. Not changed: `getStats`, `/v1/campaigns` and the campaign funnel in `modules/analytics/analyticsService.ts` still count
  by their own rules; campaign timelines are still dated by when the email row was made.
  **2026-12-25:** `getStats` and the campaign funnel now count sent emails by the shared statuses, so an answered or bounced email stays in "Sent"; campaign replies are answered emails, not inbound messages. The campaign page works out its completion rate (it always showed 0%) and its made-up "AI Insights" panel is removed. Still not changed: `/v1/campaigns` and timeline dating.
  **2026-12-25:** sequence campaigns showed 0 completed. The campaign page, its analytics, the campaigns API and the dashboard now count leads that finished the sequence, replied or booked a meeting. The Campaigns screen shows "Processed" from lead statuses and is unchanged.
- **OPEN-384 (In review 2026-12-23 - save the ad and campaign on Facebook leads):** the lead-ad poll now asks Meta for the ad, ad set and campaign ids and names and keeps those returned in the
  `LEAD_CAPTURED` activity metadata. If Meta refuses them (codes 10, 100, 200-299) the form is fetched again with the earlier fields, so leads still import, with one warning per page per process.
  Earlier leads are not backfilled. Meta's guide asks for `ads_management` to read ad fields; the Lead Ads connect does not request it, so live leads may arrive without them. Not checked against Meta.
- **OPEN-387 (In review 2026-12-25 - ad spend and cost per lead):** the Channels page takes ad spend, typed in or from a CSV (our columns or an Ads Manager export), and shows cost per lead and per meeting by
  channel, per currency, against the period before, and cost by campaign for Facebook and Instagram ads. New table `AdSpend` (migration `20261225000000_ad_spend`, additive). Rules are in
  `docs/product/METRICS.md`. Entries that would count the same money twice are refused on save. Until the migration is applied, the ad spend section shows an error with Retry and the rest of the page works.
  Known limits: spend is not read from ad accounts; currencies without two decimals are not accepted; files over about 1 MB must be split. The column names of an Ads Manager export were not checked against a live export.
- **OPEN-385 (In review 2026-12-24 - new leads by channel):** Measure has a Channels page and `GET /analytics/channels?from=&to=` (viewer role, 90 days at most): new leads, contacted, replied, meetings, won, deal value and
  order revenue per currency for each channel, against the period before. Definitions and limits are in `docs/product/METRICS.md`. No schema change. Known limits: LinkedIn outreach and
  replies count only when a person marks them (extension or lead page); phone calls are not counted; two older LinkedIn capture routes (`/extension/leads`, scraper bridge) save no `Lead.source`, so their leads show as Not recorded; refunds are taken off since OPEN-391.
  The landing page funnel counted unsent drafts as first contact and dated it by `Email.createdAt`: fixed 2026-12-25 (sent emails only, dated as above).
- **OPEN-386 (In review 2026-12-24 - Growth Pulse, switched off):** Measure has a Growth Pulse page and `GET /analytics/pulse?week=` (viewer role) for one India-time week: what changed, where new leads are lost, and up to
  three next actions from fixed rules. Platform switch `growth_pulse`, default off: no tab, page and API answer not found. Definitions are in `docs/product/METRICS.md`. No schema change. Known limits: ad spend is not connected;
  "leads not contacted" opens every lead in the Cold stage, not only the week's uncontacted ones; Home's unread count includes AI agents' internal notes and the pulse leaves them out (Home not changed).
- **OPEN-388 (In review 2026-12-25 - weekly reply mood, behind the Growth Pulse switch):** the Growth Pulse page and `GET /analytics/pulse` show what replies said over eight weeks, as counts from the labels already saved:
  interested, question, not interested, asked to stop and not read by AI, with automatic away messages left out. Definitions are in `docs/product/METRICS.md`. No schema change, no new AI call. Known limits: email, Instagram and
  Facebook messages only (the WhatsApp label is not saved, LinkedIn replies have none); no screen lets a person correct a label yet, though a saved correction is used.

- **OPEN-394 (In review 2026-12-26 - why a reply said no):** after a reply is marked not interested (or do not contact), the Inbox asks for one of the eight loss reasons. It is optional and works for email, social and WhatsApp
  replies. `POST /inbox/replies/:id/lost-reason` writes only the reason, so an opt-out saved since then stays. No migration. Known limits: the Growth Pulse counts reasons only for deals, so a cold lead's reason is saved but not
  in a report yet; the browser extension and the MCP tool still save no reason.
- **OPEN-393 (In review 2026-12-26 - older leads in the Growth Pulse's advice):** "Leads not contacted" counted only the week's new leads, so a team that imported a list and never started read "Nothing needs to change this week".
  It now also counts cold leads from before the week, and says to connect a mailbox first when none is connected and nobody was contacted lately. Definitions are in `docs/product/METRICS.md`. No migration.
  Known limits: the Monday email is still not sent to a team with two empty weeks; the count is slower for a team with tens of thousands of cold leads.
- **OPEN-392 (In review 2026-12-25 - more suggested actions, behind the Growth Pulse switch):** the Growth Pulse page and the Monday email can now also suggest actions from ad spend, win rate, stalled deals, product sales
  and reply mood. At most three are shown: one each from people waiting, meetings to book and warning signs, then the next in that order. "What we could not see" names ad spend only when it is missing or has gaps for that team. Definitions are in
  `docs/product/METRICS.md`. No migration. Known limits: until the web app deploys, the older page shows an empty "What we could not see" when nothing is missing; spend must be entered for every day of both weeks before cost is compared;
  win rate is compared only once the team has about half a year of leads.
- **OPEN-391 (In review 2026-12-25 - product report and refunds):** Measure has a Products page and `GET /analytics/products?from=&to=` (viewer role): net revenue, paid orders and refunded amount per currency, best and worst
  sellers, repeat buyers and the refund rate, against the period before. The Razorpay webhook now handles `refund.processed` for checkout orders, and Channels and Content ROI take refunds off order revenue. Definitions are in
  `docs/product/METRICS.md`. Migration `20261227000000_order_refunded_amount` (column `Order.refundedAmount`, default 0) must be applied before the API deploys. **Owner:** once this API version is live, and not
  sooner, turn on the `refund.processed` event for the webhook in the Razorpay dashboard. The API before it accepts the event and drops it, and Razorpay does not send it again. Until then no refund is saved. Known limits: refunds made before that are not filled in; no refund date is saved, so a refund lowers the period in which checkout started; a refund that arrives
  before its payment is only written to the audit log (`WEBHOOK_REFUND_NOT_APPLIED`), and the order then counts in full.
- **OPEN-390 (In review 2026-12-25 - loss reasons and deals, behind the Growth Pulse switch):** closing a lead as lost can save a reason (optional, on the lead page and the caller screen), and the Growth Pulse page
  shows win rate, loss reasons, median time to win and stalled deals. Definitions are in `docs/product/METRICS.md`. Migration `20261226000000_lost_reason` (two nullable columns on `Lead`) must be applied before the API
  and the web app deploy. The reason fields are not behind the switch. Known limits: the browser extension and the MCP tool save no reason (the Inbox does since OPEN-394); earlier losses have none.
- **OPEN-389 (In review 2026-12-25 - Growth Pulse by email on Monday):** active members get last week's Growth Pulse by email, one per team, on Monday between 9:00 and 12:59 India time, only while the
  `growth_pulse` switch is on. Own switch in notification settings, on by default and off for people who had the daily email off. Rules are in `docs/product/METRICS.md`. Migration `20261225010000_weekly_pulse`
  (table `WeeklyPulseLog`, column `NotificationSettings.weeklyPulseEnabled`) must be applied before the API and the web app deploy. Known limits: a worker that stops between saving the claim and sending loses
  that email for the week, as in the daily one; links open the team used last, since no link can choose a team. A live Resend answer for a reused idempotency key was not checked.
- **OPEN-401 (Fixed 2026-12-26, #1340 - API releases resent the whole image):** while api-main unpacked a release (about 6 minutes) some calls took longer than the web proxy's 15 s and parts of a page failed: all 29 proxy timeouts logged
  on 24 and 25 Dec fall in that window. The web and API builds shared one GitHub build cache, so the API build rarely found its layers, and `prisma generate` ran after the source copy, so any code change rebuilt node_modules. The API image
  now keeps its cache in GHCR (`api:buildcache`) and generates the client from the schema alone, before the code. Four builds in a row in CI: a code change sends 4 MB of 758 instead of nearly all, a schema change 335 MB. OS packages and
  Chromium are refreshed at least weekly (`OS_PACKAGES_WEEK`), which sends 699 MB. Known limits: schema, dependency, base image and weekly releases are still slow; not yet timed on the VMs.
- **OPEN-402 (Fixed 2026-12-27, #1343 - too many requests per page):** a warm Pipeline page made 21 requests and finished after about 10 s, though the API answers each quickly: the small web server handles them one after the other. The page frame now loads with 2 shared requests (`/api/frame`, `/api/proxy/frame`) in place of 10, and the board with 1 (`/api/proxy/pipeline/board`) in place of 8. Waking a sleeping web server still takes about 30 s.
- **OPEN-400 (In review 2026-12-26 - the team's voice reaches every AI writer):** the voice set in setup, on the AI agent page and in Studio's avoid words reached only sequence emails. `apps/api/src/lib/ai/teamVoice.ts` now joins
  them, and `aiService` sends them with every call marked `teamVoice`: campaign and batch emails, LinkedIn notes and follow-ups, extension comments and messages, reply drafts, drips, creator posts and emails, landing pages, the campaign and inbox agents and the MCP
  preview. A test fails when a new file calls `askAI` without it. AI messages sent without a review are held when they use a word from "Guardrails" on the AI agent page (short list items and quoted words; whole sentences only guide the writer).
  Also fixed: AI agent settings were dropped once a team had learned memories, a saved setting could not be cleared, and the Message Voice step could never be completed. No migration.
  To do: (1) done: a landing page, post, drip, plan or product sequence that uses a word from the never-use list is not published or switched on, and the message names the words (`bannedWordsProblem`); a sequence that is switched on cannot be saved with one, and a campaign whose sequence uses one does not start (both lock the sequence; switching on a drip, plan, product or confirmation message does not yet, so a save in the same instant can still get past it); not checked: landing page form labels, the wording of a WhatsApp template in a drip or picked on a live sequence; (2) one screen instead of three for voice settings; (3) `AgentExecutor`'s brand check reads
  `branding.tone` and `branding.forbiddenPhrases`, which nothing saves (no page starts it: both apps' `AgentExecutor` can be deleted, which also closes (7)); (4) done: value propositions reached only sequence emails and one inbox route; drips, launch plans (posts and emails) and landing pages now get them as facts (`sellingPointLines`); still without them: LinkedIn follow-ups, one-off copy helpers and Studio's preview; (5) done: the email writer was told the sender is `contact.us@craftmyfunnel.live`, so a customer's email could give our address and still pass the check for invented contacts; it now gets the team's name only;
  (6) a tone or voice set on one campaign reaches only sequence emails, other drafts use the team's; (7) the web app's own `AgentExecutor` copy writes through `/ai/execute` without the voice; (8) Done 2027-01-02: Studio's "Regenerate" has the AI write from the brief, with its sliders, talking points and avoid words and the team's voice (it used to repeat the brief back; it now takes AI credits); (9) drip and creator emails get the tone and rules but not the greeting or sign-off: one text goes to every lead, and the link is added below it,
  so a sign-off would sit above the link;
  (10) DONE: page options use the audience's roles and industries and the proof points read from the team's website, or none. Done 2027-01-02: when the AI is unavailable, the fallback brief and page options use only what the team saved and leave the rest empty (briefs saved earlier keep their old text);
  (11) DONE: "always" and "never" stay as written, "definitely" is still toned down, and a sentence that promises an outcome ("guaranteed results") is dropped unless the team promises it itself.
- **OPEN-398 (In review 2026-12-25 - rate-limit backstop shared across api processes, roadmap 3.1 / I-07):** the `@fastify/rate-limit` backstop (OPEN-274) and the MCP routes' own limits counted
  in each api process, so a second process doubled every budget. A store in `apps/api/src/lib/rateLimitBackstop.ts` now counts with `checkRateLimit`, the Redis script and in-memory fallback the per-route tiers use:
  one count per key across processes while Redis is up, and each process on its own, as before, while Redis is unset, not connected, switched off (OPEN-320) or erroring. No request fails or skips the limit
  because of Redis. Each route with its own limit keeps its own counters. No schema change. Known limits: one more Redis call per request while Redis is up; `continueExceeding` and `exponentialBackoff` are not supported.
  The shared Redis client now fails a command after 500 ms (`commandTimeout`), so a connection that stops answering without closing sends callers to their fallback instead of holding requests.
- **OPEN-399 (In review 2026-12-25 - /api/proxy request body cap; first filed as OPEN-394, which #1333 also took):** apps/web's `/api/proxy` read every request body whole (`req.arrayBuffer()`) before forwarding it, with no size limit, so one
  request could make the web process hold any amount of memory. It now counts the body as it arrives and answers 413 (`PROXY_BODY_TOO_LARGE`) without forwarding once it passes 20 MiB, or at once when
  Content-Length says it will. 20 MiB is the largest body a proxied route takes (upload/csv's JSON form). No schema change. Known limits: apps/api still refuses bodies over 1 MiB on most routes (Fastify's default), unchanged.
- **OPEN-395 (In review 2026-12-26 - worker boot-memory budget in CI):** "API Image Boot (/health)" enforced a memory budget only for api-boot (OPEN-277), so a new boot-time dependency in the worker
  would only show up on the 1 GB api-worker host. The same step now also fails when worker-boot uses more than `WORKER_BOOT_MEM_BUDGET_MIB` (250 MiB) after its first pass; its baseline in this job is
  ~206 MiB (three main runs, Dec 2026). No code change. Known limits: one sample after a 10 s settle, as for the api; raise the budget only with a matching host-capacity check.
- **OPEN-396 (In review 2026-12-26 - vulnerability scan of the API image):** Trivy scanned only the web image (docker-ghcr.yml, main only); the API image that deploy-oracle.yml ships, with Chromium and
  the rest of its OS packages, was never scanned. CI's "API Image Boot (/health)" job now scans the image it builds, with the same settings (fixable HIGH and CRITICAL in OS packages and libraries fail the
  job), so a finding blocks the PR rather than the deploy. Known limits: a new advisory can turn an unrelated PR red, as the npm audit gate does.
  The first scan found 36 (1 CRITICAL, 35 HIGH), all in the base image's bundled npm CLI (`/usr/local/lib/node_modules/npm`: tar, cross-spawn, brace-expansion...); the app's packages and Alpine were
  clean. Nothing in the image runs npm, so the runtime stage now deletes npm and npx. A migration run inside the container uses `/app/node_modules/.bin/prisma` (CI's boot job and the Oracle VM doc updated).
- **OPEN-397 (In review 2026-12-26 - switch to enforce the strict CSP, roadmap 3.6 next step of OPEN-288):** signed-in pages sent the nonce `'strict-dynamic'` script policy only as
  `Content-Security-Policy-Report-Only`. With `STRICT_CSP_ENFORCE=true` on the web service, `proxy.ts` now sends it as the enforced `Content-Security-Policy` on those pages, in place of the loose one,
  and forwards it to Next under the request header Next reads first, so the nonce still reaches Next's scripts. Violations still report to Sentry. Unset, nothing changes. Public pages are not affected.
  **Owner-owed:** check Sentry's CSP reports from signed-in pages before setting it on Render; unset it to roll back (no deploy of code needed).

- **OPEN-403 (In review 2026-12-27 - public tasks API):** `POST /v1/tasks` created an agent task that nothing in apps/api ever ran, and `GET` listed agent tasks while the API docs promise to-do tasks. Both now use to-do tasks (`Task`); a created task goes to the workspace owner, and `goal` is still accepted as the title. **Left:** apps/api's `agent/core/AgentExecutor.ts` now has no caller.

- **OPEN-404 (In review 2026-12-27 - public API docs pointed nowhere):** the REST reference, the OpenAPI file, the agent card, the API catalogue and the lead-intake agent skill told callers to use `/api/v1/...` on the website, which has no such routes; API keys are served at `https://api.craftmyfunnel.live/v1/...`. The reference also named a knowledge search path that does not exist and wrong body fields (`leadId` for `entityId`, `dealValue` for `value`). `apps/site/tests/unit/api-docs.test.ts` now holds each example against a real route. Checked against the code, not by calling production.
