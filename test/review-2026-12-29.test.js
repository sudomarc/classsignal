"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseMessages, extractEvents, extractEventsAI, validateAiEvent, verifyEvent, buildICS } = require("../app.js");

// Review 3 cycles 2026-12-29 — annonces 100 % fictives.
const DEC_29 = new Date(2026, 11, 29);

test("an impossible explicit date creates no event instead of rolling into March", () => {
  assert.deepEqual(extractEvents("[12/22, 19:42] X: Contrôle de physique le 31 février à 10h", DEC_29), []);
  assert.deepEqual(extractEvents("[12/22, 19:42] X: Contrôle de physique lundi 32 à 10h", DEC_29), []);
});

test("an impossible time is dropped, not exported as 25:30", () => {
  const [ev] = extractEvents("[12/22, 19:42] X: Contrôle de physique lundi 28 à 25h30", DEC_29);
  assert.equal(ev.time, null);
  assert.ok(!buildICS([{ ...ev, author: "X" }]).includes("T253000"));
});

test("yearless headers resolve near today, not in a hardcoded year", () => {
  const [jan] = parseMessages("[01/05, 09:00] X: Physics test tomorrow at 10am", new Date(2027, 0, 5));
  assert.equal(jan.date.getFullYear(), 2027);
  const [dec] = parseMessages("[12/22, 19:42] X: Physics test tomorrow at 10am", new Date(2027, 0, 2));
  assert.equal(dec.date.getFullYear(), 2026);
  const [explicit] = parseMessages("[12/22/2024, 19:42] X: Physics test tomorrow", DEC_29);
  assert.equal(explicit.date.getFullYear(), 2024);
});

test("an invalid header does not roll over into another month", () => {
  const msgs = parseMessages("[02/30, 10:00] X: Physics test tomorrow", DEC_29);
  assert.equal(msgs.length, 1);
  assert.notEqual(msgs[0].date.getMonth(), 2); // pas le 2 mars inventé
});

test("a correction moves the event whose date it replaces, not the first of the subject", () => {
  const events = extractEvents([
    "[12/22, 19:42] X: Algebra test Monday 4 at 10am",
    "[12/22, 20:00] X: Algebra test Monday 11 at 10am",
    "[12/23, 09:00] X: Correction: the algebra test is Monday 28, not Monday 11",
  ].join("\n"), DEC_29);
  assert.deepEqual(events.map(e => e.date), ["2027-01-04", "2026-12-28"]);
});

test("identical pending candidates flag each other as duplicates", () => {
  const p1 = { id: "p1", title: "Algebra test", date: "2026-12-28", time: "10:00", confidence: "high", type: "event" };
  const p2 = { ...p1, id: "p2" };
  assert.ok(verifyEvent(p2, [], [p1, p2], new Date(2026, 11, 23)).some(f => f.kind === "duplicate"));
});

test("a cancellation of a confirmed event is neither duplicate nor conflict", () => {
  const conf = [{ id: "a", title: "Physics class", date: "2026-12-24", time: "10:00", confidence: "high", type: "event" }];
  const canc = { id: "b", title: "Physics class", date: "2026-12-24", time: "10:00", confidence: "high", type: "cancellation" };
  assert.deepEqual(verifyEvent(canc, conf, [], new Date(2026, 11, 23)).map(f => f.kind), []);
});

test("AI events with unbounded place/subject or absurd year are rejected", () => {
  const txt = "[12/22, 19:42] X: Physics test Monday 28 at 10am";
  const base = { title: "Physics test", date: "2026-12-28", time: "10:00", place: null, subject: null,
    source_sentence: "Physics test Monday 28 at 10am", confidence: "high" };
  assert.ok(validateAiEvent(base, txt));
  assert.equal(validateAiEvent({ ...base, place: "P".repeat(100000) }, txt), null);
  assert.equal(validateAiEvent({ ...base, subject: "S".repeat(100000) }, txt), null);
  assert.equal(validateAiEvent({ ...base, date: "9999-01-01" }, txt), null);
});

test("duplicate AI events collapse to one card and empty text never calls the endpoint", async () => {
  const txt = "[12/22, 19:42] X: Physics test Monday 28 at 10am";
  const ev = { title: "Physics test", date: "2026-12-28", time: "10:00", place: null, subject: null,
    source_sentence: "Physics test Monday 28 at 10am", confidence: "high" };
  const res = await extractEventsAI(txt, { endpoint: "https://proxy.test/x",
    fetchImpl: async () => ({ ok: true, json: async () => ({ events: [ev, ev, ev] }) }) });
  assert.equal(res.events.length, 1);
  let called = 0;
  const empty = await extractEventsAI("   ", { endpoint: "https://proxy.test/x",
    fetchImpl: async () => { called++; return { ok: true, json: async () => ({ events: [] }) }; } });
  assert.equal(called, 0);
  assert.deepEqual(empty.events, []);
});

test("ICS UIDs differ across separate exports of the same day and are stable on re-export", () => {
  const e1 = { title: "Algebra test", date: "2027-01-04", time: "10:00", author: "X", source_sentence: "s1", type: "event" };
  const e2 = { title: "Physics test", date: "2027-01-04", time: "14:00", author: "Y", source_sentence: "s2", type: "event" };
  const uid = ics => ics.match(/UID:[^\r]+/)[0];
  assert.notEqual(uid(buildICS([e1])), uid(buildICS([e2])));
  assert.equal(uid(buildICS([e1])), uid(buildICS([e1])));
});

test("the Worker bounds its AI provider call with a timeout signal", async () => {
  const { readFile } = require("node:fs/promises");
  const path = require("node:path");
  const { pathToFileURL } = require("node:url");
  const source = await readFile(path.resolve(__dirname, "../worker/classsignal-ai-proxy.js"), "utf8");
  const helperUrl = pathToFileURL(path.resolve(__dirname, "../worker/message-parser.mjs")).href;
  const worker = (await import("data:text/javascript;base64," +
    Buffer.from(source.replace('"./message-parser.mjs"', JSON.stringify(helperUrl))).toString("base64"))).default;
  const originalFetch = globalThis.fetch;
  let seenSignal = null;
  globalThis.fetch = async (_url, options) => {
    seenSignal = options.signal;
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"events":[]}' } }] }) };
  };
  try {
    await worker.fetch(new Request("https://classsignal.test/", {
      method: "POST",
      headers: { Origin: "https://sudomarc.github.io", "Content-Type": "application/json" },
      body: JSON.stringify({ text: "[12/22, 19:42] X: Physics test Monday 28 at 10am" }),
    }), { NVIDIA_API_KEY: "test-key" });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.ok(seenSignal instanceof AbortSignal);
});
