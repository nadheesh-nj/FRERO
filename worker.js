/**
 * Frerobuddy translation proxy — Cloudflare Worker (free tier)
 *
 * It holds your API keys as secrets so they never appear in the public page.
 * The page POSTs { prompt, json } here; the Worker asks Gemini first and
 * falls back to a second model if Gemini fails or is rate-limited, then
 * returns { text, truncated }.
 *
 * Set these in the Cloudflare dashboard (Settings → Variables and Secrets):
 *   GEMINI_API_KEY    (secret, required)   from https://aistudio.google.com/apikey
 *   FALLBACK_API_KEY  (secret, optional)   e.g. a Mistral key from https://console.mistral.ai
 *   ALLOWED_ORIGIN    (plain text)         e.g. https://yourname.github.io   (your GitHub Pages origin)
 *   GEMINI_MODEL      (plain text, optional, default "gemini-2.5-flash")
 *   FALLBACK_MODEL    (plain text, optional, default "mistral-small-latest")
 */

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allow = env.ALLOWED_ORIGIN || "*";
    const ok = allow === "*" || origin === allow;
    const cors = {
      "Access-Control-Allow-Origin": ok ? (origin || allow) : allow,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      "Vary": "Origin",
    };

    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST")
      return json({ error: "Use POST." }, 405, cors);
    if (!ok)
      return json({ error: "Origin not allowed." }, 403, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Bad JSON." }, 400, cors); }
    const prompt = String(body?.prompt || "").slice(0, 20000);
    if (!prompt.trim()) return json({ error: "Empty prompt." }, 400, cors);

    // 1) Gemini
    if (env.GEMINI_API_KEY) {
      try {
        return json(await gemini(prompt, env), 200, cors);
      } catch (e) {
        // fall through to the backup model
        if (!env.FALLBACK_API_KEY) return json({ error: "Gemini: " + e.message }, 502, cors);
      }
    }

    // 2) Fallback (Mistral-compatible chat/completions)
    if (env.FALLBACK_API_KEY) {
      try {
        return json(await mistral(prompt, env), 200, cors);
      } catch (e) {
        return json({ error: "Fallback: " + e.message }, 502, cors);
      }
    }

    return json({ error: "No API key configured on the server." }, 500, cors);
  },
};

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...cors },
  });
}

async function gemini(prompt, env) {
  const model = env.GEMINI_MODEL || "gemini-flash-latest";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 4096 },
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    const err = new Error(`${r.status} ${t.slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  const data = await r.json();
  const cand = data?.candidates?.[0];
  const text = (cand?.content?.parts || []).map(p => p.text || "").join("");
  if (!text.trim()) throw new Error("empty response");
  return { text, truncated: cand?.finishReason === "MAX_TOKENS", via: "gemini" };
}

async function mistral(prompt, env) {
  const model = env.FALLBACK_MODEL || "mistral-small-latest";
  const r = await fetch("https://api.mistral.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + env.FALLBACK_API_KEY,
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 4096,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`${r.status} ${t.slice(0, 200)}`);
  }
  const data = await r.json();
  const choice = data?.choices?.[0];
  const text = (choice?.message?.content || "").trim();
  if (!text) throw new Error("empty response");
  return { text, truncated: choice?.finish_reason === "length", via: "fallback" };
}
