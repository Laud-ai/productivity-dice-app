// Pure logic for Productivity Dice. No DOM access, so it runs in node tests too.

export const SCALE = Object.freeze({
  1: "absolutely not",
  2: "no",
  3: "no but close",
  4: "yes but barely",
  5: "yes",
  6: "absolutely",
});

export const OUTCOMES = Object.freeze(["followed", "rerolled", "negotiated"]);

export const STORAGE_KEY = "productivity-dice:v1";
export const SCHEMA_VERSION = 1;

export function labelFor(roll) {
  if (!Number.isInteger(roll)) throw new Error("Roll must be an integer from 1 to 6");
  const label = SCALE[roll];
  if (!label) throw new Error("Roll must be an integer from 1 to 6");
  return label;
}

// Unbiased d6 using rejection sampling on 32-bit random values.
export function rollD6(cryptoObj = globalThis.crypto) {
  const limit = Math.floor(0x100000000 / 6) * 6; // largest multiple of 6 below 2^32
  const buf = new Uint32Array(1);
  for (;;) {
    cryptoObj.getRandomValues(buf);
    if (buf[0] < limit) return (buf[0] % 6) + 1;
  }
}

// Uniform integer in [0, n) with rejection sampling.
export function randomIndex(n, cryptoObj = globalThis.crypto) {
  if (!Number.isInteger(n) || n <= 0) throw new Error("n must be a positive integer");
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    cryptoObj.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Lisbon",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Lisbon",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

// Returns { lisbonDate: "YYYY-MM-DD", lisbonTime: "HH:MM:SS" } in Europe/Lisbon.
export function lisbonParts(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return { lisbonDate: dateFmt.format(d), lisbonTime: timeFmt.format(d) };
}

export function newId(cryptoObj = globalThis.crypto) {
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") return cryptoObj.randomUUID();
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

export function makeRoll(question, roll, now = new Date(), id = newId()) {
  const q = String(question ?? "").trim();
  const { lisbonDate, lisbonTime } = lisbonParts(now);
  return {
    id,
    question: q,
    roll,
    label: labelFor(roll),
    timestampIso: now.toISOString(),
    lisbonTime,
    lisbonDate,
    outcome: "followed",
    updatedAt: now.toISOString(),
    treeId: id,
    parentId: null,
    branchType: "root",
    mode: "question",
  };
}

// Versus roll: Option A wins on 4-6, Option B wins on 1-3. Same 1-6 scale.
export function makeVersusRoll(optionA, optionB, roll, now = new Date(), id = newId()) {
  const a = String(optionA ?? "").trim();
  const b = String(optionB ?? "").trim();
  const base = makeRoll(a + " vs " + b, roll, now, id);
  return { ...base, mode: "versus", optionA: a, optionB: b };
}

export function versusWinner(roll) {
  return roll >= 4 ? "A" : "B";
}

export function versusWinnerText(entry) {
  const side = versusWinner(entry.roll);
  const name = side === "A" ? entry.optionA : entry.optionB;
  return "Option " + side + " wins: " + name;
}

// Place a new roll in a choice tree.
// branch: "root" | "child" (lower branch of target) | "sibling" (side branch of target).
export function placeInTree(entry, branch, target) {
  if (!target || branch === "root" || (branch !== "child" && branch !== "sibling")) {
    return { ...entry, treeId: entry.id, parentId: null, branchType: "root" };
  }
  const treeId = target.treeId || target.id;
  if (branch === "child") return { ...entry, treeId, parentId: target.id, branchType: "child" };
  return { ...entry, treeId, parentId: target.parentId || null, branchType: "sibling" };
}

// FAIL toggle: switches between "followed" and "fail".
export function toggleFail(entry, now = new Date()) {
  return { ...entry, outcome: entry.outcome === "fail" ? "followed" : "fail", updatedAt: now.toISOString() };
}

export function isFail(entry) {
  return !!entry && entry.outcome === "fail";
}

// Missing, null or legacy outcomes all count as followed. Only "fail" is a FAIL.
export function failSummary(rolls) {
  const list = rolls || [];
  const fails = list.filter(isFail).sort((a, b) => String(b.timestampIso).localeCompare(String(a.timestampIso)));
  return { total: list.length, fails: fails.length, followed: list.length - fails.length, failRolls: fails };
}

// Toggle an outcome tag. Tapping the active tag clears it. Unknown tags are rejected.
export function toggleOutcome(entry, outcome) {
  if (!OUTCOMES.includes(outcome)) throw new Error("Unknown outcome: " + outcome);
  return { ...entry, outcome: entry.outcome === outcome ? null : outcome, updatedAt: new Date().toISOString() };
}

export function emptyImportedNp() {
  return { sourceDate: null, currentRank: null, entries: [], gaps: [] };
}

export function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    rolls: [],
    lists: [],
    npCloses: [],
    importedNp: emptyImportedNp(),
    deletedRollIds: [],
    deletedListIds: [],
    deletedNpLogDates: [],
    listPicks: [],
    deletedListPickIds: [],
    savedTrees: [],
    deletedSavedTreeIds: [],
    suggestionDismissals: [],
  };
}

// ---- Lists ----

function nowIso() {
  return new Date().toISOString();
}

export function addList(state, name, id = newId()) {
  const n = String(name ?? "").trim();
  if (!n) return state;
  return { ...state, lists: [...state.lists, { id, name: n, items: [], updatedAt: nowIso(), deletedItemIds: [] }] };
}

export function renameList(state, listId, name) {
  const n = String(name ?? "").trim();
  if (!n) return state;
  return { ...state, lists: state.lists.map((l) => (l.id === listId ? { ...l, name: n, updatedAt: nowIso() } : l)) };
}

export function deleteList(state, listId) {
  const existed = state.lists.some((l) => l.id === listId);
  return {
    ...state,
    lists: state.lists.filter((l) => l.id !== listId),
    deletedListIds: existed ? addTombstone(state.deletedListIds, listId) : (state.deletedListIds || []),
  };
}

// Split bulk text into items, one per line, trimmed, dropping blanks.
export function parseBulkItems(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((s) => s.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);
}

export function addItems(state, listId, texts, idFn = newId) {
  const clean = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t ?? "").trim()).filter(Boolean);
  if (!clean.length) return state;
  return {
    ...state,
    lists: state.lists.map((l) =>
      l.id === listId ? { ...l, items: [...l.items, ...clean.map((text) => ({ id: idFn(), text, updatedAt: nowIso() }))], updatedAt: nowIso() } : l
    ),
  };
}

export function editItem(state, listId, itemId, text) {
  const t = String(text ?? "").trim();
  if (!t) return state;
  return {
    ...state,
    lists: state.lists.map((l) =>
      l.id === listId ? { ...l, items: l.items.map((it) => (it.id === itemId ? { ...it, text: t, updatedAt: nowIso() } : it)), updatedAt: nowIso() } : l
    ),
  };
}

export function deleteItem(state, listId, itemId) {
  return {
    ...state,
    lists: state.lists.map((l) =>
      l.id === listId && l.items.some((it) => it.id === itemId)
        ? { ...l, items: l.items.filter((it) => it.id !== itemId), deletedItemIds: addTombstone(l.deletedItemIds, itemId), updatedAt: nowIso() }
        : l
    ),
  };
}

// All items across all lists, each tagged with its list.
export function allItems(lists) {
  const out = [];
  for (const l of lists) for (const it of l.items) out.push({ listId: l.id, listName: l.name, itemId: it.id, text: it.text });
  return out;
}

// Pick one entry uniformly. Avoids repeating previousItemId back to back when more than one candidate exists.
// Returns the chosen entry or null if there are no candidates.
export function pickRandom(candidates, previousItemId = null, cryptoObj = globalThis.crypto) {
  if (!candidates.length) return null;
  let pool = candidates;
  if (previousItemId != null && candidates.length > 1) {
    const filtered = candidates.filter((c) => c.itemId !== previousItemId);
    if (filtered.length) pool = filtered;
  }
  return pool[randomIndex(pool.length, cryptoObj)];
}

export function pickFromList(lists, listId, previousItemId = null, cryptoObj = globalThis.crypto) {
  const list = lists.find((l) => l.id === listId);
  if (!list) return null;
  return pickRandom(
    list.items.map((it) => ({ listId: list.id, listName: list.name, itemId: it.id, text: it.text })),
    previousItemId,
    cryptoObj
  );
}

export function pickFromAll(lists, previousItemId = null, cryptoObj = globalThis.crypto) {
  return pickRandom(allItems(lists), previousItemId, cryptoObj);
}

// ---- Persistence helpers ----

