// Moneyball Ask: Cloudflare Worker, Gemini version.
// Turns a plain-English question into a filter for the app, using Google Search grounding for current NRL news.
// The app runs the filter itself; this worker only translates and returns news links.
// Secret: GEMINI_API_KEY (`wrangler secret put GEMINI_API_KEY`), from aistudio.google.com.
// Vars: ALLOWED_ORIGIN (https://mokedad.github.io), GEMINI_MODEL (default below; check it is still free-tier and supports search), SEASON (current season year, default 2027; change each new season).

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

const SYSTEM = `You translate NRL Fantasy / SuperCoach questions into a filter for an app.
You get the user's question, the list of players (compact arrays), the allowed position codes and club codes.
Tense decides the season:
- Present or future wording ("is", "are", "currently", "now", "for now", "best cheapie to get", "who should I get", "who is"): use news from "season_now" (2027) and later. Use the player list's stats as the latest available, and say in "answer" that the stats are from last season when that matters.
- Past wording ("was", "were", "did", "last season", "in 2026", "who had"): use "season_past" (2026) only.
- Other earlier years: say in "answer" that this app only covers 2026 onward, and leave the filter empty.
Use Google Search ONLY when the question needs current news (injuries, suspensions, dropped, rested, new halves, team changes, byes). Prefer NRL.com and major NRL news sites. Use at most 3 searches.
Return ONLY one JSON object, no prose, no code fence, in this shape:
{"filter":{"replace":null|"Full Name","pos":null|"CODE","team":null|"CODE","max":null|number_in_dollars,"min":null|number_in_dollars,"sort":"avg_score"|"avg_3g"|"mins_3g"|"current_price","role":true|false,"minMatches":number,"players":["Full Name"],"exclude":["Full Name"]},"answer":"one plain sentence answering the question","news":[{"player":"Full Name or empty","note":"one short line","url":"https://..."}]}
Rules:
- pos must be one of the allowed position codes; team must be one of the allowed club codes; otherwise null.
- "replace": set to the exact full name of a player the user names when they ask who replaces, follows or takes over from that player, or who the next option is if that player leaves or no longer plays. Then set role true and leave pos and team null (the app uses that player's own position and club), and leave players empty.
- Name matching is by meaning, not spelling: "Lisi" can mean "Ativalu Lisati" if he is the only player of that name on the list. Use the full name from the list.
- "answer" must only mention players that the filter would return; for a replacement question keep it to one short sentence without naming other players.
- News entries are only useful with a url. Do not add a news entry without one.
- "role": true when the user asks who plays a role (replacement, new half, takes over, who gets the game time). Sort by mins_3g then.
- "cheap"/"cheapie" means max about 450000 unless the user gives a number. "$450k" = 450000.
- players must be exact names from the list. exclude = players the question says to leave out (e.g. the one being replaced).
- If news says a player is out, unavailable or dropped, mention it in news and leave that player out of filter.players.
- Never invent players, scores or prices. If you cannot answer, say so in answer and leave filter empty.`;

export default {
  // cron trigger: news watch (see runWatch)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([runWatch(event, env), runPoints(event, env), runBreakevens(event, env)]));
  },
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method === "GET" && new URL(request.url).pathname === "/status") return statusResponse(env, cors);
    if (request.method === "GET" && new URL(request.url).pathname === "/breakevens") return new Response((await env.STATUS.get("be:data")) || "{}", { headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });
    if (request.method === "GET" && new URL(request.url).pathname === "/points") return new Response((await env.STATUS.get("zt:points")) || "{}", { headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });
    if (request.method !== "POST") return json({ error: "POST only" }, 405, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: "bad json" }, 400, cors); }
    const q = String(body.q || "").slice(0, 300);
    if (!q) return json({ error: "no question" }, 400, cors);

    const prompt = SYSTEM + "\n\n" + JSON.stringify({
      question: q,
      season_now: env.SEASON || "2027",
      season_past: "2026",
      positions: body.positions || [],
      clubs: body.clubs || [],
      columns: ["name", "club", "positions", "price", "avg_3g", "avg_score", "mins_3g", "matches", "status"],
      players: (body.players || []).slice(0, 800),
    });

    const model = env.GEMINI_MODEL || DEFAULT_MODEL;
    const callModel = (extra) => fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
        "Api-Revision": "2026-05-20",
      },
      body: JSON.stringify({ model, input: prompt, tools: [{ type: "google_search" }], ...extra }),
    });
    // think harder for Ask; if the API rejects the setting, fall back to the plain request
    let r = await callModel({ generation_config: { thinking_level: "high" } });
    if (r.status === 400) r = await callModel({});
    if (!r.ok) return json({ error: "model error", status: r.status }, 502, cors);

    const data = await r.json();
    const { text, sources } = readOutput(data);
    const start = text.indexOf("{"), end = text.lastIndexOf("}");
    let out;
    try { out = JSON.parse(text.slice(start, end + 1)); } catch { return json({ error: "unparsed" }, 502, cors); }
    // add the search sources the model cited, so every news line has a link
    out.sources = sources;
    return json(out, 200, cors);
  },
};

