// Run: node worker/tests/supercoach-preseason.test.mjs
// Checks that 2027 starting prices are picked up before round 1, served with 2026 scores, and replaced by round 1.
import assert from "node:assert/strict";
import worker from "../ask-worker.js";

const kv = new Map();
const env = {
  SEASON: "2027",
  ALLOWED_ORIGIN: "https://www.forty20.au",
  STATUS: {
    async get(k, type) { const v = kv.has(k) ? kv.get(k) : null; return v != null && type === "json" ? JSON.parse(v) : v; },
    async put(k, v) { kv.set(k, String(v)); },
  },
};

// 2026 season already finished in KV (as on the live Worker: year 2026, round 27).
kv.set("sc:2026:state", JSON.stringify({ lastRd: 27, lastAt: 0, hash: "x" }));
kv.set("sc:2026:summary", JSON.stringify({
  year: 2026, lastRd: 27, players: {
    "Euan Aitken": { team: "STH", pos: ["2RF"], h: [[1, 58, 61, 48, 1, 48]], price: 507100, be: 0, spc: -35700, g: 18, avg: 60.5, a3: 61.7, m3: 59, am: 60.7, f5: 44, base: 46.9, fav: 47.6, f3: 46.7, ppm: 1 },
    "Retired Player": { team: "SYD", pos: ["FRF"], h: [[1, 30, 50, 30, 1, 25]], price: 300000, be: 0, spc: 0, g: 1, avg: 30, a3: 30, m3: 50, am: 50, f5: 30, base: 30, fav: 25, f3: 25, ppm: 0.6 },
  },
}));

const row = (name, team, pos1, price, rd = "Totals", extra = {}) => ({ Name2: name, Team: team, Posn1: pos1, Posn2: "", Price: String(price), StartPrice: String(price), EndPrice: String(price), Rd: rd, ...extra });
let round1 = false;
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  if (u.hostname.endsWith("nrlsupercoachstats.com")) {
    const year = u.searchParams.get("year");
    const rd = JSON.parse(u.searchParams.get("filters") || "{}").rules?.[0]?.data;
    let rows = [];
    if (year === "2027" && rd === "Totals") rows = [row("Aitken, Euan", "STH", "2RF", 571100), row("Addo-Carr, Josh", "WST", "CTW", 417000)];
    if (year === "2027" && rd === "01" && round1) rows = [row("Aitken, Euan", "STH", "2RF", 571100, "01", { EndPrice: "580000", Mins: "80", Score: "70", Base: "50" })];
    return new Response(JSON.stringify({ rows }), { status: 200 });
  }
  return new Response("no", { status: 404 });
};

async function tick(iso) {
  const waits = [];
  await worker.scheduled({ scheduledTime: Date.parse(iso) }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
async function served() {
  const r = await worker.fetch(new Request("https://w.example/supercoach"), env, { waitUntil() {} });
  return r.json();
}

// Before: /supercoach falls back to 2026.
assert.equal((await served()).year, 2026);
assert.equal((await served()).priceYear, undefined);

// Preseason run at minute 30.
await tick("2026-12-22T02:30:00Z");
let s = await served();
assert.equal(s.preseason, true);
assert.equal(s.priceYear, 2027);
assert.equal(s.year, 2026, "scores stay 2026 so the app keeps its real Fantasy history");
assert.equal(s.players["Euan Aitken"].price, 571100, "2027 starting price");
assert.equal(s.players["Euan Aitken"].avg, 60.5, "2026 average kept");
assert.equal(s.players["Euan Aitken"].h.length, 1, "2026 history kept");
assert.equal(s.players["Josh Addo-Carr"].price, 417000);
assert.equal(s.players["Josh Addo-Carr"].g, 0);
assert.equal(s.players["Josh Addo-Carr"].isNew, true);
assert.equal(s.players["Retired Player"], undefined, "players not in the 2027 game are dropped");
assert.equal(JSON.parse(kv.get("sc:2026:summary")).players["Euan Aitken"].price, 507100, "2026 data untouched");

// Same prices next hour: nothing rewritten.
const before = kv.get("sc:2027:summary");
await tick("2026-12-22T03:30:00Z");
assert.equal(kv.get("sc:2027:summary"), before);

// Not minute 30: the job doesn't run.
kv.delete("sc:2027:summary");
await tick("2026-12-22T03:45:00Z");
assert.equal(kv.get("sc:2027:summary"), undefined);
await tick("2026-12-22T04:30:00Z");
assert.ok(kv.get("sc:2027:summary"), "rebuilt when the summary is missing");

// Round 1 of 2027 arrives: the normal round summary takes over.
round1 = true;
await tick("2027-03-06T10:30:00Z");
s = await served();
assert.equal(s.year, 2027);
assert.equal(s.preseason, undefined);
assert.equal(s.players["Euan Aitken"].price, 580000);
assert.equal(s.lastRd, 1);

console.log("supercoach preseason: all checks passed");
