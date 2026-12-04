# MCP on production: check, switch off, switch on

For the owner to run. Commands are for the `api-main` VM unless a step says otherwise. Setup details are in [MCP_INTEGRATION.md](../MCP_INTEGRATION.md); what has been tested is in [MCP_VERIFICATION.md](../MCP_VERIFICATION.md).

**As checked on 2026-12-04, MCP is already ON in production** (API and web). Start at step 0. Use "Switch it on" only after it has been off.

## 0. Is it on?

From any machine (PowerShell: use `curl.exe`, not `curl`). None of these needs a credential or changes anything.

```bash
curl -i https://api.craftmyfunnel.live/.well-known/oauth-protected-resource/mcp
curl -i -X POST https://app.craftmyfunnel.live/api/mcp/execute
curl -i https://api.craftmyfunnel.live/health
```

| Request | On | Off |
| --- | --- | --- |
| API discovery | 200 with the resource JSON | 404 |
| Web relay, unsigned | 401 `{"error":"MCP delegation rejected"}` | 404 `{"error":"Not found"}` |
| API health | 200 | 200 (a failure here is not an MCP flag question) |

The web service is on a plan that sleeps; allow a minute for the first answer.

## Switch it off (fast)

1. **API first.** This alone removes `/mcp`, sign-in, token and approval routes. The container restarts, so requests drop for a short time.

   ```bash
   cd /opt/fullstack
   cp .env ".env.bak.$(date +%F-%H%M)"
   sed -i 's/^MCP_ENABLED=.*/MCP_ENABLED=false/' .env
   export IMAGE_TAG=$(docker inspect --format='{{.Config.Image}}' api-main | awk -F: '{print $NF}')
   docker compose up -d
   curl -fsS http://localhost:3001/health
   ```

2. **Then web.** In Render, service `craftmyfunnel-web` → Environment → set `MCP_ENABLED=false`, then choose **Save and deploy** from the save menu: it redeploys the existing build with the new value. **Save, rebuild, and deploy** would also publish the web changes on `main` that are not live yet.
3. Repeat step 0. Both rows must show "Off".

What switching off does not do:

- Connections are not deleted. They work again if the flag is turned back on before they expire (30 days).
- A change approved but not yet run stops being runnable 10 minutes after it was requested.
- The cleanup job only runs while MCP is on, so stored review requests are not removed after seven days while it is off, and an action left `RUNNING` stays that way. If it stays off for more than a week, run what the job would have run: `DELETE FROM "McpToolAction" WHERE "retainUntil" <= now();`

**Only if you suspect a stolen token or a misbehaving client:** also revoke every connection. This cannot be undone; every user has to connect again. Run in the Supabase SQL editor:

```sql
UPDATE "McpOAuthGrant"
SET "revokedAt" = now(), "accessTokenHash" = NULL, "refreshTokenHash" = NULL
WHERE "revokedAt" IS NULL;
```

For one user or one connection, no SQL is needed: the user disconnects in **Settings → Agent connections**, or "Sign out everywhere" in the superadmin panel ends all of that user's connections.

## Switch it on

### Before

1. Migrations. Expect three rows, each with a `finished_at`:

   ```sql
   SELECT migration_name, finished_at FROM "_prisma_migrations"
   WHERE migration_name IN ('20261104120000_inbound_mcp_oauth', '20261105130000_mcp_reviewed_actions', '20261203000000_mcp_share_lead_details');
   ```

2. Web is deployed from a commit whose MCP code matches the API's. The relay rejects fields it does not know, and web does not deploy on merge:

   ```bash
   git diff --stat <web-deployed-commit> origin/main -- apps/web/src/app/api/mcp apps/web/src/lib/mcpReads.ts apps/web/src/lib/mcpAdmission.ts apps/api/src/mcp ':!*.test.ts'
   ```

3. **Check the values before the flag. With `MCP_ENABLED=true`, one bad value stops the whole API from starting, not only MCP.**

   ```bash
   cd /opt/fullstack
   grep -E '^MCP_(ENABLED|PUBLIC_URL|WEB_ORIGIN|WEB_INTERNAL_ORIGIN)=' .env
   val() { sed -n "s/^$1=//p" .env | tail -1 | tr -d "\"'\r\n"; }   # the value without quotes
   echo "relay secret length: $(val MCP_RELAY_SECRET | wc -c)"
   [ "$(val MCP_RELAY_SECRET)" = "$(val NEXTAUTH_SECRET)" ] && echo "SAME AS NEXTAUTH_SECRET - stop" || echo "secrets differ - ok"
   ```

   | Value | Must be |
   | --- | --- |
   | `MCP_PUBLIC_URL` | `https://api.craftmyfunnel.live/mcp`, identical on API and web |
   | `MCP_WEB_ORIGIN` (API) | `https://app.craftmyfunnel.live`, no path |
   | `MCP_RELAY_SECRET` | 32 characters or more, not `NEXTAUTH_SECRET`, identical on API and web |

