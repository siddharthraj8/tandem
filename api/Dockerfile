FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/package.json
COPY api/package.json api/package.json
COPY web/package.json web/package.json

RUN npm ci --workspace=shared --workspace=api --include-workspace-root

COPY shared shared
COPY api api

RUN npm run build --workspace=shared && npm run build --workspace=api

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV RUN_MIGRATIONS=true

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY shared/package.json shared/package.json
COPY api/package.json api/package.json
COPY web/package.json web/package.json

RUN npm ci --omit=dev --workspace=shared --workspace=api --include-workspace-root && npm cache clean --force

COPY --from=builder /app/shared/dist /app/shared/dist
COPY --from=builder /app/api/dist /app/api/dist

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "api/dist/server.js"]
