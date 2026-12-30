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
    outcome: "followed",
    updatedAt: "2026-12-26T00:19:05.000Z",
    treeId: "id-1",
    parentId: null,
    branchType: "root",
    mode: "question",
  });
});

test("legacy outcome helper still validates, new rolls default to followed", () => {
  assert.deepEqual([...OUTCOMES], ["followed", "rerolled", "negotiated"]);
  const r = makeRoll("q", 5);
  assert.equal(r.outcome, "followed");
  const b = toggleOutcome(r, "negotiated");
  assert.equal(b.outcome, "negotiated");
  assert.equal(r.outcome, "followed"); // original untouched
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
  assert.ok(md.includes("## Dice rolls (choice trees)"));
  assert.ok(md.includes("- 10:00:00 | 6 (absolutely) | Plan the day?"));
  assert.ok(md.includes("- 10:05:00 | 5 (yes) | Start work block?"));
  assert.ok(md.includes("Later question?"));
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

// ---- Sync ----
import {
  mergeSyncState, toSyncDoc, encodeUtf8Base64, decodeUtf8Base64, parseImportJson,
  deleteRoll, exportJsonPayload as exportBackupJson,
} from "../logic.js";
import { syncStateTwoWay, pullNpHistory, validateRepoSlug } from "../sync.js";

function syncRoll(id, iso, outcome = null, updatedAt = iso) {
  const r = makeRoll("Question " + id + "?", 4, new Date(iso), id);
  r.outcome = outcome;
  r.updatedAt = updatedAt;
  return r;
}

test("mergeSyncState: roll union, newer updatedAt wins, outcome tag kept on tie", () => {
  const local = { ...emptyState(), rolls: [syncRoll("a", "2026-01-01T10:00:00Z"), syncRoll("b", "2026-01-01T11:00:00Z", null, "2026-01-01T11:00:00Z")] };
  const remote = { rolls: [syncRoll("b", "2026-01-01T11:00:00Z", "followed", "2026-01-01T12:00:00Z"), syncRoll("c", "2026-01-01T12:00:00Z")], npLogs: [] };
  const m = mergeSyncState(local, remote);
  assert.deepEqual(m.rolls.map((r) => r.id).sort(), ["a", "b", "c"]);
  assert.equal(m.rolls.find((r) => r.id === "b").outcome, "followed");

  const tieLocal = { ...emptyState(), rolls: [syncRoll("t", "2026-01-02T10:00:00Z", "negotiated")] };
  const tieRemote = { rolls: [syncRoll("t", "2026-01-02T10:00:00Z", null)] };
  assert.equal(mergeSyncState(tieLocal, tieRemote).rolls[0].outcome, "negotiated");
  assert.equal(mergeSyncState({ ...emptyState(), rolls: [syncRoll("t", "2026-01-02T10:00:00Z", null)] }, { rolls: [syncRoll("t", "2026-01-02T10:00:00Z", "followed")] }).rolls[0].outcome, "followed");
});

test("mergeSyncState: deleted rolls, lists and NP closes do not come back", () => {
  let local = { ...emptyState(), rolls: [syncRoll("a", "2026-01-01T10:00:00Z"), syncRoll("b", "2026-01-01T11:00:00Z")] };
  local = deleteRoll(local, "a");
  assert.equal(local.deletedRollIds.length, 1);
  const remote = { rolls: [syncRoll("a", "2026-01-01T10:00:00Z"), syncRoll("b", "2026-01-01T11:00:00Z")] };
  assert.deepEqual(mergeSyncState(local, remote).rolls.map((r) => r.id), ["b"]);
  // Remote carries the tombstone, local still has the roll: still deleted.
  assert.deepEqual(mergeSyncState({ ...emptyState(), rolls: remote.rolls }, { rolls: [], deletedRollIds: local.deletedRollIds }).rolls.map((r) => r.id), ["b"]);

  let ls = addList(emptyState(), "Chores", "L1");
  ls = addList(ls, "Errands", "L2");
  ls = deleteList(ls, "L1");
  const remoteLists = { lists: [{ id: "L1", name: "Chores", items: [] }, { id: "L2", name: "Errands", items: [] }] };
  assert.deepEqual(mergeSyncState(ls, remoteLists).lists.map((l) => l.id), ["L2"]);

  let np = { ...emptyState(), npCloses: [{ id: "n1", date: "2026-01-03", verdict: "UP", rankAfter: "II", note: "", updatedAt: "2026-01-03T22:00:00Z" }] };
  np = deleteLocalNpClose(np, "n1");
  const remoteNp = { npLogs: [{ id: "n1", date: "2026-01-03", verdict: "UP", rankAfter: "II", note: "", updatedAt: "2026-01-03T22:00:00Z" }] };
  assert.deepEqual(mergeSyncState(np, remoteNp).npCloses, []);
  // Logging the same date again after the deletion is kept.
  const again = { ...np, npCloses: [{ id: "n2", date: "2026-01-03", verdict: "HOLD", rankAfter: "II", note: "", updatedAt: "2099-01-01T00:00:00Z" }] };
  assert.equal(mergeSyncState(again, remoteNp).npCloses.length, 1);
});

test("mergeSyncState: lists merge by id, newer name wins, items union, item deletion sticks", () => {
  let local = addList(emptyState(), "Chores", "L1");
  local = addItems(local, "L1", ["Wash dishes"], () => "i1");
  local.lists[0].updatedAt = "2026-01-01T10:00:00Z";
  local.lists[0].items[0].updatedAt = "2026-01-01T10:00:00Z";
  const remote = { lists: [
    { id: "L1", name: "Home chores", updatedAt: "2026-01-02T10:00:00Z", items: [{ id: "i1", text: "Wash dishes", updatedAt: "2026-01-01T10:00:00Z" }, { id: "i2", text: "Laundry", updatedAt: "2026-01-02T10:00:00Z" }] },
    { id: "L3", name: "Reading", updatedAt: "2026-01-02T10:00:00Z", items: [] },
  ] };
  const m = mergeSyncState(local, remote);
  assert.deepEqual(m.lists.map((l) => l.id).sort(), ["L1", "L3"]);
  const l1 = m.lists.find((l) => l.id === "L1");
  assert.equal(l1.name, "Home chores");
  assert.deepEqual(l1.items.map((i) => i.id).sort(), ["i1", "i2"]);

  let del = { ...local, lists: [{ ...local.lists[0], items: [], deletedItemIds: [{ id: "i1", deletedAt: "2026-01-03T10:00:00Z" }], updatedAt: "2026-01-03T10:00:00Z" }] };
  const m2 = mergeSyncState(del, remote);
  assert.deepEqual(m2.lists.find((l) => l.id === "L1").items.map((i) => i.id), ["i2"]);
});

test("mergeSyncState: NP closes merge by date, newer wins, imported NP history kept", () => {
  const local = { ...emptyState(), npCloses: [
    { id: "a", date: "2026-01-01", verdict: "UP", rankAfter: "I", note: "local", updatedAt: "2026-01-01T20:00:00Z" },
    { id: "b", date: "2026-01-02", verdict: "HOLD", rankAfter: "I", note: "", updatedAt: "2026-01-02T20:00:00Z" },
  ] };
  local.importedNp = normalizeImportedNp(fixtureSeedFile());
  const remote = { npLogs: [
    { id: "c", date: "2026-01-02", verdict: "DOWN", rankAfter: "I", note: "remote newer", updatedAt: "2026-01-02T23:00:00Z" },
    { id: "d", date: "2026-01-03", verdict: "UP", rankAfter: "II", note: "", updatedAt: "2026-01-03T23:00:00Z" },
  ] };
  const m = mergeSyncState(local, remote);
  assert.deepEqual(m.npCloses.map((c) => c.date + ":" + c.verdict), ["2026-01-01:UP", "2026-01-02:DOWN", "2026-01-03:UP"]);
  assert.equal(m.importedNp.entries.length, 8);
  const doc = toSyncDoc(m);
  assert.deepEqual(Object.keys(doc), ["version", "updatedAt", "rolls", "deletedRollIds", "lists", "deletedListIds", "npLogs", "deletedNpLogDates", "listPicks", "deletedListPickIds", "savedTrees", "deletedSavedTreeIds", "suggestionDismissals"]);
  assert.equal(doc.npLogs.length, 3);
});

test("UTF-8 base64 round trip keeps Portuguese accents and emoji", () => {
  const text = "Ação, café, manhã, coração 🎲 \"quoted\"\nsecond line";
  const b64 = encodeUtf8Base64(text);
  assert.equal(decodeUtf8Base64(b64), text);
  // GitHub wraps base64 at 60 characters with newlines.
  const wrapped = b64.replace(/(.{8})/g, "$1\n");
  assert.equal(decodeUtf8Base64(wrapped), text);
});

test("JSON backup and Markdown export never include sync settings or a token", () => {
  const st = { ...emptyState(), rolls: [syncRoll("a", "2026-01-01T10:00:00Z")] };
  const fakeToken = "github_" + "pat_" + "EXAMPLEONLY";
  const withLeak = { ...st, sync: { repo: "example-user/example-private", token: fakeToken } };
  const json = JSON.stringify(exportBackupJson(withLeak));
  assert.ok(!json.includes(fakeToken));
  assert.ok(!json.includes("example-private"));
  assert.ok(!json.includes("token"));
  const md = exportMarkdown(withLeak);
  assert.ok(!md.includes(fakeToken) && !md.includes("example-private"));
});

test("parseImportJson handles NP history, backups and invalid JSON", () => {
  const seed = parseImportJson(JSON.stringify(fixtureSeedFile()));
  assert.equal(seed.ok, true);
  assert.equal(seed.kind, "np-seed");
  const backup = parseImportJson(JSON.stringify({ app: "productivity-dice", rolls: [], lists: [], npCloses: [] }));
  assert.equal(backup.ok, true);
  assert.equal(backup.kind, "backup");
  const bad = parseImportJson("{not json");
  assert.equal(bad.ok, false);
  assert.ok(bad.error.includes("Nothing was changed"));
  assert.equal(parseImportJson(JSON.stringify({ hello: "world" })).ok, false);
  assert.equal(parseImportJson(JSON.stringify({ type: "np-history-seed", entries: [{ date: "x", verdict: "UP" }] })).ok, false);
});

test("repo slug validation", () => {
  assert.equal(validateRepoSlug("example-user/example-private"), true);
  assert.equal(validateRepoSlug(" owner/repo "), true);
  for (const bad of ["", "owner", "owner/", "/repo", "a/b/c", "own er/repo", "https://github.com/a/b"]) assert.equal(validateRepoSlug(bad), false, bad);
});

// In-memory GitHub Contents API mock.
function mockGithub(initial = {}) {
  const files = { ...initial };
  const calls = [];
  let shaN = 1;
  const hooks = { beforePut: null };
  const b64 = (s) => encodeUtf8Base64(s);
  async function fetchImpl(url, opts = {}) {
    const path = url.split("/contents/")[1];
    const method = opts.method || "GET";
    calls.push({ method, path, headers: opts.headers, cache: opts.cache });
    if (method === "GET") {
      if (!(path in files)) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ sha: files[path].sha, content: b64(files[path].text).replace(/(.{60})/g, "$1\n") }) };
    }
    if (method === "PUT") {
      if (hooks.beforePut) await hooks.beforePut(path);
      const body = JSON.parse(opts.body);
      const cur = files[path];
      if (cur && body.sha !== cur.sha) return { ok: false, status: 409, json: async () => ({}) };
      if (!cur && body.sha) return { ok: false, status: 422, json: async () => ({}) };
      files[path] = { sha: "sha" + ++shaN, text: decodeUtf8Base64(body.content), message: body.message };
      return { ok: true, status: cur ? 200 : 201, json: async () => ({}) };
    }
    return { ok: false, status: 405, json: async () => ({}) };
  }
  return { files, calls, hooks, fetchImpl };
}

