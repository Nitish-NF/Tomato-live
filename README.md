# Tomato Live Backend

Order dispatch and live tracking: Fastify, TypeScript, PostgreSQL (Drizzle), Redis, BullMQ.

## Setup
    cp .env.example .env
    docker compose up -d
    npm ci
    npm run db:migrate
    npm run dev          # API and workers, port 5000, docs at /docs

`npm test` needs the database, Redis and `EVAL_ENABLED=true`. `npm run simulate` needs a running server.