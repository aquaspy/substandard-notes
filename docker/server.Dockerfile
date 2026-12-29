FROM node:24.24.0-bookworm-slim AS build

WORKDIR /src

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    g++ \
    libsqlite3-dev \
    make \
    pkg-config \
    python3 \
    sqlite3 \
    && rm -rf /var/lib/apt/lists/*

COPY server/ ./

RUN node .yarn/releases/yarn-4.19.0.cjs install
RUN node .yarn/releases/yarn-4.19.0.cjs build

FROM node:24.24.0-bookworm-slim AS runtime

WORKDIR /opt/substandard-notes/server

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libsqlite3-0 \
    openssl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /src/ ./
COPY docker/server/entrypoint.sh /usr/local/bin/substandard-notes-entrypoint.sh
RUN chmod +x /usr/local/bin/substandard-notes-entrypoint.sh

ENV NODE_ENV=production \
    PORT=3000 \
    LOG_LEVEL=info \
    E2E_TESTING=false \
    FREE_REVISIONS_FREQUENCY=300

EXPOSE 3000

ENTRYPOINT ["substandard-notes-entrypoint.sh"]