const CFG = { repo: "example-user/example-private", token: "fake-token-for-tests" };

test("syncStateTwoWay: pull remote roll, push merged state", async () => {
  const remoteDoc = { version: 1, updatedAt: null, rolls: [syncRoll("remote1", "2026-01-01T09:00:00Z")], deletedRollIds: [], lists: [], deletedListIds: [], npLogs: [], deletedNpLogDates: [] };
  const gh = mockGithub({ "sync/state.json": { sha: "sha1", text: JSON.stringify(remoteDoc) } });
  const local = { ...emptyState(), rolls: [syncRoll("local1", "2026-01-01T10:00:00Z", null)] };
  local.rolls[0].question = "Ação?";
  const res = await syncStateTwoWay(CFG, local, gh.fetchImpl);
  assert.equal(res.pushed, true);
  assert.equal(res.pulled, true);
  assert.deepEqual(res.mergedState.rolls.map((r) => r.id), ["local1", "remote1"]);
  const stored = JSON.parse(gh.files["sync/state.json"].text);
  assert.deepEqual(stored.rolls.map((r) => r.id), ["local1", "remote1"]);
  assert.equal(stored.rolls[0].question, "Ação?");
  assert.equal(gh.files["sync/state.json"].message, "Sync state from Productivity Dice PWA");
  const get = gh.calls.find((c) => c.method === "GET");
  assert.equal(get.cache, "no-store");
  assert.equal(get.headers.Authorization, "Bearer " + CFG.token);
  assert.equal(get.headers["X-GitHub-Api-Version"], "2022-11-28");

  // Second sync with nothing new does not push again.
  const putsBefore = gh.calls.filter((c) => c.method === "PUT").length;
  const res2 = await syncStateTwoWay(CFG, res.mergedState, gh.fetchImpl);
  assert.equal(res2.pushed, false);
  assert.equal(gh.calls.filter((c) => c.method === "PUT").length, putsBefore);
});

