// PlatePlan AI server (Cloudflare Worker).
// Keeps the Anthropic API key secret and does two jobs for the app:
//   POST /estimate  { text }                 -> nutrition for food described in plain words
//   POST /photo     { image, menu: [...] }   -> which of today's menu dishes are on the plate
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { createRemoteJWKSet, jwtVerify } from "jose";

// ---------- Accounts: Sign in with Google, data kept in Cloudflare KV ----------
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const SESSION_DAYS = 90, RENEW_DAYS = 30;
const MAX_DATA_BYTES = 256_000;

function newToken() {
  const b = new Uint8Array(32); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const saveSession = (env, token, uid) =>
  env.USERS.put("session:" + token, uid, { expirationTtl: SESSION_DAYS * 86400, metadata: { t: Date.now() } });

async function userFromRequest(req, env) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get("authorization") || "");
  if (!m) return null;
  const { value: uid, metadata } = await env.USERS.getWithMetadata("session:" + m[1]);
  // Regular visitors stay signed in: once a month their session gets a fresh 90 days.
  if (uid && req.method === "GET" && Date.now() - ((metadata && metadata.t) || 0) > RENEW_DAYS * 864e5) await saveSession(env, m[1], uid);
  return uid;
}

async function accounts(req, env, path) {
  if (!env.USERS || !env.GOOGLE_CLIENT_ID) return [{ error: "Accounts aren't set up yet" }, 503];
  if (path === "/auth/google" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    let payload;
    try {
      ({ payload } = await jwtVerify(String(body.credential || ""), GOOGLE_JWKS, {
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        audience: env.GOOGLE_CLIENT_ID,
      }));
    } catch { return [{ error: "Google sign-in didn't verify" }, 401]; }
    const uid = "g:" + payload.sub;
    const token = newToken();
    await saveSession(env, token, uid);
    const data = await env.USERS.get("data:" + uid, "json");
    return [{ token, user: { name: payload.given_name || payload.name || "", email: payload.email || "", picture: payload.picture || "" }, data }, 200];
  }
  const uid = await userFromRequest(req, env);
  if (!uid) return [{ error: "Please sign in again" }, 401];
  if (path === "/me/data" && req.method === "GET") return [{ data: await env.USERS.get("data:" + uid, "json") }, 200];
  if (path === "/me/data" && req.method === "PUT") {
    const text = await req.text();
    if (text.length > MAX_DATA_BYTES) return [{ error: "Too much data" }, 413];
    let body; try { body = JSON.parse(text); } catch { return [{ error: "Bad request" }, 400]; }
    if (!body || typeof body.data !== "object") return [{ error: "Bad request" }, 400];
    await env.USERS.put("data:" + uid, JSON.stringify(body.data));
    return [{ ok: true }, 200];
  }
  if (path === "/auth/logout" && req.method === "POST") {
    const t = (req.headers.get("authorization") || "").slice(7);
    await env.USERS.delete("session:" + t);
    return [{ ok: true }, 200];
  }
  if (path === "/me" && req.method === "DELETE") {
    await env.USERS.delete("data:" + uid);
    return [{ ok: true }, 200];
  }
  return [{ error: "Not found" }, 404];
}

const MODEL = "claude-haiku-5-5";
const MAX_IMAGE_BYTES = 3_500_000; // the app shrinks photos to ~200 KB, this is a safety cap

const Food = z.object({
  name: z.string().describe("Short name of the food, as a student would say it"),
  cal: z.number().describe("Calories for the amount eaten"),
  protein: z.number().describe("Grams of protein"),
  carbs: z.number().describe("Grams of carbohydrate"),
  fat: z.number().describe("Grams of fat"),
});

const EstimateResult = z.object({
  understood: z.boolean().describe("false if the text does not describe food or drink"),
  items: z.array(Food),
});

const PhotoResult = z.object({
  is_food: z.boolean().describe("false if the photo does not show food"),
  matches: z.array(z.object({
    id: z.string().describe("id of the menu dish that is on the plate"),
    servings: z.number().describe("How many listed servings are on the plate, e.g. 0.5, 1, 1.5, 2"),
  })),
  other_items: z.array(Food).describe("Food on the plate that is not on the menu list"),
  note: z.string().describe("One short friendly sentence about the plate"),
});

const ESTIMATE_SYSTEM = `You estimate nutrition for college students logging food in plain words.
Split the message into separate foods and drinks. Use typical US portion sizes and chain-restaurant
nutrition facts when a brand is named (Chipotle, Starbucks, Dunkin', Sweetgreen and so on).
If the amount is unclear, assume one regular serving. Round calories to the nearest 10 and grams to whole numbers.`;

const PHOTO_SYSTEM = `You look at a photo of a plate from a college dining hall and match what you see to
that day's menu. Only use dish ids from the menu list. Estimate servings by comparing the portion in the
photo with the listed serving size. Put food that is clearly not on the list in other_items with your own
estimate. If unsure between similar dishes, choose the closest one rather than listing both.`;

