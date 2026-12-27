// Usage: node scripts/contract-check.mjs [baseUrl]
import crypto from "node:crypto";
const BASE = (process.argv[2] ?? "http://localhost:5000").replace(/\/$/, "");
const SECRET = "whsec_aiopen_r2_test";
let failed = 0;
const check = (name, ok, info = "") => {
  if (!ok) failed++;
  console.log(ok ? "PASS " : "FAIL ", name, ok ? "" : info);
};
async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const show = (r) => `${r.status} ${JSON.stringify(r.data)}`;

const near = { lat: 28 + Math.random(), lng: 77 + Math.random() };
const actors = await call("POST", "/api/eval/actors", {
  body: { riders: 1, restaurants: 1, customers: 1, near, rider_capacity: 2 },
});
const [rider] = actors.data?.riders ?? [];
const [restaurant] = actors.data?.restaurants ?? [];
const [customer] = actors.data?.customers ?? [];
check("eval actors shape", Boolean(rider?.id && rider.token && rider.capacity === 2 && restaurant?.token && customer?.token), show(actors));
if (!rider || !restaurant || !customer) process.exit(1);

const ping = await call("POST", `/api/riders/${rider.id}/location`, { token: rider.token, body: near });
check("rider location", ping.status === 200, show(ping));

const key = crypto.randomUUID();
const request = {
  token: customer.token,
  headers: { "idempotency-key": key },
  body: { restaurantId: restaurant.id, total: 250, dropLat: near.lat + 0.01, dropLng: near.lng },
};
const order = await call("POST", "/api/orders", request);
const id = order.data?.id;
check("order has id, status, total", Boolean(id && order.data.status === "PLACED" && order.data.total === 250), show(order));
const again = await call("POST", "/api/orders", request);
check("same Idempotency-Key gives same order", again.data?.id === id, show(again));
const got = await call("GET", `/api/orders/${id}`, { token: customer.token });
check("GET order", got.data?.id === id && got.data.total === 250, show(got));

const move = (token, status) => call("POST", `/api/orders/${id}/status`, { token, body: { status } });
check("accept before payment is rejected", (await move(restaurant.token, "ACCEPTED")).status === 409);

const event = JSON.stringify({ id: `evt_${key}`, type: "payment.succeeded", data: { order_id: id, amount: 250 } });
const hook = (secret) => {
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${event}`).digest("hex");
  return call("POST", "/api/payments/webhook", { body: event, headers: { "x-signature": `t=${t},v1=${v1}` } });
};
check("forged webhook rejected", (await hook("wrong")).status === 401);
const paid = await hook(SECRET);
check("signed webhook accepted", paid.status === 200, show(paid));
const replay = await hook(SECRET);
check("replayed webhook ignored", replay.data?.data?.duplicate === true, show(replay));

check("restaurant accepts", (await move(restaurant.token, "ACCEPTED")).status === 200);
check("restaurant marks ready", (await move(restaurant.token, "READY")).status === 200);

let offer;
for (let i = 0; i < 20 && !offer; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const res = await call("GET", `/api/riders/${rider.id}/offers`, { token: rider.token });
  offer = res.data?.offers?.find((o) => o.order_id === id);
}
check("rider gets offer within 10 s (workers running)", Boolean(offer?.offer_id));
if (offer) {
  const won = await call("POST", `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { token: rider.token });
  check("rider accepts offer", won.status === 200, show(won));
}

const abort = new AbortController();
const timer = setTimeout(() => abort.abort(), 10_000);
try {
  const res = await fetch(`${BASE}/api/orders/${id}/track`, {
    headers: { authorization: `Bearer ${customer.token}` },
    signal: abort.signal,
  });
  const chunk = new TextDecoder().decode((await res.body.getReader().read()).value);
  check("tracking stream sends events", res.headers.get("content-type")?.includes("text/event-stream") && chunk.startsWith("data:"), chunk);
} catch (err) {
  check("tracking stream sends events", false, err.message);
}
clearTimeout(timer);
abort.abort();

const docs = await fetch(`${BASE}/docs`);
check("OpenAPI docs at /docs", docs.ok, String(docs.status));
console.log(`\n${failed} check(s) failed`);
process.exit(failed ? 1 : 0);
