# Build context is the repository root:  docker build -f server/Dockerfile -t nouveau-api .
FROM node:22-slim AS deps
WORKDIR /app
# argon2 and a few other packages build native code.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY packages/shared/package.json packages/shared/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace=@nouveau/server --workspace=@nouveau/shared --include-workspace-root=false

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY packages/shared ./packages/shared
COPY server ./server
# Run as a non-root user.
RUN useradd --system --uid 10001 nouveau && chown -R nouveau /app
USER nouveau
WORKDIR /app/server
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/index.js"]