export function normalizeState(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== "object") return s;
  if (Array.isArray(raw.rolls)) {
    s.rolls = raw.rolls
      .filter((r) => r && Number.isInteger(r.roll) && r.roll >= 1 && r.roll <= 6)
      .map((r) => {
        const d = r.timestampIso ? new Date(r.timestampIso) : null;
        const parts = d && !isNaN(d) ? lisbonParts(d) : { lisbonDate: r.lisbonDate || "", lisbonTime: r.lisbonTime || "" };
        return {
          id: String(r.id ?? newId()),
          question: String(r.question ?? ""),
          roll: r.roll,
          label: labelFor(r.roll),
          timestampIso: r.timestampIso ?? null,
          lisbonDate: parts.lisbonDate,
          lisbonTime: parts.lisbonTime,
          outcome: typeof r.outcome === "string" && r.outcome ? r.outcome : "followed",
          updatedAt: validIso(r.updatedAt) || r.timestampIso || null,
          treeId: typeof r.treeId === "string" && r.treeId ? r.treeId : String(r.id ?? ""),
          parentId: typeof r.parentId === "string" && r.parentId ? r.parentId : null,
          branchType: ["root", "child", "sibling"].includes(r.branchType) ? r.branchType : (typeof r.parentId === "string" && r.parentId ? "child" : "root"),
          mode: r.mode === "versus" ? "versus" : "question",
          ...(r.mode === "versus" ? { optionA: String(r.optionA ?? ""), optionB: String(r.optionB ?? "") } : {}),
        };
      });
  }
  if (Array.isArray(raw.lists)) {
    s.lists = raw.lists
      .filter((l) => l && typeof l === "object")
      .map((l) => ({
        id: String(l.id ?? newId()),
        name: String(l.name ?? "Untitled list"),
        items: Array.isArray(l.items)
          ? l.items
              .map((it) => (typeof it === "string" ? { id: newId(), text: it } : it))
              .filter((it) => it && String(it.text ?? "").trim())
              .map((it) => ({ id: String(it.id ?? newId()), text: String(it.text).trim() }))
          : [],
        updatedAt: validIso(l.updatedAt),
        deletedItemIds: normalizeTombstones(l.deletedItemIds),
      }));
  }
  s.npCloses = normalizeNpCloses(raw.npCloses ?? raw.npLogs);
  for (const r of s.rolls) if (!r.treeId) r.treeId = r.id;
  s.listPicks = normalizeListPicks(raw.listPicks);
  s.deletedListPickIds = normalizeTombstones(raw.deletedListPickIds);
  s.savedTrees = normalizeSavedTrees(raw.savedTrees);
  s.deletedSavedTreeIds = normalizeTombstones(raw.deletedSavedTreeIds);
  s.deletedRollIds = normalizeTombstones(raw.deletedRollIds);
  s.deletedListIds = normalizeTombstones(raw.deletedListIds);
  s.deletedNpLogDates = normalizeTombstones(raw.deletedNpLogDates, true);
  s.importedNp = normalizeImportedNp(raw.importedNp);
  s.suggestionDismissals = normalizeDismissals(raw.suggestionDismissals);
  return s;
}

// ---- Noble Phantasm (NP) logic ----

export const VERDICTS = Object.freeze(["UP", "HOLD", "DOWN"]);

const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };

export function romanToInt(s) {
  if (typeof s !== "string" || !/^[IVXLCDM]+$/.test(s)) return null;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN_VALUES[s[i]];
    const next = ROMAN_VALUES[s[i + 1]] || 0;
    n += v < next ? -v : v;
  }
  return n;
}

export function intToRoman(n) {
  if (!Number.isInteger(n) || n < 1) return null;
  const table = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, r] of table) while (n >= v) { out += r; n -= v; }
  return out;
}

// UP +1, HOLD +0, DOWN -1, never below I.
export function stepRank(rankBefore, verdict) {
  const n = romanToInt(rankBefore);
  if (n == null || !VERDICTS.includes(verdict)) return null;
  const next = verdict === "UP" ? n + 1 : verdict === "DOWN" ? Math.max(1, n - 1) : n;
  return intToRoman(next);
}

const DAY_MS = 86400000;
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY_MS);
}
export function addDays(date, n) {
  return new Date(Date.parse(date + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
}

// Clean NP closes logged on the phone: [{ id, date, verdict, rankAfter, note }]
export function normalizeNpCloses(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((c) => c && /^\d{4}-\d{2}-\d{2}$/.test(c.date) && VERDICTS.includes(c.verdict))
    .map((c) => ({
      id: String(c.id ?? newId()),
      date: c.date,
      verdict: c.verdict,
      rankAfter: romanToInt(c.rankAfter) ? c.rankAfter : null,
      note: String(c.note ?? "").trim(),
      updatedAt: validIso(c.updatedAt),
      ...(Array.isArray(c.good) ? { good: npTagList(c.good) } : {}),
      ...(Array.isArray(c.bad) ? { bad: npTagList(c.bad) } : {}),
    }));
}

// Merge seed entries with local closes. A local close on a seed date replaces that seed entry.
// Local closes get rankBefore from the previous entry, and rankAfter by stepping unless set by hand.
export function mergeNpEntries(seedEntries, localCloses) {
  const byDate = new Map();
  for (const e of seedEntries || []) byDate.set(e.date, { ...e, source: "log" });
  for (const c of normalizeNpCloses(localCloses)) {
    byDate.set(c.date, {
      date: c.date,
      verdict: c.verdict,
      rankBefore: null,
      rankAfter: c.rankAfter,
      summary: c.note,
      lever: "",
      note: "",
      source: "local",
      id: c.id,
      manualRank: !!c.rankAfter,
      ...(Array.isArray(c.good) ? { good: c.good } : {}),
      ...(Array.isArray(c.bad) ? { bad: c.bad } : {}),
    });
  }
  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  let prev = null;
  for (const e of sorted) {
    if (e.source === "local") {
      const contiguous = prev && daysBetween(prev.date, e.date) === 1;
      e.rankBefore = contiguous ? prev.rankAfter : prev ? prev.rankAfter : null;
      if (!e.manualRank) e.rankAfter = e.rankBefore ? stepRank(e.rankBefore, e.verdict) : null;
    }
    if (e.rankAfter) prev = e;
  }
  return sorted;
}

function bestStreak(entries, keep) {
  let best = { length: 0, start: null, end: null };
  let cur = { length: 0, start: null, end: null };
  let prevDate = null;
  for (const e of entries) {
    const consecutive = prevDate !== null && daysBetween(prevDate, e.date) === 1;
    if (keep(e)) {
      if (cur.length && consecutive) cur = { length: cur.length + 1, start: cur.start, end: e.date };
      else cur = { length: 1, start: e.date, end: e.date };
      if (cur.length > best.length) best = { ...cur };
    } else {
      cur = { length: 0, start: null, end: null };
    }
    prevDate = e.date;
  }
  return best;
}

export function computeNpStats(entries) {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const counts = { UP: 0, HOLD: 0, DOWN: 0 };
  for (const e of sorted) if (counts[e.verdict] != null) counts[e.verdict]++;
  let highest = { rank: null, value: 0, dates: [] };
  for (const e of sorted) {
    const v = romanToInt(e.rankAfter);
    if (v == null) continue;
    if (v > highest.value) highest = { rank: e.rankAfter, value: v, dates: [e.date] };
    else if (v === highest.value && !highest.dates.includes(e.date)) highest.dates.push(e.date);
  }
  const last = sorted.length ? sorted[sorted.length - 1] : null;
  let current = null;
  for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i].rankAfter) { current = sorted[i].rankAfter; break; }
  return {
    currentRank: current,
    totalDays: sorted.length,
    counts,
    highestRank: highest.rank,
    highestRankDates: highest.dates,
    bestUpStreak: bestStreak(sorted, (e) => e.verdict === "UP"),
    bestNonDownStreak: bestStreak(sorted, (e) => e.verdict !== "DOWN"),
    latest: last,
  };
}

export function getUpDayHighlights(entries) {
  return entries
    .filter((e) => e.verdict === "UP")
    .sort((a, b) => b.date.localeCompare(a.date));
}

// Group rolls into chains: consecutive rolls (by time) within maxGapMinutes belong together.
export function inferQuestionChains(rolls, maxGapMinutes = 15) {
  const sorted = rolls
    .filter((r) => r && r.timestampIso && !isNaN(Date.parse(r.timestampIso)))
    .sort((a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso));
  const chains = [];
  let cur = null;
  for (const r of sorted) {
    const t = Date.parse(r.timestampIso);
    if (cur && t - cur._lastT <= maxGapMinutes * 60000) {
      cur.rolls.push(r);
    } else {
      cur = { rolls: [r], _lastT: 0 };
      chains.push(cur);
    }
    cur._lastT = t;
  }
  return chains.map((c, i) => {
    const first = c.rolls[0];
    const last = c.rolls[c.rolls.length - 1];
    const outcomes = { followed: 0, rerolled: 0, negotiated: 0, untagged: 0 };
    for (const r of c.rolls) outcomes[r.outcome && outcomes[r.outcome] != null ? r.outcome : "untagged"]++;
    return {
      index: i + 1,
      lisbonDate: first.lisbonDate,
      startLisbonTime: first.lisbonTime,
      endLisbonTime: last.lisbonTime,
      endLisbonDate: last.lisbonDate,
      rollCount: c.rolls.length,
      outcomes,
      rolls: c.rolls,
    };
  });
}

