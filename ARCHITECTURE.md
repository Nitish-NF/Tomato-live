# Architecture

## System
```mermaid
flowchart LR
  C[Customer, restaurant, rider] --> API[api-server: Fastify]
  P[Mock payment provider] -- signed webhook --> API
  API --> PG[(PostgreSQL)]
  API --> R[(Redis)]
  API -- SSE --> C
  PG --> OP[Outbox publisher] --> Q[BullMQ queues] --> W[worker service]
  W --> PG
  W --> R
  API -- tool call --> L[LLM]
```
## Deployment
Four Railway services in one project: `api-server`, `worker`, PostgreSQL and Redis. The API and worker
are one codebase with different start commands, communicating only through PostgreSQL and Redis.
This keeps background work away from request handling and lets each restart on its own. If the worker
stops, orders are not offered to riders until it returns. Locally, `RUN_IN_PROCESS_WORKERS=true` runs
both in one process.

## Request and dispatch flow
```mermaid
sequenceDiagram
  participant C as Customer
  participant A as API
  participant W as Worker
  participant D as Rider
  C->>A: Create order (PLACED)
  A->>A: Signed payment webhook
  A->>A: Restaurant sets ACCEPTED, then READY
  W->>W: Every second, find READY orders without an offer
  W->>D: 30 s offer to the nearest free rider
  D->>A: Accept, PICKED_UP, DELIVERED
  A-->>C: Status, location and ETA over SSE
```
Dispatch never runs inside an HTTP request.

## Data model
```mermaid
erDiagram
  users ||--o| riders : "is"
  users ||--o{ restaurants : owns
  users ||--o{ orders : places
  restaurants ||--o{ orders : receives
  orders ||--|| payments : has
  orders ||--o{ offers : "offered by"
  riders ||--o{ offers : receives
  orders ||--o| assignments : "assigned in"
  riders ||--o{ assignments : carries
```
Standalone tables: `idempotency_keys`, `webhook_events`, `outbox_events`.

## Redis responsibilities
- `riders:geo`: rider positions for nearest-rider search.
- `riders:heartbeat:<id>`: expires after 60 s, so silent riders are offline.
- BullMQ queue storage and rate-limit counters.

## BullMQ workers
- Offer job (every second): expire overdue offers, then offer each waiting `READY` order.
- Domain events worker: consumes published events and logs them.

## Transactional outbox
The state change and its event are written in one transaction. A publisher reads unpublished rows with
`FOR UPDATE SKIP LOCKED`, adds them to the queue using the row ID as job ID, then marks them published.
Delivery is at least once.

## Idempotency and duplicate assignment
- A unique `(key, endpoint)` row lets one request run; others wait and replay its response.
- A unique `(customer_id, idempotency_key)` on orders covers crash retries.
- Webhook event IDs are a primary key, so replays change nothing.
- Dispatch and accept lock the order row; `assignments.order_id` is unique.

## Rider capacity and offer expiry
- Dispatch offers only if `active_count + live offers < capacity`.
- Accept increments `active_count` only while below capacity, in the same transaction as the assignment.
- Offers last 30 s. Never-offered riders go first; a rider is not re-offered the same order within 60 s.
- Delivery or cancellation frees the slot; cancellation also withdraws live offers.

## Trade-offs and limitations
- Scanning every second is simple and self-healing, but adds up to 1 s of delay and will not scale far.
- Tracking polls once a second per stream; Redis Pub/Sub would scale better.
- ETA is straight-line distance at 25 km/h; the radius is fixed at 5 km.
- The client sends the order total because there is no menu.
- Location pings also write to PostgreSQL.
- AI delay categories are rules; the LLM only words the answer and falls back to a template.