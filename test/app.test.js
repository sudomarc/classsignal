"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DEMO_MESSAGES, extractEvents, verifyEvent, buildICS, resolveDate, fmtDate } = require("../app.js");

// Dates de référence fixes : vendredi 18 décembre 2026 (message), mardi 22 décembre 2026 (aujourd'hui).
const FRIDAY_MSG = new Date(2026, 11, 18, 19, 42);
const TODAY = new Date(2026, 11, 22);

const ALGEBRA_BLOCK = `[12/18, 19:42] Délégué: Bonsoir à tous, contrôle d'algèbre lundi prochain pendant le cours, révisez les chapitres 2 et 3
[12/19, 09:03] Délégué: Correction : le contrôle d'algèbre c'est lundi 21, pas lundi 28. Désolé pour la confusion`;

const base = { id: "a", title: "Contrôle d'algèbre", date: "2026-12-28", time: "10:00", confidence: "high" };
const kinds = (ev, confirmed = [], pending = []) => verifyEvent(ev, confirmed, pending, TODAY).map(f => f.kind);

/* ---------- Résolution de dates ---------- */

test("« lundi prochain » posted on Friday 18 Dec resolves to 28 Dec and is marked ambiguous", () => {
  const r = resolveDate("contrôle lundi prochain", FRIDAY_MSG);
  assert.equal(r.date, "2026-12-28");
  assert.equal(r.ambiguous, true);
});

test("« vendredi 23h59 » posted on Friday 18 Dec resolves to the following Friday 25 Dec at 23:59", () => {
  const [ev] = extractEvents("[12/18, 19:45] Sara: on rend le TP d'algo vendredi 23h59 sur la plateforme");
  assert.equal(ev.date, "2026-12-25");
  assert.equal(ev.time, "23:59");
});

test("« demain » posted on 18 Dec resolves to 19 Dec", () => {
  const r = resolveDate("on se voit demain", FRIDAY_MSG);
  assert.equal(r.date, "2026-12-19");
});

test("« jeudi 7 janvier » announced in December resolves to 7 Jan 2027", () => {
  const [ev] = extractEvents("[12/19, 08:10] Délégué: Évaluation d'anglais le jeudi 7 janvier, 40 minutes, tout ce qu'on a vu depuis le début");
  assert.equal(ev.date, "2027-01-07");
});

test("a message without an hour produces time null", () => {
  const [ev] = extractEvents("[12/19, 08:10] Délégué: Évaluation d'anglais le jeudi 7 janvier");
  assert.equal(ev.time, null);
});

/* ---------- Vérifications par le code ---------- */

test("a clean future event raises no flag", () => {
  assert.deepEqual(kinds(base), []);
});

test("an event dated before today raises « past »", () => {
  assert.deepEqual(kinds({ ...base, date: "2026-12-10" }), ["past"]);
});

test("an event without time raises « allday »", () => {
  assert.deepEqual(kinds({ ...base, time: null }), ["allday"]);
});

test("same title and date as a confirmed event raises « duplicate »", () => {
  assert.deepEqual(kinds(base, [{ ...base, id: "b" }]), ["duplicate"]);
});

test("different title at the same date and time raises « conflict »", () => {
  assert.deepEqual(kinds(base, [{ ...base, id: "b", title: "Cours de physique" }]), ["conflict"]);
});

test("same date with a different time raises no conflict", () => {
  assert.deepEqual(kinds(base, [{ ...base, id: "b", title: "Cours de physique", time: "14:00" }]), []);
});

test("a pending candidate is not compared with itself", () => {
  assert.deepEqual(kinds(base, [], [base]), []);
});

test("a different pending candidate at the same slot raises « conflict »", () => {
  assert.deepEqual(kinds(base, [], [{ ...base, id: "b", title: "Cours de physique" }]), ["conflict"]);
});

test("a medium-confidence date raises « ambiguous »", () => {
  assert.deepEqual(kinds({ ...base, confidence: "medium" }), ["ambiguous"]);
});

/* ---------- Corrections et source ---------- */

