import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { pool } from "../../src/db";

describe("GET /health integration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    // databasePlugin and redisPlugin already close pool and Redis on app.close()
    await app.close();
  });

  it("returns 200 when both PostgreSQL and Redis are healthy", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      status: "ok",
      checks: {
        postgres: "up",
        redis: "up",
      },
    });
  });

  it("returns 503 degraded when PostgreSQL probe fails", async () => {
    vi.spyOn(pool, "query").mockRejectedValueOnce(new Error("connection refused"));

    const res = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      success: false,
      status: "degraded",
      checks: {
        postgres: "down",
        redis: "up",
      },
    });
  });

  it("returns 503 degraded when Redis PING fails", async () => {
    vi.spyOn(app.redis, "ping").mockRejectedValueOnce(new Error("READONLY replica"));

    const res = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      success: false,
      status: "degraded",
      checks: {
        postgres: "up",
        redis: "down",
      },
    });
  });

  it("returns 503 degraded when both dependencies fail", async () => {
    vi.spyOn(pool, "query").mockRejectedValueOnce(new Error("pg down"));
    vi.spyOn(app.redis, "ping").mockRejectedValueOnce(new Error("redis down"));

    const res = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      success: false,
      status: "degraded",
      checks: {
        postgres: "down",
        redis: "down",
      },
    });
  });
});