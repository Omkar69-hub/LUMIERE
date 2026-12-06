FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json

RUN --mount=type=cache,target=/root/.npm npm ci --include=dev --workspace frontend --include-workspace-root=false --prefer-offline --fetch-retries=4 --maxsockets=5 --no-audit --no-fund

COPY frontend ./frontend

ENV VITE_LOCAL_STAGING=true
RUN npm run build -w frontend

FROM caddy:2-alpine AS runtime

COPY --from=build /app/frontend/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile

EXPOSE 8443
