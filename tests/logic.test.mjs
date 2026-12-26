import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SCALE, OUTCOMES, labelFor, rollD6, randomIndex, lisbonParts, makeRoll, toggleOutcome,
  emptyState, addList, renameList, deleteList, addItems, editItem, deleteItem, parseBulkItems,
  allItems, pickFromList, pickFromAll, normalizeState,
} from "../logic.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("exact 1-6 scale mapping", () => {
  assert.deepEqual({ ...SCALE }, {
    1: "absolutely not",
    2: "no",
    3: "no but close",
    4: "yes but barely",
    5: "yes",
    6: "absolutely",
  });
  for (let i = 1; i <= 6; i++) assert.equal(labelFor(i), SCALE[i]);
  for (const bad of [0, 7, 2.5, "3", null]) assert.throws(() => labelFor(bad));
});

test("rollD6 stays in 1-6 and is roughly uniform", () => {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const N = 60000;
  for (let i = 0; i < N; i++) {
    const r = rollD6();
    assert.ok(Number.isInteger(r) && r >= 1 && r <= 6, "out of range: " + r);
    counts[r]++;
  }
  for (let i = 1; i <= 6; i++) {
    const share = counts[i] / N;
    assert.ok(Math.abs(share - 1 / 6) < 0.015, "face " + i + " share " + share);
  }
});

test("rollD6 rejects values in the biased tail", () => {
  const limit = Math.floor(0x100000000 / 6) * 6;
  const seq = [limit, 0xffffffff, 0, 7, 8];
  let k = 0;
  const fake = { getRandomValues(buf) { buf[0] = seq[k++]; return buf; } };
  assert.equal(rollD6(fake), 1); // 0 -> 1
  assert.equal(k, 3); // two tail values skipped
  assert.equal(rollD6(fake), 2); // 7 -> 2
  assert.equal(rollD6(fake), 3); // 8 -> 3
});

test("randomIndex covers range", () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const x = randomIndex(5);
    assert.ok(x >= 0 && x < 5);
    seen.add(x);
  }
  assert.equal(seen.size, 5);
  assert.throws(() => randomIndex(0));
});

test("Europe/Lisbon timestamp formatting", () => {
  // Winter: Lisbon is UTC+0
  assert.deepEqual(lisbonParts(new Date("2026-12-26T00:19:05Z")), { lisbonDate: "2026-12-26", lisbonTime: "00:19:05" });
  // Summer: Lisbon is UTC+1, so 23:30Z is 00:30 next day
  assert.deepEqual(lisbonParts(new Date("2026-07-01T23:30:00Z")), { lisbonDate: "2026-07-02", lisbonTime: "00:30:00" });
  // Just before midnight UTC in winter stays same day, 23:59:59
  assert.deepEqual(lisbonParts(new Date("2026-01-15T23:59:59Z")), { lisbonDate: "2026-01-15", lisbonTime: "23:59:59" });
});

test("makeRoll logs all fields", () => {
  const now = new Date("2026-12-26T00:19:05Z");
  const r = makeRoll("  Should I start the block?  ", 4, now, "id-1");
  assert.deepEqual(r, {
    id: "id-1",
    question: "Should I start the block?",
    roll: 4,
    label: "yes but barely",
    timestampIso: "2026-12-26T00:19:05.000Z",
    lisbonTime: "00:19:05",
    lisbonDate: "2026-12-26",
    outcome: null,
  });
});

test("outcome tagging toggles and validates", () => {
  assert.deepEqual([...OUTCOMES], ["followed", "rerolled", "negotiated"]);
  const r = makeRoll("q", 5);
  const a = toggleOutcome(r, "followed");
  assert.equal(a.outcome, "followed");
  assert.equal(r.outcome, null); // original untouched
  const b = toggleOutcome(a, "negotiated");
  assert.equal(b.outcome, "negotiated");
  const c = toggleOutcome(b, "negotiated");
  assert.equal(c.outcome, null);
  assert.throws(() => toggleOutcome(r, "maybe"));
});

function sampleLists() {
  let s = emptyState();
  s = addList(s, "Alpha", "L1");
  s = addList(s, "Beta", "L2");
  s = addList(s, "Empty", "L3");
  s = addItems(s, "L1", ["a1", "a2"], (() => { let n = 0; return () => "a" + ++n; })());
  s = addItems(s, "L2", "b1", () => "b1");
  return s;
}

