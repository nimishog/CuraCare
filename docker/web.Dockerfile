# Static build of one portal served by nginx.
# Build from the repo root, e.g.:
#   docker build -f docker/web.Dockerfile --build-arg APP=citizen-web -t curacare-citizen .
FROM node:22-bookworm-slim AS build
ARG APP=citizen-web
ARG VITE_API_URL=http://localhost:5000
ARG VITE_WS_URL=ws://localhost:5000/ws
ARG VITE_CITIZEN_URL=http://localhost:5180
ARG VITE_PROVIDER_URL=http://localhost:5181
ARG VITE_ADMIN_URL=http://localhost:5182
ARG VITE_HOSPITAL_URL=http://localhost:5183
WORKDIR /repo
COPY package.json package-lock.json turbo.json ./
COPY apps/node-api/package.json apps/node-api/
COPY apps/citizen-web/package.json apps/citizen-web/
COPY apps/provider-web/package.json apps/provider-web/
COPY apps/admin-web/package.json apps/admin-web/
COPY apps/hospital-web/package.json apps/hospital-web/
COPY apps/ai-service/package.json apps/ai-service/
COPY packages/ui/package.json packages/ui/
COPY packages/config/package.json packages/config/
COPY packages/sdk/package.json packages/sdk/
RUN npm ci --workspace @curacare/${APP} --include-workspace-root=false --ignore-scripts --no-audit --no-fund
COPY packages packages
COPY apps/${APP} apps/${APP}
# Build-time configuration (VITE_* are public values baked into the bundle)
ENV VITE_API_URL=${VITE_API_URL} VITE_WS_URL=${VITE_WS_URL} \
    VITE_CITIZEN_URL=${VITE_CITIZEN_URL} VITE_PROVIDER_URL=${VITE_PROVIDER_URL} VITE_ADMIN_URL=${VITE_ADMIN_URL} \
    VITE_HOSPITAL_URL=${VITE_HOSPITAL_URL}
RUN cd apps/${APP} && npx vite build

FROM nginx:1.31-alpine AS runtime
ARG APP=citizen-web
# Security fixes for the Alpine packages (e.g. OpenSSL, brotli) since the base image was built.
RUN apk upgrade --no-cache
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
# The patient portal records spoken answers, so it alone may use the microphone.
RUN if [ "$APP" = citizen-web ]; then sed -i 's/microphone=()/microphone=(self)/' /etc/nginx/conf.d/default.conf; fi
COPY --from=build /repo/apps/${APP}/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