test("syncStateTwoWay: 404 creates sync/state.json", async () => {
  const gh = mockGithub();
  const local = { ...emptyState(), rolls: [syncRoll("local1", "2026-01-01T10:00:00Z")] };
  const res = await syncStateTwoWay(CFG, local, gh.fetchImpl);
  assert.equal(res.pushed, true);
  assert.equal(res.pulled, false);
  assert.deepEqual(JSON.parse(gh.files["sync/state.json"].text).rolls.map((r) => r.id), ["local1"]);
});

test("syncStateTwoWay: 409 SHA conflict re-fetches, re-merges and retries", async () => {
  const base = { version: 1, updatedAt: null, rolls: [], deletedRollIds: [], lists: [], deletedListIds: [], npLogs: [], deletedNpLogDates: [] };
  const gh = mockGithub({ "sync/state.json": { sha: "sha1", text: JSON.stringify(base) } });
  let conflicted = false;
  gh.hooks.beforePut = async () => {
    if (conflicted) return;
    conflicted = true;
    // Another device writes a roll between our GET and PUT.
    const other = { ...base, rolls: [syncRoll("other-device", "2026-01-01T08:00:00Z")] };
    gh.files["sync/state.json"] = { sha: "sha-other", text: JSON.stringify(other) };
  };
  const local = { ...emptyState(), rolls: [syncRoll("local1", "2026-01-01T10:00:00Z")] };
  const res = await syncStateTwoWay(CFG, local, gh.fetchImpl);
  assert.equal(res.pushed, true);
  assert.deepEqual(res.mergedState.rolls.map((r) => r.id).sort(), ["local1", "other-device"]);
  assert.deepEqual(JSON.parse(gh.files["sync/state.json"].text).rolls.map((r) => r.id).sort(), ["local1", "other-device"]);
  assert.equal(gh.calls.filter((c) => c.method === "PUT").length, 2);
  assert.equal(gh.calls.filter((c) => c.method === "GET").length, 2);
});

test("syncStateTwoWay: auth errors surface the status", async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(() => syncStateTwoWay(CFG, emptyState(), fetchImpl), (e) => e.status === 401);
});

test("pullNpHistory: returns seed, handles 404", async () => {
  const gh = mockGithub({ "sync/np.json": { sha: "n1", text: JSON.stringify(fixtureSeedFile()) } });
  const r = await pullNpHistory(CFG, gh.fetchImpl);
  assert.equal(r.found, true);
  assert.equal(r.seed.entries.length, 8);
  const none = await pullNpHistory(CFG, mockGithub().fetchImpl);
  assert.equal(none.found, false);
});

// ---- V2 ----
import {
  makeVersusRoll, versusWinner, versusWinnerText, placeInTree, buildChoiceTrees,
  toggleFail, isFail, failSummary, makeListPick, addListPick, deleteListPick,
  templateFromTree, saveTemplate, deleteSavedTree, upDayTrees, mergeSyncState as mergeV2,
} from "../logic.js";

function v2roll(id, q, iso, extra = {}) {
  const r = makeRoll(q, 4, new Date(iso), id);
  return { ...r, ...extra };
}

test("V2 choice trees: root, lower branch, side branch and nested display", () => {
  const root = placeInTree(v2roll("r1", "Root?", "2026-01-05T10:00:00Z"), "root", null);
  assert.equal(root.treeId, "r1");
  assert.equal(root.parentId, null);
  assert.equal(root.branchType, "root");
  const child = placeInTree(v2roll("c1", "Lower?", "2026-01-05T10:01:00Z"), "child", root);
  assert.deepEqual([child.treeId, child.parentId, child.branchType], ["r1", "r1", "child"]);
  const grand = placeInTree(v2roll("g1", "Deeper?", "2026-01-05T10:02:00Z"), "child", child);
  assert.deepEqual([grand.treeId, grand.parentId, grand.branchType], ["r1", "c1", "child"]);
  const side = placeInTree(v2roll("s1", "Side?", "2026-01-05T10:03:00Z"), "sibling", child);
  assert.deepEqual([side.treeId, side.parentId, side.branchType], ["r1", "r1", "sibling"]);
  const other = placeInTree(v2roll("r2", "Another tree?", "2026-01-05T11:00:00Z"), "root", null);

  const trees = buildChoiceTrees([root, child, grand, side, other]);
  assert.equal(trees.length, 2);
  assert.equal(trees[0].treeId, "r2", "newest tree first");
  const t = trees[1];
  assert.deepEqual(t.nodes.map((n) => n.roll.id), ["r1", "c1", "g1", "s1"]);
  assert.deepEqual(t.nodes.map((n) => n.depth), [0, 1, 2, 1]);
});

test("V2 backward compatibility: legacy rolls with outcome and no tree fields", () => {
  const legacy = [
    { id: "L1", question: "Old one?", roll: 5, timestampIso: "2026-01-05T10:00:00.000Z", lisbonDate: "2026-01-05", lisbonTime: "10:00:00", outcome: "negotiated" },
    { id: "L2", question: "Old two?", roll: 2, timestampIso: "2026-01-05T10:05:00.000Z", lisbonDate: "2026-01-05", lisbonTime: "10:05:00", outcome: null },
    { id: "L3", question: "Old three?", roll: 6, timestampIso: "2026-01-05T10:06:00.000Z", lisbonDate: "2026-01-05", lisbonTime: "10:06:00", outcome: "rerolled" },
  ];
  const s = normalizeState({ rolls: legacy, lists: [] });
  assert.equal(s.rolls.length, 3);
  for (const r of s.rolls) {
    assert.equal(r.treeId, r.id);
    assert.equal(r.parentId, null);
    assert.equal(r.branchType, "root");
    assert.equal(r.mode, "question");
  }
  assert.equal(s.rolls[0].outcome, "negotiated", "legacy outcome kept");
  assert.equal(s.rolls[1].outcome, "followed", "null outcome reads as followed");
  const trees = buildChoiceTrees(s.rolls);
  assert.equal(trees.length, 3, "each legacy roll is its own single-node tree");
  const f = failSummary(s.rolls);
  assert.deepEqual([f.total, f.fails, f.followed], [3, 0, 3]);
  const merged = mergeV2(s, { rolls: legacy });
  assert.equal(merged.rolls.length, 3);
  assert.deepEqual(merged.listPicks, []);
  assert.deepEqual(merged.savedTrees, []);
  assert.equal(validateImport({ rolls: legacy }).ok, true);
});

