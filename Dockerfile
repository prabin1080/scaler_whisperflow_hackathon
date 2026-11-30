# Rewind: Next.js standalone image plus a "tools" image for migrations and seed data.
# Built by docker-compose.yml; see README.md.
#
# Debian slim (glibc) rather than Alpine so the lockfile's native Next.js
# binaries (@next/swc-linux-x64-gnu) match.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
# Route modules are imported while Next collects page data, and the DB client
# reads DATABASE_URL at import. postgres() connects lazily, so this placeholder
# is never dialled. It exists in this stage only, not in the runtime image.
ENV DATABASE_URL=postgres://build:build@localhost:5432/build
COPY . .
# public/ is empty and so not tracked by git; make sure it exists.
RUN mkdir -p public && npm run build

# Migrations (drizzle-kit) and the Demo data seed (tsx). Run once by compose.
FROM deps AS tools
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
CMD ["sh", "-c", "npx drizzle-kit migrate && npx tsx scripts/seed.ts"]

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Local audio storage (STORAGE_PROVIDER=local) lives in /app/.data; compose mounts a volume here.
RUN mkdir -p /app/.data/storage && chown -R node:node /app/.data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
