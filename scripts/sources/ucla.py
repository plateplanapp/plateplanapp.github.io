"""UCLA Dining (dining.ucla.edu): each restaurant page lists that day's dishes by meal and station,
and each dish links to /menu-item/?recipe=<id>, which has the full nutrition label.

School config: halls: [{"slug": "<page slug>", "name": ...}]
Page: https://dining.ucla.edu/<slug>/?date=YYYY-MM-DD (the site only serves yesterday through 6 days ahead).
Station blocks look like <div class='... meal-station' id='<meal>-<Station-Name>'>, where <meal> is
breakfast, lunch, dinner, brunch or allday.
"""
import html
import re
import sys
import time

from .common import GLUTEN_WORDS, allergen_codes, fetch, num

BASE = "https://dining.ucla.edu"
_recipes = {}

STATION_RE = re.compile(r"<div class='[^']*meal-station' id='([a-z]+)-[^']*'>(.*?)(?=<div class='[^']*meal-station' id=|<div id='icon-legend'|$)", re.S)
CARD_RE = re.compile(r"<section class='recipe-card[^']*'>(.*?)</section>", re.S)
LABELS = {"Calories": "cal", "Total Fat": "fat", "Saturated Fat": "satFat", "Total Carbohydrate": "carbs",
          "Dietary Fiber": "fiber", "Sugars": "sugar", "Includes Added Sugars": "addedSugar", "Sodium": "sodium",
          "Protein": "protein"}
MEALS = {"breakfast": "Breakfast", "brunch": "Brunch", "lunch": "Lunch", "dinner": "Dinner", "allday": "All day"}


def text_lines(h):
    h = re.sub(r"<script.*?</script>|<style.*?</style>", "", h, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", "\n", h))
    return [l.strip() for l in t.split("\n") if l.strip()]


def recipe(rid):
    """Nutrition label for one dish (cached for the whole run, since dishes repeat across days)."""
    if rid in _recipes:
        return _recipes[rid]
    time.sleep(0.15)  # be gentle with the site
    try:
        lines = text_lines(fetch(f"{BASE}/menu-item/?recipe={rid}"))
    except Exception as e:
        print(f"  recipe {rid}: error {e}", file=sys.stderr)
        _recipes[rid] = None
        return None
    out = {}
    for i, l in enumerate(lines[:-1]):
        if l == "Serving Size:":
            out["serving"] = lines[i + 1]
        if l in LABELS and LABELS[l] not in out:
            out[LABELS[l]] = num(re.sub(r"[a-z]+$", "", lines[i + 1]))
        if l.startswith("Ingredients:") and "ingredients" not in out:
            rest = l[len("Ingredients:"):].strip() or (lines[i + 1] if i + 1 < len(lines) else "")
            out["ingredients"] = rest[:600]
    out["contains"] = [l[len("Contains "):] for l in lines if l.startswith("Contains ")]
    _recipes[rid] = out
    return out


def parse_card(card):
    m = re.search(r"<h3>(.*?)</h3>", card, re.S)
    rid = re.search(r"recipe=(\d+)", card)
    if not m or not rid:
        return None
    name = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()
    icons = re.findall(r"class='menu-meal-station__allergen-icon (de-[a-z]+-icon)[^']*' title='([^']*)'", card)
    r = recipe(rid.group(1))
    if not r or r.get("cal") is None:
        return None  # theme headers and items without a label
    item = {"id": "ucla" + rid.group(1), "name": name}
    for k in ("cal", "protein", "fat", "satFat", "carbs", "fiber", "sugar", "addedSugar", "sodium"):
        if r.get(k) is not None:
            item[k] = r[k]
    item["serving"] = r.get("serving", "")
    diet = [t.lower() for kind, t in icons if kind == "de-diet-icon"]
    allergens = [t for kind, t in icons if kind == "de-allergen-icon"] + r.get("contains", [])
    tags = set()
    if "vegan" in diet:
        tags |= {"vegan", "vegetarian"}
    if "vegetarian" in diet:
        tags.add("vegetarian")
    if "halal" in diet:
        tags.add("halal")
    if "kosher" in diet:
        tags.add("kosher")
    ingredients = r.get("ingredients", "")
    if not any(re.search(r"gluten|wheat", a, re.I) for a in allergens) and not GLUTEN_WORDS.search(name + " " + ingredients):
        tags.add("made_without_gluten")
    item["tags"] = sorted(tags)
    item["allergens"] = allergen_codes([a.replace("-", " ") for a in allergens if not re.search(r"alcohol|carbon", a, re.I)])
    item["ingredients"] = ingredients
    return item


def station_name(block):
    m = re.search(r"<h2>(.*?)</h2>", block, re.S)
    return html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip().title() if m else "Menu"


def fetch_day(school, date):
    out = []
    for hall in school["halls"]:
        try:
            page = fetch(f"{BASE}/{hall['slug']}/?date={date}")
        except Exception as e:
            print(f"  {hall['name']}: error {e}", file=sys.stderr)
            continue
        # The site quietly shows a different day if the date is out of range, so check it.
        title = re.search(r"<p class='at-a-glance-page-title'>([^<]+)</p>", page)
        if title:
            y, mo, d = date.split("-")
            if not re.search(rf"\b{int(d)}, {y}", title.group(1)):
                continue
        meals = {}
        for meal_id, block in STATION_RE.findall(page):
            items = [it for it in (parse_card(c) for c in CARD_RE.findall(block)) if it]
            if items:
                meals.setdefault(MEALS.get(meal_id, meal_id.title()), []).append({"name": station_name(block), "items": items})
        if meals:
            out.append({"slug": hall["slug"], "name": hall["name"],
                        "meals": [{"name": n, "hours": hall.get("hours", {}).get(n, ""), "stations": s} for n, s in meals.items()]})
    return out
