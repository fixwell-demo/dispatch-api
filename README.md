# Fixwell dispatch API

[![CI](https://github.com/fixwell-demo/dispatch-api/actions/workflows/ci.yml/badge.svg)](https://github.com/fixwell-demo/dispatch-api/actions/workflows/ci.yml)

Scheduling and live technician tracking for the fictional Fixwell Home Services: NestJS, Prisma, PostgreSQL, Socket.io.

Part of the **Fixwell demo lab** by Andrei Hurjui. Fixwell is a fictional company
and all data is made up.

## What is in here

- **NestJS** REST API with OpenAPI docs
- **Prisma** on PostgreSQL with migrations
- **Socket.io** gateway: live technician positions and job status
- Scheduling that accounts for drive time between jobs

## Demonstrated features

| Feature | Status |
|---|---|
| NestJS REST API with validation, guards and OpenAPI docs | planned |
| Prisma schema, migrations and seed on PostgreSQL | planned |
| Socket.io gateway with rooms and authentication | planned |
| Job scheduling that accounts for drive time | planned |

`showcase.yml` lists each feature with its live address, how to try it, and where
its source and tests are.

## Running it locally

Needs Docker, and Node 22 for the tests.

```sh
docker compose up --build        # API on http://127.0.0.1:3040, Postgres on 127.0.0.1:5442
curl http://127.0.0.1:3040/health   # {"status":"ok","db":"up"}
```

Run everything CI runs (lint, typecheck, unit tests, end-to-end tests against the
Compose Postgres, build):

```sh
npm ci
npm run verify
```

Both ports bind to localhost only and can be moved with `API_PORT` and `DB_PORT`.
The API connects as `dispatch`, a role without superuser rights that owns only its
own databases. The passwords in `compose.yml` are local defaults for a throwaway
container; set `APP_DB_PASSWORD` and `POSTGRES_PASSWORD` to change them.

### Dependency overrides

`package.json` pins `effect` and `mysql2` through `overrides`. Both are transitive
dependencies of the Prisma 7 command-line tool, raised to their patched releases
so `npm audit` stays clean. Remove the overrides when a Prisma release depends on
patched versions itself.

## Configuration

Settings come from environment variables, validated at start-up; the process exits
with the names of the invalid ones. Copy `.env.example` to `.env` and fill it in to
run outside Docker. No secret is stored in this repository.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `PORT` | HTTP port, default `3000` |
| `CORS_ORIGINS` | Comma-separated list of allowed origins; empty allows none |

## Licence

MIT
