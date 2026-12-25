FROM node:26.15.0-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# A self-hosted app does not call out on its own: the Prisma CLI is not to ask for updates.
ENV CHECKPOINT_DISABLE=1
# Node 25 and later no longer bundle corepack, so it is installed from npm, pinned. 0.36.0 is the
# corepack Node 24.22 shipped and this image used until Node 26; pnpm 12 needs 0.35 or later (#1050).
RUN npm install -g corepack@0.36.0 && corepack enable
# Collage tile labels (#312) are drawn as SVG text by sharp. sharp ships its own libvips (pango,
# fontconfig, freetype), but the base image carries no font *files* and no fontconfig config: without
# them fontconfig errors out at render time and the labels come out as whatever fallback glyphs
# libvips can find. One real font is enough; DejaVu Sans is what `LABEL_FONT_FAMILY` in
# src/lib/collage-label.ts asks for first.
RUN apk add --no-cache font-dejavu fontconfig
ENV FONTCONFIG_PATH=/etc/fonts

# Install dependencies only
# pnpm-workspace.yaml carries allowBuilds; without it pnpm aborts install with
# ERR_PNPM_IGNORED_BUILDS for prisma/esbuild/sharp/etc. It used to name
# onlyBuiltDependencies too, which pnpm 11 replaced with allowBuilds and has
# silently ignored ever since — dead config that read as load-bearing (#1050).
FROM base AS deps
WORKDIR /app
# Only these three files, deliberately: the layer is cached on the dependency set alone, so a
# schema or source change does not re-install. That is also why the root `postinstall` guards
# itself on `prisma/schema.prisma` being present (#791) — `prisma/` does not exist here, it
# arrives with `COPY . .` in the builder below, and an unguarded `prisma generate` would fail
# this layer. Do not "fix" that by copying the schema in: the client is generated in the builder
# stage, and adding the schema here would invalidate the install cache on every migration.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Minimal dev stage — no install; pnpm runs at container startup via docker-compose.dev.yml
FROM base AS dev
WORKDIR /app

# Build the application
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG STAMPORAMA_VERSION=dev
ENV STAMPORAMA_VERSION=$STAMPORAMA_VERSION
# When this image was built, ISO-8601 UTC (#507). Empty by default: an unstamped build says
# nothing rather than claiming a date, exactly as an unset version reads as "dev".
ARG STAMPORAMA_BUILD_DATE=
ENV STAMPORAMA_BUILD_DATE=$STAMPORAMA_BUILD_DATE
RUN BETTER_AUTH_URL=http://localhost:3000 \
    BETTER_AUTH_SECRET=stamporama-local-build-auth-secret \
    pnpm prisma:generate \
  && BETTER_AUTH_URL=http://localhost:3000 \
    BETTER_AUTH_SECRET=stamporama-local-build-auth-secret \
    pnpm build

# Production runner — ships node_modules, not standalone output
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ARG STAMPORAMA_VERSION=dev
ENV STAMPORAMA_VERSION=$STAMPORAMA_VERSION
# When this image was built, ISO-8601 UTC (#507). Empty by default: an unstamped build says
# nothing rather than claiming a date, exactly as an unset version reads as "dev".
ARG STAMPORAMA_BUILD_DATE=
ENV STAMPORAMA_BUILD_DATE=$STAMPORAMA_BUILD_DATE
# The committer time of the commit it was built from (#3639), which says whether a fix is in it. Empty by
# default: a build that does not know it claims nothing about fixes. Only here: no page is built with it.
ARG STAMPORAMA_COMMIT_DATE=
ENV STAMPORAMA_COMMIT_DATE=$STAMPORAMA_COMMIT_DATE
# The app runs as the base image's unprivileged `node` user (#2745); the entrypoint below hands it
# the data directory and drops to it with su-exec. `/data` is created here, owned by `node`, so a
# fresh named volume mounted over it starts out as `node`'s too.
RUN apk add --no-cache su-exec && mkdir -p /data && chown node:node /data

COPY --from=builder /app/LICENSE ./LICENSE
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
# `node`'s, because `next start` writes its cache (optimised images) under `.next/cache`.
COPY --from=builder --chown=node:node /app/.next ./.next
# `next start` reads it: without it the server does not know the build's identifier (#3458). What it
# imports is under `src/`.
COPY --from=builder /app/next.config.mjs ./next.config.mjs
# The background work without the server, for an installation that runs it in a container of its own
# (#3459): `node build/worker.mjs`, as in docker-compose.worker.yml.
COPY --from=builder /app/build/worker.mjs ./build/worker.mjs
COPY --from=builder /app/public ./public
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/src ./src
# Maintenance scripts run in the container via `docker compose exec` (e.g. the move of
# stored files between storages, #138: `pnpm files:move`). tsx is present because node_modules ships devDeps.
COPY --from=builder /app/scripts ./scripts

COPY --chmod=0755 scripts/docker-entrypoint.sh /usr/local/bin/stamporama-entrypoint

# `pnpm` in this image is a stand-in that runs a package.json script with `node --run` (#2761).
# node_modules is baked in, so nothing is installed at run time — but the real pnpm, through the
# corepack shim the base stage enables, downloaded itself on every start and then re-installed the
# dependencies into /app, which the unprivileged `node` user cannot write to: 1.5.0 never came up.
# The name stays because installed compose files and the docs call `pnpm <script>`.
RUN rm -f /usr/local/bin/pnpm /usr/local/bin/pnpx
COPY --chmod=0755 scripts/docker-pnpm.sh /usr/local/bin/pnpm

EXPOSE 3000

ENTRYPOINT ["stamporama-entrypoint"]
# `node` itself, with no shell and no package manager in front, so the server receives the SIGTERM of
# a stop and ends by itself (#3447; ADR-0094). `pnpm start` stays, for compose files that call it.
CMD ["node", "node_modules/next/dist/bin/next", "start"]