### Switch

1. Web first: set `MCP_ENABLED=true` in Render and choose **Save and deploy**. It only accepts calls the API has signed, so nothing is reachable yet. If the web code is behind (check 2 above), deploy `main` first.
2. Then the API:

   ```bash
   cd /opt/fullstack
   cp .env ".env.bak.$(date +%F-%H%M)"
   grep -q '^MCP_ENABLED=' .env && sed -i 's/^MCP_ENABLED=.*/MCP_ENABLED=true/' .env || printf '\nMCP_ENABLED=true\n' >> .env
   export IMAGE_TAG=$(docker inspect --format='{{.Config.Image}}' api-main | awk -F: '{print $NF}')
   docker compose up -d
   sleep 30; curl -fsS http://localhost:3001/health
   ```

   If health fails, read `docker logs --tail 50 api-main`, set the flag back to `false` and run `docker compose up -d` again.

The worker VM does not serve MCP and needs no change.

### Check it worked

1. Step 0: both rows show "On".
2. An unauthenticated tool call is refused with 401:

   ```bash
   curl -i -X POST https://api.craftmyfunnel.live/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_campaigns","arguments":{}}}'
   ```

3. With your own connected client, in a test workspace:
   - Ask it to list campaigns. This goes through the web relay; "delegation rejected" means the two services disagree on the secret or URL, or web was still waking up.
   - Ask it to create a task titled `MCP check`. Expect a review link and no task yet.
   - Approve in the browser, then ask the client to repeat. Expect exactly one task. Delete it afterwards.
4. The audit trail shows request, approval and completion, with no arguments:

   ```sql
   SELECT "createdAt", action, details FROM "AuditLog" WHERE action LIKE 'MCP\_%' ORDER BY "createdAt" DESC LIMIT 10;
   ```

## Gates

State on 2026-12-04. "Done earlier" means recorded in MCP_VERIFICATION.md and not repeated since.

| Gate | State | Evidence |
| --- | --- | --- |
| Additive migrations (three) | Done | No `DROP`, `RENAME`, `DELETE` or `UPDATE` statements in them. [Deploy run 47384817284](https://github.com/Convospanai-outreach/fullstack/actions/runs/47384817284): "132 migrations found", "No pending migrations to apply". `20261203000000_mcp_share_lead_details` is missing from the list in MCP_INTEGRATION.md. |
| API release | Done | Same run deployed `api-main`; discovery answers 200. |
| Web release | Done | Render `craftmyfunnel-web` is live on `d6ad1bfb`; no MCP file differs from `main` at `93a0eaee`. |
| HTTPS discovery, 401 without a token | Done | Step 0 probes and the unauthenticated tool call, 2026-12-04. |
| OAuth: registration, PKCE, code replay, refresh reuse, revocation | Done earlier | Production, 2026-11-10 and 2026-11-13. |
| Claude connection | Done earlier | Production, 2026-11-08 and 2026-11-10. |
| ChatGPT connection | Done earlier | Production, 2026-11-08 (one read, one approved change). |
| Target-branch CI | Done | [CI run on `main` at `93a0eaee`](https://github.com/Convospanai-outreach/fullstack/actions/runs/47391150370). |
| Approval rules against two API processes and a real database | Done | `apps/api/src/mcp/approval.db.test.ts`: 10 passed on 2026-12-04 against a disposable local Postgres, and it runs in the CI job "API Strict Typecheck (apps/api)". Without such a database it reports skipped, not failed, so read the log. It drives an API-owned tool (`create_task`); the web relay path is covered by the web route tests and the production runs above. |
| `create_campaign`, `update_campaign_details` in production | Open | Not run: the test workspace had no saved ICP. |
| Stale-session consent, suspended user, viewer role, another workspace's ids, in production | Open | Not run in production. The local smoke covers another workspace's ids and a role demotion. |
| Web service stays awake | Unknown | An external 5-minute monitor was set up on 2026-11-09; its current state was not checked. A deploy or restart still gives one slow first call against a 30-second relay window. |
| Cause of the one-off consent timeout (2026-11-05) | Unknown | See MCP_VERIFICATION.md. |

## Go or no-go

**Go (keep it on)** for the tools already run in production. Nothing found on 2026-12-04 calls for switching it off.

Before telling more customers about it:

- [ ] Run `create_campaign` and `update_campaign_details` once in a test workspace with an ICP.
- [ ] Run the four production checks listed as open above.
- [ ] Confirm the keep-awake monitor is still running, or move `craftmyfunnel-web` to a plan that does not sleep.
- [ ] Re-run the Claude and ChatGPT connection once on the current release.

**No-go (switch off, or do not switch on)** if any of these is true:

- A step 0 row disagrees with the other (one service on, one off).
- The web service's MCP files differ from the API's.
- A change runs without a browser approval, or runs twice.
- Audit rows contain arguments, lead data or prompts.