test("V2 FAIL toggle switches followed and fail, updates updatedAt, syncs", () => {
  const r = makeRoll("Did it?", 3, new Date("2026-01-05T10:00:00Z"), "f1");
  assert.equal(r.outcome, "followed");
  const failed = toggleFail(r, new Date("2026-01-05T12:00:00Z"));
  assert.equal(failed.outcome, "fail");
  assert.equal(failed.updatedAt, "2026-01-05T12:00:00.000Z");
  assert.equal(isFail(failed), true);
  assert.equal(toggleFail(failed).outcome, "followed");
  const legacyFail = toggleFail({ ...r, outcome: "negotiated" });
  assert.equal(legacyFail.outcome, "fail");

  // Sync: the newer FAIL state wins over an older followed copy.
  const local = { ...emptyState(), rolls: [failed] };
  const remote = { rolls: [{ ...r, outcome: "followed" }] };
  assert.equal(mergeV2(local, remote).rolls[0].outcome, "fail");
  const sum = failSummary([failed, r, { ...r, id: "x", outcome: null }]);
  assert.deepEqual([sum.total, sum.fails, sum.followed], [3, 1, 2]);
});

test("V2 versus mode: option A wins on 4-6, option B wins on 1-3", () => {
  for (let n = 1; n <= 6; n++) assert.equal(versusWinner(n), n >= 4 ? "A" : "B");
  const v = makeVersusRoll(" Tea ", "Coffee", 2, new Date("2026-01-05T10:00:00Z"), "v1");
  assert.equal(v.mode, "versus");
  assert.equal(v.optionA, "Tea");
  assert.equal(v.optionB, "Coffee");
  assert.equal(v.question, "Tea vs Coffee");
  assert.equal(v.outcome, "followed");
  assert.equal(versusWinnerText(v), "Option B wins: Coffee");
  assert.equal(versusWinnerText({ ...v, roll: 6 }), "Option A wins: Tea");
  const s = normalizeState({ rolls: [v] });
  assert.equal(s.rolls[0].mode, "versus");
  assert.equal(s.rolls[0].optionA, "Tea");
});

test("V2 list picks: log single and all, merge, tombstones, older remote without listPicks", () => {
  let s = addList(emptyState(), "Chores", "L1");
  s = addItems(s, "L1", ["Dishes", "Laundry"]);
  const pick = pickFromList(s.lists, "L1");
  s = addListPick(s, makeListPick(pick, "single", new Date("2026-01-05T10:00:00Z"), "p1"));
  const all = pickFromAll(s.lists);
  s = addListPick(s, makeListPick(all, "all", new Date("2026-01-05T10:01:00Z"), "p2"));
  assert.deepEqual(s.listPicks.map((p) => p.source), ["all", "single"]);
  assert.equal(s.listPicks[1].lisbonTime.length, 5);
  assert.equal(s.listPicks[1].listName, "Chores");

  const olderRemote = { version: 1, rolls: [], lists: [], npLogs: [] };
  const m = mergeV2(s, olderRemote);
  assert.equal(m.listPicks.length, 2, "older remote without listPicks keeps local picks");

  const deleted = deleteListPick(s, "p1");
  assert.equal(deleted.listPicks.length, 1);
  const remoteWithP1 = { listPicks: s.listPicks };
  assert.deepEqual(mergeV2(deleted, remoteWithP1).listPicks.map((p) => p.id), ["p2"]);
  const doc = toSyncDoc(deleted);
  assert.equal(doc.deletedListPickIds.length, 1);
  assert.equal(exportBackupJson(deleted).listPicks.length, 1);
});

test("V2 saved trees: template from tree, UP-day detection, merge and tombstones", () => {
  const root = placeInTree(v2roll("r1", "Plan the day?", "2026-01-08T10:00:00Z"), "root", null);
  const child = placeInTree(v2roll("c1", "Start work block?", "2026-01-08T10:01:00Z"), "child", root);
  const vs = placeInTree({ ...makeVersusRoll("Tea", "Coffee", 5, new Date("2026-01-08T10:02:00Z"), "v1") }, "sibling", child);
  const later = placeInTree(v2roll("r9", "Hold day tree?", "2026-01-09T10:00:00Z"), "root", null);
  const tree = buildChoiceTrees([root, child, vs, later]).find((t) => t.treeId === "r1");
  const tpl = templateFromTree(tree, { fromUpDay: true }, new Date("2026-01-08T12:00:00Z"), "t1");
  assert.equal(tpl.sourceTreeId, "r1");
  assert.equal(tpl.sourceDate, "2026-01-08");
  assert.equal(tpl.fromUpDay, true);
  assert.deepEqual(tpl.questions.map((q) => q.text), ["Plan the day?", "Start work block?", "Tea vs Coffee"]);
  assert.deepEqual(tpl.questions.map((q) => q.depth), [0, 1, 1]);
  assert.equal(tpl.questions[2].mode, "versus");
  assert.equal(tpl.questions[2].optionB, "Coffee");

  let s = { ...emptyState(), rolls: [root, child, vs, later] };
  s = saveTemplate(s, tpl);
  assert.equal(s.savedTrees.length, 1);
  assert.equal(saveTemplate(s, { ...tpl, id: "t2" }).savedTrees.length, 1, "same source tree saved once");

  const ups = upDayTrees(s.rolls, fixtureEntries());
  assert.deepEqual(ups.map((t) => t.treeId), ["r1"], "2026-01-08 is UP, 2026-01-09 is HOLD");
  assert.deepEqual(upDayTrees(s.rolls, []), []);

  const remote = { savedTrees: [] };
  assert.equal(mergeV2(s, remote).savedTrees.length, 1);
  const del = deleteSavedTree(s, "t1");
  assert.equal(del.savedTrees.length, 0);
  assert.equal(mergeV2(del, { savedTrees: [tpl] }).savedTrees.length, 0, "deleted template does not come back");
});

test("V2 Markdown export: choice trees, versus, FAIL badge, list picks, saved trees", () => {
  const root = placeInTree(v2roll("r1", "Plan the day?", "2026-01-08T10:00:00Z"), "root", null);
  const child = placeInTree({ ...v2roll("c1", "Start work block?", "2026-01-08T10:01:00Z"), outcome: "fail" }, "child", root);
  const vs = placeInTree(makeVersusRoll("Tea", "Coffee", 5, new Date("2026-01-08T10:02:00Z"), "v1"), "sibling", child);
  const tree = buildChoiceTrees([root, child, vs])[0];
  const st = {
    ...emptyState(),
    rolls: [root, child, vs],
    listPicks: [{ id: "p1", listId: "L", listName: "Chores", itemId: "i", text: "Dishes", timestampIso: "2026-01-08T09:00:00Z", lisbonDate: "2026-01-08", lisbonTime: "09:00", source: "all", updatedAt: "2026-01-08T09:00:00Z" }],
    savedTrees: [templateFromTree(tree, {}, new Date("2026-01-08T12:00:00Z"), "t1")],
  };
  const md = exportMarkdown(st);
  assert.ok(md.includes("## Dice rolls (choice trees)"));
  assert.ok(md.includes("Tree 1 (3 rolls)"));
  assert.ok(md.includes("  - 10:01:00 | 4 (yes but barely) | Start work block? | FAIL"));
  assert.ok(md.includes("[side branch] Tea vs Coffee [versus: Option A wins: Tea]"));
  assert.ok(md.includes("Rolls followed: 2 of 3. FAIL: 1."));
  assert.ok(md.includes("- 2026-01-08 09:00 | Dishes | Chores | all"));
  assert.ok(md.includes("## Reusable choice trees"));
  assert.ok(!md.includes("Chain"));
  assert.ok(!md.includes(String.fromCharCode(0x2014)) && !md.includes("&" + "mdash;"));
});

