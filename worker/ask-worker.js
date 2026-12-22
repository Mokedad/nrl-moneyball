// Moneyball Ask: Cloudflare Worker (Gemini), hardened.
// Secret: GEMINI_API_KEY (`wrangler secret put GEMINI_API_KEY`).
// Vars: ALLOWED_ORIGIN (https://www.forty20.au), SEASON (default "2027"), GEMINI_MODEL (optional, background jobs),
//       ASK_MODEL (optional, the Ask chat model; default gemini-3.5-flash),
//       ZT_URL (optional, ZeroTackle stats page; default is the 2026 page), WATCH_URLS (comma-separated news pages).
// KV binding: STATUS (namespace NRL_TEAM_STATUS).
// Cron (every 15 min): news watch, ZeroTackle points, hourly breakevens (deferred Tuesday 4-7pm Sydney),
//   hourly SuperCoach rounds from nrlsupercoachstats.com (minute 30).
// GET routes: /status, /points, /breakevens, /supercoach (optional ?year=2026), /feedback.
// POST routes: / (Ask), /feedback (thumbs up/down from the app).

const DEFAULT_MODEL = "gemini-3.5-flash-lite";   // background jobs (news, breakevens)
const DEFAULT_ASK_MODEL = "gemini-3.5-flash";     // Ask chat: bigger model, free tier
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";
const MAX_LLM_PER_RUN = 6;        // Gemini calls per cron tick (free-tier subrequest limits)
const FETCH_TIMEOUT_MS = 15000;
const DEFAULT_ORIGIN = "https://www.forty20.au";

const STATUSES = ["fit", "doubtful", "out", "suspended", "dropped", "rested", "returning"];
const OFFICIAL = ["nrl.com", "nrl.com.au"];   // "out" or "dropped" only confirmed from these hosts
const VALID_SORTS = ["avg_score", "avg_3g", "mins_3g", "current_price"];

const PICK_LABELS = [
  "1st pick (best chance)",
  "2nd pick (next in line)",
  "3rd pick (unlucky / outside chance)",
];

const ZT_URL_DEFAULT = "https://www.zerotackle.com/nrl/2026-player-stats/"; // 2026 page until 2027 games exist; set ZT_URL to switch
const ZT_WEIGHTS = { T: 8, TA: 5, LB: 4, LBA: 2, TB: 3, OL: 2, TK: 1, MT: -2, ER: -2, PE: -2 };
const ZT_RUN_METRES_PER = 10;     // 1 point per 10 run metres (ARM column)
// Partial SuperCoach weights (unofficial). Not scored: goals, 40/20, forced drop-outs, try contributions,
// run counts, errors, penalties, sin bins. "OL" is approximate (offload to hand for all offloads).
const SC_WEIGHTS = { T: 17, TA: 12, LB: 10, LBA: 8, TB: 2, OL: 4, TK: 1, MT: -1 };
const ZERO_STATS = { GP: 0, T: 0, TA: 0, LB: 0, LBA: 0, TB: 0, OL: 0, TK: 0, MT: 0, ER: 0, PE: 0, ARM: 0 };

const BE_URL = "https://www.outtatheirleague.com.au/breakevens";
const BE_CREDIT = "Breakevens: Outta Their League (outtatheirleague.com.au)";

// Common NRL nickname -> official full name
const ALIASES = {
  "joey manu": "Joseph Manu",
  "mitch moses": "Mitchell Moses",
  "cam murray": "Cameron Murray",
  "cam munster": "Cameron Munster",
  "val holmes": "Valentine Holmes",
  "tommy turbo": "Tom Trbojevic",
  "jurbo": "Jake Trbojevic",
  "burbo": "Ben Trbojevic",
};

function getSeasonConfig(env) {
  const seasonNow = String(env.SEASON || "2027").trim();
  const parsed = Number(seasonNow);
  const seasonPast = Number.isFinite(parsed) ? String(parsed - 1) : "2026";
  return { seasonNow, seasonPast, ztUrl: env.ZT_URL || ZT_URL_DEFAULT };
}

function buildSystemPrompt(seasonNow, seasonPast, toolsMode) {
  const intro = toolsMode
    ? `You are Forty20's NRL Fantasy and SuperCoach assistant: a sharp, friendly analyst who knows the game well. "game" says which game the user is playing.
You get the user's question, the recent conversation ("history": earlier questions, your answers and the players shown), the allowed position codes and club codes.

Tools (use them; never guess a stat):
- search_players: find players by position, club, price, name, sorted by average, form, minutes, value, breakeven gap or floor.
- get_players: full stats for players you name, including per-game stats and recent round scores.
- get_my_team: the user's own squad, cash, cap and trades. Use it for anything about "my team", "my squad", trades, captains, who to sell or upgrade.
- get_rules: squad shape, scoring, trades, byes, price changes and breakevens for the selected game. Use it for rules and strategy questions.
- google_search (when available): current news only (injuries, team lists, suspensions, new clubs).
Think about what you need, call the tools, then write the final JSON. Players you name must come from tool results.
`
    : `You translate NRL Fantasy / SuperCoach questions into a filter for an app.
You get the user's question, the recent conversation ("history": earlier questions, your answers and the players shown), the list of players (compact arrays, columns named in "columns"), the allowed position codes and club codes.
`;
  return intro + `
Conversation (check this FIRST):
- The question may follow on from "history". Words like "which one", "who's better", "him", "them", "both", "the first one", "in your opinion", "what about" refer to the players and topic of the most recent turn. Answer in that context; do not ask which players when history already shows them.
- Ask a clarifying question ONLY when the question cannot be answered even with history, or a wrong guess would mislead (for example "is he worth it?" with no player in history). Then set "clarify" to one short question and "options" to 2 or 3 short tappable replies (each under 40 characters, written as the user would type them), and leave the filter empty. If a sensible default exists, answer instead of asking.

Answer style:
- "answer" is 2 to 4 short sentences in plain English (up to 6 for rules or strategy), answering exactly what was asked. Talk like a knowledgeable mate, not a report.
- Judge players on the WHOLE season first (season average, games played, 5-game floor, minutes, base points), then use the last-3 average only as recent form. When you quote form, also quote the season number, e.g. "70.4 season average (60 over the last 3)".
- Back each claim with a stat from the player data: per-game tackles, run metres, kick metres, line breaks, tries, errors, price, breakeven, points per minute.
- Lead with the pros (why the pick is good). Mention a con only when it matters: minutes risk, injury or status, a high breakeven, a falling price, a short sample, a new club.
- Name players ONLY when the question asks for players, names a player, or follows on from players in history. For general questions (rules, strategy, how scoring works, when to trade, bye planning) answer without naming players, set "show_players" to false and leave "filter.players" empty.
- Do not default to the same star players. Pick the players that best fit the question's position, price, role and club, and do not repeat players from history unless the question is about them.
- Vary the wording; do not reuse sentences or the same structure from your answers in history.
- For "who is better", "A or B", "which one" or "in your opinion": give a clear pick first ("Sami, narrowly: ..."), then the reason with stats, then the one thing that would change the call. Never refuse to pick. Put both players in "filter.players", the pick first.

Intent & Season Rules (check Replacement/Roster-Gap intent BEFORE tense):
1. Roster-Gap / Replacement Intent (ALWAYS uses "season_now" ${seasonNow}, EVEN IF phrased in past tense):
   - Triggered whenever a player leaves a gap or needs replacing: injured ("got injured", "was injured", "ruled out"), moved on ("left", "moved to", "signed with", "departed"), dropped ("was dropped", "axed"), not named ("wasn't named", "omitted"), suspended, rested, or unavailable.
   - Treat this as an active ${seasonNow} squad depth question. Never treat "was injured", "moved on", "was dropped" or "wasn't named" as a ${seasonPast} historical stats query.
   - Use Google Search (up to 3 searches, preferring NRL.com and major NRL news sites) to check current ${seasonNow} club depth charts, injury news, positional switches, and whether Tuesday team lists have been named yet.
   - Rank the top 3 replacement candidates from the player list in strict likelihood order:
     1) "1st pick (best chance)": primary expected replacement / next man up.
     2) "2nd pick (next in line)": secondary backup or positional shuffle option.
     3) "3rd pick (unlucky / outside chance)": depth option who misses out unless late changes occur.
   - Populate "replacements" with those 3 candidates (exact full names from the list), and set "filter.players" to the same 3 names in that order.
   - Set "filter.replace" to the injured/departed/dropped player's exact full name, add them to "filter.exclude", set "filter.role" to true, and leave "filter.pos" and "filter.team" null.
   - In "answer", name the 1st, 2nd and 3rd pick, and say this order is a probability until official team lists are named every Tuesday at 4:00 PM Sydney time (or say so if official lists have already been named).
2. Present/Future Stats & General Queries ("is", "are", "currently", "now", "best cheapie", "who should I get"):
   - Use "season_now" (${seasonNow}) news and the player list's stats as the latest available (say in "answer" if stats are from ${seasonPast}). Leave "replacements" as [].
3. Historical Stats Queries ONLY ("was", "were", "did", "last season", "in ${seasonPast}", "who had", when NOT about an injury, transfer or drop): use "season_past" (${seasonPast}) only. Leave "replacements" as [].
4. Earlier Years (before ${seasonPast}): say in "answer" that this app only covers ${seasonPast} onward, and leave the filter empty.

Return ONLY one JSON object, no prose, no code fence, in this exact shape:
{"clarify":null|"one short question","options":["short reply"],"show_players":true|false,"filter":{"replace":null|"Full Name","pos":null|"CODE","team":null|"CODE","max":null|number_in_dollars,"min":null|number_in_dollars,"sort":"avg_score"|"avg_3g"|"mins_3g"|"current_price","role":true|false,"minMatches":number,"players":["Full Name"],"exclude":["Full Name"]},"replacements":[{"rank":1,"player":"Full Name","reason":"one short line"},{"rank":2,"player":"Full Name","reason":"one short line"},{"rank":3,"player":"Full Name","reason":"one short line"}],"answer":"plain-English answer","news":[{"player":"Full Name or empty","note":"one short line","url":"https://..."}]}

Rules:
- pos must be one of the allowed position codes; team must be one of the allowed club codes; otherwise null.
- Name matching is by meaning, not spelling: "Lisi" can mean "Ativalu Lisati" if he is the only player of that name on the list. Use the exact full name from the list.
- For non-replacement questions, "answer" must only mention players the filter would return, and "replacements" must be [].
- "players" is in order of preference, best first.
- News entries need a valid https url. Do not add a news entry without one.
- "role": true when asking who plays a role or fills a gap (replacement, new half, takes over, who gets the game time).
- "cheap"/"cheapie" means max about 450000 unless the user gives a number. "$450k" = 450000.
- Set minMatches to 0 unless the user explicitly asks for a minimum number of games.
- players, replacements and exclude must use exact full names from the list. Never put an excluded or replaced player into players or replacements.
- Never invent players, scores or prices. If you cannot answer, say so in "answer" and leave the filter empty.`;
}

