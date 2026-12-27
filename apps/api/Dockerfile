# syntax=docker/dockerfile:1.7
# Dependencies stage (workspace-aware install for monorepo)
FROM node:22-alpine AS deps
WORKDIR /repo

# Puppeteer's bundled Chromium is glibc-linked and won't run on Alpine's musl libc;
# skip its download here and use the apk-installed chromium in the runtime stage instead.
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
# Only the package.json files: a change to the shared code must not reinstall everything.
COPY packages/db/package.json ./packages/db/package.json
COPY packages/ui/package.json ./packages/ui/package.json

# Production dependencies only. devDependencies (vitest, coverage, @types/*,
# pino-pretty) are never loaded under NODE_ENV=production.
RUN sh -c 'for attempt in 1 2 3; do \
      npm ci --workspace apps/api --include-workspace-root --omit=dev --no-audit --no-fund --legacy-peer-deps --prefer-offline --fetch-retries=5 --fetch-retry-maxtimeout=120000 && exit 0; \
      echo "npm ci failed on attempt ${attempt}, retrying..." >&2; \
      sleep 5; \
    done; \
    exit 1'

# Build artifacts needed at runtime
FROM node:22-alpine AS builder
WORKDIR /repo

COPY --from=deps /repo/node_modules ./node_modules
COPY --from=deps /repo/package.json ./package.json
COPY --from=deps /repo/package-lock.json ./package-lock.json
COPY --from=deps /repo/apps ./apps

# Generate the Prisma client before the code is copied in. It is written into node_modules, so
# after the code every release would ship all of node_modules again (~330 MB), and the 1 GB VMs
# answer slowly for minutes while they unpack it.
COPY apps/api/prisma/schema.prisma ./apps/api/prisma/schema.prisma
RUN DATABASE_URL="postgresql://postgres:postgres@localhost:5432/dummy" npx prisma generate --schema apps/api/prisma/schema.prisma

COPY packages ./packages
COPY apps/api ./apps/api

# Final runtime image
FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

# Pull latest patched OS packages (openssl CVEs etc.) before installing anything else.
# docker-ghcr.yml passes the current week, so the build cache never keeps these two steps
# (and Chromium) for longer than that.
ARG OS_PACKAGES_WEEK=none
RUN echo "OS packages: $OS_PACKAGES_WEEK" && apk upgrade --no-cache

RUN apk add --no-cache wget chromium nss freetype harfbuzz ca-certificates ttf-freefont tini

# Nothing in this image runs npm: the process is `node`, and migrations run from the deploy
# runner. The base image's bundled npm CLI carried every HIGH/CRITICAL Trivy finding (tar,
# cross-spawn, brace-expansion...), so it goes. For a manual migration in the container, use
# /app/node_modules/.bin/prisma.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/apps/api ./apps/api
COPY --from=builder /repo/packages/db/leadDeletion.ts ./packages/db/leadDeletion.ts
COPY --from=builder /repo/packages/db/mailboxQuota.ts ./packages/db/mailboxQuota.ts
COPY --from=builder /repo/packages/db/teamSeats.ts ./packages/db/teamSeats.ts
COPY --from=builder /repo/packages/db/icpFit.ts ./packages/db/icpFit.ts
COPY --from=builder /repo/packages/db/titles.ts ./packages/db/titles.ts
COPY --from=builder /repo/packages/db/places.ts ./packages/db/places.ts
COPY --from=builder /repo/packages/db/industries.ts ./packages/db/industries.ts
COPY --from=builder /repo/packages/db/leadCheck.ts ./packages/db/leadCheck.ts
COPY --from=builder /repo/packages/db/csvCompanyColumns.ts ./packages/db/csvCompanyColumns.ts
COPY --from=builder /repo/packages/db/leadStage.ts ./packages/db/leadStage.ts
COPY --from=builder /repo/packages/db/bannedPhrases.ts ./packages/db/bannedPhrases.ts

WORKDIR /app/apps/api

# Run as the base image's unprivileged `node` user (uid 1000). The code and
# node_modules stay root-owned, so the process can't rewrite them. tmp/ is the
# only path it writes at runtime (CSV uploads, csv-ingestion/api/upload.ts).
RUN mkdir -p tmp && chown node:node tmp
USER node

EXPOSE 3001
# tsx loads inside the server process: its command-line wrapper is a second Node
# process that sat idle and counted against the memory budget. tini is PID 1 so
# `docker stop` still ends the process at once.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--import", "tsx", "server.ts"]
