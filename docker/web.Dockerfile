FROM node:24.24.0-bookworm-slim AS build

WORKDIR /src

COPY app/ ./

ENV YARN_ENABLE_IMMUTABLE_INSTALLS=true
RUN node .yarn/releases/yarn-4.19.0.cjs workspaces focus @standardnotes/web
RUN mkdir -p packages/mobile/node_modules/@notifee/react-native/dist \
    && printf 'export type Notification = unknown\n' > packages/mobile/node_modules/@notifee/react-native/dist/index.d.ts
RUN node .yarn/releases/yarn-4.19.0.cjs build:web

FROM node:24.24.0-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    API_HOST=server \
    API_PORT=3000

COPY --from=build /src/packages/web/dist /app/dist
COPY docker/web/server.mjs /app/server.mjs

EXPOSE 8080

CMD ["node", "/app/server.mjs"]
