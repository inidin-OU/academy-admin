# The admin console's images for the Docker installation (install.sh --docker, docs/install.md): the
# API and the web app, both from one build of the repository, both as the image's unprivileged user.
# Built by `docker compose build` in docker/ (the build context is the repository).
# The base image by its digest, the one the portal's lab images and C2PA build use (node:26-trixie-slim): a build
# gets exactly this image, and a newer one (its security fixes) comes with a commit that changes the digest.
ARG NODE_IMAGE=node:26-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc
FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
# Node 26 ships no corepack: it comes from npm, at the same version as install.sh and the portal's
# scripts/release/pins.mjs (COREPACK).
RUN npm install -g --no-audit --no-fund corepack@0.36.0 && corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

# The API: it writes nothing of its own on disk (its data is in the database).
FROM ${NODE_IMAGE} AS api
WORKDIR /app
COPY --from=build /app /app
WORKDIR /app/apps/api
ENV NODE_ENV=production
USER node
EXPOSE 4100
CMD ["node", "dist/main.js"]

# The web app: it writes only its cache into .next/cache.
FROM ${NODE_IMAGE} AS web
WORKDIR /app
COPY --from=build /app /app
RUN install -d -o node -g node /app/apps/web/.next/cache
WORKDIR /app/apps/web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
USER node
EXPOSE 3002
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3002"]
