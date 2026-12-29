#!/bin/sh
set -eu

DATA_DIR="/opt/substandard-notes/server/packages/home-server/data"
SECRETS_FILE="${DATA_DIR}/secrets.env"
ENV_FILE="/opt/substandard-notes/server/packages/home-server/.env"

mkdir -p "${DATA_DIR}/database" "${DATA_DIR}/uploads"

if [ ! -f "${SECRETS_FILE}" ]; then
  umask 077
  {
    printf 'JWT_SECRET=%s\n' "${JWT_SECRET:-$(openssl rand -hex 32)}"
    printf 'AUTH_JWT_SECRET=%s\n' "${AUTH_JWT_SECRET:-$(openssl rand -hex 32)}"
    printf 'ENCRYPTION_SERVER_KEY=%s\n' "${ENCRYPTION_SERVER_KEY:-$(openssl rand -hex 32)}"
    printf 'PSEUDO_KEY_PARAMS_KEY=%s\n' "${PSEUDO_KEY_PARAMS_KEY:-$(openssl rand -hex 32)}"
    printf 'VALET_TOKEN_SECRET=%s\n' "${VALET_TOKEN_SECRET:-$(openssl rand -hex 32)}"
    printf 'ADMIN_KEY=%s\n' "${ADMIN_KEY:-$(openssl rand -hex 32)}"
  } > "${SECRETS_FILE}"
fi

set -a
. "${SECRETS_FILE}"
set +a

export NODE_ENV="${NODE_ENV:-production}"
export PORT="${PORT:-3000}"
export LOG_LEVEL="${LOG_LEVEL:-info}"
export E2E_TESTING="${E2E_TESTING:-false}"
export FREE_REVISIONS_FREQUENCY="${FREE_REVISIONS_FREQUENCY:-300}"
export COOKIE_DOMAIN="${COOKIE_DOMAIN:-localhost}"
export COOKIE_SECURE="${COOKIE_SECURE:-false}"
export COOKIE_SAME_SITE="${COOKIE_SAME_SITE:-Lax}"
export COOKIE_PARTITIONED="${COOKIE_PARTITIONED:-false}"
export FORCE_LEGACY_SESSIONS="${FORCE_LEGACY_SESSIONS:-false}"
export DISABLE_USER_REGISTRATION="${DISABLE_USER_REGISTRATION:-false}"

umask 077
cat > "${ENV_FILE}" <<EOF
LOG_LEVEL=${LOG_LEVEL}
NODE_ENV=${NODE_ENV}
E2E_TESTING=${E2E_TESTING}
PORT=${PORT}
JWT_SECRET=${JWT_SECRET}
AUTH_JWT_SECRET=${AUTH_JWT_SECRET}
ENCRYPTION_SERVER_KEY=${ENCRYPTION_SERVER_KEY}
PSEUDO_KEY_PARAMS_KEY=${PSEUDO_KEY_PARAMS_KEY}
VALET_TOKEN_SECRET=${VALET_TOKEN_SECRET}
ADMIN_KEY=${ADMIN_KEY}
COOKIE_DOMAIN=${COOKIE_DOMAIN}
COOKIE_SECURE=${COOKIE_SECURE}
COOKIE_SAME_SITE=${COOKIE_SAME_SITE}
COOKIE_PARTITIONED=${COOKIE_PARTITIONED}
FORCE_LEGACY_SESSIONS=${FORCE_LEGACY_SESSIONS}
FREE_REVISIONS_FREQUENCY=${FREE_REVISIONS_FREQUENCY}
DISABLE_USER_REGISTRATION=${DISABLE_USER_REGISTRATION}
EOF

if [ -n "${CORS_ALLOWED_ORIGINS:-}" ]; then
  printf 'CORS_ALLOWED_ORIGINS=%s\n' "${CORS_ALLOWED_ORIGINS}" >> "${ENV_FILE}"
fi

cd /opt/substandard-notes/server
exec node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/home-server start
