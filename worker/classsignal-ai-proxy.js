import { splitMessages, buildMessagePrompt } from "./message-parser.mjs";

// Proxy IA ClassSignal — la clé Nvidia reste dans le secret du Worker,
// jamais dans le navigateur. Contrat : POST { text } -> { events: [...] }
// Le texte est découpé par message et chaque message est analysé en
// parallèle : un événement par annonce, jamais fusionnés, et rapide.
const ALLOWED_ORIGIN = "https://sudomarc.github.io";
const MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
const MAX_TEXT = 8000;
const MAX_MESSAGES = 12;

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  };
}


async function extractOne(env, system, message) {
  const res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
    // Sans délai maximal, un fournisseur lent bloque la requête jusqu'au
    // timeout du client ; l'échec retombe alors sur le parseur local.
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${env.NVIDIA_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      max_tokens: 500,
      chat_template_kwargs: { enable_thinking: false },
      messages: [
        { role: "system", content: system },
        { role: "user", content: message },
      ],
    }),
  });
  if (!res.ok) return [];
  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content || "";
  const match = raw.match(/\{[\s\S]*\}/);
  try {
    const parsed = JSON.parse(match ? match[0] : raw);
    return Array.isArray(parsed.events) ? parsed.events : [];
  } catch {
    return [];
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "POST") return new Response(JSON.stringify({ error: "POST uniquement" }), { status: 405, headers: cors(origin) });
    if (origin && origin !== ALLOWED_ORIGIN) return new Response(JSON.stringify({ error: "origine refusée" }), { status: 403, headers: cors(origin) });
    if (!env.NVIDIA_API_KEY) return new Response(JSON.stringify({ error: "clé absente" }), { status: 503, headers: cors(origin) });

    let text;
    try {
      const body = await request.json();
      text = typeof body.text === "string" ? body.text : "";
    } catch {
      return new Response(JSON.stringify({ error: "JSON invalide" }), { status: 400, headers: cors(origin) });
    }
    if (text.length > MAX_TEXT) return new Response(JSON.stringify({ error: "texte trop long" }), { status: 413, headers: cors(origin) });
    if (!text.trim()) return new Response(JSON.stringify({ events: [] }), { headers: cors(origin) });

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Conakry" }).format(new Date());
    const messages = splitMessages(text);
    if (messages.length > MAX_MESSAGES) return new Response(JSON.stringify({ error: "trop de messages" }), { status: 413, headers: cors(origin) });
    const perMessage = await Promise.all(messages.map(message => {
      const system = buildMessagePrompt(message, today);
      return extractOne(env, system, message).catch(() => []);
    }));
    const events = perMessage.flat().slice(0, 30);
    if (!events.length) return new Response(JSON.stringify({ error: "aucun événement extrait" }), { status: 502, headers: cors(origin) });
    return new Response(JSON.stringify({ events }), { headers: cors(origin) });
  },
};
