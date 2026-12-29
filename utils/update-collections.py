"""
Builds collections.json (every fish, mineral and artifact with the places it
can be found) from the Stardew Valley Wiki (https://stardewvalleywiki.com)
and downloads the icons into images/collections/.

Usage: python3 utils/update-collections.py [cache_dir]
	cache_dir - optional folder for the downloaded wiki pages (reused if present)

Icons are saved as images/collections/<name>.png (lower case, words joined by
underscores); icons that already exist are not downloaded again. The wiki
refuses image downloads from Python's urllib, so curl is used for everything.

The wiki content is licensed CC BY-NC-SA 3.0; collections.json keeps that license.
"""
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.parse

API = "https://stardewvalleywiki.com/mediawiki/api.php?format=json&"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
IMAGES = os.path.join(ROOT, "images", "collections")

# Text for the fish that are caught in the submarine (their table has no location column)
NIGHT_MARKET = [
	"Night Market submarine ride (Winter 15-17, 5pm - 2am)",
	"Southwest corner of The Beach with Magic Bait",
]

# group id, name, word for a ticked item, wiki page, [(section title, section name, optional)]
GROUPS = [
	("fish", "Fish", "caught", "Fish", [
		("Fishing Pole Fish", "Fishing pole", False),
		("Night Market Fish", "Night Market", False),
		("Legendary Fish", "Legendary", False),
		("Legendary Fish II", "Legendary II (Extended Family quest)", True),
		("Crab Pot Fish", "Crab pot", False),
		("Other Catchables", "Other catchables", False),
	]),
	("minerals", "Minerals", "donated", "Minerals", [
		("Foraged Minerals", "Foraged minerals", False),
		("Gems", "Gems", False),
		("Geode Minerals", "Geode minerals", False),
	]),
	("artifacts", "Artifacts", "donated", "Artifacts", [
		("Artifacts", "Artifacts", False),
	]),
]


def image_name(name):
	"""File name of an icon: "Dwarf Scroll I" -> dwarf_scroll_i"""
	name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
	return re.sub(r"[^a-z0-9]+", "_", name.lower().replace("'", "")).strip("_")


def curl(url, binary=False):
	result = subprocess.run(["curl", "-sS", "--fail", "--retry", "3", url], capture_output=True)
	if result.returncode != 0:
		raise RuntimeError("curl failed for %s: %s" % (url, result.stderr.decode("utf-8", "replace")))
	return result.stdout if binary else result.stdout.decode("utf-8")


def fetch(page, cache_dir):
	path = cache_dir and os.path.join(cache_dir, page + ".json")
	if path and os.path.exists(path):
		data = json.load(open(path, encoding="utf-8"))
	else:
		data = json.loads(curl(API + "action=parse&prop=wikitext&redirects=1&page=" + urllib.parse.quote(page)))
		if path:
			json.dump(data, open(path, "w", encoding="utf-8"))
		time.sleep(0.5)
	return data["parse"]["wikitext"]["*"]


def section(text, title):
	"""Body of the section with this heading (any level), up to the next heading"""
	match = re.search(r"^(=+)\s*" + re.escape(title) + r"\s*=+\s*$", text, flags=re.M)
	if not match:
		raise RuntimeError("section not found: " + title)
	rest = text[match.end():]
	end = re.search(r"^=+[^=\n]+=+\s*$", rest, flags=re.M)
	return rest[:end.start()] if end else rest


def template(match):
	"""Text of a wiki template: {{Name|Duggy|10%}} -> Duggy (10%)"""
	parts = [part.strip() for part in match.group(1).split("|")]
	name = parts[0].lower()
	args = [part for part in parts[1:] if not re.match(r"^[a-z]+=", part)]
	if name in ("name", "npc"):
		if not args:
			return ""
		extra = [arg for arg in args[1:] if arg]
		return "\n" + args[0] + (" (" + ", ".join(extra) + ")" if extra else "") + "\n"
	if name in ("season", "weather inline"):
		return args[0] if args else ""
	if name == "bundle":
		return ""
	return ""


def clean(text):
	"""Wikitext of a table cell -> list of plain text lines"""
	text = re.sub(r"<ref[^>]*>.*?</ref>|<ref[^>]*/>|<!--.*?-->|<section[^>]*/>", "", text, flags=re.S)
	text = text.replace("{{!}}", "\x00")
	text = re.sub(r"\[\[:?File:[^\]]*\]\]", "", text)
	previous = None
	while previous != text:
		previous = text
		text = re.sub(r"\{\{([^{}]*)\}\}", template, text)
	text = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", text)
	text = text.replace("\x00", "|")
	text = re.sub(r"<br\s*/?>|</?li[^>]*>|</?ul[^>]*>|</?p>|\u2022", "\n", text)
	text = re.sub(r"<[^>]+>", "", text)
	text = text.replace("&amp;", "&").replace("&nbsp;", " ").replace("\u2013", "-").replace("\u2014", "-")
	text = text.replace("'''", "").replace("''", "")
	
	lines = []
	for line in text.split("\n"):
		line = re.sub(r"\s+", " ", line.lstrip("*").strip()).strip(" ,")
		# A line that only continues the previous one, e.g. "(All Seasons on Ginger Island)"
		if line and lines and (line.startswith("(") or lines[-1].endswith(",")):
			lines[-1] = lines[-1].rstrip(",") + (" " if line.startswith("(") else ", ") + line
		elif line:
			lines.append(line)
	return lines


