"use strict";
/* ClassSignal — MVP ForgeHacks
   L'IA propose, le code vérifie, l'étudiant confirme.
   extractEvents() est isolée : ce soir parseur local déterministe,
   demain remplaçable par un appel IA rendant le même schéma JSON. */

const DEMO_MESSAGES = `[12/22, 19:42] Class rep: Good evening everyone, algebra test Monday 4 at 10am during class. Review chapters 2 and 3.
[12/22, 19:45] Sara: Submit the algorithms assignment by Friday 11:59 pm on the platform.
[12/23, 08:10] Class rep: English exam on Thursday, January 7. It will last 40 minutes and cover everything studied so far.
[12/23, 08:12] Mamadou: Tomorrow's physics class is cancelled because the teacher is away.
[12/23, 09:03] Class rep: Correction: the algebra test is Monday 28, not Monday 4. Sorry for the confusion.
[12/24, 21:30] Mamadou: Maths class Monday 28 at 10am in room A2. We'll continue chapter 4.`;

const WEEKDAYS = {
  sunday:0, monday:1, tuesday:2, wednesday:3, thursday:4, friday:5, saturday:6,
  dimanche:0, lundi:1, mardi:2, mercredi:3, jeudi:4, vendredi:5, samedi:6
};
const MONTHS = {
  january:0, february:1, march:2, april:3, may:4, june:5, july:6, august:7,
  september:8, october:9, november:10, december:11,
  janvier:0, février:1, fevrier:1, mars:2, avril:3, mai:4, juin:5,
  juillet:6, août:7, aout:7, septembre:8, octobre:9, novembre:10, décembre:11, decembre:11
};

const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate()+n); return x; };
function fmtDate(isoDate) {
  const timestamp = Date.parse(isoDate + "T00:00:00Z");
  if (!Number.isFinite(timestamp)) return "Invalid date";
  const d = new Date(timestamp);
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
}

/* ---------- Parsing des messages WhatsApp ---------- */
function parseMessages(text, today = new Date()) {
  const ref = today instanceof Date && !isNaN(today) ? today : new Date();
  const messages = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\[(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?,\s*(\d{1,2}):(\d{2})\]\s*([^:]+):\s*(.*)$/);
    let headerDate = null;
    if (m) {
      const month = +m[1], day = +m[2], hour = +m[4], minute = +m[5];
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour <= 23 && minute <= 59) {
        // Sans année : occurrence valide la plus proche d'aujourd'hui (comme le
        // Worker), jamais une année codée en dur qui périme au Nouvel An.
        const years = m[3]
          ? [+m[3] < 100 ? 2000 + +m[3] : +m[3]]
          : [ref.getFullYear() - 1, ref.getFullYear(), ref.getFullYear() + 1];
        const valid = years
          .map(y => new Date(y, month - 1, day, hour, minute))
          .filter(d => d.getMonth() === month - 1 && d.getDate() === day)
          .sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref));
        headerDate = valid[0] || null;
      }
    }
    if (m && headerDate) {
      messages.push({ date: headerDate, author: m[6].trim(), text: m[7].trim() });
    } else if (line.trim() && messages.length) {
      messages[messages.length-1].text += " " + line.trim(); // message multiligne
    } else if (line.trim()) {
      messages.push({ date: new Date(), author: "Unknown", text: line.trim() });
    }
  }
  return messages;
}

/* ---------- Résolution de dates (déterministe, affichée à l'étudiant) ---------- */
// Prochaine occurrence du jour de semaine, strictement après la date du message.
function nextWeekday(from, weekday) {
  let delta = (weekday - from.getDay() + 7) % 7;
  if (delta === 0) delta = 7;
  return addDays(from, delta);
}

// Date calendaire réelle ou null : « 31 février » ne doit pas glisser en mars.
function calendarDate(year, month, day) {
  const y = year + Math.floor(month / 12), mo = ((month % 12) + 12) % 12;
  const d = new Date(y, mo, day);
  return d.getFullYear() === y && d.getMonth() === mo && d.getDate() === day ? d : null;
}

