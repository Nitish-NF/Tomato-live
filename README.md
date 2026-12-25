# Tomato Live Backend

Order dispatch and live tracking: Fastify, TypeScript, PostgreSQL (Drizzle), Redis, BullMQ.

## Setup
    cp .env.example .env
    docker compose up -d
    npm ci
    npm run db:migrate
    npm run dev          # API and workers, port 5000, docs at /docs

`npm test` needs the database, Redis and `EVAL_ENABLED=true`. `npm run simulate` needs a running server.

## Test logins
`npx tsx scripts/seed.ts --run-id demo` creates `demo.admin@tomato.local`, `demo.cust.0@tomato.local`,
`demo.owner.0@tomato.local` and `demo.rider.0@tomato.local`. The password is `EVAL_SEED_PASSWORD`
(default `EvalPass!2026`; change it on a live database). Admins cannot self-register.

## Live tracking
    curl -N -H "Authorization: Bearer $TOKEN" $URL/api/orders/$ID/track

## Feature status
| Feature | Status |
|---|---|
| M1 auth and roles | Done |
| M2 state machine, idempotency | Done. A unique key on orders also covers crash retries |
| M3 rider locations | Done (Redis GEO, 60 s offline) |
| M4 dispatch | Done (5 km radius, 30 s offers) |
| M5 tracking | Done (SSE, 1 s updates, straight-line ETA; tested with a moving rider) |
| M6 payments | Done |
| M7 AI support | Tool calling when `LLM_*` is set, otherwise a template answer. Delay reasons are rule based |
| G1 race tests | Done |
| G2 simulator | Done |
| Bonus | Rate limiting on login (30/min) and AI support (20/min) |
| OpenAPI | `/docs` with request bodies |

## AI usage log
Claude (Anthropic) reviewed the modules; wrote or rewrote the dispatch step, eval actors route,
LLM support call, simulator, contract tests and these documents; and applied fixes across payments,
riders, dispatch, tracking, auth and support.