export function normalizeQuestion(q) {
  return String(q ?? "")
    .toLowerCase()
    .replace(/[?!.,;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function topCounts(map, limit) {
  return [...map.entries()]
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, limit);
}

function rate(rolls) {
  const tagged = rolls.filter((r) => r.outcome);
  const followed = rolls.filter((r) => r.outcome === "followed").length;
  return {
    rolls: rolls.length,
    tagged: tagged.length,
    followed,
    followedOfTagged: tagged.length ? followed / tagged.length : null,
    followedOfAll: rolls.length ? followed / rolls.length : null,
  };
}

// Reflection on question order: rolls on days whose NP close is UP, compared with all rolls.
export function analyzeUpDayPatterns(rolls, npEntries, maxGapMinutes = 15) {
  const upDates = new Set(npEntries.filter((e) => e.verdict === "UP").map((e) => e.date));
  const chains = inferQuestionChains(rolls, maxGapMinutes);
  const upChains = chains.filter((c) => upDates.has(c.lisbonDate));
  const upRolls = rolls.filter((r) => upDates.has(r.lisbonDate));
  if (!upRolls.length) {
    return { hasData: false, upDayRolls: 0, upDayChains: 0, totalRolls: rolls.length, starters: [], sequences: [], upDayFollow: null, overallFollow: rate(rolls) };
  }
  const starters = new Map();
  const sequences = new Map();
  for (const c of upChains) {
    const qs = c.rolls.map((r) => normalizeQuestion(r.question)).filter(Boolean);
    if (qs.length) starters.set(qs[0], (starters.get(qs[0]) || 0) + 1);
    for (let i = 0; i + 1 < qs.length; i++) {
      const key = qs[i] + " -> " + qs[i + 1];
      sequences.set(key, (sequences.get(key) || 0) + 1);
    }
  }
  return {
    hasData: true,
    upDayRolls: upRolls.length,
    upDayChains: upChains.length,
    totalRolls: rolls.length,
    starters: topCounts(starters, 5),
    sequences: topCounts(sequences, 5),
    upDayFollow: rate(upRolls),
    overallFollow: rate(rolls),
  };
}

// Chart model: one point per logged day, x = days since first logged day, gaps listed separately.
export function buildChartModel(entries, gaps = []) {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) return { points: [], gaps: [], maxRank: 1, days: 0, start: null, end: null };
  const start = sorted[0].date;
  const end = sorted[sorted.length - 1].date;
  let maxRank = 1;
  const points = sorted.map((e) => {
    const v = romanToInt(e.rankAfter) || 1;
    if (v > maxRank) maxRank = v;
    return { date: e.date, day: daysBetween(start, e.date), rank: v, rankLabel: e.rankAfter, verdict: e.verdict, source: e.source || "log" };
  });
  return { points, gaps: gaps.map((g) => ({ ...g, fromDay: daysBetween(start, g.from), toDay: daysBetween(start, g.to) })), maxRank, days: daysBetween(start, end), start, end };
}

// ---- M3: Markdown export, import validation, local NP close deletion ----

function cleanMd(text) {
  return String(text ?? "")
    .replace(/\u2014/g, ", ")
    .replace(/\u2013/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

// Full Markdown export: dice rolls grouped by choice trees, topic lists, list picks, saved trees, phone-logged NP closes.
export function exportMarkdown(state, maxGapMinutes = 15) {
  const lines = ["# Productivity Dice export", ""];

  lines.push("## Dice rolls (choice trees)", "");
  const trees = buildChoiceTrees(state.rolls || []);
  if (!trees.length) lines.push("No rolls logged yet.", "");
  const byDate = new Map();
  for (const t of trees) {
    if (!byDate.has(t.date)) byDate.set(t.date, []);
    byDate.get(t.date).push(t);
  }
  for (const date of [...byDate.keys()].sort()) {
    lines.push("### " + date, "");
    byDate.get(date).forEach((t, i) => {
      lines.push("Tree " + (i + 1) + " (" + t.nodes.length + (t.nodes.length === 1 ? " roll" : " rolls") + ")", "");
      for (const n of t.nodes) {
        const r = n.roll;
        const indent = "  ".repeat(n.depth);
        const branch = r.branchType === "sibling" ? "[side branch] " : "";
        let text = cleanMd(r.question);
        if (r.mode === "versus") text += " [versus: " + versusWinnerText(r) + "]";
        lines.push(indent + "- " + r.lisbonTime + " | " + r.roll + " (" + r.label + ") | " + branch + text + (isFail(r) ? " | FAIL" : ""));
      }
      lines.push("");
    });
  }
  const fs = failSummary(state.rolls || []);
  if (fs.total) lines.push("Rolls followed: " + fs.followed + " of " + fs.total + ". FAIL: " + fs.fails + ".", "");

  lines.push("## Topic lists", "");
  const lists = state.lists || [];
  if (!lists.length) lines.push("No lists yet.", "");
  for (const l of lists) {
    lines.push("### " + cleanMd(l.name), "");
    if (!l.items.length) lines.push("- (no items)");
    for (const it of l.items) lines.push("- " + cleanMd(it.text));
    lines.push("");
  }

  lines.push("## List picks", "");
  const picks = [...(state.listPicks || [])].sort((a, b) => String(b.timestampIso).localeCompare(String(a.timestampIso)));
  if (!picks.length) lines.push("No list picks logged yet.", "");
  for (const p of picks) {
    lines.push("- " + p.lisbonDate + " " + p.lisbonTime + " | " + cleanMd(p.text) + " | " + cleanMd(p.listName) + " | " + p.source);
  }
  if (picks.length) lines.push("");

  lines.push("## Reusable choice trees", "");
  const saved = state.savedTrees || [];
  if (!saved.length) lines.push("No saved choice trees yet.", "");
  for (const t of saved) {
    lines.push("### " + cleanMd(t.name) + (t.fromUpDay ? " (from an UP day)" : ""), "");
    for (const q of t.questions) lines.push("  ".repeat(q.depth) + "- " + (q.branchType === "sibling" ? "[side branch] " : "") + cleanMd(q.text));
    lines.push("");
  }

  lines.push("## Phone-logged NP closes", "");
  const closes = [...(state.npCloses || [])].sort((a, b) => a.date.localeCompare(b.date));
  if (!closes.length) lines.push("No NP closes logged on this phone.", "");
  for (const c of closes) {
    lines.push("- " + c.date + " | " + c.verdict + (c.rankAfter ? ", " + c.rankAfter : "") + (c.note ? " | " + cleanMd(c.note) : ""));
  }
  if (closes.length) lines.push("");
  return lines.join("\n");
}

// Strict check before importing. Returns { ok, error, counts } and never mutates anything.
export function validateImport(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "This file is not a Productivity Dice backup." };
  }
  const hasRolls = Array.isArray(parsed.rolls);
  const hasLists = Array.isArray(parsed.lists);
  const hasCloses = Array.isArray(parsed.npCloses);
  if (!hasRolls && !hasLists && !hasCloses) {
    return { ok: false, error: "This file has no rolls, lists or NP closes. Nothing was changed." };
  }
  if (parsed.app != null && parsed.app !== "productivity-dice") {
    return { ok: false, error: "This backup comes from a different app. Nothing was changed." };
  }
  if (parsed.rolls != null && !hasRolls) return { ok: false, error: "The rolls section is damaged. Nothing was changed." };
  if (parsed.lists != null && !hasLists) return { ok: false, error: "The lists section is damaged. Nothing was changed." };
  if (parsed.npCloses != null && !hasCloses) return { ok: false, error: "The NP closes section is damaged. Nothing was changed." };
  if (hasRolls) {
    const bad = parsed.rolls.filter((r) => !(r && Number.isInteger(r.roll) && r.roll >= 1 && r.roll <= 6)).length;
    if (bad) return { ok: false, error: bad + " roll(s) in this file are invalid. Nothing was changed." };
  }
  if (hasLists) {
    const bad = parsed.lists.filter((l) => !(l && typeof l === "object" && (l.items == null || Array.isArray(l.items)))).length;
    if (bad) return { ok: false, error: bad + " list(s) in this file are invalid. Nothing was changed." };
  }
  if (hasCloses) {
    const bad = parsed.npCloses.filter((c) => !(c && typeof c.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.date) && VERDICTS.includes(c.verdict))).length;
    if (bad) return { ok: false, error: bad + " NP close(s) in this file are invalid. Nothing was changed." };
  }
  if (parsed.notes != null && !notesDocIsStrictlyValid({ notes: parsed.notes, deleted: parsed.deletedNotes })) {
    return { ok: false, error: "The notes section is damaged. Nothing was changed." };
  }
  return {
    ok: true,
    error: "",
    counts: {
      rolls: hasRolls ? parsed.rolls.length : 0,
      lists: hasLists ? parsed.lists.length : 0,
      npCloses: hasCloses ? parsed.npCloses.length : 0,
    },
  };
}