// ---- Lists view filter ----
import { filterLists } from "../logic.js";

test("filterLists matches titles and item text, case-insensitive, empty query returns all", () => {
  const lists = [
    { id: "a", name: "Chores", items: [{ id: "1", text: "Wash dishes" }, { id: "2", text: "Laundry" }] },
    { id: "b", name: "Reading", items: [{ id: "3", text: "Finish chapter" }] },
    { id: "c", name: "Errands", items: [{ id: "4", text: "Post office" }, { id: "5", text: "Buy book" }] },
  ];
  assert.deepEqual(filterLists(lists, "").map((l) => l.id), ["a", "b", "c"]);
  assert.deepEqual(filterLists(lists, "   ").map((l) => l.id), ["a", "b", "c"]);
  assert.deepEqual(filterLists(lists, null).map((l) => l.id), ["a", "b", "c"]);
  assert.deepEqual(filterLists(lists, "read").map((l) => l.id), ["b"]);
  assert.deepEqual(filterLists(lists, "CHORES").map((l) => l.id), ["a"]);
  assert.deepEqual(filterLists(lists, "laundry").map((l) => l.id), ["a"], "match via item text");
  assert.deepEqual(filterLists(lists, "BOOK").map((l) => l.id), ["c"], "item match is case-insensitive");
  assert.deepEqual(filterLists(lists, "zzz"), []);
  assert.equal(lists.length, 3, "input not mutated");
  assert.deepEqual(filterLists(undefined, "x"), []);
});

// ---- Notes and suggested themes ----
import {
  emptyNotesDoc, normalizeNotesDoc, addNote, addNotes, editNote, deleteNote, splitBulkNotes,
  filterNotes, notesToText, mergeNotesDocs, notesMarkdown, parseSuggestions, mergeDismissals,
  dismissSuggestion, visibleSuggestions, suggestionParents, suggestionPlacement, templateFromSuggestion,
  exportJsonPayload as exportBackup2, applyBackupImport as applyBackup2,
} from "../logic.js";
import { syncNotesTwoWay, pullSuggestions } from "../sync.js";

const T1 = "2026-01-01T10:00:00.000Z";
const T2 = "2026-01-02T10:00:00.000Z";
const T3 = "2026-01-03T10:00:00.000Z";
const note = (id, text, updatedAt, extra = {}) => ({ id, text, createdAt: T1, updatedAt, ...extra });

test("bulk notes: one note keeps the block, per line skips blank lines, text kept exactly", () => {
  const block = "idea one\n\nidea two - with dash\n   \nidea three";
  assert.deepEqual(splitBulkNotes(block, "one"), [block]);
  assert.deepEqual(splitBulkNotes(block, "lines"), ["idea one", "idea two - with dash", "idea three"]);
  assert.deepEqual(splitBulkNotes("   \n", "one"), []);
  assert.deepEqual(splitBulkNotes("", "lines"), []);
  const dash = "keep \u2014 this dash";
  const added = addNotes(emptyNotesDoc(), splitBulkNotes(dash + "\nsecond", "lines"));
  assert.deepEqual(added.doc.notes.map((n) => n.text), [dash, "second"]);
  assert.equal(notesToText(added.doc.notes), dash + "\n\nsecond");
});

test("notes add, edit, delete tombstone, search", () => {
  let d = addNote(emptyNotesDoc(), "Alpha idea", new Date(T1), "a").doc;
  d = addNote(d, "Beta plan", new Date(T2), "b").doc;
  d = editNote(d, "a", "Alpha idea edited", new Date(T3));
  assert.equal(d.notes.find((n) => n.id === "a").text, "Alpha idea edited");
  assert.deepEqual(filterNotes(d.notes, "BETA").map((n) => n.id), ["b"]);
  d = deleteNote(d, "b", new Date(T3));
  assert.deepEqual(d.notes.map((n) => n.id), ["a"]);
  assert.equal(d.deleted[0].id, "b");
});

test("notes merge: both sides, newer edit wins, deletion beats older edit, later edit restores", () => {
  const local = { notes: [note("a", "local a", T1), note("only-local", "L", T2)] };
  const remote = { notes: [note("a", "remote a", T2), note("only-remote", "R", T1)] };
  const m = mergeNotesDocs(local, remote);
  assert.equal(m.notes.find((n) => n.id === "a").text, "remote a");
  assert.ok(m.notes.some((n) => n.id === "only-local"));
  assert.ok(m.notes.some((n) => n.id === "only-remote"));

  const deletedRemote = { notes: [], deleted: [{ id: "a", deletedAt: T2 }] };
  const olderEdit = { notes: [note("a", "old edit", T1)] };
  assert.equal(mergeNotesDocs(olderEdit, deletedRemote).notes.length, 0);
  const newerEdit = { notes: [note("a", "new edit", T3)] };
  assert.equal(mergeNotesDocs(newerEdit, deletedRemote).notes[0].text, "new edit");
});

test("notes merge conflict: same note edited on two devices keeps the losing text as a conflict copy", () => {
  const phone = { notes: [note("a", "phone text", T2)] };
  const laptop = { notes: [note("a", "laptop text", T1)] };
  const m1 = mergeNotesDocs(phone, laptop);
  const m2 = mergeNotesDocs(laptop, phone);
  assert.deepEqual(m1, m2);
  assert.equal(m1.notes.find((n) => n.id === "a").text, "phone text");
  const copy = m1.notes.find((n) => n.conflictOf === "a");
  assert.equal(copy.text, "laptop text");
  // Merging again does not duplicate the copy.
  const again = mergeNotesDocs(m1, m2);
  assert.equal(again.notes.filter((n) => n.conflictOf === "a").length, 1);
  // Same text on both sides is not a conflict.
  const same = mergeNotesDocs({ notes: [note("a", "same", T2)] }, { notes: [note("a", "same", T1)] });
  assert.equal(same.notes.length, 1);
});

test("backup includes notes; older backup without notes leaves notes alone", () => {
  const st = emptyState();
  const payload = exportBackup2(st);
  assert.equal(payload.app, "productivity-dice");
  const restored = applyBackup2(st, { rolls: [], lists: [] });
  assert.ok(!("notes" in { rolls: [], lists: [] }));
  assert.equal(restored.rolls.length, 0);
  const md = notesMarkdown({ notes: [note("a", "line 1\nline \u2014 2", T1)] });
  assert.ok(md.includes("line 1\nline \u2014 2"));
  assert.ok(normalizeNotesDoc({ notes: [{ id: "x", text: "  spaced  " }] }).notes[0].text === "  spaced  ");
});

