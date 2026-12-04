# Signal metrics

Read-only, per team. Behind the `moat_metrics` switch (default off). Code:
`apps/api/src/modules/analytics/moatMetrics.ts`. Months are UTC calendar months.

A **signal** is a `ShadowSignal` row linked to a lead (`leadId`).

## Time from signal to approved follow-up

- Start: the lead's earliest signal.
- End: `reviewedAt` on the lead's first `MESSAGE_SEND` approval, on any channel, that was created after that signal
  and was approved (status `APPROVED`, `EXECUTING` or `SENT`).
- Reported as median and 75th percentile, per month of the signal, and per month and campaign.
- Campaign is the lead's current campaign.

## Share of leads traceable to a campaign signal

Leads created in the month that have a signal **and** a campaign, divided by all leads created in the month.
`ShadowSignal` has no campaign column, so the campaign comes from the lead.

## Excluded, and why

- **Leads without a signal** (manual, imported): no start time for the first metric. They stay in the share's total.
- **Deleted leads:** the row is gone, so past months can change after a deletion.
- **Approvals that ended `NEEDS_ATTENTION`:** the status does not show whether a person approved them first.
- **Teams with message approval off:** they have no approvals, so the first metric reads "not enough data".
- **Test teams:** the database does not mark them. Leave them out by hand when reading the script's output.

## Limits

- A lead moved between campaigns counts under its current one.
- A lead created by hand from a signal counts as traceable.
- With no samples the value is empty ("not enough data"), never 0.