test("list CRUD", () => {
  let s = sampleLists();
  assert.equal(s.lists.length, 3);
  s = renameList(s, "L1", "Alpha renamed");
  assert.equal(s.lists[0].name, "Alpha renamed");
  s = renameList(s, "L1", "   ");
  assert.equal(s.lists[0].name, "Alpha renamed");
  s = editItem(s, "L1", "a1", "a1 edited");
  assert.equal(s.lists[0].items[0].text, "a1 edited");
  s = deleteItem(s, "L1", "a2");
  assert.deepEqual(s.lists[0].items.map((i) => i.text), ["a1 edited"]);
  s = deleteList(s, "L3");
  assert.deepEqual(s.lists.map((l) => l.id), ["L1", "L2"]);
  s = addList(s, "  ");
  assert.equal(s.lists.length, 2);
});

test("bulk add parses one item per line", () => {
  assert.deepEqual(parseBulkItems("one\n\n  two  \r\n- three\n* four\n"), ["one", "two", "three", "four"]);
  let s = addList(emptyState(), "X", "X");
  s = addItems(s, "X", parseBulkItems("p\nq"));
  assert.deepEqual(s.lists[0].items.map((i) => i.text), ["p", "q"]);
});

test("single-list pick", () => {
  const s = sampleLists();
  for (let i = 0; i < 200; i++) {
    const p = pickFromList(s.lists, "L1");
    assert.equal(p.listId, "L1");
    assert.ok(["a1", "a2"].includes(p.itemId));
  }
  assert.equal(pickFromList(s.lists, "L3"), null);
  assert.equal(pickFromList(s.lists, "missing"), null);
  // single item list repeats itself
  assert.equal(pickFromList(s.lists, "L2", "b1").itemId, "b1");
  // no immediate repeat when >1 item
  for (let i = 0; i < 200; i++) assert.notEqual(pickFromList(s.lists, "L1", "a1").itemId, "a1");
});

test("all-lists pick is uniform across items and avoids immediate repeats", () => {
  const s = sampleLists();
  assert.equal(allItems(s.lists).length, 3);
  const counts = { a1: 0, a2: 0, b1: 0 };
  const N = 30000;
  for (let i = 0; i < N; i++) counts[pickFromAll(s.lists).itemId]++;
  for (const k of Object.keys(counts)) assert.ok(Math.abs(counts[k] / N - 1 / 3) < 0.02, k + " " + counts[k]);
  for (let i = 0; i < 300; i++) {
    const p = pickFromAll(s.lists, "b1");
    assert.notEqual(p.itemId, "b1");
    assert.equal(p.listName, "Alpha");
  }
  assert.equal(pickFromAll([]), null);
  assert.equal(pickFromAll([{ id: "E", name: "E", items: [] }]), null);
});

test("normalizeState drops bad rolls and keeps valid data", () => {
  const s = normalizeState({
    rolls: [{ id: "r", question: "q", roll: 6, timestampIso: "2026-07-01T23:30:00Z", outcome: "followed" }, { roll: 9 }],
    lists: [{ name: "L", items: ["x", { text: "y" }, ""] }],
  });
  assert.equal(s.rolls.length, 1);
  assert.equal(s.rolls[0].label, "absolutely");
  assert.equal(s.rolls[0].lisbonTime, "00:30:00");
  assert.equal(s.rolls[0].outcome, "followed");
  assert.deepEqual(s.lists[0].items.map((i) => i.text), ["x", "y"]);
  assert.deepEqual(normalizeState(null), emptyState());
});

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test("zero em-dashes across the project", () => {
  const bad = [];
  for (const f of walk(ROOT)) {
    if (/\.(png|jpg|ico)$/.test(f)) continue;
    const txt = readFileSync(f, "utf8");
    if (txt.includes(String.fromCharCode(0x2014)) || ["&" + "mdash;", "&" + "#8212;", "&" + "#x2014;"].some((e) => txt.toLowerCase().includes(e))) bad.push(f);
  }
  assert.deepEqual(bad, []);
});

