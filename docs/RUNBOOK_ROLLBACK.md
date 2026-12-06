# Production Rollback Runbook

How to undo a bad release. Written against the live setup (checked against the workflows and compose files on 2026-12-05):

| Part | Runs on | Released by |
| --- | --- | --- |
| API (`api-main`) | Oracle VM, Docker, image `ghcr.io/convospanai-outreach/fullstack/api:sha-<7 chars>` | `.github/workflows/deploy-oracle.yml`, on every merge to `main` that changes API code |
| Worker (`api-worker`) | Second Oracle VM, same image, different command | same workflow |
| Web (`apps/web`) | Render | `.github/workflows/deploy-render.yml`, every 6 hours when web files changed |
| Database | Supabase | `prisma migrate deploy`, run by the Oracle deploy before the containers |

## 1. Pick the fastest fix

Work down the list and stop at the first one that applies.

1. **A feature misbehaves and has a switch**: turn it off (section 2). Takes effect without a deploy.
2. **The API image is bad**: put the previous image back on the hosts (section 3). About a minute.
3. **The web app is bad**: roll back in Render (section 4).
4. **Whatever you did in 2 or 3 must stay**: revert the commit on `main` (section 5), or the next release brings the bad code back.

Check the health page first, so you know what "fixed" looks like:

```bash
curl -s https://api.craftmyfunnel.live/health
```

Healthy means the body says `"status":"healthy"`. The page can answer `200` with `"status":"degraded"`, so the status code alone is not enough. A deploy or restart makes it fail for roughly 30 to 40 seconds, which is not an outage by itself.

## 2. Turn a feature off

Super admin page, **Features** tab. A switch there is stored as a row in the `FeatureFlag` table and wins over the code default. Setting a flag back to "default" removes the row.

- Flags read through `FeatureFlagService` are cached in Redis for 5 minutes per team, and the switch does not clear that cache, so allow up to 5 minutes.
- Switches the code reads straight from the table (for example the per-seat switch) apply on the next request.
- The Redis switch (`system_redis`) is on the super admin **Health** tab, not Features. Each API process re-reads it every 30 seconds.
- The old advice to run `redis-cli SET ff:global:...` does not work: keys are `ff:<teamId>:<flag>`, and the table is the source of truth.

## 3. Roll the API back (both hosts)

Rollback is manual on the hosts. The deploy workflow rolls back by itself only when a new image fails its health check; it never goes back to an older commit on request.

**a. Find the tag to return to.** On each host:

```bash
docker inspect --format '{{.Config.Image}}' api-main      # on the API host
docker inspect --format '{{.Config.Image}}' api-worker    # on the worker host
```

That is the image running now, for example `...:sha-fda709e`. The tag you want is `sha-` plus the first 7 characters of the last good commit on `main` (`git log --oneline origin/main`). Use a commit that changed the API, or the image will not exist.

**b. Put it on each host.** SSH in, then:

```bash
cd /opt/fullstack
IMAGE_TAG=sha-xxxxxxx docker compose pull
IMAGE_TAG=sha-xxxxxxx docker compose up -d
```

Each host has its own plain `docker-compose.yml` with one service (`deploy/oracle/` holds reference copies). Leave out `IMAGE_TAG` and it falls back to `latest`, which is the newest build, not the one you want.

**c. Check it.**

On the API host:

```bash
docker inspect --format '{{.Config.Image}} {{.State.Status}}' api-main
docker inspect --format '{{.State.Health.Status}}' api-main   # wait for "healthy"
docker logs --tail 100 api-main
```

On the worker host:

```bash
docker inspect --format '{{.Config.Image}} {{.State.Status}}' api-worker
docker logs --tail 100 api-worker
```

Both must show the same tag. The worker has no health check: it should say `running`, and its logs should show jobs being picked up.

**Do both hosts.** The API and the worker run the same image and share a database and queues, so leaving one on the new version mixes two versions.

**What stops this sticking:** the next merge to `main` deploys its own image over yours. That is intended, which is why a rollback should be followed by a revert (section 5) or a freeze on merging until the fix lands.

## 4. Roll the web app back

Render dashboard, service `craftmyfunnel-web`, deploys list, roll back to the last good deploy. Auto-deploy is off for this service, so nothing redeploys on its own except the 6-hourly workflow.

That workflow remembers the last commit it deployed in the git tag `render-deployed` and deploys again only when web files changed after it. After a dashboard rollback the tag still points at the bad commit, so:

- The next change to web files deploys the whole of `main`, bad commit included, unless it has been reverted (section 5).
- To redeploy deliberately, run the workflow by hand: `gh workflow run deploy-render.yml --ref main -f force=true`.

## 5. Make it permanent: revert on `main`

```bash
git revert <bad-commit-sha>        # use -m 1 when it is a merge commit
```

Open a PR with the revert and merge it once CI is green. That puts the old code through the normal release path for all three parts: the API deploys, the web changes in the next 6-hourly run, and the history says what happened.

Before merging, check what else is queued: two merges close together can make the deploys finish out of order. The deploy workflow now leaves a host alone when it already runs a newer image, so a green run may only print "Not deploying". Read each run's log before you say what is live.

If a deploy run was cancelled and the newest commit never shipped, start it by hand:

```bash
gh workflow run deploy-oracle.yml --ref main
```

A manual run always deploys the current head of `main`.

## 6. Database

Migrations are additive by rule (no drops, renames or deletes), so an older image normally keeps working against a newer schema. Not always: a new constraint or unique index can make the older code's writes fail. If errors after a rollback mention a constraint, a missing value or a unique violation, the schema change is the cause. Do **not** try to reverse a migration to roll back code; fix forward or ask the owner.

The deploy scans the migrations added by the commit being deployed for destructive statements and refuses to run one unless the person starting the run ticks `force_destructive_migration`. The scan looks only at that commit, while `prisma migrate deploy` applies every migration still pending, so a migration blocked earlier is applied by the next deploy unless someone has dealt with it. Check for pending migrations before starting any deploy after a blocked one. If a release did use that override, stop and decide with the owner before rolling back: the old image may need the column or table that was removed, and there is no automatic way back. Restoring data is a Supabase backup operation, not a code rollback.

Prisma has no "migrate down". To check what has been applied:

```bash
cd apps/api && npx prisma migrate status --config prisma/prisma.config.ts --schema prisma/schema.prisma
```

Run it with the production `DATABASE_URL` only when you have to. Read-only checks first.

## 7. After the rollback

1. Health is `200` and both containers show the tag you expect (section 3c).
2. Walk through the Basic App, Auth and Lead Journey sections of `docs/PRODUCTION_SMOKE_TESTS.md`.
3. Look at Sentry and the super admin Server errors tab for new errors after the time of the rollback.
4. Write down in `OPEN_ITEMS.md`: what broke, the commit, what you rolled back, and what has to happen before it can ship again.

## Not covered here

- Image retention in the container registry is not documented. If `docker compose pull` says the tag was not found, the image is gone: rebuild by reverting on `main` (section 5).
- The host addresses and SSH details are secrets held in GitHub and with the owner. They are not in this repository.

**Last updated**: 2026-12-05
**Custodian**: Platform Engineering
