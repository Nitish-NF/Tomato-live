import "dotenv/config";
import crypto from "node:crypto";

// Needs EVAL_ENABLED=true on the server
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5000";
const SECRET = process.env.WEBHOOK_SECRET ?? "whsec_aiopen_r2_test";
const ORDERS = Number(process.env.SIM_ORDERS ?? 200);
const RIDERS = Number(process.env.SIM_RIDERS ?? 100);
const TIMEOUT_MS = Number(process.env.SIM_TIMEOUT_MS ?? 300_000);
const CENTER = { lat: 28.4089, lng: 77.3178 };

type Actor = { id: string; token: string; capacity: number };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const near = () => ({
  lat: CENTER.lat + (Math.random() - 0.5) * 0.02,
  lng: CENTER.lng + (Math.random() - 0.5) * 0.02,
});

async function call(path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: typeof body === "string" ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as any };
}

async function must(...args: Parameters<typeof call>) {
  const res = await call(...args);
  if (!res.ok) throw new Error(`${args[0]} ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
}

async function main() {
  const actors = await must("/api/eval/actors", undefined, {
    riders: RIDERS,
    restaurants: 10,
    customers: 20,
    near: CENTER,
    rider_capacity: 2,
  });

  const assigned = new Map<string, string>(); // orderId -> riderId
  const restaurantOf = new Map<string, Actor>();
  let delivered = 0;
  let doubles = 0;
  let overCapacity = 0;
  let errors = 0;
  let running = true;

  async function deliver(rider: Actor, orderId: string, done: () => void) {
    await sleep(2_000 + Math.random() * 3_000);
    await must(`/api/orders/${orderId}/status`, rider.token, { status: "PICKED_UP" });
    await sleep(2_000 + Math.random() * 3_000);
    done(); // free the local slot before the server does
    await must(`/api/orders/${orderId}/status`, rider.token, { status: "DELIVERED" });
    delivered++;
  }

  async function riderLoop(rider: Actor) {
    let load = 0;
    let lastPing = 0;
    let position = near();
    while (running) {
      try {
        if (Date.now() - lastPing >= 5_000) {
          lastPing = Date.now();
          position = {
            lat: position.lat + (Math.random() - 0.5) * 0.001,
            lng: position.lng + (Math.random() - 0.5) * 0.001,
          };
          await must(`/api/riders/${rider.id}/location`, rider.token, position);
        }
        const { offers } = await must(`/api/riders/${rider.id}/offers`, rider.token);
        for (const offer of offers) {
          const path = `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`;
          const res = await call(path, rider.token, {});
          if (!res.ok) continue; // 409 is expected when full or already taken
          if (assigned.has(offer.order_id)) doubles++;
          assigned.set(offer.order_id, rider.id);
          if (++load > rider.capacity) overCapacity++;
          void deliver(rider, offer.order_id, () => load--).catch((e) => {
            errors++;
            console.error(e.message);
          });
        }
      } catch (e) {
        errors++;
        console.error((e as Error).message);
      }
      await sleep(1_000);
    }
  }

  const loops = (actors.riders as Actor[]).map(riderLoop);

  async function placeOrder(i: number) {
    const customer: Actor = actors.customers[i % actors.customers.length];
    const restaurant: Actor = actors.restaurants[i % actors.restaurants.length];
    const order = await must(
      "/api/orders",
      customer.token,
      { restaurantId: restaurant.id, total: 250, dropLat: near().lat, dropLng: near().lng },
      { "idempotency-key": crypto.randomUUID() }
    );
    restaurantOf.set(order.id, restaurant);

    const raw = JSON.stringify({
      id: `evt_${order.id}`,
      type: "payment.succeeded",
      data: { order_id: order.id, amount: order.total },
    });
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex");
    await must("/api/payments/webhook", undefined, raw, { "x-signature": `t=${t},v1=${v1}` });

    for (const status of ["ACCEPTED", "READY"]) {
      await must(`/api/orders/${order.id}/status`, restaurant.token, { status });
    }
  }

  const started = Date.now();
  let next = 0;
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      while (next < ORDERS) {
        await placeOrder(next++).catch((e) => {
          errors++;
          console.error(e.message);
        });
      }
    })
  );

  while (delivered < restaurantOf.size && Date.now() - started < TIMEOUT_MS) await sleep(1_000);
  running = false;
  await Promise.all(loops);

  console.log({
    created: restaurantOf.size,
    assigned: assigned.size,
    delivered,
    doubleAssignments: doubles,
    overCapacity,
    errors,
    seconds: Math.round((Date.now() - started) / 1000),
  });
  const passed = delivered === ORDERS && !doubles && !overCapacity && !errors;
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
