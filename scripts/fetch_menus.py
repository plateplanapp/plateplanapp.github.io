#!/usr/bin/env python3
"""Download Brandeis dining menus (with per-dish nutrition) and save them as JSON.

Usage: python3 scripts/fetch_menus.py [YYYY-MM-DD ...]
With no dates it fetches today and the next 2 days (US Eastern time).
Writes data/menus/<date>.json and updates data/index.json.
"""
import datetime as dt
import html
import json
import os
import re
import sys
import urllib.request

BASE = "https://www.brandeishospitality.com/locations/{slug}/?date={date}"
LOCATIONS = [
    ("lower-usdan", "Usdan"),
    ("the-farm-table-at-sherman-2", "Sherman"),
    ("the-farm-table-at-sherman", "Kosher Table"),
]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")

FACT_KEYS = {
    "Calories": "cal", "Total Fat": "fat", "Saturated Fat": "satFat",
    "Total Carbohydrate": "carbs", "Dietary Fiber": "fiber", "Total Sugars": "sugar",
    "Added Sugars": "addedSugar", "Protein": "protein", "Sodium": "sodium",
}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "PlatePlan menu reader"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def parse_item(classes, blob):
    data = json.loads(html.unescape(blob))
    item = {"name": data.get("name", "").strip(), "serving": data.get("serving_size") or ""}
    for f in data.get("facts") or []:
        k = FACT_KEYS.get(f.get("label"))
        if k and isinstance(f.get("value"), (int, float)):
            item[k] = round(f["value"], 1)
    item["tags"] = sorted({c[5:] for c in classes.split() if c.startswith("prop-")})
    item["allergens"] = sorted({c[9:] for c in classes.split()
                                if c.startswith("allergen-") and not c.startswith("allergen-has_")})
    desc = (data.get("description") or "").strip()
    if desc:
        item["desc"] = desc[:200]
    item["ingredients"] = (data.get("ingredients_list") or "")[:600]
    return item


def parse_page(page):
    tabs = [html.unescape(t).strip() for t in re.findall(r'c-tabs-nav__link-inner[^>]*>([^<]*)', page)]
    blocks = re.split(r'<div class="c-tab[ "]', page)[1:]
    blocks = [b for b in blocks if "menu-station" in b]
    meals = []
    for idx, block in enumerate(blocks):
        label = tabs[idx] if idx < len(tabs) else f"Meal {idx + 1}"
        m = re.match(r"(.*?)\s*\((.*)\)\s*$", label)
        name, hours = (m.group(1), m.group(2)) if m else (label, "")
        stations = []
        parts = re.split(r'<h4 class="toggle-menu-station-data"[^>]*>', block)[1:]
        for part in parts:
            sname = html.unescape(part.split("</h4>", 1)[0]).strip()
            items = []
            for cm in re.finditer(
                    r'class="(show-nutrition[^"]*)" data-recipe="([^"]+)"[^>]*>.*?'
                    r'id="recipe-nutrition-\2"[^>]*>\s*(\{.*?\})\s*</div>', part, re.S):
                try:
                    it = parse_item(cm.group(1), cm.group(3))
                except ValueError:
                    continue
                it["id"] = cm.group(2)
                items.append(it)
            if items:
                stations.append({"name": sname, "items": items})
        if stations:
            meals.append({"name": name, "hours": hours, "stations": stations})
    return meals


def fetch_day(date):
    out = {"date": date, "fetched": dt.datetime.now(dt.timezone.utc).replace(tzinfo=None).isoformat(timespec="seconds") + "Z", "locations": []}
    for slug, label in LOCATIONS:
        try:
            meals = parse_page(fetch(BASE.format(slug=slug, date=date)))
        except Exception as e:  # keep going if one hall fails
            print(f"  {label}: error {e}", file=sys.stderr)
            continue
        if meals:
            out["locations"].append({"slug": slug, "name": label, "meals": meals})
    return out


def main(dates):
    os.makedirs(os.path.join(ROOT, "menus"), exist_ok=True)
    for date in dates:
        day = fetch_day(date)
        n = sum(len(s["items"]) for l in day["locations"] for m in l["meals"] for s in m["stations"])
        print(f"{date}: {n} dishes")
        if n:
            with open(os.path.join(ROOT, "menus", f"{date}.json"), "w") as f:
                json.dump(day, f, separators=(",", ":"))
    days = sorted(f[:-5] for f in os.listdir(os.path.join(ROOT, "menus")) if f.endswith(".json"))
    with open(os.path.join(ROOT, "index.json"), "w") as f:
        json.dump({"dates": days, "updated": dt.datetime.now(dt.timezone.utc).replace(tzinfo=None).isoformat(timespec="seconds") + "Z"}, f)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        main(sys.argv[1:])
    else:
        today = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - dt.timedelta(hours=5)).date()
        main([(today + dt.timedelta(days=i)).isoformat() for i in range(3)])
