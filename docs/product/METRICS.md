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

---

# Growth metrics

Read-only, per team. Code: `apps/api/src/modules/growth/`. New growth reports use these definitions.
The channel report and the product report are on for everyone: `GET /analytics/channels?from=&to=` and
`GET /analytics/products?from=&to=`, pages `/analytics/channels` and `/analytics/products`. The Growth Pulse is behind a switch.
Products and the Growth Pulse have their own sections below.

## Periods

- A period includes its start and not its end. It is always compared with one of equal length.
- Weeks run Monday to Sunday, India time (`DEFAULT_TIMEZONE` in `modules/inbox/localDay.ts`).
- **This week so far** is compared with the same part of last week, so the weekdays match. A range that starts on this
  week's Monday counts as this week so far.
- **Last week** is compared with the week before it.
- **Any other range** is compared with the equal length of time just before it.
- At most 90 days. The API returns both date ranges it used, and the page shows them.

## Two kinds of number

- **Happened this period:** events dated inside the period, whoever the lead is.
- **This period's new leads:** leads created in the period, and what they reached before it ended. Both periods stop at
  their own end, so their leads had the same time to get somewhere.

The channel report shows the second kind, and the Growth Pulse shows both. A report must say which it shows.

## Definitions

| Number | Rule |
|---|---|
| Lead | Dated by `Lead.createdAt` |
| Contacted | The lead has a sent email, an outbound message with status `sent`, an outbound WhatsApp message that did not fail, or LinkedIn outreach or a LinkedIn reply marked by a person, at or after the lead was created |
| Replied | The lead has an inbound message (email, LinkedIn, Instagram, Facebook or WhatsApp), an email with `repliedAt`, or a LinkedIn reply marked by a person. AI agents' internal notes are saved as inbound messages and do not count |
| Meeting | The lead has a meeting, dated by `Meeting.createdAt`, the day it was booked |
| Won | Matches `WON_WHERE` (`analyticsService.ts`), dated by `wonAt`, at or after the lead was created. With no `wonAt` it is listed as undated and left out. `updatedAt` is not a win date |
| Lost | Status or stage says lost, in either spelling, and nothing says won. Dated by `lostAt`. With no `lostAt` it is undated |
| Deal | A lead with `hotAt` set, with a meeting, or marked won. A lost lead that was none of these is in no deal number |
| Win rate | Deals won divided by deals won plus deals lost, closed in the period |
| Deal value | Sum of `Lead.value` on won leads. People type it in and it has no currency. Never called revenue |
| Order revenue | `Order.amount` less `Order.refundedAmount` on orders with status `CAPTURED`, per currency, dated by `Order.createdAt`, which is when checkout started. Currencies are never added or converted |

A lead counts once in each column, however many emails, replies, meetings or orders it has.

**Sent email.** Statuses `sent`, `delivered`, `opened`, `clicked`, `replied`, `bounced`, `complained` and `unsubscribed`
(`SENT_EMAIL_STATUSES`). Left out: `draft`, `draft_ready`, `queued` and `failed`. An email is dated by its `SENT` event, or by
`Email.createdAt` when it has none, because the row can be a draft written earlier.

**LinkedIn marks.** `LeadActivity` types `LINKEDIN_OUTREACH_DONE`, `LINKEDIN_CONTACTED` and `LINKEDIN_REPLIED` count as contacted, and
`LINKEDIN_REPLIED` as replied, dated by `createdAt`. The Home overview uses the same types. Captured profiles, accepted
invitations and opt-outs do not count.

**Refunds.** `Order.refundedAmount` is the running total of what was refunded, saved from Razorpay's `refund.processed` event
(`apps/api/routes/webhooks/razorpay/refund.ts`). It only goes up and is never more than the order's amount.

- A part refund keeps the order `CAPTURED`: it still counts as a purchase, with less revenue. A refund of the whole amount sets
  `REFUNDED`: the order is no purchase and adds no revenue.
- A refund lowers the period in which checkout started, not the period of the refund, because no refund date is saved. So the
  numbers of a past period can go down.
- Refunds made before this was saved, or before the event was switched on in Razorpay, are not taken off.
- A refund of a payment that never marked its order as paid changes no order. It is written to the audit log
  (`WEBHOOK_REFUND_NOT_APPLIED`).