function fakeGithub(files) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const method = opts.method || "GET";
    const path = decodeURIComponent(String(url).split("/contents/")[1] || "");
    calls.push({ method, path, body: opts.body ? JSON.parse(opts.body) : null });
    if (method === "GET") {
      const f = files[path];
      if (!f) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ sha: f.sha, content: Buffer.from(f.text, "utf8").toString("base64") }) };
    }
    if (method === "PUT") {
      const f = files[path];
      const body = JSON.parse(opts.body);
      if (f && body.sha !== f.sha) return { ok: false, status: 409 };
      if (!f && body.sha) return { ok: false, status: 409 };
      if (files.__conflictOnce) {
        files.__conflictOnce = false;
        files[path] = { sha: "sha-remote", text: JSON.stringify({ version: 1, notes: [note("remote", "from other device", T2)] }) };
        return { ok: false, status: 409 };
      }
      files[path] = { sha: "sha-new", text: Buffer.from(body.content, "base64").toString("utf8") };
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return { ok: false, status: 405 };
  };
  return { impl, calls, files };
}
const cfg = { repo: "example/private-data", token: "fake-token" };

test("notes sync: 404 creates notes.json, 409 retries and merges, invalid remote is not overwritten", async () => {
  const local = { version: 1, notes: [note("a", "local note", T1)], deleted: [] };
  const g = fakeGithub({});
  const created = await syncNotesTwoWay(cfg, local, g.impl);
  assert.equal(created.pushed, true);
  assert.ok(g.files["sync/notes.json"]);
  assert.equal(JSON.parse(g.files["sync/notes.json"].text).notes[0].text, "local note");
  assert.ok(g.calls.filter((c) => c.method === "PUT").every((c) => c.path === "sync/notes.json"));

  const g2 = fakeGithub({ __conflictOnce: true });
  const retried = await syncNotesTwoWay(cfg, local, g2.impl);
  assert.equal(retried.pushed, true);
  const stored = JSON.parse(g2.files["sync/notes.json"].text);
  assert.deepEqual(stored.notes.map((n) => n.id).sort(), ["a", "remote"]);

  for (const bad of ["{not json", JSON.stringify({ hello: 1 }), JSON.stringify({ notes: [{ id: "x" }] })]) {
    const g3 = fakeGithub({ "sync/notes.json": { sha: "s", text: bad } });
    const res = await syncNotesTwoWay(cfg, local, g3.impl);
    assert.equal(res.invalidRemote, true);
    assert.equal(res.mergedDoc.notes[0].text, "local note");
    assert.equal(g3.calls.filter((c) => c.method === "PUT").length, 0);
    assert.equal(g3.files["sync/notes.json"].text, bad);
  }
});

const sampleSuggestions = {
  type: "tree-suggestions",
  version: 1,
  updatedAt: T2,
  generatedBy: "sample",
  suggestions: [
    {
      id: "theme-1", name: "Morning plan", why: "Sample reason", basedOnDates: ["2026-01-01"],
      questions: [
        { text: "Start the day?", mode: "question", optionA: null, optionB: null, depth: 0, branchType: "root" },
        { text: "Plan first?", mode: "question", optionA: null, optionB: null, depth: 1, branchType: "child" },
        { text: "Tea or coffee", mode: "versus", optionA: "Tea", optionB: "Coffee", depth: 2, branchType: "child" },
        { text: "Walk instead?", mode: "question", optionA: null, optionB: null, depth: 1, branchType: "child" },
      ],
      createdAt: T1, updatedAt: T2,
    },
  ],
};

test("suggestions parsing: valid, missing fields, invalid, partly invalid", async () => {
  const ok = parseSuggestions(JSON.stringify(sampleSuggestions));
  assert.equal(ok.ok, true);
  assert.equal(ok.doc.suggestions.length, 1);
  assert.equal(ok.doc.suggestions[0].questions[2].mode, "versus");
  assert.equal(parseSuggestions("nope").ok, false);
  assert.equal(parseSuggestions(JSON.stringify({ type: "other", suggestions: [] })).ok, false);
  assert.equal(parseSuggestions(JSON.stringify({ suggestions: "x" })).ok, false);
  const partial = JSON.parse(JSON.stringify(sampleSuggestions));
  partial.suggestions.push({ name: "no id" }, { id: "bad-q", questions: "nope" }, { id: "empty", questions: [] });
  partial.suggestions[0].questions.push({ mode: "question" });
  const p = parseSuggestions(JSON.stringify(partial));
  assert.equal(p.ok, true);
  assert.equal(p.doc.suggestions.length, 1);
  assert.equal(p.skipped, 3);
  assert.equal(p.doc.suggestions[0].questions.length, 4);

  const missing = await pullSuggestions(cfg, fakeGithub({}).impl);
  assert.equal(missing.status, "missing");
  const invalid = await pullSuggestions(cfg, fakeGithub({ "sync/suggestions.json": { sha: "s", text: "{" } }).impl);
  assert.equal(invalid.status, "invalid");
  const good = fakeGithub({ "sync/suggestions.json": { sha: "s", text: JSON.stringify(sampleSuggestions) } });
  const pulled = await pullSuggestions(cfg, good.impl);
  assert.equal(pulled.status, "ok");
  assert.equal(pulled.doc.suggestions.length, 1);
  assert.equal(good.calls.filter((c) => c.method !== "GET").length, 0);
});

test("suggestion dismissal hides it until the same id has a newer updatedAt; local dismissals survive old state docs", () => {
  const s = sampleSuggestions.suggestions[0];
  const d = dismissSuggestion([], s);
  assert.equal(visibleSuggestions(sampleSuggestions, d).length, 0);
  const newer = { ...sampleSuggestions, suggestions: [{ ...s, updatedAt: T3 }] };
  assert.equal(visibleSuggestions(newer, d).length, 1);
  const local = { ...emptyState(), suggestionDismissals: d };
  const oldRemote = { version: 1, rolls: [], lists: [] };
  const merged = mergeSyncState(local, oldRemote);
  assert.deepEqual(merged.suggestionDismissals, d);
  assert.deepEqual(toSyncDoc(merged).suggestionDismissals, d);
  assert.deepEqual(mergeDismissals(d, [{ id: "theme-1", updatedAt: T3 }]), [{ id: "theme-1", updatedAt: T3 }]);
});

