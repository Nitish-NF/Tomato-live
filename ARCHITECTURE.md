# Architecture

```mermaid
flowchart LR
  C[Clients] --> API[Fastify API]
  API --> PG[(PostgreSQL)]
  API --> R[(Redis: GEO, heartbeats, queues)]
  PG --> OB[Outbox publisher] --> R
  R --> W[Offer job, every 1 s]
  W --> PG
  API -- SSE --> C
```

One deployable; workers run in the API process when `RUN_IN_PROCESS_WORKERS=true`.

## Data model
users (role) → riders (capacity, active_count), restaurants (owner). orders → payments (1:1),
offers (one per order and rider), assignments (1 per order). Also idempotency_keys,
webhook_events (event id is the key) and outbox_events.

## Dispatch safety
The order row is locked for dispatch and accept. Capacity is raised with a conditional update.
`assignments.order_id` is unique. Riders are locked with SKIP LOCKED while being offered.

## Trade-offs
- Dispatch scans waiting READY orders each second: simple and self-healing, but up to 1 s delay.
- Tracking polls once a second per stream; Redis Pub/Sub would scale better.
- ETA uses straight-line distance at 25 km/h.
- The order total is sent by the client because there is no menu.
- Location pings also write to PostgreSQL; this could be dropped at higher volume.
