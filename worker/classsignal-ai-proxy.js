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

function splitMessages(text) {
  const parts = text.split(/\n(?=\[\d{1,2}:\d{2})/).map(s => s.trim()).filter(Boolean);
  return (parts.length ? parts : [text.trim()]).slice(0, MAX_MESSAGES);
}

async function extractOne(env, system, message) {
  const res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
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
      text = typeof body.text === "string" ? body.text.slice(0, MAX_TEXT) : "";
    } catch {
      return new Response(JSON.stringify({ error: "JSON invalide" }), { status: 400, headers: cors(origin) });
    }
    if (!text.trim()) return new Response(JSON.stringify({ events: [] }), { headers: cors(origin) });

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Conakry" }).format(new Date());
    const system = [
      "Tu extrais l'événement daté d'UNE annonce de classe en français.",
      `Aujourd'hui : ${today} (Africa/Conakry). Résous les dates relatives (demain, lundi prochain) par rapport à cette date.`,
      "Réponds UNIQUEMENT avec un objet JSON : {\"events\":[{\"title\":string,\"date\":\"AAAA-MM-JJ\",\"time\":\"HH:MM\"|null,\"place\":string|null,\"subject\":string|null,\"source_sentence\":string,\"confidence\":\"high\"|\"medium\"|\"low\"}]}",
      "source_sentence doit être copiée mot pour mot depuis le message, sans l'en-tête [heure, date] auteur.",
      "Si le message corrige une date (ex. pas lundi 29, c'est mardi 30), ne garde que la date corrigée.",
      "Si le message ne contient aucun événement daté, renvoie {\"events\":[]}. N'invente rien.",
      "Aucun texte hors du JSON.",
    ].join("\n");

    const messages = splitMessages(text);
    const perMessage = await Promise.all(messages.map(m => extractOne(env, system, m).catch(() => [])));
    const events = perMessage.flat().slice(0, 30);
    if (!events.length) return new Response(JSON.stringify({ error: "aucun événement extrait" }), { status: 502, headers: cors(origin) });
    return new Response(JSON.stringify({ events }), { headers: cors(origin) });
  },
};
