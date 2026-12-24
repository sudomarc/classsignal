"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DEMO_MESSAGES, extractEvents, verifyEvent, parseMessages } = require("../app.js");

// Date du jour de référence pour la démo publique : mardi 22 décembre 2026.
const TODAY = new Date(2026, 11, 22);
const demoEvents = () => extractEvents(DEMO_MESSAGES);
const flagsOf = (ev, all) => verifyEvent(ev, [], all.filter(x => x !== ev), TODAY).map(f => f.kind);

test("the demo has 6 messages, all dated on or after today", () => {
  const msgs = parseMessages(DEMO_MESSAGES);
  assert.equal(msgs.length, 6);
  for (const m of msgs) assert.ok(m.date >= new Date(2026, 11, 22), m.date);
});

test("the demo shows a correction that moves the algebra test to Monday 28 December", () => {
  const algebra = demoEvents().find(e => e.title === "Algebra test");
  assert.ok(algebra, "contrôle d'algèbre détecté");
  assert.equal(algebra.date, "2026-12-28");
  assert.ok(algebra.correction, "correction détectée");
});

test("the demo shows a real time conflict (same slot, different events)", () => {
  const events = demoEvents();
  const algebra = events.find(e => e.title === "Algebra test");
  const maths = events.find(e => e.title === "Maths class");
  assert.ok(maths, "cours de maths détecté");
  assert.equal(maths.date, algebra.date);
  assert.equal(maths.time, algebra.time);
  assert.ok(flagsOf(maths, events).includes("conflict"));
  assert.ok(flagsOf(algebra, events).includes("conflict"));
});

test("no demo event is flagged as past relative to the demo date", () => {
  for (const ev of demoEvents()) assert.ok(!flagsOf(ev, demoEvents()).includes("past"), ev.title);
});

test("the demo contains a cancellation", () => {
  assert.ok(demoEvents().some(e => e.type === "cancellation"));
});
