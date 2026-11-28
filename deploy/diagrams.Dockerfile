# syntax=docker/dockerfile:1
# Build context: repository root.  docker build -f deploy/diagrams.Dockerfile -t inklayer-diagrams .
#
# The diagrams service (client/apps/diagrams): checks and draws docs' mermaid diagrams in headless Chromium with the
# viewer's own code, for the server's AI-assistant tools. Optional; see docs/deploy-aws-lightsail.md ("Diagrams").

# The page and the Node service, built on the build machine's own architecture (both are plain JavaScript).
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
WORKDIR /src/client
COPY client/ ./
RUN npm install -g --no-audit --no-fund "pnpm@$(node -p 'require("./package.json").engines.pnpm')" \
 && pnpm install --frozen-lockfile \
 && pnpm --filter @inklayer/diagrams build \
 && pnpm --filter @inklayer/diagrams deploy --prod --legacy /out \
 && cp -r apps/diagrams/dist /out/dist

# Playwright's headless shell: Chromium built for automation, without the browser's UI, its version pinned by
# playwright-core (package.json). It draws with its own bundled software renderer (SwiftShader), so it needs no Mesa/LLVM
# graphics stack: only the libraries its binary links against (read with ldd) and fonts. Playwright's own --with-deps
# would add what a headed browser needs (X server, Mesa, LLVM: about 300 MB), so the list is given here instead.
# Fonts: the set Playwright uses (Latin, Japanese and Chinese, Thai, emoji). Debian, not Alpine: the builds need glibc.
FROM node:26-bookworm-slim AS final
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libdbus-1-3 libdrm2 libexpat1 libgbm1 libglib2.0-0 \
      libnspr4 libnss3 libwayland-server0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxi6 \
      libxkbcommon0 libxrandr2 libxrender1 \
      fontconfig fonts-liberation fonts-freefont-ttf fonts-ipafont-gothic fonts-wqy-zenhei fonts-tlwg-loma-otf \
      fonts-noto-color-emoji \
 && node node_modules/playwright-core/cli.js install --only-shell --no-progress chromium \
 && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /tmp/* /usr/share/doc/* /usr/share/man/*
ENV NODE_ENV=production \
    PORT=3000
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/server.mjs"]