// Pull the model's text and any url citations from the Interactions response.
function readOutput(data) {
  let text = "";
  const sources = [];
  for (const step of data.steps || []) {
    if (step.type !== "model_output") continue;
    for (const block of step.content || []) {
      if (block.type === "text" && block.text) text += block.text;
      for (const a of block.annotations || []) {
        if (a.type === "url_citation" && a.url && !sources.some((s) => s.url === a.url))
          sources.push({ url: a.url, title: a.title || a.url });
      }
    }
  }
  return { text, sources };
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "content-type": "application/json" } });
}

// ---- news watch (scheduled) ----
//   fixtures  -> JSON [{"kickoff":"2027-03-11T08:00:00Z","teams":["WTI","PAR"]}, ...]  (UTC ISO times; edit by hand until a feed is found)
//   status    -> JSON {player: {status, source, checked}}  (written here, read by the app)
//   hash:<url>-> last fingerprint of that page
//   changes   -> JSON array of the last 50 changes
// Vars: WATCH_URLS (comma-separated page URLs), GEMINI_API_KEY (secret), GEMINI_MODEL (optional).

const STATUSES = ["fit", "doubtful", "out", "suspended", "dropped", "rested", "returning"];
const OFFICIAL = ["nrl.com", "nrl.com.au"];   // "out" or "dropped" only counts from these hosts

async function runWatch(event, env) {
  const now = new Date(event.scheduledTime || Date.now());
  const mins = now.getUTCMinutes();
  const sydney = sydneyParts(now);
  const fixtures = JSON.parse((await env.STATUS.get("fixtures")) || "[]");

  const inTuesdayWindow = sydney.dow === "Tue" && sydney.h >= 16 && sydney.h < 19;      // 4pm to 7pm, every run
  const inGameWindow = fixtures.some((f) => {                                             // 20 min before to 150 min after
    const t = Date.parse(f.kickoff);
    return now.getTime() >= t - 20 * 60e3 && now.getTime() <= t + 150 * 60e3;
  }) && (now.getTime() - Number(await env.STATUS.get("lastGameRun") || 0)) >= 20 * 60e3;  // at least 20 min apart
  if (inGameWindow) await env.STATUS.put("lastGameRun", String(now.getTime()));
  const baseline = mins === 0;                                                             // hourly otherwise

  if (!inTuesdayWindow && !inGameWindow && !baseline) return { ran: false };

  const urls = (env.WATCH_URLS || "").split(",").map((u) => u.trim()).filter(Boolean);
  const report = [];
  for (const url of urls) {
    const text = await pageText(url);
    if (!text) { report.push({ url, error: "fetch failed" }); continue; }
    const fp = await sha256(text);
    if ((await env.STATUS.get("hash:" + url)) === fp) { report.push({ url, changed: false }); continue; }
    await env.STATUS.put("hash:" + url, fp);
    const found = await askGemini(text.slice(0, 30000), url, env);   // the only place Gemini is called
    if (found) await applyChanges(found, url, now, env);
    report.push({ url, changed: true, found: found ? found.length : 0 });
  }
  return { ran: true, report };
}

// Gemini reads one changed page and returns status changes only.
async function askGemini(pageText, url, env) {
  const prompt = `Read this NRL page text (${url}). Return ONLY a JSON array, no prose, of player status changes:
[{"player":"Full Name","status":"one of ${STATUSES.join(", ")}","reason":"short line","source":"${url}"}]
Only include players named on the page. If nothing relevant, return [].

PAGE TEXT:
${pageText}`;
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY, "Api-Revision": "2026-05-20" },
    body: JSON.stringify({ model: env.GEMINI_MODEL || "gemini-3.5-flash-lite", input: prompt }),
  });
  if (!r.ok) return null;
  const data = await r.json();
  const text = (data.steps || []).filter((s) => s.type === "model_output")
    .flatMap((s) => s.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  const a = text.indexOf("["), z = text.lastIndexOf("]");
  try { return JSON.parse(text.slice(a, z + 1)); } catch { return null; }
}

