FROM node:24.22.3-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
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
# node_modules is baked into this image; do not let pnpm's verify-deps-before-run
# check auto-run `pnpm install` when starting scripts. That install would fail with
# ERR_PNPM_IGNORED_BUILDS since the build-scripts allowlist lives in pnpm-workspace.yaml.
# Disable the check and ship the workspace file as a safety net.
ENV npm_config_verify_deps_before_run=false
ARG STAMPORAMA_VERSION=dev
ENV STAMPORAMA_VERSION=$STAMPORAMA_VERSION
# When this image was built, ISO-8601 UTC (#507). Empty by default: an unstamped build says
# nothing rather than claiming a date, exactly as an unset version reads as "dev".
ARG STAMPORAMA_BUILD_DATE=
ENV STAMPORAMA_BUILD_DATE=$STAMPORAMA_BUILD_DATE
# The app runs as the base image's unprivileged `node` user (#2745); the entrypoint below hands it
# the data directory and drops to it with su-exec. `/data` is created here, owned by `node`, so a
# fresh named volume mounted over it starts out as `node`'s too.
RUN apk add --no-cache su-exec && mkdir -p /data && chown node:node /data

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
# `node`'s, because `next start` writes its cache (optimised images) under `.next/cache`.
COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/src ./src
# Maintenance scripts run in the container via `docker compose exec` (e.g. the fs->GCS photo
# migration, #138: `pnpm photos:migrate:gcs`). tsx is present because node_modules ships devDeps.
COPY --from=builder /app/scripts ./scripts

COPY --chmod=0755 scripts/docker-entrypoint.sh /usr/local/bin/stamporama-entrypoint

EXPOSE 3000

ENTRYPOINT ["stamporama-entrypoint"]
CMD ["pnpm", "start"]
