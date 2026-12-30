# Multi-stage Dockerfile for MovieTogether Frontend (React 19 + Vite + Tailwind v4)
# Build context: repository root (.)

# ---------------------------------------------------------------------------
# Base image: Node 22 + installed dependencies
# ---------------------------------------------------------------------------
FROM node:22-alpine AS base

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# ---------------------------------------------------------------------------
# Development image: Vite dev server with hot reload
# ---------------------------------------------------------------------------
FROM base AS development

COPY frontend/ ./

EXPOSE 5173

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173"]

# ---------------------------------------------------------------------------
# Build stage: TypeScript check + production Vite bundle
# ---------------------------------------------------------------------------
FROM base AS build

COPY frontend/ ./

ARG VITE_API_URL=""
ARG VITE_REVERB_APP_KEY=""
ARG VITE_REVERB_HOST=""
ARG VITE_REVERB_PORT=443
ARG VITE_REVERB_SCHEME=https

ENV VITE_API_URL=${VITE_API_URL} \
    VITE_REVERB_APP_KEY=${VITE_REVERB_APP_KEY} \
    VITE_REVERB_PORT=${VITE_REVERB_PORT} \
    VITE_REVERB_SCHEME=${VITE_REVERB_SCHEME}

# Only bake VITE_REVERB_HOST when explicitly provided; otherwise Echo defaults to window.location.hostname
RUN if [ -n "$VITE_REVERB_HOST" ]; then export VITE_REVERB_HOST; else unset VITE_REVERB_HOST; fi \
    && npm run build

# ---------------------------------------------------------------------------
# Production image: Nginx serving SPA + proxying API and Reverb WebSockets
# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine AS production

RUN rm -f /etc/nginx/conf.d/default.conf

COPY docker/nginx/prod.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1/healthz || exit 1