export default {
  async scheduled(event, env, ctx) {
    const now = new Date(event.scheduledTime || Date.now());
    const sydney = sydneyParts(now);
    const isTuesdayPeak = sydney.dow === "Tue" && sydney.h >= 16 && sydney.h < 19;
    const fixtures = (await env.STATUS.get("fixtures", "json")) || [];
    const jobs = [
      ["watch", runWatch(now, isTuesdayPeak, fixtures, env)],
      ["points", runPoints(now, fixtures, env)],
      ["breakevens", isTuesdayPeak ? Promise.resolve({ ran: false, skipped: "tuesday-peak" }) : runBreakevens(now, env)],
      ["supercoach", runSupercoach(now, env)],
    ];
    ctx.waitUntil(
      Promise.allSettled(jobs.map(([, p]) => p)).then((results) => {
        results.forEach((r, i) => {
          if (r.status === "rejected") console.error(`${jobs[i][0]} failed:`, String(r.reason?.stack || r.reason));
        });
      })
    );
  },

  async fetch(request, env, ctx) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || DEFAULT_ORIGIN,
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
    };
    try {
      return await route(request, env, ctx, cors);
    } catch (err) {
      console.error("request failed:", String(err?.stack || err));
      return json({ error: "server error" }, 500, cors);
    }
  },
};

async function route(request, env, ctx, cors) {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  const path = new URL(request.url).pathname;
  if (request.method === "GET") {
    if (path === "/status") return kvJson(await env.STATUS.get("status"), cors);
    if (path === "/breakevens") return kvJson(await env.STATUS.get("be:data"), cors);
    if (path === "/points") return kvJson(await env.STATUS.get("zt:points"), cors);
    if (path === "/supercoach") return supercoachResponse(new URL(request.url).searchParams.get("year"), env, cors);
    // People's questions are in this log, so it is not public: it needs the FEEDBACK_KEY secret
    // as ?key=..., and with no secret set it is closed to everyone.
    if (path === "/feedback") {
      const key = new URL(request.url).searchParams.get("key") || "";
      if (!env.FEEDBACK_KEY || key !== env.FEEDBACK_KEY) return json({ error: "not found" }, 404, cors);
      return kvJson(await env.STATUS.get("fb:log"), cors);
    }
    return json({ error: "not found" }, 404, cors);
  }
  if (request.method !== "POST") return json({ error: "POST only" }, 405, cors);
  if (path === "/feedback") return handleFeedback(request, env, cors);
  return handleAsk(request, env, ctx, cors);
}

