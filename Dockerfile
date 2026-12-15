FROM node:22-bookworm-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@11.24.0 --activate

WORKDIR /app

# Install dependencies first for better layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY packages/core/package.json ./packages/core/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/workers/package.json ./packages/workers/package.json

RUN pnpm install --frozen-lockfile

# Copy source and build all workspace packages + Next.js app
COPY . .
RUN pnpm build

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV AUTH_TRUST_HOST=true

EXPOSE 3000

CMD ["sh", "-c", "exec ./apps/web/node_modules/.bin/next start apps/web -H 0.0.0.0 -p \"${PORT:-3000}\""]
