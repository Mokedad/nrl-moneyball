"""News reader: keeps only the news that moves Fantasy points.

Reads RSS/Atom feeds (club sites, NRL.com), finds the players named in each
item, and keeps an item only if it is one of these events:

  LATE OUT        ruled out / withdrawn / late change
  INJURY          injured, scans, sidelined, weeks out (with weeks if given)
  RETURN          cleared, named to return, back from injury
  SUSPENSION      charged, banned, suspended, weeks (with weeks if given)
  ROLE CHANGE     starting / benched / dropped / recalled / promoted
  POSITION CHANGE moves to / shifts to / named at <position>

Everything else (re-signings, community news, match reports) is ignored.
Only headline + summary are read, and each event links back to the source,
so the app never republishes the article.

FEEDS is config: check each URL and the site's terms before switching it on.
"""
import re
import xml.etree.ElementTree as ET
from html import unescape

FEEDS = {
    # name: url  - fill in and verify before enabling (none verified yet)
}

POSITIONS = {"fullback": "WFB", "wing": "WFB", "winger": "WFB", "centre": "CTR", "five-eighth": "HLF",
             "five eighth": "HLF", "halfback": "HLF", "halves": "HLF", "hooker": "HOK", "dummy half": "HOK",
             "lock": "MID", "prop": "MID", "front row": "MID", "second row": "EDG", "back row": "EDG", "edge": "EDG"}
NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "eight": 8, "ten": 10, "twelve": 12}
_W = r"(\d+|one|two|three|four|five|six|eight|ten|twelve)"

RULES = [  # (event, pattern) - first match wins, so the most specific go first
    ("SUSPENSION", r"\b(suspend\w*|ban(ned)?|charged|judiciary|grade \w+ (careless|dangerous)|sin bin\w* .*charge)"),
    ("LATE OUT", r"\b(ruled out|withdrawn|late (change|withdrawal|mail)|won't play|will miss|out of (this|the) week|scratched)"),
    ("RETURN", r"\b(return\w*|cleared to play|back from (injury|suspension)|named to return|comeback)"),
    ("POSITION CHANGE", r"\b(move[sd]? to|shift(s|ed)? to|switch(es|ed)? to|named at|start at|play at) (the )?"
                        r"(fullback|wing|winger|centre|five[- ]eighth|halfback|halves|hooker|dummy half|lock|prop|front row|second row|back row|edge)"),
    ("ROLE CHANGE", r"\b(dropped|axed|benched|to the bench|recalled|promoted|starting|starts\b|start(s|ed)? in|earns? (a )?start|"
                    r"bench role|captain\w*|takes? over kicking|goal ?kick\w*)"),
    ("INJURY", r"\b(injur\w*|scans?|sidelined|hamstring|knee|ankle|shoulder|concussion|hia|acl|calf|fracture\w*|"
               r"broken|torn|syndesmosis|weeks? out|surgery)"),
]


def _text(el, tag):
    for t in (tag, "{http://www.w3.org/2005/Atom}" + tag):
        x = el.find(t)
        if x is not None:
            if tag == "link" and x.get("href"):
                return x.get("href")
            return unescape(re.sub(r"<[^>]+>", " ", x.text or "")).strip()
    return ""


def parse_feed(xml):
    root = ET.fromstring(xml)
    items = root.findall(".//item") or root.findall(".//{http://www.w3.org/2005/Atom}entry")
    out = []
    for it in items:
        out.append({"title": _text(it, "title"),
                    "summary": _text(it, "description") or _text(it, "summary"),
                    "link": _text(it, "link"),
                    "date": _text(it, "pubDate") or _text(it, "updated")})
    return out


def name_index(players):
    """players: [{player_id, full_name, aka:[...], name:'J. Smith'}].
    Full names always count. A surname alone counts only if no other player has it."""
    idx, surnames = {}, {}
    for p in players:
        fn = p.get("full_name")
        if not fn:
            continue
        idx[fn.lower()] = p["player_id"]
        for a in p.get("aka") or []:
            idx[a.lower()] = p["player_id"]
        sn = fn.split()[-1].lower()
        surnames.setdefault(sn, set()).add(p["player_id"])
    for sn, ids in surnames.items():
        if len(ids) == 1 and len(sn) > 3:
            idx.setdefault(sn, next(iter(ids)))
    return idx


def find_players(text, idx):
    t = text.lower()
    hits, taken = [], []
    for key in sorted(idx, key=len, reverse=True):   # full names before surnames
        for m in re.finditer(r"(?<![\w'])" + re.escape(key) + r"(?![\w'])", t):
            if any(a <= m.start() < b for a, b in taken):
                continue
            taken.append((m.start(), m.end()))
            if idx[key] not in hits:
                hits.append(idx[key])
    return hits


def classify(text):
    t = text.lower()
    for event, pat in RULES:
        m = re.search(pat, t)
        if m:
            ev = {"event": event}
            w = re.search(_W + r"[- ](weeks?|games?|matches)", t)
            if w and event in ("INJURY", "SUSPENSION", "LATE OUT"):
                n = w.group(1)
                ev["weeks"] = int(n) if n.isdigit() else NUM[n]
            if event == "POSITION CHANGE":
                ev["to"] = POSITIONS[re.sub(r"\s+", " ", m.group(m.lastindex).replace("-", " ")).replace("five eighth", "five eighth")] \
                    if m.group(m.lastindex) in POSITIONS else POSITIONS.get(m.group(m.lastindex).replace("-", " "), "?")
            return ev
    return None


def clauses(text):
    """Split on sentence ends, commas, semicolons and ' while '/' as ', so
    'Ponga ruled out, Hunt to start at fullback' gives each player his own event."""
    return [c.strip() for c in re.split(r"[.;:!?]\s+|,\s+|\s+(?:while|as|but|and)\s+(?=[A-Z])", text) if c.strip()]


def events(items, players, source=""):
    idx = name_index(players)
    seen, out = set(), []
    for it in items:
        text = f"{it['title']}. {it['summary']}"
        for cl in clauses(text):
            ev = classify(cl)
            if not ev:
                continue
            for pid in find_players(cl, idx):
                key = (pid, ev["event"], it["link"] or it["title"])
                if key in seen:
                    continue
                seen.add(key)
                out.append(dict(ev, player_id=pid, headline=it["title"], link=it["link"],
                                date=it["date"], source=source))
    return out
