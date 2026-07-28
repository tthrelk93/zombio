# syntax=docker/dockerfile:1.7

FROM node:22.18.0-bookworm-slim AS workspace

ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH

RUN corepack enable && corepack prepare pnpm@11.9.0 --activate

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
RUN pnpm --filter @zombio/api... build

FROM node:22.18.0-bookworm-slim AS production

ENV NODE_ENV=production
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH

RUN corepack enable && corepack prepare pnpm@11.9.0 --activate

WORKDIR /app
COPY --from=workspace --chown=node:node /app /app

USER node
EXPOSE 3000

CMD ["sh", "infra/render/start-api.sh"]
