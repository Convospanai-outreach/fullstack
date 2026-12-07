---
title: "Frequently Asked Questions"
description: "Comprehensive platform guide. Truth stated flat for B2B operators running governed outbound pipelines."
---

### Do I need to be technical?
No. You need judgment.

The machine does the typing. You do the deciding.

### Will automation make my outreach feel robotic?
Robotic outreach fails because nobody approved it.

AI-written messages wait for a human "yes" by default. That is the point of governed.

### Is this just another tool to learn?
Tools ask you to learn them.

CraftMyFunnel asks you what you want, then gets out of your way.

### Why not let AI send everything autonomously?
Autonomous outreach burns sending domains and kills credibility.

Signals disappear. Follow-ups stall. Deals die between unreviewed messages. So AI-written messages wait for a manager by default, which protects deal quality. Admins can turn this off for their workspace.

### How does the Human-in-the-Loop approval queue work?
By default, AI-written drafts wait in a single review queue.

You approve, edit, or reject. An approved draft is queued and sent, using the text you approved. Messages you write yourself are sent without a per-message approval.

### Can reps edit AI drafts before sending?
Yes. Every word is editable.

Reps change the subject or message in the review queue, then approve. The edited text is what gets sent.

### How does CraftMyFunnel generate personalized drafts?
Contextual multi-model synthesis.

The AI engine analyzes the prospect's role, company industry, and recent activity signals against your campaign playbook. It drafts a short, focused message grounded in why you are reaching out today.

### What happens when a draft is rejected?
The draft is discarded and the lead is marked rejected or deferred.

No email is sent. No credit is wasted on dispatch. You decide whether to re-queue the lead with a different angle or archive it.

### What buyer signals does NetJana track?
Live market intent.

NetJana monitors hiring surges, office expansions, leadership appointments, and commercial permit filings. Your team works accounts actively in market instead of cold, stale lists.

### How does LinkedIn contact ingestion work?
Through our Chrome extension and CSV imports.

The extension saves visible details from a LinkedIn profile you open, into your shared funnel. It does not send anything.

### Can we upload existing CSV prospect lists?
Yes. Clean ingestion in seconds.

Upload CSV files with custom column mapping. The system deduplicates contacts, normalizes fields, and prepares review-ready drafts according to your selected playbook.

### Which outreach channels are live today?
Google Workspace and Gmail accounts via secure OAuth. Custom SMTP/IMAP connections are also supported.

Multi-channel LinkedIn messaging, WhatsApp touchpoints, and voice tasks are staged in Phase 2 workflows.

### What is the Human Layer and how do caller tasks work?
The deals digital channels cannot close, your people do.

When an email sequence stalls or a high-value account engages, CraftMyFunnel surfaces a stage-specific caller task with talking points and historical touchpoint context.

### How does inbound reply detection work?
From the mailbox you connect.

When a prospect replies, the platform records it against the lead, updates the lead's status, and stops that lead's remaining sequence steps.

### How does CraftMyFunnel protect sending domain health?
With these guardrails:
1. **RFC 5322 Message-ID Threading**: Synchronizes exact wire headers post-send for accurate reply matching.
2. **RFC 8058 One-Click Unsubscribe**: Embeds compliant headers so recipients opt out without marking spam.
3. **Bounce and complaint guard**: Optional and off by default. It can pause a mailbox that hits delivery trouble.
4. **Daily mailbox limits**: Caps how many emails a mailbox sends each day.

### What does the application encrypt?
The credentials you connect.

Access to your mailbox, WhatsApp and other connected accounts is encrypted before it is stored.

### What is the Transactional Outbox pattern?
A way to keep follow-up events from getting lost.

For several follow-up events, the change and its OutboxEvent record commit in one database transaction. Background workers pick the events up and use idempotency keys so a retry does not repeat work already done.

### How is multi-tenant data isolated?
By workspace.

Requests are scoped to a workspace on the server and checked against your membership before data is read or changed.

### How do credits and monthly quotas work?
Transparent pay-for-what-you-use budgeting.

Workspaces receive monthly credit allocations for lead enrichment, AI draft generation, and sequence processing. Requests estimate credits upfront and settle actual usage upon execution.

### Can admins set per-user credit caps?
Yes. Strict budget controls.

Admins configure monthly credit allowances per team member to prevent accidental overages. When a quota is reached, new generations pause until replenished.

### What are Vertical Outbound Playbooks?
Pre-calibrated sequence blueprints engineered for specific B2B service sectors: facility management, physical security, staffing, corporate L&D, consulting, and managed IT.

They embed proven stage cadences, qualification criteria, and messaging angles so operators launch in minutes.

### Who is CraftMyFunnel built for?
Operators running real B2B service teams.

If you blast 50,000 spam emails a day to sell cheap software, look elsewhere. If you sell high-value contracts, manage client trust, and need governed pipeline control, welcome.