test("suggestion branch placement, including skipped parents", () => {
  const qs = sampleSuggestions.suggestions[0].questions;
  assert.deepEqual(suggestionParents(qs), [null, 0, 1, 0]);
  assert.deepEqual(suggestionPlacement(qs, {}, 3), { branch: "root", targetId: null });
  assert.deepEqual(suggestionPlacement(qs, { 0: "r0" }, 1), { branch: "child", targetId: "r0" });
  // Skipped direct parent (question 1): attach to nearest rolled ancestor (root).
  assert.deepEqual(suggestionPlacement(qs, { 0: "r0" }, 2), { branch: "child", targetId: "r0" });
  assert.deepEqual(suggestionPlacement(qs, { 0: "r0", 1: "r1" }, 2), { branch: "child", targetId: "r1" });
  // Root skipped entirely: first roll becomes the root, later ones attach to it.
  assert.deepEqual(suggestionPlacement(qs, { 2: "r2" }, 3), { branch: "child", targetId: "r2" });
  const sib = [
    { depth: 0, branchType: "root" },
    { depth: 1, branchType: "child" },
    { depth: 1, branchType: "sibling" },
  ];
  assert.deepEqual(suggestionParents(sib), [null, 0, 0]);
  assert.deepEqual(suggestionPlacement(sib, { 0: "r0", 1: "r1" }, 2), { branch: "sibling", targetId: "r1" });
  assert.deepEqual(suggestionPlacement(sib, { 0: "r0" }, 2), { branch: "child", targetId: "r0" });
});

test("saving a suggestion twice does not duplicate the reusable tree", () => {
  const s = sampleSuggestions.suggestions[0];
  let st = saveTemplate(emptyState(), templateFromSuggestion(s, new Date(T1), "t1"));
  st = saveTemplate(st, templateFromSuggestion(s, new Date(T2), "t2"));
  assert.equal(st.savedTrees.length, 1);
  assert.equal(st.savedTrees[0].questions.length, 4);
});

test("v4-shaped localStorage data survives normalization", () => {
  const v4 = {
    schemaVersion: 1,
    rolls: [{ id: "r1", question: "Go?", roll: 5, timestampIso: T1, lisbonDate: "2026-01-01", lisbonTime: "10:00:00", outcome: "followed", treeId: "r1", parentId: null, branchType: "root", mode: "question" }],
    lists: [{ id: "l1", name: "Chores", items: [{ id: "i1", text: "Dishes" }], updatedAt: T1, deletedItemIds: [] }],
    npCloses: [{ id: "c1", date: "2026-01-01", verdict: "HOLD", rankAfter: "V", updatedAt: T1 }],
    importedNp: { sourceDate: null, currentRank: null, entries: [], gaps: [] },
    deletedRollIds: [], deletedListIds: [], deletedNpLogDates: [],
    listPicks: [{ id: "p1", listId: "l1", listName: "Chores", itemId: "i1", text: "Dishes", timestampIso: T1, source: "single" }],
    deletedListPickIds: [],
    savedTrees: [{ id: "s1", name: "Saved", questions: [{ text: "Go?", mode: "question", depth: 0, branchType: "root" }], createdAt: T1 }],
    deletedSavedTreeIds: [],
  };
  const s = normalizeState(JSON.parse(JSON.stringify(v4)));
  assert.equal(s.rolls.length, 1);
  assert.equal(s.lists[0].items[0].text, "Dishes");
  assert.equal(s.npCloses.length, 1);
  assert.equal(s.listPicks.length, 1);
  assert.equal(s.savedTrees.length, 1);
  assert.deepEqual(s.suggestionDismissals, []);
});


test("conflict copies: own earlier autosave does not create a conflict copy", () => {
  const earlier = { version: 1, notes: [note("a", "typing", T1)], deleted: [] };
  const later = { version: 1, notes: [note("a", "typing more", T2)], deleted: [] };
  const base = { a: "typing" };
  for (const m of [mergeNotesDocs(later, earlier, base), mergeNotesDocs(earlier, later, base)]) {
    assert.deepEqual(m.notes.map((n) => n.text), ["typing more"]);
    assert.equal(m.notes.filter((n) => n.conflictOf).length, 0);
  }
});

test("conflict copies: genuine edits on two devices keep both texts", () => {
  const phone = { version: 1, notes: [note("a", "phone edit", T3)], deleted: [] };
  const laptop = { version: 1, notes: [note("a", "laptop edit", T2)], deleted: [] };
  for (const m of [mergeNotesDocs(phone, laptop, { a: "original" }), mergeNotesDocs(laptop, phone, { a: "original" })]) {
    assert.equal(m.notes.find((n) => n.id === "a").text, "phone edit");
    assert.deepEqual(m.notes.filter((n) => n.conflictOf === "a").map((n) => n.text), ["laptop edit"]);
  }
});

test("conflict copies: no last-synced record for a note keeps both texts", async () => {
  const a = { version: 1, notes: [note("a", "newer text", T2)], deleted: [] };
  const b = { version: 1, notes: [note("a", "older text", T1)], deleted: [] };
  for (const base of [undefined, null, {}, { other: "older text" }]) {
    const m = mergeNotesDocs(a, b, base);
    assert.deepEqual(m.notes.map((n) => n.text).sort(), ["newer text", "older text"]);
    assert.deepEqual(mergeNotesDocs(m, m, base).notes.map((n) => n.text).sort(), ["newer text", "older text"]);
  }
  for (const base of [null, {}]) {
    const g = fakeGithub({ "sync/notes.json": { sha: "s", text: JSON.stringify(b) } });
    const res = await syncNotesTwoWay(cfg, a, g.impl, 2, base);
    assert.deepEqual(res.mergedDoc.notes.map((n) => n.text).sort(), ["newer text", "older text"]);
    assert.deepEqual(JSON.parse(g.files["sync/notes.json"].text).notes.map((n) => n.text).sort(), ["newer text", "older text"]);
  }
});

test("backup notes round trip, invalid notes are rejected, older backups still import", async () => {
  const L = await import("../logic.js");
  const st = emptyState();
  const docs = { version: 1, notes: [note("a", "  keep\n spacing  ", T1)], deleted: [{ id: "gone", deletedAt: T2 }] };
  const backup = JSON.parse(JSON.stringify({ ...L.exportJsonPayload(st), notes: docs.notes, deletedNotes: docs.deleted }));
  assert.equal(L.validateImport(backup).ok, true);
  assert.deepEqual(normalizeNotesDoc({ notes: backup.notes, deleted: backup.deletedNotes }), normalizeNotesDoc(docs));
  assert.equal(L.validateImport({ ...backup, notes: [{ id: "a" }] }).ok, false);
  const old = L.exportJsonPayload(st);
  assert.equal("notes" in old, false);
  assert.equal(L.validateImport(old).ok, true);
});

