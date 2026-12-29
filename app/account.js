// PlatePlan accounts: "Sign in with Google", then your profile, tastes and plans
// are saved on the PlatePlan server so they follow you to any phone or laptop.
// Signing in is optional. Without it, everything stays on this device only.
(function () {
  "use strict";
  const API = window.PLATEPLAN_AI_URL || "";
  const CLIENT_ID = window.PLATEPLAN_GOOGLE_CLIENT_ID || "";
  const KEY = "pp:acct";            // { token, user, t } (never synced)
  const KEEP_DAYS = 120;             // older day plans aren't synced

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
  const write = (v) => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (e) {} };
  let acct = read();

  function collect() {
    const out = {}, cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith("pp:") || k === KEY) continue;
      if (k.startsWith("pp:day:") && k.slice(7) < cutoff) continue;
      try { out[k.slice(3)] = JSON.parse(localStorage.getItem(k)); } catch (e) {}
    }
    return out;
  }
  function apply(data) {
    Object.keys(data || {}).forEach((k) => {
      if (k === "_t" || k === "acct") return;
      try { localStorage.setItem("pp:" + k, JSON.stringify(data[k])); } catch (e) {}
    });
  }
  async function call(path, opts = {}) {
    const headers = Object.assign({ "content-type": "application/json" }, opts.headers || {});
    if (acct && acct.token) headers.authorization = "Bearer " + acct.token;
    const r = await fetch(API + path, Object.assign({}, opts, { headers }));
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && acct) { acct = null; write(null); listeners.forEach((f) => f("signedout")); }
    if (!r.ok) throw new Error(j.error || "Server error");
    return j;
  }

  // Saving to the account costs a database write, and the free plan allows about 1,000 a day for everyone.
  // So changes are batched: saved 20 seconds after the last change, or right away when the app is closed or hidden.
  const SAVE_DELAY = 20000;
  let timer = null, pushing = false, again = false, pending = false;
  async function push(leaving) {
    if (!acct) return;
    if (pushing) { again = true; return; }
    pushing = true; pending = false; clearTimeout(timer);
    const t = Date.now(), data = Object.assign(collect(), { _t: t }), body = JSON.stringify({ data });
    try { await call("/me/data", { method: "PUT", body, keepalive: !!leaving && body.length < 60000 }); if (acct) { acct.t = t; write(acct); } setStatus("saved"); }
    catch (e) { setStatus("offline"); }
    pushing = false;
    if (again) { again = false; push(); }
  }
  const flush = () => { if (pending) push(true); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  window.addEventListener("pagehide", flush);
  const listeners = [];
  let status = "";
  function setStatus(s) { status = s; listeners.forEach((f) => f(s)); }

  async function finish(credential) {
    const j = await call("/auth/google", { method: "POST", body: JSON.stringify({ credential }) });
    acct = { token: j.token, user: j.user, t: 0 }; write(acct);
    const saved = j.data && Object.keys(j.data).some((k) => k !== "_t");
    if (saved) { apply(j.data); acct.t = j.data._t || Date.now(); write(acct); }
    else await push();
    try { localStorage.removeItem(OUT); } catch (e) {}
    setStatus("saved");
    return !!saved;
  }
  const OUT = "ppsignedout"; // set when someone signs out on purpose (never synced)
  // Opened from an iPhone home screen, Google's pop-up never comes back, so the whole page goes to Google instead.
  // A one-time code (nonce) proves the sign-in that comes back is the one this phone started.
  const REDIRECT = window.navigator.standalone === true, NONCE = "ppnonce";
  function newNonce() {
    const n = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    try { localStorage.setItem(NONCE, n); } catch (e) {}
    return n;
  }

  window.PPAccount = {
    // Back from Google on an iPhone home-screen app? Resolves null (not returning), "failed", "fresh" or "new".
    async returned() {
      const m = /^#signin=(.+)$/.exec(location.hash); if (!m) return null;
      history.replaceState(null, "", location.pathname + location.search);
      let want = null; try { want = localStorage.getItem(NONCE); localStorage.removeItem(NONCE); } catch (e) {}
      try {
        const p = JSON.parse(atob(m[1].split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        if (!want || p.nonce !== want) return "failed";
        return (await finish(m[1])) ? "fresh" : "new";
      } catch (e) { return "failed"; }
    },
    enabled: () => !!(API && CLIENT_ID),
    user: () => (acct ? acct.user : null),
    status: () => status,
    on(f) { listeners.push(f); },
    // Call after any change. Saves to your account a moment later.
    changed() { if (!acct) return; pending = true; clearTimeout(timer); timer = setTimeout(push, SAVE_DELAY); },
    // Draws Google's button into el. done(fresh) runs after sign-in;
    // fresh = true when this device's data was replaced by your saved data.
    // auto = true also lets Google sign a returning person back in by itself, unless they chose to sign out here.
    button(el, done, auto) {
      if (!this.enabled()) { el.textContent = "Accounts are coming soon."; return; }
      const draw = () => {
        google.accounts.id.initialize(Object.assign({
          client_id: CLIENT_ID,
          auto_select: !!auto,
          callback: async (res) => {
            el.innerHTML = '<p class="hint">Signing you in…</p>';
            try {
              const saved = await finish(res.credential); done && done(saved);
            } catch (e) { el.innerHTML = '<p class="hint">Sign-in didn\'t work. Please try again.</p>'; }
          },
        }, REDIRECT ? { ux_mode: "redirect", login_uri: API + "/auth/google/redirect", nonce: newNonce() } : {}));
        el.innerHTML = "";
        google.accounts.id.renderButton(el, { theme: "filled_black", size: "large", shape: "pill", text: "continue_with", width: Math.min(320, el.clientWidth || 320) });
        let out = null; try { out = localStorage.getItem(OUT); } catch (e) {}
        if (auto && !REDIRECT && !out) google.accounts.id.prompt();
      };
      if (window.google && google.accounts && google.accounts.id) return draw();
      let s = document.querySelector("script[data-gsi]");
      if (!s) { s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.dataset.gsi = "1"; document.head.appendChild(s); }
      s.addEventListener("load", draw);
    },
    async signOut() {
      try { await call("/auth/logout", { method: "POST" }); } catch (e) {}
      acct = null; write(null); setStatus("");
      try { localStorage.setItem(OUT, "1"); google.accounts.id.disableAutoSelect(); } catch (e) {}
    },
    async deleteAccount() {
      await call("/me", { method: "DELETE" });
      await this.signOut();
    },
    // On open: if your account has newer data (from another device), load it.
    // Resolves true when local data changed and the app should redraw.
    async pull() {
      if (!acct) return false;
      try {
        const j = await call("/me/data");
        if (j.data && (j.data._t || 0) > (acct.t || 0)) { apply(j.data); acct.t = j.data._t; write(acct); setStatus("saved"); return true; }
        setStatus("saved");
      } catch (e) { setStatus("offline"); }
      return false;
    },
  };
})();