test("correction « lundi 21, pas lundi 28 » moves the algebra event to 21 Dec and keeps both sources", () => {
  const events = extractEvents(ALGEBRA_BLOCK);
  assert.equal(events.length, 1);
  const [ev] = events;
  assert.equal(ev.title, "Contrôle d'algèbre");
  assert.equal(ev.date, "2026-12-21");
  assert.equal(ev.confidence, "high");
  assert.equal(ev.correction.oldDate, "2026-12-28");
  assert.equal(ev.correction.newDate, "2026-12-21");
  assert.equal(ev.correction.source_sentence,
    "Correction : le contrôle d'algèbre c'est lundi 21, pas lundi 28. Désolé pour la confusion");
  assert.equal(ev.source_sentence,
    "Bonsoir à tous, contrôle d'algèbre lundi prochain pendant le cours, révisez les chapitres 2 et 3");
});

test("every extracted event keeps a non-empty source sentence copied from the input", () => {
  const events = extractEvents(DEMO_MESSAGES);
  assert.ok(events.length > 0);
  for (const ev of events) {
    assert.ok(ev.source_sentence.length > 0);
    assert.ok(DEMO_MESSAGES.includes(ev.source_sentence), ev.source_sentence);
  }
});

test("buildICS keeps the exact source sentence in the event description", () => {
  const [ev] = extractEvents("[12/18, 19:45] Sara: on rend le TP d'algo vendredi 23h59 sur la plateforme");
  const ics = buildICS([ev]).replace(/\r\n[ \t]/g, ""); // dépliage RFC 5545 (lignes pliées à 75 octets)
  assert.ok(
    ics.includes("DESCRIPTION:WhatsApp source (Sara): “on rend le TP d'algo vendredi 23h59 sur la plateforme”"),
    ics
  );
});

/* ---------- Sécurité : texte collé jamais interprété comme HTML (issue #4) ---------- */

const { escHtml, renderPendingCards, renderCalendar, validateAiEvent } = require("../app.js");

const PAYLOAD = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;
const hostile = (over = {}) => ({
  id: "h1", title: "Contrôle d'algèbre", date: "2026-12-21", time: "10:00", place: null,
  subject: null, type: "event", confidence: "high", resolution: "lundi 21 → 2026-12-21",
  author: "Délégué", source_sentence: PAYLOAD, ...over,
});

