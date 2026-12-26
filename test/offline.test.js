"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { STORAGE_KEY, loadConfirmed, saveConfirmed } = require("../app.js");

const root = path.join(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");
const exists = rel => fs.existsSync(path.join(root, rel));

const event = (over = {}) => ({
  id: "e1",
  title: "Algebra test",
  date: "2026-12-28",
  time: "10:00",
  source_sentence: "algebra test Monday 28 at 10am",
  ...over,
});

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: key => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
  };
}

/* ---------- Persistance locale des événements confirmés ---------- */

test("saveConfirmed then loadConfirmed round-trips confirmed events", () => {
  const storage = fakeStorage();
  const events = [event(), event({ id: "e2", title: "Maths class" })];
  assert.equal(saveConfirmed(storage, events), true);
  assert.ok(storage.data[STORAGE_KEY]);
  assert.deepEqual(loadConfirmed(storage), events);
});

test("loadConfirmed returns an empty list with no storage or no saved data", () => {
  assert.deepEqual(loadConfirmed(null), []);
  assert.deepEqual(loadConfirmed(fakeStorage()), []);
});

test("loadConfirmed ignores corrupted, non-array or partially invalid saved data", () => {
  assert.deepEqual(loadConfirmed(fakeStorage({ [STORAGE_KEY]: "{not json" })), []);
  assert.deepEqual(loadConfirmed(fakeStorage({ [STORAGE_KEY]: JSON.stringify({ id: "e1" }) })), []);
  const saved = [
    event(),
    { id: "bad-date", title: "Broken", date: "28/12/2026", source_sentence: "x" },
    { id: "no-source", title: "Broken", date: "2026-12-28" },
    null,
  ];
  assert.deepEqual(loadConfirmed(fakeStorage({ [STORAGE_KEY]: JSON.stringify(saved) })), [event()]);
});

test("storage failures (quota, private mode) never crash the app", () => {
  const throwing = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
  };
  assert.deepEqual(loadConfirmed(throwing), []);
  assert.equal(saveConfirmed(throwing, [event()]), false);
  assert.equal(saveConfirmed(null, [event()]), false);
});

/* ---------- Manifest et icônes ---------- */

test("manifest.webmanifest is valid and declares standalone install with required icons", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "ClassSignal — Class calendar");
  assert.equal(manifest.short_name, "ClassSignal");
  assert.equal(manifest.start_url, "./index.html");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  const icons = manifest.icons || [];
  const has = (sizes, purpose) => icons.some(i => i.sizes === sizes && i.purpose === purpose && i.type === "image/png");
  assert.ok(has("192x192", "any"), "192x192 any icon");
  assert.ok(has("512x512", "any"), "512x512 any icon");
  assert.ok(has("512x512", "maskable"), "512x512 maskable icon");
  icons.forEach(icon => assert.ok(exists(icon.src), `icon file exists: ${icon.src}`));
});

test("PNG icons have the dimensions declared in the manifest", () => {
  for (const [file, size] of [
    ["assets/icon-192.png", 192],
    ["assets/icon-512.png", 512],
    ["assets/icon-512-maskable.png", 512],
    ["assets/apple-touch-icon.png", 180],
  ]) {
    const buf = fs.readFileSync(path.join(root, file));
    assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${file} PNG signature`);
    assert.equal(buf.readUInt32BE(16), size, `${file} width`);
    assert.equal(buf.readUInt32BE(20), size, `${file} height`);
  }
});

/* ---------- Service worker et page ---------- */

test("sw.js caches every app shell file and handles install, activate and fetch", () => {
  const sw = read("sw.js");
  assert.match(sw, /addEventListener\("install"/);
  assert.match(sw, /addEventListener\("activate"/);
  assert.match(sw, /addEventListener\("fetch"/);
  assert.match(sw, /caches\.open\(CACHE_NAME\)/);
  for (const file of ["index.html", "styles.css", "app.js", "manifest.webmanifest",
    "assets/icon-192.png", "assets/icon-512.png", "assets/icon-512-maskable.png"]) {
    assert.ok(sw.includes(`./${file}`), `sw.js precaches ${file}`);
    assert.ok(exists(file), `precached file exists: ${file}`);
  }
  assert.match(sw, /req\.mode === "navigate"/);
  assert.match(sw, /caches\.match\(INDEX_URL\)/);
});

test("index.html links the manifest, theme color and icons", () => {
  const html = read("index.html");
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(html, /<meta name="theme-color" content="#14532d">/);
  assert.match(html, /<link rel="apple-touch-icon" href="assets\/apple-touch-icon\.png">/);
});

test("app.js registers the service worker and loads confirmed events from localStorage", () => {
  const app = read("app.js");
  assert.match(app, /navigator\.serviceWorker\.register\("\.\/sw\.js"\)/);
  assert.match(app, /loadConfirmed\(storage\)/);
  assert.match(app, /saveConfirmed\(storage, confirmed\)/);
});

test("the calendar shows an offline notice when the browser has no connection", () => {
  const html = read("index.html");
  const app = read("app.js");
  assert.match(html, /<p id="offline-note"[^>]*role="status"[^>]*hidden>/);
  assert.match(app, /note\.hidden = navigator\.onLine !== false/);
  assert.match(app, /addEventListener\("online", updateOnlineStatus\)/);
  assert.match(app, /addEventListener\("offline", updateOnlineStatus\)/);
});

test("manual GitHub Pages workflow ships the manifest and service worker", () => {
  const workflow = read(".github/workflows/deploy-pages.yml");
  assert.match(workflow, /cp index\.html styles\.css app\.js manifest\.webmanifest sw\.js _site\//);
});
