import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db, pool } from "../../src/db";
import { users } from "../../src/db/schema";
import { registerAuthRoutes } from "../../src/modules/auth/auth.routes";

describe("Phase 3: Auth & RBAC", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const testEmails: string[] = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    testEmails.push(email);
    return email;
  };

  beforeAll(async () => {
    app = await buildApp();

    // Minimal RBAC probe route to verify requireRole() enforcement
    app.get(
      "/api/test/admin-only",
      { preHandler: [app.requireRole(["admin"])] },
      async () => ({ success: true, scope: "admin" })
    );

    await app.ready();
  });

  afterAll(async () => {
    for (const email of testEmails) {
      await db.delete(users).where(eq(users.email, email));
    }
    await app.close();
  });

  it("registers a customer, creates a rider profile on rider role, and rejects duplicates", async () => {
    const customerEmail = uniqueEmail("cust");
    const res1 = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: customerEmail,
        password: "StrongPassword123!",
        role: "customer",
        name: "Test Customer",
      },
    });

    expect(res1.statusCode).toBe(201);
    const body1 = res1.json();
    expect(body1.success).toBe(true);
    expect(body1.data.accessToken).toBeTypeOf("string");
    expect(body1.data.user.role).toBe("customer");

    const dup = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: customerEmail,
        password: "StrongPassword123!",
        role: "customer",
      },
    });
    expect(dup.statusCode).toBe(409);

    const riderEmail = uniqueEmail("rider");
    const riderRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: riderEmail,
        password: "StrongPassword123!",
        role: "rider",
      },
    });
    expect(riderRes.statusCode).toBe(201);
    const decodedRider = app.jwt.decode<{ sub: string; role: string; riderId?: string }>(
      riderRes.json().data.accessToken
    );
    expect(decodedRider?.role).toBe("rider");
    expect(decodedRider?.riderId).toBeTruthy();
  });

  it("logs in with valid credentials and rejects invalid password or unknown email", async () => {
    const email = uniqueEmail("login");
    const password = "CorrectPassword123!";

    await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email, password, role: "restaurant" },
    });

    const okLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password },
    });
    expect(okLogin.statusCode).toBe(200);
    expect(okLogin.json().data.accessToken).toBeTypeOf("string");

    const badPass = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password: "WrongPassword999!" },
    });
    expect(badPass.statusCode).toBe(401);

    const unknownUser = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: uniqueEmail("missing"), password },
    });
    expect(unknownUser.statusCode).toBe(401);
  });

  it("enforces JWT presence, rejects expired tokens, and checks RBAC roles", async () => {
    const unauth = await app.inject({
      method: "GET",
      url: "/api/auth/me",
    });
    expect(unauth.statusCode).toBe(401);

    const customerEmail = uniqueEmail("rbac-cust");
    const reg = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: customerEmail, password: "StrongPassword123!", role: "customer" },
    });
    const customerToken: string = reg.json().data.accessToken;

    const meOk = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: `Bearer ${customerToken}` },
    });
    expect(meOk.statusCode).toBe(200);
    expect(meOk.json().data.role).toBe("customer");

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/test/admin-only",
      headers: { authorization: `Bearer ${customerToken}` },
    });
    expect(forbidden.statusCode).toBe(403);

    const expiredToken = app.jwt.sign(
      { sub: "00000000-0000-0000-0000-000000000000", role: "admin" },
      { expiresIn: -10 }
    );
    const expiredRes = await app.inject({
      method: "GET",
      url: "/api/test/admin-only",
      headers: { authorization: `Bearer ${expiredToken}` },
    });
    expect(expiredRes.statusCode).toBe(401);
  });

  it("returns 401 when JWT plugin is isolated in a standalone Fastify check", async () => {
    const mini = Fastify();
    await mini.register(import("@fastify/jwt"), { secret: "test_secret_at_least_16_chars" });
    mini.get("/protected", { preHandler: async (req) => req.jwtVerify() }, async () => ({ ok: true }));

    const res = await mini.inject({ method: "GET", url: "/protected" });
    expect(res.statusCode).toBe(401);
    await mini.close();
  });
});