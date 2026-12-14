#!/bin/sh
set -eu

if [ "${1:-}" = "initialize-secrets" ]; then
    umask 077
    if [ ! -s /database-secret/password ]; then
        python -c 'import secrets; print(secrets.token_hex(32))' > /database-secret/password.tmp
        mv /database-secret/password.tmp /database-secret/password
    fi
    chmod 0444 /database-secret/password
    mkdir -p /state
    chown 10001:10001 /state
    exit 0
fi

if [ -z "${DATABASE_URL:-}" ] && [ -r /database-secret/password ]; then
    export DATABASE_URL="postgresql+psycopg://netometers:$(cat /database-secret/password)@db/netometers"
fi
exec "$@"