// Remove one phone-logged NP close by id, leaving a tombstone so sync does not bring it back.
// Imported history entries are not stored here, so they cannot be deleted.
export function deleteLocalNpClose(state, id) {
  const gone = (state.npCloses || []).find((c) => c.id === id);
  return {
    ...state,
    npCloses: (state.npCloses || []).filter((c) => c.id !== id),
    deletedNpLogDates: gone ? addTombstone(state.deletedNpLogDates, gone.date, true) : (state.deletedNpLogDates || []),
  };
}

// Remove one roll by id, leaving a tombstone so sync does not bring it back.
export function deleteRoll(state, id) {
  const existed = (state.rolls || []).some((r) => r.id === id);
  return {
    ...state,
    rolls: (state.rolls || []).filter((r) => r.id !== id),
    deletedRollIds: existed ? addTombstone(state.deletedRollIds, id) : (state.deletedRollIds || []),
  };
}

// Question text for tiebreaking a picked list item.
export function askDiceQuestion(itemText) {
  const t = String(itemText ?? "").trim().replace(/[?.!]+$/, "");
  return t ? "Do: " + t + "?" : "";
}

// ---- Imported NP history (private JSON imported on the device) ----

export const NP_SEED_TYPE = "np-history-seed";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function romanOrNull(v) {
  return typeof v === "string" && romanToInt(v) ? v : null;
}