function allowedOrigins(env) { return (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean); }

// iPhone home-screen apps can't use Google's sign-in pop-up, so Google posts the result here and we hand it back
// to the app. It rides after the # so it never reaches a server log. The app checks it started this sign-in,
// then sends it to /auth/google, which verifies it like any other sign-in.
async function signInRedirect(req, env) {
  let cred = "";
  if (req.method === "POST") { try { cred = String((await req.formData()).get("credential") || ""); } catch {} }
  const ok = cred.length < 5000 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(cred);
  return new Response(null, { status: 303, headers: { location: env.APP_URL + "#signin=" + (ok ? cred : "failed"), "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

function cors(req, env) {
  const origin = req.headers.get("origin") || "";
  const allowed = allowedOrigins(env);
  return {
    "access-control-allow-origin": allowed.includes(origin) ? origin : allowed[0] || "*",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    vary: "origin",
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

async function ask(client, system, content, schema) {
  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") throw new Error("refused");
  if (!res.parsed_output) throw new Error("no answer");
  return res.parsed_output;
}

async function estimate(client, body) {
  const text = String(body.text || "").trim().slice(0, 400);
  if (!text) return [{ error: "Tell me what you ate" }, 400];
  const out = await ask(client, ESTIMATE_SYSTEM, text, EstimateResult);
  if (!out.understood || !out.items.length) return [{ error: "That doesn't sound like food" }, 422];
  const sum = (k) => out.items.reduce((a, i) => a + (i[k] || 0), 0);
  return [{
    name: out.items.map((i) => i.name).join(" + "),
    cal: Math.round(sum("cal")), protein: Math.round(sum("protein")),
    carbs: Math.round(sum("carbs")), fat: Math.round(sum("fat")),
    items: out.items,
  }, 200];
}

async function photo(client, body) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(String(body.image || ""));
  if (!m) return [{ error: "Send a JPEG or PNG photo" }, 400];
  if (m[2].length * 0.75 > MAX_IMAGE_BYTES) return [{ error: "Photo is too large" }, 413];
  const menu = Array.isArray(body.menu) ? body.menu.slice(0, 400) : [];
  const byId = new Map(menu.map((d) => [String(d.id), d]));
  const clip = (v, n) => String(v == null ? "" : v).replace(/[\r\n|]+/g, " ").slice(0, n);
  const list = menu.map((d) => `${clip(d.id, 40)} | ${clip(d.name, 120)} | ${clip(d.serving || "1 serving", 40)} | ${Number(d.cal) || 0} cal`).join("\n");
  const out = await ask(client, PHOTO_SYSTEM, [
    { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } },
    { type: "text", text: `Today's menu (id | dish | serving size | calories):\n${list || "(no menu today)"}` },
  ], PhotoResult);
  if (!out.is_food) return [{ error: "I couldn't see any food in that photo" }, 422];
  const matches = out.matches.filter((x) => byId.has(x.id) && x.servings > 0)
    .map((x) => ({ ...byId.get(x.id), servings: Math.round(x.servings * 2) / 2 || 0.5 }));
  return [{ matches, other: out.other_items, note: out.note }, 200];
}

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    if (req.method === "OPTIONS") return new Response(null, { headers: h });
    const path = new URL(req.url).pathname;
    if (path === "/auth/google/redirect") return signInRedirect(req, env);
    if (path.startsWith("/auth/") || path.startsWith("/me")) {
      try { const [out, status] = await accounts(req, env, path); return json(out, status, h); }
      catch { return json({ error: "Something went wrong" }, 500, h); }
    }
    if (req.method !== "POST" || !["/estimate", "/photo"].includes(path)) return json({ ok: true, service: "plateplan-ai" }, 200, h);
    // The AI calls cost money, so only PlatePlan's own pages may use them, a few times a minute per person.
    const origin = req.headers.get("origin") || "";
    if (!allowedOrigins(env).includes(origin)) return json({ error: "Not allowed" }, 403, h);
    if (Number(req.headers.get("content-length") || 0) > MAX_IMAGE_BYTES * 1.4 + 200_000) return json({ error: "Photo is too large" }, 413, h);
    if (env.AI_LIMIT) {
      const who = req.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await env.AI_LIMIT.limit({ key: path + ":" + who });
      if (!success) return json({ error: "Slow down a little and try again in a minute" }, 429, h);
    }
    let body;
    try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400, h); }
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    try {
      const [out, status] = path === "/estimate" ? await estimate(client, body) : await photo(client, body);
      return json(out, status, h);
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) return json({ error: "Busy, try again in a minute" }, 429, h);
      if (err instanceof Anthropic.APIError) return json({ error: "AI service error" }, 502, h);
      return json({ error: err.message === "refused" ? "Couldn't read that one" : "Something went wrong" }, 500, h);
    }
  },
};
