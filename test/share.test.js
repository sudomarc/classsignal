"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildShareText, extractEvents, DEMO_MESSAGES } = require("../app.js");

const event = (over = {}) => ({
  id: "e1",
  title: "Algebra test",
  date: "2026-12-28",
  time: "10:00",
  place: "Room A2",
  type: "event",
  source_sentence: "algebra test Monday 28 at 10am in room A2",
  author: "Class rep",
  ...over,
});

test("buildShareText returns an empty string when no event is confirmed", () => {
  assert.equal(buildShareText([]), "");
  assert.equal(buildShareText(null), "");
});

test("buildShareText includes what, when, where and the exact source sentence", () => {
  const text = buildShareText([event()]);
  assert.match(text, /ClassSignal — confirmed class calendar/);
  assert.ok(text.includes("• Algebra test — Monday, December 28, 2026 at 10:00 — Place: Room A2"), text);
  assert.ok(text.includes("Source (Class rep): “algebra test Monday 28 at 10am in room A2”"), text);
});

test("buildShareText sorts events by date and time", () => {
  const text = buildShareText([
    event({ id: "later", title: "English exam", date: "2027-01-07", time: null, source_sentence: "English exam Thursday, January 7" }),
    event({ id: "first", title: "Algorithms assignment", date: "2026-12-25", time: "23:59", source_sentence: "Submit the algorithms assignment by Friday 11:59 pm" }),
  ]);
  assert.ok(text.indexOf("Algorithms assignment") < text.indexOf("English exam"), text);
});

test("buildShareText handles all-day events, missing places and cancellations", () => {
  const text = buildShareText([
    event({
      title: "Physics class",
      date: "2026-12-24",
      time: null,
      place: null,
      type: "cancellation",
      source_sentence: "Tomorrow's physics class is cancelled because the teacher is away.",
      author: "Mamadou",
    }),
  ]);
  assert.ok(text.includes("Cancelled: Physics class — Thursday, December 24, 2026 — all day — Place: not specified"), text);
  assert.ok(text.includes("Source (Mamadou): “Tomorrow's physics class is cancelled because the teacher is away.”"), text);
});

test("buildShareText includes the correction source for corrected events", () => {
  const events = extractEvents(DEMO_MESSAGES);
  const algebra = events.find(ev => ev.title === "Algebra test");
  assert.ok(algebra && algebra.correction, "demo should include the corrected algebra test");
  const text = buildShareText([algebra]);
  assert.ok(text.includes(algebra.source_sentence), text);
  assert.ok(text.includes(algebra.correction.source_sentence), text);
  assert.match(text, /Correction \(Class rep\): “Correction: the algebra test is Monday 28, not Monday 4/);
});

test("the page exposes the share textarea and copy button in the calendar panel", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /<div id="share-box" hidden>/);
  assert.match(html, /<textarea id="share-text"[^>]*readonly/);
  assert.match(html, /<button id="share-btn"[^>]*>Copy share text<\/button>/);
  assert.match(html, /<p id="share-status"[^>]*role="status"/);
});

test("share text stays plain text when it contains hostile HTML", () => {
  const payload = `<img src=x onerror="alert(1)">`;
  const text = buildShareText([event({ source_sentence: payload })]);
  assert.ok(text.includes(payload));
});