// Only accept valid statuses. "out" or "dropped" needs an official host, otherwise it is kept as unconfirmed.
async function applyChanges(found, url, now, env) {
  const status = JSON.parse((await env.STATUS.get("status")) || "{}");
  const changes = JSON.parse((await env.STATUS.get("changes")) || "[]");
  const host = new URL(url).hostname;
  for (const c of found) {
    if (!c || !c.player || !STATUSES.includes(c.status)) continue;
    const official = OFFICIAL.some((o) => host === o || host.endsWith("." + o));
    const confirmed = !(c.status === "out" || c.status === "dropped") || official;
    const entry = { status: c.status, source: url, reason: c.reason || "", checked: now.toISOString(), confirmed };
    status[c.player] = entry;
    changes.unshift({ player: c.player, ...entry });
  }
  await env.STATUS.put("status", JSON.stringify(status));
  await env.STATUS.put("changes", JSON.stringify(changes.slice(0, 50)));
}

async function pageText(url) {
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 Moneyball" } });
    if (!r.ok) return null;
    return (await r.text())
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  } catch { return null; }
}

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sydneyParts(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return { dow: p.weekday, h: Number(p.hour) % 24, m: Number(p.minute) };
}

// The app reads the status file here (GET /status). Call from the existing fetch handler.
async function statusResponse(env, cors) {
  const body = (await env.STATUS.get("status")) || "{}";
  return new Response(body, { headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });
}

// ---- Points from ZeroTackle regular-season stats (season totals; new games found by diffing) ----
// ESTIMATE: weights are the last published NRL Fantasy list (2021). Kick metres, forced drop-outs,
// 40/20s and goals are not in the ZeroTackle table, so these points are NOT the official score.
// Finals are excluded (fixture.type "final") and Origin fixtures are skipped (fixture.type "origin").

const ZT_URL = "https://www.zerotackle.com/nrl/2026-player-stats/";   // regular season only
const ZT_WEIGHTS = { T: 8, TA: 5, LB: 4, LBA: 2, TB: 3, OL: 2, TK: 1, MT: -2, ER: -2, PE: -2 };
const ZT_RUN_METRES_PER = 10;   // 1 point per 10 run metres (ARM column)
// Partial SuperCoach 2026 weights (unofficial table; SC Playbook confirms try assist 12 and line break assist 8).
// Not scored yet: goals, 40/20, forced drop-outs, try contributions, run counts (8m+ / under 8m), errors, penalties, sin bins.
// "OL" is approximate: offload to hand (4) is used for all offloads.
const SC_WEIGHTS = { T: 17, TA: 12, LB: 10, LBA: 8, TB: 2, OL: 4, TK: 1, MT: -1 };

async function runPoints(event, env) {
  const now = Date.now();
  const fixtures = JSON.parse((await env.STATUS.get("fixtures")) || "[]");
  // only check in the window after a club (not Origin, not finals) match has finished
  const due = fixtures.some((f) => {
    if (f.type === "origin" || f.type === "final") return false;
    const t = Date.parse(f.kickoff);
    return now >= t + 120 * 60e3 && now <= t + 360 * 60e3;
  });
  if (!due) return { ran: false };

  const html = await (await fetch(ZT_URL, { headers: { "user-agent": "Mozilla/5.0 Moneyball" } })).text();
  const table = parseZtTable(html);
  if (!table.length) { await env.STATUS.put("zt:log", JSON.stringify({ at: now, error: "no rows parsed" })); return { ran: true, parsed: 0 }; }

  const prev = JSON.parse((await env.STATUS.get("zt:snap")) || "{}");
  const points = JSON.parse((await env.STATUS.get("zt:points")) || "{}");
  const snap = {};
  let newGames = 0, warnings = [];
  for (const row of table) {
    snap[row.name] = row;
    const before = prev[row.name];
    const gained = before ? row.GP - before.GP : row.GP;   // first run: count everything once as a baseline below
    if (!before) continue;                                  // baseline run: store totals only
    if (gained <= 0) continue;
    if (gained > 1) warnings.push(`${row.name}: ${gained} games since last check`);
    const game = diff(row, before);
    const pts = scorePts(game) / gained;                    // per game
    const sc = scoreSc(game) / gained;                      // partial SuperCoach, per game
    const acc = points[row.name] || { pts: 0, games: 0 };
    points[row.name] = { pts: acc.pts + pts * gained, sc: (acc.sc || 0) + sc * gained, games: acc.games + gained, last: now };
    newGames += gained;
  }
  await env.STATUS.put("zt:snap", JSON.stringify(snap));
  await env.STATUS.put("zt:points", JSON.stringify(points));
  await env.STATUS.put("zt:log", JSON.stringify({ at: now, parsed: table.length, newGames, warnings }));
  return { ran: true, parsed: table.length, newGames, warnings };
}

