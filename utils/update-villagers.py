"""
Builds villagers.json (gift tastes and schedules of every villager) from the
Stardew Valley Wiki (https://stardewvalleywiki.com).

Usage: python3 utils/update-villagers.py [cache_dir]
	cache_dir - optional folder for the downloaded wiki pages (reused if present)

Gift images are expected in images/gifts/<name>.png (lower case, words joined
by underscores); the script lists the ones that are missing.

The wiki content is licensed CC BY-NC-SA 3.0; villagers.json keeps that license.
"""
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

API = "https://stardewvalleywiki.com/mediawiki/api.php?action=parse&prop=wikitext&format=json&redirects=1&page="
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

# Wiki pages whose title differs from the name used in config.json
PAGES = {"Elliot": "Elliott"}

SEASONS = ("spring", "summer", "fall", "winter")
GROUP_TITLES = {"spring": "Spring", "summer": "Summer", "fall": "Fall", "winter": "Winter", "all": "All year", "other": "Deviations"}
MARRIAGE = ("marriage",)


def image_name(name):
	"""File name of a gift image: "Rabbit's Foot" -> rabbits_foot, "Piña Colada" -> pina_colada"""
	name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
	return re.sub(r"[^a-z0-9]+", "_", name.lower().replace("'", "")).strip("_")


def fetch(page, cache_dir):
	path = cache_dir and os.path.join(cache_dir, page + ".json")
	if path and os.path.exists(path):
		data = json.load(open(path, encoding="utf-8"))
	else:
		request = urllib.request.Request(API + urllib.parse.quote(page), headers={"User-Agent": "Mozilla/5.0 (compatible; generic-client)"})
		data = json.loads(urllib.request.urlopen(request, timeout=60).read().decode("utf-8"))
		if path:
			json.dump(data, open(path, "w", encoding="utf-8"))
		time.sleep(0.5)
	return data["parse"]["wikitext"]["*"]


def clean(text):
	"""Wikitext -> plain text"""
	text = re.sub(r"<ref[^>]*>.*?</ref>|<ref[^>]*/>|<!--.*?-->", "", text, flags=re.S)
	text = re.sub(r"\[\[File:[^\]]*\]\]", "", text)
	text = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", text)
	text = re.sub(r"\{\{[^{}]*\}\}", "", text)
	text = re.sub(r"<br\s*/?>", " ", text)
	text = re.sub(r"<[^>]+>", "", text)
	text = text.replace("'''", "").replace("''", "")
	text = html.unescape(text).replace("\u00a0", " ")
	return re.sub(r"\s+", " ", text).strip()


def section(text, title, level):
	"""Body of the section with the given heading"""
	marks = "=" * level
	match = re.search(r"^%s\s*%s\s*%s\s*$" % (marks, re.escape(title), marks), text, re.M)
	if not match:
		return ""
	rest = text[match.end():]
	end = re.search(r"^={2,%d}[^=]" % level, rest, re.M)
	return rest[:end.start()] if end else rest


def parse_gifts(body):
	"""Items of a gift table and the note about universal tastes"""
	items = []
	note = ""
	for row in re.split(r"^\|-.*$", body, flags=re.M):
		cells = [c.strip() for c in re.split(r"^\|", row, flags=re.M)[1:]]
		if not cells:
			continue
		if "colspan" in cells[1] if len(cells) > 1 else False:
			note = "; ".join(clean(li) for li in re.findall(r"<li>(.*?)</li>", cells[1], flags=re.S))
			continue
		image = re.search(r"\[\[File:([^\]|]+?)\.png", cells[0])
		if not image or len(cells) < 2:
			continue
		name = clean(cells[1])
		if name:
			# Dishes made in the kitchen have "Cooking" as their source
			cooked = len(cells) > 3 and "Cooking" in cells[3]
			items.append({"name": name, "image": image_name(name), "cooked": cooked})
	return items, note


def parse_rows(table):
	"""[time, text] rows of a schedule table"""
	rows = []
	for row in re.split(r"^\|-.*$", table, flags=re.M):
		row = "\n".join(line for line in row.split("\n") if not line.startswith("!") and not line.startswith("{|") and not line.startswith("|}"))
		cells = [re.sub(r"^\s*(?:style|class|colspan|rowspan)=\"[^\"]*\"\s*\|", "", c) for c in re.split(r"^\||\|\|", row.strip(), flags=re.M)]
		cells = [clean(c) for c in cells if clean(c)]
		if len(cells) >= 2:
			rows.append([cells[0], " ".join(cells[1:])])
	return rows


