# Gmail reply detection: live test results

Copy this file to `gmail-reply-live-test-<date>.md` and fill it in. This repository is public: record lead and
message ids only, never email addresses or message text. Steps: `docs/runbooks/GMAIL_REPLY_LIVE_TEST.md`.

- Date:
- Run by:
- Environment (must be staging):
- Sending method (Resend, SMTP or Gmail; one copy of this file per method):
- Deployed commit:

| Check | A. Normal | B. Out of office | C. Opt-out | D. Quote stripped |
|---|---|---|---|---|
| Lead id | | | | |
| Send recorded with Message-ID | | | | |
| Push created an INBOX_SYNC job (by hand) | | | | |
| History sync ran (Gmail) / Inbox sync ran (SMTP) / Reply capture configured (Resend) | | | | |
| Reply stored | | | | |
| REPLY_RECEIVED event stored | | | | |
| Matched to the sent email | | | | |
| In-Reply-To / References match (by hand) | | | | |
| Reply body stored | | | | |
| Sequence stops | | | | |
| Reply classified | | | | |
| Opt-out sets DNC (C) / not opted out (A, B, D) | | | | |

## Script output

## Failures and follow-ups

## Verdict on OPEN-05
