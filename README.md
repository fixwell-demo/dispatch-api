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
| `GET /health` | API and database status; no company needed |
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

Every technician and job route acts for one company and only sees its data. In
development the company comes from a header, `x-demo-company: fixwell` or
`harbourline`. Anyone can set that header, so it only works when `NODE_ENV` is
`development` or `test`: until token verification lands, a production run
(including `docker compose up`) answers 401 on those routes. To try them, run the
API outside Docker against the Compose database with `NODE_ENV=development`, which
`.env.example` sets (see Database below for the first two commands):

```sh
cp .env.example .env
npm run db:up && npm run db:migrate && npm run db:seed
npm run start:dev                   # http://127.0.0.1:3000
curl -H 'x-demo-company: fixwell' http://127.0.0.1:3000/jobs
```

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

## Licence

MIT
