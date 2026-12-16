# CuraCare API (Express + Prisma) as a long-running server with the /ws endpoint.
# Build from the repository root:  docker build -f apps/node-api/Dockerfile -t curacare-api .
# Targets: runtime (default), tools (migrations, seeding, AI stub).

FROM node:26-bookworm-slim AS deps
WORKDIR /repo
# All workspace manifests are needed for `npm ci` to match the root lockfile.
COPY package.json package-lock.json ./
COPY apps/node-api/package.json apps/node-api/
COPY apps/citizen-web/package.json apps/citizen-web/
COPY apps/provider-web/package.json apps/provider-web/
COPY apps/admin-web/package.json apps/admin-web/
COPY apps/hospital-web/package.json apps/hospital-web/
COPY apps/ai-service/package.json apps/ai-service/
COPY packages/ui/package.json packages/ui/
COPY packages/config/package.json packages/config/
COPY packages/sdk/package.json packages/sdk/
RUN npm ci --workspace @curacare/node-api --include-workspace-root=false --ignore-scripts --no-audit --no-fund

FROM deps AS tools
COPY apps/node-api apps/node-api
WORKDIR /repo/apps/node-api
RUN npx prisma generate
ENV NODE_ENV=development
CMD ["node", "scripts/dbInit.js"]

# Minimal production bundle (same builder as the Lambda package, plus `ws`)
FROM tools AS bundle
RUN BUNDLE_TARGET=server BUNDLE_OUT=/bundle node scripts/buildLambda.js

FROM node:26-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=5000
# Security fixes for the OS packages, and no package managers in the final
# image: the API runs `node` only (npm/corepack bring their own vulnerable deps).
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
     /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
COPY --from=bundle /bundle .
USER node
EXPOSE 5000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