function kvJson(body, cors) {
  return new Response(body || "{}", {
    headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function handleAsk(request, env, ctx, cors) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad json" }, 400, cors); }

  const rawPlayers = Array.isArray(body.players) ? body.players.slice(0, 800) : [];
  const playerIndex = buildPlayerIndex(rawPlayers);
  if (rawPlayers.length) ctx.waitUntil(syncPlayerIndexIfChanged(playerIndex, env));

  const q = String(body.q || "").slice(0, 300).trim();
  if (!q) return json({ error: "no question" }, 400, cors);

  const { seasonNow, seasonPast } = getSeasonConfig(env);
  const columns = Array.isArray(body.columns) && body.columns.length ? body.columns.slice(0, 30).map(String) : ["name", "club", "positions", "price", "avg_3g", "avg_score", "mins_3g", "matches", "status"];
  const ctxData = {
    players: rawPlayers.map((row) => rowToPlayer(row, columns)).filter((p) => p.name),
    team: body.context && typeof body.context.team === "object" ? body.context.team : null,
    rules: body.context && typeof body.context.rules === "string" ? body.context.rules.slice(0, 6000) : "",
    game: body.context && body.context.game === "supercoach" ? "supercoach" : "fantasy",
  };
  const base = {
    question: q,
    game: ctxData.game,
    history: cleanHistory(body.history),
    season_now: seasonNow,
    season_past: seasonPast,
    positions: body.positions || [],
    clubs: body.clubs || [],
  };
  const toolPrompt = buildSystemPrompt(seasonNow, seasonPast, true) + "\n\n" + JSON.stringify(base);
  const legacyPrompt = buildSystemPrompt(seasonNow, seasonPast, false) + "\n\n" + JSON.stringify({ ...base, columns, players: rawPlayers });

  // Tried in order until one works; the first that works is remembered for a day so later questions skip the failures.
  // Free tier: Google Search is not available for the bigger Flash model, so the search modes fail there and fall through.
  const model = env.ASK_MODEL || DEFAULT_ASK_MODEL;
  const modes = [
    { id: "tools+search", run: () => askWithTools(env, model, toolPrompt, ctxData, true, true) },
    { id: "tools", run: () => askWithTools(env, model, toolPrompt, ctxData, false, true) },
    { id: "tools-nothink", run: () => askWithTools(env, model, toolPrompt, ctxData, false, false) },
    { id: "legacy+search", run: () => askOnce(env, model, legacyPrompt, true) },
    { id: "legacy", run: () => askOnce(env, model, legacyPrompt, false) },
    { id: "legacy-lite", run: () => askOnce(env, env.GEMINI_MODEL || DEFAULT_MODEL, legacyPrompt, false) },
  ];
  const remembered = await env.STATUS.get("ask:mode");
  const order = remembered ? [...modes.filter((m) => m.id === remembered), ...modes.filter((m) => m.id !== remembered)] : modes;

  let lastStatus = 0;
  for (const mode of order) {
    const res = await mode.run();
    if (res.error) {
      lastStatus = res.status || 0;
      if (res.status === 429) break;              // rate limited: trying more modes only burns more quota
      continue;
    }
    const parsed = extractJsonObject(res.text);
    if (!parsed) { lastStatus = 0; continue; }
    if (mode.id !== remembered) ctx.waitUntil(env.STATUS.put("ask:mode", mode.id, { expirationTtl: 86400 }));
    const out = sanitizeAskResponse(parsed, body, playerIndex);
    out.sources = res.sources;
    out.mode = mode.id;
    return json(out, 200, cors);
  }
  if (remembered) ctx.waitUntil(env.STATUS.delete("ask:mode"));
  return json({ error: lastStatus === 429 ? "busy" : "model error", status: lastStatus }, 502, cors);
}

// One call with the whole player list in the prompt (the older way; used when tool calling is unavailable).
async function askOnce(env, model, prompt, withSearch) {
  try {
    const r = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY, "Api-Revision": API_REVISION },
      body: JSON.stringify({ model, input: prompt, ...(withSearch ? { tools: [{ type: "google_search" }] } : {}), generation_config: { thinking_level: "high" } }),
    });
    if (!r.ok) return { error: true, status: r.status };
    return readOutput(await r.json());
  } catch (e) {
    return { error: true, status: 0 };
  }
}

// Tool calling: the model asks for the players, team and rules it needs, then writes the answer.
const ASK_TOOLS = [
  {
    type: "function",
    name: "search_players",
    description: "Find players matching filters. Returns up to `limit` players with season and form stats. Use this for any question that needs players you do not already know.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Part of a player's name" },
        positions: { type: "array", items: { type: "string" }, description: "Position codes, any of them" },
        club: { type: "string", description: "Club code" },
        max_price: { type: "number", description: "Dollars" },
        min_price: { type: "number", description: "Dollars" },
        min_games: { type: "number" },
        sort_by: { type: "string", enum: ["avg_score", "avg_3g", "mins_3g", "price", "value", "breakeven_gap", "floor_5g", "ppm"], description: "value = points per $100k; breakeven_gap = last-3 average minus breakeven" },
        limit: { type: "number", description: "1 to 12, default 8" },
      },
    },
  },
  {
    type: "function",
    name: "get_players",
    description: "Full stats for up to 5 named players: season and recent averages, minutes, price, breakeven, per-game stats and recent round scores.",
    parameters: { type: "object", properties: { names: { type: "array", items: { type: "string" } } }, required: ["names"] },
  },
  {
    type: "function",
    name: "get_my_team",
    description: "The user's own squad in the selected game: players by position, captain, bench, team value, salary cap and cash left, trades used and left.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "get_rules",
    description: "Rules for the selected game: squad shape, bench, scoring, trades, bye rounds, price changes and breakevens.",
    parameters: { type: "object", properties: {} },
  },
];

async function askWithTools(env, model, prompt, ctxData, withSearch, think) {
  const tools = withSearch ? [...ASK_TOOLS, { type: "google_search" }] : ASK_TOOLS;
  const gen = think ? { generation_config: { thinking_level: "high" } } : {};
  let req = { model, input: prompt, tools, ...gen };
  try {
    for (let round = 0; round < 5; round++) {
      const r = await fetch(GEMINI_URL, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY, "Api-Revision": API_REVISION },
        body: JSON.stringify(req),
      });
      if (!r.ok) return { error: true, status: r.status };
      const data = await r.json();
      const calls = (data.steps || []).filter((st) => st.type === "function_call");
      if (!calls.length || data.status === "completed") {
        const out = readOutput(data);
        if (out.text) return out;
        if (!calls.length) return { error: true, status: 0 };
      }
      const results = calls.slice(0, 6).map((c) => ({
        type: "function_result",
        call_id: c.id,
        name: c.name,
        result: JSON.stringify(runAskTool(c.name, c.arguments || {}, ctxData)),
      }));
      req = { model, previous_interaction_id: data.id, input: results, tools, ...gen };
    }
    return { error: true, status: 0 };
  } catch (e) {
    return { error: true, status: 0 };
  }
}

// The app sends players as arrays; this turns one into an object using the column names it sent.
function rowToPlayer(row, columns) {
  if (!Array.isArray(row)) return row && typeof row === "object" ? row : {};
  const p = {};
  columns.forEach((c, i) => { if (row[i] !== undefined && row[i] !== null && row[i] !== "") p[c] = row[i]; });
  return p;
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

function brief(p) {
  const out = { name: p.name, club: p.club, positions: p.positions, price: p.price, season_avg: p.avg_score, last3_avg: p.avg_3g, games: p.matches, mins_last3: p.mins_3g, breakeven: p.breakeven, floor_5g: p.floor_5g, status: p.status };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null || out[k] === "") delete out[k];
  return out;
}

function runAskTool(name, args, ctxData) {
  const players = ctxData.players;
  if (name === "get_rules") return { game: ctxData.game, rules: ctxData.rules || "No rules sheet was sent; answer from general knowledge and say so." };
  if (name === "get_my_team") return ctxData.team && Array.isArray(ctxData.team.players) && ctxData.team.players.length ? ctxData.team : { empty: true, note: "The user has not picked a team in this game yet." };
  if (name === "get_players") {
    const wanted = (Array.isArray(args.names) ? args.names : []).slice(0, 5).map((n) => normName(n));
    const found = [];
    for (const w of wanted) {
      const hit = players.find((p) => normName(p.name) === w) || players.find((p) => normName(p.name).includes(w)) ||
        players.find((p) => w.split(" ").pop() && normName(p.name).split(" ").pop() === w.split(" ").pop());
      if (hit && !found.includes(hit)) found.push(hit);
    }
    return found.length ? found : { none: true, note: "No player with that name. Try search_players with part of the name." };
  }
  if (name === "search_players") {
    let L = players.slice();
    if (args.name) { const n = normName(args.name); L = L.filter((p) => normName(p.name).includes(n)); }
    if (Array.isArray(args.positions) && args.positions.length) {
      const want = args.positions.map((x) => String(x).toUpperCase());
      L = L.filter((p) => String(p.positions || "").toUpperCase().split(/[\/,\s]+/).some((x) => want.includes(x)));
    }
    if (args.club) L = L.filter((p) => String(p.club || "").toUpperCase() === String(args.club).toUpperCase());
    if (num(args.max_price) !== null) L = L.filter((p) => num(p.price) !== null && p.price <= args.max_price);
    if (num(args.min_price) !== null) L = L.filter((p) => num(p.price) !== null && p.price >= args.min_price);
    const minG = num(args.min_games) !== null ? args.min_games : 3;
    L = L.filter((p) => (num(p.matches) || 0) >= minG);
    const key = {
      avg_score: (p) => num(p.avg_score) || 0,
      avg_3g: (p) => num(p.avg_3g) || 0,
      mins_3g: (p) => num(p.mins_3g) || 0,
      price: (p) => num(p.price) || 0,
      value: (p) => (num(p.price) ? (num(p.avg_score) || 0) / (p.price / 100000) : 0),
      breakeven_gap: (p) => (num(p.avg_3g) || 0) - (num(p.breakeven) || 0),
      floor_5g: (p) => num(p.floor_5g) || 0,
      ppm: (p) => num(p.ppm) || 0,
    }[args.sort_by] || ((p) => num(p.avg_score) || 0);
    L.sort((a, b) => key(b) - key(a));
    const limit = Math.max(1, Math.min(12, num(args.limit) || 8));
    return { count: L.length, players: L.slice(0, limit).map(brief) };
  }
  return { error: "unknown tool" };
}