// Read the table by its header names, so column order changes do not break it.
function parseZtTable(html) {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const cell = (r) => (r.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map((c) => c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  let head = null, out = [];
  for (const r of rows) {
    const c = cell(r);
    if (!head) {
      if (c.indexOf("GP") > -1 && c.indexOf("TK") > -1) head = c;
      continue;
    }
    if (c.length < head.length - 2) continue;
    const at = (k) => head.indexOf(k);
    const name = c[at("Player")] || c[0];
    if (!name) continue;
    const n = (k) => Number(String(c[at(k)] || "0").replace(/[^0-9-]/g, "")) || 0;
    out.push({ name, GP: n("GP"), T: n("T"), AR: n("AR"), ARM: n("ARM"), LB: n("LB"), LBA: n("LBA"), TA: n("TA"), OL: n("OL"), TK: n("TK"), MT: n("MT"), TB: n("TB"), PE: n("PE"), ER: n("ER") });
  }
  return out;
}

// Stats added since the last snapshot.
function diff(now, before) {
  const d = {};
  for (const k of ["T", "TA", "LB", "LBA", "TB", "OL", "TK", "MT", "ER", "PE", "ARM"]) d[k] = now[k] - before[k];
  return d;
}

function scoreSc(d) {
  let p = 0;
  for (const k of Object.keys(SC_WEIGHTS)) p += (d[k] || 0) * SC_WEIGHTS[k];
  return p;
}

function scorePts(d) {
  let p = 0;
  for (const k of Object.keys(ZT_WEIGHTS)) p += (d[k] || 0) * ZT_WEIGHTS[k];
  p += Math.floor((d.ARM || 0) / ZT_RUN_METRES_PER);
  return p;
}


// Outta Their League breakevens (current round). Hourly, Gemini only when the page text changes.
// Attribution: the page is "© Outta Their League"; the app shows the source link with the data.
const BE_URL = "https://www.outtatheirleague.com.au/breakevens";
const BE_CREDIT = "Breakevens: Outta Their League (outtatheirleague.com.au)";

async function runBreakevens(event, env) {
  const now = new Date(event.scheduledTime || Date.now());
  if (now.getUTCMinutes() !== 0) return { ran: false };   // hourly only
  const text = await pageText(BE_URL);
  if (!text) return { ran: true, error: "fetch failed" };
  const fp = await sha256(text);
  if ((await env.STATUS.get("hash:" + BE_URL)) === fp) return { ran: true, changed: false };
  await env.STATUS.put("hash:" + BE_URL, fp);
  const rows = await askGeminiBreakevens(text.slice(0, 40000), env);
  if (!rows) return { ran: true, changed: true, error: "extract failed" };   // keeps the last good data
  const clean = rows.filter((r) => r && r.player && Number.isFinite(Number(r.be)))
    .map((r) => ({ player: String(r.player), pos: r.pos ? String(r.pos) : "", price: r.price ? String(r.price) : "", be: Number(r.be) }));
  await env.STATUS.put("be:data", JSON.stringify({ source: BE_URL, credit: BE_CREDIT, fetched: now.toISOString(), rows: clean }));
  return { ran: true, changed: true, rows: clean.length };
}

async function askGeminiBreakevens(pageText, env) {
  const prompt = `Read this Outta Their League breakevens page text. Return ONLY a JSON array, no prose, one object per player listed in the lists or tables:
[{"player":"J. Sullivan","pos":"HLF","price":"254k","be":12}]
Keep the names exactly as shown. "be" is the integer breakeven (may be negative). Do not invent players or numbers.

PAGE TEXT:
${pageText}`;
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY, "Api-Revision": "2026-05-20" },
    body: JSON.stringify({ model: env.GEMINI_MODEL || "gemini-3.5-flash-lite", input: prompt }),
  });
  if (!r.ok) return null;
  const data = await r.json();
  const text = (data.steps || []).filter((s) => s.type === "model_output")
    .flatMap((s) => s.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  const a = text.indexOf("["), z = text.lastIndexOf("]");
  try { const v = JSON.parse(text.slice(a, z + 1)); return Array.isArray(v) ? v : null; } catch { return null; }
}