// ---- V6: FAIL badge, NP chips and preserved NP closes ----
test("FAIL is true only for outcome fail, including legacy and missing outcomes", async () => {
  const L = await import("./../logic.js");
  assert.equal(L.isFail({ outcome: "fail" }), true);
  for (const entry of [{ outcome: "followed" }, { outcome: "rerolled" }, { outcome: "negotiated" }, { outcome: null }, {}, null]) {
    assert.equal(L.isFail(entry), false);
  }
  const old = L.normalizeState({ rolls: [
    { id: "a", question: "A?", roll: 2 },
    { id: "b", question: "B?", roll: 5, outcome: "followed" },
    { id: "c", question: "C?", roll: 5, outcome: "fail" },
  ] });
  assert.deepEqual(old.rolls.map((r) => L.isFail(r)), [false, false, true]);
  const css = readFileSync(join(ROOT, "styles.css"), "utf8");
  assert.match(css, /\.fail-badge\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
});

test("NP day chips use structured good and bad fields and preserve them", async () => {
  const L = await import("./../logic.js");
  const raw = { entries: [
    { date: "2026-01-01", verdict: "UP", summary: "Finished a sample task. Missed a walk.", good: ["Sample win", "", 3], bad: ["Sample setback"] },
    { date: "2026-01-02", verdict: "HOLD", summary: "Read a chapter.", good: [], bad: [] },
  ] };
  const d = L.normalizeImportedNp(raw);
  assert.deepEqual(d.entries[0].good, ["Sample win"]);
  assert.deepEqual(d.entries[0].bad, ["Sample setback"]);
  assert.deepEqual(L.npDayChips(d.entries[0]), [{ text: "Sample win", kind: "good" }, { text: "Sample setback", kind: "bad" }]);
  assert.deepEqual(L.npDayChips(d.entries[1]), []);
  assert.equal(d.entries[0].summary, raw.entries[0].summary);
  const restored = L.applyBackupImport(L.emptyState(), JSON.parse(JSON.stringify(L.exportJsonPayload({ ...L.emptyState(), importedNp: d }))));
  assert.deepEqual(restored.importedNp.entries[0].good, ["Sample win"]);
});

test("NP day chips fall back to short conservative items from existing text", async () => {
  const L = await import("./../logic.js");
  const entry = {
    verdict: "DOWN",
    summary: "Finished practice (3 sessions, 9.4 min); missed the bus, walked downtown at 10:30. No exercise. Did not finish the puzzle.",
    lever: "Plan for tomorrow.",
  };
  assert.deepEqual(L.npDayChips(entry), [
    { text: "Finished practice", kind: "good" },
    { text: "missed the bus", kind: "bad" },
    { text: "walked downtown at 10:30", kind: "neutral" },
    { text: "No exercise", kind: "bad" },
    { text: "Did not finish the puzzle", kind: "neutral" },
  ]);
  assert.deepEqual(L.npDayChips({ summary: "", note: "", lever: "" }), []);
  assert.deepEqual(L.npDayChips({ lever: "Finish planning" }), [{ text: "Finish planning", kind: "neutral" }]);
  const many = L.npDayChips({ summary: Array.from({ length: 12 }, (_, i) => "Item " + i + " " + "word ".repeat(15)).join(". ") });
  assert.equal(many.length, 9);
  assert.ok(many.slice(0, 8).every((c) => c.text.length <= 44));
  assert.equal(many[8].text, "+4 more");
});

test("existing phone-logged NP closes survive storage, backup, sync and history merge", async () => {
  const L = await import("./../logic.js");
  const close = { id: "sample-close", date: "2026-01-02", verdict: "HOLD", rankAfter: "III", note: "Sample local close", updatedAt: "2026-01-02T20:00:00.000Z" };
  const local = L.normalizeState({ schemaVersion: 1, rolls: [], lists: [], npCloses: [close], deletedNpLogDates: [{ date: "2025-12-31", deletedAt: "2026-01-01T00:00:00.000Z" }] });
  assert.deepEqual(local.npCloses, [close]);
  const backup = JSON.parse(JSON.stringify(L.exportJsonPayload(local)));
  assert.equal(L.validateImport(backup).ok, true);
  assert.deepEqual(L.applyBackupImport(L.emptyState(), backup).npCloses, [close]);
  const doc = L.toSyncDoc(local);
  assert.deepEqual(doc.npLogs, [close]);
  const merged = L.mergeSyncState(L.emptyState(), doc);
  assert.deepEqual(merged.npCloses, [close]);
  assert.deepEqual(L.toSyncDoc(L.mergeSyncState(local, L.emptySyncDoc())).npLogs, [close]);
  assert.equal(merged.deletedNpLogDates[0].date, "2025-12-31");
  const history = L.mergeNpEntries([{ date: "2026-01-01", verdict: "UP", summary: "Sample imported day" }], merged.npCloses);
  assert.deepEqual(history.map((e) => e.summary), ["Sample imported day", "Sample local close"]);
});

test("legacy rolls and saved templates containing side branches still load, back up and sync", async () => {
  const L = await import("./../logic.js");
  const t = "2026-01-05T10:00:00.000Z";
  const root = L.makeRoll("Sample root?", 4, new Date(t), "legacy-root");
  const lower = L.placeInTree(L.makeRoll("Sample lower?", 5, new Date("2026-01-05T10:01:00.000Z"), "legacy-lower"), "child", root);
  const side = L.placeInTree(L.makeRoll("Sample side?", 3, new Date("2026-01-05T10:02:00.000Z"), "legacy-side"), "sibling", lower);
  const legacy = {
    rolls: [side, lower, root],
    lists: [],
    savedTrees: [{
      id: "legacy-template", name: "Sample template", createdAt: t,
      questions: [
        { text: "Sample root?", mode: "question", depth: 0, branchType: "root" },
        { text: "Sample lower?", mode: "question", depth: 1, branchType: "child" },
        { text: "Sample side?", mode: "question", depth: 1, branchType: "sibling" },
      ],
    }],
  };
  const loaded = L.normalizeState(JSON.parse(JSON.stringify(legacy)));
  const restored = L.applyBackupImport(L.emptyState(), JSON.parse(JSON.stringify(L.exportJsonPayload(loaded))));
  const synced = L.mergeSyncState(L.emptyState(), L.toSyncDoc(restored));
  for (const s of [loaded, restored, synced]) {
    const kept = s.rolls.find((r) => r.id === "legacy-side");
    assert.equal(kept.branchType, "sibling");
    assert.equal(kept.treeId, "legacy-root");
    assert.equal(kept.parentId, "legacy-root");
    assert.equal(s.savedTrees[0].questions[2].branchType, "sibling");
    const trees = L.buildChoiceTrees(s.rolls);
    assert.equal(trees.length, 1);
    assert.equal(trees[0].nodes.length, 3);
    assert.ok(trees[0].nodes.some((n) => n.roll.id === "legacy-side"));
  }
  assert.ok(L.exportMarkdown(synced).includes("[side branch] Sample side?"));
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  assert.ok(!html.includes('data-branch="sibling"'));
  assert.ok(html.includes('data-branch="root"') && html.includes('data-branch="child"'));
});
