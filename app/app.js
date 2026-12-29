// Fork U app: onboarding, today's plan, swaps, eaten tracking, outside food.
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const app = $("#app");
  const DATA = "../data/";
  // When the AI server is set up, its address goes here (see app/README.md).
  const AI_URL = window.PLATEPLAN_AI_URL || "";

  const store = {
    get(k, d) { try { const v = localStorage.getItem("pp:" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("pp:" + k, JSON.stringify(v)); } catch (e) {} if (window.PPAccount) PPAccount.changed(); },
  };
  const Acct = window.PPAccount || { enabled: () => false, user: () => null, on() {}, pull: async () => false, returned: async () => null };

  let profile = store.get("profile", null);
  let learn = store.get("learn", { scores: {}, hidden: [] });
  const P = () => Object.assign({}, profile, { learned: learn, recent: recentMains() });
  // Mains planned on the last few days, so tomorrow doesn't repeat today.
  function recentMains() {
    let r = {}; try { r = JSON.parse(localStorage.getItem("pp:recent") || "{}"); } catch (e) {}
    return Object.keys(r).filter((d) => selected && d < selected).sort().slice(-3).flatMap((d) => r[d]);
  }
  function rememberMains(p) {
    let r = {}; try { r = JSON.parse(localStorage.getItem("pp:recent") || "{}"); } catch (e) {}
    r[selected] = p.meals.filter((m) => !m.snack && m.items.length).map((m) => Planner.norm(m.items[0].name));
    const keep = Object.keys(r).sort().slice(-10); const out = {}; keep.forEach((k) => (out[k] = r[k]));
    try { localStorage.setItem("pp:recent", JSON.stringify(out)); } catch (e) {}
  }
  const saveLearn = () => store.set("learn", learn);
  // Nudge how much we think you like a dish. Two strikes and it's hidden.
  function feel(name, delta) {
    const k = Planner.norm(name); if (!k) return null;
    learn.scores[k] = Math.max(-5, Math.min(5, (learn.scores[k] || 0) + delta));
    let hid = null;
    if (learn.scores[k] <= -2 && !learn.hidden.includes(k)) { learn.hidden.push(k); hid = name; }
    // also learn the kind of food (chicken, Italian, spicy...) so similar dishes move up or down
    learn.cats = learn.cats || {};
    for (const c of Planner.likeKeys(name)) learn.cats[c] = Math.max(-3, Math.min(3, (learn.cats[c] || 0) + delta * 0.3));
    saveLearn(); return hid;
  }
  // Learn what this person values in a meal from the difference between what we suggested and what they chose.
  function learnFrom(before, after, slug, w) {
    w = w == null ? 1 : w;
    const v = (learn.values = learn.values || {}), bump = (k, d) => { v[k] = Math.max(-3, Math.min(3, Math.round(((v[k] || 0) + d) * 100) / 100)); };
    if (before && after) {
      const a = Planner.mealTraits(before), b = Planner.mealTraits(after);
      const dp = b.density - a.density;
      if (Math.abs(dp) >= 1) bump("protein", Math.max(-1, Math.min(1, dp / 4)) * 0.6 * w);
      if (b.veg !== a.veg) bump("veg", Math.sign(b.veg - a.veg) * 0.6 * w);
      if (b.fries !== a.fries) bump("fries", Math.sign(b.fries - a.fries) * 0.6 * w);
      if (b.sweet !== a.sweet) bump("sweet", Math.sign(b.sweet - a.sweet) * 0.7 * w);
      if (b.dishes !== a.dishes) bump("plates", Math.sign(b.dishes - a.dishes) * 0.4 * w);
    }
    if (slug) { learn.halls = learn.halls || {}; learn.halls[slug] = Math.max(-3, Math.min(3, (learn.halls[slug] || 0) + 0.3 * w)); }
    learn.events = (learn.events || 0) + 1;
    saveLearn();
  }
  function hide(name) { const k = Planner.norm(name); if (!learn.hidden.includes(k)) learn.hidden.push(k); learn.scores[k] = Math.min(learn.scores[k] || 0, -2); saveLearn(); }
  let index = null, day = null, dayState = null, plan = null, cover = { meals: [], gaps: [], closed: [] };
  const cache = {};

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const r0 = (n) => Math.round(n || 0);

  function todayISO() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const g = (t) => parts.find((p) => p.type === t).value;
    return `${g("year")}-${g("month")}-${g("day")}`;
  }
  function fmtDay(iso, style) {
    const d = new Date(iso + "T12:00:00");
    return d.toLocaleDateString("en-US", style || { weekday: "short", month: "short", day: "numeric" });
  }

  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("on");
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2200);
  }
  function burst(x, y) {
    for (let i = 0; i < 12; i++) {
      const s = document.createElement("span"); s.className = "burst" + (i % 3 === 0 ? " pop" : i % 3 === 1 ? " alt" : "");
      s.style.left = x + "px"; s.style.top = y + "px";
      s.style.setProperty("--x", (Math.random() * 220 - 110) + "px");
      s.style.setProperty("--y", (-60 - Math.random() * 140) + "px");
      s.style.setProperty("--r", (Math.random() * 360 - 180) + "deg");
      document.body.appendChild(s); setTimeout(() => s.remove(), 1000);
    }
  }

  // ---------------- Onboarding ----------------
  const GOALS = [
    ["lose", "", "Lose fat", "Eat a little under, keep protein high"],
    ["maintain", "", "Stay where I am", "Balanced plates that hold steady"],
    ["muscle", "", "Build muscle", "More food, lots more protein"],
    ["better", "", "Just eat better", "Less pizza roulette, more real meals"],
  ];
  const DIETS = [["vegetarian", "Vegetarian"], ["vegan", "Vegan"], ["kosher", "Kosher"], ["halal", "Halal"], ["glutenfree", "Gluten-free"]];
  const ALLERGIES = [["milk", "Dairy"], ["egg", "Eggs"], ["gluten", "Wheat"], ["soy", "Soy"], ["fish", "Fish"], ["shellfish", "Shellfish"], ["peanut", "Peanuts"], ["treenut", "Tree nuts"], ["sesame", "Sesame"]];
  const STYLES = [["healthy", "Healthy only"], ["nofried", "No fried food"], ["lowsodium", "Low sodium"], ["lowsugar", "Low sugar"], ["veggies", "Extra veggies"]];
  const PLAN_STYLES = [["balanced", "Balanced"], ["protein", "Max protein"], ["simple", "Fewest dishes"], ["veggie", "Veggie-forward"]];
  // Schools come from data/schools.json (built by the menu reader).
  let SCHOOLS = [], schoolQ = "";
  // Filter the school list as you type, without re-rendering (so the keyboard stays up).
  function filterSchools() {
    const q = schoolQ.trim().toLowerCase().replace(/[^a-z0-9 ]/g, "");
    let shown = 0;
    document.querySelectorAll(".choices.schools [data-school]").forEach((b) => {
      const hit = !q || q.split(/\s+/).every((w) => b.dataset.find.replace(/[^a-z0-9 ]/g, "").includes(w));
      b.hidden = !hit; if (hit) shown++;
    });
    const none = document.querySelector(".school-none"); if (none) none.hidden = shown > 0;
  }
  document.addEventListener("input", (e) => { if (e.target.id === "school-q") { schoolQ = e.target.value; filterSchools(); } });
  const schoolOf = (id) => SCHOOLS.find((x) => x.id === id) || SCHOOLS[0] || { id: "brandeis", name: "Brandeis University", short: "Brandeis", halls: [] };
  const school = () => schoolOf((profile && profile.school) || "brandeis");
  const defaultHalls = (sc) => sc.halls.filter((h) => !h.kosher && !h.exchange).map((h) => h.slug);
  async function loadSchools() {
    if (SCHOOLS.length) return;
    try { SCHOOLS = await (await fetch(DATA + "schools.json", { cache: "no-cache" })).json(); } catch (e) { SCHOOLS = []; }
  }

  let draft = null, stepIx = 0;
  const STEPS = ["school", "goal", "body", "diet", "tastes", "halls"];
  const CUISINES = [["american", "American"], ["italian", "Italian"], ["mexican", "Mexican"], ["asian", "Asian"], ["indian", "Indian"], ["mediterranean", "Mediterranean"]];
  const FOODS = [["chicken", "Chicken"], ["beef", "Beef"], ["pork", "Pork"], ["seafood", "Seafood"], ["eggs", "Eggs"], ["plant", "Tofu and plant-based"],
    ["pizza", "Pizza"], ["pasta", "Pasta"], ["burgers", "Burgers and sandwiches"], ["bowls", "Rice bowls and noodles"], ["salads", "Salads"], ["soups", "Soups"], ["spicy", "Spicy food"]];
  const kick = () => `${stepIx + 1} OF ${STEPS.length}`;

  function startOnboarding(edit) {
    draft = Object.assign({ school: null, goal: null, diet: [], styles: [], allergies: [], dislikes: [], likes: [], halls: [], sex: "m", activity: "mid", treats: true }, edit ? profile : {});
    if (edit && !draft.school) draft.school = "brandeis";
    stepIx = edit ? 0 : -1;
    renderOb();
  }

  function floatWords() {
    const w = ["protein", "stir fry", "tikka masala", "omelet", "oatmeal", "macros", "falafel", "grain bowl"];
    return w.map((t, i) => `<span class="float-word" style="left:${(i * 37) % 85}%;top:${8 + ((i * 23) % 80)}%;animation-delay:-${i}s">${t}</span>`).join("");
  }

  function renderOb() {
    const s = STEPS[stepIx];
    let body = "", canNext = true;
    if (stepIx === -1) {
      body = `<div class="step"><div class="kicker">YOUR DINING HALL MEAL PLANNER</div>
        <h1>Today's menu,<br><em>planned for you.</em></h1>
        <p class="sub">Answer a few quick questions. We'll read every dish in your dining halls and build your day around your goal.</p></div>`;
    } else if (s === "school") {
      canNext = !!draft.school;
      body = `<div class="step"><div class="kicker">${kick()}</div><h1>Where do you <em>go to school?</em></h1>
        <p class="sub">We read your dining halls' menus every morning.</p>
        <input class="school-search" type="search" id="school-q" placeholder="Search for your school" autocomplete="off" value="${esc(schoolQ)}">
        <div class="choices schools">${SCHOOLS.slice().sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<button class="choice ${draft.school === x.id ? "on" : ""}" data-school="${x.id}" data-find="${esc([x.name, x.short, x.area, x.aka].filter(Boolean).join(" ").toLowerCase())}"><span><b>${esc(x.name)}</b><small>${esc(x.area || "")}${x.days ? "" : " · menus coming soon"}</small></span></button>`).join("")}
        <p class="school-none" hidden>Fork U isn't at that school yet. We're adding more schools all the time.</p></div></div>`;
    } else if (s === "goal") {
      canNext = !!draft.goal;
      body = `<div class="step"><div class="kicker">${kick()}</div><h1>What's the <em>goal?</em></h1>
        <div class="choices">${GOALS.map(([k, e, t, d]) => `<button class="choice ${draft.goal === k ? "on" : ""}" data-goal="${k}"><span class="em">${e}</span><span><b>${t}</b><small>${d}</small></span></button>`).join("")}</div></div>`;
    } else if (s === "body") {
      const ft = draft.heightIn ? Math.floor(draft.heightIn / 12) : "", inch = draft.heightIn ? draft.heightIn % 12 : "";
      const mode = draft.targetMode || (draft.customCal ? "own" : "auto");
      body = `<div class="step"><div class="kicker">${kick()}</div><h1>Your calories <em>&amp; protein</em></h1>
        <p class="sub">Pick how you want to set your daily targets. You can change this any time.</p>
        <div class="choices tmode">
          <button class="choice ${mode === "auto" ? "on" : ""}" data-tmode="auto"><span class="em"></span><span><b>Figure it out for me</b><small>We calculate them from your height, weight, age, sex and activity</small></span></button>
          <button class="choice ${mode === "own" ? "on" : ""}" data-tmode="own"><span class="em"></span><span><b>I'll set my own</b><small>Already know your numbers? Type them in</small></span></button>
        </div>
        ${mode === "auto" ? `<div class="fields">
          <div class="field full">Sex (for the calorie formula)<div class="seg" data-seg="sex"><button data-v="m" class="${draft.sex === "m" ? "on" : ""}">Male</button><button data-v="f" class="${draft.sex === "f" ? "on" : ""}">Female</button></div></div>
          <label class="field">Age<input inputmode="numeric" data-f="age" value="${draft.age || ""}" placeholder="19"></label>
          <label class="field">Weight (lb)<input inputmode="numeric" data-f="weightLb" value="${draft.weightLb || ""}" placeholder="160"></label>
          <label class="field">Height (ft)<input inputmode="numeric" data-f="ft" value="${ft}" placeholder="5"></label>
          <label class="field">Height (in)<input inputmode="numeric" data-f="in" value="${inch}" placeholder="9"></label>
          <div class="field full">How active are you?<div class="seg" data-seg="activity"><button data-v="low" class="${draft.activity === "low" ? "on" : ""}">Chill</button><button data-v="mid" class="${draft.activity === "mid" ? "on" : ""}">Active</button><button data-v="high" class="${draft.activity === "high" ? "on" : ""}">Athlete</button></div></div>
        </div>
        <button class="skip" data-act="skipbody">Skip, use typical numbers</button>` : `<div class="fields">
          <label class="field">Calories per day<input inputmode="numeric" data-f="customCal" value="${draft.customCal || ""}" placeholder="2200"></label>
          <label class="field">Protein per day (g)<input inputmode="numeric" data-f="customProtein" value="${draft.customProtein || ""}" placeholder="150"></label>
        </div>
        <p class="hint-sm">Leave protein blank and we'll pick a good amount for your goal.</p>`}</div>`;
    } else if (s === "diet") {
      body = `<div class="step"><div class="kicker">${kick()}</div><h1>Anything you <em>don't eat?</em></h1>
        <div class="label">Diet</div><div class="chips">${DIETS.map(([k, t]) => `<button class="chip ${draft.diet.includes(k) ? "on" : ""}" data-diet="${k}">${t}</button>`).join("")}</div>
        <div class="label">Allergies</div><div class="chips">${ALLERGIES.map(([k, t]) => `<button class="chip ${draft.allergies.includes(k) ? "on" : ""}" data-allergy="${k}">${t}</button>`).join("")}</div>
        <div class="label">Eating style</div><div class="chips">${STYLES.map(([k, t]) => `<button class="chip ${(draft.styles || []).includes(k) ? "on" : ""}" data-style="${k}">${t}</button>`).join("")}</div>
        <div class="fields"><label class="field full">Foods you just don't like (comma separated)<input data-f="dislikes" value="${esc((draft.dislikes || []).join(", "))}" placeholder="mushrooms, olives, tofu"></label></div>
        ${learn.hidden.length ? `<div class="label">Dishes Fork U learned you skip (tap to bring back)</div><div class="chips">${learn.hidden.map((h, i) => `<button class="chip on hid" data-unhide="${i}">${esc(h)} ✕</button>`).join("")}</div>` : ""}</div>`;
    } else if (s === "tastes") {
      const L = draft.likes || [];
      const chip = ([k, t]) => `<button class="chip ${L.includes(k) ? "on" : ""}" data-like="${k}">${t}</button>`;
      body = `<div class="step"><div class="kicker">${kick()}</div><h1>What do you <em>love to eat?</em></h1>
        <p class="sub">Pick everything that sounds good. Your plans lean toward these, and Fork U keeps learning from what you eat and swap.</p>
        <div class="label">Cuisines</div><div class="chips">${CUISINES.map(chip).join("")}</div>
        <div class="label">Foods</div><div class="chips">${FOODS.map(chip).join("")}</div></div>`;
    } else if (s === "halls") {
      const sc = schoolOf(draft.school), kh = sc.halls.find((h) => h.kosher), open = sc.halls.filter((h) => (!h.kosher || !kh) && !h.exchange);
      const mp = String(draft.mealsPerDay || 3), sn = String(draft.snacks || 0);
      const kosherOnly = draft.diet.includes("kosher") && kh;
      canNext = draft.halls.length > 0 || !!kosherOnly;
      body = `<div class="step"><div class="kicker">${kick()}</div><h1>Where do you <em>eat?</em></h1>
        ${kosherOnly ? `<p class="sub">You picked kosher, so we'll plan from ${esc(kh.name)}.</p>` : `<p class="sub">Pick the ${esc(sc.short)} halls you actually walk to.</p>
        <div class="chips">${open.map((h) => `<button class="chip ${draft.halls.includes(h.slug) ? "on" : ""}" data-hall="${h.slug}">${esc(h.name)}${h.togo ? ` <small>to go</small>` : ""}</button>`).join("")}</div>`}
        <div class="fields"><div class="field full">Meals a day<div class="seg" data-seg="mealsPerDay"><button data-v="2" class="${mp === "2" ? "on" : ""}">2 (skip breakfast)</button><button data-v="3" class="${mp === "3" ? "on" : ""}">3 meals</button></div></div>
          <div class="field full">Snacks a day<div class="seg" data-seg="snacks">${["0", "1", "2"].map((v) => `<button data-v="${v}" class="${sn === v ? "on" : ""}">${v === "0" ? "None" : v}</button>`).join("")}</div></div></div>
        <div class="label">Dessert</div><div class="chips"><button class="chip ${draft.treats ? "on" : ""}" data-act="treats">Allow one treat a day</button></div></div>`;
    }
    const last = stepIx === STEPS.length - 1;
    app.innerHTML = `<section class="ob">${floatWords()}
      <div class="ob-top"><button class="logo" data-top aria-label="Fork U, back to top">Fork <span>U</span></button>
      ${stepIx >= 0 ? `<div class="dots">${STEPS.map((_, i) => `<i class="${i <= stepIx ? "on" : ""}"></i>`).join("")}</div>` : ""}</div>
      <div class="ob-body">${body}</div>
      <div class="ob-nav">${stepIx >= 0 ? `<button class="btn ghost" data-act="back" aria-label="Back">←</button>` : ""}
      <button class="btn" data-act="next" ${canNext ? "" : "disabled"}>${stepIx === -1 ? "Let's go →" : last ? "Build my plan" : "Next →"}</button></div></section>`;
    if (s === "school") filterSchools();
  }

  function readBodyFields() {
    const v = (f) => { const el = $(`[data-f="${f}"]`); return el ? parseFloat(el.value) : NaN; };
    if ($('[data-f="age"]')) {
      const age = v("age"), w = v("weightLb"), ft = v("ft"), inch = v("in") || 0;
      draft.age = age > 10 && age < 100 ? age : null;
      draft.weightLb = w > 60 && w < 500 ? w : null;
      draft.heightIn = ft > 3 && ft < 8 ? ft * 12 + inch : null;
    }
    if ($('[data-f="customCal"]')) {
      const cc = v("customCal"), cp = v("customProtein");
      draft.customCal = cc >= 1000 && cc <= 6000 ? cc : null;
      draft.customProtein = cp >= 20 && cp <= 400 ? cp : null;
    }
    const dl = $('[data-f="dislikes"]');
    if (dl) draft.dislikes = dl.value.split(",").map((x) => x.trim()).filter(Boolean);
  }

  function toggle(arr, v) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); }

  function onObClick(e) {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.goal) { draft.goal = d.goal; renderOb(); return; }
    if (d.diet) {
      readBodyFields(); toggle(draft.diet, d.diet);
      if (d.diet === "vegan" && draft.diet.includes("vegan")) draft.diet = draft.diet.filter((x) => x !== "vegetarian");
      if (d.diet === "vegetarian" && draft.diet.includes("vegetarian")) draft.diet = draft.diet.filter((x) => x !== "vegan");
      renderOb(); return;
    }
    if (d.style) { readBodyFields(); draft.styles = draft.styles || []; toggle(draft.styles, d.style); renderOb(); return; }
    if (d.unhide != null) { readBodyFields(); const k = learn.hidden.splice(+d.unhide, 1)[0]; learn.scores[k] = 0; saveLearn(); renderOb(); return; }
    if (d.like) { draft.likes = draft.likes || []; toggle(draft.likes, d.like); renderOb(); return; }
    if (d.allergy) { readBodyFields(); toggle(draft.allergies, d.allergy); renderOb(); return; }
    if (d.hall) { toggle(draft.halls, d.hall); renderOb(); return; }
    if (d.school) { if (draft.school !== d.school) { draft.school = d.school; draft.halls = defaultHalls(schoolOf(d.school)); } applySchoolColors(d.school); renderOb(); return; }
    if (d.v) { readBodyFields(); draft[b.parentElement.dataset.seg] = d.v; renderOb(); return; }
    if (d.act === "treats") { draft.treats = !draft.treats; renderOb(); return; }
    if (d.act === "back") { readBodyFields(); stepIx = Math.max(-1, stepIx - 1); renderOb(); return; }
    if (d.tmode) { readBodyFields(); draft.targetMode = d.tmode; renderOb(); return; }
    if (d.act === "skipbody") { draft.age = draft.weightLb = draft.heightIn = draft.customCal = draft.customProtein = null; draft.targetMode = "auto"; stepIx++; renderOb(); return; }
    if (d.act === "account") { openAccount(); return; }
    if (d.act === "next") {
      readBodyFields();
      if (STEPS[stepIx] === "body") {
        const mode = draft.targetMode || (draft.customCal ? "own" : "auto");
        if (mode === "own" && !draft.customCal) { toast("Enter calories between 1000 and 6000"); return; }
        if (mode === "auto") draft.customCal = draft.customProtein = null;
        draft.targetMode = mode;
      }
      if (stepIx === STEPS.length - 1) { finishOnboarding(); return; }
      stepIx++; renderOb();
    }
  }

  function finishOnboarding() {
    if (!profile || (profile.school || "brandeis") !== draft.school) { index = null; selected = null; }
    profile = draft; store.set("profile", profile);
    // Preferences changed, so throw away saved plans (but keep eaten history).
    app.innerHTML = `<section class="building"><div><div class="plate-spin"></div><h2>Building your plan</h2><p id="bmsg">Reading today's menus…</p></div></section>`;
    const msgs = ["Reading today's menus…", "Checking every dish's nutrition…", "Skipping what you don't eat…", "Balancing your protein…"];
    let i = 0; const iv = setInterval(() => { const el = $("#bmsg"); if (el) el.textContent = msgs[++i % msgs.length]; }, 550);
    setTimeout(() => { clearInterval(iv); resetPlans(); loadAndShow(); }, 2200);
  }

  function resetPlans() {
    Object.keys(localStorage).filter((k) => k.startsWith("pp:day:")).forEach((k) => {
      const st = store.get(k.slice(3), {});
      const keep = {};
      for (const [n, l] of Object.entries(st.locked || {})) if (l.eaten || l.outside) keep[n] = l;
      store.set(k.slice(3), { seed: st.seed || 0, locked: keep, extras: st.extras || [] });
    });
  }

  // ---------------- Data ----------------
  async function getJSON(path) {
    const key = school().id + "/" + path;
    if (cache[key]) return cache[key];
    const r = await fetch(DATA + key, { cache: "no-cache" });
    if (!r.ok) throw new Error(path + " " + r.status);
    return (cache[key] = await r.json());
  }

  let selected = null;
  async function loadAndShow(date) {
    try {
      index = index || (await getJSON("index.json"));
    } catch (e) {
      app.innerHTML = `<section class="building"><div><h2>Menus didn't load</h2><p>Check your connection and refresh.</p></div></section>`;
      return;
    }
    if (!index.dates.length) {
      const sc = school();
      app.innerHTML = `<section class="building"><div><h2>${esc(sc.short)} menus are coming soon</h2>
        <p>We're hooking up ${esc(sc.name)}'s dining menus. Check back soon, or pick another school.</p>
        <button class="btn" data-act="school" style="margin-top:22px">Change school</button></div></section>`;
      return;
    }
    const today = todayISO();
    selected = date || selected || (index.dates.includes(today) ? today : index.dates.filter((d) => d >= today)[0] || index.dates[index.dates.length - 1]);
    day = await getJSON(`menus/${selected}.json`);
    dayState = store.get("day:" + selected, { seed: 0, locked: {}, extras: [] });
    renderToday(true);
  }

  function saveDay() { store.set("day:" + selected, dayState); trackHabits(); }

  // ---------------- Today ----------------
  function renderToday(animate) {
    applySchoolColors(profile.school);
    plan = Planner.planDay(day, P(), dayState);
    rememberMains(plan);
    cover = Planner.coverage(day, P(), school().halls);
    const t = plan.targets, today = todayISO();
    let eaten = { cal: 0, protein: 0 };
    plan.meals.forEach((m) => { if (m.eaten || m.outside) { eaten.cal += m.totals.cal; eaten.protein += m.totals.protein; } });
    const ex = Planner.totals(plan.extras); eaten.cal += ex.cal; eaten.protein += ex.protein;
    const isDemo = !index.dates.includes(today) && selected < today;
    const C = 2 * Math.PI * 62;
    const frac = (v) => Math.min(v / t.cal, 1);
    const goal = GOALS.find((g) => g[0] === profile.goal) || GOALS[1];
    const days = index.dates.slice(-7);

    app.innerHTML = `
      <header class="top"><button class="logo" data-top aria-label="Fork U, back to top">Fork <span>U</span></button>
        <div class="top-btns"><button class="top-btn wide" data-act="shuffle">New plan</button><button class="top-btn go wide" data-act="log">+ Log food</button>${acctBtn()}<button class="icon-btn" data-act="settings" aria-label="Settings">⚙︎</button></div></header>
      <div class="dash"><section class="hero">
        ${habitStrip()}
        <div class="days" role="tablist">${days.map((d) => `<button class="day ${d === selected ? "on" : ""}" data-day="${d}" role="tab" aria-selected="${d === selected}">${fmtDay(d, { weekday: "short" })}<small>${fmtDay(d, { month: "short", day: "numeric" })}</small></button>`).join("")}</div>
        ${isDemo ? `<div class="demo-note">${esc(school().short)} dining halls are closed right now, so this is a real menu from ${fmtDay(selected, { weekday: "long", month: "long", day: "numeric" })}. Fresh menus start when classes do.</div>` : ""}
        <div class="hero-grid">
          <div class="ring" aria-label="${eaten.cal} of ${t.cal} calories eaten">
            <svg viewBox="0 0 150 150"><circle class="track" cx="75" cy="75" r="62"/>
              <circle class="plan" cx="75" cy="75" r="62" stroke-dasharray="${C}" stroke-dashoffset="${animate ? C : C * (1 - frac(plan.totals.cal))}" data-to="${C * (1 - frac(plan.totals.cal))}"/>
              <circle class="eat" cx="75" cy="75" r="62" stroke-dasharray="${C}" stroke-dashoffset="${animate ? C : C * (1 - frac(eaten.cal))}" data-to="${C * (1 - frac(eaten.cal))}"/></svg>
            <div class="ring-mid"><b data-count="${plan.totals.cal}">${animate ? 0 : plan.totals.cal}</b><small>of ${t.cal} cal<br>planned</small></div>
          </div>
          <div>
            <h1><em>${fmtDay(selected, { weekday: "long" })}</em></h1><p class="goal-line">${esc(goal[2])} · ${esc((PLAN_STYLES.find((x) => x[0] === (profile.planStyle || "balanced")) || PLAN_STYLES[0])[1])} plan</p>
            <div class="macros">
              ${macroBar("Calories eaten", eaten.cal, plan.totals.cal, t.cal, " cal", animate)}
              ${macroBar("Protein eaten", eaten.protein, plan.totals.protein, t.protein, "g", animate)}
              <div class="macro-key"><span><i class="k-eat"></i>Eaten</span><span><i class="k-plan"></i>Planned for today</span></div>
              <button class="goal-edit" data-act="targets">Goal: ${t.cal} cal · ${t.protein}g protein${profile.customCal || profile.customProtein ? " (yours)" : ""} · Edit</button>
            </div>
          </div>
        </div>
      </section>
      <main class="wrap">
        ${isDemo ? "" : diningAlert()}${shortNote()}
        ${nudgeCard()}${installCard()}
        ${mealCards()}
        ${plan.extras.length ? `<section class="extras"><h3>Other food today</h3><ul class="items">${plan.extras.map((x, i) => `<li class="it"><span class="nm"><b>${esc(x.name)}</b><small>${esc(x.note || "Logged by you")}</small></span><span class="num"><b>${r0(x.cal)} cal</b>${r0(x.protein)}g protein</span><button class="swap" data-rmextra="${i}" aria-label="Remove">✕</button></li>`).join("")}</ul></section>` : ""}
        <p style="text-align:center;color:var(--muted);font-size:13px;margin-top:28px">Nutrition comes from ${esc(school().name)}'s posted dining menu. Always double-check allergens with dining staff.</p>
      </main>
      ${sideRail()}</div>
      <nav class="fab"><button data-act="log">+ Log food</button><button class="alt" data-act="shuffle">New plan</button></nav>`;

    if (animate) requestAnimationFrame(() => requestAnimationFrame(() => {
      app.querySelectorAll("[data-to]").forEach((c) => c.setAttribute("stroke-dashoffset", c.dataset.to));
      app.querySelectorAll(".mbar i").forEach((b) => (b.style.width = b.dataset.w));
      countUp(app.querySelector("[data-count]"));
    }));
  }

  function macroBar(label, eatenV, planV, max, unit, animate) {
    const pct = (v) => Math.min(100, (v / Math.max(max, 1)) * 100) + "%";
    const we = pct(eatenV), wp = pct(planV);
    return `<div class="macro"><div class="row"><span>${label}</span><span><b>${r0(eatenV)}</b> / ${r0(max)}${unit}</span></div>
      <div class="mbar"><i class="plan" data-w="${wp}" style="width:${animate ? 0 : wp}"></i><i class="eat" data-w="${we}" style="width:${animate ? 0 : we}"></i></div></div>`;
  }
  function countUp(el) {
    if (!el) return; const to = +el.dataset.count, t0 = performance.now();
    const step = (t) => { const p = Math.min((t - t0) / 1200, 1); el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  // ---------------- Hours, closures and "you can't eat every meal on campus" alerts ----------------
  // The school's local time right now, as minutes after midnight (null when the selected day isn't today).
  function nowMinutes() {
    if (selected !== todayISO()) return null;
    const tz = school().tz == null ? -5 : school().tz, d = new Date(Date.now() + tz * 3600000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
  function parseHours(h) {
    const m = String(h || "").toLowerCase().replace(/\s+/g, "").match(/(\d{1,2})(?::(\d\d))?(am|pm)?[-–to]+(\d{1,2})(?::(\d\d))?(am|pm)/);
    if (!m) return null;
    const t = (hh, mm, ap) => ((+hh % 12) + (ap === "pm" ? 12 : 0)) * 60 + (+mm || 0);
    const end = t(m[4], m[5], m[6]);
    let start = t(m[1], m[2], m[3] || m[6]);
    if (!m[3] && start > end) start -= 12 * 60; // "11-2pm" means 11am
    return { start, end };
  }
  const fmtMin = (x) => { const h = Math.floor(x / 60), mm = x % 60; return `${h % 12 || 12}${mm ? ":" + String(mm).padStart(2, "0") : ""}${h >= 12 ? "pm" : "am"}`; };
  function hourTag(m) {
    const now = nowMinutes(), h = parseHours(m.hours);
    if (now == null || !h || m.eaten || m.outside || m.exchange) return "";
    if (now >= h.end) return `<span class="htag closed">Closed since ${fmtMin(h.end)}</span>`;
    if (now < h.start) return `<span class="htag">Opens ${fmtMin(h.start)}</span>`;
    if (h.end - now <= 45) return `<span class="htag soon">Closes ${fmtMin(h.end)}</span>`;
    return `<span class="htag open">Open now</span>`;
  }
  function diningAlert() {
    const gaps = cover.gaps.filter((g) => !plan.meals.some((m) => m.name === g && (m.locked || m.outside)));
    const sc = school(), list = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
    if (!gaps.length) {
      const moved = plan.meals.filter((m) => m.fallback).map((m) => m.name.toLowerCase());
      if (!cover.closed.length && !moved.length) return "";
      return `<button class="hall-note" data-act="hours"><span><b>${cover.closed.length ? `Closed today: ${esc(list(cover.closed))}` : "Your usual halls are closed for " + list(moved)}</b>
        <small>${moved.length && cover.closed.length ? `Your ${list(moved)} comes from a hall that's open instead. ` : ""}See today's hours</small></span></button>`;
    }
    const openNames = [...new Set(cover.meals.flatMap((m) => m.halls.map((h) => h.name)))];
    const cafes = [...new Set(cover.meals.filter((m) => gaps.includes(m.name)).flatMap((m) => m.cafes.map((c) => c.name)))];
    return `<section class="dining-alert" role="alert"><b>Heads up: you can't get ${list(gaps.map((g) => g.toLowerCase()))} at a ${esc(sc.short)} dining hall today.</b>
      <p>${openNames.length ? `Only ${esc(list(openNames))} ${openNames.length === 1 ? "is" : "are"} open${cover.meals.filter((m) => m.halls.length).length ? ` (${list(cover.meals.filter((m) => m.halls.length).map((m) => m.name.toLowerCase()))})` : ""}.` : "Every dining hall is closed today."}
      ${cafes.length ? `You can still use a swipe at ${esc(list(cafes))}.` : "Plan to eat off campus, or grab extra food at the meals that are open."} Log what you eat and Fork U will keep your totals right.</p>
      <button class="mini" data-act="hours">See today's hours</button></section>`;
  }
  // When today's menus can't reach your goal even with extra sides, say so and point to snacks or logging.
  function shortNote() {
    if (cover.gaps.length) return "";
    const short = plan.targets.cal - plan.totals.cal;
    if (short < plan.targets.cal * 0.08) return "";
    const noSnacks = !Number(profile.snacks);
    return `<div class="short-note"><b>This plan is about ${Math.round(short / 10) * 10} cal under your goal.</b>
      <span>Today's menus don't have enough that fits your ${noSnacks ? "meals" : "meals and snacks"}. ${noSnacks ? "Turn on a snack in Settings, or log" : "Log"} something extra like a protein shake, a bagel or a granola bar.</span>
      <div class="meal-actions">${noSnacks ? `<button class="mini go" data-act="addsnack">Add a snack</button>` : ""}<button class="mini" data-act="log">Log something extra</button></div></div>`;
  }
  function gapCard(name) {
    const meal = cover.meals.find((m) => m.name === name) || { cafes: [] };
    return `<section class="meal gap" data-meal="${name}"><div class="meal-head"><div><h2>${name}</h2><div class="meal-where"><b>No dining hall is serving ${name.toLowerCase()} today</b></div></div></div>
      <p class="ex-tip">${meal.cafes.length ? `Open for a swipe: ${esc(meal.cafes.map((c) => c.name).join(", "))}.` : "Nothing on campus is posting a menu for this meal."} Eat somewhere else and log it so your day stays on track.</p>
      <div class="meal-actions">${meal.cafes.length ? `<button class="mini go" data-exch="${name}">${esc(exLabel())}</button>` : ""}<button class="mini ${meal.cafes.length ? "" : "go"}" data-log="${name}">Log what I ate</button></div></section>`;
  }
  function mealCards() {
    const order = ["Breakfast", "Lunch", "Afternoon snack", "Dinner", "Evening snack"];
    const gaps = cover.gaps.filter((g) => !plan.meals.some((m) => m.name === g));
    return order.map((n) => { const m = plan.meals.find((x) => x.name === n); return m ? mealCard(m) : gaps.includes(n) ? gapCard(n) : ""; }).join("");
  }
  function hourRows() {
    const sc = school(), mine = new Set(profile.halls || []);
    return sc.halls.filter((h) => !h.kosher || (profile.diet || []).includes("kosher") || mine.has(h.slug)).map((h) => {
      const loc = day.locations.find((l) => l.slug === h.slug);
      const meals = ["Breakfast", "Lunch", "Dinner"].map((n) => { const m = loc && loc.meals.find((x) => x.name === n); return `<span class="${m ? "" : "off"}">${n}: ${m ? esc(m.hours || "open") : "closed"}</span>`; });
      return `<div class="hrow ${loc ? "" : "shut"}"><b>${esc(h.name)}${h.exchange ? ` <small>${esc(exLabel())}</small>` : ""}</b>${loc ? `<div>${meals.join("")}</div>` : `<div><span class="off">Closed all day</span></div>`}</div>`;
    });
  }
  // Extra panels that fill the side of a computer screen. Phones hide them: the same things live in sheets there.
  function sideRail() {
    const st = habitStats();
    return `<aside class="rail">
      <section class="panel"><h3>Ate something else?</h3><p>Type it and we'll rebalance the rest of your day.</p>
        <div class="ql"><input id="ql-text" maxlength="300" placeholder="Turkey sub and chips" aria-label="What did you eat?"><button data-act="quicklog">Log</button></div></section>
      <section class="panel"><h3>Your week</h3><p>${st.streak ? `${st.streak}-day streak. Best ever: ${st.best} day${st.best === 1 ? "" : "s"}.` : "Tap “I ate this” on a meal to start a streak."}</p>
        <div class="week">${weekDots(loadHabits())}</div>
        <div class="lvl-line"><span>Level <b>${st.level}</b></span><span class="lvl-bar"><i style="width:${st.lvlPct}%"></i></span><button class="panel-link" data-act="progress">See badges</button></div></section>
      <section class="panel"><h3>Dining hours</h3><p>${fmtDay(selected, { weekday: "long", month: "long", day: "numeric" })}</p>
        ${railHours()}</section></aside>`;
  }
  // Open halls get a row each; closed ones share one line so the panel stays short.
  function railHours() {
    const rows = hourRows(), open = rows.filter((r) => !r.includes('"hrow shut"')), shut = rows.length - open.length;
    return `${open.length ? `<div class="hrows">${open.join("")}</div>` : ""}${shut ? `<button class="panel-link" data-act="hours">${open.length ? `${shut} more closed today` : "Everything is closed today"}</button>` : ""}`;
  }
  function quickLog() {
    const text = $("#ql-text").value.trim(); if (!text) { $("#ql-text").focus(); return; }
    openLog();
    if (AI_URL) { $("#ai-text").value = text; aiFill($("#sheet [data-ai]")).then(() => { const f = $("#lg-name"); if (f && f.value) $("#sheet [data-save]").scrollIntoView({ block: "end" }); }); } else $("#lg-name").value = text;
  }
  function openHours() {
    const sc = school(), rows = hourRows();
    openSheet(`<h2>Dining hours</h2><p class="hint">${fmtDay(selected, { weekday: "long", month: "long", day: "numeric" })}, from ${esc(sc.short)}'s posted menus.</p><div class="hrows">${rows.join("")}</div>`, () => {});
  }

  function mealCard(m) {
    if (m.empty) return `<section class="meal"><div class="meal-head"><div><h2>${m.name}</h2><div class="meal-where">Nothing matched your preferences here today.</div></div></div>
      <div class="meal-actions"><button class="mini" data-build="${m.name}">Build your own</button><button class="mini" data-menu="${m.name}">See the full menu</button><button class="mini" data-log="${m.name}">Log what I ate instead</button></div></section>`;
    const ex = m.exchange && exchangeSpot(m.exchange);
    const togo = m.slug && (school().halls.find((h) => h.slug === m.slug) || {}).togo;
    const where = m.outside ? `<b>Outside food</b>` : ex ? `<b>${esc(exLabel())} · ${esc(ex.name)}</b>` : `<b>${esc(m.hall)}</b>${togo ? " · to go" : ""}${m.hours ? " · " + esc(m.hours) : ""}`;
    return `<section class="meal ${m.eaten || m.outside ? "eaten" : ""}" data-meal="${m.name}">
      <div class="meal-head"><div><h2>${m.name}</h2><div class="meal-where">${m.built ? `<span class="built">${esc(m.built)}</span> · ` : ""}${where} ${hourTag(m)}</div>${m.fallback ? `<div class="fallback-note">Your usual halls aren't serving ${m.name.toLowerCase()} today</div>` : ""}</div>
        <span class="pill">${m.totals.cal} cal · ${m.totals.protein}g</span></div>
      ${m.eaten || m.outside ? `<span class="stamp">${m.outside ? "LOGGED" : "ATE IT"}</span>` : ""}
      <ul class="items">${m.items.map((it, i) => `<li class="it" style="animation-delay:${0.1 + i * 0.05}s">
        ${(it.qty || 1) > 1 ? `<span class="qty">${it.qty}×</span>` : ""}
        <span class="nm"><b>${esc(it.name)}</b><small>${esc(it.serving || it.note || "")}${it.station ? " · " + esc(it.station) : ""}</small></span>
        <span class="num">${it.range ? `<b>${it.range[0]}–${it.range[1]}</b>${it.range[2]}–${it.range[3]}g pro` : `<b>${r0(it.cal * (it.qty || 1))}</b>${r0(it.protein * (it.qty || 1))}g pro`}</span>
        ${m.eaten || m.outside || (ex && !ex.slug) ? "" : `<button class="swap" data-swap="${m.name}|${i}">Swap</button>`}</li>`).join("")}</ul>
      ${ex && !m.logged ? `<p class="ex-tip">${esc(ex.combo)}.${ex.slug ? "" : " Calories depend on what you pick, so for now we count the middle of the range. After you eat, tap the button and pick what you got for an exact count."}<br>${esc(ex.tip)}</p>` : ""}
      <div class="meal-actions">
        ${m.outside ? `<button class="mini" data-undo="${m.name}">Undo</button>` :
          ex && m.logged ? `<button class="mini" data-swipelog="${m.name}">Edit what I got</button><button class="mini" data-undo="${m.name}">Undo</button>` :
          m.eaten ? `<button class="mini done" data-eat="${m.name}">✓ Ate it</button>` :
          ex && !ex.slug ? `<button class="mini go" data-swipelog="${m.name}">I ate here</button><button class="mini" data-undo="${m.name}">Back to dining hall</button>` :
          ex ? `<button class="mini go" data-eat="${m.name}">I ate this</button><button class="mini" data-swipelog="${m.name}">I got something else</button><button class="mini" data-undo="${m.name}">Back to dining hall</button>` :
          m.snack ? `<button class="mini go" data-eat="${m.name}">I ate this</button><button class="mini" data-log="${m.name}">Ate something else</button>` :
          `<button class="mini go" data-eat="${m.name}">I ate this</button><button class="mini" data-change="${m.name}">Change meal</button>`}
      </div></section>`;
  }

  // One "Change meal" sheet instead of a row of buttons on every card.
  function openChange(mealName) {
    const rows = [
      ["opts", "Pick a different plate", "Other ways to eat this meal from today's menu"],
      exchanges().length ? ["exch", exLabel(), school().exchangeHint || "Eat at a café instead"] : null,
      ["build", "Build your own", "Make a plate from a station or bar"],
      ["menu", "See the full menu", "Every dish, with nutrition"],
      ["log", "I ate something else", "Log it and we'll rebalance the rest of your day"],
    ].filter(Boolean);
    openSheet(`<h2>Change ${mealName.toLowerCase()}</h2><div class="set-list">${rows.map(([k, b, sm]) =>
      `<button class="set-row" data-c="${k}"><span><b>${esc(b)}</b><small>${esc(sm)}</small></span></button>`).join("")}</div>`, (e) => {
      const b = e.target.closest("[data-c]"); if (!b) return;
      closeSheet();
      const k = b.dataset.c;
      setTimeout(() => {
        if (k === "opts") openOptions(mealName);
        else if (k === "exch") openExchange(mealName);
        else if (k === "build") openBuild(mealName);
        else if (k === "menu") { openMenu.slug = null; openMenu(mealName); }
        else if (k === "log") openLog(mealName);
      }, 220);
    });
  }

  // ---------------- Meal exchanges ----------------
  const exchanges = () => school().exchanges || [];
  const exchangeSpot = (id) => exchanges().find((x) => x.id === id);
  const exLabel = () => school().exchangeLabel || "Meal exchange";
  const rangeTxt = (x) => x.range ? `${x.range[0]}–${x.range[1]}` : `~${x.est[0]}`;
  function openExchange(mealName) {
    const m = plan.meals.find((x) => x.name === mealName);
    const left = Math.max(plan.targets.cal - plan.totals.cal, 400), leftP = Math.max(plan.targets.protein - plan.totals.protein, 20);
    const target = m ? (m.target || m.totals) : { cal: Math.min(left, plan.targets.cal * 0.4), protein: Math.min(leftP, plan.targets.protein * 0.4) };
    const list = exchanges().map((x) => {
      const live = x.slug && day.locations.some((l) => l.slug === x.slug && l.meals.some((mm) => mm.name === mealName));
      return Object.assign({}, x, { live });
    });
    openSheet(`<h2>${esc(exLabel())} for ${mealName.toLowerCase()}</h2>
      <p class="hint">${esc(school().exchangeHint || "Use a swipe at a café instead.")} Fork U plans the rest of your day around it.</p>
      ${list.map((x, i) => `<button class="opt combo" data-x="${i}" style="animation-delay:${i * 0.04}s"><span class="nm"><b>${esc(x.name)}</b><small>${esc(x.combo)}</small></span>
        <span class="num">${x.live ? "<b>Menu</b>planned" : `<b>${rangeTxt(x)}</b>cal`}</span></button>`).join("")}`, (e) => {
      const b = e.target.closest("[data-x]"); if (!b) return;
      const x = list[+b.dataset.x];
      if (x.live) {
        const r = Planner.exchangeMeal(day, P(), x.slug, mealName, target);
        if (r) { dayState.locked[mealName] = { slug: r.slug, place: x.name, exchange: x.id, items: r.items.map(slim) }; }
      }
      if (!dayState.locked[mealName] || dayState.locked[mealName].exchange !== x.id) {
        dayState.locked[mealName] = { exchange: x.id, place: x.name, items: [{ name: x.name, cal: x.est[0], protein: x.est[1], range: x.range, note: x.range ? `Counted as ~${x.est[0]} cal, ${x.est[1]}g protein` : "Estimate" }] };
      }
      closeSheet(); saveDay(); renderToday(false); toast(`${mealName} is at ${x.name}. The rest of your day is rebalanced.`);
    });
  }

  // ---------------- "What did you get?" for swipes with only a calorie range ----------------
  // Common café items with typical calories and protein. The sheet shows the ones that fit the spot.
  const PICKS = [
    ["main", "Grilled chicken sandwich", 520, 38, /sandwich|grill|deli/], ["main", "Turkey sandwich", 450, 28, /sandwich|deli|grab/],
    ["main", "Burger", 700, 35, /burger|grill/], ["main", "Chicken tenders (4)", 500, 30, /grill|chicken|late/],
    ["main", "Burrito", 900, 40, /burrito|mexican|taco/], ["main", "Burrito bowl", 650, 40, /burrito|bowl|mexican/],
    ["main", "Tacos (2)", 420, 22, /taco|mexican/], ["main", "Rice bowl with chicken", 650, 38, /bowl|rice|korean|wok|asian/],
    ["main", "Noodle bowl", 700, 28, /noodle|wok|asian|bowl/], ["main", "Grain bowl", 600, 30, /grain|bowl|lemon|mediterranean/],
    ["main", "Shawarma or falafel wrap", 650, 32, /shawarma|falafel|mediterranean|wrap/], ["main", "Chicken wrap", 600, 35, /wrap|grab/],
    ["main", "Salad with chicken", 420, 32, /salad/], ["main", "Pizza slice", 300, 13, /pizza|pizzette/], ["main", "Panini", 600, 30, /panin/],
    ["main", "Wings (6)", 540, 36, /wing/], ["main", "Hot entrée plate", 650, 35, /entr|plate|skillet/],
    ["main", "Egg and cheese sandwich", 450, 20, /egg|breakfast|bagel|dunkin|einstein/], ["main", "Bagel with cream cheese", 450, 13, /bagel/],
    ["main", "Breakfast burrito", 650, 28, /breakfast/], ["main", "Yogurt parfait", 300, 12, /parfait|yogurt|caf|grab/], ["main", "Pastry", 400, 6, /pastr|coffee|caf/],
    ["side", "Chips", 150, 2], ["side", "Fries", 380, 4], ["side", "Fruit cup", 80, 1], ["side", "Side salad", 100, 3], ["side", "Cookie", 220, 2], ["side", "Soup (cup)", 180, 8],
    ["drink", "Water", 0, 0], ["drink", "Can of soda", 140, 0], ["drink", "Fountain soda (large)", 280, 0], ["drink", "Juice", 200, 2],
    ["drink", "Latte (16oz)", 190, 12], ["drink", "Iced coffee", 80, 1], ["drink", "Sports drink", 130, 0],
  ];
  function openSwipeLog(mealName) {
    const lk = dayState.locked[mealName] || {}, x = exchangeSpot(lk.exchange) || {};
    const words = `${x.name || ""} ${x.combo || ""} ${x.tip || ""}`.toLowerCase();
    const mains = PICKS.filter((p) => p[0] === "main" && p[4].test(words));
    const show = (mains.length >= 3 ? mains : PICKS.filter((p) => p[0] === "main")).concat(PICKS.filter((p) => p[0] !== "main"));
    let order = lk.logged ? lk.items.map((it) => ({ name: it.name, cal: it.cal, protein: it.protein })) : [];
    const pane = (k, t) => `<p class="pick-h">${t}</p><div class="quick">${show.map((p, i) => p[0] === k ? `<button data-pk="${i}">${esc(p[1])}</button>` : "").join("")}</div>`;
    openSheet(`<h2>What did you get at ${esc(x.name || "the café")}?</h2>
      <p class="hint">Tap everything you got. We'll swap the calorie range for an exact count.</p>
      ${AI_URL ? `<div class="form sw-ai"><label>Or describe it<textarea id="ai-text" placeholder="chicken bacon ranch panini, sour cream chips and a lemonade"></textarea></label><button class="btn dark" data-swai="1">Add it</button></div>` : ""}
      ${pane("main", "Main")}${pane("side", "Side")}${pane("drink", "Drink")}
      <details class="sw-own"><summary>Something else</summary><div class="form"><label>Food<input id="sw-name" placeholder="Turkey club"></label>
        <div class="two"><label>Calories<input id="sw-cal" inputmode="numeric" placeholder="550"></label><label>Protein (g)<input id="sw-pro" inputmode="numeric" placeholder="30"></label></div>
        <button class="btn dark" data-swadd="1">Add it</button></div></details>
      <p class="pick-h">Your order</p><div id="sw-order"></div>
      <button class="btn pop" data-swsave="1" id="sw-save">Save</button>`, async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.pk != null) { const p = show[+b.dataset.pk]; order.push({ name: p[1], cal: p[2], protein: p[3] }); draw(); return; }
      if (b.dataset.rm != null) { order.splice(+b.dataset.rm, 1); draw(); return; }
      if (b.dataset.swadd) {
        const name = $("#sw-name").value.trim(), cal = parseFloat($("#sw-cal").value), pro = parseFloat($("#sw-pro").value) || 0;
        if (!name || !(cal >= 0)) { toast("Add a name and calories"); return; }
        order.push({ name, cal, protein: pro }); $("#sw-name").value = $("#sw-cal").value = $("#sw-pro").value = ""; draw(); return;
      }
      if (b.dataset.swai) {
        const text = $("#ai-text").value.trim(); if (!text) return;
        b.disabled = true; b.textContent = "Thinking…";
        try {
          const r = await fetch(AI_URL + "/estimate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
          const j = await r.json(); if (!r.ok) throw new Error(j.error || "failed");
          order.push({ name: j.name, cal: Math.round(j.cal), protein: Math.round(j.protein) }); $("#ai-text").value = ""; draw();
        } catch (err) { toast("Couldn't estimate that. Tap the items instead."); }
        b.disabled = false; b.textContent = "Add it"; return;
      }
      if (b.dataset.swsave) {
        if (!order.length) { toast("Tap what you got first"); return; }
        dayState.locked[mealName] = { exchange: lk.exchange, place: lk.place, slug: lk.slug, eaten: true, logged: true,
          items: order.map((o) => ({ name: o.name, cal: o.cal, protein: o.protein, qty: 1, note: "What you got" })) };
        saveDay(); closeSheet(); renderToday(false);
        const t = order.reduce((a, o) => ({ cal: a.cal + o.cal, protein: a.protein + o.protein }), { cal: 0, protein: 0 });
        toast(`Logged ${Math.round(t.cal)} cal and ${Math.round(t.protein)}g protein. The rest of your day adjusted.`);
      }
    });
    function draw() {
      const t = order.reduce((a, o) => ({ cal: a.cal + o.cal, protein: a.protein + o.protein }), { cal: 0, protein: 0 });
      $("#sw-order").innerHTML = order.length ? `<ul class="sw-list">${order.map((o, i) => `<li><span>${esc(o.name)}</span><span>${Math.round(o.cal)} cal · ${Math.round(o.protein)}g</span><button data-rm="${i}" aria-label="Remove">×</button></li>`).join("")}</ul>` : `<p class="sw-empty">Nothing yet</p>`;
      $("#sw-save").textContent = order.length ? `Save: ${Math.round(t.cal)} cal · ${Math.round(t.protein)}g protein` : "Save";
    }
    draw();
  }

  function lockMeal(name, extra) {
    const m = plan.meals.find((x) => x.name === name);
    dayState.locked[name] = Object.assign({}, dayState.locked[name] || {}, { slug: m.slug, items: m.items.map(slim) }, extra || {});
  }
  function slim(it) { const o = {}; for (const k of ["id", "name", "serving", "cal", "protein", "carbs", "fat", "qty", "station", "role", "note", "range"]) if (it[k] != null) o[k] = it[k]; return o; }

  function onTodayClick(e) {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.day) { selected = d.day; loadAndShow(d.day); window.scrollTo({ top: 0 }); return; }
    if (d.act === "settings") { openSettings(); return; }
    if (d.act === "progress") { openProgress(); return; }
    if (d.act === "install") { openInstall(); return; }
    if (d.act === "noinstall") { store.set("noinstall", true); renderToday(false); toast("OK. It's in Settings if you change your mind."); return; }
    if (d.act === "quicklog") { quickLog(); return; }
    if (d.act === "school") { startOnboarding(true); return; }
    if (d.act === "account") { openAccount(); return; }
    if (d.act === "targets") { openTargets(); return; }
    if (d.pstyle) { profile.planStyle = d.pstyle; store.set("profile", profile); renderToday(false); toast("Plan rebuilt: " + PLAN_STYLES.find((x) => x[0] === d.pstyle)[1]); return; }
    if (d.change) { openChange(d.change); return; }
    if (d.opts) { openOptions(d.opts); return; }
    if (d.build) { openBuild(d.build); return; }
    if (d.menu) { openMenu.slug = null; openMenu(d.menu); return; }
    if (d.act === "shuffle") { dayState.seed = (dayState.seed || 0) + 1; saveDay(); renderToday(false); toast("Fresh picks for the meals you haven't eaten"); return; }
    if (d.act === "log") { openLog(null); return; }
    if (d.act === "hours") { openHours(); return; }
    if (d.act === "addsnack") { profile.snacks = "1"; store.set("profile", profile); renderToday(false); toast("Added an afternoon snack to your plan"); return; }
    if (d.log) { openLog(d.log); return; }
    if (d.eat) {
      const was = dayState.locked[d.eat] && dayState.locked[d.eat].eaten;
      if (was) { dayState.locked[d.eat].eaten = false; }
      else { lockMeal(d.eat, { eaten: true }); dayState.locked[d.eat].items.forEach((it) => feel(it.name, 0.5)); learnFrom(null, null, dayState.locked[d.eat].slug, 1); const r = b.getBoundingClientRect(); burst(r.left + r.width / 2, r.top); }
      saveDay(); renderToday(false);
      if (!was) toast("Nice. The rest of your day is rebalanced.");
      return;
    }
    if (d.exch) { openExchange(d.exch); return; }
    if (d.swipelog) { openSwipeLog(d.swipelog); return; }
    if (d.undo) { delete dayState.locked[d.undo]; saveDay(); renderToday(false); return; }
    if (d.rmextra != null) { dayState.extras.splice(+d.rmextra, 1); saveDay(); renderToday(false); return; }
    if (d.swap) { const [n, i] = d.swap.split("|"); openSwap(n, +i); return; }
  }

  // ---------------- Sheets ----------------
  function openSheet(html, onClick) {
    $("#sheet").innerHTML = html; $("#sheet-wrap").hidden = false;
    $("#sheet-wrap").onclick = (e) => {
      if (e.target.closest("[data-close]")) return closeSheet();
      onClick && onClick(e);
    };
    const ph = $("#ai-photo"); if (ph) ph.onchange = () => ph.files[0] && aiPhoto(ph.files[0]);
    const f = $("#sheet input, #sheet textarea, #sheet button"); if (f) setTimeout(() => f.focus({ preventScroll: true }), 50);
  }
  function closeSheet() { $("#sheet-wrap").hidden = true; $("#sheet").innerHTML = ""; const sh = $(".sheet"); if (sh) { sh.style.transform = ""; sh.style.transition = ""; } }
  // Swipe a sheet down to close it, like a phone's own bottom sheets. Only when it's scrolled to the top,
  // so scrolling a long sheet still works.
  (function swipeToClose() {
    const sh = document.querySelector(".sheet"); if (!sh) return;
    let y0 = null, t0 = 0, dy = 0, dragging = false;
    sh.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1 || e.target.closest("input, textarea, select")) { y0 = null; return; }
      y0 = e.touches[0].clientY; t0 = Date.now(); dy = 0; dragging = false;
    }, { passive: true });
    sh.addEventListener("touchmove", (e) => {
      if (y0 == null) return;
      dy = e.touches[0].clientY - y0;
      if (!dragging && dy > 8 && sh.scrollTop <= 0) dragging = true;
      if (!dragging) return;
      if (dy < 0) dy = 0;
      sh.style.transition = "none"; sh.style.transform = `translateY(${dy}px)`;
      e.preventDefault();
    }, { passive: false });
    const end = () => {
      if (y0 == null) return; y0 = null;
      if (!dragging) return;
      const fast = dy / Math.max(1, Date.now() - t0) > 0.6;
      sh.style.transition = "transform .22s ease";
      if (dy > 110 || (fast && dy > 40)) { sh.style.transform = "translateY(100%)"; setTimeout(closeSheet, 200); }
      else sh.style.transform = "";
    };
    sh.addEventListener("touchend", end); sh.addEventListener("touchcancel", end);
  })();
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#sheet-wrap").hidden) closeSheet(); });

  function openSwap(mealName, ix) {
    const m = plan.meals.find((x) => x.name === mealName); const cur = m.items[ix];
    const opts = Planner.swapOptions(day, P(), m.slug, mealName, cur, m.items);
    openSheet(`<h2>Swap ${esc(cur.name)}</h2><p class="hint">Other dishes at ${esc(m.hall)} for ${mealName.toLowerCase()}, closest match first.</p>
      ${opts.map((o, i) => `<button class="opt" data-pick="${i}" style="animation-delay:${i * 0.03}s"><span class="nm"><b>${esc(o.name)}</b><small>${esc(o.serving)} · ${esc(o.station)}</small></span><span class="num"><b>${r0(o.cal)} cal</b>${r0(o.protein)}g pro</span></button>`).join("") || `<p class="hint">No other options fit your preferences.</p>`}
      ${(cur.qty || 1) > 1 ? `<button class="opt" data-half="1"><span class="nm"><b>Just one serving</b><small>Instead of ${cur.qty}</small></span></button>` : `<button class="opt" data-double="1"><span class="nm"><b>Make it a double</b><small>Two servings of ${esc(cur.name)}</small></span></button>`}
      <button class="opt" data-drop="1"><span class="nm"><b>Remove it</b><small>Skip this dish</small></span></button>
      <button class="opt never" data-never="1"><span class="nm"><b>Never suggest ${esc(cur.name)}</b><small>Fork U will stop picking it for you</small></span></button>`,
      (e) => {
        const b = e.target.closest("button"); if (!b) return;
        lockMeal(mealName);
        const items = dayState.locked[mealName].items, before = items.map((x) => Object.assign({}, x));
        let msg = "Swapped. Other meals adjusted to match.", hid = null;
        if (b.dataset.never) {
          hide(cur.name); delete dayState.locked[mealName];
          saveDay(); closeSheet(); renderToday(false); toast(`Got it. No more ${cur.name}.`); return;
        }
        if (b.dataset.pick != null) { const o = opts[+b.dataset.pick]; items[ix] = slim(Object.assign({}, o, { qty: 1 })); hid = feel(cur.name, -1); feel(o.name, 1); }
        else if (b.dataset.double) { items[ix].qty = 2; feel(cur.name, 1); }
        else if (b.dataset.half) items[ix].qty = 1;
        else if (b.dataset.drop) { items.splice(ix, 1); hid = feel(cur.name, -1); }
        if (hid) msg = `Noticed you keep skipping ${hid}. We'll stop suggesting it.`;
        learnFrom(before, items, null, 1);
        saveDay(); closeSheet(); renderToday(false); toast(msg);
      });
  }

  function openOptions(mealName) {
    const m = plan.meals.find((x) => x.name === mealName);
    const target = m.target || { cal: m.totals.cal, protein: m.totals.protein };
    const opts = Planner.mealOptions(day, P(), mealName, target, 4);
    openSheet(`<h2>Other ways to eat ${mealName.toLowerCase()}</h2><p class="hint">Each one lands near ${r0(target.cal)} cal and ${r0(target.protein)}g protein. Tap one to use it.</p>
      ${opts.map((o, i) => `<button class="opt combo" data-choose="${i}" style="animation-delay:${i * 0.05}s"><span class="nm"><b>${esc(o.hall)}${o.slug === m.slug ? "" : " (different hall)"}</b>
        <small>${o.items.map((it) => ((it.qty || 1) > 1 ? it.qty + "× " : "") + esc(it.name)).join(" · ")}</small></span>
        <span class="num"><b>${o.totals.cal} cal</b>${o.totals.protein}g pro</span></button>`).join("") || `<p class="hint">No other combinations fit today.</p>`}`,
      (e) => {
        const b = e.target.closest("[data-choose]"); if (!b) return;
        const o = opts[+b.dataset.choose];
        dayState.locked[mealName] = { slug: o.slug, items: o.items.map(slim) };
        o.items.forEach((it) => feel(it.name, 0.5));
        learnFrom(m.items, o.items, o.slug !== m.slug ? o.slug : null, 1);
        saveDay(); closeSheet(); renderToday(false); toast("Done. The rest of your day adjusted.");
      });
  }

  // ---------------- Build your own (omelet bar, pasta bar, salad bar...) ----------------
  // Some stations have a known nickname students use.
  function stationLabel(mealName, name) {
    if (school().id === "brandeis" && mealName === "Breakfast" && /^global$/i.test(name.trim())) return "Global (omelet bar)";
    return name;
  }
  const DISH = [[/omelet|omelette|scramble|egg/i, "omelet"], [/pasta|wild garlic|italian/i, "pasta"], [/salad|forage|greens|action|evergreen/i, "salad"],
    [/sandwich|deli|panini|wrap|sub\b/i, "sandwich"], [/yogurt|parfait|chobani/i, "parfait"], [/stir|wok/i, "stir fry"], [/pizza/i, "pizza"],
    [/taco|burrito/i, "burrito bowl"], [/bowl|grain|curry|pho|poke/i, "bowl"]];
  function dishName(mealName, stName) {
    const lab = stationLabel(mealName, stName);
    const hit = DISH.find(([re]) => re.test(lab));
    return "Your " + (hit ? hit[1] : "plate");
  }
  const build = { slug: null, st: null, picks: {} };
  function openBuild(mealName, keep) {
    const m = plan.meals.find((x) => x.name === mealName);
    const target = m.target || (m.totals.cal ? { cal: m.totals.cal, protein: m.totals.protein } : { cal: 600, protein: 35 });
    const locs = day.locations.filter((l) => l.meals.some((mm) => mm.name === mealName));
    if (!keep) { build.slug = m.slug && locs.some((l) => l.slug === m.slug) ? m.slug : locs[0] && locs[0].slug; build.st = null; build.picks = {}; }
    const loc = locs.find((l) => l.slug === build.slug), meal = loc && loc.meals.find((mm) => mm.name === mealName);
    if (!meal) { toast("No menu for this meal"); return; }
    const sts = meal.stations.map((st, i) => ({ st, i, score: Planner.barScore(st) })).filter((x) => x.st.items.length >= 3).sort((a, b) => b.score - a.score);
    if (build.st == null) {
      openSheet(`<h2>Build your own ${mealName.toLowerCase()}</h2><p class="hint">Pick a bar or station. Then choose what goes in, and we'll do the math. Aim: about ${r0(target.cal)} cal and ${r0(target.protein)}g protein.</p>
        <div class="tabs">${locs.map((l) => `<button class="tab ${l.slug === build.slug ? "on" : ""}" data-bhall="${l.slug}">${esc(l.name)}</button>`).join("")}</div>
        ${sts.map(({ st, i, score }) => `<button class="opt combo" data-bst="${i}"><span class="nm"><b>${esc(stationLabel(mealName, st.name))}${score >= 10 ? ` <span class="badge">BAR</span>` : ""}</b>
          <small>${st.items.slice(0, 6).map((x) => esc(x.name)).join(" · ")}${st.items.length > 6 ? " …" : ""}</small></span><span class="num"><b>${st.items.length}</b>items</span></button>`).join("") || `<p class="hint">No stations with options here.</p>`}`,
        (e) => {
          const b = e.target.closest("button"); if (!b) return;
          if (b.dataset.bhall) { build.slug = b.dataset.bhall; openBuild(mealName, true); return; }
          if (b.dataset.bst != null) { build.st = +b.dataset.bst; build.picks = {}; openBuild(mealName, true); }
        });
      return;
    }
    const st = meal.stations[build.st];
    const rows = st.items.filter((it) => it.cal != null).map((it) => [it, Planner.whyNot(it, P())]);
    const chosen = rows.filter(([it]) => build.picks[it.id]).map(([it]) => Object.assign({}, it, { qty: build.picks[it.id], station: st.name }));
    const t = Planner.totals(chosen);
    const pct = (v, of) => Math.min(100, Math.round((v / Math.max(of, 1)) * 100));
    const name = dishName(mealName, st.name);
    openSheet(`<button class="back-link" data-bback="1">← All stations</button>
      <h2>${esc(name.replace("Your ", "Build your "))}</h2><p class="hint">${esc(stationLabel(mealName, st.name))} at ${esc(loc.name)}. Tap + to add servings.</p>
      <div class="build-total"><div><b>${t.cal}</b> / ${r0(target.cal)} cal<i style="width:${pct(t.cal, target.cal)}%"></i></div>
        <div><b>${t.protein}g</b> / ${r0(target.protein)}g protein<i style="width:${pct(t.protein, target.protein)}%"></i></div></div>
      <button class="btn dark auto-build" data-bauto="1">Build it for me</button>
      <div class="menu-list">${rows.map(([it, why]) => { const q = build.picks[it.id] || 0; return `<div class="mrow ${why ? "no" : ""} ${q ? "picked" : ""}">
        <span class="nm"><b>${esc(it.name)}</b><small>${esc(it.serving || "1 serving")} · ${r0(it.cal)} cal · ${r0(it.protein)}g pro${why ? ` · <em>${esc(why)}</em>` : ""}</small></span>
        ${why ? "" : `<span class="step">${q ? `<button data-bminus="${esc(it.id)}">−</button><b>${q}</b>` : ""}<button data-bplus="${esc(it.id)}">+</button></span>`}</div>`; }).join("")}</div>
      <button class="btn pop" data-bsave="1" ${chosen.length ? "" : "disabled"}>Use as my ${mealName.toLowerCase()}</button>`,
      (e) => {
        const b = e.target.closest("button"); if (!b) return;
        const sc = $(".sheet").scrollTop;
        if (b.dataset.bback) { build.st = null; openBuild(mealName, true); return; }
        if (b.dataset.bplus) { build.picks[b.dataset.bplus] = Math.min(4, (build.picks[b.dataset.bplus] || 0) + 1); }
        else if (b.dataset.bminus) { const k = b.dataset.bminus; build.picks[k] = (build.picks[k] || 0) - 1; if (build.picks[k] <= 0) delete build.picks[k]; }
        else if (b.dataset.bauto) {
          const r = Planner.buildFromStation(st.items, target, P(), (build.seed = (build.seed || 0) + 1));
          if (!r) { toast("Nothing here fits your preferences"); return; }
          build.picks = {}; r.items.forEach((x) => (build.picks[x.id] = x.qty || 1));
          toast(`Built: ${r.totals.cal} cal, ${r.totals.protein}g protein. Tap again for another idea.`);
        } else if (b.dataset.bsave) {
          dayState.locked[mealName] = { slug: build.slug, items: chosen.map(slim), built: name };
          chosen.forEach((it) => feel(it.name, 1));
          saveDay(); closeSheet(); renderToday(false); toast(`${name} is set. The rest of your day adjusted.`); return;
        } else return;
        openBuild(mealName, true); $(".sheet").scrollTop = sc;
      });
  }

  let menuFilter = "fits";
  function openMenu(mealName, scrollTop) {
    const m = plan.meals.find((x) => x.name === mealName);
    const locs = day.locations.filter((l) => l.meals.some((mm) => mm.name === mealName));
    const slug = (openMenu.slug && locs.some((l) => l.slug === openMenu.slug)) ? openMenu.slug : (m.slug || (locs[0] && locs[0].slug));
    openMenu.slug = slug;
    const loc = locs.find((l) => l.slug === slug), meal = loc && loc.meals.find((mm) => mm.name === mealName);
    const inPlan = new Set((m.items || []).map((i) => i.id));
    const FILTERS = [["fits", "Fits me"], ["protein", "High protein"], ["light", "Under 300 cal"], ["veg", "Veggies"], ["all", "Everything"]];
    const pass = (it, why) => {
      if (menuFilter === "fits") return !why;
      if (menuFilter === "protein") return !why && (it.protein || 0) >= 15;
      if (menuFilter === "light") return !why && (it.cal || 0) < 300;
      if (menuFilter === "veg") return !why && Planner.isVeg(it);
      return true;
    };
    const stations = meal ? meal.stations.map((st) => {
      const rows = st.items.filter((it) => it.cal).map((it) => [it, Planner.whyNot(it, P())]).filter(([it, why]) => pass(it, why));
      if (!rows.length) return "";
      return `<div class="station"><h3>${esc(stationLabel(mealName, st.name))}</h3>${rows.map(([it, why]) => `<div class="mrow ${why ? "no" : ""}">
        <span class="nm"><b>${esc(it.name)}</b><small>${esc(it.serving || "1 serving")}${why ? ` · <em>${esc(why)}</em>` : ""}${(it.tags || []).includes("vegan") ? " ·" : ""}</small></span>
        <span class="num"><b>${r0(it.cal)}</b>${r0(it.protein)}g · ${r0(it.carbs)}c · ${r0(it.fat)}f</span>
        ${inPlan.has(it.id) ? `<span class="inplan">✓ In plan</span>` : why ? "" : `<button class="add" data-add="${esc(it.id)}">+ Add</button>`}</div>`).join("")}</div>`;
    }).join("") : "";
    openSheet(`<h2>${mealName} menu</h2><p class="hint">${esc(meal ? meal.hours : "")} · cal · protein · carbs · fat per serving</p>
      <div class="tabs">${locs.map((l) => `<button class="tab ${l.slug === slug ? "on" : ""}" data-hall="${l.slug}">${esc(l.name)}</button>`).join("")}</div>
      <div class="tabs small">${FILTERS.map(([k, t]) => `<button class="tab ${menuFilter === k ? "on" : ""}" data-filter="${k}">${t}</button>`).join("")}</div>
      <div class="menu-list">${stations || `<p class="hint">Nothing here matches that filter.</p>`}</div>`,
      (e) => {
        const b = e.target.closest("button"); if (!b) return;
        const sc = $(".sheet").scrollTop;
        if (b.dataset.hall) { openMenu.slug = b.dataset.hall; openMenu(mealName); return; }
        if (b.dataset.filter) { menuFilter = b.dataset.filter; openMenu(mealName); return; }
        if (b.dataset.add) {
          const it = meal.stations.flatMap((st) => st.items.map((x) => Object.assign({}, x, { station: st.name }))).find((x) => x.id === b.dataset.add);
          if (!dayState.locked[mealName] || dayState.locked[mealName].slug !== slug) {
            if (slug === m.slug) lockMeal(mealName); else dayState.locked[mealName] = { slug, items: [] };
          }
          dayState.locked[mealName].items.push(slim(Object.assign({}, it, { qty: 1 })));
          feel(it.name, 1); saveDay(); renderToday(false); toast(`Added ${it.name} to ${mealName.toLowerCase()}`);
          openMenu(mealName, sc);
        }
      });
    if (scrollTop) $(".sheet").scrollTop = scrollTop;
  }

  function openTargets() {
    const auto = Planner.calcTargets(Object.assign({}, profile, { customCal: null, customProtein: null }));
    openSheet(`<h2>Your daily goals</h2><p class="hint">Recommended for you: ${auto.cal} cal and ${auto.protein}g protein. Type your own to override, or leave blank to use ours.</p>
      <div class="form"><div class="two">
        <label>Calories<input id="tg-cal" inputmode="numeric" value="${profile.customCal || ""}" placeholder="${auto.cal}"></label>
        <label>Protein (g)<input id="tg-pro" inputmode="numeric" value="${profile.customProtein || ""}" placeholder="${auto.protein}"></label></div>
        <button class="btn pop" data-tg="save">Save my goals</button>
        <button class="btn dark" data-tg="reset">Use the recommended goals</button></div>`,
      (e) => {
        const b = e.target.closest("button"); if (!b || !b.dataset.tg) return;
        if (b.dataset.tg === "reset") { profile.customCal = profile.customProtein = null; }
        else {
          const c = parseFloat($("#tg-cal").value), pr = parseFloat($("#tg-pro").value);
          if ($("#tg-cal").value && !(c >= 1000 && c <= 6000)) { toast("Calories should be 1000 to 6000"); return; }
          if ($("#tg-pro").value && !(pr >= 20 && pr <= 400)) { toast("Protein should be 20 to 400g"); return; }
          profile.customCal = c || null; profile.customProtein = pr || null;
        }
        store.set("profile", profile); closeSheet(); renderToday(true); toast("Goals updated. Your plan is rebuilt.");
      });
  }

  const QUICK = [
    ["Chipotle chicken burrito bowl", 650, 45], ["Slice of pepperoni pizza", 300, 13], ["Bagel with cream cheese", 450, 13],
    ["Protein shake", 160, 30], ["Iced latte (16oz)", 180, 10], ["Chicken Caesar wrap", 600, 35], ["Bowl of ramen", 550, 20], ["Banana", 105, 1],
  ];

  function openLog(mealName) {
    const slotOpts = [`<option value="">A snack (extra)</option>`].concat(plan.meals.map((m) => `<option value="${m.name}" ${m.name === mealName ? "selected" : ""}>Instead of ${m.name.toLowerCase()}</option>`),
      (cover.gaps || []).filter((g) => !plan.meals.some((m) => m.name === g)).map((g) => `<option value="${g}" ${g === mealName ? "selected" : ""}>As my ${g.toLowerCase()}</option>`)).join("");
    openSheet(`<h2>What did you eat?</h2><p class="hint">We'll subtract it and rebalance the rest of your day.</p>
      ${AI_URL ? `<div class="form"><label>Describe it in plain words<textarea id="ai-text" placeholder="a chicken shawarma wrap and a coke from the food truck"></textarea></label>
        <button class="btn dark" data-ai="1">Figure out the nutrition</button>
        <label class="btn pop photo-btn">Snap my dining hall plate<input type="file" accept="image/*" capture="environment" id="ai-photo" hidden></label>
        <div id="photo-out"></div></div><p class="or">or enter it yourself</p>` :
        `<div class="ai-box"><b>Coming soon:</b> just type "I had a Chipotle bowl" or snap a photo of your plate, and Fork U works out the nutrition.</div>`}
      <div class="quick">${QUICK.map((q, i) => `<button data-q="${i}">${esc(q[0])}</button>`).join("")}</div>
      <div class="form">
        <label>Food<input id="lg-name" placeholder="Chicken Caesar wrap"></label>
        <div class="two"><label>Calories<input id="lg-cal" inputmode="numeric" placeholder="600"></label><label>Protein (g)<input id="lg-pro" inputmode="numeric" placeholder="35"></label></div>
        <label>Counts as<select id="lg-slot">${slotOpts}</select></label>
        <button class="btn pop" data-save="1">Log it</button>
      </div>`,
      async (e) => {
        const b = e.target.closest("button"); if (!b) return;
        if (b.dataset.q != null) { const q = QUICK[+b.dataset.q]; $("#lg-name").value = q[0]; $("#lg-cal").value = q[1]; $("#lg-pro").value = q[2]; return; }
        if (b.dataset.ai) { await aiFill(b); return; }
        if (b.dataset.save) {
          const name = $("#lg-name").value.trim(), cal = parseFloat($("#lg-cal").value), pro = parseFloat($("#lg-pro").value) || 0;
          if (!name || !(cal >= 0)) { toast("Add a name and calories"); return; }
          const item = { name, cal, protein: pro, qty: 1, note: "Logged by you" };
          const slot = $("#lg-slot").value;
          if (slot) dayState.locked[slot] = { outside: true, items: [item] };
          else dayState.extras.push(item);
          saveDay(); closeSheet(); renderToday(false); toast("Logged. Your other meals just adjusted.");
        }
      });
  }

  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 1024 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res(c.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = rej; img.src = url;
    });
  }

  function menuFor(mealName) {
    const seen = new Set(), out = [];
    const names = mealName ? [({ "Afternoon snack": "Lunch", "Evening snack": "Dinner" })[mealName] || mealName] : Planner.mealNames(day);
    for (const loc of day.locations) for (const m of loc.meals) {
      if (!names.includes(m.name)) continue;
      for (const st of m.stations) for (const it of st.items) {
        if (seen.has(it.name) || !it.cal) continue; seen.add(it.name);
        out.push({ id: it.id, name: it.name, serving: it.serving, cal: it.cal, protein: it.protein || 0 });
      }
    }
    return out;
  }

  async function aiPhoto(file) {
    const box = $("#photo-out"), slot = $("#lg-slot").value || currentMeal();
    box.innerHTML = `<div class="ai-box"><b>Looking at your plate…</b><p>Matching it to today's ${slot ? slot.toLowerCase() + " " : ""}menu.</p></div>`;
    try {
      const image = await shrink(file);
      const r = await fetch(AI_URL + "/photo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image, menu: menuFor(slot) }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "failed");
      const rows = j.matches.map((m) => ({ name: m.name, cal: m.cal * m.servings, protein: (m.protein || 0) * m.servings, qty: m.servings }))
        .concat((j.other || []).map((o) => ({ name: o.name, cal: o.cal, protein: o.protein, qty: 1 })));
      if (!rows.length) throw new Error("I couldn't match anything on that plate");
      const cal = rows.reduce((a, x) => a + x.cal, 0), pro = rows.reduce((a, x) => a + x.protein, 0);
      box.innerHTML = `<div class="ai-box"><b>${esc(j.note || "Here's your plate")}</b>${rows.map((x) => `<p>${x.qty !== 1 ? x.qty + "× " : ""}${esc(x.name)}: ${r0(x.cal)} cal, ${r0(x.protein)}g protein</p>`).join("")}</div>`;
      $("#lg-name").value = "Plate: " + rows.map((x) => x.name).join(", ");
      $("#lg-cal").value = r0(cal); $("#lg-pro").value = r0(pro);
      if (slot) $("#lg-slot").value = slot;
      toast("Check the numbers, then log it");
    } catch (err) { box.innerHTML = `<div class="ai-box"><b>Couldn't read that photo.</b><p>${esc(err.message)}. Try again or enter it yourself.</p></div>`; }
  }

  function currentMeal() {
    const tz = school().tz == null ? -5 : school().tz, h = new Date(Date.now() + tz * 3600000).getUTCHours();
    const names = Planner.mealNames(day);
    const guess = h < 11 ? "Breakfast" : h < 16 ? "Lunch" : "Dinner";
    return names.includes(guess) ? guess : "";
  }

  async function aiFill(btn) {
    const text = $("#ai-text").value.trim(); if (!text) return;
    btn.disabled = true; btn.textContent = "Thinking…";
    try {
      const r = await fetch(AI_URL + "/estimate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "failed");
      $("#lg-name").value = j.name; $("#lg-cal").value = Math.round(j.cal); $("#lg-pro").value = Math.round(j.protein);
      toast("Check the numbers, then log it");
    } catch (err) { toast("Couldn't estimate that. Enter it yourself."); }
    btn.disabled = false; btn.textContent = "Figure out the nutrition";
  }

  // ---------------- Accounts ----------------
  function acctBtn() {
    if (!Acct.enabled()) return "";
    const u = Acct.user();
    if (!u) return `<button class="acct-btn" data-act="account">Sign in</button>`;
    const pic = u.picture ? `<img src="${esc(u.picture)}" alt="" referrerpolicy="no-referrer">` : esc((u.name || u.email || "?")[0].toUpperCase());
    return `<button class="icon-btn acct-pic" data-act="account" aria-label="My account">${pic}</button>`;
  }
  // Everyone signs in first. Google sign-in also creates the account for new people.
  const needsSignIn = () => Acct.enabled() && !Acct.user() && !store.get("guest", false);
  function renderGate() {
    closeSheet();
    app.innerHTML = `<section class="ob gate">${floatWords()}
      <div class="ob-top"><button class="logo" data-top aria-label="Fork U, back to top">Fork <span>U</span></button></div>
      <div class="ob-body"><div class="step"><div class="kicker">YOUR DINING HALL MEAL PLANNER</div>
        <h1>Today's menu,<br><em>planned for you.</em></h1>
        <p class="sub">Sign in or create your free account to get started. Your goals, tastes and plans stay saved on every device.</p>
        <div id="gate-btn" class="gbtn gate-btn"></div>
        <button class="link-btn guest-btn" data-act="guest">Continue as a guest</button>
        <p class="gate-note">Guests keep everything on this device only. New here? Continuing with Google creates your account. We only see your name and email. <a href="../privacy.html" target="_blank">Privacy</a></p></div></div></section>`;
    Acct.button($("#gate-btn"), (fresh) => {
      reloadFromStorage();
      selected = null; startApp();
      toast(!profile ? "You're in! Let's set up your plan." : fresh ? "Welcome back! Your plan is loaded." : "Signed in. Your plan is saved.");
    }, true);
  }
  // Guest mode: skip sign-in, everything stays on this device.
  app.addEventListener("click", (e) => {
    if (!e.target.closest("[data-act=guest]")) return;
    e.stopImmediatePropagation();
    try { localStorage.setItem("pp:guest", "true"); } catch (err) {}
    selected = null; startApp(); toast("You're in as a guest. Sign in anytime from Settings to save your plan.");
  }, true);
  // UCLA's to-go spots became regular dining halls. Add them once for people who picked halls before.
  function addNewTogoHalls() {
    if (!profile || profile.togoAdded || !profile.halls || !profile.halls.length) return;
    const sc = SCHOOLS.find((x) => x.id === profile.school); if (!sc) return;
    const togo = sc.halls.filter((h) => h.togo).map((h) => h.slug);
    if (!togo.length) return;
    profile.halls = [...new Set(profile.halls.concat(togo))]; profile.togoAdded = true; store.set("profile", profile);
  }
  async function startApp() {
    if (needsSignIn()) return renderGate();
    await loadSchools();
    addNewTogoHalls();
    if (profile) loadAndShow(); else startOnboarding(false);
  }

  // Reload everything from storage (after signing in or syncing from another device).
  function reloadFromStorage() {
    profile = store.get("profile", null);
    learn = store.get("learn", { scores: {}, hidden: [] });
    applyTheme();
    if (!profile) return;
    if (app.querySelector(".ob")) { selected = null; loadAndShow(); return; }
    if (selected) { dayState = store.get("day:" + selected, { seed: 0, locked: {}, extras: [] }); renderToday(false); }
  }
  function openAccount() {
    const u = Acct.user();
    if (!u) {
      openSheet(`<h2>Save your plan</h2>
        <p class="hint">Sign in to keep your goals, tastes and meal plans on every device. Your phone and laptop stay in sync.</p>
        <ul class="acct-perks"><li>Same plan on your phone and laptop</li><li>It keeps learning what you like</li><li>We only see your name and email. <a href="../privacy.html" target="_blank">Privacy</a></li></ul>
        <div id="gbtn" class="gbtn"></div>`);
      Acct.button($("#gbtn"), (fresh) => {
        closeSheet();
        if (fresh) { reloadFromStorage(); toast("Welcome back! Your plan is loaded."); }
        else { toast("Signed in. Your plan is saved."); if (profile && !app.querySelector(".ob")) renderToday(false); }
      });
      return;
    }
    openSheet(`<h2>Your account</h2>
      <div class="acct-card">${u.picture ? `<img src="${esc(u.picture)}" alt="" referrerpolicy="no-referrer">` : ""}<div><b>${esc(u.name || "Signed in")}</b><small>${esc(u.email)}</small></div></div>
      <p class="hint">${Acct.status() === "offline" ? "Couldn't reach the server. Changes will save when you're back online." : "✓ Your goals, tastes and plans are saved to your account."}</p>
      <div class="acct-actions"><button class="btn ghost" data-a="out">Sign out</button>
      <button class="link-btn danger" data-a="del">Delete my saved data</button></div>`, async (e) => {
      const b = e.target.closest("[data-a]"); if (!b) return;
      if (b.dataset.a === "out") { await Acct.signOut(); try { localStorage.removeItem("pp:guest"); } catch (err) {} closeSheet(); toast("Signed out."); startApp(); }
      if (b.dataset.a === "del") {
        if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Tap again to delete for good"; return; }
        try { await Acct.deleteAccount(); closeSheet(); toast("Your saved data is deleted."); startApp(); }
        catch (err) { toast("Couldn't delete right now. Try again."); }
      }
    });
  }
  Acct.on((s) => { if (s === "signedout") { toast("Please sign in again."); startApp(); } });

  // ---------------- School colors ----------------
  // Each school gets its own colors once you pick it (no logos, just the palette).
  const SCHOOL_COLORS = {
    brandeis: { green: "#0b2550", green2: "#163a75", green3: "#1f4d94", lime: "#8ec5ff", pop: "#ff7a3d" },
    mit: { green: "#2b0c12", green2: "#4a1520", green3: "#6b1d2b", lime: "#ff8fa0", pop: "#d6283f" },
    tufts: { green: "#0f2846", green2: "#1b3e6b", green3: "#27548f", lime: "#8fd0ff", pop: "#a8693f" },
    "cu-boulder": { green: "#141414", green2: "#252525", green3: "#343434", lime: "#cfb87c", pop: "#e2633b" },
    ucla: { green: "#0a3f6b", green2: "#0f4f86", green3: "#2774ae", lime: "#ffd100", pop: "#ff8a3d" },
    // Yale Blue
    yale: { green: "#00356b", green2: "#0a4682", green3: "#286dc0", lime: "#a9cdf5", pop: "#f2a33a" },
    // IU Crimson and Cream
    indiana: { green: "#5c0000", green2: "#7a0000", green3: "#990000", lime: "#f3e6c8", pop: "#ff6a4d" },
    // UNH Blue and white
    unh: { green: "#1a2e66", green2: "#233e8b", green3: "#3554ad", lime: "#bcd3ff", pop: "#f7a823" },
    // Badger Red and white
    wisconsin: { green: "#6e0206", green2: "#9b0000", green3: "#c5050c", lime: "#ffe2e0", pop: "#ffb020" },
    // Vassar burgundy and gray
    vassar: { green: "#4a1a22", green2: "#64242e", green3: "#7f3440", lime: "#e8d5d8", pop: "#e9a23b" },
    // Carleton blue and maize
    carleton: { green: "#0b2147", green2: "#14305f", green3: "#1f4380", lime: "#ffd24f", pop: "#ff8a3d" },
    // St. Olaf black and gold
    stolaf: { green: "#141414", green2: "#262626", green3: "#383838", lime: "#f1be48", pop: "#ff7a3d" },
    // Macalester blue and orange
    macalester: { green: "#01304d", green2: "#01426a", green3: "#0d5a8c", lime: "#ffb38f", pop: "#d44420" },
    // George Fox navy and gold
    georgefox: { green: "#0b1f3a", green2: "#142d52", green3: "#1f3f6e", lime: "#e8c547", pop: "#e8783a" },
  };
  function applySchoolColors(id) {
    const c = SCHOOL_COLORS[id], r = document.documentElement.style;
    const keys = { green: "--green", green2: "--green-2", green3: "--green-3", lime: "--lime", pop: "--pop" };
    for (const [k, v] of Object.entries(keys)) c ? r.setProperty(v, c[k]) : r.removeProperty(v);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = c ? c.green : "#0d3b27";
  }

  // ---------------- Habits: streaks, goal days, levels, badges ----------------
  // Everything is counted by the real date you logged on, so it works on demo menus too.
  const BADGES = [
    ["first", "", "First bite", "Log your first meal", (h) => h.meals >= 1],
    ["full", "", "Full day", "Log 3 meals in one day", (h) => h.bestDay >= 3],
    ["s3", "", "On fire", "3-day streak", (h) => h.best >= 3],
    ["s7", "", "Unstoppable", "7-day streak", (h) => h.best >= 7],
    ["s30", "", "Legend", "30-day streak", (h) => h.best >= 30],
    ["g1", "", "Bullseye", "Hit your goal for a day", (h) => h.goals >= 1],
    ["g10", "", "Locked in", "10 goal days", (h) => h.goals >= 10],
    ["p5", "", "Protein pro", "Hit protein 5 days", (h) => h.proDays >= 5],
    ["v10", "", "Veggie fan", "Eat 10 veggie sides", (h) => h.veg >= 10],
    ["v50", "", "Garden mode", "Eat 50 veggie sides", (h) => h.veg >= 50],
    ["t10", "", "Explorer", "Try 10 different dishes", (h) => h.tried >= 10],
    ["t40", "", "Food critic", "Try 40 different dishes", (h) => h.tried >= 40],
    ["chef", "", "Chef", "Build your own meal", (h) => h.built >= 1],
  ];
  function loadHabits() { const h = store.get("habits", null) || {}; h.days = h.days || {}; h.tried = h.tried || []; h.built = h.built || []; h.badges = h.badges || []; return h; }
  function daySummary(ds) {
    const items = [], t = Planner.calcTargets(profile || {});
    let meals = 0, built = [];
    for (const [n, l] of Object.entries(ds.locked || {})) if (l.eaten || l.outside) { meals++; items.push(...l.items); if (l.built && l.eaten) built.push(n); }
    items.push(...(ds.extras || []));
    const tot = Planner.totals(items);
    return { m: meals, cal: tot.cal, pro: tot.protein, v: items.filter(Planner.isVeg).length, names: items.map((i) => Planner.norm(i.name)), built,
      g: meals >= 2 && tot.cal >= t.cal * 0.88 && tot.cal <= t.cal * 1.12 && tot.protein >= t.protein * 0.9, p: tot.protein >= t.protein };
  }
  function addDays(iso, n) { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function habitStats(h) {
    h = h || loadHabits();
    const today = todayISO(), logged = (d) => h.days[d] && h.days[d].m > 0;
    let streak = 0, d = logged(today) ? today : addDays(today, -1);
    while (logged(d)) { streak++; d = addDays(d, -1); }
    let best = 0, run = 0, prev = null;
    for (const k of Object.keys(h.days).sort()) { if (!logged(k)) continue; run = prev && addDays(prev, 1) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; }
    const vals = Object.values(h.days);
    const st = { streak, best: Math.max(best, streak), todayLogged: logged(today), meals: vals.reduce((a, x) => a + (x.m || 0), 0), goals: vals.filter((x) => x.g).length,
      proDays: vals.filter((x) => x.p).length, veg: vals.reduce((a, x) => a + (x.v || 0), 0), bestDay: Math.max(0, ...vals.map((x) => x.m || 0)), tried: h.tried.length, built: h.built.length };
    st.xp = st.meals * 10 + st.goals * 25 + st.veg * 5 + st.tried * 2 + h.badges.length * 15;
    st.level = Math.floor(Math.sqrt(st.xp / 40)) + 1;
    const lo = 40 * (st.level - 1) ** 2, hi = 40 * st.level ** 2;
    st.lvlPct = Math.round(((st.xp - lo) / (hi - lo)) * 100);
    st.toNext = hi - st.xp;
    return st;
  }
  // Called whenever the day's log changes: update today's record, then celebrate anything new.
  function trackHabits() {
    if (!dayState || !profile) return;
    const h = loadHabits(), today = todayISO(), s = daySummary(dayState), before = habitStats(h), old = h.days[today] || {};
    h.days[today] = { m: Math.max(old.m || 0, s.m), v: Math.max(old.v || 0, s.v), g: !!(old.g || s.g), p: !!(old.p || s.p) };
    for (const n of s.names) if (!h.tried.includes(n)) h.tried.push(n);
    for (const b of s.built) { const k = selected + ":" + b; if (!h.built.includes(k)) h.built.push(k); }
    let st = habitStats(h);
    const fresh = BADGES.filter((b) => !h.badges.includes(b[0]) && b[4](st));
    fresh.forEach((b) => h.badges.push(b[0]));
    store.set("habits", h);
    st = habitStats(h);
    const gained = st.xp - before.xp;
    setTimeout(() => {
      if (gained > 0) xpPop("+" + gained + " XP");
      const queue = [];
      if (h.days[today].g && !old.g) queue.push(["", "Goal <em>hit!</em>", "You landed your calories and protein today. That's how it's done."]);
      else if (st.streak > before.streak && st.streak > 1) queue.push(["", `${st.streak}-day <em>streak!</em>`, "You're building a real habit. Come back tomorrow to keep it going."]);
      else if (st.level > before.level) queue.push(["", `Level <em>${st.level}</em>`, "Every meal you log gets you closer to the next level."]);
      fresh.forEach((b) => queue.push([b[1], `New badge: <em>${b[2]}</em>`, b[3] + "."]));
      celebrate.queue = (celebrate.queue || []).concat(queue);
      if (!document.querySelector(".celebrate")) nextCelebration();
    }, 350);
  }
  function xpPop(text) {
    const el = document.createElement("div"); el.className = "xp-pop"; el.textContent = text;
    const a = app.querySelector(".hchip.lvl") || app.querySelector(".hero"); const r = a ? a.getBoundingClientRect() : { left: 20, top: 80 };
    el.style.left = r.left + "px"; el.style.top = r.top + "px"; document.body.appendChild(el); setTimeout(() => el.remove(), 1200);
  }
  function nextCelebration() { const c = (celebrate.queue || []).shift(); if (c) celebrate(...c); }
  // One celebration at a time; closing it shows the next one.
  function celebrate(big, title, text) {
    const old = document.querySelector(".celebrate"); if (old) old.remove();
    const el = document.createElement("div"); el.className = "celebrate";
    el.innerHTML = `<div class="card" role="dialog" aria-live="assertive">${big ? `<span class="big">${big}</span>` : ""}<h2>${title}</h2><p>${text}</p><button class="btn">Let's go</button></div>`;
    el.onclick = (e) => { if (e.target === el || e.target.closest(".btn")) { el.remove(); setTimeout(nextCelebration, 250); } };
    document.body.appendChild(el);
    for (let i = 0; i < 3; i++) setTimeout(() => burst(innerWidth / 2 + (i - 1) * 90, innerHeight / 2 - 40), i * 180);
  }
  function habitStrip() {
    const st = habitStats(), nb = loadHabits().badges.length;
    return `<div class="habit-strip"><button class="hchip ${st.streak >= 3 ? "fire hot" : ""}" data-act="progress" aria-label="Your progress">
      <span><b>${st.streak}</b>-day streak</span><span class="sep"></span><span>Level <b>${st.level}</b></span><span class="lvl-bar"><i style="width:${st.lvlPct}%"></i></span><span class="sep"></span><span><b>${nb}</b> badge${nb === 1 ? "" : "s"}</span></button></div>`;
  }
  function nudgeCard() {
    const st = habitStats();
    if (st.todayLogged) return "";
    const [em, b, sm] = st.streak > 0 ? ["", `Keep your ${st.streak}-day streak alive`, "Tap “I ate this” after your next meal to count today."]
      : ["", "Start a streak today", "Tap “I ate this” after each meal. Hit your goal to earn badges and level up."];
    return `<div class="nudge"><span class="em">${em}</span><span><b>${b}</b><small>${sm}</small></span></div>`;
  }
  // ---------------- Phone app ----------------
  const isApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent), isPhone = isIOS || /android/i.test(navigator.userAgent);
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  // Offered once people have logged a meal, and never again after they say no.
  function installCard() {
    if (!isPhone || isApp() || store.get("noinstall", false) || !habitStats().meals) return "";
    return `<div class="nudge install"><span><b>Get the Fork U app</b><small>One tap from your home screen, and it opens even with no signal.</small>
      <span class="meal-actions"><button class="mini go" data-act="install">Add to my phone</button><button class="mini" data-act="noinstall">No thanks</button></span></span></div>`;
  }
  async function openInstall() {
    if (installEvt) { const ev = installEvt; installEvt = null; ev.prompt(); const r = await ev.userChoice; if (r.outcome === "accepted") toast("Fork U is on your home screen"); return; }
    const steps = isIOS ? ["Open <b>forku.app/app</b> in Safari", "Tap the <b>Share</b> button. If you don't see it, tap the three dots first", "Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>"]
      : isPhone ? ["Open <b>forku.app/app</b> in Chrome", "Tap the <b>three dots</b> at the top right", "Tap <b>Add to Home screen</b>, then <b>Install</b>"]
      : ["On your phone, open <b>forku.app/app</b> in Safari or Chrome", "Go to <b>Settings</b>, then <b>Get the phone app</b>", "Follow the steps for your phone"];
    openSheet(`<h2>Get the phone app</h2><p class="hint">It's free and takes about 10 seconds. No app store needed.</p>
      <ol class="steps">${steps.map((x) => `<li><span>${x}</span></li>`).join("")}</ol>
      ${Acct.enabled() && !Acct.user() ? `<p class="hint">You're using Fork U as a guest. Sign in here first, then in the app, so your plan comes with you.</p>` : ""}`, () => {});
  }
  function weekDots(h) {
    const today = todayISO(), week = [];
    for (let i = 6; i >= 0; i--) { const d = addDays(today, -i), r = h.days[d]; week.push(`<div>${fmtDay(d, { weekday: "narrow" })}<i class="${r && r.g ? "goal" : r && r.m ? "on" : ""} ${d === today ? "today" : ""}">${r && r.g ? "" : r && r.m ? "" : ""}</i></div>`); }
    return week.join("");
  }
  function openProgress() {
    const h = loadHabits(), st = habitStats(h);
    openSheet(`<h2>Your progress</h2>
      <p class="hint">${st.streak ? `${st.streak}-day streak. Best ever: ${st.best} day${st.best === 1 ? "" : "s"}.` : "Log a meal today to start a streak."}</p>
      <div class="week">${weekDots(h)}</div>
      <div class="stats3"><div><b>${st.meals}</b><small>meals logged</small></div><div><b>${st.goals}</b><small>goal days</small></div><div><b>${st.tried}</b><small>dishes tried</small></div></div>
      <div class="lvl-big"><b>Level ${st.level}</b> · ${st.xp} XP<small style="float:right;color:var(--muted)">${st.toNext} XP to level ${st.level + 1}</small><span class="lvl-bar"><i style="width:${st.lvlPct}%"></i></span></div>
      <div class="set-sec">Badges · ${h.badges.length} of ${BADGES.length}</div>
      <div class="badges">${BADGES.map((b, i) => `<div class="bdg ${h.badges.includes(b[0]) ? "" : "locked"}" style="animation-delay:${i * 0.03}s"><span class="em bdot">${h.badges.includes(b[0]) ? "✓" : ""}</span><b>${b[2]}</b><small>${b[3]}</small></div>`).join("")}</div>
      <p class="hint" style="margin-top:16px">Earn XP for logging meals (+10), eating veggies (+5), trying new dishes (+2) and hitting your goal (+25).</p>`);
  }

  // ---------------- Settings + theme ----------------
  const darkMQ = matchMedia("(prefers-color-scheme: dark)");
  function applyTheme() {
    const t = store.get("theme", "auto");
    const dark = t === "dark" || (t === "auto" && darkMQ.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    applySchoolColors(profile && profile.school);
  }
  darkMQ.addEventListener && darkMQ.addEventListener("change", applyTheme);

  // Show what Fork U has picked up, in plain words, and let people fix it.
  const VALUE_TEXT = {
    protein: ["Goes for high-protein plates", "Prefers lighter, lower-protein plates"],
    veg: ["Likes a veggie side", "Usually skips the veggies"],
    fries: ["Likes fries and chips on the side", "Skips fries and chips"],
    sweet: ["Likes a dessert with meals", "Usually skips dessert"],
    plates: ["Likes a few things on the plate", "Keeps it to one or two dishes"],
  };
  const CAT_NAMES = { chicken: "Chicken", beef: "Beef", pork: "Pork", seafood: "Seafood", plant: "Tofu and plant-based", eggs: "Eggs", pizza: "Pizza", pasta: "Pasta", burgers: "Burgers and sandwiches", bowls: "Rice bowls and noodles", salads: "Salads", soups: "Soups", spicy: "Spicy food", american: "American", italian: "Italian", mexican: "Mexican", asian: "Asian", indian: "Indian", mediterranean: "Mediterranean" };
  function openLearned() {
    const v = learn.values || {}, cats = learn.cats || {}, halls = learn.halls || {}, sc = school();
    const strength = (x) => Math.abs(x) >= 2 ? "Strong" : Math.abs(x) >= 1 ? "Clear" : "Starting to notice";
    const habits = Object.keys(VALUE_TEXT).filter((k) => Math.abs(v[k] || 0) >= 0.5)
      .map((k) => `<div class="lrow"><span><b>${VALUE_TEXT[k][(v[k] > 0) ? 0 : 1]}</b><small>${strength(v[k])}</small></span><button class="mini" data-lforget="v:${k}">Not me</button></div>`);
    const liked = Object.entries(cats).filter(([k, x]) => x >= 0.5 && CAT_NAMES[k]).sort((a, b) => b[1] - a[1]).slice(0, 6)
      .map(([k]) => `<button class="chip on" data-lforget="c:${k}">${esc(CAT_NAMES[k])} ✕</button>`);
    const meh = Object.entries(cats).filter(([k, x]) => x <= -0.5 && CAT_NAMES[k]).sort((a, b) => a[1] - b[1]).slice(0, 6)
      .map(([k]) => `<button class="chip" data-lforget="c:${k}">${esc(CAT_NAMES[k])} ✕</button>`);
    const hallRows = Object.entries(halls).filter(([, x]) => x >= 0.6).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([slug]) => { const h = sc.halls.find((x) => x.slug === slug); return h ? `<button class="chip on" data-lforget="h:${slug}">${esc(h.name)} ✕</button>` : ""; });
    const hid = learn.hidden.map((h, i) => `<button class="chip hid" data-unhide="${i}">${esc(h)} ✕</button>`);
    const empty = !habits.length && !liked.length && !meh.length && !hallRows.length && !hid.length;
    openSheet(`<h2>What Fork U learned</h2>
      <p class="hint">Fork U watches what you eat, what you swap and which plates you pick, then leans your plans that way. Tap anything that's wrong to remove it.</p>
      ${empty ? `<p class="hint"><b>Nothing yet.</b> Tap "I ate this" after meals and swap dishes you don't want. After a few days your plans will start to feel like yours.</p>` : ""}
      ${habits.length ? `<div class="set-sec">How you like to eat</div><div class="lrows">${habits.join("")}</div>` : ""}
      ${liked.length ? `<div class="set-sec">Foods you go for</div><div class="chips">${liked.join("")}</div>` : ""}
      ${meh.length ? `<div class="set-sec">Foods you tend to swap out</div><div class="chips">${meh.join("")}</div>` : ""}
      ${hallRows.length ? `<div class="set-sec">Where you eat</div><div class="chips">${hallRows.join("")}</div>` : ""}
      ${hid.length ? `<div class="set-sec">Dishes Fork U stopped suggesting</div><div class="chips">${hid.join("")}</div>` : ""}
      ${empty ? "" : `<button class="btn ghost danger-btn" data-lreset="1">Start fresh</button>`}`, (e) => {
      const f = e.target.closest("[data-lforget]"), u = e.target.closest("[data-unhide]"), r = e.target.closest("[data-lreset]");
      if (f) { const [t, k] = f.dataset.lforget.split(":"); if (t === "v") delete (learn.values || {})[k]; if (t === "c") delete (learn.cats || {})[k]; if (t === "h") delete (learn.halls || {})[k]; }
      else if (u) { const k = learn.hidden.splice(+u.dataset.unhide, 1)[0]; if (learn.scores[k] < 0) delete learn.scores[k]; }
      else if (r) {
        if (r.dataset.sure !== "1") { r.dataset.sure = "1"; r.textContent = "Tap again to erase everything it learned"; return; }
        learn = { scores: {}, hidden: [] };
      } else return;
      saveLearn(); renderToday(false); openLearned();
    });
  }

  function openSettings() {
    const t = store.get("theme", "auto");
    const sc = school();
    const row = (a, em, b, small, cls) => `<button class="set-row ${cls || ""}" data-s="${a}"><span class="em">${em}</span><span><b>${b}</b><small>${small}</small></span></button>`;
    const u = Acct.user();
    openSheet(`<h2>Settings</h2>
      <div class="set-sec">Appearance</div>
      <div class="theme-pick" role="radiogroup" aria-label="Appearance">${[["light", "Light"], ["dark", "Dark"], ["auto", "Match device"]].map(([k, l]) =>
        `<button data-th="${k}" class="${t === k ? "on" : ""}" role="radio" aria-checked="${t === k}"><i class="sw ${k}"></i>${l}</button>`).join("")}</div>
      <div class="set-sec">Plan style</div>
      <div class="theme-pick pst-pick" role="radiogroup" aria-label="Plan style">${PLAN_STYLES.map(([k, l]) =>
        `<button data-pst="${k}" class="${(profile.planStyle || "balanced") === k ? "on" : ""}" role="radio" aria-checked="${(profile.planStyle || "balanced") === k}">${l}</button>`).join("")}</div>
      <div class="set-sec">Your plan</div>
      <div class="set-list">
        ${row("targets", "", "Calorie and protein goals", `${plan.targets.cal} cal · ${plan.targets.protein}g protein`)}
        ${row("tastes", "", "Foods you love", (profile.likes || []).length ? `${profile.likes.length} picked` : "Pick cuisines and foods you like")}
        ${row("prefs", "", "Goal, diet and dining halls", "Change your answers from setup")}
        ${row("mealsn", "", "Meals and snacks", `${profile.mealsPerDay == 2 ? "2" : "3"} meals · ${Number(profile.snacks) || "no"} snack${Number(profile.snacks) === 1 ? "" : "s"}`)}
        ${row("school", "", "School", esc(sc.name))}
        ${row("learned", "", "What Fork U learned about you", (learn.events || 0) ? `From ${learn.events} meal${learn.events === 1 ? "" : "s"} you ate, swapped or picked` : "It learns as you eat, swap and pick meals")}
        ${isApp() ? "" : row("install", "", "Get the phone app", "Add Fork U to your home screen")}
      </div>
      ${Acct.enabled() ? `<div class="set-sec">Account</div><div class="set-list">${row("account", "", u ? esc(u.name || "Your account") : "Sign in", u ? esc(u.email) : "Save your plan on every device")}</div>` : ""}
      <p class="set-foot">Fork U beta · <a href="../privacy.html" target="_blank">Privacy</a> · <a href="../?about" target="_blank">About</a></p>`, (e) => {
      const ps = e.target.closest("[data-pst]");
      if (ps) { profile.planStyle = ps.dataset.pst; store.set("profile", profile); closeSheet(); renderToday(false); toast("Plan rebuilt: " + PLAN_STYLES.find((x) => x[0] === ps.dataset.pst)[1]); return; }
      const th = e.target.closest("[data-th]");
      if (th) {
        store.set("theme", th.dataset.th); applyTheme();
        document.querySelectorAll("#sheet .theme-pick button").forEach((b) => { const on = b === th; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
        return;
      }
      const b = e.target.closest("[data-s]"); if (!b) return;
      const a = b.dataset.s;
      if (a === "targets") { openTargets(); return; }
      if (a === "mealsn") { closeSheet(); startOnboarding(true); stepIx = STEPS.indexOf("halls"); renderOb(); return; }
      if (a === "tastes") { closeSheet(); startOnboarding(true); stepIx = STEPS.indexOf("tastes"); renderOb(); return; }
      if (a === "prefs") { closeSheet(); startOnboarding(true); stepIx = 1; renderOb(); return; }
      if (a === "school") { closeSheet(); startOnboarding(true); return; }
      if (a === "account") { openAccount(); return; }
      if (a === "learned") { openLearned(); return; }
      if (a === "install") { openInstall(); return; }
    });
  }

  // ---------------- Boot ----------------
  // The logo takes you back to the top of the page.
  app.addEventListener("click", (e) => { if (e.target.closest("[data-top]")) { e.stopImmediatePropagation(); window.scrollTo({ top: 0, behavior: "smooth" }); } }, true);
  app.addEventListener("click", (e) => (profile && !app.querySelector(".ob") ? onTodayClick(e) : onObClick(e)));
  app.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "ql-text") quickLog(); });
  applyTheme();
  const back = location.hash.startsWith("#signin=");
  if (back) app.innerHTML = `<section class="building"><div><div class="plate-spin"></div><h2>Signing you in…</h2></div></section>`;
  Acct.returned().then((r) => {
    if (r === "fresh" || r === "new") reloadFromStorage();
    startApp();
    if (r) toast(r === "failed" ? "Sign-in didn't work. Please try again." : r === "fresh" ? "Welcome back! Your plan is loaded." : "Signed in. Your plan is saved.");
  });
  // Signed in? Grab anything newer saved from another device.
  Acct.pull().then((changed) => { if (changed) { reloadFromStorage(); toast("Synced from your account"); } });
})();
