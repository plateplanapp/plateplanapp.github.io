# PlatePlan app

Lives at `/app/` next to the landing page. Plain HTML, CSS and JavaScript, no build step.

- `planner.js` picks dishes for each meal from the day's menu, given your goal and diet rules.
- `app.js` runs the screens: setup questions, today's plan, swaps, "I ate this", logging outside food.
- Menus come from `../data/menus/<date>.json`, written every morning by `.github/workflows/menus.yml`
  running `scripts/fetch_menus.py`.
- Preferences and what you ate are saved in the browser (localStorage), so there's no login yet.

AI features ("I had a Chipotle bowl" in plain words, plate photos) switch on when
`window.PLATEPLAN_AI_URL` points at the AI server.
