from news_feed import parse_feed, classify, events

RSS = """<?xml version="1.0"?><rss><channel>
<item><title>Ponga ruled out with hamstring, Hunt to start at fullback</title>
<description>Kalyn Ponga will miss Sunday's game. Fletcher Hunt starts.</description><link>https://example.com/1</link><pubDate>Tue, 03 Mar 2027 16:10:00 +1100</pubDate></item>
<item><title>Haas facing two weeks after grade one careless high tackle charge</title>
<description>Payne Haas has been charged by the match review committee.</description><link>https://example.com/2</link></item>
<item><title>Cotter re-signs until 2030</title><description>Reuben Cotter commits to the club.</description><link>https://example.com/3</link></item>
<item><title>Purdue shifts to five-eighth for Round 3</title><description>Jaxon Purdue moves into the halves.</description><link>https://example.com/4</link></item>
<item><title>Talagi dropped to NSW Cup</title><description>Blaize Talagi has been dropped.</description><link>https://example.com/5</link></item>
<item><title>Tom Trbojevic named to return from hamstring injury</title><description></description><link>https://example.com/6</link></item>
</channel></rss>"""

PLAYERS = [
    {"player_id": 1, "full_name": "Kalyn Ponga", "aka": []},
    {"player_id": 2, "full_name": "Payne Haas", "aka": []},
    {"player_id": 3, "full_name": "Reuben Cotter", "aka": []},
    {"player_id": 4, "full_name": "Jaxon Purdue", "aka": []},
    {"player_id": 5, "full_name": "Blaize Talagi", "aka": []},
    {"player_id": 6, "full_name": "Tom Trbojevic", "aka": []},
    {"player_id": 7, "full_name": "Jake Trbojevic", "aka": []},
    {"player_id": 8, "full_name": "Fletcher Hunt", "aka": []},
    {"player_id": 9, "full_name": "Ben Hunt", "aka": []},
]

items = parse_feed(RSS)
assert len(items) == 6 and items[0]["link"] == "https://example.com/1"

assert classify("Haas facing two weeks after grade one careless high tackle charge") == {"event": "SUSPENSION", "weeks": 2}
assert classify("Cotter re-signs until 2030") is None
assert classify("Purdue shifts to five-eighth")["to"] == "HLF"

ev = events(items, PLAYERS, source="test")
got = {(e["player_id"], e["event"]) for e in ev}
assert (1, "LATE OUT") in got, got
assert (2, "SUSPENSION") in got
assert not any(e["player_id"] == 3 for e in ev)          # re-signing ignored
assert (4, "POSITION CHANGE") in got
assert (5, "ROLE CHANGE") in got
assert (6, "RETURN") in got
assert not any(e["player_id"] == 7 for e in ev)          # shared surname: only the full name counts
assert (8, "ROLE CHANGE") in got and (8, "LATE OUT") not in got
assert not any(e["player_id"] == 9 for e in ev)
print("news feed tests passed:", len(ev), "events")
