const WHATSAPP_HEADER = /^\[(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?,\s*(\d{1,2}):([0-5]\d)(?::[0-5]\d)?\]\s*/;

/**
 * Split the bracketed WhatsApp export format used by ClassSignal:
 * [12/22, 19:42] Author: message
 * Newline continuations remain attached to their original message.
 */
export function splitMessages(input) {
  if (typeof input !== "string" || !input.trim()) return [];
  const normalized = input.replace(/\r\n?/g, "\n").trim();
  return normalized
    .split(/\n(?=\[\d{1,2}\/\d{1,2}(?:\/\d{2,4})?,\s*\d{1,2}:[0-5]\d(?::[0-5]\d)?\]\s*)/)
    .map(message => message.trim())
    .filter(Boolean);
}

function isValidDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function toISODate(year, month, day) {
  return String(year).padStart(4, "0") + "-"
    + String(month).padStart(2, "0") + "-"
    + String(day).padStart(2, "0");
}

/**
 * Resolve the timestamp date from a WhatsApp message header.
 * ClassSignal's documented yearless format is MM/DD; if the year is omitted,
 * choose the valid occurrence closest to fallbackDate (the year is omitted
 * by the documented export format, so this is necessarily an inference).
 */
export function messageDateFromHeader(message, fallbackDate) {
  if (typeof message !== "string" || typeof fallbackDate !== "string") return null;
  const match = message.match(WHATSAPP_HEADER);
  if (!match) return null;

  const month = Number(match[1]);
  const day = Number(match[2]);
  const explicitYear = match[3] ? Number(match[3]) : null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  if (explicitYear !== null) {
    const year = explicitYear < 100 ? 2000 + explicitYear : explicitYear;
    return isValidDate(year, month, day) ? toISODate(year, month, day) : null;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)) return null;
  const reference = new Date(fallbackDate + "T00:00:00Z");
  if (Number.isNaN(reference.getTime())) return null;
  const referenceYear = reference.getUTCFullYear();
  const candidates = [referenceYear - 1, referenceYear, referenceYear + 1]
    .filter(year => isValidDate(year, month, day))
    .map(year => toISODate(year, month, day))
    .sort();

  if (!candidates.length) return null;
  const referenceTime = reference.getTime();
  candidates.sort((a, b) =>
    Math.abs(Date.parse(a + "T00:00:00Z") - referenceTime)
    - Math.abs(Date.parse(b + "T00:00:00Z") - referenceTime)
  );
  return candidates[0];
}

/** Build a strict prompt whose relative-date reference is this message's timestamp. */
export function buildMessagePrompt(message, today) {
  const messageDate = messageDateFromHeader(message, today) || today;
  return [
    "Tu extrais les événements datés distincts contenus dans CET unique message d'annonce de classe en français.",
    "Date de publication du message : " + messageDate + " (Africa/Conakry). Résous les dates relatives par rapport à cette date, jamais par rapport à la date actuelle si un horodatage est présent.",
    "Règles : « demain » = lendemain ; « aujourd'hui » = même jour ; un jour de semaine seul = prochaine occurrence strictement après le message ; « jour prochain » = occurrence dans la semaine suivant cette prochaine occurrence. Si la formulation reste ambiguë, confidence = medium.",
    'Réponds UNIQUEMENT avec un objet JSON : {"events":[{"title":string,"date":"AAAA-MM-JJ","time":"HH:MM"|null,"place":string|null,"subject":string|null,"source_sentence":string,"confidence":"high"|"medium"|"low"}]}',
    "Chaque source_sentence doit être copiée mot pour mot depuis le corps de CE message, sans l'en-tête WhatsApp.",
    "Ne fusionne jamais des annonces différentes. N'invente aucun événement.",
    "Si ce message corrige une annonce ou une date, renvoie uniquement l'événement corrigé décrit dans ce message.",
    'Si ce message ne contient aucun événement daté, renvoie {"events":[]}.',
    "Aucun texte hors du JSON.",
  ].join("\n");
}
