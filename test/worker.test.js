"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");

test("splits the documented [MM/DD, HH:mm] WhatsApp message format", async () => {
  const { splitMessages } = await import("../worker/message-parser.mjs");
  const input = [
    "[12/22, 19:42] Délégué: Contrôle demain à 10h",
    "[12/22, 19:45] Sara: TP à rendre vendredi",
    "[12/23, 08:10] Délégué: Évaluation jeudi 7 janvier",
  ].join("\n");
  const messages = splitMessages(input);
  assert.equal(messages.length, 3);
  assert.match(messages[0], /^\[12\/22, 19:42\]/);
  assert.match(messages[2], /^\[12\/23, 08:10\]/);
});

test("keeps continuation lines attached to their WhatsApp message", async () => {
  const { splitMessages } = await import("../worker/message-parser.mjs");
  const messages = splitMessages(
    "[12/22, 19:42] Délégué: Contrôle demain\nà 10h en salle A2\n[12/22, 19:45] Sara: TP vendredi"
  );
  assert.equal(messages.length, 2);
  assert.ok(messages[0].includes("à 10h en salle A2"));
});

test("resolves yearless timestamps to the closest valid date across New Year", async () => {
  const { messageDateFromHeader } = await import("../worker/message-parser.mjs");
  assert.equal(messageDateFromHeader("[12/22, 19:42] Délégué: demain", "2027-01-02"), "2026-12-22");
  assert.equal(messageDateFromHeader("[01/02, 19:42] Délégué: demain", "2026-12-23"), "2027-01-02");
  assert.equal(messageDateFromHeader("[12/24, 21:30] Mamadou: demain", "2026-12-23"), "2026-12-24");
});

test("uses an explicit timestamp year when present", async () => {
  const { messageDateFromHeader } = await import("../worker/message-parser.mjs");
  assert.equal(messageDateFromHeader("[12/22/2024, 19:42] Délégué: demain", "2026-12-23"), "2024-12-22");
  assert.equal(messageDateFromHeader("[12/22/26, 19:42] Délégué: demain", "2026-12-23"), "2026-12-22");
});

test("falls back to the current Conakry date only when no message timestamp exists", async () => {
  const { messageDateFromHeader, buildMessagePrompt } = await import("../worker/message-parser.mjs");
  assert.equal(messageDateFromHeader("Annonce sans horodatage", "2026-12-23"), null);
  assert.match(buildMessagePrompt("Annonce sans horodatage", "2026-12-23"), /Date de publication du message : 2026-12-23/);
});

test("the AI prompt uses the message timestamp, not the current date, for relative dates", async () => {
  const { buildMessagePrompt } = await import("../worker/message-parser.mjs");
  const prompt = buildMessagePrompt("[12/22, 19:42] Délégué: contrôle demain", "2026-12-23");
  assert.match(prompt, /Date de publication du message : 2026-12-22/);
  assert.match(prompt, /jamais par rapport à la date actuelle/);
  assert.match(prompt, /prochaine occurrence strictement après le message/);
  assert.match(prompt, /confidence = medium/);
});