test("escHtml neutralises the five HTML-significant characters", () => {
  assert.equal(escHtml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
});

test("a pasted message containing HTML is shown as text in pending cards", () => {
  const html = renderPendingCards([hostile()], [], TODAY);
  assert.ok(!html.includes("<img"), html);
  assert.ok(!html.includes("<script"), html);
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"), html);
});

test("hostile author and title are escaped in pending cards", () => {
  const html = renderPendingCards([hostile({ author: PAYLOAD, title: PAYLOAD })], [], TODAY);
  assert.ok(!html.includes("<img") && !html.includes("<script"), html);
});

test("an edited date or time cannot break out of its input attribute", () => {
  const html = renderPendingCards([hostile({ date: `2026-12-21" onfocus="alert(3)`, time: `10:00" autofocus="` })], [], TODAY);
  assert.ok(!html.includes('" onfocus="'), html);
  assert.ok(!html.includes('" autofocus="'), html);
});

test("the card id cannot break out of data-id", () => {
  const html = renderPendingCards([hostile({ id: `x" onclick="alert(4)` })], [], TODAY);
  assert.ok(!html.includes('" onclick="'), html);
});

test("a pasted message containing HTML is shown as text in the calendar", () => {
  const html = renderCalendar([hostile({ title: PAYLOAD, place: PAYLOAD })]);
  assert.ok(!html.includes("<img") && !html.includes("<script"), html);
  assert.ok(html.includes("&lt;img"), html);
});

test("buildICS strips carriage returns so a message cannot inject ICS properties", () => {
  const ev = hostile({ source_sentence: "ok\r\nBEGIN:VEVENT\r\nSUMMARY:pwned", author: "A" });
  const ics = buildICS([ev]);
  assert.equal(ics.split("\r\n").filter(l => l === "BEGIN:VEVENT").length, 1, ics);
  assert.equal(ics.split("\r\n").filter(l => l.startsWith("SUMMARY:pwned")).length, 0, ics);
  assert.ok(!ics.includes("\rBEGIN:VEVENT") && !/\r(?!\n)/.test(ics), ics);
});

/* ---------- Bouton « Corriger » : le formulaire reste ouvert après render() (PR #14) ---------- */

test("the edit form stays open when the card is re-rendered with its id as editingId", () => {
  const html = renderPendingCards([hostile({ id: "e1" })], [], TODAY, "e1");
  assert.ok(html.includes('<div class="edit">'), html);
  assert.ok(!html.includes('<div class="edit" hidden>'), html);
});

test("only the card being corrected shows its edit form", () => {
  const html = renderPendingCards([hostile({ id: "a" }), hostile({ id: "b" })], [], TODAY, "b");
  assert.equal((html.match(/<div class="edit" hidden>/g) || []).length, 1, html);
  assert.equal((html.match(/<div class="edit">/g) || []).length, 1, html);
});

test("the edit form is hidden by default (no editingId)", () => {
  const html = renderPendingCards([hostile({ id: "a" })], [], TODAY);
  assert.ok(html.includes('<div class="edit" hidden>'), html);
});


/* ---------- Validation stricte du schéma IA ---------- */

test("validateAiEvent rejects non-string time values", () => {
  const text = "Contrôle de physique lundi 28 à 10h";
  const candidate = {
    title: "Contrôle de physique",
    date: "2026-12-28",
    time: new String("10:00"),
    place: null,
    subject: "Physique",
    source_sentence: text,
    confidence: "high",
  };
  assert.equal(validateAiEvent(candidate, text), null);
  assert.ok(validateAiEvent({ ...candidate, time: "10:00" }, text));
});


/* ---------- English interface ---------- */

test("dates are formatted in English regardless of the machine locale", () => {
  assert.equal(fmtDate("2026-12-25"), "Friday, December 25, 2026");
});

test("pending cards use English action labels and all-day wording", () => {
  const html = renderPendingCards([hostile({ type: "cancellation", time: null, resolution: "Extracted by AI — please review" })], [], TODAY);
  assert.match(html, />Cancellation</);
  assert.match(html, /Title <input/);
  assert.match(html, /Time <input/);
  assert.match(html, />Confirm</);
  assert.match(html, />Edit</);
  assert.match(html, />Dismiss</);
  assert.match(html, /All day/);
  assert.match(html, /Extracted by AI/);
});

test("calendar empty state and event details are in English", () => {
  assert.match(renderCalendar([]), /No confirmed events yet/);
  const html = renderCalendar([hostile({ title: "Maths class", time: "10:00", type: "cancellation" })]);
  assert.match(html, /10:00 — Cancelled: Maths class/);
});


test("local fallback recognizes English relative dates, month-first dates, and 12-hour times", () => {
  const [relative] = extractEvents("[12/18, 19:45] Alex: Maths test next Monday at 10:30 am in room B12");
  assert.equal(relative.date, "2026-12-28");
  assert.equal(relative.time, "10:30");
  assert.equal(relative.place, "Room B12");

  const [explicit] = extractEvents("[12/18, 19:45] Alex: Biology exam on January 7 at 2 pm");
  assert.equal(explicit.date, "2027-01-07");
  assert.equal(explicit.time, "14:00");
});


test("the built-in demo is in English and its date correction is applied", () => {
  assert.match(DEMO_MESSAGES, /Good evening everyone/);
  const events = extractEvents(DEMO_MESSAGES);
  assert.equal(events.length, 5);
  const algebra = events.find(event => event.title === "Algebra test");
  assert.ok(algebra);
  assert.equal(algebra.date, "2026-12-28");
  assert.equal(events.find(event => event.title === "Algorithms assignment").date, "2026-12-25");
});
