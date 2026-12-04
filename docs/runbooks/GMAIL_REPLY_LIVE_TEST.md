# Reply detection: live test for Gmail, Resend and SMTP (staging only)

Closes OPEN-05 in `docs/SYSTEM_READINESS_ASSESSMENT.md` once a recorded run passes. Record results in a copy of
`docs/evidence/gmail-reply-live-test-template.md`. Do not run this against production or real leads.

## Run it once per sending method

Run cases A to D for each method you use. The script reads which one sent the email. **Resend first.**
The preconditions and steps 2-3 below are written for Gmail; these replace them for the other two.

| | Resend | SMTP / IMAP |
|---|---|---|
| Needs | A verified receiving subdomain with Resend's MX record, saved on the mailbox as the inbound domain; a Resend webhook for `email.received` pointing at `<staging API URL>/webhooks/resend`; its signing secret saved on the mailbox | IMAP host and password saved on the mailbox; the worker running |
| Without it | Replies go to the sending address and are never seen: no opt-out, and the sequence keeps sending | Replies are never read |
| Reply arrives | The reply's To is `reply+<trackingId>@<inbound domain>` | In the mailbox inbox |
| Pickup check | Resend dashboard: the webhook delivery returned 200. A 500 means the body could not be fetched and Resend will retry | Worker log: no `[ImapReplySync]` error |
| Matched by | The tracking id in the reply address | `In-Reply-To` / `References` against `Email.providerId` |

## Preconditions (Gmail)

| # | Check | Value |
|---|---|---|
| 1 | Staging API, worker and database, with this fix deployed | [OWNER TO FILL] |
| 2 | Sending mailbox (Google Workspace), connected in the staging app, status `CONNECTED` | [OWNER TO FILL] |
| 3 | Recipient test mailbox that you own. One test lead per case, so cases do not affect each other | [OWNER TO FILL] |
| 4 | Pub/Sub topic, set as `GOOGLE_PUBSUB_TOPIC_NAME`; Gmail's push service account may publish to it | [OWNER TO FILL] |
| 5 | Push subscription to `<staging API URL>/integrations/google/pubsub` with OIDC authentication on | [OWNER TO FILL] |
| 6 | `GMAIL_PUBSUB_AUDIENCE` and `GMAIL_PUBSUB_SERVICE_ACCOUNT` match the subscription's audience and service account | [OWNER TO FILL] |
| 7 | Gmail watch active: the mailbox metadata `gmailWatchExpirationAt` is in the future | |
| 8 | `JEV_API_KEY` set, so replies that are not clear-cut can be classified | |
| 9 | A sequence with a second email step due soon after the first, so you can see that it does not send | |

The worker also polls due mailboxes, so a reply can be picked up even if push is broken. Step 3 checks push on
its own.

## Cases

Use a fresh lead each time and note the time before sending.

| Case | `--expect` | Reply to send from the recipient mailbox |
|---|---|---|
| A. Normal reply | `normal` | "Sounds good, can you send some times?" with the quoted thread left in |
| B. Out of office | `ooo` | Turn on Gmail's vacation responder (subject "Out of office") **before** step 1 |
| C. Opt-out | `optout` | "Please stop emailing me." |
| D. Quoted thread stripped | `stripped` | Delete all quoted text, then reply "Can you tell me more about pricing?" |

## Steps and expected results

For case B, Gmail may not auto-answer every message. If no auto-reply arrives, reply by hand with the subject
"Out of office". If it arrives but the script shows "Reply stored: MISSING", check its `In-Reply-To` in "Show original"
before treating it as a code bug.

1. Enrol the lead and let the first step send. **Expected:** an `Email` row with `deliveryProvider = GMAIL_API`,
   `providerId` holding the Message-ID (`<...@...>`) and a `threadId`.
2. Send the case's reply. **Expected:** it appears in the sending mailbox's inbox in the same thread.
3. Check push (by hand). **Expected:** an `INBOX_SYNC` job whose `idempotencyKey` starts
   `gmail-history:<mailboxId>:`, created after the reply:
   `SELECT status, "createdAt", "idempotencyKey" FROM "Job" WHERE type = 'INBOX_SYNC' ORDER BY "createdAt" DESC LIMIT 5;`
4. Wait two minutes, then run:

   ```
   DATABASE_URL=<staging> npx tsx scripts/gmail-reply-smoke.ts --lead <leadId> --since <ISO time> --expect <case>
   ```

   In PowerShell:

   ```
   $env:DATABASE_URL='<staging>'; npx tsx scripts/gmail-reply-smoke.ts --lead <leadId> --since <ISO time> --expect <case>
   ```

   **Expected hops:** history sync ran; reply stored; `REPLY_RECEIVED` event stored; matched to the sent email;
   reply body stored; reply classified; opt-out sets DNC (case C) or lead not opted out (A, B, D).
5. Check the headers by hand. In Gmail, open the reply, choose "Show original", and compare `In-Reply-To` /
   `References` with `Email.providerId`. The database does not keep the inbound headers, and Gmail replies are also
   matched by thread ID, so a pass in step 4 does not prove header matching.
6. After the second step's due time, run the script again. **Expected:** "Sequence stops" is PASS (enrollment
   exited) and nothing was sent.

The script exits 1 when any hop is not PASS.

## Known limits (from reading the code, not from a live run)

- An out-of-office reply is treated as a reply: the lead's status becomes `REPLIED` and the sequence stops.
- Auto-replies are recognised from subject and body wording. The `Auto-Submitted` header is not read.
- A later reply from a lead already marked `DNC` sets the status back to `REPLIED`. The suppression entry stays.
- A sequence exits when its next step comes due, not the moment the reply arrives.
- Opting out does not change the lead's pipeline stage.
