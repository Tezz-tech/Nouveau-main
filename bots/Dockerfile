# Build context is the repository root:  docker build -f bots/Dockerfile -t nouveau-bot .
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY bots/package.json bots/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --workspace=@nouveau/bot-engine --workspace=@nouveau/shared --include-workspace-root=false

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY packages/shared ./packages/shared
COPY bots ./bots
RUN useradd --system --uid 10001 nouveau && chown -R nouveau /app
USER nouveau
WORKDIR /app/bots
# One bot per process. It has no open port: it only calls the platform and the broker connection.
CMD ["node", "src/cli.js"]
