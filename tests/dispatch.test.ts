import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { offers, orders, riders } from "../src/db/schema";
import { LocationService } from "../src/modules/riders/location.service";
import { dispatchNext } from "../src/workers/dispatch-next";
import { expireOverdueOffers } from "../src/workers/offer-expiry.worker";

let app: Awaited<ReturnType<typeof buildApp>>;
let location: LocationService;
beforeAll(async () => {
  app = await buildApp();
  location = new LocationService(app.redis);
});
afterAll(() => app.close());

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const post = (url: string, token: string, payload: object = {}, headers = {}) =>
  app.inject({ method: "POST", url, payload, headers: { ...bearer(token), ...headers } });

// Each scenario gets its own random area so leftover riders cannot interfere
async function setup(riderCount: number, capacity = 2) {
  const near = { lat: Math.random() * 100 - 50, lng: Math.random() * 300 - 150 };
  const actors = (
    await app.inject({
      method: "POST",
      url: "/api/eval/actors",
      payload: { riders: riderCount, restaurants: 1, customers: 1, near, rider_capacity: capacity },
    })
  ).json();
  for (const [i, r] of actors.riders.entries()) {
    await post(`/api/riders/${r.id}/location`, r.token, { lat: near.lat + i * 0.001, lng: near.lng });
  }
  const restaurant = actors.restaurants[0];
  const create = async (key: string = crypto.randomUUID()) =>
    (
      await post(
        "/api/orders",
        actors.customers[0].token,
        { restaurantId: restaurant.id, total: 100, dropLat: near.lat, dropLng: near.lng },
        { "idempotency-key": key }
      )
    ).json().id as string;
  const move = (id: string, status: string) => post(`/api/orders/${id}/status`, restaurant.token, { status });
  const readyOrder = async () => {
    const id = await create();
    // Payment is covered in contract.test.ts
    await db.update(orders).set({ status: "READY" }).where(eq(orders.id, id));
    return id;
  };
  return { riders: actors.riders as { id: string; token: string }[], create, move, readyOrder };
}

const pending = (orderId: string) =>
  db.select().from(offers).where(and(eq(offers.orderId, orderId), eq(offers.status, "PENDING")));
const accept = (r: { id: string; token: string }, offerId: string) =>
  post(`/api/riders/${r.id}/offers/${offerId}/accept`, r.token);
const load = async (id: string) =>
  (await db.select().from(riders).where(eq(riders.id, id)))[0]!.activeCount;

test("an expired offer moves to the next rider", async () => {
  const s = await setup(2);
  const id = await s.readyOrder();
  await dispatchNext(id, location);
  const [first] = await pending(id);
  expect(first!.riderId).toBe(s.riders[0]!.id);
  await db.update(offers).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(offers.id, first!.id));
  expect((await accept(s.riders[0]!, first!.id)).statusCode).toBe(409);
  await expireOverdueOffers();
  await dispatchNext(id, location);
  expect((await pending(id))[0]!.riderId).toBe(s.riders[1]!.id);
});

test("a rejected offer moves to the next rider", async () => {
  const s = await setup(2);
  const id = await s.readyOrder();
  await dispatchNext(id, location);
  const [first] = await pending(id);
  await post(`/api/dispatch/offers/${first!.id}/reject`, s.riders[0]!.token);
  await dispatchNext(id, location);
  expect((await pending(id))[0]!.riderId).toBe(s.riders[1]!.id);
});

test("offline riders get no offer and the timeout is 60 seconds", async () => {
  const s = await setup(1);
  const key = `riders:heartbeat:${s.riders[0]!.id}`;
  expect(await app.redis.ttl(key)).toBeLessThanOrEqual(60);
  await app.redis.del(key); // same effect as the TTL running out
  expect(await dispatchNext(await s.readyOrder(), location)).toBe(false);
});

test("cancelling withdraws the offer and frees capacity", async () => {
  const s = await setup(1);
  const open = await s.readyOrder();
  await dispatchNext(open, location);
  const [offer] = await pending(open);
  expect((await s.move(open, "CANCELLED")).statusCode).toBe(200);
  expect((await accept(s.riders[0]!, offer!.id)).statusCode).toBe(409);

  const taken = await s.readyOrder();
  await dispatchNext(taken, location);
  await accept(s.riders[0]!, (await pending(taken))[0]!.id);
  expect(await load(s.riders[0]!.id)).toBe(1);
  await s.move(taken, "CANCELLED");
  expect(await load(s.riders[0]!.id)).toBe(0);
});

test("race: parallel dispatch and accept give one offer and one winner", async () => {
  const s = await setup(5);
  const id = await s.readyOrder();
  await Promise.all(Array.from({ length: 10 }, () => dispatchNext(id, location)));
  const live = await pending(id);
  expect(live.length).toBe(1);
  const rider = s.riders.find((r) => r.id === live[0]!.riderId)!;
  const results = await Promise.all(Array.from({ length: 5 }, () => accept(rider, live[0]!.id)));
  expect(results.filter((r) => r.statusCode === 200).length).toBe(1);
  expect(await load(rider.id)).toBe(1);
});

test("race: a rider never exceeds capacity", async () => {
  const s = await setup(1, 1);
  const rider = s.riders[0]!;
  const made = [];
  for (const id of [await s.readyOrder(), await s.readyOrder()]) {
    const [offer] = await db
      .insert(offers)
      .values({ orderId: id, riderId: rider.id, expiresAt: new Date(Date.now() + 30_000) })
      .returning();
    made.push(offer!.id);
  }
  const results = await Promise.all(made.map((o) => accept(rider, o)));
  expect(results.filter((r) => r.statusCode === 200).length).toBe(1);
  expect(await load(rider.id)).toBe(1);
});

test("a retry after a crash does not duplicate the order", async () => {
  const s = await setup(0);
  const key = crypto.randomUUID();
  const first = await s.create(key);
  await app.redis.ping();
  const { idempotencyKeys } = await import("../src/db/schema");
  await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key)); // response never saved
  expect(await s.create(key)).toBe(first);
});

test("docs list request bodies and support is rate limited", async () => {
  const doc = (await app.inject("/docs/json")).json();
  expect(doc.paths["/api/orders"].post.requestBody).toBeDefined();
  const ip = { "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.1.1` };
  const codes = [];
  for (let i = 0; i < 21; i++) {
    codes.push((await app.inject({ method: "POST", url: "/api/support/ask", headers: ip, payload: {} })).statusCode);
  }
  expect(codes[20]).toBe(429);
});
