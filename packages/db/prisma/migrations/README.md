# Migration Ownership

`packages/db/prisma/schema.prisma` is the canonical schema (2026-09-11: reconciled
onto `apps/api`'s copy, which matched production; `apps/web` and `packages/db`
were previously stale — see `node scripts/db/compare-prisma-schemas.mjs`). This
directory is kept as a full, up-to-date mirror of both apps' migration history.

Current status:

- `packages/db/prisma/schema.prisma` and `prisma/migrations/` mirror `apps/api`'s
  (the ones actually applied to the shared production DB).
- App-local schemas (`apps/web`, `apps/api`) remain in place and must stay
  byte-identical to this one — verified by `node scripts/db/compare-prisma-schemas.mjs`,
  which is a CI gate (`.github/workflows/ci.yml`).
- No app generates its Prisma Client from this package directly yet; each app
  still runs its own `prisma generate` from its own (now-synced) local schema.
- Production migrations are still applied per-app (apps/web via the
  `Web Prisma Migrate` workflow, apps/api via `docker compose run --rm api
  npx prisma migrate deploy` on the Oracle VMs, per
  `docs/deployment/oracle-vm-deployment.md`) — this package is the source you
  edit, not a new deploy target.

**Workflow for any future schema change:**

1. Edit `packages/db/prisma/schema.prisma`.
2. Add the matching migration folder here, AND copy it (same folder name) into
   both `apps/web/prisma/migrations/` and `apps/api/prisma/migrations/`.
3. Run `node scripts/db/sync-prisma-schema.mjs` to propagate the schema file to
   both apps.
4. Run `node scripts/db/compare-prisma-schemas.mjs` and confirm all three MATCH
   before committing — CI will reject a mismatch either way.

Guardrails:

- Do not use `prisma db push` against production.
- Do not run production migrations until the canonical migration plan is approved.
- Do not modify unsafe existing migrations in place.
- Do not include destructive SQL without preflight evidence, backup/audit plan, and manual approval.
- The `20260604140000_edge_runtime_pairing` migration has been rewritten to include a safe pre-constraint orphan audit/backup/delete sequence.

Future migration PRs should include:

- updated `packages/db/prisma/schema.prisma`
- reviewed migration SQL under this directory
- migration manifest evidence
- read-only schema verifier output
- explicit note that app-local schema drift has been checked (`node scripts/db/compare-prisma-schemas.mjs`)

## Drift check, and what stays on it on purpose

Build a fresh, disposable Postgres database (pgvector installed), then diff it against the schema. Run from `apps/api`
(`apps/web` works the same):

```
cd apps/api
export DATABASE_URL=postgresql://postgres@127.0.0.1:5432/drift_check DIRECT_URL=$DATABASE_URL
npx prisma migrate deploy --config prisma/prisma.config.ts --schema prisma/schema.prisma
npx prisma migrate diff --config prisma/prisma.config.ts --from-config-datasource --to-schema prisma/schema.prisma --script
```

Never point it at a real database: `migrate deploy` writes.

The output must be empty except for these two lines. Prisma cannot declare a pgvector HNSW index, so it lists
them as drops. **Never apply them**: vector search would fall back to a sequential scan.

```
DROP INDEX "AgentMemory_embedding_hnsw_idx";
DROP INDEX "KnowledgeItem_embedding_hnsw_idx";
```

Plain `prisma migrate dev` generates a migration and applies it in one go, so use `--create-only`, delete those two
lines from the new `migration.sql`, then run `prisma migrate dev` again to apply it.

Both indexes come from `20260908130000_add_vector_embeddings`. Production recorded that migration as `manual-apply` and lacked them, so `20261212000000_vector_hnsw_indexes` tried to create them; it skipped because production's vector columns were missing too, which `20261220000000_vector_columns_repair` fixes along with the indexes. Anything else in the diff is real drift: fix the
schema, or add a guarded migration.

Kept out of the diff by the schema, not by an exception:

- Six indexes carry the names their migrations gave them (`map:` on the `@@unique`/`@@index`), not Prisma's defaults.
- `ConnectedMailbox.email` is `@unique`, matching `ConnectedMailbox_email_key` (a mailbox belongs to one team).
- `EdgeNodeOrphanAudit` is an `@@ignore` model: a one-off quarantine table the client never reads.
