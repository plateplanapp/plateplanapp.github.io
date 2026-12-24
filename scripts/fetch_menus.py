#!/usr/bin/env python3
"""Download dining menus (with per-dish nutrition) for every school in scripts/schools.json.

Usage: python3 scripts/fetch_menus.py [--school ID ...] [YYYY-MM-DD ...]
With no dates it fetches today and the next 2 days in each school's time zone.
Writes data/<school>/menus/<date>.json, data/<school>/index.json and data/schools.json.
"""
import datetime as dt
import importlib
import json
import re
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from sources.common import meal_name, merge_meals  # noqa: E402

ROOT = os.path.join(HERE, "..", "data")


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def tidy(locs):
    for loc in locs:
        meals = []
        for m in loc["meals"]:
            n = meal_name(m["name"])
            if n:
                meals.append(dict(m, name=n))
            elif re.search(r"\bopen\b|all day", (m["name"] or "").lower()):
                # all-day menus (like a cafe that's "Open 11am-9pm") count for lunch and dinner
                meals += [dict(m, name="Lunch"), dict(m, name="Dinner")]
        loc["meals"] = meals
    return merge_meals(locs)


def run_school(school, dates):
    src = importlib.import_module("sources." + school["source"])
    folder = os.path.join(ROOT, school["id"], "menus")
    os.makedirs(folder, exist_ok=True)
    for date in dates:
        try:
            locs = tidy(src.fetch_day(school, date))
        except Exception as e:
            print(f"{school['id']} {date}: error {e}", file=sys.stderr)
            continue
        kosher = {h["slug"] for h in school["halls"] if h.get("kosher")}
        exchange = {h["slug"] for h in school["halls"] if h.get("exchange")}
        for l in locs:
            if l["slug"] in kosher:
                l["kosher"] = True
            if l["slug"] in exchange:
                l["exchange"] = True
        n = sum(len(s["items"]) for l in locs for m in l["meals"] for s in m["stations"])
        print(f"{school['id']} {date}: {n} dishes")
        if n:
            with open(os.path.join(folder, f"{date}.json"), "w") as f:
                json.dump({"date": date, "school": school["id"], "fetched": now_iso(), "locations": locs}, f, separators=(",", ":"))
    days = sorted(f[:-5] for f in os.listdir(folder) if f.endswith(".json"))
    with open(os.path.join(ROOT, school["id"], "index.json"), "w") as f:
        json.dump({"dates": days, "updated": now_iso()}, f)
    return days


def main(argv):
    schools = json.load(open(os.path.join(HERE, "schools.json")))
    only = [argv[i + 1] for i, a in enumerate(argv) if a == "--school"]
    dates = [a for a in argv if len(a) == 10 and a[4] == "-"]
    for s in schools:
        if only and s["id"] not in only:
            continue
        if dates:
            ds = dates
        else:
            today = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=s.get("tz", -5))).date()
            ds = [(today + dt.timedelta(days=i)).isoformat() for i in range(3)]
        run_school(s, ds)
    # Public list of schools for the app (with how many menu days each has).
    out = []
    for s in schools:
        idx = os.path.join(ROOT, s["id"], "index.json")
        days = json.load(open(idx))["dates"] if os.path.exists(idx) else []
        out.append({"id": s["id"], "name": s["name"], "short": s["short"], "area": s.get("area", ""), "aka": s.get("aka", ""), "tz": s.get("tz", -5),
                    "halls": s["halls"], "exchanges": s.get("exchanges", []), "exchangeLabel": s.get("exchangeLabel", "Meal exchange"),
                    "exchangeHint": s.get("exchangeHint", ""), "days": len(days)})
    with open(os.path.join(ROOT, "schools.json"), "w") as f:
        json.dump(out, f, indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])