def parse_schedule(body):
	groups = []
	intro = []
	parts = re.split(r"\{\{ScheduleHeader\|([^}]*)\}\}", body)
	
	# Before the first season header: intro text and schedules that apply all year
	entries = []
	for chunk in re.split(r"(\{\|.*?^\|\})", parts[0], flags=re.S | re.M):
		if chunk.startswith("{|"):
			title = re.search(r"^!\s*(?:colspan=\"?2\"?\s*\|)?\s*(.+)$", chunk, re.M)
			rows = parse_rows(chunk)
			if rows:
				entries.append({"label": clean(title.group(1)) if title else "", "rows": rows})
		elif clean(chunk):
			intro.append(clean(chunk))
	if entries:
		groups.append({"id": "all", "title": GROUP_TITLES["all"], "entries": entries})
	
	# Season headers: '''Label''' followed by a table
	for i in range(1, len(parts), 2):
		header = parts[i].strip().lower()
		if header in MARRIAGE:
			continue
		group_id = header if header in SEASONS else "other"
		entries = []
		for label, extra, table in re.findall(r"^'''(.+?)'''([^\n]*)\n(\{\|.*?^\|\})", parts[i + 1], flags=re.S | re.M):
			rows = parse_rows(table)
			if rows:
				entries.append({"label": clean(label + " " + extra), "rows": rows})
		if entries:
			groups.append({"id": group_id, "title": GROUP_TITLES[group_id], "entries": entries})
	
	return {"intro": " ".join(intro), "groups": groups}


def main():
	cache_dir = sys.argv[1] if len(sys.argv) > 1 else None
	if cache_dir:
		os.makedirs(cache_dir, exist_ok=True)
	config = json.load(open(os.path.join(ROOT, "config.json"), encoding="utf-8"))
	
	# Gifts everybody loves
	friendship = fetch("Friendship", cache_dir)
	universal_names = re.findall(r"^\*\{\{Name\|([^}|]+)", section(friendship, "Universal Loves", 3).split("====")[0], re.M)
	universal_loves = [{"name": name, "image": image_name(name), "cooked": False} for name in universal_names]
	
	villagers = []
	for season in ("spring", "summer", "fall", "winter"):
		for event in config["events"][season]:
			if event.get("festival"):
				continue
			name = event["name"]
			page = PAGES.get(name, name)
			text = fetch(page, cache_dir)
			
			gifts = section(text, "Gifts", 2)
			loves, love_note = parse_gifts(section(gifts, "Love", 3))
			likes, like_note = parse_gifts(section(gifts, "Like", 3))
			
			# Universally loved gifts this villager does not love
			not_loved = []
			for title in ("Like", "Neutral", "Dislike", "Hate"):
				for item in parse_gifts(section(gifts, title, 3))[0]:
					if item["name"] in universal_names:
						not_loved.append(item["name"])
			
			schedule = section(text, "Schedule", 2)
			villagers.append({
				"id": name.lower(),
				"name": page,
				"birthday": {"season": season, "day": event["day"]},
				"loves": [item for item in loves if item["name"] not in universal_names],
				"likes": likes,
				"like_note": like_note,
				"not_loved": sorted(set(not_loved)),
				"schedule": parse_schedule(schedule),
			})
	
	# Sorted by birthday (config.json lists the events of a season by day)
	villagers.sort(key=lambda v: (SEASONS.index(v["birthday"]["season"]), v["birthday"]["day"]))
	data = {
		"source": "https://stardewvalleywiki.com",
		"license": "CC BY-NC-SA 3.0",
		"universal_loves": universal_loves,
		"villagers": villagers,
	}
	path = os.path.join(ROOT, "villagers.json")
	json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
	print("Wrote %d villagers to villagers.json (%d KB)" % (len(villagers), os.path.getsize(path) // 1024))
	
	# Gift images that still have to be added
	gifts = {}
	for villager in villagers:
		for item in villager["loves"] + villager["likes"]:
			gifts[item["image"]] = item["name"]
	for item in universal_loves:
		gifts[item["image"]] = item["name"]
	folder = os.path.join(ROOT, "images", "gifts")
	existing = set(os.listdir(folder)) if os.path.isdir(folder) else set()
	missing = sorted(image for image in gifts if image + ".png" not in existing)
	print("%d gifts, %d images missing in images/gifts/:" % (len(gifts), len(missing)))
	for image in missing:
		print("\t%s.png\t(%s)" % (image, gifts[image]))


if __name__ == "__main__":
	main()
