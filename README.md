# Tomato Live Backend

Order dispatch and live tracking backend built with Fastify, TypeScript, PostgreSQL, Drizzle ORM, Redis, and BullMQ.

## Local Setup
1. Copy `.env.example` to `.env` and fill in secrets.
2. Start dependencies: `docker compose up -d`
3. Install dependencies: `npm install`
4. Run migrations: `npm run db:migrate`
5. Start server: `npm run dev`