# 两段构建：构建阶段带编译工具和 devDependencies（tsc、esbuild、better-sqlite3），
# 运行阶段只保留已编译好的生产依赖。
FROM node:26-slim AS build

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && npm run server:build
RUN npm prune --omit=dev

FROM node:26-slim

ARG WITH_CHROMIUM=0
ARG APT_MIRROR=deb.debian.org

RUN if [ "$APT_MIRROR" != "deb.debian.org" ]; then \
      sed -i "s|deb.debian.org|$APT_MIRROR|g" /etc/apt/sources.list.d/debian.sources; \
    fi \
  && apt-get update \
  && apt-get install -y --no-install-recommends gosu postgresql-client \
  && if [ "$WITH_CHROMIUM" = "1" ]; then \
       apt-get install -y --no-install-recommends chromium fonts-wqy-microhei; \
     fi \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/LICENSE ./LICENSE
COPY --from=build /app/THIRD-PARTY-NOTICES.md ./THIRD-PARTY-NOTICES.md
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/mcp ./mcp
COPY server/docker-entrypoint.sh /usr/local/bin/lantu-entrypoint
RUN chmod +x /usr/local/bin/lantu-entrypoint \
  && mkdir -p /data \
  && chown node:node /data

ENV PORT=8787 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    DB_PATH=/data/lantu.sqlite \
    STORAGE_DIR=/data/files \
    CHROME_PATH=/usr/bin/chromium \
    RENDER_ENABLED=${WITH_CHROMIUM}

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/lantu-entrypoint"]
CMD ["node", "--no-warnings", "server/index.js"]
