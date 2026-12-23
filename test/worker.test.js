"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function loadWorker() {
  const workerPath = path.resolve(__dirname, "../worker/classsignal-ai-proxy.js");
  const helperUrl = pathToFileURL(path.resolve(__dirname, "../worker/message-parser.mjs")).href;
  const source = await readFile(workerPath, "utf8");
  const moduleSource = source.replace('"./message-parser.mjs"', JSON.stringify(helperUrl));
  assert.notEqual(moduleSource, source, "Worker helper import should be rewritten for the test loader");
  return import("data:text/javascript;base64," + Buffer.from(moduleSource).toString("base64"));
}

function isoAfterDays(isoDate, days) {
  return new Date(Date.parse(isoDate + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}

function whatsappHeader(isoDate) {
  const [year, month, day] = isoDate.split("-");
  return "[" + month + "/" + day + ", 09:00]";
}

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



test("Worker sends each WhatsApp announcement separately with its own timestamp context", async () => {
  const { default: worker } = await loadWorker();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Conakry" }).format(new Date());
  const tomorrow = isoAfterDays(today, 1);
  const messages = [
    whatsappHeader(today) + " Délégué: Contrôle demain à 10h",
    whatsappHeader(tomorrow) + " Sara: TP à rendre vendredi",
  ].join("\n");
  const originalFetch = globalThis.fetch;
  const prompts = [];
  const messagePayloads = [];

  globalThis.fetch = async (_url, options) => {
    const requestBody = JSON.parse(options.body);
    prompts.push(requestBody.messages[0].content);
    messagePayloads.push(requestBody.messages[1].content);
    const body = requestBody.messages[1].content;
    const source = body.replace(/^\[[^\]]+\]\s*[^:]+:\s*/, "");
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ events: [{
        title: "Événement extrait",
        date: today,
        time: "10:00",
        place: null,
        subject: null,
        source_sentence: source,
        confidence: "high",
      }] }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    const response = await worker.fetch(new Request("https://classsignal.test/", {
      method: "POST",
      headers: { Origin: "https://sudomarc.github.io", "Content-Type": "application/json" },
      body: JSON.stringify({ text: messages }),
    }), { NVIDIA_API_KEY: "test-key" });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(messagePayloads.length, 2);
    assert.equal(result.events.length, 2);
    assert.match(prompts[0], new RegExp("Date de publication du message : " + today));
    assert.match(prompts[1], new RegExp("Date de publication du message : " + tomorrow));
    assert.ok(messagePayloads[0].includes("Contrôle demain"));
    assert.ok(messagePayloads[1].includes("TP à rendre vendredi"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Worker rejects oversized and over-limit batches instead of dropping messages", async () => {
  const { default: worker } = await loadWorker();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  };

  const request = text => new Request("https://classsignal.test/", {
    method: "POST",
    headers: { Origin: "https://sudomarc.github.io", "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

  try {
    const large = await worker.fetch(request("x".repeat(8001)), { NVIDIA_API_KEY: "test-key" });
    assert.equal(large.status, 413);

    const tooMany = Array.from({ length: 13 }, (_, i) =>
      "[12/" + String(i + 1).padStart(2, "0") + ", 09:00] Auteur: annonce " + i
    ).join("\n");
    const batch = await worker.fetch(request(tooMany), { NVIDIA_API_KEY: "test-key" });
    assert.equal(batch.status, 413);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
