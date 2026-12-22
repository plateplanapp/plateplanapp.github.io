"""Bon Appetit (cafebonappetit.com): each cafe/day page embeds Bamco.menu_items and Bamco.dayparts as JSON."""
import html
import json
import re
import sys

from .common import GLUTEN_WORDS, allergen_codes, clock, fetch, num, title

FACTS = {"calories": "cal", "proteinContent": "protein", "fatContent": "fat", "saturatedFatContent": "satFat",
         "carbohydrateContent": "carbs", "fiberContent": "fiber", "sugarContent": "sugar", "sodiumContent": "sodium"}


def _js(page, pattern):
    m = re.search(pattern, page, re.S)
    return json.loads(m.group(1)) if m else None


def parse_item(iid, it):
    icons = [v for v in (it.get("cor_icon") or {}).values()] if isinstance(it.get("cor_icon"), dict) else []
    nd = it.get("nutrition_details") or {}
    item = {"id": "ba" + str(iid), "name": title(html.unescape(it.get("label") or "").strip())}
    if not item["name"] or not nd.get("calories"):
        return None
    for k, out in FACTS.items():
        v = num((nd.get(k) or {}).get("value"))
        if v is not None:
            item[out] = v
    ss = nd.get("servingSize") or {}
    item["serving"] = f"{ss.get('value', '')} {ss.get('unit', '')}".strip()
    labels = [i.lower() for i in icons]
    tags = set()
    if "vegan" in labels:
        tags |= {"vegan", "vegetarian"}
    if "vegetarian" in labels:
        tags.add("vegetarian")
    if "halal" in labels:
        tags.add("halal")
    if "kosher" in labels:
        tags.add("kosher")
    ingredients = html.unescape(re.sub(r"<[^>]+>", "", it.get("ingredients") or ""))[:600]
    known = "information unavailable" not in labels and ingredients
    if known and "wheat/gluten" not in labels and not GLUTEN_WORDS.search(item["name"] + " " + ingredients):
        tags.add("made_without_gluten")
    item["tags"] = sorted(tags)
    item["allergens"] = allergen_codes([l for l in icons if l not in ("Vegan", "Vegetarian", "Halal", "Kosher")])
    desc = html.unescape(re.sub(r"<[^>]+>", "", it.get("description") or "")).strip()
    if desc:
        item["desc"] = desc[:200]
    item["ingredients"] = ingredients
    return item


def parse_page(page):
    items = _js(page, r"Bamco\.menu_items\s*=\s*(\{.*?\});\s*\n") or {}
    meals = []
    for raw in re.findall(r"Bamco\.dayparts\['\d+'\]\s*=\s*(\{.*?\});\s*\n", page, re.S):
        try:
            dp = json.loads(raw)
        except ValueError:
            continue
        stations = []
        for st in dp.get("stations") or []:
            its = [parse_item(i, items[i]) for i in st.get("items") or [] if i in items]
            its = [i for i in its if i]
            if its:
                name = html.unescape(re.sub(r"<[^>]+>", "", st.get("label") or "")).strip("@ ")
                stations.append({"name": name, "items": its})
        if stations:
            hours = f"{clock(dp.get('starttime', ''))}-{clock(dp.get('endtime', ''))}".strip("-")
            meals.append({"name": dp.get("label") or "", "hours": hours, "stations": stations})
    return meals


def fetch_day(school, date):
    out = []
    for hall in school["halls"]:
        url = f"https://{school['host']}/cafe/{hall['slug']}/{date}/"
        try:
            meals = parse_page(fetch(url))
        except Exception as e:
            print(f"  {hall['name']}: error {e}", file=sys.stderr)
            continue
        if meals:
            out.append({"slug": hall["slug"], "name": hall["name"], "meals": meals})
    return out
