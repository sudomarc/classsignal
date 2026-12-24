"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { buildICS } = require("../app.js");

const APP = path.join(__dirname, "..", "app.js");
const ev = over => ({ id: "e", title: "Contrôle d'algèbre", date: "2027-01-07", time: "10:00", type: "event",
  place: null, author: "Délégué", source_sentence: "Évaluation d'anglais le jeudi 7 janvier", ...over });

const unfold = s => s.replace(/\r\n[ \t]/g, "");
const events = ics => {
  const u = unfold(ics).split("\r\n");
  const blocks = []; let cur = null;
  for (const l of u) {
    if (l === "BEGIN:VEVENT") cur = [];
    else if (l === "END:VEVENT") { blocks.push(cur); cur = null; }
    else if (cur) cur.push(l);
  }
  return blocks;
};

/* ---------- Fuseau Africa/Conakry ---------- */

test("the calendar declares a VTIMEZONE for Africa/Conakry", () => {
  const ics = buildICS([ev()]);
  assert.ok(unfold(ics).includes("BEGIN:VTIMEZONE\r\nTZID:Africa/Conakry\r\n"), ics);
  assert.ok(unfold(ics).includes("TZOFFSETTO:+0000"), ics);
});

test("timed events are written in Africa/Conakry time, not as floating times", () => {
  const [e] = events(buildICS([ev()]));
  assert.ok(e.includes("DTSTART;TZID=Africa/Conakry:20270107T100000"), e);
  assert.ok(e.includes("DTEND;TZID=Africa/Conakry:20270107T110000"), e);
});

test("an event at 23:59 ends the next day at 00:59 (date rollover)", () => {
  const [e] = events(buildICS([ev({ time: "23:59", date: "2026-12-25" })]));
  assert.ok(e.includes("DTSTART;TZID=Africa/Conakry:20261225T235900"), e);
  assert.ok(e.includes("DTEND;TZID=Africa/Conakry:20261226T005900"), e);
});

test("an all-day event stays a date with no timezone", () => {
  const [e] = events(buildICS([ev({ time: null })]));
  assert.ok(e.includes("DTSTART;VALUE=DATE:20270107"), e);
  assert.ok(!e.some(l => l.includes("TZID")), e);
});

test("the exported times do not depend on the machine timezone", () => {
  const input = JSON.stringify([ev({ time: "23:59", date: "2026-12-25" }), ev({ time: null, id: "f" })]);
  const run = TZ => execFileSync(process.execPath,
    ["-e", "const a=require(process.argv[1]);process.stdout.write(a.buildICS(JSON.parse(process.argv[2])))", APP, input],
    { env: { ...process.env, TZ } }).toString().replace(/DTSTAMP:.*\r\n/g, "");
  const utc = run("UTC");
  assert.equal(run("Asia/Tokyo"), utc);
  assert.equal(run("America/New_York"), utc);
});

/* ---------- Rappel adapté ---------- */

test("a morning event (10:00) gets a reminder at 06:00 on the day", () => {
  const [e] = events(buildICS([ev({ time: "10:00" })]));
  assert.ok(e.includes("TRIGGER;VALUE=DATE-TIME:20270107T060000Z"), e);
  assert.ok(e.includes("ACTION:DISPLAY"), e);
});

test("an afternoon event gets a reminder one hour before", () => {
  const [e] = events(buildICS([ev({ time: "14:00" })]));
  assert.ok(e.includes("TRIGGER:-PT1H"), e);
});

test("an all-day event gets no reminder", () => {
  const [e] = events(buildICS([ev({ time: null })]));
  assert.ok(!e.some(l => l.startsWith("BEGIN:VALARM")), e);
});

/* ---------- Format RFC 5545 ---------- */

test("every physical line is at most 75 octets", () => {
  const long = "WhatsApp source (Délégué): “" + "very long message ".repeat(20) + "”";
  const ics = buildICS([ev({ source_sentence: long })]);
  for (const line of ics.split("\r\n")) {
    assert.ok(new TextEncoder().encode(line).length <= 75, line);
  }
});

test("folded description unfolds back to the exact source sentence", () => {
  const sentence = "Évaluation d'anglais, 40 minutes; tout ce qu'on a vu depuis le début, à l'amphi";
  const [e] = events(buildICS([ev({ source_sentence: sentence })]));
  const desc = e.find(l => l.startsWith("DESCRIPTION:"));
  assert.equal(desc, "DESCRIPTION:WhatsApp source (Délégué): “" +
    sentence.replace(/[,;]/g, m => "\\" + m) + "”");
});

test("each event has a unique UID", () => {
  const ics = buildICS([ev({ id: "a" }), ev({ id: "b", time: "14:00" }), ev({ id: "c", time: null })]);
  const uids = unfold(ics).split("\r\n").filter(l => l.startsWith("UID:"));
  assert.equal(new Set(uids).size, 3, uids.join("\n"));
});
