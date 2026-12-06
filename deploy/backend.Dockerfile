FROM node:22-bookworm-slim AS base

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

FROM base AS dependency-base

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json

FROM dependency-base AS build

RUN --mount=type=cache,target=/root/.npm npm ci --include=dev --workspace backend --include-workspace-root=false --prefer-offline --fetch-retries=4 --maxsockets=5 --no-audit --no-fund

COPY backend/tsconfig.json ./backend/tsconfig.json
COPY backend/prisma.config.ts ./backend/prisma.config.ts
COPY backend/prisma ./backend/prisma
COPY backend/src ./backend/src
COPY backend/scripts ./backend/scripts

RUN DATABASE_URL=postgresql://build@127.0.0.1:5432/build_only npm run build -w backend

FROM build AS tools

WORKDIR /app/backend
USER node

CMD ["node", "--version"]

FROM dependency-base AS production-deps

RUN npm ci --omit=dev --workspace backend --include-workspace-root=false

FROM base AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=production-deps /app/backend ./backend
COPY --from=build /app/backend/dist ./backend/dist

WORKDIR /app/backend

USER node

EXPOSE 3001

CMD ["node", "dist/index.js"]
