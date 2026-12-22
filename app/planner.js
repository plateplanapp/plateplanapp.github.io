// PlatePlan planning engine: turns a day's menu + a student's profile into meal plans.
// No dependencies, works in the browser and in Node (for tests).
(function (root) {
  "use strict";

  const MEAL_ORDER = ["Breakfast", "Lunch", "Dinner"];
  const MEAL_SHARE = { Breakfast: 0.25, Lunch: 0.35, Dinner: 0.4 };

  // Words that mark an item as a topping or sauce, not something to plan a meal around.
  const CONDIMENT = /\b(sauce|dressing|gravy|syrup|vinaigrette|ketchup|mustard|mayo|mayonnaise|pesto|aioli|salsa|pico de gallo|guacamole|hummus|tzatziki|relish|pickle|pickles|croutons|seasoning|cinnamon|sugar|butter|cream cheese|jam|jelly|spread|oil|vinegar|lettuce|romaine|greens|arugula|onions?|cheese crumbles|shredded .*cheese|parmesan|sliced .*cheese|american cheese|olives|crackers|chef's special|water|lemon|lime|raisins|seeds?|flax|granola|sprinkles|whipped)\b/i;
  const DESSERT = /\b(cookie|brownie|cake|cupcake|blondie|bar|pie|muffin|donut|doughnut|pudding|ice cream|cobbler|crisp|danish|pastry|scone|churro|croissant|cinnamon roll)s?\b/i;

  const HALAL_BAD = /\b(pork|bacon|ham|pepperoni|prosciutto|salami|chorizo|lard|gelatin|wine|beer|rum|bourbon|pancetta|carnitas)\b/i;
  const TURKEY_OK = /\bturkey (bacon|ham|pepperoni|sausage|salami)\b/i;

  // allergy chip -> menu allergen codes + ingredient keywords
  const ALLERGY_RULES = {
    milk: { codes: ["milk"], words: /\b(milk|cheese|butter|cream|yogurt|whey|casein)\b/i },
    egg: { codes: ["egg"], words: /\begg/i },
    gluten: { codes: ["wheat", "gluten"], words: /\b(wheat|flour|barley|rye|bread|pasta)\b/i },
    soy: { codes: ["soybean", "soy"], words: /\b(soy|tofu|edamame|tempeh)\b/i },
    fish: { codes: ["fish"], words: /\b(fish|salmon|tuna|cod|tilapia|pollock|anchov)/i },
    shellfish: { codes: ["shellfish", "crustacean"], words: /\b(shrimp|crab|lobster|scallop|clam|mussel|oyster|crawfish)/i },
    peanut: { codes: ["peanut", "peanuts"], words: /\bpeanut/i },
    treenut: { codes: ["tree_nuts", "treenut", "tree_nut"], words: /\b(almond|walnut|pecan|cashew|pistachio|hazelnut|macadamia|pine nut)/i },
    sesame: { codes: ["sesame"], words: /\b(sesame|tahini)\b/i },
  };

  const FRIED = /\b(fried|fries|crispy|popcorn chicken|nuggets?|tots|tater|tempura|breaded|battered|onion rings|mozzarella sticks|hash brown|chips|wings|katsu|schnitzel|fritters?|egg rolls?|spring rolls?|churros?|doughnuts?|donuts?|funnel)\b/i;
  const VEG = /\b(broccoli|spinach|kale|greens|salad|carrots?|cauliflower|zucchini|squash|peppers?|tomato(es)?|cucumbers?|brussels|green beans|asparagus|eggplant|mushrooms?|peas|corn|beets?|cabbage|okra|vegetables?|veggies?|veggie|edamame|chickpeas|beans|lentils?|fruit|melon|berries|apples?|oranges?|banana|pineapple|grapes)\b/i;
  const norm = (n) => String(n || "").toLowerCase().replace(/\s+/g, " ").trim();
  const isVeg = (it) => VEG.test(it.name) && (it.cal || 0) <= 250 && !FRIED.test(it.name);

  // Why a dish doesn't fit this person (null = it fits).
  function whyNot(it, p) {
    const tags = it.tags || [], txt = itemText(it), d = p.diet || [], st = p.styles || [];
    if (d.includes("vegan") && !tags.includes("vegan")) return "Not vegan";
    if (d.includes("vegetarian") && !tags.includes("vegetarian") && !tags.includes("vegan")) return "Not vegetarian";
    if (d.includes("glutenfree") && !tags.includes("made_without_gluten")) return "Has gluten";
    if (d.includes("halal") && HALAL_BAD.test(txt) && !TURKEY_OK.test(txt)) return "Not halal";
    for (const a of p.allergies || []) {
      const r = ALLERGY_RULES[a];
      if (!r) continue;
      if ((it.allergens || []).some((c) => r.codes.includes(c)) || r.words.test(txt)) return "Allergy";
    }
    for (const w of p.dislikes || []) if (w && norm(it.name).includes(norm(w))) return "You don't like " + w;
    const learned = p.learned || {};
    if ((learned.hidden || []).includes(norm(it.name))) return "You hid this";
    if (st.includes("nofried") && FRIED.test(it.name)) return "Fried";
    if (st.includes("healthy") && ((it.satFat || 0) > 8 || (it.sodium || 0) > 1300 || (it.addedSugar || 0) > 15 || FRIED.test(it.name))) return "Not on the healthy list";
    if (st.includes("lowsodium") && (it.sodium || 0) > 800) return "High sodium";
    if (st.includes("lowsugar") && ((it.addedSugar || 0) > 10 || DESSERT.test(it.name))) return "High sugar";
    return null;
  }

  function calcTargets(p) {
    let cal = 2200, protein = 120;
    if (p.weightLb && p.heightIn && p.age) {
      const kg = p.weightLb * 0.4536, cm = p.heightIn * 2.54;
      let bmr = 10 * kg + 6.25 * cm - 5 * p.age + (p.sex === "f" ? -161 : 5);
      const act = { low: 1.375, mid: 1.55, high: 1.725 }[p.activity || "mid"];
      cal = bmr * act;
      const perKg = { lose: 2.0, maintain: 1.6, muscle: 2.0, better: 1.4 }[p.goal || "maintain"];
      protein = kg * perKg;
    } else if (p.goal === "muscle") { cal = 2700; protein = 150; }
    else if (p.goal === "lose") { cal = 2200; protein = 130; }
    cal += { lose: -450, muscle: 300, maintain: 0, better: 0 }[p.goal || "maintain"];
    if (p.customCal) cal = p.customCal;
    if (p.customProtein) protein = p.customProtein;
    return { cal: Math.round(cal / 10) * 10, protein: Math.round(protein) };
  }

  function itemText(it) { return (it.name + " " + (it.ingredients || "")).toLowerCase(); }

  // Is this dish allowed for this person?
  function allowed(it, p) { return whyNot(it, p) === null; }

  function hallsFor(p, day) {
    let halls = day.locations.map((l) => l.slug);
    const kosherHalls = day.locations.filter((l) => l.kosher).map((l) => l.slug);
    if ((p.diet || []).includes("kosher") && kosherHalls.length) return kosherHalls;
    halls = halls.filter((s) => !kosherHalls.includes(s) || (p.halls || []).includes(s));
    if (p.halls && p.halls.length) halls = halls.filter((s) => p.halls.includes(s));
    return halls;
  }

  function role(it) {
    const cal = it.cal || 0, pr = it.protein || 0;
    if (pr >= 10 && (pr * 4) / Math.max(cal, 1) >= 0.25) return "protein";
    if (DESSERT.test(it.name)) return "treat";
    if (cal <= 90) return "light";
    return "side";
  }

  // Candidate dishes for one meal at one hall, with each dish tagged with where it is.
  function candidates(day, slug, mealName, p) {
    const loc = day.locations.find((l) => l.slug === slug);
    if (!loc) return null;
    const meal = loc.meals.find((m) => m.name === mealName);
    if (!meal) return null;
    const out = [];
    for (const st of meal.stations) {
      for (const it of st.items) {
        if (!it.cal || it.cal < 30 || it.cal > 1200) continue;
        if (CONDIMENT.test(it.name)) continue;
        if (!allowed(it, p)) continue;
        out.push(Object.assign({}, it, { station: st.name, role: role(it) }));
      }
    }
    return { loc, meal, items: out };
  }

  // Small seeded random so a day's plan stays the same until you shuffle it.
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
  }
  function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

  function totals(items) {
    const t = { cal: 0, protein: 0, carbs: 0, fat: 0 };
    for (const it of items) {
      const q = it.qty || 1;
      t.cal += (it.cal || 0) * q; t.protein += (it.protein || 0) * q;
      t.carbs += (it.carbs || 0) * q; t.fat += (it.fat || 0) * q;
    }
    for (const k in t) t[k] = Math.round(t[k]);
    return t;
  }

  function score(items, target, p) {
    p = p || {};
    const t = totals(items), st = p.styles || [], plan = p.planStyle || "balanced";
    const proW = plan === "protein" ? 5 : 2.5;
    const proTarget = plan === "protein" ? target.protein * 1.2 : target.protein;
    let s = Math.abs(t.cal - target.cal) / target.cal * 3;
    if (t.protein < proTarget) s += (proTarget - t.protein) / Math.max(proTarget, 1) * proW;
    const stations = new Set(items.map((i) => i.station));
    s += (items.length - stations.size) * 0.15; // variety across stations
    if (t.cal) s += Math.max(0, (t.fat * 9) / t.cal - 0.4) * 2; // not too greasy
    if (plan === "simple") s += Math.max(0, items.length - 2) * 0.35;
    const vegCount = items.filter(isVeg).length;
    if (plan === "veggie" || st.includes("veggies")) s += vegCount ? -Math.min(vegCount, 2) * 0.35 : 0.6;
    if (st.includes("healthy")) {
      const sod = items.reduce((a, i) => a + (i.sodium || 0) * (i.qty || 1), 0);
      const sat = items.reduce((a, i) => a + (i.satFat || 0) * (i.qty || 1), 0);
      s += Math.max(0, sod / Math.max(t.cal, 1) - 1.2) * 0.6 + Math.max(0, (sat * 9) / Math.max(t.cal, 1) - 0.1) * 3;
      s -= Math.min(vegCount, 2) * 0.12;
    }
    const sc = (p.learned || {}).scores || {};
    for (const i of items) s -= Math.max(-3, Math.min(3, sc[norm(i.name)] || 0)) * 0.08;
    return s;
  }

  // Pick 2-4 dishes that land close to the calorie and protein target.
  function bestCombo(cands, target, rand, allowTreat, p, mainId) {
    const by = { protein: [], side: [], light: [], treat: [] };
    for (const c of cands) by[c.role].push(c);
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    let best = null, bestS = Infinity;
    for (let n = 0; n < 2500; n++) {
      const items = [];
      const used = new Set();
      const add = (it, qty) => { if (it && !used.has(it.id)) { used.add(it.id); items.push(Object.assign({}, it, { qty })); } };
      const simple = p && p.planStyle === "simple";
      const mains = mainId ? by.protein.filter((x) => x.id === mainId) : by.protein;
      if (mains.length) add(pick(mains), rand() < 0.3 ? 2 : 1);
      const sides = simple ? (rand() < 0.6 ? 1 : 0) : 1 + Math.floor(rand() * 2);
      for (let k = 0; k < sides; k++) add(pick(by.side.length && rand() < 0.75 ? by.side : by.protein.concat(by.side)), 1);
      if (by.light.length && rand() < (p && (p.planStyle === "veggie" || (p.styles || []).includes("veggies")) ? 0.95 : simple ? 0.3 : 0.7)) add(pick(by.light), 1);
      if (allowTreat && !(p && ((p.styles || []).includes("healthy") || (p.styles || []).includes("lowsugar"))) && by.treat.length && rand() < 0.25) add(pick(by.treat), 1);
      if (!items.length) continue;
      const s = score(items, target, p);
      if (s < bestS) { bestS = s; best = items; }
    }
    return best ? { items: best, score: bestS } : null;
  }

  // Build-your-own: make one dish from a bar's ingredients (omelet bar, pasta bar, salad bar...).
  // Picks 1-2 protein bases, a few add-ins and at most one sauce/topping, closest to the target.
  const BAR = /omelet|omelette|scramble|build|byo|b\.y\.o|create|make your own|\bbar\b|deli|sandwich|salad|bowl|pasta|global|forage|action|stir ?fry|wok|taco|burrito|grain|yogurt|parfait|pizza|panini|wrap|toppings?/i;
  function barScore(st) {
    const n = st.items.filter((i) => i.cal != null).length;
    return (BAR.test(st.name) ? 10 : 0) + Math.min(n, 12) / 2;
  }
  function buildFromStation(items, target, p, seed) {
    const ok = items.filter((it) => it.cal != null && it.cal <= 900 && allowed(it, p)).map((it) => Object.assign({}, it, { role: role(it) }));
    const sauces = ok.filter((it) => CONDIMENT.test(it.name));
    const base = ok.filter((it) => !CONDIMENT.test(it.name) && it.role === "protein");
    const adds = ok.filter((it) => !CONDIMENT.test(it.name) && it.role !== "protein" && it.role !== "treat");
    if (!base.length && !adds.length) return null;
    const rand = rng(hash("build" + (seed || 0) + items.length));
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    let best = null, bestS = Infinity;
    for (let n = 0; n < 2000; n++) {
      const out = [], used = new Set();
      const add = (it, qty) => { if (it && !used.has(it.id)) { used.add(it.id); out.push(Object.assign({}, it, { qty })); } };
      const nb = base.length ? 1 + (rand() < 0.35 ? 1 : 0) : 0;
      for (let k = 0; k < nb; k++) add(pick(base), rand() < 0.35 ? 2 : 1);
      const veg = ok.filter((x) => isVeg(x) && !used.has(x.id));
      if (veg.length) add(pick(veg), 1);
      const na = Math.min(adds.length, 1 + Math.floor(rand() * 3));
      for (let k = 0; k < na; k++) add(pick(adds), 1);
      if (sauces.length && rand() < 0.5) add(pick(sauces), 1);
      if (!out.length) continue;
      const sc = score(out, target, p) + (out.length < 3 ? 0.5 : 0) + (out.some(isVeg) ? 0 : 0.6);
      if (sc < bestS) { bestS = sc; best = out; }
    }
    return best ? { items: best, totals: totals(best) } : null;
  }

  function mealNames(day) {
    const names = new Set();
    day.locations.forEach((l) => l.meals.forEach((m) => names.add(m.name)));
    return MEAL_ORDER.filter((m) => names.has(m));
  }

  // state: { seed, locked: { Breakfast: {items, slug?, outside?} ... } }
  // Locked meals (eaten, swapped or replaced by outside food) keep their items;
  // the rest are re-planned to fit what's left of the day's targets.
  function planDay(day, profile, state) {
    state = state || {};
    const targets = calcTargets(profile);
    const names = mealNames(day);
    const locked = state.locked || {};
    const extras = state.extras || [];
    let usedCal = 0, usedPro = 0, freeShare = 0;
    for (const n of names) {
      if (locked[n]) { const t = totals(locked[n].items); usedCal += t.cal; usedPro += t.protein; }
      else freeShare += MEAL_SHARE[n];
    }
    const ex = totals(extras);
    usedCal += ex.cal; usedPro += ex.protein;
    const leftCal = Math.max(targets.cal - usedCal, 0), leftPro = Math.max(targets.protein - usedPro, 0);
    const halls = hallsFor(profile, day);
    const meals = [];
    let treatUsed = false;
    for (const n of names) {
      if (locked[n]) {
        const l = locked[n];
        const loc = l.slug && day.locations.find((x) => x.slug === l.slug);
        const meal = loc && loc.meals.find((m) => m.name === n);
        meals.push({ name: n, slug: l.slug || null, hall: loc ? loc.name : l.outside ? "Outside food" : "", hours: meal ? meal.hours : "", items: l.items, totals: totals(l.items), locked: true, eaten: !!l.eaten, outside: !!l.outside, built: l.built || null });
        continue;
      }
      const share = MEAL_SHARE[n] / (freeShare || 1);
      const target = { cal: Math.max(leftCal * share, 150), protein: leftPro * share };
      const rand = rng(hash(day.date + n + (state.seed || 0)));
      let best = null;
      for (const slug of halls) {
        const c = candidates(day, slug, n, profile);
        if (!c || c.items.length < 2) continue;
        const r = bestCombo(c.items, target, rand, profile.treats !== false && !treatUsed, profile);
        if (r && (!best || r.score < best.score)) best = Object.assign(r, { slug, hall: c.loc.name, hours: c.meal.hours });
      }
      if (best && best.items.some((i) => i.role === "treat")) treatUsed = true;
      if (best) meals.push({ name: n, slug: best.slug, hall: best.hall, hours: best.hours, items: best.items, totals: totals(best.items), target: { cal: Math.round(target.cal), protein: Math.round(target.protein) } });
      else meals.push({ name: n, slug: null, hall: "", hours: "", items: [], totals: totals([]), empty: true });
    }
    const all = meals.flatMap((m) => m.items).concat(extras);
    return { targets, meals, extras, totals: totals(all) };
  }

  // Up to n different ways to eat one meal: different main dish and/or hall.
  function mealOptions(day, profile, mealName, target, n) {
    const out = [], seenMain = new Set();
    for (const slug of hallsFor(profile, day)) {
      const c = candidates(day, slug, mealName, profile);
      if (!c || c.items.length < 2) continue;
      const mains = c.items.filter((i) => i.role === "protein");
      const tries = mains.length ? mains : [null];
      for (const m of tries) {
        const r = bestCombo(c.items, target, rng(hash(mealName + slug + (m ? m.id : ""))), false, profile, m ? m.id : null);
        if (!r) continue;
        const key = slug + "|" + (r.items[0] && r.items[0].id);
        if (seenMain.has(key)) continue; seenMain.add(key);
        out.push({ slug, hall: c.loc.name, hours: c.meal.hours, items: r.items, totals: totals(r.items), score: r.score });
      }
    }
    out.sort((a, b) => a.score - b.score);
    // keep variety: at most 2 options with the same hall at the top
    return out.slice(0, n || 4);
  }

  // Alternatives for one dish in a meal, closest in calories/protein first.
  function swapOptions(day, profile, slug, mealName, current, inPlan) {
    const c = candidates(day, slug, mealName, profile);
    if (!c) return [];
    const taken = new Set(inPlan.map((i) => i.id));
    return c.items
      .filter((i) => !taken.has(i.id))
      .map((i) => Object.assign(i, { d: Math.abs(i.cal - current.cal * (current.qty || 1)) / 200 + Math.abs(i.protein - current.protein * (current.qty || 1)) / 15 + (i.role === current.role ? 0 : 0.8) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 12);
  }

  const api = { buildFromStation, barScore, calcTargets, allowed, whyNot, planDay, swapOptions, mealOptions, totals, candidates, mealNames, norm, isVeg, FRIED, ALLERGY_RULES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Planner = api;
})(this);