function resolveDate(text, msgDate) {
  const t = " " + text.toLowerCase() + " ";
  // Date explicite : « jeudi 7 janvier » ou « 7 janvier »
  let m = t.match(/(?:(sunday|monday|tuesday|wednesday|thursday|friday|saturday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)[, ]+)?(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december|janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})\b/);
  if (m) {
    const month = m[3] || m[4];
    const day = +(m[2] || m[5]);
    let year = msgDate.getFullYear();
    let d = calendarDate(year, MONTHS[month], day);
    if (!d) return null; // date inexistante : aucun événement inventé
    if (d < addDays(msgDate, -30)) d = calendarDate(year+1, MONTHS[month], day); // dates announced near year-end
    if (!d) return null;
    return { date: iso(d), resolution: `Date recognized → ${fmtDate(iso(d))}` };
  }
  // « lundi 21 » : jour du mois, mois du message (ou suivant si déjà passé)
  m = t.match(/(sunday|monday|tuesday|wednesday|thursday|friday|saturday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)[, ]+(\d{1,2})(?!\d|h|:)/);
  if (m) {
    const day = +m[2];
    if (day < 1 || day > 31) return null;
    let d = calendarDate(msgDate.getFullYear(), msgDate.getMonth(), day)
      || calendarDate(msgDate.getFullYear(), msgDate.getMonth()+1, day);
    if (d && d < addDays(msgDate, -7)) {
      d = calendarDate(msgDate.getFullYear(), msgDate.getMonth()+1, day);
    }
    if (!d) return null;
    return { date: iso(d), resolution: `Date recognized → ${fmtDate(iso(d))}` };
  }
  // « lundi prochain » : ambigu en français — on prend le lundi de la semaine
  // suivante et on le signale (confiance moyenne). C'est exactement le cas
  // que la correction « lundi 21, pas lundi 28 » vient ensuite réparer.
  m = t.match(/\bnext\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b|\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+prochain\b/);
  if (m) {
    const weekday = m[1] || m[2];
    const d = addDays(nextWeekday(msgDate, WEEKDAYS[weekday]), 7);
    return { date: iso(d), resolution: `Next matching weekday → ${fmtDate(iso(d))} (please confirm)`, ambiguous: true };
  }
  if (/\b(?:demain|tomorrow)\b/.test(t)) {
    const d = addDays(msgDate, 1);
    return { date: iso(d), resolution: `tomorrow → ${fmtDate(iso(d))}` };
  }
  if (/\b(?:aujourd'hui|today)\b/.test(t)) {
    return { date: iso(msgDate), resolution: `today → ${fmtDate(iso(msgDate))}` };
  }
  // Jour de semaine seul : « vendredi 23h59 », « samedi 10h »
  m = t.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/);
  if (m) {
    const d = nextWeekday(msgDate, WEEKDAYS[m[1]]);
    return { date: iso(d), resolution: `Next matching weekday → ${fmtDate(iso(d))}` };
  }
  return null;
}

function extractTime(text) {
  const m = text.match(/\b(?:at\s*)?(\d{1,2})(?::([0-5]\d)|h([0-5]\d)?|(?=\s*(?:am|pm)\b))\s*(am|pm)?\b/i);
  if (!m) return null;
  let hour = +m[1];
  if (m[4]) {
    if (hour < 1 || hour > 12) return null;
    if (m[4].toLowerCase() === "pm" && hour !== 12) hour += 12;
    if (m[4].toLowerCase() === "am" && hour === 12) hour = 0;
  }
  if (hour > 23) return null; // « 25h30 » n'est pas une heure : journée entière signalée
  return `${pad(hour)}:${m[2] || m[3] || "00"}`;
}