def parse_table(body):
	"""First wiki table of a section -> list of {header: cell wikitext}"""
	start = body.find("{|")
	end = body.find("\n|}", start)
	if start == -1 or end == -1:
		raise RuntimeError("table not found")
	
	headers = []
	rows = []
	for block in re.split(r"^\|-.*$", body[start:end], flags=re.M):
		cells = []
		for line in block.split("\n"):
			line = re.sub(r"^<section[^>]*/>(<!--.*?-->)?", "", line)
			if line.startswith("{|"):
				continue
			if line.startswith("!"):
				# Header cell: drop the attributes before the last single |
				header = re.sub(r"\[\[File:[^\]]*\]\]", "", line[1:])
				headers.append(clean(header.split("|")[-1])[0] if clean(header.split("|")[-1]) else "")
			elif line.startswith("|"):
				cell = line[1:].lstrip("|")	# "||" at the start of a line is a typo on the wiki
				# Drop cell attributes such as data-sort-value="25"| or class="no-wrap"|
				cell = re.sub(r"^\s*(?:[a-z-]+=\"[^\"]*\"\s*)+\|", "", cell)
				cells.append(cell)
			elif cells:
				cells[-1] += "\n" + line
		if cells:
			rows.append(cells)
	
	return [dict(zip(headers, row)) for row in rows]


def download_images(items):
	"""Download the icons that are not in images/collections/ yet; returns the missing ones"""
	os.makedirs(IMAGES, exist_ok=True)
	existing = set(os.listdir(IMAGES))
	wanted = [item for item in items if item["image"] + ".png" not in existing]
	
	for i in range(0, len(wanted), 40):
		batch = wanted[i:i + 40]
		titles = "|".join("File:" + item["file"] for item in batch)
		data = json.loads(curl(API + "action=query&prop=imageinfo&iiprop=url&titles=" + urllib.parse.quote(titles)))
		query = data["query"]
		renamed = dict((entry["from"], entry["to"]) for entry in query.get("normalized", []))
		urls = {}
		for page in query["pages"].values():
			if page.get("imageinfo"):
				urls[page["title"]] = page["imageinfo"][0]["url"]
		
		for item in batch:
			title = "File:" + item["file"]
			url = urls.get(renamed.get(title, title))
			if not url:
				continue
			content = curl(url, binary=True)
			if content[:8] != b"\x89PNG\r\n\x1a\n":
				continue
			open(os.path.join(IMAGES, item["image"] + ".png"), "wb").write(content)
			time.sleep(0.2)
	
	existing = set(os.listdir(IMAGES))
	return [item for item in items if item["image"] + ".png" not in existing]


def main():
	cache_dir = sys.argv[1] if len(sys.argv) > 1 else None
	if cache_dir:
		os.makedirs(cache_dir, exist_ok=True)
	
	groups = []
	all_items = []
	for group_id, group_name, done, page, sections in GROUPS:
		text = fetch(page, cache_dir)
		group = {"id": group_id, "name": group_name, "done": done, "sections": []}
		ids = set()
		
		for title, section_name, optional in sections:
			entry = {"name": section_name, "items": []}
			if optional:
				entry["optional"] = True
			
			for row in parse_table(section(text, title)):
				name = (clean(row.get("Name", "")) or [""])[0]
				file = re.search(r"\[\[File:([^\]|]+)", row.get("Image", ""))
				if not name or not file:
					raise RuntimeError("%s / %s: row without name or image: %r" % (page, title, row))
				
				# Two artifacts share a name; their icons tell them apart: "Strange Doll (green)"
				if file.group(1).strip().startswith(name + " ("):
					name = re.sub(r"\.png$", "", file.group(1).strip())
				
				item = {"id": image_name(name), "name": name, "image": image_name(name)}
				if item["id"] in ids:
					continue	# e.g. a fish listed in two tables
				ids.add(item["id"])
				
				where = clean(row.get("Location", "") or row.get("Source", ""))
				if title == "Night Market Fish":
					where = list(NIGHT_MARKET)
				item["where"] = where
				for key in ("Time", "Season", "Weather"):
					value = clean(row.get(key, ""))
					if value:
						item[key.lower()] = ", ".join(value)
				
				entry["items"].append(item)
				all_items.append(dict(item, file=file.group(1).strip()))
			
			group["sections"].append(entry)
		groups.append(group)
	
	missing = download_images(all_items)
	
	result = {
		"source": "https://stardewvalleywiki.com (pages Fish, Minerals, Artifacts)",
		"license": "CC BY-NC-SA 3.0",
		"groups": groups,
	}
	path = os.path.join(ROOT, "collections.json")
	json.dump(result, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent="\t")
	open(path, "a", encoding="utf-8").write("\n")
	
	for group in groups:
		counts = ", ".join("%s %d" % (entry["name"], len(entry["items"])) for entry in group["sections"])
		print("%s: %d (%s)" % (group["name"], sum(len(entry["items"]) for entry in group["sections"]), counts))
	print("%d images missing in images/collections/:" % len(missing))
	for item in missing:
		print("\t%s.png (%s)" % (item["image"], item["name"]))
	no_place = [item["name"] for item in all_items if not item["where"]]
	if no_place:
		print("Without a place: " + ", ".join(no_place))


if __name__ == "__main__":
	main()
