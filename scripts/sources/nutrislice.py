"""Nutrislice ({sub}.api.nutrislice.com): JSON week menus per hall and menu type, with nutrition per food.

School config: "sub": "tufts", halls: [{"slug", "name", "menus": {"Breakfast": "<menu-type>", ...}}]
A hall can list several menu types for one meal (e.g. each station is its own menu type).
"""
import sys

from .common import GLUTEN_WORDS, allergen_codes, fetch_json, num

FACTS = {"calories": "cal", "g_protein": "protein", "g_fat": "fat", "g_saturated_fat": "satFat", "g_carbs": "carbs",
         "g_fiber": "fiber", "g_sugar": "sugar", "g_added_sugar": "addedSugar", "mg_sodium": "sodium"}
_week_cache = {}


def week(sub, hall, menu_type, date):
    y, m, d = date.split("-")
    url = f"https://{sub}.api.nutrislice.com/menu/api/weeks/school/{hall}/menu-type/{menu_type}/{y}/{m}/{d}/"
    if url not in _week_cache:
        _week_cache[url] = fetch_json(url)
    return _week_cache[url]


def parse_food(f):
    n = f.get("rounded_nutrition_info") or {}
    if not f.get("name") or n.get("calories") is None:
        return None
    item = {"id": "ns" + str(f.get("id")), "name": f["name"].strip()}
    for k, out in FACTS.items():
        v = num(n.get(k))
        if v is not None:
            item[out] = v
    ss = f.get("serving_size_info") or {}
    item["serving"] = f"{ss.get('serving_size_amount') or ''} {ss.get('serving_size_unit') or ''}".strip()
    icons = [i.get("name") or "" for i in ((f.get("icons") or {}).get("food_icons") or [])]
    low = [i.lower() for i in icons]
    tags = set()
    if any("vegan" in i for i in low):
        tags |= {"vegan", "vegetarian"}
    if any("vegetarian" in i for i in low):
        tags.add("vegetarian")
    if any("halal" in i for i in low):
        tags.add("halal")
    if any("kosher" in i for i in low):
        tags.add("kosher")
    ingredients = (f.get("ingredients") or "")[:600]
    if any("gluten free" in i or "gluten-free" in i or "made without gluten" in i for i in low):
        tags.add("made_without_gluten")
    elif "gluten" not in " ".join(low) and "wheat" not in " ".join(low) and not GLUTEN_WORDS.search(item["name"] + " " + ingredients):
        tags.add("made_without_gluten")
    item["tags"] = sorted(tags)
    item["allergens"] = allergen_codes([i for i in icons if not any(w in i.lower() for w in ("vegan", "vegetarian", "halal", "kosher", "free"))])
    if f.get("description"):
        item["desc"] = f["description"][:200]
    item["ingredients"] = ingredients
    return item


def stations_for(sub, hall, menu_type, date):
    label = None
    if "|" in menu_type:
        menu_type, label = menu_type.split("|", 1)
    days = week(sub, hall, menu_type, date).get("days") or []
    day = next((d for d in days if d.get("date") == date), None)
    stations, cur = [], None
    for mi in (day or {}).get("menu_items") or []:
        if mi.get("is_station_header") or mi.get("is_section_title"):
            nm = (mi.get("text") or "").strip() or "Menu"
            cur = {"name": f"{label} · {nm}" if label else nm, "items": []}
            stations.append(cur)
            continue
        it = parse_food(mi.get("food") or {})
        if not it:
            continue
        if cur is None:
            cur = {"name": label or "Menu", "items": []}
            stations.append(cur)
        cur["items"].append(it)
    return [s for s in stations if s["items"]]


def fetch_day(school, date):
    out = []
    for hall in school["halls"]:
        meals = []
        for meal, types in hall["menus"].items():
            types = types if isinstance(types, list) else [types]
            sts = []
            for t in types:
                try:
                    sts += stations_for(school["sub"], hall["slug"], t, date)
                except Exception as e:
                    print(f"  {hall['name']} {t}: error {e}", file=sys.stderr)
            if meal == "Breakfast" and hall.get("allday"):
                sts = [x for x in sts if "breakfast" in x["name"].lower()]
            elif meal != "Breakfast":
                # All-day stations often list a breakfast section; keep it out of lunch and dinner.
                sts = [x for x in sts if "breakfast" not in x["name"].lower()]
            if sts:
                meals.append({"name": meal, "hours": hall.get("hours", {}).get(meal, ""), "stations": sts})
        if meals:
            out.append({"slug": hall["slug"], "name": hall["name"], "meals": meals})
    return out