test("no external CDN or network links in app files", () => {
  for (const f of ["index.html", "styles.css", "app.js", "logic.js", "sw.js", "manifest.webmanifest"]) {
    const txt = readFileSync(join(ROOT, f), "utf8");
    assert.ok(!/https?:\/\//i.test(txt.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "")), f + " has an external URL");
  }
});

// ---- M2: NP ----
// ---- NP (synthetic fixtures only) ----
import { NP_SEED } from "../np-seed.js";
import {
  romanToInt, intToRoman, stepRank, mergeNpEntries, computeNpStats, getUpDayHighlights,
  inferQuestionChains, analyzeUpDayPatterns, buildChartModel,
  exportMarkdown, validateImport, deleteLocalNpClose, askDiceQuestion,
  validateNpSeedImport, classifyImport, applyNpSeedImport, applyBackupImport,
  exportJsonPayload, npImportMessage, normalizeImportedNp,
} from "../logic.js";

// Synthetic NP history: 8 days with a gap between 2026-01-04 and 2026-01-07.
function fixtureEntries() {
  return [
    { date: "2026-01-01", verdict: "UP", rankBefore: null, rankAfter: "I", summary: "Finished work block", lever: "Start earlier", note: "" },
    { date: "2026-01-02", verdict: "UP", rankBefore: "I", rankAfter: "II", summary: "Two work blocks", lever: "", note: "" },
    { date: "2026-01-03", verdict: "HOLD", rankBefore: "II", rankAfter: "II", summary: "Steady day", lever: "", note: "" },
    { date: "2026-01-04", verdict: "DOWN", rankBefore: "II", rankAfter: "I", summary: "Distracted", lever: "", note: "" },
    { date: "2026-01-07", verdict: "UP", rankBefore: "I", rankAfter: "II", summary: "Back on track", lever: "", note: "" },
    { date: "2026-01-08", verdict: "UP", rankBefore: "II", rankAfter: "III", summary: "Finished work block", lever: "", note: "" },
    { date: "2026-01-09", verdict: "HOLD", rankBefore: "III", rankAfter: "III", summary: "Rest day", lever: "", note: "" },
    { date: "2026-01-10", verdict: "HOLD", rankBefore: "III", rankAfter: "III", summary: "Quiet day", lever: "", note: "" },
  ];
}
const FIXTURE_GAPS = [{ from: "2026-01-05", to: "2026-01-06", reason: "No closes recorded" }];
function fixtureSeedFile() {
  return { type: "np-history-seed", version: 1, sourceDate: "2026-01-11", currentRank: "III", entries: fixtureEntries(), gaps: FIXTURE_GAPS };
}

test("bundled NP shell is empty and neutral", () => {
  assert.deepEqual(NP_SEED, { sourceDate: null, currentRank: null, entries: [], gaps: [] });
});

test("empty NP state: no entries, no rank, empty chart", () => {
  const s = emptyState();
  assert.deepEqual(s.importedNp, { sourceDate: null, currentRank: null, entries: [], gaps: [] });
  const merged = mergeNpEntries(s.importedNp.entries, s.npCloses);
  assert.deepEqual(merged, []);
  const stats = computeNpStats(merged);
  assert.equal(stats.currentRank, null);
  assert.equal(stats.totalDays, 0);
  assert.deepEqual(buildChartModel(merged, []).points, []);
  assert.deepEqual(normalizeState(null), emptyState());
});

test("Roman numerals and rank stepping", () => {
  assert.equal(romanToInt("XII"), 12);
  assert.equal(romanToInt("IV"), 4);
  assert.equal(romanToInt("abc"), null);
  assert.equal(intToRoman(13), "XIII");
  assert.equal(stepRank("III", "UP"), "IV");
  assert.equal(stepRank("III", "HOLD"), "III");
  assert.equal(stepRank("III", "DOWN"), "II");
  assert.equal(stepRank("I", "DOWN"), "I");
});

test("importing an np-history-seed file keeps rolls, lists and local closes", () => {
  let st = emptyState();
  st.rolls = [makeRoll("Start the work block?", 5, new Date("2026-01-08T10:00:00Z"), "r1")];
  st = addList(st, "Chores", "L1");
  st = addItems(st, "L1", ["Wash dishes"], () => "i1");
  st.npCloses = [{ id: "c1", date: "2026-01-11", verdict: "UP", rankAfter: null, note: "Logged here" }];
  const before = structuredClone(st);

  const file = fixtureSeedFile();
  assert.equal(classifyImport(file), "np-seed");
  const check = validateNpSeedImport(file);
  assert.equal(check.ok, true);
  const next = applyNpSeedImport(st, check.seed);

  assert.deepEqual(st, before, "input state untouched");
  assert.deepEqual(next.rolls, before.rolls);
  assert.deepEqual(next.lists, before.lists);
  assert.deepEqual(next.npCloses, before.npCloses);
  assert.equal(next.importedNp.entries.length, 8);
  assert.equal(next.importedNp.gaps.length, 1);
  assert.equal(next.importedNp.currentRank, "III");
  assert.equal(npImportMessage(check.seed), "Imported 8 NP entries (rank III).");

  const merged = mergeNpEntries(next.importedNp.entries, next.npCloses);
  assert.equal(merged.length, 9);
  const last = merged[merged.length - 1];
  assert.equal(last.source, "local");
  assert.equal(last.rankBefore, "III");
  assert.equal(last.rankAfter, "IV");
  assert.equal(computeNpStats(merged).currentRank, "IV");

  // Survives a save/load round trip through localStorage JSON.
  const reloaded = normalizeState(JSON.parse(JSON.stringify(next)));
  assert.equal(reloaded.importedNp.entries.length, 8);
  assert.deepEqual(reloaded.importedNp.gaps, FIXTURE_GAPS);
  assert.equal(reloaded.rolls.length, 1);
});

test("full backup import restores everything including imported NP history", () => {
  let st = applyNpSeedImport(emptyState(), fixtureSeedFile());
  st.rolls = [makeRoll("Q?", 2, new Date("2026-01-02T10:00:00Z"), "r1")];
  const payload = JSON.parse(JSON.stringify(exportJsonPayload(st, new Date("2026-01-12T00:00:00Z"))));
  assert.equal(payload.app, "productivity-dice");
  assert.equal(payload.importedNp.entries.length, 8);
  assert.equal(classifyImport(payload), "backup");
  assert.equal(validateImport(payload).ok, true);

  const restored = applyBackupImport(emptyState(), payload);
  assert.equal(restored.rolls.length, 1);
  assert.equal(restored.importedNp.entries.length, 8);

  // An older backup without importedNp keeps the NP history already on the device.
  const old = applyBackupImport(st, { app: "productivity-dice", rolls: [], lists: [], npCloses: [] });
  assert.equal(old.importedNp.entries.length, 8);
  assert.equal(old.rolls.length, 0);
});

test("invalid files are rejected and change nothing", () => {
  assert.equal(validateImport(null).ok, false);
  assert.equal(validateImport([1, 2]).ok, false);
  assert.equal(validateImport({ hello: "world" }).ok, false);
  assert.equal(validateImport({ app: "other-app", rolls: [] }).ok, false);
  assert.equal(validateImport({ rolls: "nope" }).ok, false);
  assert.equal(validateImport({ rolls: [{ roll: 9 }] }).ok, false);
  assert.equal(validateImport({ lists: [{ name: "x", items: "bad" }] }).ok, false);
  assert.equal(validateImport({ npCloses: [{ date: "yesterday", verdict: "UP" }] }).ok, false);
  const good = validateImport({ app: "productivity-dice", rolls: [{ roll: 3 }], lists: [], npCloses: [] });
  assert.equal(good.ok, true);
  assert.deepEqual(good.counts, { rolls: 1, lists: 0, npCloses: 0 });

  assert.equal(classifyImport("text"), "unknown");
  assert.equal(classifyImport({ hello: 1 }), "unknown");
  assert.equal(validateNpSeedImport({ type: "np-history-seed" }).ok, false);
  assert.equal(validateNpSeedImport({ type: "np-history-seed", entries: [] }).ok, false);
  assert.equal(validateNpSeedImport({ type: "np-history-seed", entries: [{ date: "2026-01-01", verdict: "MAYBE" }] }).ok, false);
  assert.equal(validateNpSeedImport({ type: "np-history-seed", entries: [{ date: "Jan 1", verdict: "UP" }] }).ok, false);
  assert.equal(validateNpSeedImport({ ...fixtureSeedFile(), gaps: "bad" }).ok, false);
  assert.equal(validateNpSeedImport({ ...fixtureSeedFile(), currentRank: "twelve" }).ok, false);
  assert.ok(validateNpSeedImport({ type: "np-history-seed", entries: "x" }).error.includes("Nothing was changed"));
  assert.throws(() => JSON.parse("{not json"));

  // Stored junk is cleaned rather than trusted.
  assert.deepEqual(normalizeImportedNp("junk"), { sourceDate: null, currentRank: null, entries: [], gaps: [] });
  assert.equal(normalizeImportedNp({ entries: [{ date: "bad", verdict: "UP" }, ...fixtureEntries()] }).entries.length, 8);
});

test("local NP closes merge, step rank, and 2-tap delete removes only that close", () => {
  const seed = fixtureEntries();
  const merged = mergeNpEntries(seed, [{ id: "a", date: "2026-01-11", verdict: "UP", rankAfter: null, note: "n" }]);
  assert.equal(merged.length, 9);
  assert.equal(merged[8].rankAfter, "IV");
  const manual = mergeNpEntries(seed, [{ id: "b", date: "2026-01-11", verdict: "DOWN", rankAfter: "II", note: "" }]);
  assert.equal(manual[8].rankAfter, "II");
  const override = mergeNpEntries(seed, [{ id: "c", date: "2026-01-10", verdict: "UP", rankAfter: "IV", note: "" }]);
  assert.equal(override.length, 8);
  assert.equal(override[7].source, "local");

  const st = { ...emptyState(), npCloses: [
    { id: "a", date: "2026-01-11", verdict: "UP", rankAfter: "IV", note: "" },
    { id: "b", date: "2026-01-12", verdict: "HOLD", rankAfter: "IV", note: "" },
  ] };
  const after = deleteLocalNpClose(st, "a");
  assert.deepEqual(after.npCloses.map((c) => c.id), ["b"]);
  assert.equal(st.npCloses.length, 2);
  assert.equal(mergeNpEntries(seed, after.npCloses).filter((e) => e.source === "log").length, 8);
});

function roll(q, iso, outcome = null, n = 4) {
  const r = makeRoll(q, n, new Date(iso));
  r.outcome = outcome;
  return r;
}

test("streaks, UP-day highlights, chart and gaps on the synthetic fixture", () => {
  const E = fixtureEntries();
  const s = computeNpStats(E);
  assert.equal(s.totalDays, 8);
  assert.equal(s.currentRank, "III");
  assert.deepEqual(s.counts, { UP: 4, HOLD: 3, DOWN: 1 });
  assert.equal(s.highestRank, "III");
  assert.deepEqual(s.bestUpStreak, { length: 2, start: "2026-01-01", end: "2026-01-02" });
  assert.deepEqual(s.bestNonDownStreak, { length: 4, start: "2026-01-07", end: "2026-01-10" });
  const ups = getUpDayHighlights(E);
  assert.equal(ups.length, 4);
  assert.equal(ups[0].date, "2026-01-08");

  const m = buildChartModel(E, FIXTURE_GAPS);
  assert.equal(m.points.length, 8);
  assert.equal(m.maxRank, 3);
  assert.equal(m.gaps.length, 1);
  assert.equal(m.gaps[0].fromDay, 4);
  assert.equal(m.gaps[0].toDay, 5);

  const gapStreak = computeNpStats([
    { date: "2026-02-01", verdict: "UP", rankAfter: "II" },
    { date: "2026-02-02", verdict: "UP", rankAfter: "III" },
    { date: "2026-02-04", verdict: "UP", rankAfter: "IV" },
  ]);
  assert.deepEqual(gapStreak.bestUpStreak, { length: 2, start: "2026-02-01", end: "2026-02-02" });
});

test("inferred question chains group rolls within 15 minutes", () => {
  const rolls = [
    roll("A?", "2026-01-08T10:00:00Z"),
    roll("B?", "2026-01-08T10:10:00Z"),
    roll("C?", "2026-01-08T10:25:00Z"),
    roll("D?", "2026-01-08T10:41:00Z"),
  ];
  const chains = inferQuestionChains(rolls, 15);
  assert.deepEqual(chains.map((c) => c.rollCount), [3, 1]);
  assert.equal(chains[0].startLisbonTime, "10:00:00");
  assert.equal(chains[0].endLisbonTime, "10:25:00");
  assert.deepEqual(inferQuestionChains([], 15), []);
});

test("UP-day pattern analyzer: empty starter state and fixture", () => {
  const E = fixtureEntries();
  assert.equal(analyzeUpDayPatterns([], E).hasData, false);
  assert.equal(analyzeUpDayPatterns([roll("X?", "2026-01-03T10:00:00Z")], E).hasData, false);
  const rolls = [
    roll("Plan the day?", "2026-01-08T09:00:00Z", "followed"),
    roll("Start work block?", "2026-01-08T09:05:00Z", "followed"),
    roll("Plan the day?", "2026-01-08T14:00:00Z", "rerolled"),
    roll("Start work block?", "2026-01-08T14:03:00Z", null),
    roll("Watch a show?", "2026-01-09T20:00:00Z", "followed"),
  ];
  const a = analyzeUpDayPatterns(rolls, E);
  assert.equal(a.hasData, true);
  assert.equal(a.upDayRolls, 4);
  assert.equal(a.upDayChains, 2);
  assert.deepEqual(a.starters[0], { text: "plan the day", count: 2 });
  assert.deepEqual(a.sequences[0], { text: "plan the day -> start work block", count: 2 });
});

test("Markdown export covers rolls by chain, lists, and local NP closes only", () => {
  const st = {
    rolls: [
      roll("Start work block?", "2026-01-08T10:05:00Z", "followed", 5),
      roll("Plan the day?", "2026-01-08T10:00:00Z", null, 6),
      roll("Later question?", "2026-01-08T12:00:00Z", "rerolled", 2),
    ],
    lists: [{ id: "L", name: "Topic A", items: [{ id: "i", text: "item one" }] }],
    npCloses: [{ id: "c", date: "2026-01-11", verdict: "HOLD", rankAfter: "III", note: "note" }],
    importedNp: normalizeImportedNp(fixtureSeedFile()),
  };
  const md = exportMarkdown(st);
  assert.ok(md.includes("## Dice rolls"));
  assert.ok(md.includes("Chain 1 (10:00:00 to 10:05:00 Lisbon, 2 rolls)"));
  assert.ok(md.includes("- 10:00:00 | 6 (absolutely) | Plan the day?"));
  assert.ok(md.includes("- 10:05:00 | 5 (yes) | Start work block? | followed"));
  assert.ok(md.includes("Chain 2 (12:00:00 Lisbon, 1 roll)"));
  assert.ok(md.includes("### Topic A"));
  assert.ok(md.includes("- item one"));
  assert.ok(md.includes("- 2026-01-11 | HOLD, III | note"));
  assert.ok(!md.includes("Finished work block"), "imported NP rows are not duplicated");
  assert.ok(!md.includes(String.fromCharCode(0x2014)) && !md.includes("&" + "mdash;"));
  const empty = exportMarkdown({ rolls: [], lists: [], npCloses: [] });
  assert.ok(empty.includes("No rolls logged yet.") && empty.includes("No lists yet.") && empty.includes("No NP closes logged on this phone."));
  const dashed = exportMarkdown({ rolls: [], lists: [{ id: "x", name: "a " + String.fromCharCode(0x2014) + " b", items: [] }], npCloses: [] });
  assert.ok(!dashed.includes(String.fromCharCode(0x2014)));
});

test("ask dice question text", () => {
  assert.equal(askDiceQuestion("item one"), "Do: item one?");
  assert.equal(askDiceQuestion("item one?"), "Do: item one?");
  assert.equal(askDiceQuestion("  "), "");
});

test("zero personal strings across the public project", () => {
  const words = ["tia" + "go", "and" + "rade", "leo" + "nor", "afon" + "so", "aure" + "lia", "duo" + "lingo", "bicy" + "clus", "fc" + "ul", "np_" + "log"];
  const nameRe = new RegExp("[^a-z]" + "be" + "a" + "[^a-z]", "i");
  const dates = ["2026-12-" + "25", "2026-09-" + "29", "nov " + "3"];
  const bad = [];
  for (const f of walk(ROOT)) {
    if (/\.(png|jpg|ico)$/.test(f)) continue;
    const txt = readFileSync(f, "utf8").toLowerCase();
    for (const w of [...words, ...dates]) if (txt.includes(w)) bad.push(f + ": " + w);
    if (nameRe.test(txt)) bad.push(f + ": name");
  }
  assert.deepEqual(bad, []);
});
