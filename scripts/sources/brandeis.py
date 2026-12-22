"""Brandeis (Harvest Table): each hall page embeds full nutrition JSON per dish."""
import html
import json
import re
import sys

BASE = "https://www.brandeishospitality.com/locations/{slug}/?date={date}"

FACT_KEYS = {
    "Calories": "cal", "Total Fat": "fat", "Saturated Fat": "satFat",
    "Total Carbohydrate": "carbs", "Dietary Fiber": "fiber", "Total Sugars": "sugar",
    "Added Sugars": "addedSugar", "Protein": "protein", "Sodium": "sodium",
}


from .common import fetch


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


def fetch_day(school, date):
    out = []
    for hall in school["halls"]:
        try:
            meals = parse_page(fetch(BASE.format(slug=hall["slug"], date=date)))
        except Exception as e:  # keep going if one hall fails
            print(f"  {hall['name']}: error {e}", file=sys.stderr)
            continue
        if meals:
            out.append({"slug": hall["slug"], "name": hall["name"], "meals": meals})
    return out
