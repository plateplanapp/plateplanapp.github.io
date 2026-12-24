// PlatePlan planning engine: turns a day's menu + a student's profile into meal plans.
// No dependencies, works in the browser and in Node (for tests).
(function (root) {
  "use strict";

  const MEAL_ORDER = ["Breakfast", "Lunch", "Afternoon snack", "Dinner", "Evening snack"];
  const MEAL_SHARE = { Breakfast: 0.25, Lunch: 0.35, Dinner: 0.4, "Afternoon snack": 0.1, "Evening snack": 0.1 };
  // Snacks are picked from the menu of a nearby meal.
  const SNACK_SRC = { "Afternoon snack": "Lunch", "Evening snack": "Dinner" };
  const isSnack = (n) => !!SNACK_SRC[n];

  // Words that mark an item as a topping or sauce, not something to plan a meal around.
  const CONDIMENT = /\b(alfredo|marinara|sauce|dressing|gravy|syrup|vinaigrette|ketchup|mustard|mayo|mayonnaise|pesto|aioli|salsa|pico de gallo|guacamole|hummus|tzatziki|relish|pickle|pickles|croutons|seasoning|cinnamon|sugar|butter|cream cheese|jam|jelly|spread|oil|vinegar|lettuce|romaine|greens|arugula|onions?|cheese crumbles|shredded .*cheese|parmesan|sliced .*cheese|american cheese|olives|crackers|chef's special|water|lemon|lime|raisins|seeds?|flax|granola|sprinkles|whipped)\b/i;
  const DESSERT = /\b(turnover|strudel|tart|eclair|cannoli|tiramisu|cheesecake|baklava|cookie|brownie|cake|cupcake|blondie|bar|pie|muffin|donut|doughnut|pudding|ice cream|cobbler|crisp|danish|pastry|scone|churro|croissant|cinnamon roll)s?\b/i;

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
    let halls = day.locations.filter((l) => !l.exchange).map((l) => l.slug);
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
    const meal = loc.meals.find((m) => m.name === (SNACK_SRC[mealName] || mealName));
    if (!meal) return null;
    const out = [], pool = [];
    // snacks can come from anything the hall serves that day
    const stations = isSnack(mealName) ? loc.meals.flatMap((m) => m.stations) : meal.stations;
    const seen = new Set();
    for (const st of stations) {
      for (const it of st.items) {
        if (it.cal == null || it.cal > 1200 || !allowed(it, p) || seen.has(it.id)) continue;
        seen.add(it.id);
        const x = Object.assign({}, it, { station: st.name, role: role(it), kind: kind(it, st.name, SNACK_SRC[mealName] ? "Snack" : mealName) });
        // Some schools list fruit by the ounce (watermelon: 9 cal). Scale it up to a normal cup.
        if ((x.kind === "fruit" || x.kind === "snack") && FRUIT.test(it.name) && it.cal >= 5 && it.cal < 30) {
          const k = Math.min(8, Math.round(80 / it.cal));
          for (const f of ["cal", "protein", "carbs", "fat", "fiber", "sugar", "sodium"]) if (x[f] != null) x[f] = Math.round(x[f] * k * 10) / 10;
          x.serving = "about 1 cup";
        }
        pool.push(x);
        if (x.cal < 30 || x.kind === "skip" || x.kind === "ing") continue;
        if (CONDIMENT.test(it.name) && x.kind !== "fruit" && !(x.kind === "main" && (it.protein || 0) >= 15)) continue;
        out.push(x);
      }
    }
    out.pool = pool; out.mealName = isSnack(mealName) ? "Snack" : mealName;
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



  // ---------- How real people put a plate together ----------
  // Stations that hold ingredients for a bar (salad bar, omelet bar, deli bar, toppings...), not finished dishes.
  const BAR_STATION = /salad|produce|forage|action|omelet|scramble|create|build|byo|topping|condiment|dressing|sauce|chees|deli|mezze|bowl it up|protein|creations|harvest greens|leafy|bread|bagel|tortilla|milk|beverage|coffee|cereal|ice cream|fruit bar|cold bar/i;
  // Finished dishes that can still sit at a bar station.
  const DISH = /sandwich|wrap|ciabatta|panini|\bsub\b|hoagie|melt|\bclub\b|\bblt\b|quesadilla|burrito|parfait|pizza|soup|chowder|bisque|\bbowl\b|burger|roll-?up/i;
  const INGREDIENT = /^(diced|sliced|shredded|chopped|cubed|crumbled|grated|minced|raw|shelled) .*$|^(liquid|plain|steamed|cooked|roasted|grilled|baked|marinated|seasoned) (tofu|chicken|turkey|ham|beef|egg|eggs|shrimp|onions?|peppers?|mushrooms?|spinach|tomato(es)?|cheese|corn|beans?)$|^(egg whites?|whole eggs?|cage free eggs.*|liquid eggs?|shelled eggs?|tofu|chicken breast chunk|hard[- ](boiled|cooked) eggs?|bacon bits|.*\bbun|.*tortillas?|(spinach|wheat|whole wheat|white|flour|tomato|tomato basil|sun-?dried tomato|garden|gluten free|gluten-free|low carb) wraps?|.*bread|rice noodles|lomein noodles|.*pasta|penne.*|rotini.*|spaghetti|tortellini|cheese tortellini|.*pho broth)$/i;
  const DRINK = /\b(coffee|tea|milk|juice|soda|water|cocoa|lemonade|cider|smoothie|latte|kombucha)\b/i;
  const FRUIT = /\b(fruit|melon|cantaloupe|honeydew|watermelon|berries|blueberries|strawberries|raspberries|apples?|oranges?|banana|pineapple|grapes|kiwi|mango|peach(es)?|pears?|grapefruit|mandarin|clementine)\b/i;
  const SOUP = /\b(soup|chowder|bisque|stew|(?<!sweet )chili(?! (sauce|glaze|lime|garlic|oil|crisp|tofu|chicken|beef|shrimp|glazed))|pho|thukpa|ramen|gumbo|broth)\b/i;
  const MEAT = /\b(chicken|beef|pork|turkey|burger|steak|sausage|bacon|ham|fish|salmon|shrimp|lamb|meatballs?|tuna|cod|tilapia|brisket|pollock|haddock|trout|catfish|mahi|scrod|swordfish|halibut|barbacoa|carnitas)\b/i;
  const STARCH = /\b(rice|pilaf|potato(es)?|fries|tots|tater|hash ?browns?|home fries|mashed|noodles|lo ?mein|couscous|quinoa|farro|barley|orzo|naan|pita|lavash|roll|rolls|garlic knots|garlic bread|biscuits?|cornbread|toast|bagels?|english muffin|yams|polenta|plantains?|mac(aroni)?|latkes?|grits)\b/i;
  const COMPLETE = /pizza|sandwich|grilled cheese|cheesesteak|hoagie|po'? ?boy|stroganoff|burger|slider|wrap|burrito|bowl|pasta|penne|lasagna|ziti|ravioli|tortellini|mac(aroni)? (and|&|n) cheese|lo ?mein|noodle|fried rice|ciabatta|panini|quesadilla|calzone|\bsub\b|melt|pho|ramen|bake|casserole|pot pie|risotto|paella|biryani|jambalaya|enchilada|tacos?|nachos|shawarma wrap|gyro|stir ?fry|spanakopita/i;
  const NEEDS_BUN = /\b(burger|patty|hot dog|frank|bratwurst|brat|kielbasa)\b/i;
  const HAS_BUN = /with bun|on (a )?(bun|roll|brioche)|sandwich|slider|sub\b|bun\b/i;
  const BUN = /\b(hamburger bun|burger bun|hot ?dog bun|bun|brioche|kaiser|roll)\b/i;
  const TORTILLA_STATION = /burrito|taco|tortilla/i;
  const TORTILLA = /tortilla/i;
  const PASTA_PLAIN = /^(.*\bpasta|penne( rigate)?|rotini|spaghetti|linguine|fettuccine|ziti|rigatoni|farfalle|cheese tortellini|tortellini|.*lentil rotini)$/i;
  const PASTA_SAUCE = /marinara|pomodoro|alfredo|bolognese|vodka|meat sauce|pesto|arrabbiata|fra diavolo/i;
  // Breakfast
  const EGG_DISH = /\b(scrambled|omelet|omelette|frittata|quiche|benedict|fried eggs?|egg (and|&) cheese|eggs?\b.*(sandwich|burrito|muffin|bagel)|breakfast (sandwich|burrito|bowl|wrap)|egg white scramble|veggie scramble|cheese scramble)\b/i;
  const GRIDDLE = /\b(pancakes?|flapjacks?|waffles?|french toast|crepes?|hotcakes?)\b/i;
  const HOT_CEREAL = /\b(oatmeal|oats|cream of wheat|porridge|grits)\b/i;
  const YOGURT = /\b(yogurt|parfait|cottage cheese)\b/i;
  const BMEAT = /\b(bacon|sausage|ham|links|chorizo|turkey bacon|scrapple|canadian bacon)\b/i;
  // Dishes most students skip unless it's their thing.
  const NICHE = /jackfruit|just®|just egg|tempeh|seitan|\btofu\b|plant[- ]based|\bvegan\b|beyond|impossible|just egg|chick'?n|dairy free|meatless|black bean burger|veggie burger|vegetable burger|portobello|\bkale\b|chia|beets?|tofu scramble|liver|tongue|sardine|anchov|gefilte|lima beans|okra|herb stew/i;
  // Dishes most students are happy to see.
  const POPULAR = /chicken|burger|pizza|pasta|mac (and|&|n) cheese|tacos?|burrito|quesadilla|steak|beef|salmon|shrimp|wings|teriyaki|general tso|sesame|orange chicken|fried rice|lo ?mein|meatballs?|parm|sandwich|bbq|ribs|curry|tikka|shawarma|gyro|pancakes?|waffles?|french toast|bacon|omelet|scrambled eggs|bagel|fries|carne asada|carnitas|pastor|alfredo|lasagna|grilled cheese|stir ?fry|dumplings?|ramen|pho|nachos|enchiladas?|wrap/i;

  // Food survey: what each pick matches on the menu.
  const LIKES = {
    chicken: /chicken|wings|drums|tenders|nuggets/i,
    beef: /beef|steak|burger|carne asada|meatball|brisket|bolognese|pastrami|roast beef|short rib|kubideh/i,
    pork: /pork|bacon|ham\b|carnitas|sausage|chorizo|pepperoni|kielbasa|ribs|prosciutto/i,
    seafood: /fish|salmon|tuna|cod|tilapia|shrimp|crab|lobster|scallop|clam|sushi|uramaki|pollock|mahi/i,
    eggs: /\beggs?\b|omelet|frittata|quiche|scramble/i,
    plant: /tofu|tempeh|seitan|plant[- ]based|vegan|beyond|impossible|falafel|chickpea|lentil|black bean burger|jackfruit|veggie burger|just egg/i,
    pasta: /pasta|penne|ziti|lasagna|ravioli|tortellini|spaghetti|mac (and|&|n) cheese|alfredo|rotini|linguine|fettuccine/i,
    pizza: /pizza|calzone|flatbread/i,
    burgers: /burger|sandwich|sub\b|panini|melt|wrap|hot dog|slider|grilled cheese|ciabatta/i,
    bowls: /rice bowl|stir ?fry|fried rice|lo ?mein|noodle|teriyaki|bowl/i,
    salads: /salad/i,
    soups: /soup|chowder|bisque|stew|chili|pho|ramen/i,
    spicy: /spicy|buffalo|sriracha|jalape|chipotle|hot\b|vindaloo|fra diavolo|kimchi|szechuan|nashville/i,
    american: /burger|hot dog|mac (and|&|n) cheese|bbq|wings|fries|meatloaf|pot roast|grilled cheese|mashed|fried chicken|chicken tenders|sloppy|salisbury|pot pie/i,
    italian: /pasta|pizza|parm|lasagna|marinara|alfredo|risotto|gnocchi|ravioli|tortellini|meatball|italian|pesto|calzone|garlic knots|bruschetta|ziti/i,
    mexican: /refried|pinto|frijoles|cilantro lime|spanish rice|taco|burrito|quesadilla|enchilada|nacho|fajita|carne asada|carnitas|pastor|tinga|salsa|chorizo|tamale|mexican|latin|elote|chile colorado|ranchero|tortilla/i,
    asian: /stir ?fry|lo ?mein|fried rice|teriyaki|general tso|orange chicken|sesame|dumpling|potsticker|ramen|pho|sushi|uramaki|bao|korean|bulgogi|kimchi|pad thai|thai|szechuan|kung pao|bibimbap|katsu|asian|soy|ginger|udon|spring roll|egg roll|banh mi|singapore|indo/i,
    indian: /curry|tikka|masala|tandoori|naan|biryani|dal\b|daal|paneer|samosa|vindaloo|korma|aloo|chana|saag|indian/i,
    mediterranean: /shawarma|falafel|hummus|gyro|kebab|kabob|pita|tzatziki|greek|mediterranean|za'?atar|tabbouleh|couscous|dolma|lamb|persian|middle eastern|mezze|spanakopita|baba/i,
  };
  const DEFAULT_LIKES = [];

  function likeKeys(name) { return Object.keys(LIKES).filter((k) => LIKES[k].test(name)); }
  const CUISINE_KEYS = ["american", "italian", "mexican", "asian", "indian", "mediterranean"];
  function cuisineOf(name) { return CUISINE_KEYS.filter((k) => LIKES[k].test(name)); }
  function concept(station) { return String(station || "").split(" · ")[0].toLowerCase(); }

  // What a dish is for: a main, a side, a breakfast main, a bar ingredient...
  function kind(it, station, mealName) {
    const n = it.name, cal = it.cal || 0, pro = it.protein || 0;
    if (DRINK.test(n) && !/smoothie bowl/i.test(n)) return "skip";
    if (mealName !== "Breakfast" && mealName !== "Snack" && /bagel|english muffin|\btoast\b/i.test(n) && !/sandwich|melt|french toast/i.test(n)) return "skip";
    if (/\b(dip|spread|dressing|condiment|preserves|jam|jelly|compote|marmalade)\b/i.test(n) || /beverage|drinks?\b/i.test(station || "")) return "skip";
    const bar = BAR_STATION.test(station || "");
    if (mealName === "Snack") {
      if (/dressing|sauce|syrup|gravy/i.test(n) || GRIDDLE.test(n) || /sticks|fritter|turnover|strudel/i.test(n)) return "skip";
      if (MEAT.test(n)) return "skip";
      if (DESSERT.test(n) || /\bcrisp\b|cobbler|crumble/i.test(n)) return cal <= 260 && !/pie\b|cake\b/i.test(n) ? "treat" : "skip";
      if (FRUIT.test(n) && cal <= 220 && !MEAT.test(n) && !COMPLETE.test(n) && !/braised|roasted|sauteed|glazed|salsa|chutney|slaw|cabbage|tagine|squash|carrots?|sweet potato|beans/i.test(n)) return "snack";
      if (YOGURT.test(n) || /hummus|cottage cheese|string cheese|hard[- ]boiled egg|edamame|trail mix|granola|peanut butter|almonds|nuts\b|pretzels|baby carrots|veggies and dip|protein (bar|box|shake)|cheese stick|rice cake|^(roasted |crispy )?chickpeas$/i.test(n)) return cal <= 450 ? "snack" : "skip";
      if (DESSERT.test(n) && cal <= 350) return "treat";
      return "skip";
    }
    if (FRUIT.test(n) && cal <= 220 && !DESSERT.test(n) && !GRIDDLE.test(n) && !HOT_CEREAL.test(n) && !YOGURT.test(n) && !/pie|crisp|cobbler|tart/i.test(n) && !MEAT.test(n) && !COMPLETE.test(n)) return "fruit";
    if (YOGURT.test(n) && !/dressing|sauce|dip|tzatziki|cucumber/i.test(n)) return mealName === "Breakfast" ? "bmain" : "skip";
    if (DESSERT.test(n) && !MEAT.test(n) && !/breakfast bar|granola bar|salad bar|pot pie|shepherd/i.test(n)) return "treat";
    if (INGREDIENT.test(n.trim())) return "ing";
    // a plain slice of cheese or a bagel isn't a side for a lunch or dinner plate
    if (/^(sliced |shredded )?(pepper ?jack|provolone|swiss|cheddar|mozzarella|american|muenster|havarti|colby|gouda|feta|parmesan)( cheese)?( slices?)?$/i.test(n.trim())) return "ing";
    if (bar && !DISH.test(n) && !(mealName === "Breakfast" && (HOT_CEREAL.test(n) || /bagel/i.test(n)))) return "ing";
    if (SOUP.test(n) && !/dumpling|soup dumpling/i.test(n)) return (pro >= 18 && cal >= 300) || (/stew|chili/i.test(n) && MEAT.test(n) && cal >= 150) ? "main" : "soup";
    if (mealName === "Breakfast") {
      if (COMPLETE.test(n) && cal >= 200 && !/muffin|bagel|toast/i.test(n)) return "bmain";
      if (EGG_DISH.test(n) || GRIDDLE.test(n) || HOT_CEREAL.test(n) || /frittata|hash\b.*(egg|sausage)|breakfast (pizza|taco|bowl)/i.test(n)) return "bmain";
      if (BMEAT.test(n) && cal <= 400) return "bmeat";
      if (STARCH.test(n) || /muffin|biscuit|croissant/i.test(n)) return "starch";
      if (/\beggs?\b/i.test(n) && pro >= 5) return "bmain";
      if (pro >= 12 && cal >= 250) return "bmain";
      if (VEG.test(n) && cal <= 250) return "veg";
      return cal >= 200 ? "bmain" : "skip";
    }
    if (BMEAT.test(n) && n.split(/\s+/).length <= 3 && cal <= 250) return "skip";
    if (pro >= 15 || (NEEDS_BUN.test(n) && cal >= 60) || (COMPLETE.test(n) && cal >= 120) || (MEAT.test(n) && cal >= 100)) return "main";
    if (GRIDDLE.test(n)) return "skip";
    if (STARCH.test(n) && pro < 15 && !COMPLETE.test(n.replace(/\b(rice|noodles?)\b/i, "")) && !/fried rice|lo ?mein|mac (and|&|n) cheese/i.test(n)) return "starch";
    if (/salad|slaw/i.test(n) && pro < 15) return "veg";
    if (VEG.test(n) && cal <= 250 && pro < 12) return "veg";
    if (pro >= 10 || cal >= 250 || COMPLETE.test(n)) return "main";
    return "skip";
  }

  // How much a typical student would want this dish (lower is better).
  function appeal(it, p) {
    const n = it.name, d = p.diet || [], plantOk = d.includes("vegan") || d.includes("vegetarian");
    const likes = p.likes || DEFAULT_LIKES;
    let s = 0;
    if (POPULAR.test(n)) s -= 0.35;
    if (NICHE.test(n) && !plantOk && !likes.includes("plant")) s += 1.1;
    if (/gluten (free|friendly)|\bgf\b|cauliflower crust|lentil (rotini|pasta)|chickpea pasta/i.test(n) && !d.includes("glutenfree")) s += 0.8;
    if (/dairy free|lactose free/i.test(n) && !(p.allergies || []).includes("milk")) s += 0.6;
    if (likes.length) {
      let hit = 0, miss = 0;
      for (const [k, re] of Object.entries(LIKES)) if (re.test(n)) { if (likes.includes(k)) hit++; else if (k !== "eggs") miss++; }
      s -= Math.min(hit, 2) * 0.45;
      if (!hit && miss) s += 0.3;
    }
    const L = p.learned || {}, sc = L.scores || {}, cats = L.cats || {};
    s -= Math.max(-3, Math.min(3, sc[norm(n)] || 0)) * 0.25;
    // what PlatePlan has learned about the kinds of food you eat or swap away
    for (const k of likeKeys(n)) s -= Math.max(-3, Math.min(3, cats[k] || 0)) * 0.15;
    return s;
  }

  // What a plate is like, so PlatePlan can learn what you value (protein-heavy? veggies? fries? dessert?).
  const FRIES = /fries|tots|tater|wedges|onion rings|chips/i;
  function mealTraits(items) {
    const t = totals(items);
    return {
      density: t.cal ? (t.protein / t.cal) * 100 : 0, // grams of protein per 100 calories
      veg: items.filter(isVeg).length,
      fries: items.filter((i) => FRIES.test(i.name)).length,
      sweet: items.filter((i) => i.role === "treat" || i.kind === "treat" || DESSERT.test(i.name)).length,
      dishes: items.length,
    };
  }
  const val = (p, k) => Math.max(-3, Math.min(3, (((p.learned || {}).values || {})[k]) || 0));

  function score(items, target, p) {
    p = p || {};
    const t = totals(items), st = p.styles || [], plan = p.planStyle || "balanced";
    const proW = (plan === "protein" ? 4 : 2) + Math.max(0, val(p, "protein")) * 0.5;
    const proTarget = plan === "protein" ? target.protein * 1.2 : target.protein;
    let s = Math.abs(t.cal - target.cal) / target.cal * 2.5;
    if (t.protein < proTarget) s += (proTarget - t.protein) / Math.max(proTarget, 1) * proW;
    if (t.cal) s += Math.max(0, (t.fat * 9) / t.cal - 0.42) * 2; // not too greasy
    if (plan === "simple") s += Math.max(0, items.length - 2) * 0.35;
    const vegCount = items.filter(isVeg).length;
    // learned habits: lean toward how this person actually eats
    const tr = mealTraits(items);
    s -= val(p, "protein") * Math.max(-1, Math.min(1, (tr.density - 7) / 5)) * 0.25;
    s -= val(p, "veg") * Math.min(tr.veg, 2) * 0.15;
    s -= val(p, "fries") * Math.min(tr.fries, 1) * 0.2;
    s -= val(p, "sweet") * Math.min(tr.sweet, 1) * 0.25;
    s -= val(p, "plates") * Math.max(-2, Math.min(2, items.length - 3)) * 0.12;
    if (plan === "veggie" || st.includes("veggies")) s += vegCount ? -Math.min(vegCount, 2) * 0.35 : 0.6;
    if (st.includes("healthy")) {
      const sod = items.reduce((a, i) => a + (i.sodium || 0) * (i.qty || 1), 0);
      const sat = items.reduce((a, i) => a + (i.satFat || 0) * (i.qty || 1), 0);
      s += Math.max(0, sod / Math.max(t.cal, 1) - 1.2) * 0.6 + Math.max(0, (sat * 9) / Math.max(t.cal, 1) - 0.1) * 3;
      s -= Math.min(vegCount, 2) * 0.12;
    }
    return s;
  }

  // Things a dish needs to be a real meal: a burger gets a bun, taco meat gets tortillas, plain pasta gets sauce.
  function partner(main, pool) {
    const n = main.name;
    if (NEEDS_BUN.test(n) && !HAS_BUN.test(n)) {
      const hd = /hot ?dog|frank|brat|kielbasa/i.test(n);
      const buns = pool.filter((x) => BUN.test(x.name) && !/gluten/i.test(x.name) && !DESSERT.test(x.name) && !/cinnamon|sweet|dinner roll|cheddar|garlic/i.test(x.name) && !MEAT.test(x.name) && !NEEDS_BUN.test(x.name.replace(/\b(burger|hot ?dog) bun/i, "")) && (x.cal || 0) <= 300);
      return buns.find((x) => hd ? /hot ?dog|roll/i.test(x.name) : /burger|hamburger|kaiser|brioche/i.test(x.name))
        || buns.find((x) => hd ? !/hamburger|burger/i.test(x.name) : !/hot ?dog/i.test(x.name)) || "missing";
    }
    if (TORTILLA_STATION.test(main.station || "") && !/burrito|taco|bowl|quesadilla|enchilada/i.test(n)) {
      return pool.find((x) => TORTILLA.test(x.name) && /flour/i.test(x.name)) || pool.find((x) => TORTILLA.test(x.name)) || null;
    }
    return null;
  }

  // Keep the day balanced: no chicken three times, mix up cuisines.
  const PROTEIN_KEYS = ["chicken", "beef", "pork", "seafood", "plant"];
  // Would a real person take two of this? Two tacos, two slices, two drumsticks: yes. Two burgers or two burritos: no.
  const NEVER_DOUBLE = /stroganoff|burger|sandwich|burrito|wrap\b|bowl|plate\b|\bsub\b|panini|panino|melt|hoagie|pasta|lasagna|mac(aroni)? (and|&|n) cheese|quesadilla|hot dog|pot pie|casserole|enchilada|calzone|stromboli|platter|salad|curry|stew|chili|stir[- ]?fry|fried rice|lo ?mein|noodle|risotto|paella|steak\b|whole|half chicken|pizza pie|flatbread|omelet|frittata|pancake|waffle|french toast/i;
  const DOUBLE_OK = /taco|slider|drum|wing|tender|nugget|strip|egg|slice|pizza|meatball|skewer|kebab|dumpling|thigh|cutlet|patty|sausage|bacon|link|fillet|filet|tofu|breast|shrimp|salmon|cod|tilapia|fish/i;
  function canDouble(m) {
    if (NEVER_DOUBLE.test(m.name) || NEEDS_BUN.test(m.name) || DESSERT.test(m.name)) return false;
    if ((m.protein || 0) < 8) return false;
    return DOUBLE_OK.test(m.name) ? (m.cal || 0) <= 380 : (m.cal || 0) <= 220;
  }
  function variety(m, used) {
    if (!used) return 0;
    let pen = 0;
    for (const k of likeKeys(m.name)) {
      if (PROTEIN_KEYS.includes(k) && used.has(k)) pen += 1.0;
      else if (CUISINE_KEYS.includes(k) && used.has(k)) pen += 0.25;
      else if ((k === "pizza" || k === "pasta" || k === "burgers") && used.has(k)) pen += 0.5;
    }
    return pen;
  }
  // Across days: don't serve the same main you had in the last few days, unless you really like it.
  function recentPen(m, p) {
    const r = p.recent; if (!r || !r.length) return 0;
    const k = norm(m.name), n = r.filter((x) => x === k).length;
    if (!n) return 0;
    const love = ((p.learned || {}).scores || {})[k] || 0;
    return (love >= 2 ? 0.15 : 0.8) * Math.min(n, 2);
  }
  function snackCombo(cands, target, rand, p, ap) {
    const ok = cands.filter((c) => c.kind === "snack" || (c.kind === "treat" && p.treats !== false));
    let best = null, bestS = Infinity;
    for (let i = 0; i < ok.length; i++) for (let j = i; j < ok.length; j++) {
      const items = i === j ? [ok[i]] : [ok[i], ok[j]];
      if (items.filter((x) => x.kind === "treat").length > 1) continue;
      if (items.length === 2 && FRUIT.test(items[0].name) === FRUIT.test(items[1].name)) continue; // fruit + something, not two of a kind
      const lowPro = items.reduce((a, x) => a + (x.protein || 0), 0) < 6 ? 0.5 : 0;
      const again = lowPro + items.filter((x) => cands.avoid && cands.avoid.has(norm(x.name))).length * 0.8;
      const sc = score(items.map((x) => Object.assign({}, x, { qty: 1 })), target, p) + items.reduce((a, x) => a + ap(x) * 0.6, 0) + again + (items.some((x) => x.kind === "treat") ? 1.2 : 0) + (items.length === 1 && items[0].kind === "treat" ? 1.0 : 0);
      if (sc < bestS) { bestS = sc; best = items.map((x) => Object.assign({}, x, { qty: 1, role: "side" })); }
    }
    return best ? { items: best, score: bestS } : null;
  }

  // Build realistic plates: one main, plus sides that go with it.
  function bestCombo(cands, target, rand, allowTreat, p, mainId) {
    p = p || {};
    const meal = cands.mealName || "Lunch";
    const pool = cands.pool || cands;
    const by = { main: [], bmain: [], bmeat: [], starch: [], veg: [], soup: [], fruit: [], treat: [] };
    for (const c of cands) if (by[c.kind]) by[c.kind].push(c);
    const jit = new Map();
    const ap = (it) => { if (!jit.has(it.id)) jit.set(it.id, appeal(it, p) + rand() * 0.7); return jit.get(it.id); };
    const top = (arr, k) => arr.slice().sort((a, b) => ap(a) - ap(b)).slice(0, k);
    const simple = p.planStyle === "simple";
    const sweetOk = allowTreat && !(p.styles || []).includes("healthy") && !(p.styles || []).includes("lowsugar");
    const breakfast = meal === "Breakfast";
    if (meal === "Snack") return snackCombo(cands, target, rand, p, ap);
    let mains = breakfast ? by.bmain : by.main;
    if (breakfast && !mains.length) mains = by.main;
    if (mainId) mains = cands.filter((x) => x.id === mainId);
    mains = mainId ? mains : top(mains, 14);
    if (!mains.length) return null;
    const starch = [null].concat(top(by.starch, 5));
    const veg = [null].concat(top(by.veg, 5));
    const extra = [null].concat(top(breakfast ? by.bmeat : by.soup, 4), top(by.fruit, 3), breakfast ? top(by.bmain.filter((x) => YOGURT.test(x.name)), 2) : []);
    const treats = [null].concat(sweetOk ? top(by.treat, 3) : []);
    let best = null, bestS = Infinity;
    for (const m of mains) {
      const pair = breakfast ? null : partner(m, pool);
      if (pair === "missing") continue;
      const complete = COMPLETE.test(m.name) || !!pair;
      const mc0 = cuisineOf(m.name);
      const qtys = canDouble(m) ? [1, 2] : [1];
      const mk = likeKeys(m.name).filter((k) => PROTEIN_KEYS.includes(k));
      for (const q of qtys) for (const a of starch) for (const v of veg) for (const e of extra) for (const t of treats) {
        const items = [Object.assign({}, m, { qty: q })];
        if (pair) items.push(Object.assign({}, pair, { qty: q, role: "side" }));
        let pen = (cands.avoid && cands.avoid.has(norm(m.name)) ? 1.2 : 0) + variety(m, cands.used) + recentPen(m, p) + ap(m) + (q > 1 ? (breakfast && !/egg|bacon|sausage/i.test(m.name) ? 0.9 : 0.45) : 0);
        if (a) { items.push(Object.assign({}, a, { qty: 1 })); pen += ap(a) * 0.5; if (complete && !/fries|chips|tots|wedges/i.test(a.name)) pen += 0.7;
          if (/fries|tots|chips|wedges|onion rings/i.test(a.name) && !/burger|sandwich|wings|tenders|fingers|hot dog|fish|wrap|sub\b|melt|slider|chicken patty/i.test(m.name)) pen += 0.6; }
        if (v) { items.push(Object.assign({}, v, { qty: 1 })); pen += ap(v) * 0.4; }
        if (e) { if (e.id === m.id) continue;
          if (e.kind === "main") { if (q > 1 || complete) continue; const ek = likeKeys(e.name).filter((k) => PROTEIN_KEYS.includes(k)); if (ek.some((k) => mk.includes(k))) continue; const ec = cuisineOf(e.name); if (ec.length && mc0.length && !ec.some((c) => mc0.includes(c))) pen += 0.5; pen += 0.35; }
          items.push(Object.assign({}, e, { qty: 1, role: e.kind === "main" ? "protein" : undefined })); pen += ap(e) * 0.4 + 0.05; }
        if (t) { if (breakfast && !/muffin|scone|croissant|danish|coffee cake|donut|doughnut|pastry|cinnamon roll|bar\b|oats/i.test(t.name)) continue; items.push(Object.assign({}, t, { qty: 1, role: "treat" })); pen += 0.15; }
        if (breakfast && v && !EGG_DISH.test(m.name)) pen += 0.6;
        if (breakfast && e && YOGURT.test(e.name) && YOGURT.test(m.name)) continue;
        if (!breakfast && !complete && !a) pen += 0.45; // a plain protein wants a starch next to it
        if (!breakfast && !v && !(e && FRUIT.test(e.name))) pen += 0.15;
        if (breakfast && a && (GRIDDLE.test(m.name) || HOT_CEREAL.test(m.name)) && !/potato|hash|tots|home fries/i.test(a.name)) pen += 0.8;
        const sides = [a, v, e].filter(Boolean).length;
        if (complete && sides > 1) pen += 0.3;
        // sides should match the main's cuisine (no refried beans with pizza)
        const mc = cuisineOf(m.name);
        if (mc.length) for (const x of [a, v, e]) { if (!x) continue; const xc = cuisineOf(x.name); if (xc.length && !xc.some((c) => mc.includes(c))) pen += 0.4; }
        if (sides > 2) pen += 1.0 * (sides - 2);
        if (simple) pen += Math.max(0, items.length - 2) * 0.35;
        // sides from the same kitchen station as the main feel like one plate
        for (const x of items.slice(1)) if (x.station && concept(x.station) === concept(m.station)) pen -= 0.25;
        const sc = score(items, target, p) + pen;
        if (sc < bestS) { bestS = sc; best = items; }
      }
    }
    if (!best) return null;
    best.forEach((x) => { if (!x.role || x.role === "light") x.role = x.kind === "treat" ? "treat" : x === best[0] ? "protein" : "side"; });
    return { items: best, score: bestS };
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

  // Which meals this person eats: 2 or 3 meals a day, plus 0-2 snacks.
  function mealNames(day, p) {
    p = p || {};
    const names = new Set();
    day.locations.forEach((l) => { if (!l.exchange) l.meals.forEach((m) => names.add(m.name)); });
    const sn = Number(p.snacks) || 0;
    return MEAL_ORDER.filter((m) => {
      if (isSnack(m)) return names.has(SNACK_SRC[m]) && (m === "Afternoon snack" ? sn >= 1 : sn >= 2);
      if (m === "Breakfast" && Number(p.mealsPerDay) === 2) return false;
      return names.has(m);
    });
  }

  // Which meals of the day can actually be eaten on campus, and where.
  function expectedMeals(p) { return ["Breakfast", "Lunch", "Dinner"].filter((m) => !(m === "Breakfast" && Number((p || {}).mealsPerDay) === 2)); }
  function coverage(day, p, schoolHalls) {
    const mine = new Set(hallsFor(p, day));
    const serving = (m, ex) => day.locations.filter((l) => !!l.exchange === ex && l.meals.some((x) => x.name === m && x.stations && x.stations.length))
      .map((l) => ({ slug: l.slug, name: l.name, mine: mine.has(l.slug), hours: (l.meals.find((x) => x.name === m) || {}).hours || "" }));
    // skip a meal the school's menu feed never lists (e.g. no breakfast menus posted), so it isn't flagged as closed
    const listed = (m) => !(schoolHalls || []).some((h) => h.menus) || (schoolHalls || []).some((h) => !h.menus || h.menus[m]);
    const meals = expectedMeals(p).filter(listed).map((m) => ({ name: m, halls: serving(m, false), cafes: serving(m, true) }));
    const open = new Set(day.locations.map((l) => l.slug));
    const closed = (schoolHalls || []).filter((h) => !h.exchange && !open.has(h.slug)).map((h) => h.name);
    return { meals, gaps: meals.filter((m) => !m.halls.length).map((m) => m.name), closed };
  }

  // state: { seed, locked: { Breakfast: {items, slug?, outside?} ... } }
  // Locked meals (eaten, swapped or replaced by outside food) keep their items;
  // the rest are re-planned to fit what's left of the day's targets.
  function planDay(day, profile, state) {
    state = state || {};
    const targets = calcTargets(profile);
    const locked = state.locked || {};
    const base = mealNames(day, profile);
    const names = MEAL_ORDER.filter((n) => base.includes(n) || locked[n]); // a meal you logged still shows even if no hall served it
    const extras = state.extras || [];
    let usedCal = 0, usedPro = 0, freeShare = 0;
    for (const n of names) {
      if (locked[n]) { const t = totals(locked[n].items); usedCal += t.cal; usedPro += t.protein; }
      else freeShare += MEAL_SHARE[n];
    }
    // meals no hall serves today still get their share (you'll eat them somewhere), so one open meal isn't stuffed with the whole day
    for (const n of expectedMeals(profile)) if (!names.includes(n)) freeShare += MEAL_SHARE[n];
    const ex = totals(extras);
    usedCal += ex.cal; usedPro += ex.protein;
    const leftCal = Math.max(targets.cal - usedCal, 0), leftPro = Math.max(targets.protein - usedPro, 0);
    const halls = hallsFor(profile, day);
    const meals = [];
    let treatUsed = false;
    const eatenToday = new Set(), usedKinds = new Set();
    const markUsed = (name) => likeKeys(name).forEach((k) => usedKinds.add(k));
    for (const n of names) if (locked[n]) locked[n].items.forEach((i) => { eatenToday.add(norm(i.name)); markUsed(i.name); });
    for (const n of names) {
      if (locked[n]) {
        const l = locked[n];
        const loc = l.slug && day.locations.find((x) => x.slug === l.slug);
        const meal = loc && loc.meals.find((m) => m.name === n);
        meals.push({ name: n, slug: l.slug || null, hall: l.place || (loc ? loc.name : l.outside ? "Outside food" : ""), hours: meal ? meal.hours : "", items: l.items, totals: totals(l.items), locked: true, eaten: !!l.eaten, logged: !!l.logged, outside: !!l.outside, built: l.built || null, exchange: l.exchange || null, snack: isSnack(n) });
        continue;
      }
      const share = MEAL_SHARE[n] / (freeShare || 1);
      const target = { cal: Math.max(leftCal * share, 150), protein: leftPro * share };
      const rand = rng(hash(day.date + n + (state.seed || 0)));
      let best = null;
      for (const slug of halls) {
        const c = candidates(day, slug, n, profile);
        if (!c || c.items.length < 2) continue;
        c.items.avoid = eatenToday; // don't serve the same main twice in one day
        c.items.used = usedKinds;
        const r = bestCombo(c.items, target, rand, profile.treats !== false && !treatUsed, profile);
        if (r) r.score -= Math.max(-3, Math.min(3, (((profile.learned || {}).halls || {})[slug]) || 0)) * 0.15; // halls you actually go to
        if (r && (!best || r.score < best.score)) best = Object.assign(r, { slug, hall: c.loc.name, hours: c.meal.hours });
      }
      if (!best) {
        // your usual halls aren't serving this meal: use any other open hall instead of leaving it empty
        const others = day.locations.filter((l) => !l.exchange && !halls.includes(l.slug) && (!l.kosher || (profile.diet || []).includes("kosher"))).map((l) => l.slug);
        for (const slug of others) {
          const c = candidates(day, slug, n, profile);
          if (!c || c.items.length < 2) continue;
          c.items.avoid = eatenToday; c.items.used = usedKinds;
          const r = bestCombo(c.items, target, rand, profile.treats !== false && !treatUsed, profile);
          if (r && (!best || r.score < best.score)) best = Object.assign(r, { slug, hall: c.loc.name, hours: c.meal.hours, fallback: true });
        }
      }
      if (best && best.items.some((i) => i.role === "treat")) treatUsed = true;
      if (best) { (isSnack(n) ? best.items : best.items.slice(0, 1)).forEach((i) => eatenToday.add(norm(i.name))); if (!isSnack(n)) markUsed(best.items[0].name); }
      if (best) meals.push({ name: n, slug: best.slug, hall: best.hall, hours: best.hours, items: best.items, totals: totals(best.items), target: { cal: Math.round(target.cal), protein: Math.round(target.protein) }, snack: isSnack(n), fallback: !!best.fallback });
      else meals.push({ name: n, slug: null, hall: "", hours: "", items: [], totals: totals([]), empty: true, snack: isSnack(n) });
    }
    topUp(day, profile, meals, targets, extras, rng(hash(day.date + "top" + (state.seed || 0))));
    const all = meals.flatMap((m) => m.items).concat(extras);
    return { targets, meals, extras, totals: totals(all) };
  }

  // Menus often can't hit a big calorie goal with one "main + side" plate, so plans came in well under goal.
  // Fill the gap with sensible extras on the meals you haven't eaten yet: a starch, soup, fruit, yogurt, breakfast meat,
  // a second side or a second serving of a side, until the day is within about 4% of the goal.
  const FRY = /fries|tots|chips|wedges|onion rings/i, FRY_OK = /burger|sandwich|wings|tenders|fingers|hot dog|fish|wrap|sub\b|melt|slider|chicken patty/i;
  // Don't put two of the same thing on one plate: two soups, two potato dishes, rice and rice, beans and bean soup.
  const FAMILY = [/soup|chowder|bisque|stew|chili|broth|ramen|pho/i, /yogurt|parfait|cottage cheese/i, /potato|fries|tots|hash ?brown|mash/i, /\brice\b|pilaf|risotto|khichdi/i, /\bbeans?\b|lentil/i, /pasta|noodle|mac/i, /bread|roll|biscuit|croissant|bagel|toast|muffin|scone|bun/i, /bacon|sausage|ham\b/i, /cookie|brownie|cake|pie|dessert|pudding/i, /salad/i, /chips/i, FRUIT];
  function clash(x, items) { return FAMILY.some((re) => re.test(x.name) && items.some((i) => re.test(i.name))); }
  function topUp(day, profile, meals, targets, extras, rand) {
    const tot = () => totals(meals.flatMap((m) => m.items).concat(extras));
    const open = meals.filter((m) => !m.locked && !m.empty && m.slug && m.items.length);
    if (!open.length) return;
    const pools = new Map();
    for (const m of open) { const c = candidates(day, m.slug, m.name, profile); if (c) pools.set(m, c.items); }
    for (let round = 0; round < 14; round++) {
      const t = tot(), gap = targets.cal - t.cal, pgap = targets.protein - t.protein;
      if (gap <= targets.cal * 0.04) return;
      let best = null;
      for (const m of open) {
        const pool = pools.get(m); if (!pool) continue;
        const snack = isSnack(m.name), bf = m.name === "Breakfast", main = m.items[0];
        const have = new Set(m.items.map((i) => norm(i.name)));
        const kinds = snack ? ["fruit", "snack", "bmain"] : bf ? ["starch", "fruit", "bmeat", "bmain"] : ["starch", "soup", "fruit", "veg"];
        const size = m.items.reduce((a, i) => a + (i.qty || 1), 0);
        if (size >= (snack ? 3 : 7)) continue;
        const full = m.items.length >= (snack ? 3 : 5);
        const opts = pool.filter((x) => !full && kinds.includes(x.kind) && !have.has(norm(x.name)) && x.cal >= 60 && x.cal <= Math.max(gap * 1.25, 150) && !CONDIMENT.test(x.name))
          .filter((x) => !(x.kind === "bmain" && !(snack || YOGURT.test(x.name))) && !(FRY.test(x.name) && !FRY_OK.test(main.name)))
          .filter((x) => !clash(x, m.items) && !(x.kind === "starch" && m.items.some((i) => i.kind === "starch"))
            && !(x.kind === "starch" && COMPLETE.test(main.name) && !FRY.test(x.name)))
          .map((x) => ({ m, add: x, qty: 1 }));
        // one more portion of the main: a second plain protein, or a third when portions are small (3 oz chicken breast)
        const mq = main.qty || 1, plain = canDouble(main) || (!bf && !COMPLETE.test(main.name) && !NEVER_DOUBLE.test(main.name) && !NEEDS_BUN.test(main.name) && !DESSERT.test(main.name) && (main.protein || 0) >= 15 && main.cal <= 550);
        if (!snack && plain && (mq === 1 || (mq === 2 && main.cal * 3 <= 650)) && main.cal <= gap * 1.25) opts.push({ m, bump: main });
        // a second serving of a side you already have (rice, potatoes, fruit), never of the main
        for (const it of m.items.slice(1)) { const q = it.qty || 1;
          if (["starch", "fruit", "veg", "bmeat"].includes(it.kind) && it.cal >= 60 && it.cal <= gap * 1.25 && q === 1) opts.push({ m, bump: it }); }
        for (const o of opts) {
          const cal = o.bump ? o.bump.cal : o.add.cal, pro = o.bump ? o.bump.protein || 0 : o.add.protein || 0;
          let sc = Math.abs(gap - cal) / targets.cal + size * 0.04 + rand() * 0.03;
          if (pgap > 10) sc -= Math.min(pro, pgap) / targets.protein * 0.6; // still short on protein: protein-rich extras first
          if (o.bump) sc += 0.05;
          if (o.add) { const mc = cuisineOf(main.name), xc = cuisineOf(o.add.name); if (mc.length && xc.length && !xc.some((c) => mc.includes(c))) sc += 0.15; sc += appeal(o.add, profile) * 0.05; }
          if (!best || sc < best.sc) best = Object.assign(o, { sc });
        }
      }
      if (!best) return;
      if (best.bump) best.bump.qty = (best.bump.qty || 1) + 1;
      else best.m.items.push(Object.assign({}, best.add, { qty: 1, role: best.add.kind === "fruit" ? "side" : "side" }));
      best.m.totals = totals(best.m.items);
    }
  }

  // Plan one meal at a meal-exchange spot that posts its menu (like The Hive at Brandeis).
  function exchangeMeal(day, profile, slug, mealName, target) {
    const c = candidates(day, slug, mealName, profile);
    if (!c || !c.items.length) return null;
    const r = bestCombo(c.items, target, rng(hash(slug + mealName + day.date)), false, profile);
    return r ? { slug, hall: c.loc.name, hours: c.meal.hours, items: r.items, totals: totals(r.items) } : null;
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

  const api = { coverage, expectedMeals, mealTraits, exchangeMeal, isSnack, MEAL_SHARE, likeKeys, kind, buildFromStation, barScore, calcTargets, allowed, whyNot, planDay, swapOptions, mealOptions, totals, candidates, mealNames, norm, isVeg, FRIED, ALLERGY_RULES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Planner = api;
})(this);