// Clean an imported NP history object. Drops invalid entries and gaps, sorts by date.
export function normalizeImportedNp(raw) {
  const out = emptyImportedNp();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  out.sourceDate = typeof raw.sourceDate === "string" && DATE_RE.test(raw.sourceDate) ? raw.sourceDate : null;
  out.currentRank = romanOrNull(raw.currentRank);
  if (Array.isArray(raw.entries)) {
    const byDate = new Map();
    for (const e of raw.entries) {
      if (!e || typeof e !== "object" || typeof e.date !== "string" || !DATE_RE.test(e.date) || !VERDICTS.includes(e.verdict)) continue;
      byDate.set(e.date, {
        date: e.date,
        verdict: e.verdict,
        rankBefore: romanOrNull(e.rankBefore),
        rankAfter: romanOrNull(e.rankAfter),
        summary: String(e.summary ?? "").trim(),
        lever: String(e.lever ?? "").trim(),
        note: String(e.note ?? "").trim(),
        ...(Array.isArray(e.good) ? { good: npTagList(e.good) } : {}),
        ...(Array.isArray(e.bad) ? { bad: npTagList(e.bad) } : {}),
      });
    }
    out.entries = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  if (Array.isArray(raw.gaps)) {
    out.gaps = raw.gaps
      .filter((g) => g && typeof g === "object" && DATE_RE.test(g.from) && DATE_RE.test(g.to) && g.from <= g.to)
      .map((g) => ({ from: g.from, to: g.to, reason: String(g.reason ?? "").trim() }));
  }
  return out;
}

// Strict check for an NP history file. Returns { ok, error, seed } and never mutates anything.
export function validateNpSeedImport(parsed) {
  const fail = (error) => ({ ok: false, error: error + " Nothing was changed.", seed: null });
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("This file is not an NP history file.");
  if (parsed.type !== NP_SEED_TYPE) return fail("This file is not an NP history file.");
  if (!Array.isArray(parsed.entries)) return fail("The NP entries section is missing or damaged.");
  if (!parsed.entries.length) return fail("This NP history file has no entries.");
  const bad = parsed.entries.filter((e) => !(e && typeof e === "object" && typeof e.date === "string" && DATE_RE.test(e.date) && VERDICTS.includes(e.verdict))).length;
  if (bad) return fail(bad + " NP entry(ies) in this file are invalid.");
  if (parsed.gaps != null && !Array.isArray(parsed.gaps)) return fail("The gaps section is damaged.");
  if (Array.isArray(parsed.gaps)) {
    const badGaps = parsed.gaps.filter((g) => !(g && typeof g === "object" && DATE_RE.test(g.from) && DATE_RE.test(g.to))).length;
    if (badGaps) return fail(badGaps + " gap(s) in this file are invalid.");
  }
  if (parsed.currentRank != null && !romanOrNull(parsed.currentRank)) return fail("The current rank is not a Roman numeral.");
  return { ok: true, error: "", seed: normalizeImportedNp(parsed) };
}

// Decide what an imported JSON file is: "np-seed", "backup" or "unknown".
export function classifyImport(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "unknown";
  if (parsed.type === NP_SEED_TYPE) return "np-seed";
  if (Array.isArray(parsed.rolls) || Array.isArray(parsed.lists) || Array.isArray(parsed.npCloses) || parsed.app === "productivity-dice") return "backup";
  return "unknown";
}

// Store an imported NP history. Rolls, lists and phone-logged closes are kept as they are.
export function applyNpSeedImport(state, seed) {
  return { ...state, importedNp: normalizeImportedNp(seed) };
}

// Restore a full backup. If the backup has no imported NP history, the one on this device is kept.
export function applyBackupImport(state, parsed) {
  const next = normalizeState(parsed);
  if (!parsed || typeof parsed !== "object" || parsed.importedNp == null) {
    next.importedNp = normalizeImportedNp(state && state.importedNp);
  }
  return next;
}

// JSON backup payload including the imported NP history.
export function exportJsonPayload(state, now = new Date()) {
  return {
    app: "productivity-dice",
    exportedAt: now.toISOString(),
    schemaVersion: SCHEMA_VERSION,
    rolls: state.rolls || [],
    lists: state.lists || [],
    npCloses: state.npCloses || [],
    importedNp: normalizeImportedNp(state.importedNp),
    deletedRollIds: state.deletedRollIds || [],
    deletedListIds: state.deletedListIds || [],
    deletedNpLogDates: state.deletedNpLogDates || [],
    listPicks: state.listPicks || [],
    deletedListPickIds: state.deletedListPickIds || [],
    savedTrees: state.savedTrees || [],
    deletedSavedTreeIds: state.deletedSavedTreeIds || [],
  };
}

// Status text after an NP history import, for example "Imported 12 NP entries (rank V).".
export function npImportMessage(seed) {
  const s = normalizeImportedNp(seed);
  const rank = computeNpStats(s.entries).currentRank || s.currentRank;
  const n = s.entries.length;
  return "Imported " + n + " NP " + (n === 1 ? "entry" : "entries") + (rank ? " (rank " + rank + ")" : "") + ".";
}

// ---- Sync helpers (two-way merge with a private remote copy) ----

function validIso(v) {
  return typeof v === "string" && !isNaN(Date.parse(v)) ? v : null;
}

function timeOf(v) {
  const t = v ? Date.parse(v) : NaN;
  return isNaN(t) ? 0 : t;
}

// Tombstones are { id, deletedAt } (or { date, deletedAt } for NP closes). Plain strings are accepted too.
export function normalizeTombstones(arr, byDate = false) {
  if (!Array.isArray(arr)) return [];
  const key = byDate ? "date" : "id";
  const map = new Map();
  for (const t of arr) {
    let k = null;
    let at = null;
    if (typeof t === "string") k = t;
    else if (t && typeof t === "object") {
      k = t[key] ?? t.id ?? t.date;
      at = validIso(t.deletedAt);
    }
    if (typeof k !== "string" || !k) continue;
    if (byDate && !/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    const prev = map.get(k);
    if (!prev || timeOf(at) > timeOf(prev.deletedAt)) map.set(k, { [key]: k, deletedAt: at });
  }
  return [...map.values()];
}

export function addTombstone(arr, key, byDate = false, now = new Date()) {
  const field = byDate ? "date" : "id";
  const rest = normalizeTombstones(arr, byDate).filter((t) => t[field] !== key);
  return [...rest, { [field]: key, deletedAt: now.toISOString() }];
}

function unionTombstones(a, b, byDate = false) {
  return normalizeTombstones([...(a || []), ...(b || [])], byDate);
}

// A tombstone removes an item unless the item was changed after the deletion.
function isTombstoned(tomb, itemTime) {
  if (!tomb) return false;
  if (!tomb.deletedAt) return true;
  return timeOf(itemTime) <= timeOf(tomb.deletedAt);
}

function tombMap(arr, byDate = false) {
  const m = new Map();
  for (const t of arr) m.set(byDate ? t.date : t.id, t);
  return m;
}

function rollTime(r) {
  return r.updatedAt || r.timestampIso || null;
}

function mergeRolls(local, remote, tombs) {
  const byId = new Map();
  for (const r of remote) byId.set(r.id, r);
  for (const r of local) {
    const other = byId.get(r.id);
    if (!other) { byId.set(r.id, r); continue; }
    const tl = timeOf(rollTime(r));
    const tr = timeOf(rollTime(other));
    let pick;
    if (tl !== tr) pick = tl > tr ? r : other;
    else if ((r.outcome == null) !== (other.outcome == null)) pick = r.outcome != null ? r : other;
    else pick = r;
    byId.set(r.id, pick);
  }
  return [...byId.values()]
    .filter((r) => !isTombstoned(tombs.get(r.id), rollTime(r)))
    .sort((a, b) => timeOf(b.timestampIso) - timeOf(a.timestampIso));
}

function mergeItems(a, b, deleted, fallbackA, fallbackB) {
  const byId = new Map();
  for (const it of b) byId.set(it.id, { ...it, updatedAt: it.updatedAt || fallbackB });
  for (const it of a) {
    const mine = { ...it, updatedAt: it.updatedAt || fallbackA };
    const other = byId.get(it.id);
    if (!other || timeOf(mine.updatedAt) >= timeOf(other.updatedAt)) byId.set(it.id, mine);
  }
  // Keep the order of the newer list, then append items only found in the older one.
  const order = [];
  const newerFirst = timeOf(fallbackA) >= timeOf(fallbackB) ? [a, b] : [b, a];
  for (const side of newerFirst) for (const it of side) if (!order.includes(it.id)) order.push(it.id);
  return order
    .map((id) => byId.get(id))
    .filter((it) => it && !isTombstoned(deleted.get(it.id), it.updatedAt));
}

function mergeLists(local, remote, tombs) {
  const byId = new Map();
  for (const l of remote) byId.set(l.id, l);
  for (const l of local) {
    const other = byId.get(l.id);
    if (!other) { byId.set(l.id, l); continue; }
    const localNewer = timeOf(l.updatedAt) >= timeOf(other.updatedAt);
    const newer = localNewer ? l : other;
    const deletedItemIds = unionTombstones(l.deletedItemIds, other.deletedItemIds);
    const merged = {
      ...newer,
      id: l.id,
      name: newer.name,
      items: mergeItems(l.items || [], other.items || [], tombMap(deletedItemIds), l.updatedAt, other.updatedAt),
      deletedItemIds,
      updatedAt: newer.updatedAt || null,
    };
    byId.set(l.id, merged);
  }
  return [...byId.values()].filter((l) => !isTombstoned(tombs.get(l.id), l.updatedAt));
}

function mergeNpLogs(local, remote, tombs) {
  const byDate = new Map();
  for (const c of remote) byDate.set(c.date, c);
  for (const c of local) {
    const other = byDate.get(c.date);
    if (!other || timeOf(c.updatedAt) >= timeOf(other.updatedAt)) byDate.set(c.date, c);
  }
  return [...byDate.values()]
    .filter((c) => !isTombstoned(tombs.get(c.date), c.updatedAt))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// The sync document stored remotely (sync/state.json shape).
export function toSyncDoc(state, now = new Date()) {
  const s = normalizeState(state);
  return {
    version: 1,
    updatedAt: now.toISOString(),
    rolls: s.rolls,
    deletedRollIds: s.deletedRollIds,
    lists: s.lists,
    deletedListIds: s.deletedListIds,
    npLogs: s.npCloses,
    deletedNpLogDates: s.deletedNpLogDates,
    listPicks: s.listPicks,
    deletedListPickIds: s.deletedListPickIds,
    savedTrees: s.savedTrees,
    deletedSavedTreeIds: s.deletedSavedTreeIds,
    suggestionDismissals: s.suggestionDismissals,
  };
}

export function emptySyncDoc() {
  return { version: 1, updatedAt: null, rolls: [], deletedRollIds: [], lists: [], deletedListIds: [], npLogs: [], deletedNpLogDates: [], listPicks: [], deletedListPickIds: [], savedTrees: [], deletedSavedTreeIds: [], suggestionDismissals: [] };
}

// Merge local app state with a remote sync document. Returns a new app state.
// importedNp (NP history) is kept from the local state; it is synced separately.
export function mergeSyncState(localState, remoteState) {
  const local = normalizeState(localState);
  const remote = normalizeState(remoteState && typeof remoteState === "object" ? remoteState : {});
  const deletedRollIds = unionTombstones(local.deletedRollIds, remote.deletedRollIds);
  const deletedListIds = unionTombstones(local.deletedListIds, remote.deletedListIds);
  const deletedNpLogDates = unionTombstones(local.deletedNpLogDates, remote.deletedNpLogDates, true);
  const deletedListPickIds = unionTombstones(local.deletedListPickIds, remote.deletedListPickIds);
  const deletedSavedTreeIds = unionTombstones(local.deletedSavedTreeIds, remote.deletedSavedTreeIds);
  return {
    ...local,
    rolls: mergeRolls(local.rolls, remote.rolls, tombMap(deletedRollIds)),
    lists: mergeLists(local.lists, remote.lists, tombMap(deletedListIds)),
    npCloses: mergeNpLogs(local.npCloses, remote.npCloses, tombMap(deletedNpLogDates, true)),
    deletedRollIds,
    deletedListIds,
    deletedNpLogDates,
    listPicks: mergeById(local.listPicks, remote.listPicks, tombMap(deletedListPickIds), (p) => p.timestampIso),
    deletedListPickIds,
    savedTrees: mergeById(local.savedTrees, remote.savedTrees, tombMap(deletedSavedTreeIds)),
    deletedSavedTreeIds,
    // Union, so dismissals dropped by an older app version rewriting state.json come back from the local copy.
    suggestionDismissals: mergeDismissals(local.suggestionDismissals, remote.suggestionDismissals),
    importedNp: local.importedNp,
  };
}

// Compare the synced parts of two states or docs, ignoring updatedAt stamps on the document itself.
export function syncContentEquals(a, b) {
  const pick = (x) => {
    const d = toSyncDoc(x && typeof x === "object" ? x : {});
    const strip = (arr) => arr.map((t) => ({ ...t }));
    return JSON.stringify({
      rolls: [...d.rolls].sort((p, q) => p.id.localeCompare(q.id)),
      lists: [...d.lists].sort((p, q) => p.id.localeCompare(q.id)),
      npLogs: d.npLogs,
      deletedRollIds: strip(d.deletedRollIds).sort((p, q) => p.id.localeCompare(q.id)),
      deletedListIds: strip(d.deletedListIds).sort((p, q) => p.id.localeCompare(q.id)),
      deletedNpLogDates: strip(d.deletedNpLogDates).sort((p, q) => p.date.localeCompare(q.date)),
      listPicks: [...(d.listPicks || [])].sort((p, q) => p.id.localeCompare(q.id)),
      deletedListPickIds: strip(d.deletedListPickIds || []).sort((p, q) => p.id.localeCompare(q.id)),
      savedTrees: [...(d.savedTrees || [])].sort((p, q) => p.id.localeCompare(q.id)),
      deletedSavedTreeIds: strip(d.deletedSavedTreeIds || []).sort((p, q) => p.id.localeCompare(q.id)),
      suggestionDismissals: normalizeDismissals(d.suggestionDismissals),
    });
  };
  return pick(a) === pick(b);
}

// UTF-8 safe base64 (Portuguese accents and emoji survive).
export function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function decodeUtf8Base64(b64) {
  const bin = atob(String(b64 ?? "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

// Parse pasted or fetched JSON text. Returns { ok, kind, parsed, error }.
export function parseImportJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, kind: "unknown", parsed: null, error: "That is not valid JSON. Nothing was changed." };
  }
  const kind = classifyImport(parsed);
  if (kind === "np-seed") {
    const check = validateNpSeedImport(parsed);
    return { ok: check.ok, kind, parsed, error: check.error };
  }
  if (kind === "backup") {
    const check = validateImport(parsed);
    return { ok: check.ok, kind, parsed, error: check.error };
  }
  return { ok: false, kind, parsed, error: "This is not a Productivity Dice backup or NP history. Nothing was changed." };
}

// ---- V2: list picks, saved choice trees, tree building ----

export function normalizeListPicks(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((p) => p && typeof p === "object" && String(p.text ?? "").trim())
    .map((p) => {
      const d = p.timestampIso ? new Date(p.timestampIso) : null;
      const parts = d && !isNaN(d) ? lisbonParts(d) : { lisbonDate: p.lisbonDate || "", lisbonTime: p.lisbonTime || "" };
      return {
        id: String(p.id ?? newId()),
        listId: String(p.listId ?? ""),
        listName: String(p.listName ?? ""),
        itemId: String(p.itemId ?? ""),
        text: String(p.text).trim(),
        timestampIso: p.timestampIso ?? null,
        lisbonDate: p.lisbonDate || parts.lisbonDate,
        lisbonTime: p.lisbonTime || parts.lisbonTime,
        source: p.source === "all" ? "all" : "single",
        updatedAt: validIso(p.updatedAt) || p.timestampIso || null,
      };
    });
}

export function makeListPick(pick, source, now = new Date(), id = newId()) {
  const { lisbonDate, lisbonTime } = lisbonParts(now);
  return {
    id,
    listId: pick.listId,
    listName: pick.listName,
    itemId: pick.itemId,
    text: pick.text,
    timestampIso: now.toISOString(),
    lisbonDate,
    lisbonTime: lisbonTime.slice(0, 5),
    source: source === "all" ? "all" : "single",
    updatedAt: now.toISOString(),
  };
}

export function addListPick(state, pick) {
  return { ...state, listPicks: [pick, ...(state.listPicks || [])] };
}

export function deleteListPick(state, id) {
  const existed = (state.listPicks || []).some((p) => p.id === id);
  return {
    ...state,
    listPicks: (state.listPicks || []).filter((p) => p.id !== id),
    deletedListPickIds: existed ? addTombstone(state.deletedListPickIds, id) : (state.deletedListPickIds || []),
  };
}

export function normalizeSavedTrees(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((t) => t && typeof t === "object" && Array.isArray(t.questions))
    .map((t) => ({
      id: String(t.id ?? newId()),
      name: String(t.name ?? "Choice tree").trim() || "Choice tree",
      sourceTreeId: t.sourceTreeId != null ? String(t.sourceTreeId) : null,
      sourceDate: typeof t.sourceDate === "string" ? t.sourceDate : null,
      fromUpDay: !!t.fromUpDay,
      questions: t.questions
        .filter((q) => q && String(q.text ?? "").trim())
        .map((q) => ({
          text: String(q.text).trim(),
          mode: q.mode === "versus" ? "versus" : "question",
          optionA: q.mode === "versus" ? String(q.optionA ?? "") : null,
          optionB: q.mode === "versus" ? String(q.optionB ?? "") : null,
          depth: Number.isInteger(q.depth) && q.depth >= 0 ? q.depth : 0,
          branchType: ["root", "child", "sibling"].includes(q.branchType) ? q.branchType : "root",
        })),
      createdAt: validIso(t.createdAt),
      updatedAt: validIso(t.updatedAt) || validIso(t.createdAt),
    }));
}

// Merge two arrays of records by id. Newer updatedAt wins. Tombstoned ids are dropped
// unless the record was changed after the deletion.
function mergeById(local, remote, tombs, tieTime) {
  const byId = new Map();
  for (const x of remote || []) byId.set(x.id, x);
  for (const x of local || []) {
    const other = byId.get(x.id);
    if (!other || timeOf(x.updatedAt) >= timeOf(other.updatedAt)) byId.set(x.id, x);
  }
  return [...byId.values()]
    .filter((x) => !isTombstoned(tombs.get(x.id), x.updatedAt || (tieTime ? tieTime(x) : null)))
    .sort((a, b) => timeOf(b.updatedAt || b.createdAt) - timeOf(a.updatedAt || a.createdAt));
}

export function deleteSavedTree(state, id) {
  const existed = (state.savedTrees || []).some((t) => t.id === id);
  return {
    ...state,
    savedTrees: (state.savedTrees || []).filter((t) => t.id !== id),
    deletedSavedTreeIds: existed ? addTombstone(state.deletedSavedTreeIds, id) : (state.deletedSavedTreeIds || []),
  };
}

function rollOrder(a, b) {
  return String(a.timestampIso || "").localeCompare(String(b.timestampIso || ""));
}

// Build choice trees from rolls. Returns newest trees first.
// Each tree: { treeId, date, rolls: [roll...], nodes: [{ roll, depth, children: [] }] in display order }
export function buildChoiceTrees(rolls) {
  const norm = (rolls || []).map((r) => ({
    ...r,
    treeId: r.treeId || r.id,
    parentId: r.parentId || null,
    branchType: r.branchType || (r.parentId ? "child" : "root"),
  }));
  const groups = new Map();
  for (const r of norm) {
    if (!groups.has(r.treeId)) groups.set(r.treeId, []);
    groups.get(r.treeId).push(r);
  }
  const trees = [];
  for (const [treeId, members] of groups) {
    const sorted = [...members].sort(rollOrder);
    const byId = new Map(sorted.map((r) => [r.id, r]));
    const depthOf = new Map();
    const depth = (r, seen = new Set()) => {
      if (depthOf.has(r.id)) return depthOf.get(r.id);
      let d = 0;
      if (r.branchType !== "root" && !seen.has(r.id)) {
        seen.add(r.id);
        if (r.branchType === "child" && r.parentId && byId.has(r.parentId)) d = depth(byId.get(r.parentId), seen) + 1;
        else if (r.branchType === "sibling") {
          if (r.parentId && byId.has(r.parentId)) d = depth(byId.get(r.parentId), seen) + 1;
          else d = 0;
        }
      }
      depthOf.set(r.id, d);
      return d;
    };
    // Display order: roots in time order; children right after their parent (and the parent's earlier children);
    // siblings right after the roll they branch from.
    const childrenOf = new Map();
    const siblingsOf = new Map();
    const tops = [];
    const anchorForSibling = (r) => {
      // The sibling shares parentId with its target; anchor it after the earliest roll with that parent in the tree.
      const candidates = sorted.filter((o) => o.id !== r.id && (o.parentId || null) === (r.parentId || null) && o.branchType !== "sibling" && rollOrder(o, r) <= 0);
      return candidates.length ? candidates[candidates.length - 1] : null;
    };
    for (const r of sorted) {
      if (r.branchType === "child" && r.parentId && byId.has(r.parentId)) {
        if (!childrenOf.has(r.parentId)) childrenOf.set(r.parentId, []);
        childrenOf.get(r.parentId).push(r);
      } else if (r.branchType === "sibling") {
        const anchor = anchorForSibling(r);
        if (anchor) {
          if (!siblingsOf.has(anchor.id)) siblingsOf.set(anchor.id, []);
          siblingsOf.get(anchor.id).push(r);
        } else tops.push(r);
      } else tops.push(r);
    }
    const nodes = [];
    const visit = (r) => {
      nodes.push({ roll: r, depth: Math.min(depth(r), 6) });
      for (const c of childrenOf.get(r.id) || []) visit(c);
      for (const sb of siblingsOf.get(r.id) || []) visit(sb);
    };
    for (const t of tops) visit(t);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    trees.push({ treeId, date: first.lisbonDate, startIso: first.timestampIso, lastIso: last.timestampIso, rolls: sorted, nodes });
  }
  return trees.sort((a, b) => String(b.lastIso || "").localeCompare(String(a.lastIso || "")));
}

// Save a tree's question sequence as a reusable template.
export function templateFromTree(tree, opts = {}, now = new Date(), id = newId()) {
  const questions = tree.nodes.map((n) => ({
    text: n.roll.question,
    mode: n.roll.mode === "versus" ? "versus" : "question",
    optionA: n.roll.mode === "versus" ? n.roll.optionA || "" : null,
    optionB: n.roll.mode === "versus" ? n.roll.optionB || "" : null,
    depth: n.depth,
    branchType: n.roll.branchType || "root",
  }));
  const first = questions[0] ? questions[0].text : "Choice tree";
  return {
    id,
    name: String(opts.name || first).slice(0, 80),
    sourceTreeId: tree.treeId,
    sourceDate: tree.date,
    fromUpDay: !!opts.fromUpDay,
    questions,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

export function saveTemplate(state, template) {
  const existing = (state.savedTrees || []).find((t) => t.sourceTreeId && t.sourceTreeId === template.sourceTreeId);
  if (existing) return state;
  return {
    ...state,
    savedTrees: [template, ...(state.savedTrees || [])],
    deletedSavedTreeIds: (state.deletedSavedTreeIds || []).filter((t) => t.id !== template.id),
  };
}

// Trees that have at least one roll on an UP day. A tree is dated by its first roll.
export function upDayTrees(rolls, npEntries) {
  const upDates = new Set((npEntries || []).filter((e) => e.verdict === "UP").map((e) => e.date));
  return buildChoiceTrees(rolls).filter((t) => t.rolls.some((r) => upDates.has(r.lisbonDate)));
}

// ---- Lists view: search / filter ----
// Case-insensitive match on list title or any item text. Empty query returns all lists.
export function filterLists(lists, query) {
  const q = String(query ?? "").trim().toLowerCase();
  const all = Array.isArray(lists) ? lists : [];
  if (!q) return [...all];
  return all.filter((l) => {
    if (String(l.name ?? "").toLowerCase().includes(q)) return true;
    return (l.items || []).some((it) => String(it.text ?? "").toLowerCase().includes(q));
  });
}

// ---- Notes (separate local store and separate private sync file) ----

export const NOTES_STORAGE_KEY = "productivity-dice:notes:v1";

export function emptyNotesDoc() {
  return { version: 1, notes: [], deleted: [] };
}

// A notes document is valid when it is an object with a notes array.
export function notesDocIsValid(parsed) {
  return !!parsed && typeof parsed === "object" && !Array.isArray(parsed) && Array.isArray(parsed.notes);
}

// Clean a notes document. Note text is kept exactly as stored (no trimming).
export function normalizeNotesDoc(raw) {
  const out = emptyNotesDoc();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const seen = new Set();
  if (Array.isArray(raw.notes)) {
    for (const n of raw.notes) {
      if (!n || typeof n !== "object" || typeof n.text !== "string") continue;
      const id = typeof n.id === "string" && n.id ? n.id : null;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const note = {
        id,
        text: n.text,
        createdAt: validIso(n.createdAt) || validIso(n.updatedAt) || null,
        updatedAt: validIso(n.updatedAt) || validIso(n.createdAt) || null,
      };
      if (typeof n.conflictOf === "string" && n.conflictOf) note.conflictOf = n.conflictOf;
      out.notes.push(note);
    }
  }
  out.deleted = normalizeTombstones(raw.deleted ?? raw.deletedNoteIds);
  return out;
}

// Strict check used for the remote file: any damaged note makes the whole file invalid,
// so it is never overwritten.
export function notesDocIsStrictlyValid(parsed) {
  if (!notesDocIsValid(parsed)) return false;
  for (const n of parsed.notes) {
    if (!n || typeof n !== "object" || typeof n.id !== "string" || !n.id || typeof n.text !== "string") return false;
  }
  const del = parsed.deleted ?? parsed.deletedNoteIds;
  if (del != null && !Array.isArray(del)) return false;
  return true;
}

export function addNote(doc, text, now = new Date(), id = newId()) {
  const d = normalizeNotesDoc(doc);
  const iso = now.toISOString();
  const note = { id, text: String(text ?? ""), createdAt: iso, updatedAt: iso };
  return { doc: { ...d, notes: [note, ...d.notes] }, note };
}

export function addNotes(doc, texts, now = new Date(), idFn = newId) {
  let d = normalizeNotesDoc(doc);
  const added = [];
  for (const t of texts) {
    const r = addNote(d, t, now, idFn());
    d = r.doc;
    added.push(r.note);
  }
  // Keep the pasted order: first pasted line ends up first.
  const ids = new Set(added.map((n) => n.id));
  d = { ...d, notes: [...added, ...d.notes.filter((n) => !ids.has(n.id))] };
  return { doc: d, added };
}

// Update a note's text. Unchanged text does not bump updatedAt.
export function editNote(doc, id, text, now = new Date()) {
  const d = normalizeNotesDoc(doc);
  const t = String(text ?? "");
  let changed = false;
  const notes = d.notes.map((n) => {
    if (n.id !== id || n.text === t) return n;
    changed = true;
    return { ...n, text: t, updatedAt: now.toISOString() };
  });
  return changed ? { ...d, notes } : d;
}

export function deleteNote(doc, id, now = new Date()) {
  const d = normalizeNotesDoc(doc);
  if (!d.notes.some((n) => n.id === id)) return d;
  return { ...d, notes: d.notes.filter((n) => n.id !== id), deleted: addTombstone(d.deleted, id, false, now) };
}

// Bulk entry. mode "lines": one note per non-blank line, each line kept as typed.
// mode "one": the whole block as one note, exactly as typed. Blank input gives no notes.
export function splitBulkNotes(text, mode) {
  const raw = String(text ?? "");
  if (mode === "lines") return raw.split(/\r?\n/).filter((line) => line.trim() !== "");
  return raw.trim() ? [raw] : [];
}

export function filterNotes(notes, query) {
  const q = String(query ?? "").trim().toLowerCase();
  const all = Array.isArray(notes) ? notes : [];
  if (!q) return [...all];
  return all.filter((n) => String(n.text ?? "").toLowerCase().includes(q));
}

export function notesNewestFirst(notes) {
  return [...(notes || [])].sort((a, b) => timeOf(b.updatedAt || b.createdAt) - timeOf(a.updatedAt || a.createdAt));
}

// Copy all: notes newest first, separated by a blank line. Text itself is unchanged.
export function notesToText(notes) {
  return notesNewestFirst(notes).map((n) => n.text).join("\n\n");
}

function shortHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Deterministic id so both devices create the same conflict copy.
export function conflictCopyId(noteId, loser) {
  return "conflict-" + noteId + "-" + shortHash(String(loser.text) + "\u0000" + String(loser.updatedAt || ""));
}

// Two-way merge of notes.
// - Newer updatedAt wins for the same id.
// - A deletion wins over an edit that is the same age or older; an edit made after the deletion restores the note.
// - If both sides edited the same note to different texts, the losing text is kept as a separate
//   "conflict copy" note (marked with conflictOf) instead of being dropped.
export function mergeNotesDocs(localRaw, remoteRaw, syncedBase = null) {
  const local = normalizeNotesDoc(localRaw);
  const remote = normalizeNotesDoc(remoteRaw);
  const deleted = unionTombstones(local.deleted, remote.deleted);
  const tombs = tombMap(deleted);
  const lmap = new Map(local.notes.map((n) => [n.id, n]));
  const rmap = new Map(remote.notes.map((n) => [n.id, n]));
  const ids = [...new Set([...local.notes.map((n) => n.id), ...remote.notes.map((n) => n.id)])];
  const result = new Map();
  const copies = [];
  for (const id of ids) {
    const a = lmap.get(id);
    const b = rmap.get(id);
    let winner;
    let loser = null;
    if (a && b) {
      const ta = timeOf(a.updatedAt);
      const tb = timeOf(b.updatedAt);
      if (ta > tb) { winner = a; loser = b; }
      else if (tb > ta) { winner = b; loser = a; }
      else if (a.text <= b.text) { winner = a; loser = b; }
      else { winner = b; loser = a; }
      if (loser.text === winner.text) loser = null;
    } else {
      winner = a || b;
    }
    if (isTombstoned(tombs.get(id), winner.updatedAt)) continue;
    result.set(id, winner);
    // If the losing text is the version both sides last synced, it is an earlier version, not a concurrent edit.
    const ancestor = syncedBase && Object.prototype.hasOwnProperty.call(syncedBase, id) && syncedBase[id] === (loser && loser.text);
    if (loser && !ancestor && !isTombstoned(tombs.get(id), loser.updatedAt)) {
      copies.push({
        id: conflictCopyId(id, loser),
        text: loser.text,
        createdAt: loser.updatedAt || loser.createdAt || null,
        updatedAt: loser.updatedAt || null,
        conflictOf: id,
      });
    }
  }
  for (const c of copies) {
    if (result.has(c.id)) continue;
    if (isTombstoned(tombs.get(c.id), c.updatedAt)) continue;
    result.set(c.id, c);
  }
  return { version: 1, notes: notesNewestFirst([...result.values()]), deleted };
}

export function notesContentEquals(a, b) {
  const key = (doc) => {
    const d = normalizeNotesDoc(doc);
    return JSON.stringify({
      notes: [...d.notes].sort((x, y) => x.id.localeCompare(y.id)).map((n) => [n.id, n.text, n.updatedAt, n.conflictOf || null]),
      deleted: [...d.deleted].sort((x, y) => x.id.localeCompare(y.id)),
    });
  };
  return key(a) === key(b);
}

// Markdown section for notes. Note text is written exactly as typed.
export function notesMarkdown(doc) {
  const d = normalizeNotesDoc(doc);
  const lines = ["## Notes", ""];
  if (!d.notes.length) lines.push("No notes yet.", "");
  for (const n of notesNewestFirst(d.notes)) {
    const when = n.updatedAt ? lisbonParts(new Date(n.updatedAt)) : null;
    lines.push("### Note" + (when ? " (" + when.lisbonDate + " " + when.lisbonTime.slice(0, 5) + " Lisbon)" : "") + (n.conflictOf ? " (conflict copy)" : ""), "");
    lines.push(n.text, "");
  }
  return lines.join("\n");
}

// ---- Suggested roll themes (read-only file written elsewhere) ----

export const SUGGESTIONS_CACHE_KEY = "productivity-dice:suggestions:v1";
export const SUGGESTION_RUN_KEY = "productivity-dice:suggestion-run:v1";
export const DISMISSALS_MIRROR_KEY = "productivity-dice:suggestion-dismissals:v1";

function normalizeSuggestionQuestion(q) {
  if (!q || typeof q !== "object") return null;
  const mode = q.mode === "versus" ? "versus" : "question";
  const text = String(q.text ?? "").trim() || (mode === "versus" ? (String(q.optionA ?? "").trim() + " vs " + String(q.optionB ?? "").trim()) : "");
  if (!text.trim() || text.trim() === "vs") return null;
  return {
    text,
    mode,
    optionA: mode === "versus" ? String(q.optionA ?? "") : null,
    optionB: mode === "versus" ? String(q.optionB ?? "") : null,
    depth: Number.isInteger(q.depth) && q.depth >= 0 ? q.depth : 0,
    branchType: ["root", "child", "sibling"].includes(q.branchType) ? q.branchType : "root",
  };
}

// Parse suggestions.json text. Returns { ok, doc, skipped, error }.
// Partly invalid files keep their valid suggestions and count the skipped ones.
export function parseSuggestions(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, doc: null, skipped: 0, error: "invalid JSON" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.suggestions)) {
    return { ok: false, doc: null, skipped: 0, error: "unexpected shape" };
  }
  if (parsed.type != null && parsed.type !== "tree-suggestions") {
    return { ok: false, doc: null, skipped: 0, error: "unexpected type" };
  }
  const suggestions = [];
  const seen = new Set();
  let skipped = 0;
  for (const s of parsed.suggestions) {
    if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id || seen.has(s.id) || !Array.isArray(s.questions)) { skipped++; continue; }
    const questions = s.questions.map(normalizeSuggestionQuestion).filter(Boolean);
    if (!questions.length) { skipped++; continue; }
    seen.add(s.id);
    suggestions.push({
      id: s.id,
      name: String(s.name ?? "").trim() || questions[0].text,
      why: typeof s.why === "string" ? s.why : "",
      basedOnDates: Array.isArray(s.basedOnDates) ? s.basedOnDates.filter((d) => typeof d === "string") : [],
      questions,
      createdAt: validIso(s.createdAt),
      updatedAt: validIso(s.updatedAt) || validIso(s.createdAt) || validIso(parsed.updatedAt),
    });
  }
  return {
    ok: true,
    skipped,
    error: "",
    doc: {
      type: "tree-suggestions",
      version: 1,
      updatedAt: validIso(parsed.updatedAt),
      generatedBy: typeof parsed.generatedBy === "string" ? parsed.generatedBy : "",
      suggestions,
    },
  };
}

export function normalizeDismissals(arr) {
  if (!Array.isArray(arr)) return [];
  const map = new Map();
  for (const d of arr) {
    if (!d || typeof d !== "object" || typeof d.id !== "string" || !d.id) continue;
    const at = validIso(d.updatedAt);
    const prev = map.get(d.id);
    if (!prev || timeOf(at) > timeOf(prev.updatedAt)) map.set(d.id, { id: d.id, updatedAt: at });
  }
  return [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function mergeDismissals(...lists) {
  return normalizeDismissals(lists.flatMap((l) => (Array.isArray(l) ? l : [])));
}

export function dismissSuggestion(dismissals, suggestion) {
  return mergeDismissals(dismissals, [{ id: suggestion.id, updatedAt: suggestion.updatedAt || null }]);
}

// A dismissed suggestion stays hidden unless the same id later has a newer updatedAt.
export function isSuggestionDismissed(suggestion, dismissals) {
  const d = normalizeDismissals(dismissals).find((x) => x.id === suggestion.id);
  if (!d) return false;
  return timeOf(suggestion.updatedAt) <= timeOf(d.updatedAt);
}

export function visibleSuggestions(doc, dismissals) {
  const list = doc && Array.isArray(doc.suggestions) ? doc.suggestions : [];
  return list.filter((s) => !isSuggestionDismissed(s, dismissals));
}

// Parent question index for each question, from depth and branchType. null means tree root level.
export function suggestionParents(questions) {
  const qs = questions || [];
  const parent = qs.map(() => null);
  const depthOf = (i) => (Number.isInteger(qs[i].depth) ? qs[i].depth : 0);
  for (let i = 0; i < qs.length; i++) {
    const d = depthOf(i);
    if (d <= 0 || qs[i].branchType === "root") { parent[i] = null; continue; }
    if (qs[i].branchType === "sibling") {
      let prev = -1;
      for (let j = i - 1; j >= 0; j--) {
        if (depthOf(j) === d) { prev = j; break; }
        if (depthOf(j) < d) break;
      }
      if (prev >= 0) { parent[i] = parent[prev]; continue; }
    }
    let p = null;
    for (let j = i - 1; j >= 0; j--) {
      if (depthOf(j) < d) { p = j; break; }
    }
    parent[i] = p;
  }
  return parent;
}

// Where a roll of question qi goes in the run's tree.
// rolled: { [questionIndex]: rollId } for questions already rolled in this run.
// Returns { branch: "root" | "child" | "sibling", targetId }.
export function suggestionPlacement(questions, rolled, qi, actualRootId = null) {
  const parents = suggestionParents(questions);
  const rolledIds = Object.keys(rolled || {}).filter((k) => rolled[k]);
  if (!rolledIds.length) return { branch: "root", targetId: null };
  const rootRollId = actualRootId || rolled[0] || rolled[rolledIds.map(Number).sort((a, b) => a - b)[0]];
  // Rolling the same question again: side branch of the earlier roll.
  if (rolled[qi]) return { branch: "sibling", targetId: rolled[qi] };
  const q = questions[qi] || {};
  if (q.branchType === "sibling") {
    const d = Number.isInteger(q.depth) ? q.depth : 0;
    for (let j = qi - 1; j >= 0; j--) {
      const dj = Number.isInteger(questions[j].depth) ? questions[j].depth : 0;
      if (dj === d) {
        if (rolled[j]) return { branch: "sibling", targetId: rolled[j] };
        break;
      }
      if (dj < d) break;
    }
  }
  let p = parents[qi];
  while (p != null) {
    if (rolled[p]) return { branch: "child", targetId: rolled[p] };
    p = parents[p];
  }
  // Skipped ancestors: attach under the tree root, unless this roll is the root itself.
  if (rootRollId && !(parents[qi] == null && rolled[0] == null && qi === 0)) return { branch: "child", targetId: rootRollId };
  return { branch: "child", targetId: rootRollId };
}

export function templateFromSuggestion(s, now = new Date(), id = newId()) {
  return {
    id,
    name: String(s.name || "Suggested theme").slice(0, 80),
    sourceTreeId: "suggestion:" + s.id,
    sourceDate: null,
    fromUpDay: false,
    questions: (s.questions || []).map((q) => ({ ...q })),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

// Map of note id to text, remembered after each successful notes sync.
export function notesBaseMap(doc) {
  const out = {};
  for (const n of normalizeNotesDoc(doc).notes) out[n.id] = n.text;
  return out;
}

// ---- NP day: at-a-glance chips ----
function npTagList(v) {
  return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : [];
}

function npShortChip(text, max = 44) {
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  if (space > max / 2) cut = cut.slice(0, space);
  return cut.trimEnd() + "...";
}

// Split outside parentheses, keeping decimals and clock times intact.
export function splitNpDayText(text) {
  const s = String(text ?? "");
  const parts = [];
  let depth = 0;
  let buf = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    const sentenceEnd = (ch === "." || ch === "!" || ch === "?") && (i === s.length - 1 || /\s/.test(s[i + 1]));
    if (depth === 0 && (ch === ";" || ch === "," || ch === "\n" || sentenceEnd)) {
      parts.push(buf);
      buf = "";
    } else buf += ch;
  }
  parts.push(buf);
  return parts
    .map((p) => p.replace(/\([^()]*\)/g, "").replace(/\s+/g, " ").replace(/^[\s\-:]+|[\s\-:]+$/g, "").replace(/^(and|then|also|but)\s+/i, "").trim())
    .filter(Boolean);
}

export function npDayChips(e) {
  if (!e) return [];
  if (Array.isArray(e.good) || Array.isArray(e.bad)) {
    return [
      ...npTagList(e.good).map((text) => ({ text, kind: "good" })),
      ...npTagList(e.bad).map((text) => ({ text, kind: "bad" })),
    ];
  }
  const source = e.summary || e.note || e.lever || "";
  const onlyPlan = !e.summary && !e.note;
  const unique = [...new Set(splitNpDayText(source))];
  const chips = unique.slice(0, 8).map((part) => {
    let kind = "neutral";
    if (!onlyPlan) {
      const lower = part.toLowerCase();
      const cut = /^cut:\s*/.test(lower);
      const leadingNo = /^no\s+/.test(lower);
      const negated = /\b(no|not|never|without|didn't|couldn't|wasn't|isn't|don't|won't|almost|tried|try|tomorrow|planned|might|if|will)\b/.test(lower);
      const bad = /\b(drift(?:ed|ing)?|distract(?:ed|ion|ions)|fail(?:ed|s)?|skip(?:ped|ping)?|miss(?:ed)?|procrastinat\w*|forgot\w*|untouched|unsent|late bed|slept late)\b/.test(lower);
      const good = /\b(done|finished|finish|completed|achieved|read|wrote|cleaned|showered|followed|obeyed|recovered|pushed through|workout|worked out|productive|helped|went well|made progress|sent)\b/.test(lower);
      if (cut) kind = "bad";
      else if (leadingNo) kind = /^no\s+(drift|distractions?|problems?|issues?|fails?|caffeine)\b/.test(lower) ? "neutral" : "bad";
      else if (!negated) {
        if (bad && !good) kind = "bad";
        else if (good && !bad) kind = "good";
      }
    }
    const text = part.replace(/^cut:\s*/i, "") || part;
    return { text: npShortChip(text), kind };
  });
  if (unique.length > 8) chips.push({ text: "+" + (unique.length - 8) + " more", kind: "neutral" });
  return chips;
}