function guessTitleAndSubject(text) {
  const assignment = text.match(/\b(?:submit|hand in|turn in)\s+(?:the\s+)?([a-z ]+?)\s+(assignment|homework|project)\b/i);
  if (assignment) return { title: `${cap(assignment[1].trim())} ${assignment[2].toLowerCase()}`, subject: null };
  const english = text.match(/\b(algebra|maths?|mathematics|physics|chemistry|biology|english|history|geography)\s+(test|exam|quiz|class|lecture)\b/i);
  if (english) return { title: `${cap(english[1])} ${english[2].toLowerCase()}`, subject: cap(english[1]) };
  const rules = [
    [/contrôle d['’]([a-zà-ÿ]+)/i,      s => [`Contrôle d'${s}`, cap(s)]],
    [/contrôle de ([a-zà-ÿ]+)/i,        s => [`Contrôle de ${s}`, cap(s)]],
    [/évaluation d['’]([a-zà-ÿ]+)/i,   s => [`Évaluation d'${s}`, cap(s)]],
    [/évaluation de ([a-zà-ÿ]+)/i,      s => [`Évaluation de ${s}`, cap(s)]],
    [/TP d['’]([a-zà-ÿ]+)/i,           s => [`Rendre le TP d'${s}`, cap(s)]],
    [/cours de ([a-zà-ÿ]+)/i,          s => [`Cours de ${s}`, cap(s)]],
    [/réunion du ([a-zà-ÿ ]+?)(?:\s+(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain)\b|,|$)/i,
                                  s => [`Réunion du ${s.trim()}`, null]],
    [/réunion de ([a-zà-ÿ ]+?)(?:\s+(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain)\b|,|$)/i,
                                  s => [`Réunion de ${s.trim()}`, null]],
  ];
  for (const [re, build] of rules) {
    const m = text.match(re);
    if (m) { const [title, subject] = build(m[1].toLowerCase()); return { title, subject }; }
  }
  return { title: text.slice(0, 60), subject: null };
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------- Extraction (schéma du doc) ----------
   Rend des candidats :
   { title, date, time, place, subject, source_sentence, confidence,
     type: "event"|"cancellation", resolution, correction?, author } */
function extractEvents(text, today = new Date()) {
  const candidates = [];
  for (const msg of parseMessages(text, today)) {
    const t = msg.text;

    // Correction d'une annonce précédente : remplace la date du candidat visé.
    if (/correction/i.test(t)) {
      const m = t.match(/(sunday|monday|tuesday|wednesday|thursday|friday|saturday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+(\d{1,2})[^\d]+(?:not|pas)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+(\d{1,2})/i);
      const { subject } = guessTitleAndSubject(t);
      // Rattachement strict : même matière si la correction en nomme une,
      // sinon seulement un contrôle si le message parle d'un contrôle.
      // Parmi les candidats, celui dont la date est celle que la correction
      // remplace (« pas lundi 11 ») passe avant le premier de la matière.
      const pool = subject
        ? candidates.filter(c => c.subject && c.subject.toLowerCase() === subject.toLowerCase())
        : candidates.filter(c => /contrôle|test|exam|quiz/i.test(c.title) && /contrôle|test|exam|quiz/i.test(t));
      const target = m ? (pool.find(c => +c.date.slice(8) === +m[3]) || pool[0]) : null;
      if (m && !target) continue; // correction sans annonce d'origine : aucun événement inventé
      if (m && target) {
        const oldDate = target.date;
        const resolved = resolveDate(`${m[1]} ${m[2]}`, msg.date);
        if (!resolved) continue;
        target.date = resolved.date;
        target.correction = {
          oldDate, newDate: resolved.date,
          oldLabel: `${m[1]} ${m[3]}`, newLabel: `${m[1]} ${m[2]}`,
          source_sentence: t, author: msg.author
        };
        target.resolution = `Correction applied: ${fmtDate(oldDate)} → ${fmtDate(resolved.date)}`;
        target.confidence = "high";
        continue;
      }
    }

    const resolved = resolveDate(t, msg.date);
    if (!resolved) continue; // pas de date = pas d'événement candidat
    const { title, subject } = guessTitleAndSubject(t);
    const place = (t.match(/(?:salle|room)\s+([A-Za-z]\d+|\w+)/i) || [])[1];
    candidates.push({
      id: "c" + candidates.length + "-" + Date.now().toString(36),
      title,
      date: resolved.date,
      time: extractTime(t),
      place: place ? "Room " + place.toUpperCase() : null,
      subject,
      source_sentence: t,               // copiée mot pour mot du message
      confidence: resolved.ambiguous ? "medium" : "high",
      type: /annul|cancel/i.test(t) ? "cancellation" : "event",
      resolution: resolved.resolution,
      author: msg.author
    });
  }
  return candidates;
}

/* ---------- Extraction IA avec repli local (issue #1) ----------
   Le client n'a AUCUNE clé API : il appelle un endpoint (proxy du responsable)
   qui renvoie { events: [...] } au même schéma. Si l'endpoint est absent,
   lent, en erreur, mal formé ou ne donne aucun événement valide, on retombe
   sur extractEvents() : jamais d'écran vide. */
const AI_CONFIDENCE = ["high", "medium", "low"];

// Un événement IA n'est gardé que s'il respecte le schéma ET si sa phrase source
// existe mot pour mot dans le texte collé (sinon c'est une reformulation).
function validateAiEvent(e, text) {
  if (!e || typeof e !== "object") return null;
  const nonEmpty = v => typeof v === "string" && v.trim() !== "" && v.length <= 300;
  if (!nonEmpty(e.title) || !nonEmpty(e.source_sentence)) return null;
  if (!text.includes(e.source_sentence)) return null;
  if (typeof e.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return null;
  const d = new Date(e.date + "T12:00:00");
  if (isNaN(d) || iso(d) !== e.date) return null;          // 2026-02-30 refusé
  const year = +e.date.slice(0, 4);
  if (year < 2000 || year > 2100) return null;
  if (e.time != null && (typeof e.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(e.time))) return null;
  if (e.place != null && (typeof e.place !== "string" || e.place.length > 300)) return null;
  if (e.subject != null && (typeof e.subject !== "string" || e.subject.length > 300)) return null;
  if (!AI_CONFIDENCE.includes(e.confidence)) return null;
  return e;
}

// Transforme un événement IA validé en candidat au même format que extractEvents().
function aiToCandidate(e, text, index) {
  const msg = parseMessages(text).find(m => m.text.includes(e.source_sentence));
  return {
    id: "ai" + index + "-" + Date.now().toString(36),
    title: e.title.trim(),
    date: e.date,
    time: e.time || null,
    place: e.place ? e.place.trim() : null,
    subject: e.subject ? e.subject.trim() : null,
    source_sentence: e.source_sentence,
    confidence: e.confidence,
    type: /annul|cancel/i.test(e.source_sentence) ? "cancellation" : "event",
    resolution: "Extracted by AI — please review",
    author: msg ? msg.author : "Unknown",
  };
}

// Résultat : { events, source: "ai" | "local", error?, dropped? }
async function extractEventsAI(text, { endpoint, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const local = error => ({ events: extractEvents(text), source: "local", ...(error ? { error } : {}) });
  if (!text.trim() || !endpoint || typeof fetchImpl !== "function") return local();

  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { if (ctrl) ctrl.abort(); reject(new Error("délai dépassé")); }, timeoutMs);
  });
  try {
    const call = (async () => {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })();
    const data = await Promise.race([call, timeout]);
    if (!data || !Array.isArray(data.events)) throw new Error("réponse mal formée");
    const seen = new Set();
    const valid = data.events.map(e => validateAiEvent(e, text)).filter(e => {
      if (!e) return false;
      const key = [e.title, e.date, e.time || "", e.source_sentence].join("|");
      if (seen.has(key)) return false; // même événement renvoyé plusieurs fois
      seen.add(key);
      return true;
    });
    if (!valid.length) throw new Error("aucun événement valide");
    return {
      events: valid.map((e, i) => aiToCandidate(e, text, i)),
      source: "ai",
      dropped: data.events.length - valid.length,
    };
  } catch (err) {
    return local(err.message);
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Vérifications par le code (pas par l'IA) ---------- */
function verifyEvent(ev, confirmed, pending, today = new Date()) {
  const flags = [];
  const todayIso = iso(today);
  if (ev.date < todayIso) flags.push({ kind: "past", label: "Past date — please review" });
  if (!ev.time) flags.push({ kind: "allday", label: "No time found — shown as an all-day event" });
  // Une annulation du même cours n'est ni un doublon ni un conflit, et une
  // annulation confirmée ne bloque pas le créneau d'un nouvel événement.
  const others = confirmed.concat(pending.filter(p => p.id !== ev.id))
    .filter(c => c.type !== "cancellation");
  const dup = ev.type !== "cancellation" && others
    .some(c => c.title.toLowerCase() === ev.title.toLowerCase() && c.date === ev.date);
  if (dup) flags.push({ kind: "duplicate", label: "Possible duplicate — same title and date as another event" });
  const conflict = ev.type !== "cancellation" && ev.time && others
    .some(c => c.date === ev.date && c.time === ev.time && c.title.toLowerCase() !== ev.title.toLowerCase());
  if (conflict) flags.push({ kind: "conflict", label: "Schedule conflict — same time as another event" });
  if (ev.confidence === "medium") flags.push({ kind: "ambiguous", label: "Ambiguous relative date — check the suggested date" });
  return flags;
}

/* ---------- Rendu HTML ----------
   Tout texte venant du message collé (titre, phrase source, auteur, lieu…)
   passe par escHtml() ; toute valeur placée dans un attribut aussi.
   Ces fonctions sont pures (pas de DOM) pour être testées directement. */
const escHtml = s => String(s ?? "").replace(/[&<>"']/g,
  c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

// editingId : id de la carte dont le formulaire « Corriger » est ouvert. Il doit
// survivre à render(), sinon le formulaire se referme aussitôt (bug PR #14).
function renderPendingCards(pending, confirmed, today = new Date(), editingId = null) {
  return pending.map(ev => {
    const flags = verifyEvent(ev, confirmed, pending, today);
    return `<article class="card" data-id="${escHtml(ev.id)}">
      <div class="card-top">
        <h3>${escHtml(ev.title)}</h3>
        ${ev.type === "cancellation" ? '<span class="badge badge-cancel">Cancellation</span>' : ""}
        ${ev.correction ? '<span class="badge badge-correction">Correction detected</span>' : ""}
      </div>
      <p class="when">${ev.correction
          ? `<s>${escHtml(fmtDate(ev.correction.oldDate))}</s> → <strong>${escHtml(fmtDate(ev.date))}</strong>`
          : `<strong>${escHtml(fmtDate(ev.date))}</strong>`}
        ${ev.time ? " · " + escHtml(ev.time) : " · All day"}
        ${ev.place ? " · " + escHtml(ev.place) : ""}
        ${ev.subject ? " · " + escHtml(ev.subject) : ""}</p>
      <p class="resolution">${escHtml(ev.resolution)}</p>
      ${flags.map(f => `<p class="flag flag-${escHtml(f.kind)}">⚠ ${escHtml(f.label)}</p>`).join("")}
      <blockquote>“${escHtml(ev.source_sentence)}”<cite>— ${escHtml(ev.author)}</cite></blockquote>
      ${ev.correction ? `<blockquote class="correction-src">“${escHtml(ev.correction.source_sentence)}”<cite>— ${escHtml(ev.correction.author)}</cite></blockquote>` : ""}
      <div class="edit"${ev.id === editingId ? "" : " hidden"}>
        <label>Title <input name="title" value="${escHtml(ev.title)}"></label>
        <label>Date <input name="date" type="date" value="${escHtml(ev.date)}"></label>
        <label>Time <input name="time" type="time" value="${escHtml(ev.time || "")}"></label>
        <button class="btn btn-ghost" data-action="save">Save changes</button>
      </div>
      <div class="actions">
        <button class="btn btn-primary" data-action="confirm">Confirm</button>
        <button class="btn btn-ghost" data-action="edit">Edit</button>
        <button class="btn btn-ghost btn-danger" data-action="reject">Dismiss</button>
      </div>
    </article>`;
  }).join("");
}

function renderCalendar(confirmed) {
  const byDay = {};
  [...confirmed].sort((a,b) => (a.date + (a.time||"")).localeCompare(b.date + (b.time||"")))
    .forEach(ev => (byDay[ev.date] ||= []).push(ev));
  return Object.keys(byDay).length
    ? Object.entries(byDay).map(([day, evs]) => `
        <div class="day"><h4>${escHtml(fmtDate(day))}</h4>
        ${evs.map(ev => `<p class="cal-ev">${ev.time ? escHtml(ev.time) : "All day"} — ${ev.type === "cancellation" ? "Cancelled: " : ""}${escHtml(ev.title)}${ev.place ? " · " + escHtml(ev.place) : ""}</p>`).join("")}
        </div>`).join("")
    : '<p class="empty">No confirmed events yet.</p>';
}

/* ---------- Export .ics (issue #3) ----------
   Fuseau fixe Africa/Conakry (GMT+0, sans heure d'été) : les heures sont
   écrites avec TZID, pour être lues à l'heure de Conakry par n'importe quel
   agenda (Google Calendar compris), quel que soit le fuseau de la machine. */
const ICS_TZ = "Africa/Conakry";
const ICS_VTIMEZONE = ["BEGIN:VTIMEZONE", "TZID:" + ICS_TZ, "BEGIN:STANDARD",
  "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "TZNAME:GMT",
  "END:STANDARD", "END:VTIMEZONE"];

// Ajoute des minutes à une date+heure sans passer par le fuseau de la machine.
function addMinutesFixed(dateIso, time, minutes) {
  const [y, mo, d] = dateIso.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi + minutes)).toISOString();
  return { date: t.slice(0, 10), time: t.slice(11, 16) };
}

// RFC 5545 : lignes de 75 octets max, suite sur la ligne suivante préfixée d'un espace.
function foldLine(line) {
  const enc = new TextEncoder();
  const out = []; let cur = ""; let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > 75) { out.push(cur); cur = " "; bytes = 1; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}

// Rappel : matin (06:00 <= heure < 12:00) -> départ à 06:00 le jour même ;
// autre heure -> 1 h avant ; journée entière -> pas de rappel.
function alarmLines(ev) {
  if (!ev.time) return [];
  const morning = ev.time >= "06:00" && ev.time < "12:00";
  const trigger = morning ? `TRIGGER;VALUE=DATE-TIME:${ev.date.replace(/-/g, "")}T060000Z` : "TRIGGER:-PT1H";
  return ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:ClassSignal reminder", trigger, "END:VALARM"];
}

function buildICS(events) {
  const esc = s => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;")
    .replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ClassSignal//ForgeHacks//EN", ...ICS_VTIMEZONE];
  events.forEach(ev => {
    // UID stable et propre à l'événement : deux exports différents du même
    // jour ne doivent pas se remplacer à l'import, et réexporter le même
    // événement garde le même UID.
    let hash = 0x811c9dc5;
    for (const ch of [ev.title, ev.date, ev.time || "", ev.source_sentence || "", ev.author || ""].join("|")) {
      hash ^= ch.codePointAt(0);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    lines.push("BEGIN:VEVENT", `UID:classsignal-${hash.toString(16)}-${ev.date}@classsignal`, `DTSTAMP:${stamp}`);
    if (ev.time) {
      const s = { date: ev.date.replace(/-/g, ""), time: ev.time.replace(":", "") + "00" };
      const e = addMinutesFixed(ev.date, ev.time, 60);
      lines.push(`DTSTART;TZID=${ICS_TZ}:${s.date}T${s.time}`,
                 `DTEND;TZID=${ICS_TZ}:${e.date.replace(/-/g, "")}T${e.time.replace(":", "")}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ev.date.replace(/-/g, "")}`);
    }
    lines.push(`SUMMARY:${esc(ev.type === "cancellation" ? "Cancelled: " + ev.title : ev.title)}`);
    if (ev.place) lines.push(`LOCATION:${esc(ev.place)}`);
    lines.push(`DESCRIPTION:${esc("WhatsApp source (" + ev.author + "): “" + ev.source_sentence + "”")}`);
    lines.push(...alarmLines(ev));
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/* ---------- UI ---------- */
if (typeof document !== "undefined") {
  const $ = s => document.querySelector(s);
  let pending = [], confirmed = [];
  let editingId = null; // carte dont le formulaire « Corriger » est ouvert

  function render() {
    $("#pending-section").hidden = pending.length === 0;
    $("#pending-count").textContent = pending.length;
    $("#cards").innerHTML = renderPendingCards(pending, confirmed, new Date(), editingId);
    $("#calendar").innerHTML = renderCalendar(confirmed);
    $("#ics-btn").disabled = confirmed.length === 0;
  }

  let analysisRun = 0; // ignore une réponse IA arrivée après une nouvelle analyse

  async function analyze() {
    const run = ++analysisRun;
    const endpoint = window.CLASSSIGNAL_AI_ENDPOINT || null;
    $("#result-msg").textContent = endpoint ? "AI analysis in progress…" : "Running local analysis…";
    const res = await extractEventsAI($("#input").value, { endpoint });
    if (run !== analysisRun) return;
    pending = res.events;
    const how = res.source === "ai" ? "AI extraction"
      : endpoint ? "AI unavailable; used local analysis" : "local analysis";
    $("#result-msg").textContent = pending.length
      ? `${pending.length} candidate event${pending.length === 1 ? "" : "s"} (${how}). Review each source message, then confirm the events you want to keep.`
      : "No events found. Make sure your messages include a date (for example, “Maths test Monday 21”).";
    render();
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("#demo-btn").addEventListener("click", () => { $("#input").value = DEMO_MESSAGES; analyze(); });
    $("#analyze-btn").addEventListener("click", analyze);
    $("#cards").addEventListener("click", e => {
      const btn = e.target.closest("button[data-action]"); if (!btn) return;
      const card = btn.closest(".card");
      const ev = pending.find(p => p.id === card.dataset.id); if (!ev) return;
      if (btn.dataset.action === "confirm") { confirmed.push(ev); pending = pending.filter(p => p !== ev); editingId = null; }
      if (btn.dataset.action === "reject") { pending = pending.filter(p => p !== ev); editingId = null; }
      if (btn.dataset.action === "edit") editingId = ev.id;
      if (btn.dataset.action === "save") {
        ev.title = card.querySelector("[name=title]").value.trim() || ev.title;
        ev.date = card.querySelector("[name=date]").value || ev.date;
        ev.time = card.querySelector("[name=time]").value || null;
        ev.resolution = "Manually edited";
        editingId = null;
      }
      render();
    });
    $("#ics-btn").addEventListener("click", () => {
      const blob = new Blob([buildICS(confirmed)], { type: "text/calendar" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "classsignal.ics"; a.click();
      URL.revokeObjectURL(a.href);
    });
    render();
    if (new URLSearchParams(location.search).has("demo")) {
      $("#input").value = DEMO_MESSAGES; analyze();
    }
  });
}

if (typeof module !== "undefined") {
  module.exports = { DEMO_MESSAGES, parseMessages, extractEvents, verifyEvent, buildICS, fmtDate, resolveDate,
    escHtml, renderPendingCards, renderCalendar, validateAiEvent, extractEventsAI };
}
