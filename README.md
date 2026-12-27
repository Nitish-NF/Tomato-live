# Tomato Live

Backend for food-order dispatch and live tracking. When food is `READY`, it offers the order to the nearest
free rider, moves on if they do not accept in 30 seconds, and streams status, location and ETA to the customer.

## Technology stack
TypeScript, Fastify, PostgreSQL with Drizzle ORM, Redis (GEO), BullMQ, Zod, Vitest.

## Local setup
Needs Node.js 22+ and Docker.

```bash
cp .env.example .env
docker compose up -d
npm ci
npm run db:migrate
npm run dev        # API and workers (RUN_IN_PROCESS_WORKERS=true) on http://localhost:5000, docs at /docs
```

## Environment variables
See `.env.example`.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 5000) |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL and Redis connections |
| `JWT_SECRET` | At least 16 characters |
| `WEBHOOK_SECRET` | Payment signature secret; `whsec_aiopen_r2_test` for evaluation |
| `EVAL_ENABLED` | `true` enables `/api/eval/*`. The actors hook needs no login |
| `RUN_IN_PROCESS_WORKERS` | `true` for local single-process runs; `false` when the worker is a separate service |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | OpenAI-compatible model for AI support (optional) |

## API endpoints
| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/auth/register`, `/api/auth/login` | public | Get a token |
| `POST /api/orders` (`Idempotency-Key`) | customer | Place an order |
| `GET /api/orders/:id` | participants | Order with `id`, `status`, `total` |
| `POST /api/orders/:id/status` | role based | Change status |
| `GET /api/orders/:id/track` | participants | Server-sent events |
| `POST /api/riders/:id/location` | rider | Location ping |
| `GET /api/riders/:id/offers` | rider | `{"offers":[{"offer_id","order_id"}]}` |
| `POST /api/riders/:id/offers/:offerId/accept` | rider | Accept an offer |
| `POST /api/payments/webhook` | signed | `X-Signature: t=<seconds>,v1=<hmac>` |
| `POST /api/support/ask` | signed in | `{"orderId","question"}` |
| `POST /api/eval/actors` | evaluation | Create test actors |

Examples:

```bash
curl -X POST $URL/api/orders -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: order-1" \
  -H "Content-Type: application/json" \
  -d '{"restaurantId":"<uuid>","total":250,"dropLat":28.42,"dropLng":77.32}'

curl -N -H "Authorization: Bearer $TOKEN" $URL/api/orders/$ORDER_ID/track
```

Webhook body: `{"id":"evt_1","type":"payment.succeeded","data":{"order_id":"<uuid>","amount":250}}`.
The signature is HMAC-SHA256 of `<t>.<raw body>`. A replayed event is ignored and returns `200` with `duplicate: true`.

Errors use one format: `{"success":false,"error":{"code","message"}}`.

## Test logins
Create them with `npx tsx scripts/seed.ts --run-id demo` (set `EVAL_SEED_PASSWORD` first on the live database).

| Role | Email |
|---|---|
| Admin | `demo.admin@tomato.local` |
| Customer | `demo.cust.0@tomato.local` |
| Restaurant | `demo.owner.0@tomato.local` |
| Rider | `demo.rider.0@tomato.local` |

test login Password: **76547788144D5AD5B1C70EA537FE2FFA61495562A98F13D0**

**Note:** For security reasons, the demo password cannot be used to log in to the Admin account. It is intended only for Customer, Restaurant, and Rider demo accounts.

These credentials are provided for demonstration and evaluation purposes only. Admin accounts cannot self-register.

## Feature status
| Feature | Status |
|---|---|
| M1 auth, roles, validation, errors | Complete |
| M2 state machine, idempotent creation | Complete |
| M3 rider locations, 60 s offline | Complete |
| M4 dispatch | Complete |
| M5 live tracking and ETA | Complete (straight-line ETA) |
| M6 payment webhook | Complete |
| M7 AI support and delay classification | Partial: LLM tool calling words the answer; delay categories are rule based |
| G1 race tests, G2 simulator | Complete |
| Bonus: rate limiting | Complete (login and support) |
| Bonus: order batching, surge-aware assignment | Planned |

## Testing
```bash
npm test                                   # needs PostgreSQL, Redis, EVAL_ENABLED=true; stop `npm run dev`
SIM_ORDERS=300 npm run simulate            # needs a running server
```
Check the required contract on any running deployment:

```bash
node scripts/contract-check.mjs                                  # local
node scripts/contract-check.mjs https://tomato-live-production-15ed4a48.up.railway.app  # live
```

AI support check (PowerShell, needs the `LLM_*` variables):

```powershell
powershell -ExecutionPolicy Bypass -File .\test-support.ps1
```

Never run `npm test` against the live database.

Results recorded during development on a local machine:
- Test suite: 35 of 35 passed.
- Contract check: 15 of 15 passed.

## Deployment
Live URL: https://tomato-live-production-15ed4a48.up.railway.app

Railway, one project with four services in the same region:

| Service | Start command | Notes |
|---|---|---|
| `api-server` | `npm start` | Public domain, pre-deploy `npm run db:migrate`, healthcheck `/health` |
| `worker` | `npm run worker` | No domain or healthcheck |
| `Postgres` | managed | |
| `Redis` | managed | |

Both app services use build command `npm run build` and these variables: `NODE_ENV=production`,
`DATABASE_URL=${{Postgres.DATABASE_URL}}`, `REDIS_URL=${{Redis.REDIS_URL}}`, the same `JWT_SECRET`
and `RUN_IN_PROCESS_WORKERS=false`. `api-server` also needs `WEBHOOK_SECRET`, `EVAL_ENABLED=true`
and the `LLM_*` variables.

### Production Contract Test

- Environment: Railway deployment
- Contract checks: 14
- Passed: 14
- Failed: 0
- Result: All contract checks passed.

Verified order creation, idempotency, payment webhook security,
restaurant lifecycle, automatic rider dispatch, rider acceptance,
live tracking, and OpenAPI documentation.

## AI Usage Log
AI tools were used throughout the development of Tomato-live as coding assistants, architectural reviewers, debugging tools, and documentation assistants.
## AI Contributions
Claude (Anthropic) was used to:
- Review the architecture and identify API contract, security, reliability, and concurrency issues.
- Generate initial implementations for dispatch, evaluation actors, LLM-based customer support, rate limiting, simulation, and automated tests.
- Suggest and generate improvements for authentication, orders, riders, payments, dispatch, tracking, and support modules.
- Debug implementation errors and adapt existing tests to updated functionality.
- Explain concepts such as idempotency, database transactions, distributed locking, asynchronous processing, retries, and event-driven architecture.
- Draft and review README.md and ARCHITECTURE.md.
## My Contributions
I was responsible for:
- Defining the problem statement, functional requirements, API contracts, and technology stack.
- Planning the overall architecture and breaking development into implementation phases.
- Setting up the project structure, development environment, PostgreSQL, Redis, BullMQ, and Railway deployment.
- Directing AI-assisted implementation, integrating generated modules, and resolving integration issues.
- Configuring environment variables, database migrations, Git version control, and deployment workflows.
- Running automated tests, API contract checks, and end-to-end testing against local and deployed environments.
- Investigating failures through terminal output, application logs, database responses, and API responses.
- Making architectural decisions, selecting implementation approaches, and deciding which changes to accept or reject.
- Iteratively improving the application based on testing results and identified requirements.
## Development Approach
The project followed an AI-assisted, human-directed development process. AI accelerated implementation, code review, debugging, and documentation, while I directed the development workflow, managed integration, tested functionality, and made final technical decisions.