// Thumbs up / down from the app, kept as the last 300 entries so weak answers can be reviewed.
async function handleFeedback(request, env, cors) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "bad json" }, 400, cors); }
  const vote = b.vote === 1 || b.vote === -1 ? b.vote : null;
  if (!vote) return json({ error: "vote must be 1 or -1" }, 400, cors);
  const entry = {
    at: new Date().toISOString(),
    vote,
    game: b.game === "supercoach" ? "supercoach" : "fantasy",
    q: String(b.q || "").slice(0, 300),
    answer: String(b.answer || "").slice(0, 800),
    players: (Array.isArray(b.players) ? b.players : []).slice(0, 5).map((x) => String(x).slice(0, 60)),
    mode: String(b.mode || "").slice(0, 20),
  };
  const log = (await env.STATUS.get("fb:log", "json")) || [];
  log.unshift(entry);
  await env.STATUS.put("fb:log", JSON.stringify(log.slice(0, 300)));
  return json({ ok: true }, 200, cors);
}

// Last 6 turns of the conversation, trimmed, so follow-ups ("which one is better?") keep their context.
function cleanHistory(h) {
  if (!Array.isArray(h)) return [];
  return h.slice(-6).map((t) => ({
    q: String(t && t.q || "").slice(0, 300),
    answer: String(t && t.answer || "").slice(0, 800),
    players: (Array.isArray(t && t.players) ? t.players : []).slice(0, 5).map((n) => String(n).slice(0, 60)),
  }));
}

// ---- Filter & response sanitization ----