- All order revenue follows this: channels, Content ROI and products.

**Order revenue by channel.** An order counts for a channel when its lead was created in the same period, even if checkout
started first: a buyer the team did not know becomes a lead when the payment arrives. Every other paid order in the period
(no lead, or a lead from another period) is one separate amount.

**Enough data.** No percentage when its bottom number is under 20 (`RATE_MINIMUM`). The page shows the counts and "Not enough
data for a rate". Percentages in the channel report are of the channel's new leads. A change always shows both numbers.

## Channels

`Lead.source` is grouped when it is read, ignoring capitals. Saved rows are not changed. The map is `growth/channels.ts`.

| Channel | `Lead.source` |
|---|---|
| Landing pages | `landing_page`, `mautic_form` |
| LinkedIn and browser extension | `chrome_extension`, `linkedin_extension`, `extension_scrape` |
| Facebook and Instagram ads | `FACEBOOK_LEADS` |
| Instagram and Facebook messages | `instagram`, `facebook`, `instagram_comment`, `facebook_comment`, `instagram_dm`, `facebook_dm` |
| NetJana | `netjana`, `netjana-intel` |
| Local business search | `osm` |
| WhatsApp | `WHATSAPP_INBOUND` |
| Checkout | `checkout` |
| Imported | `csv_import`, or empty with a `LeadDataSource` row from `CSV_IMPORT` |
| Not recorded | Empty |
| Other | Anything else |

## Ad spend

Spend is what the team enters, typed in or from a CSV (`AdSpend`). It is not read from any ad account. Code: `growth/adSpendRules.ts`,
`adSpendReport.ts`. API: `/analytics/ad-spend`. A viewer can read it; a member or above can add, import, edit and delete.

| Number | Rule |
|---|---|
| Entry | One channel, an optional campaign name, whole India days with both ends included, and an amount in the currency's smallest unit |
| Spend in a period | Each entry is spread evenly over its own time, from the start of its first day to the end of its last. The period takes its share by time, which for whole days is an even split by day. Only the final total is rounded |
| Days covered | India dates the period touches that have spend, counted once each. A range of 30 days that starts at midday touches 31 dates. Shown when it is not all of them |
| Cost per lead | Spend in the period divided by the channel's new leads in the same period, as in the channel table |
| Cost per meeting | The same spend divided by those of the new leads that have a meeting |
| Cost by campaign | Facebook and Instagram ads only, from the campaign name on the lead's first `LEAD_CAPTURED` activity, matched ignoring case and outer spaces. Leads with no campaign name are counted and shown |

- With nothing to divide by, a cost reads "Not available", never 0. With no spend before, it reads "No spend entered before".
- One line per currency, never added or converted. Every line divides by all of the channel's leads, so with two currencies
  each cost is only that currency's part. Currencies without two decimals (such as JPY) are not accepted.
- Spend can be entered for every channel except Not recorded and Other.
- **The same entry again** (channel, campaign, dates, currency) with the same amount changes nothing. A different amount replaces
  the old one, after both are shown. If the saved spend changed since it was shown, nothing is saved and it is shown again. Rows of one file with the same key are added together first.
- **Overlaps are refused**, because the money would count twice: the same campaign on other dates that overlap, or a channel total
  (no campaign name) beside any of its campaigns. If two rows of one file overlap, both are refused. Different campaigns may overlap.
- A CSV has at most 5,000 rows and about 1 MB, the most the API takes in one request. In an Ads Manager export, a row with no
  campaign name beside named ones is read as the export's total and refused.

## Products

What checkout products brought in, on `/analytics/products`. Code: `growth/productReport.ts`. API: `GET /analytics/products?from=&to=`
(viewer role, 90 days at most). Periods are the ones above. Orders are dated by `Order.createdAt`, when checkout started.

