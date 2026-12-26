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
npm run dev        # API and workers on http://localhost:5000, docs at /docs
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
| `RUN_IN_PROCESS_WORKERS` | `true` runs workers inside the API process |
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

Password: **TODO: add the reviewer password**. Admins cannot self-register.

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
Never run `npm test` against the live database.

Results recorded during development on a local machine:
- Test suite: 35 of 35 passed.
- Simulator: 300 orders, 100 riders, 300 delivered, 0 double assignments, 0 over capacity, 26 s.

TODO: rerun on the final commit and on the live link, and update these numbers.

## Deployment
Live URL: **TODO**

Build `npm run build`, pre-deploy `npm run db:migrate`, start `npm start`.

## AI usage log
Claude (Anthropic) was used to:
- review the modules and point out contract, security and concurrency problems;
- write the dispatch step, eval actors hook, LLM support call, rate limiting, simulator and new tests;
- apply fixes to payments, riders, dispatch, orders, tracking, auth and support, and adapt older tests;
- draft this README and ARCHITECTURE.md, and explain the code.

What I implemented myself: **TODO (write this in your own words)**