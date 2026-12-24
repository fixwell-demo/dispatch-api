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

## API

With the API running, OpenAPI docs are at http://127.0.0.1:3040/docs (the
document itself at `/docs-json`).

| Route | What it does |
|---|---|
| `GET /health` | API and database status; no token needed |
| `GET /technicians` | List; filter by `status`, `trade` |
| `GET /technicians/:id` | One technician |
| `POST /technicians` | Add a technician |
| `PATCH /technicians/:id` | Change name, phone, trades, status or base |
| `GET /jobs` | List by scheduled start; filter by `status`, `trade`, `technicianId`, `from`, `to` |
| `GET /jobs/:id` | One job |
| `POST /jobs` | Add an unassigned job |
| `PATCH /jobs/:id` | Change title, address, location, scheduled start or duration of an unfinished job |
| `POST /jobs/:id/assign` | Assign or reassign a technician who has the job's trade |
| `POST /jobs/:id/status` | Move a job on; setting off needs an available technician with the job's trade, whose status then follows the job |

Lists take `limit` (1 to 100, default 20) and `offset`. A job goes `UNASSIGNED`,
`ASSIGNED`, `EN_ROUTE`, `IN_PROGRESS`, `COMPLETED`, and can be `CANCELLED` until
it is completed. A change that the job's current status does not permit answers 409
and lists the statuses it does allow. `EN_ROUTE` also answers 409, without that
list, while the technician is busy with another job or off duty, or no longer has
the job's trade. Cancelling a job
that was not started leaves the technician's status alone.

`EN_ROUTE` and `ON_JOB` are set by the jobs only. `PATCH /technicians/:id` can set
`AVAILABLE` or `OFF_DUTY`, and answers 409 while the technician is on a job.

Every technician and job route needs an access token and only sees the data of
the token's company (see Authentication).

## Authentication

Send `Authorization: Bearer <token>`, where the token is a JWT signed with ES256.
The API verifies it with the public key in `JWT_PUBLIC_KEY`; it never holds the
private key. `contracts/access-token.claims.schema.json` describes the claims.

| Claim | Required | Meaning |
|---|---|---|
| `iss` | yes | Issuer; must equal `JWT_ISSUER` |
| `aud` | yes | Audience; must be or contain `JWT_AUDIENCE` |
| `exp` | yes | Expiry time |
| `iat` | yes | Time of issue; a token issued more than 24 hours ago is refused, whatever `exp` says |
| `sub` | yes | Who the token was issued to: 1 to 120 characters of visible text on one line, without control characters |
| `company` | yes | Company slug: `fixwell` or `harbourline` in the seed |
| `scope` | no | Space-separated scopes |
| `nbf` | no | Not valid before this time |

| Scope | Allows |
|---|---|
| `dispatch:read` | `GET` on technicians and jobs |
| `dispatch:write` | With `dispatch:read`, the `POST` and `PATCH` routes |

A missing or unacceptable token answers 401, always with the same body; a token
without the needed scope answers 403. With no `JWT_PUBLIC_KEY` the API starts,
logs a warning and answers 401 on every technician and job route.
`GET /health` and the OpenAPI pages are public.

### A development token

```sh
npm ci
npm run dev:token -- fixwell              # --read-only, --hours N (default 8, at most 24)
```

The first run creates a key pair under `secrets/`, which git ignores. The command
prints two lines: put the `JWT_PUBLIC_KEY=...` line in `.env` and restart the API
(`docker compose up -d` or `npm run start:dev`), then send the token:

```sh
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3040/jobs
```

`$TOKEN` is the value of the `TOKEN=` line. In the OpenAPI page, paste it into
"Authorize". The script signs with the default issuer and audience, or with
`JWT_ISSUER` and `JWT_AUDIENCE` from the shell, not from `.env`.

To run the API outside Docker against the Compose database (see Database below
for the last two commands):

```sh
cp .env.example .env                # then add the JWT_PUBLIC_KEY line
npm run db:up && npm run db:migrate && npm run db:seed
npm run start:dev                   # http://127.0.0.1:3000
```

## Rate limits

Each client address gets two budgets:

| Variable | Default | What it counts |
|---|---|---|
| `RATE_LIMIT_PER_MINUTE` | 120 | Every request to a route, `/health` (see below) and refused ones (401, 403, 404) included |
| `RATE_LIMIT_WRITES_PER_MINUTE` | 30 | `POST` and `PATCH` requests, which count against both |

The limit is checked before the token, so failed authentication is counted too.
Over a limit the answer is 429 with `{"statusCode":429,"message":"Too Many Requests"}`
and a `Retry-After` header in seconds; the client stays refused for that long, up
to a minute. The counters live in the memory of the single API instance and start
again when it restarts.

Not counted here: the OpenAPI pages and their static files (`/docs`, `/docs-json`),
`OPTIONS` preflight requests (answered by the CORS layer), requests for paths
that have no route and bodies that cannot be read. They are limited at the
reverse proxy.

`GET /health` is also not counted when the connection itself comes from loopback
(`127.0.0.1` or `::1`), as the container's health check does: under a small limit
it would otherwise be refused and the container reported unhealthy. The address
of the TCP connection decides, never `X-Forwarded-For`; every other caller of
`/health` is limited.

The client address is the one of the connection; an IPv6 client is counted by
its /64 network. Behind a reverse proxy set
`TRUST_PROXY_HOPS` to the number of proxies, or all visitors share one budget; set
it no higher than that, or a client can pose as any address in `X-Forwarded-For`.

## Database

`docker compose up` applies the migrations and seeds an empty database before the
API starts. The seeded positions are arbitrary grid points on a real road
network, so that drive times are realistic; they do not correspond to the
invented addresses or to any real person or business. By hand, with
`DATABASE_URL` set (as in `.env.example`):

| Command | What it does |
|---|---|
| `npm run db:migrate` | Apply the committed migrations |
| `npm run db:migrate:dev` | Create a migration from a schema change |
| `npm run db:seed` | Replace all data with the fictional fixtures |
| `npm run db:check` | Fail if the migrations and the schema have drifted apart |

`npm run verify` includes the drift check. If you change `DB_PORT` or
`APP_DB_PASSWORD`, `db:check` also needs `SHADOW_DATABASE_URL` to match. A
database volume created before migrations were added needs one
`docker compose down -v`.

## Configuration

Settings come from environment variables, validated at start-up; the process exits
with the names of the invalid ones. Copy `.env.example` to `.env` and fill it in to
run outside Docker. No secret is stored in this repository.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `NODE_ENV` | `development`, `test` or `production`; unset means `production` |
| `PORT` | HTTP port, default `3000` |
| `CORS_ORIGINS` | Comma-separated list of allowed origins; empty allows none |
| `JWT_PUBLIC_KEY` | PEM public key (ES256, P-256); line breaks may be written as `\n`. Empty refuses every token |
| `JWT_ISSUER` | Expected `iss`, default `https://app.fixwelldemo.com` |
| `JWT_AUDIENCE` | Expected `aud`, default `dispatch-api` |
| `RATE_LIMIT_PER_MINUTE` | Requests per client address, 1 to 100000, default `120` |
| `RATE_LIMIT_WRITES_PER_MINUTE` | Writes per client address, 1 to 100000, default `30` |
| `TRUST_PROXY_HOPS` | Reverse proxies in front of the API, 0 to 5, default `0` |

## Licence

MIT