| Number | Rule |
|---|---|
| Net revenue | Order revenue as defined above, per currency, against the period before |
| Paid orders | Orders with status `CAPTURED`. One refunded in full is not a paid order |
| Refunded | Sum of `Order.refundedAmount` on orders with status `CAPTURED` or `REFUNDED` that started checkout in the period |
| Top and bottom three | Products with at least one paid order in the period, by net revenue in that currency, then by name. With six or fewer there is one list of all of them, so no product is in both |
| Products with no paid order | All other products of the team, switched off or not, in any currency. Only counted |
| Repeat buyers | Of the people with a paid order in the period, those with two or more paid orders by its end, for any product and in any currency, however old. A person is an email, without outer spaces and ignoring capitals |
| Refund rate | Orders with any refund divided by orders that were paid (`CAPTURED` or `REFUNDED`), started in the period. Needs 20 orders |

- Currencies are saved as typed and compared in capitals, so "Inr" and "INR" are one. They are never added or converted.
- Repeat buyers and the refund rate are one number for the team, not per currency, because they count people and orders and not money.
- Paid orders with no email are left out of repeat buyers, and the page gives their number.
- A currency that sold only in the period before is still shown, with nothing sold now.

## Growth Pulse

One week on one page: what changed, where leads are lost and what to do next. Behind the platform switch `growth_pulse`,
default off. API: `GET /analytics/pulse?week=YYYY-MM-DD` (viewer role). Page: `/analytics/pulse`. Counting is in
`growthPulse.ts`, wording and rules in `pulseRules.ts`. With the switch off there is no tab, Measure opens ROI, and the page and
the API answer not found.

**Week.** Any date means the Monday to Sunday week it falls in, India time. No date means the last full week. A date that is not
real or has not come yet is refused.

**Headline.** One fixed sentence, picked by conditions checked in order: nothing recorded, then new leads and meetings, then wins,
then replies, then no change. A change always shows both numbers. No AI, and it never says why something changed.

**Four numbers** happened in the week, whoever the lead is: leads created, leads that replied (each once), meetings booked
(`Meeting` rows by `createdAt`, as in the Home goal), and deals won by `wonAt`.

**Where leads are lost** follows the week's new leads only. The steps are nested: a lead that reached a later step counts for the
earlier ones too, so Contacted here can be higher than in the channel report. Percentages are of the step before. The step that
loses the most leads is marked only with 20 or more new leads.

**The usual rate** is the four weeks before the week shown, each week's leads followed only to the end of their own week, added
together. For this week so far, each earlier week is cut at the same point. Under 20 at the bottom there is no usual rate.

**Actions**, three at most, from three groups. "Usual" is the four weeks above.

| Group | Action | Shown when | Size |
|---|---|---|---|
| 1. People waiting on you | Replies waiting | Home's unread replies, over 24 hours old, without AI agents' notes | The number of unread messages |
| 1 | Stalled deals | Any deal is stalled now, as in Deals below | Their total deal value, not won yet, and how many have none. With no value on any, the number of deals |
| 2. Meetings you could still book | Leads not contacted | A new lead of the week, or a cold lead from before it, still has no contact now | The week's leads times usual meetings per contacted lead. With only older ones, how many there are |
| 2 | Biggest drop-off | Both bottoms are 20 or more, the step's rate is under 0.8 of usual, and 5 or more leads are missing | Missing leads times usual meetings per lead at that step. For the Won step, the missing leads |
| 2 | Behind on meeting goal | Home's monthly goal is behind pace | The meetings behind |
| 3. Warning signs | Win rate falling | 20 or more closed deals in the 13 weeks of Deals below and in the equal length of time before them, a win rate under 0.8 of the earlier one, and new leads at least 90% of the earlier ones | Deals fewer than at the earlier rate |
| 3 | Cost rising | For one channel and currency of Ad spend above, spend and cost per lead are both 20% or more above the week before, with 20 or more new leads that week and at least one now | What the week's leads cost above the earlier cost per lead, in that currency |
| 3 | Reply mood dropping | 20 or more replies in the week and in the one before, and an interested share under 0.8 of the one before | Interested replies fewer than at the earlier share |
| 3 | Channel falling | New leads are down 30% or more, from 20 or more the week before. Not for Not recorded or Other | The leads fewer |
| 3 | One product carries sales | In the four weeks that end with the week shown, one product brought in more than 70% of net revenue in one currency, from 10 or more paid orders in it, and the team has two or more products | That product's net revenue |

- Not contacted leaves out leads that wrote first, booked, were called or were marked as contacted by hand, are won or lost, or
  must not be contacted: opted out or bounced, on the suppression list, consent withdrawn, or rejected in the lead check.
