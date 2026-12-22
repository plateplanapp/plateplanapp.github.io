"""Shared helpers for the menu readers. Every reader returns the same shape:
[{"slug", "name", "meals": [{"name", "hours", "stations": [{"name", "items": [item]}]}]}]
item = {id, name, serving, cal, protein, fat, satFat, carbs, fiber, sugar, sodium,
        tags: [vegan, vegetarian, made_without_gluten, halal, kosher],
        allergens: [milk, egg, wheat, soy, fish, shellfish, peanut, tree_nuts, sesame],
        desc?, ingredients}
"""
import gzip
import json
import re
import urllib.request

UA = "Mozilla/5.0 (compatible; PlatePlan menu reader; +https://plateplanapp.github.io)"


def fetch(url, data=None, headers=None):
    h = {"User-Agent": UA, "Accept-Encoding": "gzip"}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, headers=h)
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
        return body.decode("utf-8", "replace")


def fetch_json(url, **kw):
    return json.loads(fetch(url, **kw))


def num(v):
    try:
        f = float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None
    return round(f, 1)


MEAL_MAP = [
    (r"breakfast|morning", "Breakfast"),
    (r"brunch", "Lunch"),
    (r"lunch|midday", "Lunch"),
    (r"dinner|supper|evening", "Dinner"),
]


def meal_name(label):
    """Map a hall's meal label to Breakfast / Lunch / Dinner (None = skip, e.g. late night)."""
    s = (label or "").lower()
    for pat, name in MEAL_MAP:
        if re.search(pat, s):
            return name
    return None


ALLERGEN_WORDS = {
    "milk": r"milk|dairy", "egg": r"\begg", "wheat": r"wheat|gluten", "soy": r"\bsoy",
    "fish": r"\bfish", "shellfish": r"shellfish|crustacean", "peanut": r"peanut",
    "tree_nuts": r"tree ?nut", "sesame": r"sesame",
}


def allergen_codes(labels):
    out = set()
    for lab in labels:
        for code, pat in ALLERGEN_WORDS.items():
            if re.search(pat, lab or "", re.I):
                out.add(code)
    return sorted(out)


GLUTEN_WORDS = re.compile(r"\b(wheat|flour|barley|rye|bread|pasta|couscous|seitan|panko|breaded|bun|tortilla|pita|soy sauce)\b", re.I)


def merge_meals(locs):
    """Merge meals that map to the same name (e.g. Brunch + Lunch) inside each location."""
    for loc in locs:
        merged = {}
        for m in loc["meals"]:
            if m["name"] in merged:
                merged[m["name"]]["stations"] += m["stations"]
            else:
                merged[m["name"]] = m
        order = ["Breakfast", "Lunch", "Dinner"]
        loc["meals"] = sorted(merged.values(), key=lambda m: order.index(m["name"]))
    return [l for l in locs if l["meals"]]


SMALL = {"and", "or", "with", "of", "the", "a", "in", "on", "de", "al", "en"}


def title(name):
    """'carolina-style pulled pork' -> 'Carolina-Style Pulled Pork' (leaves mixed-case names alone)."""
    if name != name.lower():
        return name
    words = name.split(" ")
    return " ".join(w if (i and w in SMALL) else "-".join(p[:1].upper() + p[1:] for p in w.split("-"))
                    for i, w in enumerate(words))


def clock(hhmm):
    """'17:30' -> '5:30pm'."""
    try:
        h, m = [int(x) for x in hhmm.split(":")[:2]]
    except ValueError:
        return hhmm
    suf = "am" if h < 12 else "pm"
    h = h % 12 or 12
    return f"{h}{':%02d' % m if m else ''}{suf}"
