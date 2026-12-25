# Build from the workspace root: docker build -f apps/web/Dockerfile .
FROM node:22.23.4-alpine AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.30.3 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/tax-engine/package.json packages/tax-engine/
COPY packages/tax-rules/package.json packages/tax-rules/
# The web package prepares Nuxt after install, which needs the source. The build does it instead.
RUN pnpm install --frozen-lockfile --ignore-scripts

FROM deps AS build
COPY . .
# The build needs slightly more than Node's default 2 GB heap.
RUN NODE_OPTIONS=--max-old-space-size=3072 pnpm build

# One bundled file instead of node_modules. Some of pg is CommonJS, hence the require shim.
FROM deps AS migrate-bundle
COPY apps/web/db apps/web/db
RUN cd apps/web && node_modules/.bin/esbuild db/migrate.mjs --bundle --platform=node --format=esm \
  --external:pg-native --outfile=/app/migrate.bundle.mjs \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"

FROM node:22.23.4-alpine AS migrate
WORKDIR /app
COPY --from=migrate-bundle /app/migrate.bundle.mjs ./db/migrate.mjs
COPY apps/web/db/migrations ./db/migrations
USER node
CMD ["node", "db/migrate.mjs"]

FROM node:22.23.4-alpine AS run
WORKDIR /app
# The summary PDF needs fonts for names in Latin, Chinese and Tamil.
RUN apk add --no-cache font-noto font-noto-cjk font-noto-tamil \
  && mkdir -p /data/documents /data/backup-state \
  && chown node:node /data/documents && chmod 700 /data/documents
COPY --from=build /app/apps/web/.output ./.output
USER node
EXPOSE 3000
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DOCUMENTS_DIR=/data/documents BACKUP_STATE_DIR=/data/backup-state
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=60s --start-interval=2s \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health
CMD ["node", ".output/server/index.mjs"]