function sanitizeAskResponse(raw, body, playerIndex) {
  const allowedPos = new Map((body.positions || []).map((c) => [String(c).toUpperCase(), String(c)]));
  const allowedClubs = new Map((body.clubs || []).map((c) => [String(c).toUpperCase(), String(c)]));
  const hasMasterList = Object.keys(playerIndex.exactMap).length > 0;

  const resolveStrict = (name) => {
    if (!name) return null;
    const resolved = resolveCanonicalName(String(name), playerIndex);
    if (!hasMasterList) return resolved;
    return playerIndex.exactMap[normName(resolved)] || null;
  };

  const f = raw && typeof raw.filter === "object" && raw.filter ? raw.filter : {};
  const replace = resolveStrict(f.replace);

  const excludeSet = new Set((Array.isArray(f.exclude) ? f.exclude : []).map(resolveStrict).filter(Boolean));
  if (replace) excludeSet.add(replace);

  // Ranked picks: 1st best chance, 2nd next in line, 3rd unlucky / outside chance
  const seenRep = new Set();
  const replacements = [];
  if (Array.isArray(raw.replacements)) {
    for (const item of raw.replacements) {
      if (!item || replacements.length >= 3) break;
      const canonical = resolveStrict(item.player);
      if (!canonical || excludeSet.has(canonical) || seenRep.has(canonical)) continue;
      seenRep.add(canonical);
      const idx = replacements.length;
      replacements.push({ rank: idx + 1, pick: PICK_LABELS[idx], player: canonical, reason: String(item.reason || "").trim() });
    }
  }

  const isReplacementQuery = Boolean(replace) || replacements.length > 0;
  const role = isReplacementQuery ? true : Boolean(f.role);

  const posKey = f.pos ? String(f.pos).toUpperCase() : "";
  const teamKey = f.team ? String(f.team).toUpperCase() : "";
  const pos = isReplacementQuery ? null : allowedPos.get(posKey) || null;
  const team = isReplacementQuery ? null : allowedClubs.get(teamKey) || null;

  const maxNum = Number(f.max);
  const minNum = Number(f.min);
  const minMatchesNum = Number(f.minMatches);

  // Replacement picks keep their [1st, 2nd, 3rd] order in filter.players
  const players = replacements.length
    ? replacements.map((r) => r.player)
    : replace
    ? []
    : [...new Set((Array.isArray(f.players) ? f.players : []).map(resolveStrict).filter(Boolean))].filter(
        (p) => !excludeSet.has(p)
      );

  const defaultSort = role ? "mins_3g" : "avg_score";
  const sort = VALID_SORTS.includes(f.sort) ? (role ? "mins_3g" : f.sort) : defaultSort;

  const news = (Array.isArray(raw.news) ? raw.news : [])
    .filter((n) => n && typeof n.url === "string" && /^https?:\/\//i.test(n.url.trim()))
    .map((n) => ({
      player: n.player ? resolveStrict(n.player) || String(n.player).trim() : "",
      note: String(n.note || "").trim(),
      url: n.url.trim(),
    }));

  let answer = String(raw.answer || "").trim();
  if (replacements.length && !/tuesday/i.test(answer)) {
    answer += " (Order is a probability until the official Tuesday team lists are named, 4:00 PM Sydney time.)";
  }

  const clarify = typeof raw.clarify === "string" && raw.clarify.trim() ? raw.clarify.trim().slice(0, 200) : null;
  const options = clarify && Array.isArray(raw.options)
    ? raw.options.map((o) => String(o || "").trim().slice(0, 40)).filter(Boolean).slice(0, 3)
    : [];

  // false when the answer is general advice and player cards would only be noise
  const showPlayers = clarify ? false : raw.show_players === false && !players.length && !replace ? false : true;

  return {
    clarify,
    options,
    show_players: showPlayers,
    filter: {
      replace,
      pos,
      team,
      max: Number.isFinite(maxNum) && maxNum > 0 ? maxNum : null,
      min: Number.isFinite(minNum) && minNum > 0 ? minNum : null,
      sort,
      role,
      minMatches: Number.isFinite(minMatchesNum) && minMatchesNum >= 0 ? Math.floor(minMatchesNum) : 0,
      players,
      exclude: [...excludeSet],
    },
    replacements,
    answer,
    news,
  };
}

// ---- Canonical name normalization & player index ----

function normName(raw) {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['\u2019.-]/g, "")
    .replace(/\b(jr|snr|ii|iii)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function initialLastKey(raw) {
  const clean = normName(raw);
  const parts = clean.split(" ");
  if (parts.length < 2 || !parts[0]) return clean;
  return `${parts[0][0]} ${parts.slice(1).join(" ")}`;
}

// Accepts compact arrays ["Name", "CLUB", ["POS"], ...] and objects {name, club, positions}
function buildPlayerIndex(players) {
  const exactMap = {};
  const initialMap = {};
  const meta = {};

  for (const p of players) {
    const fullName = Array.isArray(p) ? p[0] : p?.name;
    if (!fullName || typeof fullName !== "string") continue;

    const cleanName = fullName.trim();
    const club = Array.isArray(p) ? p[1] : p?.club;
    const rawPos = Array.isArray(p) ? p[2] : p?.positions;
    const positions = Array.isArray(rawPos)
      ? rawPos.map((x) => String(x).toUpperCase())
      : rawPos
      ? [String(rawPos).toUpperCase()]
      : [];

    exactMap[normName(cleanName)] = cleanName;
    meta[cleanName] = { club: club ? String(club).toUpperCase() : "", positions };

    const initKey = initialLastKey(cleanName);
    if (!initialMap[initKey]) initialMap[initKey] = [];
    if (!initialMap[initKey].includes(cleanName)) initialMap[initKey].push(cleanName);
  }
  return { exactMap, initialMap, meta };
}

// Resolves "J. Sullivan", nicknames and accents to the canonical name. Position breaks ties between two Sullivans.
function resolveCanonicalName(scrapedName, index, hintPos = null) {
  const raw = String(scrapedName || "").trim();
  if (!raw) return "";
  if (!index || !index.exactMap) return raw;

  const clean = normName(raw);
  if (ALIASES[clean]) {
    const aliased = normName(ALIASES[clean]);
    return index.exactMap[aliased] || ALIASES[clean];
  }
  if (index.exactMap[clean]) return index.exactMap[clean];

  const candidates = index.initialMap?.[initialLastKey(raw)] || [];
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1 && hintPos) {
    const targetPos = String(hintPos).toUpperCase();
    const posMatches = candidates.filter((name) => (index.meta?.[name]?.positions || []).includes(targetPos));
    if (posMatches.length === 1) return posMatches[0];
  }
  return raw;
}

async function syncPlayerIndexIfChanged(playerIndex, env) {
  const serialized = JSON.stringify(playerIndex);
  const fp = await sha256(serialized);
  if ((await env.STATUS.get("players:index:hash")) === fp) return;
  await Promise.all([
    env.STATUS.put("players:index", serialized),
    env.STATUS.put("players:index:hash", fp),
  ]);
}

// ---- HTTP conditional fetch & HTML stripping ----

async function fetchPageCached(url, prevMeta = {}) {
  const headers = { "user-agent": "Mozilla/5.0 Moneyball" };
  if (prevMeta.etag) headers["If-None-Match"] = prevMeta.etag;
  if (prevMeta.lastModified) headers["If-Modified-Since"] = prevMeta.lastModified;

  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (r.status === 304) return { notModified: true, meta: prevMeta };
    if (!r.ok) return { error: `http ${r.status}` };

    const html = await r.text();
    const text = stripHtml(html);
    const fp = await sha256(text);
    const meta = {
      fp,
      etag: r.headers.get("etag") || null,
      lastModified: r.headers.get("last-modified") || null,
    };
    return { notModified: false, html, text, fp, meta, changed: prevMeta.fp !== fp };
  } catch {
    return { error: "fetch failed" };
  }
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(tr|div|li|p|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

// ---- News watch (scheduled) ----

async function runWatch(now, isTuesdayPeak, fixtures, env) {
  const nowMs = now.getTime();
  const inGameWindow =
    fixtures.some((f) => {
      const t = Date.parse(f.kickoff);
      return nowMs >= t - 20 * 60e3 && nowMs <= t + 150 * 60e3;
    }) && nowMs - Number((await env.STATUS.get("lastGameRun")) || 0) >= 20 * 60e3;

  const baseline = now.getUTCMinutes() === 0;
  if (!isTuesdayPeak && !inGameWindow && !baseline) return { ran: false };

  const urls = (env.WATCH_URLS || "").split(",").map((u) => u.trim()).filter(Boolean);
  if (!urls.length) return { ran: false, reason: "no urls" };

  const [watchMeta] = await Promise.all([
    env.STATUS.get("watch:meta", "json").then((m) => m || {}),
    inGameWindow ? env.STATUS.put("lastGameRun", String(nowMs)) : null,
  ]);

  const fetched = await Promise.all(
    urls.map((url) => fetchPageCached(url, watchMeta[url] || {}).then((res) => ({ url, res })))
  );

  const report = [];
  const changedPages = [];
  let headersDirty = false;
  for (const { url, res } of fetched) {
    if (res.error) report.push({ url, error: res.error });
    else if (res.notModified || !res.changed) {
      // Same content but new ETag/Last-Modified: save them so the next check can get a cheap 304.
      if (!res.notModified && watchMeta[url]?.fp && (res.meta.etag !== watchMeta[url].etag || res.meta.lastModified !== watchMeta[url].lastModified)) {
        watchMeta[url] = res.meta;
        headersDirty = true;
      }
      report.push({ url, changed: false, cached304: Boolean(res.notModified) });
    }
    else changedPages.push({ url, text: res.text, meta: res.meta });
  }
  if (!changedPages.length) {
    if (headersDirty) await env.STATUS.put("watch:meta", JSON.stringify(watchMeta));
    return { ran: true, report };
  }

  // Hashes are saved only after Gemini succeeds, so a failed page is retried on the next tick.
  const batch = changedPages.slice(0, MAX_LLM_PER_RUN);
  const llm = await Promise.all(
    batch.map(async (page) => ({ page, found: await askGeminiWatch(page.text.slice(0, 30000), page.url, env) }))
  );

  const allFound = [];
  let metaDirty = false;
  for (const { page, found } of llm) {
    if (!found) {
      report.push({ url: page.url, changed: true, error: "gemini failed" });
      continue;
    }
    watchMeta[page.url] = page.meta;
    metaDirty = true;
    report.push({ url: page.url, changed: true, found: found.length });
    for (const entry of found) allFound.push({ ...entry, _sourceUrl: page.url });
  }

  const writes = [];
  if (metaDirty || headersDirty) writes.push(env.STATUS.put("watch:meta", JSON.stringify(watchMeta)));
  if (allFound.length) writes.push(applyChangesBatch(allFound, now, env));
  await Promise.all(writes);

  return { ran: true, deferred: changedPages.length - batch.length, report };
}

async function askGeminiWatch(pageText, url, env) {
  const prompt = `Read this NRL page text (${url}). Return ONLY a JSON array, no prose, of player status changes:
[{"player":"Full Name","status":"one of ${STATUSES.join(", ")}","reason":"short line","source":"${url}"}]
Only include players named on the page. If nothing relevant, return [].

PAGE TEXT:
${pageText}`;
  try {
    const r = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY, "Api-Revision": API_REVISION },
      body: JSON.stringify({ model: env.GEMINI_MODEL || DEFAULT_MODEL, input: prompt }),
    });
    if (!r.ok) return null;
    const { text } = readOutput(await r.json());
    return extractJsonArray(text);
  } catch {
    return null;
  }
}

async function applyChangesBatch(allFound, now, env) {
  const [status, changes, playerIndex] = await Promise.all([
    env.STATUS.get("status", "json").then((s) => s || {}),
    env.STATUS.get("changes", "json").then((c) => c || []),
    env.STATUS.get("players:index", "json").then((idx) => idx || null),
  ]);

  const checkedIso = now.toISOString();
  let mutated = false;

  for (const c of allFound) {
    if (!c || !c.player || !STATUSES.includes(c.status)) continue;
    const canonicalPlayer = resolveCanonicalName(c.player, playerIndex);
    const host = new URL(c._sourceUrl).hostname;
    const official = OFFICIAL.some((o) => host === o || host.endsWith("." + o));
    const confirmed = !(c.status === "out" || c.status === "dropped") || official;

    const entry = { status: c.status, source: c._sourceUrl, reason: c.reason || "", checked: checkedIso, confirmed };
    status[canonicalPlayer] = entry;
    changes.unshift({ player: canonicalPlayer, ...entry });
    mutated = true;
  }
  if (!mutated) return;

  await Promise.all([
    env.STATUS.put("status", JSON.stringify(status)),
    env.STATUS.put("changes", JSON.stringify(changes.slice(0, 50))),
  ]);
}

// ---- Points from ZeroTackle regular-season stats ----
// ESTIMATE: fantasy weights are from the last published NRL Fantasy list (2021). Kick metres, forced drop-outs,
// 40/20s and goals are not in the ZeroTackle table, so these points are NOT the official score.
// Finals and Origin fixtures are excluded.

async function runPoints(now, fixtures, env) {
  const nowMs = now.getTime();
  const due = fixtures.some((f) => {
    if (f.type === "origin" || f.type === "final") return false;
    const t = Date.parse(f.kickoff);
    return nowMs >= t + 120 * 60e3 && nowMs <= t + 360 * 60e3;
  });
  if (!due) return { ran: false };

  const { ztUrl } = getSeasonConfig(env);
  const res = await fetch(ztUrl, {
    headers: { "user-agent": "Mozilla/5.0 Moneyball" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    await env.STATUS.put("zt:log", JSON.stringify({ at: nowMs, error: `http ${res.status}`, url: ztUrl }));
    return { ran: true, error: `http ${res.status}` };
  }

  const table = parseZtTable(await res.text());
  if (!table.length) {
    await env.STATUS.put("zt:log", JSON.stringify({ at: nowMs, error: "no rows parsed", url: ztUrl }));
    return { ran: true, parsed: 0 };
  }

  const [prev, points, playerIndex] = await Promise.all([
    env.STATUS.get("zt:snap", "json").then((s) => s || {}),
    env.STATUS.get("zt:points", "json").then((p) => p || {}),
    env.STATUS.get("players:index", "json").then((idx) => idx || null),
  ]);

  // First run only stores totals (a baseline). After that, anyone new to the table counts from zero.
  const hasBaseline = Object.keys(prev).length > 0;
  const snap = {};
  const warnings = [];
  let newGames = 0;

  for (const row of table) {
    const canonicalName = resolveCanonicalName(row.name, playerIndex);
    snap[canonicalName] = row;
    if (!hasBaseline) continue;

    const before = prev[canonicalName] || prev[row.name] || ZERO_STATS;
    const gained = row.GP - before.GP;
    if (gained <= 0) continue;
    // A jump of more than 3 games usually means a parse glitch or a renamed player, not real games: skip it.
    if (gained > 3) { warnings.push(`${canonicalName}: skipped, ${gained} games since last check`); continue; }
    if (gained > 1) warnings.push(`${canonicalName}: ${gained} games since last check`);

    const game = diffStats(row, before);
    const acc = points[canonicalName] || points[row.name] || { pts: 0, sc: 0, games: 0 };
    if (canonicalName !== row.name && points[row.name]) delete points[row.name];

    points[canonicalName] = {
      pts: acc.pts + scorePts(game),
      sc: (acc.sc || 0) + scoreSc(game),
      games: acc.games + gained,
      last: nowMs,
    };
    newGames += gained;
  }

  await Promise.all([
    env.STATUS.put("zt:snap", JSON.stringify(snap)),
    env.STATUS.put("zt:points", JSON.stringify(points)),
    env.STATUS.put("zt:log", JSON.stringify({ at: nowMs, parsed: table.length, newGames, warnings, baseline: !hasBaseline })),
  ]);
  return { ran: true, parsed: table.length, newGames, warnings };
}

// Reads the table by its header names, so column order changes do not break it.
function parseZtTable(html) {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const cell = (r) =>
    (r.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map((c) => c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  let head = null;
  const out = [];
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
    out.push({
      name,
      GP: n("GP"), T: n("T"), AR: n("AR"), ARM: n("ARM"), LB: n("LB"), LBA: n("LBA"), TA: n("TA"),
      OL: n("OL"), TK: n("TK"), MT: n("MT"), TB: n("TB"), PE: n("PE"), ER: n("ER"),
    });
  }
  return out;
}

function diffStats(now, before) {
  const d = {};
  for (const k of ["T", "TA", "LB", "LBA", "TB", "OL", "TK", "MT", "ER", "PE", "ARM"]) d[k] = (now[k] || 0) - (before[k] || 0);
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

// ---- Outta Their League breakevens (hourly) ----
// Primary: read the HTML table directly (no AI). Fallback: Gemini on the <main> text, in chunks.
// Its own cache key (be:meta), so it never overwrites the news watch's cache.

async function runBreakevens(now, env) {
  if (now.getUTCMinutes() !== 0) return { ran: false };

  const beMeta = (await env.STATUS.get("be:meta", "json")) || {};
  const res = await fetchPageCached(BE_URL, beMeta);
  if (res.error) return { ran: true, error: res.error };
  if (res.notModified || !res.changed) return { ran: true, changed: false };

  let rawRows = await parseBreakevensHtml(res.html);
  let method = "html-table";
  if (!rawRows.length) {
    method = "gemini-chunked";
    const mainMatch = res.html.match(/<main[\s\S]*?<\/main>/i);
    const mainText = mainMatch ? stripHtml(mainMatch[0]) : res.text;
    const chunks = chunkByLines(mainText, 35000).slice(0, MAX_LLM_PER_RUN);
    const results = await Promise.all(chunks.map((c) => askGeminiBreakevens(c, env)));
    if (results.some((r) => r === null)) return { ran: true, changed: true, error: "extract failed" }; // retried next hour
    rawRows = results.flat();
  }

  if (!rawRows.length) {
    // Nothing to read on this page: remember it, so it is not re-read every hour until it changes.
    await env.STATUS.put("be:meta", JSON.stringify(res.meta));
    return { ran: true, changed: true, error: "no rows found" };
  }

  const playerIndex = await env.STATUS.get("players:index", "json");
  const seen = new Set();
  const clean = [];
  for (const r of rawRows) {
    if (!r || !r.player || !Number.isFinite(Number(r.be))) continue;
    const pos = r.pos ? String(r.pos).trim().toUpperCase() : "";
    const canonicalPlayer = resolveCanonicalName(String(r.player), playerIndex, pos);
    const key = `${canonicalPlayer}|${pos}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({
      player: canonicalPlayer,
      rawPlayer: String(r.player).trim(),
      pos,
      price: r.price ? String(r.price).trim() : "",
      be: Number(r.be),
    });
  }

  // Keep the last good data if this run produced nothing usable.
  if (!clean.length) return { ran: true, changed: true, error: "no usable rows" };

  await Promise.all([
    env.STATUS.put("be:meta", JSON.stringify(res.meta)),
    env.STATUS.put("be:data", JSON.stringify({ source: BE_URL, credit: BE_CREDIT, fetched: now.toISOString(), method, rows: clean })),
  ]);
  return { ran: true, changed: true, method, rows: clean.length };
}

// Streams every <tr> / <td> / <th> cell with HTMLRewriter (no truncation, no AI).
async function parseBreakevensHtml(html) {
  const tableRows = [];
  let row = null;
  let cell = null;
  const rewriter = new HTMLRewriter()
    .on("tr", {
      element(el) {
        row = [];
        el.onEndTag(() => {
          if (row && row.length) tableRows.push(row);
          row = null;
        });
      },
    })
    .on("td, th", {
      element(el) {
        if (!row) return;
        cell = "";
        el.onEndTag(() => {
          row.push(cell.replace(/\s+/g, " ").trim());
          cell = null;
        });
      },
      text(chunk) {
        if (cell !== null) cell += chunk.text;
      },
    });
  await rewriter.transform(new Response(html)).arrayBuffer();
  return mapBreakevenRows(tableRows);
}

// Uses the header row when it names the columns; otherwise assumes the last four cells are player, pos, price, BE.
function mapBreakevenRows(tableRows) {
  let cols = null;
  const out = [];
  for (const cells of tableRows) {
    const lower = cells.map((c) => c.toLowerCase());
    if (!cols && lower.some((c) => /^(be|breakeven|break even)$/.test(c))) {
      cols = {
        player: lower.findIndex((c) => /player|name/.test(c)),
        pos: lower.findIndex((c) => /^pos/.test(c)),
        price: lower.findIndex((c) => /price|value|\$/.test(c)),
        be: lower.findIndex((c) => /^(be|breakeven|break even)$/.test(c)),
      };
      continue;
    }
    const named = cols && cols.player > -1 && cols.be > -1;
    if (!named && cells.length < 4) continue;
    const pick = (i) => (named && i > -1 ? cells[i] : undefined);
    const beRaw = named ? cells[cols.be] : cells[cells.length - 1];
    const player = named ? cells[cols.player] : cells[cells.length - 4];
    const pos = named ? pick(cols.pos) : cells[cells.length - 3];
    const price = named ? pick(cols.price) : cells[cells.length - 2];
    const digits = String(beRaw || "").replace(/[^0-9-]/g, "");
    const be = Number(digits);
    if (!player || !/[a-z]/i.test(player) || digits === "" || !Number.isFinite(be)) continue;
    out.push({ player, pos: pos || "", price: price || "", be });
  }
  return out;
}

function chunkByLines(text, maxLen = 35000) {
  const chunks = [];
  let current = "";
  for (const line of text.split("\n")) {
    if (current.length + line.length + 1 > maxLen && current) {
      chunks.push(current);
      current = line;
    } else {
      current += (current ? "\n" : "") + line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function askGeminiBreakevens(pageText, env) {
  const prompt = `Read this Outta Their League breakevens page text. Return ONLY a JSON array, no prose, one object per player listed in the lists or tables:
[{"player":"Full Name","pos":"HLF","price":"254k","be":12}]
Keep names exactly as shown. "be" is the integer breakeven (may be negative). Do not invent players or numbers.

PAGE TEXT:
${pageText}`;
  try {
    const r = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY, "Api-Revision": API_REVISION },
      body: JSON.stringify({ model: env.GEMINI_MODEL || DEFAULT_MODEL, input: prompt }),
    });
    if (!r.ok) return null;
    const { text } = readOutput(await r.json());
    return extractJsonArray(text);
  } catch {
    return null;
  }
}

// ---- SuperCoach rounds from nrlsupercoachstats.com (hourly at minute 30) ----
// The site's table loads JSON from stats.php?grid_id=list1, one row per player per round.
// Its stat columns are SuperCoach POINTS per category (they add up to the score), so raw counts are
// recovered by dividing by each category's points value, then an ESTIMATED Fantasy score is built from them.
// FG: count is in 5-point units, so a 2-point field goal counts as 2.
// Polite use: one small request per season per hour, only while there is something new; credited in the app.

const SC_SITE = "https://www.nrlsupercoachstats.com/stats.php";
const SC_CREDIT = "SuperCoach scores: nrlsupercoachstats.com";
const SC_UA = "Mozilla/5.0 (compatible; Forty20/1.0; +https://www.forty20.au)";
const SC_MAX_RD = 27;
// SuperCoach points per unit, worked out from the 2026 data (every value in a column is a multiple of these).
const SC_UNIT = { TR: 17, TS: 12, LT: 4, GO: 4, FG: 5, TA: 1, MT: -1, TB: 2, FD: 6, OL: 4, IO: 2, LB: 10, LA: 8, FT: 10, H8: 2, HU: 1, IT: 5, PC: -2, ER: -2, SS: -8, KD: -3 };
// ESTIMATED Fantasy points per count, fitted on 1,801 player-rounds of 2026 against the real Fantasy scores
// (average miss about 3 points a game). Kick metres are not in the data, so goals, 40/20s and kicked-dead
// counts carry extra weight as a stand-in for kickers. Names: TR try, TS try assist, LT last touch, GO goal,
// FG field goal, TA tackle, MT missed tackle, TB tackle bust, FD forced drop-out, OL offload, IO ineffective offload,
// LB line break, LA line-break assist, FT 40/20, H8 hit-up 8m+, HU hit-up under 8m, IT intercept, PC penalty,
// ER error, SS sin bin, KD kicked dead.
const FAN_FROM_SC = { TR: 8.57, TS: 6.1, LT: 2.23, GO: 3.06, FG: 9.94, TA: 0.99, MT: -1.69, TB: 2.3, FD: 4.46, OL: 3.68, IO: 1.44, LB: 4.84, LA: 2.85, FT: 11.27, H8: 1.06, HU: 0.67, IT: 4.13, PC: -1.78, ER: -1.65, SS: -5.11, KD: 5.55 };

function scName(raw) {
  const s = String(raw || "").replace(/<[^>]+>/g, "").trim();
  const i = s.indexOf(",");
  return i > 0 ? `${s.slice(i + 1).trim()} ${s.slice(0, i).trim()}` : s;
}

function scCounts(row) {
  const c = {};
  for (const k of Object.keys(SC_UNIT)) c[k] = Math.round((Number(row[k]) || 0) / SC_UNIT[k]);
  return c;
}

function fantasyFromSc(row) {
  const c = scCounts(row);
  let p = 0;
  for (const k of Object.keys(FAN_FROM_SC)) p += (c[k] || 0) * FAN_FROM_SC[k];
  return Math.round(p);
}

async function fetchScRound(year, rd) {
  const filters = JSON.stringify({ groupOp: "AND", rules: [{ field: "Rd", op: "eq", data: rd }] });
  const url = `${SC_SITE}?year=${year}&grid_id=list1&rows=1000&jqgrid_page=1&sidx=Name&sord=asc&_search=true&filters=${encodeURIComponent(filters)}`;
  try {
    const r = await fetch(url, { headers: { "user-agent": SC_UA, accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { error: `http ${r.status}` };
    const text = await r.text();
    if (text[0] !== "{") return { missing: true };   // season table not created yet, or a block page
    const data = JSON.parse(text);
    return { rows: Array.isArray(data.rows) ? data.rows : [] };
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
}

// Compact row: [name, team, pos1, pos2, startPrice, endPrice, be, roundPriceChange, seasonPriceChange, mins, score, base, fantasyEst]
function compactScRows(rows) {
  return rows
    .filter((r) => r && r.Name2)
    .map((r) => [
      scName(r.Name2), String(r.Team || ""), String(r.Posn1 || ""), String(r.Posn2 || ""),
      Number(r.Price) || 0, Number(r.EndPrice) || Number(r.Price) || 0, Number(r.BE) || 0,
      Number(r.RoundPriceChange) || 0, Number(r.SeasonPriceChange) || 0,
      Number(r.Mins) || 0, Number(r.Score) || 0, Number(r.Base) || 0, fantasyFromSc(r),
    ]);
}

async function runSupercoach(now, env) {
  if (now.getUTCMinutes() !== 30) return { ran: false };
  const { seasonNow, seasonPast } = getSeasonConfig(env);
  const report = {};
  for (const year of [seasonPast, seasonNow]) {
    const stateKey = `sc:${year}:state`;
    const state = (await env.STATUS.get(stateKey, "json")) || { lastRd: 0, lastAt: 0, hash: "" };
    const nowMs = now.getTime();
    let rd = state.lastRd + 1;
    // A round fills in game by game, so the newest round is re-read for 4 days after it first appeared.
    const recheck = state.lastRd > 0 && nowMs - state.lastAt < 4 * 864e5;
    if (rd > SC_MAX_RD && !recheck) { report[year] = "complete"; continue; }

    let res = rd <= SC_MAX_RD ? await fetchScRound(year, String(rd).padStart(2, "0")) : { rows: [] };
    if ((res.missing || (res.rows && !res.rows.length)) && recheck) {
      rd = state.lastRd;
      res = await fetchScRound(year, String(rd).padStart(2, "0"));
    }
    if (res.error) { report[year] = res.error; await env.STATUS.put("sc:log", JSON.stringify({ at: nowMs, year, rd, error: res.error })); continue; }
    if (res.missing || !res.rows.length) {
      // Before round 1 the site lists each player once (Rd "Totals") with his starting price.
      report[year] = year === seasonNow && state.lastRd === 0 ? await runScPreseason(year, seasonPast, env) : "nothing new";
      continue;
    }

    const compact = compactScRows(res.rows);
    const hash = await sha256(JSON.stringify(compact));
    if (rd === state.lastRd && hash === state.hash) { report[year] = `round ${rd} unchanged`; continue; }

    await env.STATUS.put(`sc:${year}:r:${rd}`, JSON.stringify(compact));
    const summary = await buildScSummary(year, Math.max(rd, state.lastRd), env);
    await Promise.all([
      env.STATUS.put(`sc:${year}:summary`, JSON.stringify(summary)),
      env.STATUS.put(stateKey, JSON.stringify({ lastRd: Math.max(rd, state.lastRd), lastAt: rd > state.lastRd ? nowMs : state.lastAt, hash })),
    ]);
    report[year] = `round ${rd}: ${compact.length} rows`;
  }
  return { ran: true, report };
}

// ---- Preseason starting prices (before round 1 of the new season) ----
// The new season's table first holds one "Totals" row per player: club, positions and starting price, no games.
// Until round 1 is played, /supercoach serves last season's scores with the new starting prices on top, so the
// app's SuperCoach mode shows the new prices straight away. "year" stays the scores' season (old app versions
// compare it with the Fantasy season); "priceYear" says whose prices they are. Round 1 replaces this summary.
async function fetchScPreseason(year) {
  const filters = JSON.stringify({ groupOp: "AND", rules: [{ field: "Rd", op: "eq", data: "Totals" }] });
  const url = `${SC_SITE}?year=${year}&grid_id=list1&rows=1000&jqgrid_page=1&sidx=Name&sord=asc&_search=true&filters=${encodeURIComponent(filters)}`;
  try {
    const r = await fetch(url, { headers: { "user-agent": SC_UA, accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { error: `http ${r.status}` };
    const text = await r.text();
    if (text[0] !== "{") return { missing: true };
    const data = JSON.parse(text);
    return { rows: Array.isArray(data.rows) ? data.rows : [] };
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
}

// Compact preseason row: [name, team, pos1, pos2, startPrice]. Rows without a price are left out.
function compactScPreseason(rows) {
  return rows
    .filter((r) => r && r.Name2 && String(r.Rd || "") === "Totals" && (Number(r.StartPrice) || Number(r.Price)) > 0)
    .map((r) => [scName(r.Name2), String(r.Team || ""), String(r.Posn1 || ""), String(r.Posn2 || ""), Number(r.StartPrice) || Number(r.Price) || 0]);
}

// Last season's per-player numbers (history, averages) with the new season's club, positions and starting price.
// Players new to SuperCoach have g: 0 and no history. Players with no new price are dropped (not in the new game).
function buildScPreseasonSummary(priceYear, past, compact) {
  const pastPlayers = (past && past.players) || {};
  const players = {};
  for (const [name, team, pos1, pos2, price] of compact) {
    const old = pastPlayers[name];
    const base = old
      ? JSON.parse(JSON.stringify(old))
      : { h: [], g: 0, avg: 0, a3: 0, m3: 0, am: 0, f5: 0, base: 0, fav: 0, f3: 0, ppm: 0 };
    players[name] = Object.assign(base, { team, pos: [pos1, pos2].filter(Boolean), price, be: 0, spc: 0, isNew: !old });
  }
  return {
    year: Number((past && past.year) || Number(priceYear) - 1),
    priceYear: Number(priceYear),
    preseason: true,
    lastRd: Number((past && past.lastRd) || 0),
    updated: new Date().toISOString(),
    credit: SC_CREDIT,
    source: `${SC_SITE}?year=${priceYear}`,
    players,
  };
}

async function runScPreseason(year, pastYear, env) {
  const res = await fetchScPreseason(year);
  if (res.error) { await env.STATUS.put("sc:log", JSON.stringify({ at: Date.now(), year, rd: "pre", error: res.error })); return `preseason ${res.error}`; }
  if (res.missing || !res.rows.length) return "nothing new";
  const compact = compactScPreseason(res.rows);
  if (!compact.length) return "nothing new";
  const hashKey = `sc:${year}:pre:hash`;
  const hash = await sha256(JSON.stringify(compact));
  if (hash === (await env.STATUS.get(hashKey)) && (await env.STATUS.get(`sc:${year}:summary`))) return `preseason prices unchanged (${compact.length})`;
  const past = await env.STATUS.get(`sc:${pastYear}:summary`, "json");
  const summary = buildScPreseasonSummary(year, past, compact);
  await env.STATUS.put(`sc:${year}:pre`, JSON.stringify(compact));
  await env.STATUS.put(`sc:${year}:summary`, JSON.stringify(summary));
  await env.STATUS.put(hashKey, hash);
  return `preseason prices: ${compact.length} players`;
}

// Per player: season numbers in the app's own field names, plus round history [rd, score, mins, base, 1, fantasyEst].
async function buildScSummary(year, lastRd, env) {
  const rounds = await Promise.all(
    Array.from({ length: lastRd }, (_, i) => env.STATUS.get(`sc:${year}:r:${i + 1}`, "json").then((rows) => [i + 1, rows || []]))
  );
  const players = {};
  for (const [rd, rows] of rounds) {
    for (const r of rows) {
      const [name, team, pos1, pos2, , endPrice, be, , spc, mins, score, base, fan] = r;
      const p = (players[name] = players[name] || { team, pos: [pos1, pos2].filter(Boolean), h: [] });
      Object.assign(p, { team, pos: [pos1, pos2].filter(Boolean), price: endPrice, be, spc });
      if (mins > 0) p.h.push([rd, score, mins, base, 1, fan]);
    }
  }
  const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : 0);
  for (const p of Object.values(players)) {
    const h = p.h;
    const last3 = h.slice(-3), last5 = h.slice(-5);
    Object.assign(p, {
      g: h.length,
      avg: avg(h.map((x) => x[1])),
      a3: avg(last3.map((x) => x[1])),
      m3: avg(last3.map((x) => x[2])),
      am: avg(h.map((x) => x[2])),
      f5: last5.length ? Math.min(...last5.map((x) => x[1])) : 0,
      base: avg(h.map((x) => x[3])),
      fav: avg(h.map((x) => x[5])),
      f3: avg(last3.map((x) => x[5])),
    });
    p.ppm = p.am ? Math.round((p.avg / p.am) * 100) / 100 : 0;
  }
  return { year: Number(year), lastRd, updated: new Date().toISOString(), credit: SC_CREDIT, source: `${SC_SITE}?year=${year}`, players };
}

async function supercoachResponse(year, env, cors) {
  const { seasonNow, seasonPast } = getSeasonConfig(env);
  const want = /^\d{4}$/.test(year || "") ? [year] : [seasonNow, seasonPast];
  for (const y of want) {
    const body = await env.STATUS.get(`sc:${y}:summary`);
    if (body) return kvJson(body, cors);
  }
  return kvJson("{}", cors);
}

// ---- Shared utilities ----

function readOutput(data) {
  let text = "";
  const sources = [];
  for (const step of data.steps || []) {
    if (step.type !== "model_output") continue;
    for (const block of step.content || []) {
      if (block.type === "text" && block.text) text += block.text;
      for (const a of block.annotations || []) {
        if (a.type === "url_citation" && a.url && !sources.some((s) => s.url === a.url)) {
          sources.push({ url: a.url, title: a.title || a.url });
        }
      }
    }
  }
  return { text, sources };
}

function extractJsonObject(text) {
  const cleaned = text.replace(/```(?:json)?/gi, "").replace(/```/g, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractJsonArray(text) {
  const cleaned = text.replace(/```(?:json)?/gi, "").replace(/```/g, "");
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "content-type": "application/json" } });
}

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sydneyParts(d) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-AU", {
      timeZone: "Australia/Sydney",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return { dow: p.weekday, h: Number(p.hour) % 24, m: Number(p.minute) };
}
