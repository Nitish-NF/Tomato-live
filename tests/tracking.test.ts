import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { offers, orders } from "../src/db/schema";
import { LocationService } from "../src/modules/riders/location.service";
import { dispatchNext } from "../src/workers/dispatch-next";

test("the stream follows a moving rider, updates the ETA and closes on delivery", async () => {
  const app = await buildApp();
  const base = await app.listen({ port: 0, host: "127.0.0.1" });
  const near = { lat: Math.random() * 100 - 50, lng: Math.random() * 300 - 150 };

  const post = async (url: string, token: string, payload: object = {}, headers = {}) =>
    (
      await app.inject({
        method: "POST",
        url,
        payload,
        headers: { authorization: `Bearer ${token}`, ...headers },
      })
    ).json();

  const actors = (
    await app.inject({
      method: "POST",
      url: "/api/eval/actors",
      payload: { riders: 1, restaurants: 1, customers: 1, near },
    })
  ).json();
  const [rider] = actors.riders;
  const [restaurant] = actors.restaurants;
  const [customer] = actors.customers;
  const ping = (lat: number) => post(`/api/riders/${rider.id}/location`, rider.token, { lat, lng: near.lng });
  const move = (token: string, id: string, status: string) =>
    post(`/api/orders/${id}/status`, token, { status });

  await ping(near.lat);
  const { id } = await post(
    "/api/orders",
    customer.token,
    { restaurantId: restaurant.id, total: 100, dropLat: near.lat + 0.1, dropLng: near.lng },
    { "idempotency-key": crypto.randomUUID() }
  );
  await db.update(orders).set({ status: "READY" }).where(eq(orders.id, id));
  await dispatchNext(id, new LocationService(app.redis));
  const [offer] = await db.select().from(offers).where(eq(offers.orderId, id));
  await post(`/api/riders/${rider.id}/offers/${offer!.id}/accept`, rider.token);
  await move(rider.token, id, "PICKED_UP");

  const res = await fetch(`${base}/api/orders/${id}/track`, {
    headers: { authorization: `Bearer ${customer.token}` },
  });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const next = async (): Promise<any> => {
    while (!buffer.includes("\n\n")) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
    const [event, ...rest] = buffer.split("\n\n");
    buffer = rest.join("\n\n");
    return JSON.parse(event!.replace("data: ", ""));
  };
  const until = async (match: (e: any) => boolean) => {
    for (let e = await next(); e; e = await next()) if (match(e)) return e;
    throw new Error("stream ended early");
  };
  const at = (lat: number) => (e: any) => Math.abs(e.riderLocation?.latitude - lat) < 0.0005;

  const start = await until(at(near.lat));
  await ping(near.lat + 0.05);
  const middle = await until(at(near.lat + 0.05));
  await ping(near.lat + 0.09);
  const close = await until(at(near.lat + 0.09));
  console.log("ETA minutes:", start.etaMinutes, middle.etaMinutes, close.etaMinutes);
  expect(middle.etaMinutes).toBeLessThan(start.etaMinutes);
  expect(close.etaMinutes).toBeLessThan(middle.etaMinutes);

  await move(rider.token, id, "DELIVERED");
  await until((e) => e.status === "DELIVERED");
  expect(await next()).toBeNull();
  await app.close();
});