- **Older leads not contacted** follow the same rule, for every lead in the Cold stage from before the week shown. The week's own leads
  come first: with both, the older ones are only a sentence in the reason.
- **No mailbox.** The same action says to connect one first, and opens Mailboxes, when none is connected and no lead of any age
  was contacted since four weeks before the week shown. A team that reaches people on LinkedIn, WhatsApp or the phone is not asked for one.
- Replies waiting, older leads not contacted, the missing mailbox, stalled deals and the meeting goal are about now. They are left out when the week shown is older than the last full week.
- The drop-off at Contacted is left out when leads are still not contacted, because those are the same leads.
- **Which three.** The first action of each group. A place that a group does not fill goes to the next action of group 1, then of
  group 2, then of group 3. The three are shown in group order, and inside a group in its own order.
- **Order inside a group** is the order of the table, except in group 2: actions sized in meetings come first, largest first and ties
  by key, then the others, leads not contacted before drop-off.
- Money and meetings are never converted or compared, and no two currencies are added. A size taken from a usual rate needs 20 at its bottom and at least one usual meeting.
- **Win rate falling** uses the closed deals the page shows. It needs a first lead from before the earlier weeks began, or a half-empty
  span would make new leads look up.
- **Cost rising** needs spend entered for every day of both weeks, or a gap would look like a rise. With several, the largest rise in cost per lead
  is named, ties by channel key and then currency.
- **Reply mood dropping** is left out for this week so far, which the page does not compare.
- **One product carries sales** gives its dates. When it is true in several currencies, it names the one with most paid orders. Names over 60 letters are cut.
- An action states numbers and never a cause. One that opens Channels or Products opens it on the dates the action is about.
- **One deal, or very little money.** A web page older than the API has no word for one of a new unit. So one deal is sized as "1 lead",
  a total deal value that rounds to 1 or less is sized by the number of deals, and other amounts that small read "Too early to size".
- With no action the page says "Nothing needs to change this week".

**What we could not see** names only what is true for the team (wins with no date, leads with no source, LinkedIn marks, phone
calls, unread WhatsApp messages, no meeting goal). About ad spend it can say that none is entered for the week, when the
week has new leads from Facebook and Instagram ads or the team has entered spend for other dates; that none is entered for those ads, when only other
channels have spend; or that it is entered for only some days of the two weeks,
so cost per lead is not compared, naming the channel and currency. With nothing missing, the page leaves this part out.

**Reply mood** shows what replies said, as counts, for the week shown and the seven before it (`growth/replyMood.ts`).

- It counts messages, not leads: every inbound `Message` of the team's leads on email, Instagram or Facebook, dated by
  `Message.createdAt`, when the reply reached the app. "Leads who replied" counts each lead once and has more channels, so the two differ.
- WhatsApp and LinkedIn replies are not in it, because no label is saved for them. AI agents' notes and sent messages are not replies.
- The label is a person's correction (`ReplyTracker.humanCorrection`), or the AI's label when there is none. A message with several
  label rows counts once: a corrected row wins, then the newest.
- Groups: Interested, Question, Not interested, Asked to stop (`DNC`) and Not read by AI. The last holds `UNSURE`, replies with no label
  and labels the code does not know.
- Automatic away messages (`OOO`) are not in the total or in any share. The page gives their number on its own.
- Shares are of the week's total, which includes Not read by AI, and need 20 replies. A week without replies says "No replies".
  When all of them are empty, one line says so in place of the table.
- This week so far is marked and not compared. The seven weeks before it are always whole.
- A week that ended before the team's first lead is left out, and a line under the table says so. The week the first lead came in is shown.

**Deals** shows closed deals and stalled deals (`growth/deals.ts`). Two actions use these numbers, on the page and in the email: stalled
deals and win rate falling. The headline does not.

Closed deals:

- They cover the 13 weeks that end with the week shown, or up to now for this week so far, and start no earlier than the India-time
  day of the team's first lead. The page prints the dates. For weeks from before the first lead it says so instead.
