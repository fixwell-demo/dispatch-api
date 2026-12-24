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

| Feature | Status | Where to try it |
|---|---|---|
| NestJS REST API with validation, guards and OpenAPI docs | live | [API documentation](https://api.fixwelldemo.com/docs) |
| Prisma schema, migrations and seed on PostgreSQL | live | [API documentation](https://api.fixwelldemo.com/docs) |
| Socket.io gateway with rooms and authentication | live | [Demo page](https://api.fixwelldemo.com/demo/) |
| Job scheduling that accounts for drive time | live | [Demo page](https://api.fixwelldemo.com/demo/) |

`showcase.yml` lists each feature with its live address, how to try it, and where
its source and tests are.

## Running it locally

Needs Docker, and Node 22 for the tests.

```sh
docker compose up --build        # API on http://127.0.0.1:3040, Postgres on 127.0.0.1:5442
curl http://127.0.0.1:3040/health   # {"status":"ok","db":"up"}
```

The live map is at http://127.0.0.1:3040/demo (see [Live tracking](#live-tracking)).

Run everything CI runs (lint, typecheck, unit tests, end-to-end tests against the
Compose Postgres, build):

```sh
npm ci
npm run verify
```

The demo page has browser tests (Chromium, desktop and phone size) that run
against the Compose stack, not as part of `verify`:

```sh
npx playwright install chromium     # once
docker compose up -d --build --wait
npm run test:browser                # BASE_URL, default http://127.0.0.1:3040
```

Screenshots are written to `test-results/screenshots/`.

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
| `GET /jobs/:id/slots` | Proposed slots for a job, counting drive time (see [Scheduling](#scheduling)) |
| `POST /jobs/:id/schedule` | Book a slot, if it still fits |
| `GET /demo/runs?skill=...` | The last runs of a feature; no token needed (see [Runs](#runs)) |
| `POST /events/job-assigned` | A signed event from the operations app (see [Events](#events)) |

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

## Live tracking

`/demo` is a page with a map of one demo company's technicians, their statuses
and the latest job changes, updated as they happen. It also lists the open jobs
and shows the proposed slots of the one you choose (read-only, see
[Scheduling](#scheduling)). A switch shows the other company. With the Compose
defaults the technicians move by themselves.

Positions are arbitrary grid points on a real road network, not addresses of
real people or businesses. Map tiles come from OpenStreetMap
(© OpenStreetMap contributors); the rest of the page is served by the API.

### Demo token

`POST /demo/token` with `{"company":"fixwell"}` or `{"company":"harbourline"}`
answers 201 with `{"token", "expiresAt", "company"}`. The token lasts 15 minutes
and can only read (`dispatch:read`). It is signed with a key made when the API
starts, so a restart ends every demo token.

The route is off unless `DEMO_TOKENS_ENABLED` is `true` (the Compose default),
and then answers 404. It allows 10 tokens a minute per client address, and only
the companies in `DEMO_COMPANIES`.

### Connecting

Connect with Socket.IO to the `/tracking` namespace and pass a token (a demo
token, or any access token with `dispatch:read`) in the handshake's `auth`:

```js
// TOKEN from POST /demo/token; io from the socket.io-client package.
const socket = io('http://127.0.0.1:3040/tracking', { auth: { token: TOKEN } });
socket.on('tracking.snapshot', ({ technicians, jobs }) => {});
socket.on('technician.position', ({ technician, at }) => {});
```

A page served by the API can load the client from `/socket.io/socket.io.js`.
A socket receives the events of its token's company only and is disconnected
when the token expires. Clients only listen: a connection that sends anything but
a request to join or leave a namespace is closed, without the message being read.

| Event | Payload | When |
|---|---|---|
| `tracking.snapshot` | `{technicians, jobs, at}`, shaped as in the REST API; unfinished jobs only | Once, first, after connecting |
| `technician.position` | `{technician: {id, status, lat, lng}, at}` | Each tick, for each technician who is driving |
| `technician.status_changed` | `{technician: {id, status}, at}` | A technician's status changes |
| `job.status_changed` | `{job: {id, reference, status, technicianId}, at}` | A job is assigned or changes status |
| `tracking.reset` | `{at}` | The demo data was replaced; reconnect for a new snapshot |

Events after the snapshot may repeat what it already shows, so apply them as
they arrive. The JSON Schemas are in `contracts/`.

A refused connection reports `Unauthorized`, `Too many connections` or
`Too many requests` as its `connect_error` message and is closed. Per client
address: `WS_MAX_CONNECTIONS_PER_IP` sockets at once (default 10), and 30 new
connections and 30 join attempts per 10 seconds, an IPv6 client being counted by
its /64 network. All clients together hold at most `WS_MAX_CONNECTIONS`
connections (default 500). A connection that has not
joined `/tracking` within 10 seconds is closed. A request with an `Origin` other
than the API's own or one in `CORS_ORIGINS` is refused.

### Simulator

With `SIMULATOR_ENABLED=true` (the Compose default) the technicians drive to
their jobs, work on them and take unassigned ones. Time on site is shortened far
more than travel. When no work is left, after a round of roughly two and a half
minutes at the default speed, **all data is replaced by the seed**, so do not
enable it on data you want to keep. Run it on one API instance only.

It reads the database again at least every 10 seconds, so that changes made
through the API take effect. A round that is still running after 10 minutes is
ended by the same reset, whatever work is left.

## Scheduling

The scheduler proposes when a qualified technician could do a job, counting the
drive to it and on from it.

- The working day is 08:00 to 18:00 UTC. A slot starts on a five minute step and
  starts and ends on the same day.
- A qualified technician belongs to the job's company, has its trade and is not
  off duty.
- Each gets at most one proposal, the earliest one. Proposals are sorted by
  start, then drive time.
- The technician needs time to drive to the job after the one before it, and to
  drive on to the one that follows.
- They set off from their current position when the slot is today and no job
  ends in between, otherwise from the previous job of that day, otherwise from
  their base. A drive that has not been made yet starts now at the earliest.
- Work not done yet comes first, from now, one job after the other with the
  drives between them: the job under way (a technician on the way still has the
  drive ahead), then overdue jobs by their planned start, then assigned jobs
  without one, by reference. It is driven to from the current position when the
  search starts today, otherwise from the base.
- A job planned for later takes its planned time.
- Proposals are planned five minutes ahead, so that there is time to book one.
  The search covers seven days.

### Proposed slots

`GET /jobs/{id}/slots?limit=3&after=...` needs `dispatch:read`, so a demo token
will do. `limit` is 1 to 10 (default 3); `after` is optional, at most 30 days
ahead. A job that is not `UNASSIGNED` or `ASSIGNED` answers 409. The route has
[its own rate limit](#rate-limits).

```sh
curl -H "Authorization: Bearer $TOKEN" \
  "http://127.0.0.1:3040/jobs/0193f000-0000-7000-8002-000000001014/slots?limit=1"
```

```json
{
  "job": { "id": "0193f000-0000-7000-8002-000000001014", "reference": "FW-1014" },
  "estimated": true,
  "slots": [
    {
      "technician": { "id": "0193f000-0000-7000-8001-000000000005", "name": "Jonah Penrose" },
      "start": "2026-12-24T13:35:00.000Z",
      "end": "2026-12-24T14:20:00.000Z",
      "driveMinutesBefore": 3,
      "comingFrom": "PREVIOUS_JOB"
    }
  ]
}
```

`comingFrom` is `CURRENT_POSITION`, `PREVIOUS_JOB` or `BASE`. `estimated` is
`true` when a drive time is an estimate rather than a routing server's answer.
`slots` is empty when nobody can do the job in those days.

### Booking

`POST /jobs/{id}/schedule` needs `dispatch:read` and `dispatch:write`. It assigns
and schedules the job, or moves an assigned one, and answers with the job.

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"technicianId":"0193f000-0000-7000-8001-000000000006","start":"2026-12-24T13:30:00Z"}' \
  http://127.0.0.1:3040/jobs/0193f000-0000-7000-8002-000000001020/schedule
```

```json
{
  "id": "0193f000-0000-7000-8002-000000001020",
  "reference": "FW-1020",
  "title": "Tumble dryer will not start",
  "trade": "APPLIANCE_REPAIR",
  "customerName": "Tobiah Renwick",
  "address": "21 Juniper Lock, Northbay",
  "location": { "lat": 38.266, "lng": -122.604 },
  "status": "ASSIGNED",
  "technician": { "id": "0193f000-0000-7000-8001-000000000006", "name": "Maren Ashby" },
  "scheduledStart": "2026-12-24T13:30:00.000Z",
  "durationMinutes": 60,
  "createdAt": "2026-12-24T13:18:08.098Z",
  "updatedAt": "2026-12-24T13:18:16.041Z"
}
```

Booking applies the same rule as the proposals, to the data as it is at that
moment: the job can still be scheduled, the technician is qualified and on duty,
and the start is not past, is inside the working day and leaves time for the
drives. Bookings for one technician are checked one at a time. A slot that no
longer fits, or the booking the job already has, answers 409. Booking a job that
is already assigned publishes `job.status_changed` with the status unchanged
(`ASSIGNED`).

`PATCH /jobs/{id}`, `POST /jobs/{id}/assign` and status changes are dispatcher
overrides: they are not checked against the plan and can create overlaps, also
when they happen at the same moment as a booking.

### Drive times

With `ROUTING_PROVIDER=fake`, the default, no routing server is called: the drive
is estimated from the straight-line distance, lengthened by 30%, at 40 km/h. The
estimate is deterministic, and the tests use it. With `ROUTING_PROVIDER=osrm`,
`ROUTING_API_URL` points at an OSRM-compatible HTTP API.

Answers are cached in memory for 24 hours; for scheduling, live positions are
rounded to 3 decimals (about 100 metres). The estimate is used instead, marked
`estimated` and kept for a minute, when:

- the server fails, takes longer than 2 seconds from when the request is sent,
  or sends more than 2 MB (unpacked);
- a request has waited 5 seconds for one of the 4 sent at once;
- there is no way between two places, for that pair only;
- 600 calls have gone to the server in the current minute.

After five failures in a row the server is left alone for a minute. A failure is
a network error, an HTTP error without an OSRM code (or any 5xx), an answer that
cannot be read or is too large, or a request that timed out. An answer such as
`NoRoute`, and a wait for a turn, do not count.

### With the simulator

With the simulator on, a job planned for later the same day is started as soon
as its technician is free: planned times within the day are not honoured. Jobs
booked for a later day are left alone until that day. The periodic reseed
replaces all data, bookings included.

## Runs

The API keeps the last 50 real runs of each demonstrated feature and serves them,
without a token, at `GET /demo/runs?skill=<slug>`. They are kept in memory only:
a restart empties the lists, and they fill again as the API is used.

| `skill` | What is recorded |
|---|---|
| `nestjs-rest-api` | Technician, job and scheduling requests that a token got through: method, route, property names (values only for `status`, `trade` and `limit`), status, and a count, job reference or technician status |
| `prisma-postgres` | Each reseed by the simulator, with the rows written; once per start, the number of applied migrations and the last one |
| `socketio-realtime` | Each connection, with the size of its snapshot, and each job status change sent on, with the number of sockets; not the positions |
| `drive-time-scheduling` | Each search for slots (job, trade, duration; up to three proposals, as time and minutes of driving) and each booking, with its outcome |

Requests without a valid token or lacking a scope, and refused connections, record
nothing, and nor does any company outside `DEMO_COMPANIES`. Names a caller made up
for a query or body property are only counted.

No run holds a name: a technician appears as `technician <STATUS>`, a proposal as
`08:05 UTC (5 min drive)`, and customer names and addresses are not put in at all.
As a second line, e-mail addresses, phone numbers, street addresses and tokens are
masked, and control and invisible formatting characters removed.

A 4xx answer to a read-only token (one without `dispatch:write`, as the demo
tokens are) is not recorded. A run with the same `input`, `output` and `result` as
the newest one of its `skill` replaces it, with the new time.

```json
{
  "skill": "drive-time-scheduling",
  "runs": [
    {
      "at": "2026-12-24T10:00:00.000Z",
      "input": "book FW-1014 10:00 UTC",
      "output": "booked",
      "duration_ms": 14,
      "result": "ok"
    }
  ]
}
```

Runs are listed newest first; `input` and `output` are at most 500 characters.
`contracts/runs.schema.json` describes the response. An unknown `skill` answers
400. The route counts against the general [rate limit](#rate-limits), is sent with
`Cache-Control: no-store`, and a browser may call it from the origins in
`CORS_ORIGINS`.

## Events

The API and the operations app tell each other of changes with signed HTTP
requests. The scheme is the one all projects of the lab use:

- the body is an envelope `{id, type, version, occurred_at, source, data}`;
- `X-Fixwell-Event` is the `type`, `X-Fixwell-Delivery` a UUID new for every
  attempt, `X-Fixwell-Timestamp` the time in Unix seconds;
- `X-Fixwell-Signature` is `sha256=` and the lowercase hex HMAC-SHA256 of
  `<timestamp>.<raw request body>`, with the shared secret of the direction;
- the receiver compares in constant time, refuses a timestamp more than 300
  seconds from its clock and deduplicates by the envelope's `id`.

The JSON Schemas are [`contracts/job.assigned.json`](contracts/job.assigned.json)
and
[`contracts/job.status_changed.webhook.json`](contracts/job.status_changed.webhook.json).

| Variable | Turns on |
|---|---|
| `INBOUND_HMAC_SECRET` | `POST /events/job-assigned`; without it the route answers 404 |
| `OUTBOUND_HMAC_SECRET` and `OPS_APP_WEBHOOK_URL` | Sending `job.status_changed`; without them nothing is sent |

Both secrets have at least 32 characters and no whitespace, and they must differ.
The address takes no credentials or fragment and must be `https` in production.
One of the last two without the other stops the start-up.

### `job.assigned`, inbound

```json
{
  "id": "5b0c8f2e-6a1d-4c39-9d7b-3f2a1e8c4d10",
  "type": "job.assigned",
  "version": 1,
  "occurred_at": "2026-12-24T09:00:00Z",
  "source": "ops-app",
  "data": {
    "company": "fixwell",
    "job": {
      "reference": "FW-3001",
      "title": "Replace radiator valve",
      "trade": "PLUMBING",
      "customerName": "Petra Lindell",
      "address": "9 Sorrel Bank, Northbay",
      "lat": 38.241,
      "lng": -122.648,
      "durationMinutes": 60
    },
    "technician": { "email": "jonah.penrose@example.com" }
  }
}
```

With the API started with `INBOUND_HMAC_SECRET` and the same value in the shell:

```sh
BODY=$(cat test/fixtures/job-assigned.json)
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" |
  openssl dgst -sha256 -hmac "$INBOUND_HMAC_SECRET" | sed 's/^.* //')
curl -X POST http://127.0.0.1:3040/events/job-assigned \
  -H 'Content-Type: application/json' -H 'X-Fixwell-Event: job.assigned' \
  -H "X-Fixwell-Delivery: $(uuidgen)" -H "X-Fixwell-Timestamp: $TS" \
  -H "X-Fixwell-Signature: sha256=$SIG" --data-binary "$BODY"
```

The job is created, or its plan updated if the company already has the reference,
and assigned to the technician, in one transaction and under the same rules as the
REST routes. An existing job keeps its trade (another one is refused) and its
customer name (the one sent is ignored). The technician's e-mail must match
exactly, case included.

| Status | Meaning |
|---|---|
| 200 | `{"status":"applied","jobId":"..."}` |
| 200 | `status` is `duplicate`: this `id` was already answered 200; nothing changes |
| 200 | `status` is `superseded`: a newer event about the job was applied; nothing changes |
| 400 | Signed, but not a valid envelope or `data`, `occurred_at` more than 300 seconds ahead, or `X-Fixwell-Event` is not `type` |
| 401 | Anything wrong before or with the signature or timestamp, a body over 64 kB or a compressed one included; always the same body |
| 404 | Inbound events are off |
| 409 | The job cannot be assigned: finished or under way, of another trade, or the technician lacks its trade |
| 422 | Unknown company, or no technician of that company with that e-mail |
| 429 | More than 60 a minute from one address |
| 503 | The same `id` is being processed; send again after `Retry-After` seconds |

An `id` answered 200 is remembered for 10 minutes. A refused or failed one is not:
sent again, it is evaluated again.

An event whose `occurred_at` is older than that of the last one applied for the
same company and reference is `superseded`; an equal or newer one applies. Both
memories are in the process, at most 10,000 entries each, the oldest dropped, and
a restart forgets them. The order is also forgotten when the data is reseeded, and
an event about a job that no longer exists applies as new. Nothing creates
technicians.

### With the simulator on

The simulator works on every open job, including jobs the operations app sent, and
its periodic reseed deletes them. Run it only where the data is the demo's own.

### `job.status_changed`, outbound

```json
{
  "id": "0b8a9c4e-2f6d-4f0a-8c53-1d7e5a9b3c21",
  "type": "job.status_changed",
  "version": 1,
  "occurred_at": "2026-12-24T09:12:00.000Z",
  "source": "dispatch-api",
  "data": {
    "company": "fixwell",
    "job": {
      "reference": "FW-3001",
      "status": "EN_ROUTE",
      "technicianEmail": "jonah.penrose@example.com"
    }
  }
}
```

Sent for every company when a job is assigned or changes status through the REST
routes of this API. Not sent: what the simulator changes, and the assignment an
inbound `job.assigned` makes. A status change never waits for it.

Events go one at a time. An attempt has 3 seconds and redirects are not followed.
A 2xx is accepted; a 4xx other than 408 and 429 is final and the event is dropped;
anything else is retried after 1, 5 and 25 seconds with the same `id` and body. The
`id` is the event's; `X-Fixwell-Delivery` is new for every attempt. At most 200
events wait, the oldest dropped first. The queue is in memory, so events can be
lost; none is sent again.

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

`POST /demo/token` has its own limit of 10 a minute on top of these, and
`GET /jobs/{id}/slots`, which may cost routing calls, one of 20 a minute.
`POST /events/job-assigned` has one of 60 a minute, which replaces the budget for
writes there and also counts bodies that cannot be read. The
limits of the sockets are under [Live tracking](#connecting).

Not counted here: the OpenAPI pages and their static files (`/docs`, `/docs-json`),
the demo page and the files under it (`/demo`, `/demo/vendor/leaflet/`),
`/socket.io/`,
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
| `DEMO_TOKENS_ENABLED` | `true` offers `POST /demo/token`; default `false` (Compose: `true`) |
| `DEMO_COMPANIES` | Company slugs a demo token can be for, default `fixwell,harbourline` |
| `WS_MAX_CONNECTIONS_PER_IP` | Sockets at once per client address, 1 to 1000, default `10` |
| `WS_MAX_CONNECTIONS` | Socket server connections of all clients together, 10 to 100000, default `500` |
| `SIMULATOR_ENABLED` | `true` moves the technicians and reseeds after each round; default `false` (Compose: `true`) |
| `SIMULATOR_SPEED` | Simulated seconds per real second, 1 to 600, default `12` |
| `SIMULATOR_TICK_MS` | Milliseconds between updates, 200 to 10000, default `1000` |
| `ROUTING_PROVIDER` | `fake` (an estimate, no server called) or `osrm`; default `fake` |
| `ROUTING_API_URL` | Base URL of the OSRM-compatible API; required for `osrm` |
| `INBOUND_HMAC_SECRET` | Secret of inbound [events](#events); empty turns them off |
| `OUTBOUND_HMAC_SECRET` | Secret of outbound events; set with the address or not at all |
| `OPS_APP_WEBHOOK_URL` | Where outbound events are posted |

## Deployment

The API runs at https://api.fixwelldemo.com, on a server shared with the other
projects of the lab. That server's side of the arrangement is its public
[deployment contract](https://github.com/fixwell-demo/infra/blob/main/docs/deploying-a-project.md).

CI builds two images and, on every pull request and push, starts them with
`deploy/compose.yml`. A push to `main` that passes pushes them to
`ghcr.io/fixwell-demo/dispatch-api` (where the `buildcache` tag holds the build
cache) and hands `deploy/compose.yml` to the server:

| Tag | Stage | Used by |
|---|---|---|
| `<commit SHA>` | `runtime` | `dispatch-api`, `reset` |
| `<commit SHA>-tools` | `tools` | `dispatch-api-migrate` |

`deploy/compose.yml` has these services, all without capabilities, as a non-root
user, with a read-only filesystem and a memory limit:

| Service | What it does |
|---|---|
| `dispatch-api` | The API, the only service Traefik reaches |
| `db` | PostgreSQL, on the project's own network |
| `dispatch-api-migrate` | At every deploy: creates the `dispatch` role and database if missing, sets the role's password, rights and ownership (`dist/db/bootstrap-main.js`), applies the migrations, seeds an empty database |
| `reset` | Puts the fixtures back; the server runs it every night |

Secrets live only in `/opt/fixwell/dispatch-api/.env` on the server:
`POSTGRES_PASSWORD` and `APP_DB_PASSWORD` (required), `JWT_PUBLIC_KEY`,
`JWT_ISSUER` and `JWT_AUDIENCE` (optional), and `INBOUND_HMAC_SECRET`,
`OUTBOUND_HMAC_SECRET` and `OPS_APP_WEBHOOK_URL` (optional, see
[Events](#events)). `.env.example` describes them. Both
passwords go into connection URLs and may only hold `A-Z a-z 0-9 . _ ~ -`. A
change takes effect at the next deploy. `POSTGRES_PASSWORD` is only applied when
the database is created: changing it later also needs the password changed in
PostgreSQL, or the deploy fails.

### After the first push

The package is private when it is first published, and the server pulls without
credentials: set its visibility to public in the package settings, then re-run
the deploy job.

### When the migrate step fails

The deploy fails and the server goes back to the previous version. The deploy job
only says that the new version did not become healthy; the server's journal has
the exit code of the step that failed:

| Exit code of `dispatch-api-migrate` | Failed step |
|---|---|
| 10 | Role and database bootstrap |
| 11 | `prisma migrate deploy` |
| 12 | Seed |

A migration that fails part-way is recorded as failed, and Prisma applies nothing
past it: this deploy and every later one end with exit code 11, and so does the
server's own return to the previous version. To recover, remove the cause, undo
whatever the migration had already changed, then mark it as rolled back through
the migrate service's image, in the project directory on the server:

```sh
cd /opt/fixwell/dispatch-api
docker compose -p dispatch-api run --rm dispatch-api-migrate \
  node_modules/.bin/prisma migrate resolve --rolled-back <migration_name>
```

The next deploy applies the migration again.

### The nightly reset

`reset` replaces the data from a process of its own, so the API does not tell
open pages. They catch up at the simulator's next reset of its own, within ten
minutes at most.

To check `deploy/compose.yml` with the server's own checker (Docker Compose 5 or
later and `jq`), from a clone of
[fixwell-demo/infra](https://github.com/fixwell-demo/infra) next to this one:

```sh
bash ansible/roles/deploy/files/fixwell-deploy --check dispatch-api api.fixwelldemo.com < ../dispatch-api/deploy/compose.yml
```

## Licence

MIT
