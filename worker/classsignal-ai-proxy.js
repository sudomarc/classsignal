// Proxy IA ClassSignal — la clé Nvidia reste dans le secret du Worker,
// jamais dans le navigateur. Contrat : POST { text } -> { events: [...] }
const ALLOWED_ORIGIN = "https://sudomarc.github.io";
const MODEL = "z-ai/glm-5.3-flash";
const MAX_TEXT = 8000;

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  };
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
      "Tu extrais les événements datés d'annonces de classe en français.",
      `Aujourd'hui : ${today} (Africa/Conakry). Résous les dates relatives (lundi prochain, demain, vendredi) par rapport à cette date.`,
      "Réponds UNIQUEMENT avec un objet JSON : {\"events\":[{\"title\":string,\"date\":\"AAAA-MM-JJ\",\"time\":\"HH:MM\"|null,\"place\":string|null,\"subject\":string|null,\"source_sentence\":string,\"confidence\":\"high\"|\"medium\"|\"low\"}]}",
      "source_sentence doit être copiée mot pour mot depuis le texte, sans modification.",
      "N'invente aucun événement. Si une annonce corrige une date précédente, ne garde que la date corrigée.",
      "IMPORTANT : un événement par annonce distincte. Ne fusionne JAMAIS plusieurs annonces en un seul événement. S'il y a 4 annonces datées, renvoie 4 événements (moins les corrections fusionnées).",
      "Chaque source_sentence vient d'un seul message, jamais de plusieurs messages collés.",
      "Aucun texte hors du JSON.",
    ].join("\n");

    const res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.NVIDIA_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        max_tokens: 2000,
        messages: [
          { role: "system", content: system },
          { role: "user", content: text },
        ],
      }),
    });
    if (!res.ok) return new Response(JSON.stringify({ error: "modèle indisponible", status: res.status }), { status: 502, headers: cors(origin) });

    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content || "";
    const match = raw.match(/\{[\s\S]*\}/);
    let events = [];
    try {
      const parsed = JSON.parse(match ? match[0] : raw);
      if (Array.isArray(parsed.events)) events = parsed.events.slice(0, 30);
    } catch {
      return new Response(JSON.stringify({ error: "réponse modèle illisible" }), { status: 502, headers: cors(origin) });
    }
    return new Response(JSON.stringify({ events }), { headers: cors(origin) });
  },
};