- Won and lost are counted by the day the deal closed (`wonAt`, `lostAt`). The win rate needs 20 closed deals.
- Deals marked won or lost with no date are left out, and the page gives their number, of all time, when there are any. Later activity on such a lead does not date it.
- A lead won or reopened after a loss is no longer lost, so it also leaves the count of a past week.
- `lostReason` holds one of eight fixed codes (`LOST_REASONS` in `packages/db/leadStage.ts`). It is optional, asked when a person closes
  a lead as lost or not relevant, on the caller screen for "Not Interested", and in the Inbox after a reply is marked not interested. "Other" can have a short text (`lostNote`), shown only on
  the lead. Moving a lead out of lost clears both.
- Reasons are counts, most first. "Not given" comes last and holds losses with no reason and codes the code does not know. The
  browser extension and the MCP tool save no reason.
- Median time to win runs from `Lead.createdAt` to `wonAt` and needs five wins.
- When nothing was closed, one line says so in place of the numbers.

Stalled now:

- It is about this moment, so only the last full week and this week so far show it. An older week says why it is missing.
- A deal is stalled when it is neither won, lost nor closed in another way, has been in its stage for 14 days (`pipelineStateChangedAt`, or
  `createdAt` when the stage never changed), and in those 14 days had no sent message or reply on any channel, no logged call, and no
  meeting held or booked, and has no meeting ahead.
- People you must not contact are left out, by the same rule as "leads not contacted".
- The value is `Lead.value` added up, with the number of deals that have none. It has no currency and is never added to orders.
- The five longest in their stage are listed, with a link to each.

**A team that never had a lead** sees setup steps and no numbers.

**Monday email.** The same pulse by email, for the last full week. Code: `growth/weeklyPulseService.ts` (who and when) and
`growth/pulseEmail.ts` (text). It counts nothing itself: the numbers, headline, marked step and actions are the page's, and words
that both write are in `lib/growth/pulseCopy.ts`.

- **When:** Monday, only from 9:00 to 12:59 India time. The worker's clock hours are UTC, so the tries come at about 9:30, 10:30, 11:30 and 12:30. Only while `growth_pulse` is on, read at every try.
- **Who:** active members of the team with any team role, one email per team. Not suspended people, and not people whose account
  role is Caller or CMS editor, because the app does not open this page for them.
- **Off switch:** "Weekly growth summary" in notification settings (`weeklyPulseEnabled`), on by default. It started off for people
  who had the daily email off. `emailGlobal` off stops it too.
- **Skipped teams:** one that never had a lead, and one with no new leads, replies, meetings or wins in both weeks.
- **Once:** `WeeklyPulseLog` holds one row per person, team and week, saved before sending and removed when sending fails. Every
  try uses the same Resend idempotency key, so an email whose answer was lost is not sent again.
- Replies waiting, stalled deals and the meeting goal are as of when the email was sent, and the email says so.
- The most lost step is named only when the page marks one. What we could not see, the channel table, reply mood and Deals are only on the page.
- Links open the team the person used last. With more than one team, the email names its team and says how to switch.

## Limits

- **LinkedIn depends on people marking it.** Outreach (connection requests too) and replies are read from the marks made in the
  browser extension or on the lead page. Unmarked ones are missing.
- A LinkedIn reply typed in the inbox is saved before anything is sent and with no status, so it does not count until someone marks it.
- Phone calls are not in Contacted or Replied.
- In WhatsApp, Instagram and Facebook, a new lead's own first message counts as a reply.
- **Not recorded** holds leads added by hand, through the public API, by the older CSV upload when the row has an email, and by
  the older LinkedIn capture routes, which keep their source in `enrichedData` only.
- A lead saved with no source takes the source of a landing page or lead ad form it fills in later, and counts as Imported if a
  CSV import later updates it.
- Email events are deleted after 90 days. Sends older than that are dated by when the email row was made.
- Deleted leads are gone, so past numbers can change. Orders of a deleted lead move to the separate amount.
- The landing page funnel (`/landing-agent/funnel`) counts email contact and email replies only, so its counts can differ.
- In the Growth Pulse, a sequence step done by hand and only ticked off is not seen as contact.
- "Leads not contacted" opens the leads in the Cold stage. That list also has other weeks' leads and cold leads already contacted.
- The Growth Pulse and Home can differ on unread replies: Home also counts AI agents' notes.
- Reply mood shows replies added through the public API, and email replies with no text, as Not read by AI: neither is sent for reading.
