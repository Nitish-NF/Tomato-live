import crypto from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { buildApp } from "../src/app";

let app: Awaited<ReturnType<typeof buildApp>>;
let actors: any;

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url, payload: payload as any, headers });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  app = await buildApp();
  const near = { lat: 28.4, lng: 77.3 };
  actors = (await post("/api/eval/actors", { riders: 1, restaurants: 1, customers: 1, near })).json();
});
afterAll(() => app.close());

const newOrder = (key: string) =>
  post(
    "/api/orders",
    { restaurantId: actors.restaurants[0].id, total: 250, dropLat: 28.41, dropLng: 77.31 },
    { ...bearer(actors.customers[0].token), "idempotency-key": key }
  );

function webhook(orderId: string, amount: number, secret = process.env.WEBHOOK_SECRET ?? "whsec_aiopen_r2_test") {
  const raw = JSON.stringify({ id: `evt_${orderId}_${amount}`, type: "payment.succeeded", data: { order_id: orderId, amount } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return post("/api/payments/webhook", raw, { "content-type": "application/json", "x-signature": `t=${t},v1=${v1}` });
}

test("parallel requests with one key create one order", async () => {
  const key = crypto.randomUUID();
  const results = await Promise.all([newOrder(key), newOrder(key), newOrder(key)]);
  expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
});

test("webhook rejects forged and wrong amount, ignores replay", async () => {
  const { id } = (await newOrder(crypto.randomUUID())).json();
  expect((await webhook(id, 250, "wrong-secret")).statusCode).toBe(401);
  expect((await webhook(id, 1)).statusCode).toBe(400);
  expect((await webhook(id, 250)).json().data.duplicate).toBe(false);
  expect((await webhook(id, 250)).json().data.duplicate).toBe(true);
});

test("illegal transitions and unpaid acceptance are rejected", async () => {
  const { id } = (await newOrder(crypto.randomUUID())).json();
  const move = (status: string) =>
    post(`/api/orders/${id}/status`, { status }, bearer(actors.restaurants[0].token));
  expect((await move("READY")).statusCode).toBe(409);
  expect((await move("ACCEPTED")).statusCode).toBe(409);
});

test("admin cannot be self-registered", async () => {
  const res = await post("/api/auth/register", { email: `a-${Date.now()}@x.com`, password: "password123", role: "admin" });
  expect(res.statusCode).toBe(400);
});
