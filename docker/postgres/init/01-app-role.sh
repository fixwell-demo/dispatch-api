#!/bin/sh
# Runs once, on an empty data directory: the role the API connects as and the
# databases it owns. dispatch_shadow is Prisma Migrate's scratch database.
set -eu

# The heredoc is quoted so the shell expands nothing in the SQL; psql quotes
# the password itself.
psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
CREATE ROLE dispatch LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
CREATE DATABASE dispatch OWNER dispatch;
CREATE DATABASE dispatch_test OWNER dispatch;
CREATE DATABASE dispatch_shadow OWNER dispatch;
REVOKE ALL ON DATABASE dispatch, dispatch_test, dispatch_shadow FROM PUBLIC;
EOSQL
