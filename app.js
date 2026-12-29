// Productivity Dice UI. State lives in localStorage on this device only.
import {
  OUTCOMES,
  STORAGE_KEY,
  emptyState,
  normalizeState,
  rollD6,
  makeRoll,
  toggleOutcome,
  addList,
  renameList,
  deleteList,
  parseBulkItems,
  addItems,
  editItem,
  deleteItem,
  pickFromList,
  pickFromAll,
  lisbonParts,
  newId,
  romanToInt,
  stepRank,
  mergeNpEntries,
  computeNpStats,
  getUpDayHighlights,
  inferQuestionChains,
  exportMarkdown,
  validateImport,
  deleteLocalNpClose,
  askDiceQuestion,
  classifyImport,
  validateNpSeedImport,
  applyNpSeedImport,
  applyBackupImport,
  exportJsonPayload,
  npImportMessage,
  analyzeUpDayPatterns,
  buildChartModel,
  deleteRoll,
  parseImportJson,
  makeVersusRoll,
  placeInTree,
  toggleFail,
  isFail,
  failSummary,
  versusWinner,
  versusWinnerText,
  buildChoiceTrees,
  templateFromTree,
  saveTemplate,
  deleteSavedTree,
  upDayTrees,
  makeListPick,
  addListPick,
  deleteListPick,
  filterLists,
  NOTES_STORAGE_KEY,
  emptyNotesDoc,
  normalizeNotesDoc,
  addNote,
  addNotes,
  editNote,
  deleteNote,
  splitBulkNotes,
  filterNotes,
  notesNewestFirst,
  notesToText,
  notesMarkdown,
  conflictCopyId,
  SUGGESTIONS_CACHE_KEY,
  SUGGESTION_RUN_KEY,
  DISMISSALS_MIRROR_KEY,
  parseSuggestions,
  mergeDismissals,
  dismissSuggestion,
  visibleSuggestions,
  suggestionPlacement,
  templateFromSuggestion,
} from "./logic.js";
import {
  SYNC_STORAGE_KEY,
  validateRepoSlug,
  pullNpHistory,
  syncStateTwoWay,
  syncNotesTwoWay,
  pullSuggestions,
  describeSyncError,
} from "./sync.js";
import { NP_SEED } from "./np-seed.js";

const $ = (sel) => document.querySelector(sel);

// ---------- State ----------
let state = load();

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeState(JSON.parse(raw)) : emptyState();
  } catch {
    return emptyState();
  }
}

function save(options = {}) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    alert("Could not save on this device. Storage may be full or blocked.");
  }
  mirrorDismissalsSafe();
  if (options.sync !== false) scheduleSync();
}

function mirrorDismissalsSafe() {
  try { if (typeof mirrorDismissals === "function") mirrorDismissals(); } catch {}
}

function tone(roll) {
  if (roll <= 2) return "no";
  if (roll >= 5) return "yes";
  return "mid";
}

function vibrate(ms) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {}
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- Tabs ----------
const TITLES = { roll: "Roll", lists: "Lists", notes: "Notes", np: "NP & Insights" };

function showTab(name) {
  if (!TITLES[name]) name = "roll";
  if (window.__pdNotesReady) flushNoteEditor();
  if (window.__pdNotesReady && name !== "roll") disarmSuggestion();
  for (const s of document.querySelectorAll(".tab")) s.hidden = s.id !== "tab-" + name;
  for (const b of document.querySelectorAll(".tabbtn")) {
    const on = b.dataset.tab === name;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  $("#screen-title").textContent = TITLES[name];
  if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
  window.scrollTo(0, 0);
  if (window.__pdNotesReady && name === "notes") renderNotes();
  if (window.__pdNotesReady && name === "roll") renderSuggested();
  if (name === "np") {
    renderDataSummary();
    renderNp();
  }
}

for (const b of document.querySelectorAll(".tabbtn")) {
  b.addEventListener("click", () => showTab(b.dataset.tab));
}

// ---------- Roll tab ----------
const questionInput = $("#question");
const clearBtn = $("#clear-question");
const rollDie = $("#roll-die");
let latestId = null;

function syncClear() {
  clearBtn.hidden = questionInput.value.length === 0;
}
questionInput.addEventListener("input", syncClear);
clearBtn.addEventListener("click", () => {
  questionInput.value = "";
  syncClear();
  questionInput.focus();
});

$("#roll-form").addEventListener("submit", (e) => {
  e.preventDefault();
  doRoll();
});

// ---------- Roll modes and branching ----------
let rollMode = "question";
let branchMode = "root";
let branchTargetId = null;

function setRollMode(mode) {
  rollMode = mode === "versus" ? "versus" : "question";
  for (const b of document.querySelectorAll("#mode-switch .seg")) {
    const on = b.dataset.mode === rollMode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  $("#question-fields").hidden = rollMode !== "question";
  $("#versus-fields").hidden = rollMode !== "versus";
}

for (const b of document.querySelectorAll("#mode-switch .seg")) {
  b.addEventListener("click", () => {
    setRollMode(b.dataset.mode);
    (rollMode === "versus" ? $("#option-a") : questionInput).focus();
  });
}

function rollPreview(r) {
  const q = r.question || "(no question)";
  return r.roll + " | " + (q.length > 42 ? q.slice(0, 41) + "..." : q) + " | " + r.lisbonDate + " " + r.lisbonTime.slice(0, 5);
}

function fillBranchTargets() {
  const sel = $("#branch-target");
  const rolls = [...state.rolls].sort((a, b) => String(b.timestampIso).localeCompare(String(a.timestampIso))).slice(0, 60);
  sel.replaceChildren();
  for (const r of rolls) {
    const o = document.createElement("option");
    o.value = r.id;
    o.textContent = rollPreview(r);
    sel.appendChild(o);
  }
  if (!branchTargetId || !rolls.some((r) => r.id === branchTargetId)) branchTargetId = rolls.length ? rolls[0].id : null;
  if (branchTargetId) sel.value = branchTargetId;
}

function setBranch(mode, targetId) {
  branchMode = ["child", "sibling"].includes(mode) ? mode : "root";
  if (targetId) branchTargetId = targetId;
  for (const b of document.querySelectorAll("#branch-switch .seg")) {
    const on = b.dataset.branch === branchMode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  const wrap = $("#branch-target-wrap");
  wrap.hidden = branchMode === "root";
  if (branchMode !== "root") {
    fillBranchTargets();
    $("#branch-target-label").textContent = branchMode === "child" ? "Lower branch of" : "Side branch of";
  }
}

for (const b of document.querySelectorAll("#branch-switch .seg")) {
  b.addEventListener("click", () => {
    if (b.dataset.branch !== "root" && !state.rolls.length) {
      $("#roll-hint").textContent = "Roll once first, then branch from it.";
      return;
    }
    setBranch(b.dataset.branch, b.dataset.branch === "root" ? null : undefined);
  });
}

$("#branch-target").addEventListener("change", (e) => { branchTargetId = e.target.value; });

function startBranch(rollId, mode) {
  if (window.__pdNotesReady) disarmSuggestion();
  showTab("roll");
  setBranch(mode, rollId);
  window.scrollTo(0, 0);
  (rollMode === "versus" ? $("#option-a") : questionInput).focus();
}

function doRoll() {
  const hint = $("#roll-hint");
  let entry;
  if (rollMode === "versus") {
    const a = $("#option-a").value.trim();
    const b = $("#option-b").value.trim();
    if (!a || !b) {
      hint.textContent = "Type both options first.";
      (a ? $("#option-b") : $("#option-a")).focus();
      return;
    }
    entry = makeVersusRoll(a, b, rollD6());
  } else {
    const q = questionInput.value.trim();
    if (!q) {
      hint.textContent = "Type a question first.";
      questionInput.focus();
      return;
    }
    entry = makeRoll(q, rollD6());
  }
  hint.textContent = "";
  const armed = suggestionArmed;
  suggestionArmed = null;
  if (armed && suggestionRun && suggestionRun.suggestionId === armed.suggestionId) {
    entry = placeSuggestionEntry(entry, armed.index);
  } else {
    const target = branchMode !== "root" ? state.rolls.find((r) => r.id === branchTargetId) : null;
    entry = placeInTree(entry, target ? branchMode : "root", target);
  }
  state.rolls.unshift(entry);
  latestId = entry.id;
  save();
  vibrate(20);

  rollDie.classList.remove("rolling");
  void rollDie.offsetWidth;
  rollDie.textContent = String(entry.roll);
  rollDie.classList.add("rolling");

  renderResult(entry, true);
  renderHistory();
  questionInput.value = "";
  $("#option-a").value = "";
  $("#option-b").value = "";
  syncClear();
  // Stay on the same branch target so several branches from one roll are easy.
  if (branchMode !== "root") fillBranchTargets();
  renderSuggested();
}

function setFail(rollId) {
  const i = state.rolls.findIndex((r) => r.id === rollId);
  if (i < 0) return;
  state.rolls[i] = toggleFail(state.rolls[i]);
  save();
  renderHistory();
  const latest = state.rolls.find((r) => r.id === latestId);
  if (latest) renderResult(latest, false);
  renderNp();
}

function failButton(entry) {
  const failed = isFail(entry);
  const b = el("button", "btn small-btn fail-btn" + (failed ? " active" : ""), failed ? "Undo FAIL" : "FAIL");
  b.type = "button";
  b.setAttribute("aria-pressed", String(failed));
  b.setAttribute("aria-label", (failed ? "Undo FAIL on: " : "Mark as FAIL: ") + entry.question);
  b.addEventListener("click", () => setFail(entry.id));
  return b;
}

function renderResult(entry, animate) {
  const card = $("#result");
  card.hidden = false;
  card.className = "result " + tone(entry.roll) + (animate ? " pop" : "") + (isFail(entry) ? " failed" : "");
  $("#result-num").textContent = String(entry.roll);
  $("#result-num").className = "result-num " + tone(entry.roll);
  $("#result-label").textContent = entry.label;
  $("#result-question").textContent = entry.question;
  $("#result-time").textContent = entry.lisbonDate + " " + entry.lisbonTime + " (Lisbon)";
  const win = $("#result-winner");
  if (entry.mode === "versus") {
    win.hidden = false;
    win.textContent = versusWinnerText(entry);
    win.className = "result-winner winner-" + versusWinner(entry.roll).toLowerCase();
  } else {
    win.hidden = true;
  }
  $("#result-fail-badge").hidden = !isFail(entry);
  const fb = $("#result-fail");
  const failed = isFail(entry);
  fb.textContent = failed ? "Undo FAIL" : "FAIL";
  fb.classList.toggle("active", failed);
  fb.setAttribute("aria-pressed", String(failed));
  fb.onclick = () => setFail(entry.id);
}

let pendingDelete = null;
let pendingTemplate = null;

function deleteButton(r) {
  const del = el("button", "del-btn", pendingDelete === r.id ? "Delete?" : "\u00d7");
  del.type = "button";
  del.setAttribute("aria-label", pendingDelete === r.id ? "Confirm delete roll" : "Delete roll");
  if (pendingDelete === r.id) del.classList.add("confirm");
  del.addEventListener("click", () => {
    if (pendingDelete === r.id) {
      state = deleteRoll(state, r.id);
      if (latestId === r.id) latestId = null;
      if (branchTargetId === r.id) branchTargetId = null;
      pendingDelete = null;
      save();
      if (!latestId) $("#result").hidden = true;
      renderHistory();
      if (branchMode !== "root") setBranch(state.rolls.length ? branchMode : "root");
    } else {
      pendingDelete = r.id;
      renderHistory();
      setTimeout(() => {
        if (pendingDelete === r.id) {
          pendingDelete = null;
          renderHistory();
        }
      }, 3000);
    }
  });
  return del;
}

function isTemplateSaved(treeId) {
  return (state.savedTrees || []).some((t) => t.sourceTreeId === treeId);
}

function saveTreeTemplate(tree, fromUpDay) {
  if (isTemplateSaved(tree.treeId)) return;
  state = saveTemplate(state, templateFromTree(tree, { fromUpDay }));
  save();
  renderHistory();
  renderNp();
}

function templateButton(tree, fromUpDay) {
  const saved = isTemplateSaved(tree.treeId);
  const b = el("button", "btn small-btn" + (saved ? " saved" : ""), saved ? "Saved" : "Save template");
  b.type = "button";
  b.disabled = saved;
  b.addEventListener("click", () => saveTreeTemplate(tree, fromUpDay));
  return b;
}

function rollNode(n) {
  const r = n.roll;
  const li = el("li", "tree-node " + tone(r.roll) + (isFail(r) ? " failed" : "") + (r.branchType === "sibling" ? " side" : ""));
  li.style.setProperty("--depth", String(n.depth));
  li.dataset.rollId = r.id;
  li.dataset.depth = String(n.depth);
  li.dataset.branch = r.branchType || "root";
  const row = el("div", "hist-row");
  row.appendChild(el("div", "hist-num " + tone(r.roll), String(r.roll)));
  const body = el("div", "hist-body");
  const q = el("div", "hist-q");
  if (r.branchType === "sibling") q.appendChild(el("span", "side-badge", "side"));
  q.appendChild(document.createTextNode(r.question || "(no question)"));
  if (isFail(r)) q.appendChild(el("span", "fail-badge", "FAIL"));
  body.appendChild(q);
  let meta = r.label + " | " + r.lisbonDate + " " + r.lisbonTime;
  if (r.mode === "versus") meta = versusWinnerText(r) + " | " + meta;
  body.appendChild(el("div", "hist-meta", meta));
  row.appendChild(body);
  row.appendChild(deleteButton(r));
  li.appendChild(row);
  const acts = el("div", "hist-actions");
  const lower = el("button", "btn small-btn", "+ Lower");
  lower.type = "button";
  lower.setAttribute("aria-label", "Lower branch of: " + r.question);
  lower.addEventListener("click", () => startBranch(r.id, "child"));
  const side = el("button", "btn small-btn", "+ Side");
  side.type = "button";
  side.setAttribute("aria-label", "Side branch of: " + r.question);
  side.addEventListener("click", () => startBranch(r.id, "sibling"));
  acts.append(lower, side, failButton(r));
  li.appendChild(acts);
  return li;
}

function renderHistory() {
  const list = $("#history-list");
  list.replaceChildren();
  const rolls = state.rolls;
  $("#history-empty").hidden = rolls.length > 0;
  const trees = buildChoiceTrees(rolls);
  $("#roll-count").textContent = rolls.length ? rolls.length + (rolls.length === 1 ? " roll" : " rolls") + ", " + trees.length + (trees.length === 1 ? " tree" : " trees") : "";
  for (const t of trees.slice(0, 100)) {
    const card = el("li", "tree-card");
    card.dataset.treeId = t.treeId;
    const head = el("div", "tree-head");
    const first = t.rolls[0];
    head.appendChild(el("span", "tree-title", t.date + " " + first.lisbonTime.slice(0, 5) + " | " + t.nodes.length + (t.nodes.length === 1 ? " roll" : " rolls")));
    head.appendChild(templateButton(t, false));
    card.appendChild(head);
    const ul = el("ul", "tree-nodes");
    for (const n of t.nodes) ul.appendChild(rollNode(n));
    card.appendChild(ul);
    list.appendChild(card);
  }
}


// ---------- List picks log ----------
let pendingPickDelete = null;

function sortedPicks() {
  return [...(state.listPicks || [])].sort((a, b) => String(b.timestampIso).localeCompare(String(a.timestampIso)));
}

function pickDeleteButton(p) {
  const armed = pendingPickDelete === p.id;
  const b = el("button", "del-btn" + (armed ? " confirm" : ""), armed ? "Delete?" : "\u00d7");
  b.type = "button";
  b.setAttribute("aria-label", (armed ? "Confirm delete pick " : "Delete pick ") + p.text);
  b.addEventListener("click", () => {
    if (armed) {
      pendingPickDelete = null;
      state = deleteListPick(state, p.id);
      save();
      renderLists();
    } else {
      pendingPickDelete = p.id;
      renderLists();
      setTimeout(() => {
        if (pendingPickDelete === p.id) {
          pendingPickDelete = null;
          renderLists();
        }
      }, 3000);
    }
  });
  return b;
}

function renderRecentPicks() {
  const ul = $("#recent-picks");
  if (!ul) return;
  ul.replaceChildren();
  const picks = sortedPicks();
  $("#recent-picks-empty").hidden = picks.length > 0;
  $("#pick-count").textContent = picks.length ? picks.length + (picks.length === 1 ? " pick" : " picks") : "";
  for (const p of picks.slice(0, 30)) {
    const li = el("li", "pick-log-item");
    li.dataset.pickId = p.id;
    const body = el("div", "pick-log-body");
    body.appendChild(el("div", "pick-log-text", p.text));
    const meta = el("div", "pick-log-meta");
    meta.appendChild(el("span", "pill-mini", p.listName || "list"));
    meta.appendChild(el("span", "pill-mini " + p.source, p.source === "all" ? "all lists" : "single list"));
    meta.appendChild(el("span", "muted small", p.lisbonDate + " " + p.lisbonTime));
    body.appendChild(meta);
    li.appendChild(body);
    li.appendChild(pickDeleteButton(p));
    ul.appendChild(li);
  }
}

function listRecentStrip(listId) {
  const picks = sortedPicks().filter((p) => p.listId === listId);
  const box = el("div", "list-recent");
  if (!picks.length) return box;
  const det = el("details");
  det.appendChild(el("summary", "small muted", "Recent picks for this list (" + picks.length + ")"));
  const ul = el("ul", "pick-log compact");
  for (const p of picks.slice(0, 3)) {
    const li = el("li", "pick-log-item");
    const body = el("div", "pick-log-body");
    body.appendChild(el("div", "pick-log-text", p.text));
    const meta = el("div", "pick-log-meta");
    meta.appendChild(el("span", "pill-mini " + p.source, p.source === "all" ? "all lists" : "single list"));
    meta.appendChild(el("span", "muted small", p.lisbonDate + " " + p.lisbonTime));
    body.appendChild(meta);
    li.appendChild(body);
    ul.appendChild(li);
  }
  det.appendChild(ul);
  box.appendChild(det);
  return box;
}

// ---------- Edit dialog ----------
const dialog = $("#edit-dialog");
function askText(title, initial) {
  return new Promise((resolve) => {
    $("#edit-title").textContent = title;
    const input = $("#edit-input");
    input.value = initial;
    const onClose = () => {
      dialog.removeEventListener("close", onClose);
      resolve(dialog.returnValue === "save" ? input.value : null);
    };
    dialog.addEventListener("close", onClose);
    dialog.returnValue = "";
    dialog.showModal();
    input.focus();
    input.select();
  });
}

// ---------- Lists tab ----------
let lastAllPick = null;
let lastAllPickText = null;

// Put a question in the Roll input and go to the Roll tab.
function loadQuestion(text) {
  if (window.__pdNotesReady) disarmSuggestion();
  showTab("roll");
  questionInput.value = text;
  syncClear();
  $("#roll-hint").textContent = "";
  window.scrollTo(0, 0);
  questionInput.focus();
}

$("#pick-all-ask").addEventListener("click", () => {
  if (lastAllPickText) loadQuestion(askDiceQuestion(lastAllPickText));
});
const lastListPick = {};

function renderPick(container, itemEl, listEl, pick) {
  container.hidden = !pick;
  if (!pick) return;
  itemEl.textContent = pick.text;
  listEl.textContent = "from list: " + pick.listName;
}

$("#pick-all").addEventListener("click", () => pickAll());
$("#pick-all-again").addEventListener("click", () => pickAll());

function pickAll() {
  const pick = pickFromAll(state.lists, lastAllPick);
  const box = $("#pick-all-result");
  if (!pick) {
    box.hidden = false;
    $("#pick-all-item").textContent = "No items yet.";
    $("#pick-all-list").textContent = "Add a list and some items first.";
    $("#pick-all-again").hidden = true;
    $("#pick-all-ask").hidden = true;
    lastAllPickText = null;
    return;
  }
  $("#pick-all-again").hidden = false;
  $("#pick-all-ask").hidden = false;
  lastAllPick = pick.itemId;
  lastAllPickText = pick.text;
  renderPick(box, $("#pick-all-item"), $("#pick-all-list"), pick);
  state = addListPick(state, makeListPick(pick, "all"));
  save();
  renderLists();
  vibrate(15);
}

$("#new-list-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#new-list-name");
  if (!input.value.trim()) return;
  state = addList(state, input.value);
  const created = state.lists[state.lists.length - 1];
  if (created) expandedListIds.add(created.id);
  input.value = "";
  if (listFilter && created && !filterLists([created], listFilter).length) setListFilter("");
  save();
  renderLists();
  const ta = created && document.querySelector('[data-list-id="' + CSS.escape(created.id) + '"] textarea');
  if (ta) ta.focus();
});

const expandedListIds = new Set();
const collapsedPickResults = new Map(); // listId -> last pick text, shown on collapsed rows
let listFilter = "";

function setListFilter(value) {
  listFilter = String(value ?? "");
  $("#list-search").value = listFilter;
  $("#list-search-clear").hidden = listFilter.length === 0;
}

$("#list-search").addEventListener("input", (e) => {
  listFilter = e.target.value;
  $("#list-search-clear").hidden = listFilter.length === 0;
  renderLists();
});
$("#list-search-clear").addEventListener("click", () => {
  setListFilter("");
  renderLists();
  $("#list-search").focus();
});

function toggleList(listId) {
  if (expandedListIds.has(listId)) expandedListIds.delete(listId);
  else expandedListIds.add(listId);
  renderLists();
}

function pickFromListAndLog(listId) {
  const pick = pickFromList(state.lists, listId, lastListPick[listId] ?? null);
  if (!pick) return null;
  lastListPick[listId] = pick.itemId;
  collapsedPickResults.set(listId, pick.text);
  state = addListPick(state, makeListPick(pick, "single"));
  save();
  vibrate(15);
  return pick;
}

function showInlinePick(listId, text) {
  const fresh = document.querySelector('[data-list-id="' + CSS.escape(listId) + '"]');
  if (!fresh) return;
  const again = fresh.querySelector(".pick-inline");
  if (!again) return;
  again.hidden = false;
  again.querySelector(".pick-item").textContent = text;
  const btn = again.querySelector(".btn");
  if (btn) btn.dataset.pickText = text;
}

function renderLists() {
  const root = $("#lists");
  root.replaceChildren();
  $("#lists-empty").hidden = state.lists.length > 0;
  for (const id of [...expandedListIds]) if (!state.lists.some((l) => l.id === id)) expandedListIds.delete(id);

  renderRecentPicks();
  const query = listFilter.trim();
  const visible = filterLists(state.lists, query);
  const countEl = $("#list-filter-count");
  countEl.hidden = !query;
  countEl.textContent = query ? "Showing " + visible.length + " of " + state.lists.length + " lists" : "";
  const noMatch = $("#lists-no-match");
  noMatch.hidden = !(query && state.lists.length && !visible.length);
  noMatch.textContent = 'No lists match "' + query + '"';
  $("#list-filter").hidden = state.lists.length === 0;

  for (const list of visible) {
    const expanded = expandedListIds.has(list.id);
    const card = el("section", "card list-card" + (expanded ? " expanded" : " collapsed"));
    card.dataset.listId = list.id;

    const head = el("div", "list-head compact-head");
    const toggle = el("button", "list-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-label", (expanded ? "Collapse " : "Expand ") + list.name);
    toggle.appendChild(el("span", "chevron" + (expanded ? " open" : ""), "\u203a"));
    const titleWrap = el("span", "list-title-wrap");
    titleWrap.appendChild(el("span", "list-name", list.name));
    titleWrap.appendChild(el("span", "list-count muted small", list.items.length + (list.items.length === 1 ? " item" : " items")));
    toggle.appendChild(titleWrap);
    toggle.addEventListener("click", () => toggleList(list.id));
    head.appendChild(toggle);

    const quickPick = el("button", "btn small-btn primary quick-pick", "Pick");
    quickPick.type = "button";
    quickPick.disabled = list.items.length === 0;
    quickPick.setAttribute("aria-label", "Pick random from " + list.name);
    quickPick.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const pick = pickFromListAndLog(list.id);
      if (!pick) return;
      renderLists();
      showInlinePick(list.id, pick.text);
    });
    head.appendChild(quickPick);
    card.appendChild(head);

    if (!expanded) {
      const inline = el("div", "pick-inline collapsed-pick");
      const last = collapsedPickResults.get(list.id);
      inline.hidden = !last;
      inline.appendChild(el("div", "pick-item", last || ""));
      const acts = el("div", "pick-actions");
      const ask = el("button", "btn", "Ask dice");
      ask.type = "button";
      if (last) ask.dataset.pickText = last;
      ask.addEventListener("click", () => { if (ask.dataset.pickText) loadQuestion(askDiceQuestion(ask.dataset.pickText)); });
      acts.appendChild(ask);
      inline.appendChild(acts);
      card.appendChild(inline);
      root.appendChild(card);
      continue;
    }

    const tools = el("div", "list-tools");
    const ren = el("button", "btn small-btn", "Rename");
    ren.type = "button";
    ren.addEventListener("click", async () => {
      const v = await askText("Rename list", list.name);
      if (v != null && v.trim()) {
        state = renameList(state, list.id, v);
        save();
        renderLists();
      }
    });
    const delL = el("button", "btn small-btn danger", "Delete");
    delL.type = "button";
    delL.addEventListener("click", () => {
      if (confirm('Delete list "' + list.name + '" and its ' + list.items.length + " item(s)?")) {
        state = deleteList(state, list.id);
        expandedListIds.delete(list.id);
        collapsedPickResults.delete(list.id);
        save();
        renderLists();
      }
    });
    tools.append(ren, delL);
    card.appendChild(tools);

    const actions = el("div", "list-actions");
    const pickBtn = el("button", "btn primary", "Pick random");
    pickBtn.type = "button";
    pickBtn.disabled = list.items.length === 0;
    const inline = el("div", "pick-inline");
    inline.hidden = true;
    const inlineItem = el("div", "pick-item");
    inline.appendChild(inlineItem);
    const inlineActs = el("div", "pick-actions");
    const askBtn = el("button", "btn", "Ask dice");
    askBtn.type = "button";
    let inlinePickText = null;
    askBtn.addEventListener("click", () => {
      const t = inlinePickText || askBtn.dataset.pickText;
      if (t) loadQuestion(askDiceQuestion(t));
    });
    inlineActs.appendChild(askBtn);
    inline.appendChild(inlineActs);
    pickBtn.addEventListener("click", () => {
      const pick = pickFromListAndLog(list.id);
      if (!pick) return;
      renderLists();
      showInlinePick(list.id, pick.text);
    });
    actions.appendChild(pickBtn);
    card.append(actions, inline);

    const ul = el("ul", "items");
    for (const it of list.items) {
      const li = el("li", "item");
      li.appendChild(el("span", "item-text", it.text));
      const ed = el("button", "btn", "Edit");
      ed.type = "button";
      ed.setAttribute("aria-label", "Edit item " + it.text);
      ed.addEventListener("click", async () => {
        const v = await askText("Edit item", it.text);
        if (v != null && v.trim()) {
          state = editItem(state, list.id, it.id, v);
          save();
          renderLists();
        }
      });
      const rm = el("button", "del-btn", "\u00d7");
      rm.type = "button";
      rm.setAttribute("aria-label", "Delete item " + it.text);
      rm.addEventListener("click", () => {
        state = deleteItem(state, list.id, it.id);
        save();
        renderLists();
      });
      li.append(ed, rm);
      ul.appendChild(li);
    }
    card.appendChild(ul);
    if (!list.items.length) card.appendChild(el("p", "list-empty", "No items in this list yet."));

    const add = el("div", "add-item");
    const ta = el("textarea");
    ta.rows = 1;
    ta.placeholder = "Add item, or paste several (one per line)";
    ta.setAttribute("aria-label", "Add items to " + list.name);
    const addBtn = el("button", "btn", "Add");
    addBtn.type = "button";
    addBtn.addEventListener("click", () => {
      const texts = parseBulkItems(ta.value);
      if (!texts.length) return;
      state = addItems(state, list.id, texts);
      save();
      renderLists();
      const again = document.querySelector('[data-list-id="' + CSS.escape(list.id) + '"] textarea');
      if (again) again.focus();
    });
    add.append(ta, addBtn);
    card.appendChild(add);
    card.appendChild(listRecentStrip(list.id));
    root.appendChild(card);
  }
}

// ---------- Data: export / import ----------
function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function stamp() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

$("#export-json").addEventListener("click", () => {
  flushNoteEditor();
  const payload = { ...exportJsonPayload(state), notes: notesDoc.notes, deletedNotes: notesDoc.deleted };
  download("productivity-dice-" + stamp() + ".json", JSON.stringify(payload, null, 2), "application/json");
  $("#data-status").textContent = "JSON backup downloaded.";
});

$("#export-md").addEventListener("click", () => {
  download("productivity-dice-" + stamp() + ".md", fullMarkdown(), "text/markdown");
  $("#data-status").textContent = "Markdown downloaded.";
});

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  // Fallback for browsers without the async clipboard API
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch {}
  ta.remove();
  return ok;
}

$("#copy-md").addEventListener("click", async () => {
  const btn = $("#copy-md");
  const ok = await copyText(fullMarkdown());
  if (ok) {
    btn.textContent = "Copied";
    $("#data-status").textContent = "Markdown copied to the clipboard.";
    setTimeout(() => { btn.textContent = "Copy Markdown"; }, 1800);
  } else {
    $("#data-status").textContent = "Could not copy. Use Download .md instead.";
  }
});

// Import parsed JSON (from a file or pasted text). Same rules for both.
async function importParsed(parsed, status) {
  const kind = classifyImport(parsed);

  if (kind === "np-seed") {
    const check = validateNpSeedImport(parsed);
    if (!check.ok) {
      status.textContent = check.error;
      return false;
    }
    const existing = (state.importedNp && state.importedNp.entries) || [];
    if (existing.length && !confirm("Replace the " + existing.length + " imported NP entries on this device with the " + check.seed.entries.length + " entries in this file?\n\nRolls, lists and closes logged here are kept.")) {
      status.textContent = "Import cancelled. Nothing was changed.";
      return false;
    }
    state = applyNpSeedImport(state, check.seed);
    save({ sync: false });
    renderDataSummary();
    renderNp();
    status.textContent = npImportMessage(check.seed);
    return true;
  }

  const check = validateImport(parsed);
  if (!check.ok) {
    status.textContent = check.error;
    return false;
  }
  const incoming = applyBackupImport(state, parsed);
  const npCount = incoming.importedNp.entries.length;
  const msg =
    "Import " + check.counts.rolls + " roll(s), " + check.counts.lists + " list(s) and " + check.counts.npCloses + " NP close(s)" +
    (parsed.importedNp != null ? ", plus " + npCount + " imported NP entries" : "") + "?\n\n" +
    "OK replaces current data. Cancel keeps current data.";
  if (!confirm(msg)) {
    status.textContent = "Import cancelled. Nothing was changed.";
    return false;
  }
  state = incoming;
  // Older backups without notes leave existing notes alone.
  if (Array.isArray(parsed.notes)) {
    flushNoteEditor();
    notesDoc = normalizeNotesDoc({ notes: parsed.notes, deleted: parsed.deletedNotes });
    saveNotes();
    openNoteId = null;
    $("#note-editor").value = "";
    renderNotes();
  }
  state = withMirroredDismissals(state);
  latestId = null;
  $("#result").hidden = true;
  save();
  renderHistory();
  renderLists();
  if (state.rolls.length) {
    latestId = state.rolls[0].id;
    renderResult(state.rolls[0], false);
  }
  renderDataSummary();
  renderNp();
  status.textContent = "Import done.";
  return true;
}

async function importText(text, status) {
  const parsed = parseImportJson(text);
  if (parsed.parsed == null) {
    status.textContent = parsed.error;
    return false;
  }
  return importParsed(parsed.parsed, status);
}

async function handleImportFile(file) {
  await importText(await file.text(), $("#data-status"));
}

$("#paste-json-import").addEventListener("click", async () => {
  const ta = $("#paste-json-text");
  const status = $("#paste-status");
  if (!ta.value.trim()) {
    status.textContent = "Paste JSON text first.";
    return;
  }
  const ok = await importText(ta.value, status);
  if (ok) {
    ta.value = "";
    $("#data-status").textContent = status.textContent;
  }
});

$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;
  await handleImportFile(file);
});

for (const b of document.querySelectorAll("[data-open-import]")) {
  b.addEventListener("click", () => $("#import-file").click());
}

function renderDataSummary() {
  const items = state.lists.reduce((n, l) => n + l.items.length, 0);
  $("#data-summary").textContent =
    state.rolls.length + " roll(s), " + state.lists.length + " list(s), " + items + " item(s), " + (state.npCloses || []).length + " NP close(s) logged here, " +
    (((state.importedNp && state.importedNp.entries) || []).length) + " imported NP entries, stored on this device.";
}


// ---------- NP & Insights ----------
let npFilter = "All";
let pendingNpDelete = null;
let npVerdictChoice = null;
let npRankTouched = false;

function importedNp() {
  const imp = state.importedNp || {};
  return {
    entries: (imp.entries && imp.entries.length) ? imp.entries : (NP_SEED.entries || []),
    gaps: (imp.gaps && imp.gaps.length) ? imp.gaps : ((imp.entries && imp.entries.length) ? [] : (NP_SEED.gaps || [])),
  };
}

function npEntries() {
  return mergeNpEntries(importedNp().entries, state.npCloses || []);
}

function vClass(v) {
  return "v-" + String(v).toLowerCase();
}

function rankShift(e) {
  if (!e.rankAfter) return e.verdict;
  if (!e.rankBefore || e.rankBefore === e.rankAfter) return e.verdict + ", " + e.rankAfter;
  return e.verdict + ", " + e.rankBefore + " to " + e.rankAfter;
}

function renderNpRank(entries, stats) {
  const noHistory = !entries.length;
  $("#np-rank").textContent = stats.currentRank || "-";
  const last = stats.latest;
  $("#np-latest").textContent = last ? "Latest: " + last.date + ", " + last.verdict : "No NP history loaded yet";
  $("#np-starter").hidden = !noHistory;
  const c = $("#np-counts");
  c.replaceChildren();
  c.appendChild(el("span", "chip", stats.totalDays + " days"));
  for (const v of ["UP", "HOLD", "DOWN"]) c.appendChild(el("span", "chip " + v.toLowerCase(), stats.counts[v] + " " + v));
}

const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

function renderNpChart(entries) {
  const model = buildChartModel(entries, importedNp().gaps);
  const box = $("#np-chart");
  box.replaceChildren();
  if (!model.points.length) {
    box.appendChild(el("p", "empty", "No NP history loaded yet."));
    return;
  }
  const px = 7;
  const left = 34;
  const right = 16;
  const top = 12;
  const bottom = 34;
  const rowH = 18;
  const w = left + right + model.days * px;
  const h = top + bottom + model.maxRank * rowH;
  const x = (day) => left + day * px;
  const y = (rank) => top + (model.maxRank - rank) * rowH + rowH / 2;
  const svg = svgEl("svg", { width: w, height: h, viewBox: "0 0 " + w + " " + h, role: "img", "aria-label": "NP rank over time" });

  // Rank grid lines and labels
  for (let r = 1; r <= model.maxRank; r++) {
    svg.appendChild(svgEl("line", { x1: left - 4, x2: w - right, y1: y(r), y2: y(r), stroke: "#2d323d", "stroke-width": 1 }));
    svg.appendChild(svgEl("text", { x: left - 8, y: y(r) + 4, "text-anchor": "end" }, intToRomanSafe(r)));
  }

  // Month ticks
  let d = model.start;
  while (d <= model.end) {
    if (d.endsWith("-01") || d === model.start) {
      const day = Math.round((Date.parse(d) - Date.parse(model.start)) / 86400000);
      const label = new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: d === model.start ? "numeric" : undefined, month: "short", timeZone: "UTC" });
      svg.appendChild(svgEl("text", { x: x(day), y: h - 12, "text-anchor": d === model.start ? "start" : "middle" }, label));
    }
    d = new Date(Date.parse(d + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  }
  svg.appendChild(svgEl("text", { x: x(model.days), y: h - 12, "text-anchor": "end" }, model.end.slice(5)));

  // Gaps: dashed band
  for (const g of model.gaps) {
    const x1 = x(g.fromDay) - px / 2;
    const x2 = x(g.toDay) + px / 2;
    svg.appendChild(svgEl("rect", { x: x1, y: top, width: Math.max(2, x2 - x1), height: h - top - bottom, fill: "none", stroke: "#a3abba", "stroke-dasharray": "4 4", rx: 4 }));
    svg.appendChild(svgEl("text", { x: (x1 + x2) / 2, y: top + 12, "text-anchor": "middle" }, "not logged"));
  }

  // Connecting line, broken across gaps
  const colors = { UP: "#4ade80", HOLD: "#fbbf24", DOWN: "#fb7185" };
  for (let i = 1; i < model.points.length; i++) {
    const a = model.points[i - 1];
    const b = model.points[i];
    const broken = b.day - a.day > 1;
    svg.appendChild(svgEl("line", { x1: x(a.day), y1: y(a.rank), x2: x(b.day), y2: y(b.rank), stroke: broken ? "#a3abba" : "#5b6475", "stroke-width": broken ? 1.5 : 2, "stroke-dasharray": broken ? "4 4" : "" }));
  }

  // Points with larger invisible tap targets
  for (const p of model.points) {
    const g = svgEl("g", { tabindex: 0, role: "button", "aria-label": p.date + " " + p.verdict + " " + p.rankLabel });
    g.appendChild(svgEl("circle", { cx: x(p.day), cy: y(p.rank), r: 5, fill: colors[p.verdict] || "#5aa9ff", stroke: p.source === "local" ? "#f2f4f8" : "none", "stroke-width": 1.5 }));
    g.appendChild(svgEl("circle", { cx: x(p.day), cy: y(p.rank), r: 12, fill: "transparent" }));
    const entry = entries.find((e) => e.date === p.date);
    const show = () => {
      $("#np-chart-detail").textContent = p.date + ": " + rankShift(entry) + (entry.summary ? ". " + entry.summary : "");
    };
    g.addEventListener("click", show);
    g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") show(); });
    svg.appendChild(g);
  }
  box.appendChild(svg);
  // Start scrolled to the latest days
  box.scrollLeft = box.scrollWidth;
}

function intToRomanSafe(n) {
  const table = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, r] of table) while (n >= v) { out += r; n -= v; }
  return out;
}

function renderStretches(stats) {
  const ul = $("#np-stretches");
  ul.replaceChildren();
  const rows = [
    ["Best UP streak", stats.bestUpStreak],
    ["Best non-DOWN streak", stats.bestNonDownStreak],
  ];
  for (const [k, s] of rows) {
    const li = el("li");
    li.appendChild(el("span", "k", k));
    li.appendChild(el("span", "v", s.length ? s.length + (s.length === 1 ? " day" : " days") + " (" + s.start + " to " + s.end + ")" : "none"));
    ul.appendChild(li);
  }
  const li = el("li");
  li.appendChild(el("span", "k", "Peak rank"));
  const dates = stats.highestRankDates;
  li.appendChild(el("span", "v", stats.highestRank ? stats.highestRank + " (first reached " + dates[0] + (dates.length > 1 ? ", " + dates.length + " days at peak" : "") + ")" : "none"));
  ul.appendChild(li);
}

function renderUpDays(entries) {
  const box = $("#np-up-days");
  box.replaceChildren();
  const ups = getUpDayHighlights(entries);
  if (!ups.length) {
    box.appendChild(el("p", "empty", "No UP days in the log yet."));
    return;
  }
  for (const e of ups) {
    const det = el("details", "up-day");
    const sum = el("summary");
    sum.appendChild(el("span", "np-date", e.date));
    sum.appendChild(el("span", "v-up", rankShift(e)));
    det.appendChild(sum);
    const body = el("div", "body");
    body.appendChild(el("div", "", e.summary || "No summary recorded in the log."));
    if (e.lever) body.appendChild(el("div", "lever muted", "Lever set for the next day: " + e.lever));
    if (e.note) body.appendChild(el("div", "muted small", e.note));
    det.appendChild(body);
    box.appendChild(det);
  }
}

let pendingSavedDelete = null;

function renderFailSummary() {
  const box = $("#fail-summary");
  box.replaceChildren();
  const f = failSummary(state.rolls || []);
  if (!f.total) {
    box.appendChild(el("p", "empty", "No rolls yet."));
    return;
  }
  const ul = el("ul", "kv");
  const row = (k, v) => { const li = el("li"); li.appendChild(el("span", "k", k)); li.appendChild(el("span", "v", v)); ul.appendChild(li); };
  row("Rolls followed", f.followed + " of " + f.total);
  row("FAIL", String(f.fails));
  box.appendChild(ul);
  if (f.fails) {
    const det = el("details", "fail-list");
    det.appendChild(el("summary", "small", "Show FAIL rolls"));
    const list = el("ul", "pick-log");
    for (const r of f.failRolls) {
      const li = el("li", "pick-log-item");
      const body = el("div", "pick-log-body");
      const q = el("div", "pick-log-text");
      q.appendChild(document.createTextNode(r.question || "(no question)"));
      q.appendChild(el("span", "fail-badge", "FAIL"));
      body.appendChild(q);
      body.appendChild(el("div", "muted small", r.roll + " (" + r.label + ") | " + r.lisbonDate + " " + r.lisbonTime));
      li.appendChild(body);
      list.appendChild(li);
    }
    det.appendChild(list);
    box.appendChild(det);
  }
}

function treeSequence(tree) {
  const ol = el("ol", "tree-seq");
  for (const n of tree.nodes) {
    const li = el("li", n.roll.branchType === "sibling" ? "side" : "");
    li.style.setProperty("--depth", String(n.depth));
    if (n.roll.branchType === "sibling") li.appendChild(el("span", "side-badge", "side"));
    li.appendChild(document.createTextNode(n.roll.question));
    if (n.roll.mode === "versus") li.appendChild(el("span", "muted small", " (versus)"));
    if (isFail(n.roll)) li.appendChild(el("span", "fail-badge", "FAIL"));
    ol.appendChild(li);
  }
  return ol;
}

function renderUpTrees(entries) {
  const box = $("#up-trees");
  box.replaceChildren();
  const trees = upDayTrees(state.rolls || [], entries);
  if (!trees.length) {
    box.appendChild(el("p", "empty", "No choice trees on UP days yet. Trees with rolls on a day you close as UP will appear here."));
    return;
  }
  for (const t of trees.slice(0, 30)) {
    const card = el("div", "saved-tree");
    const head = el("div", "tree-head");
    head.appendChild(el("span", "tree-title", t.date + " | " + t.nodes.length + (t.nodes.length === 1 ? " roll" : " rolls")));
    head.appendChild(templateButton(t, true));
    card.appendChild(head);
    card.appendChild(treeSequence(t));
    box.appendChild(card);
  }
}

function loadTemplateStep(q) {
  if (window.__pdNotesReady) disarmSuggestion();
  if (q.mode === "versus") {
    setRollMode("versus");
    showTab("roll");
    $("#option-a").value = q.optionA || "";
    $("#option-b").value = q.optionB || "";
    window.scrollTo(0, 0);
    $("#option-a").focus();
    return;
  }
  setRollMode("question");
  loadQuestion(q.text);
}

function renderSavedTrees() {
  const box = $("#saved-trees");
  box.replaceChildren();
  const saved = [...(state.savedTrees || [])].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!saved.length) {
    box.appendChild(el("p", "empty", "No saved choice trees yet. Tap Save template on a tree in the Roll log."));
    return;
  }
  for (const t of saved) {
    const card = el("div", "saved-tree");
    card.dataset.savedId = t.id;
    const head = el("div", "tree-head");
    const title = el("span", "tree-title", t.name);
    if (t.fromUpDay) title.appendChild(el("span", "pill-mini up", "UP day"));
    head.appendChild(title);
    const armed = pendingSavedDelete === t.id;
    const del = el("button", "btn small-btn danger", armed ? "Tap again to delete" : "Delete");
    del.type = "button";
    del.addEventListener("click", () => {
      if (armed) {
        pendingSavedDelete = null;
        state = deleteSavedTree(state, t.id);
        save();
        renderHistory();
        renderNp();
      } else {
        pendingSavedDelete = t.id;
        renderSavedTrees();
        setTimeout(() => {
          if (pendingSavedDelete === t.id) {
            pendingSavedDelete = null;
            renderSavedTrees();
          }
        }, 3000);
      }
    });
    head.appendChild(del);
    card.appendChild(head);
    if (t.sourceDate) card.appendChild(el("div", "muted small", "From " + t.sourceDate));
    const ol = el("ol", "tree-seq");
    t.questions.forEach((q, i) => {
      const li = el("li", q.branchType === "sibling" ? "side" : "");
      li.style.setProperty("--depth", String(q.depth));
      const btn = el("button", "step-btn", "");
      btn.type = "button";
      if (q.branchType === "sibling") btn.appendChild(el("span", "side-badge", "side"));
      btn.appendChild(document.createTextNode(q.text));
      btn.setAttribute("aria-label", "Load step " + (i + 1) + ": " + q.text);
      btn.addEventListener("click", () => loadTemplateStep(q));
      li.appendChild(btn);
      ol.appendChild(li);
    });
    card.appendChild(ol);
    const load = el("button", "btn small-btn primary", "Load Q1");
    load.type = "button";
    load.addEventListener("click", () => { if (t.questions[0]) loadTemplateStep(t.questions[0]); });
    card.appendChild(load);
    box.appendChild(card);
  }
}

function renderNpHistory(entries) {
  const ul = $("#np-history");
  ul.replaceChildren();
  const gaps = importedNp().gaps;
  const desc = [...entries].sort((a, b) => b.date.localeCompare(a.date));
  for (const e of desc) {
    // Show a gap marker just above the first logged day after the gap (list is newest first).
    for (const g of gaps) {
      if (npFilter === "All" && e.date > g.to && !desc.some((o) => o.date > g.to && o.date < e.date)) {
        ul.appendChild(el("li", "gap-item", "Not logged: " + g.from + " to " + g.to + ". " + g.reason));
      }
    }
    if (npFilter !== "All" && e.verdict !== npFilter) continue;
    const li = el("li", "np-item");
    const det = el("details");
    const sum = el("summary");
    sum.appendChild(el("span", "np-date", e.date));
    sum.appendChild(el("span", vClass(e.verdict), rankShift(e)));
    if (e.source === "local") {
      sum.appendChild(el("span", "local-badge", "logged here"));
      const armed = pendingNpDelete === e.id;
      const del = el("button", "btn small-btn danger", armed ? "Tap again to delete" : "Delete");
      del.type = "button";
      del.setAttribute("aria-label", (armed ? "Confirm delete" : "Delete") + " NP close logged here for " + e.date);
      del.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (pendingNpDelete === e.id) {
          pendingNpDelete = null;
          state = deleteLocalNpClose(state, e.id);
          save();
          renderNp();
        } else {
          pendingNpDelete = e.id;
          renderNp();
          setTimeout(() => {
            if (pendingNpDelete === e.id) {
              pendingNpDelete = null;
              renderNp();
            }
          }, 3000);
        }
      });
      sum.appendChild(del);
    }
    if (e.summary) sum.appendChild(el("span", "np-snip", e.summary));
    det.appendChild(sum);
    const body = el("div", "body");
    body.appendChild(el("div", "", e.summary || "No summary recorded in the log."));
    if (e.lever) body.appendChild(el("div", "muted", "Lever set for the next day: " + e.lever));
    if (e.note) body.appendChild(el("div", "muted small", e.note));
    det.appendChild(body);
    li.appendChild(det);
    ul.appendChild(li);
  }
}

for (const b of document.querySelectorAll(".pill")) {
  b.addEventListener("click", () => {
    npFilter = b.dataset.filter;
    for (const p of document.querySelectorAll(".pill")) {
      const on = p === b;
      p.classList.toggle("active", on);
      p.setAttribute("aria-pressed", String(on));
    }
    renderNpHistory(npEntries());
  });
}

// Log NP close form
function todayLisbon() {
  return lisbonParts(new Date()).lisbonDate;
}

function rankBeforeFor(date) {
  const entries = npEntries().filter((e) => e.date < date && e.rankAfter);
  return entries.length ? entries[entries.length - 1].rankAfter : null;
}

function updateRankHint() {
  const date = $("#np-date").value;
  const before = date ? rankBeforeFor(date) : null;
  const auto = before && npVerdictChoice ? stepRank(before, npVerdictChoice) : null;
  if (!$("#np-rank-after").value || !npRankTouched) $("#np-rank-after").value = auto || "";
  $("#np-rank-hint").textContent = before
    ? "Previous rank " + before + ". UP adds 1, HOLD keeps it, DOWN subtracts 1 (never below I). You can edit the rank."
    : "No earlier rank found. Enter the rank after this close.";
}

for (const b of document.querySelectorAll(".vbtn")) {
  b.addEventListener("click", () => {
    npVerdictChoice = b.dataset.verdict;
    for (const o of document.querySelectorAll(".vbtn")) o.setAttribute("aria-pressed", String(o === b));
    npRankTouched = false;
    updateRankHint();
  });
}
$("#np-date").addEventListener("change", () => { npRankTouched = false; updateRankHint(); });
$("#np-rank-after").addEventListener("input", () => { npRankTouched = true; });
$("#log-close").addEventListener("toggle", () => {
  if ($("#log-close").open && !$("#np-date").value) $("#np-date").value = todayLisbon();
  updateRankHint();
});

$("#np-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const status = $("#np-form-status");
  const date = $("#np-date").value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { status.textContent = "Pick a date."; return; }
  if (!npVerdictChoice) { status.textContent = "Choose UP, HOLD or DOWN."; return; }
  const rank = $("#np-rank-after").value.trim().toUpperCase();
  if (!romanToInt(rank)) { status.textContent = "Rank must be a Roman numeral, for example XII."; return; }
  const existing = npEntries().find((x) => x.date === date);
  if (existing && !confirm(date + " already has a close (" + existing.verdict + ", " + existing.rankAfter + ", " + (existing.source === "local" ? "logged here" : "from the log") + "). Replace it with this one?")) return;
  state.npCloses = (state.npCloses || []).filter((c) => c.date !== date);
  state.npCloses.push({ id: newId(), date, verdict: npVerdictChoice, rankAfter: rank, note: $("#np-note").value.trim(), updatedAt: new Date().toISOString() });
  save();
  status.textContent = "Saved " + date + ": " + npVerdictChoice + ", " + rank + ".";
  $("#np-note").value = "";
  npVerdictChoice = null;
  npRankTouched = false;
  for (const o of document.querySelectorAll(".vbtn")) o.setAttribute("aria-pressed", "false");
  renderNp();
});

function renderNp() {
  if (!state.npCloses) state.npCloses = [];
  const entries = npEntries();
  const stats = computeNpStats(entries);
  renderNpRank(entries, stats);
  renderNpChart(entries);
  renderStretches(stats);
  renderUpDays(entries);
  renderFailSummary();
  renderUpTrees(entries);
  renderSavedTrees();
  renderNpHistory(entries);
}

// ---------- Init ----------
showTab((location.hash || "#roll").slice(1));
renderHistory();
renderNp();
renderLists();
syncClear();
if (state.rolls.length) {
  latestId = state.rolls[0].id;
  renderResult(state.rolls[0], false);
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// ---------- Private GitHub sync ----------
let syncCfg = loadSyncCfg();
let syncTimer = null;
let syncRunning = false;
let syncAgain = false;
let lastSyncState = "idle";

function loadSyncCfg() {
  try {
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (c && validateRepoSlug(c.repo) && typeof c.token === "string" && c.token) return { repo: c.repo, token: c.token, lastSyncIso: c.lastSyncIso || null };
  } catch {}
  return null;
}

function storeSyncCfg() {
  try {
    if (syncCfg) localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(syncCfg));
    else localStorage.removeItem(SYNC_STORAGE_KEY);
  } catch {}
}

function hhmm(iso) {
  return lisbonParts(new Date(iso)).lisbonTime.slice(0, 5);
}

function setSyncStatus(kind, text) {
  lastSyncState = kind;
  const line = $("#sync-status");
  if (line) line.textContent = text;
  const ind = $("#sync-indicator");
  if (!ind) return;
  ind.classList.toggle("error", kind === "error");
  if (!syncCfg && kind !== "error") { ind.hidden = true; return; }
  ind.hidden = false;
  if (kind === "synced") ind.textContent = "Synced " + text.replace(/^Synced at /, "").replace(" Lisbon", "");
  else if (kind === "syncing") ind.textContent = "Syncing...";
  else if (kind === "offline") ind.textContent = "Offline";
  else if (kind === "error") ind.textContent = "Sync error";
  else ind.textContent = "";
}

function renderSyncPanel() {
  const connected = !!syncCfg;
  $("#sync-connect").textContent = connected ? "Sync Now" : "Connect & Sync";
  $("#sync-disconnect").hidden = !connected;
  if (connected) {
    $("#sync-repo").value = syncCfg.repo;
    $("#sync-token").value = "";
    $("#sync-token").placeholder = "Token saved on this device";
  } else {
    $("#sync-token").placeholder = "github_pat_...";
  }
  if (!connected) setSyncStatus("idle", "Not connected (local only)");
  else if (syncCfg.lastSyncIso && lastSyncState === "idle") setSyncStatus("synced", "Synced at " + hhmm(syncCfg.lastSyncIso) + " Lisbon");
}

function scheduleSync() {
  if (!syncCfg) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync("auto"), 1500);
}

function applyMerged(merged) {
  // Keep anything the user changed while the sync was running by merging once more.
  const next = merged;
  state = { ...next, importedNp: state.importedNp || next.importedNp };
  save({ sync: false });
  renderHistory();
  renderLists();
  renderDataSummary();
  renderNp();
  if (latestId && !state.rolls.some((r) => r.id === latestId)) {
    latestId = null;
    $("#result").hidden = true;
  }
}

async function runSync(reason) {
  if (!syncCfg) return;
  if (syncRunning) { syncAgain = true; return; }
  if (!navigator.onLine) {
    setSyncStatus("offline", "Offline (saved locally)");
    return;
  }
  syncRunning = true;
  setSyncStatus("syncing", "Syncing...");
  const cfg = { repo: syncCfg.repo, token: syncCfg.token };
  try {
    let npNote = "";
    try {
      const np = await pullNpHistory(cfg);
      if (np.found && np.seed) {
        const before = JSON.stringify(state.importedNp);
        const incoming = JSON.stringify(np.seed);
        if (before !== incoming) {
          state = applyNpSeedImport(state, np.seed);
          save({ sync: false });
          renderNp();
          renderDataSummary();
        }
      } else {
        npNote = " No sync/np.json in the repo yet.";
      }
    } catch (e) {
      if (e && (e.status === 401 || e.status === 403 || e.status === 404)) throw e;
      npNote = " NP history not updated.";
    }
    const snapshot = JSON.stringify(state);
    const result = await syncStateTwoWay(cfg, state);
    // If local data changed during the request, merge the result with the latest local state.
    let merged = result.mergedState;
    if (JSON.stringify(state) !== snapshot) {
      const { mergeSyncState } = await import("./logic.js");
      merged = mergeSyncState(state, merged);
      syncAgain = true;
    }
    applyMerged(merged);
    // Notes live in their own private file. A notes problem never stops the rest of the sync.
    try {
      flushNoteEditor();
      const notesSnapshot = JSON.stringify(notesDoc);
      const nr = await syncNotesTwoWay(cfg, notesDoc, fetch, 2, loadNotesBase());
      if (nr.invalidRemote) {
        notesSyncError = "Notes sync error: sync/notes.json on GitHub is unreadable or invalid. It was not overwritten, and your notes stay on this device.";
      } else {
        notesSyncError = "";
        let mergedNotes = nr.mergedDoc;
        flushNoteEditor();
        if (JSON.stringify(notesDoc) !== notesSnapshot) {
          const { mergeNotesDocs } = await import("./logic.js");
          mergedNotes = mergeNotesDocs(notesDoc, mergedNotes, nr.base || loadNotesBase());
          syncAgain = true;
        }
        applySyncedNotes(mergedNotes);
        if (nr.base) saveNotesBase(nr.mergedDoc);
      }
    } catch (e) {
      notesSyncError = "Notes sync error: " + describeSyncError(e) + ". Your notes stay on this device.";
    }
    renderNotesList();
    // Suggested themes: read only. Missing, invalid or failed reads keep the last good cache.
    try {
      const sg = await pullSuggestions(cfg);
      if (sg.status === "ok") {
        suggestionsDoc = sg.doc;
        saveSuggestionsCache();
        renderSuggested();
      }
    } catch {}
    syncCfg.lastSyncIso = result.syncedAtIso;
    storeSyncCfg();
    setSyncStatus("synced", "Synced at " + hhmm(result.syncedAtIso) + " Lisbon");
    if (npNote) $("#sync-status").textContent += "." + npNote;
    if (notesSyncError) $("#sync-status").textContent += " " + notesSyncError;
  } catch (e) {
    const msg = describeSyncError(e);
    setSyncStatus(msg.startsWith("Offline") ? "offline" : "error", msg);
  } finally {
    syncRunning = false;
    if (syncAgain) {
      syncAgain = false;
      scheduleSync();
    }
  }
  void reason;
}

$("#sync-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const repo = $("#sync-repo").value.trim();
  const token = $("#sync-token").value.trim();
  if (!validateRepoSlug(repo)) {
    setSyncStatus("error", "Repo must look like owner/repo.");
    return;
  }
  if (!token && !(syncCfg && syncCfg.repo === repo)) {
    setSyncStatus("error", "Enter the token.");
    return;
  }
  const useToken = token || syncCfg.token;
  syncCfg = { repo, token: useToken, lastSyncIso: syncCfg ? syncCfg.lastSyncIso : null };
  storeSyncCfg();
  $("#sync-token").value = "";
  renderSyncPanel();
  runSync("manual");
});

$("#sync-disconnect").addEventListener("click", () => {
  clearTimeout(syncTimer);
  syncCfg = null;
  try { localStorage.removeItem(SYNC_STORAGE_KEY); } catch {}
  $("#sync-repo").value = "";
  $("#sync-token").value = "";
  lastSyncState = "idle";
  renderSyncPanel();
  $("#sync-indicator").hidden = true;
});

window.addEventListener("online", () => { if (syncCfg) runSync("online"); });
window.addEventListener("offline", () => { if (syncCfg) setSyncStatus("offline", "Offline (saved locally)"); });

renderSyncPanel();
if (syncCfg) {
  if (navigator.onLine) runSync("open");
  else setSyncStatus("offline", "Offline (saved locally)");
}

// ---------- Notes ----------
let notesReady = false;
let notesDoc = loadNotes();
let openNoteId = null;
let noteSaveTimer = null;
let pendingNoteDelete = null;
let notesSearch = "";
let notesSyncError = "";

function loadNotes() {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    return raw ? normalizeNotesDoc(JSON.parse(raw)) : emptyNotesDoc();
  } catch {
    return emptyNotesDoc();
  }
}

const NOTES_BASE_KEY = "productivity-dice:notes-base:v1";
function loadNotesBase() {
  try { return JSON.parse(localStorage.getItem(NOTES_BASE_KEY) || "null"); } catch { return null; }
}
function saveNotesBase(doc) {
  try {
    const base = {};
    for (const n of doc.notes || []) base[n.id] = n.text;
    localStorage.setItem(NOTES_BASE_KEY, JSON.stringify(base));
  } catch {}
}

function saveNotes() {
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notesDoc));
  } catch {
    alert("Could not save notes on this device. Storage may be full or blocked.");
  }
}

function noteEditor() { return $("#note-editor"); }

function setNoteStatus(text) {
  const s = $("#note-save-status");
  if (s) s.textContent = text;
}

// Save whatever is in the editor. Creates a note on first non-empty text.
function flushNoteEditor() {
  clearTimeout(noteSaveTimer);
  const ta = noteEditor();
  if (!ta) return;
  const text = ta.value;
  if (openNoteId) {
    const exists = notesDoc.notes.some((n) => n.id === openNoteId);
    if (!exists) {
      // Deleted elsewhere while typing: keep what is typed as the same note only if the user changed it.
      if (!text.trim()) return;
      if (ta.dataset.base === text) return;
      const iso = new Date().toISOString();
      notesDoc = { ...notesDoc, notes: [{ id: openNoteId, text, createdAt: iso, updatedAt: iso }, ...notesDoc.notes] };
    } else {
      const current = notesDoc.notes.find((n) => n.id === openNoteId);
      // Sync may have changed this note while the editor stayed open.
      if (ta.dataset.base !== undefined && text === ta.dataset.base) {
        if (current.text !== text && document.activeElement !== ta) {
          ta.value = current.text;
          ta.dataset.base = current.text;
        }
        return;
      }
      if (ta.dataset.base !== undefined && current.text !== ta.dataset.base && current.text !== text) {
        const copyId = conflictCopyId(openNoteId, current);
        if (!notesDoc.notes.some((n) => n.id === copyId)) {
          notesDoc = { ...notesDoc, notes: [{ id: copyId, text: current.text, createdAt: current.updatedAt || current.createdAt, updatedAt: current.updatedAt, conflictOf: openNoteId }, ...notesDoc.notes] };
        }
      }
      const before = notesDoc;
      notesDoc = editNote(notesDoc, openNoteId, text);
      if (notesDoc === before) return;
    }
  } else {
    if (!text.trim()) return;
    const r = addNote(notesDoc, text);
    notesDoc = r.doc;
    openNoteId = r.note.id;
  }
  ta.dataset.base = text;
  saveNotes();
  setNoteStatus("Saved");
  renderNotesList();
  updateNoteDeleteButton();
  scheduleSync();
}

function scheduleNoteSave() {
  setNoteStatus("Saving...");
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(flushNoteEditor, 500);
}

function updateNoteDeleteButton() {
  const b = $("#note-delete");
  b.hidden = !openNoteId || !notesDoc.notes.some((n) => n.id === openNoteId);
  b.textContent = pendingNoteDelete && pendingNoteDelete === openNoteId ? "Tap again to delete" : "Delete";
}

function openNote(id) {
  flushNoteEditor();
  const n = notesDoc.notes.find((x) => x.id === id);
  if (!n) return;
  openNoteId = id;
  const ta = noteEditor();
  ta.value = n.text;
  ta.dataset.base = n.text;
  pendingNoteDelete = null;
  setNoteStatus("");
  updateNoteDeleteButton();
  renderNotesList();
  ta.focus();
}

function startNewNote() {
  flushNoteEditor();
  openNoteId = null;
  const ta = noteEditor();
  ta.value = "";
  ta.dataset.base = "";
  pendingNoteDelete = null;
  setNoteStatus("");
  updateNoteDeleteButton();
  renderNotesList();
  ta.focus();
}

noteEditor().addEventListener("input", scheduleNoteSave);
noteEditor().addEventListener("blur", flushNoteEditor);
$("#note-new").addEventListener("click", startNewNote);
$("#note-delete").addEventListener("click", () => {
  flushNoteEditor();
  if (!openNoteId) return;
  if (pendingNoteDelete === openNoteId) {
    const id = openNoteId;
    pendingNoteDelete = null;
    notesDoc = deleteNote(notesDoc, id);
    saveNotes();
    openNoteId = null;
    noteEditor().value = "";
    noteEditor().dataset.base = "";
    setNoteStatus("Deleted");
    updateNoteDeleteButton();
    renderNotesList();
    scheduleSync();
  } else {
    pendingNoteDelete = openNoteId;
    updateNoteDeleteButton();
    setTimeout(() => { pendingNoteDelete = null; updateNoteDeleteButton(); }, 3000);
  }
});

function addBulkNotes(mode) {
  flushNoteEditor();
  const ta = $("#notes-bulk-text");
  const parts = splitBulkNotes(ta.value, mode);
  const status = $("#notes-bulk-status");
  if (!parts.length) {
    status.textContent = "Paste some text first.";
    return;
  }
  notesDoc = addNotes(notesDoc, parts).doc;
  saveNotes();
  ta.value = "";
  status.textContent = "Added " + parts.length + (parts.length === 1 ? " note." : " notes.");
  renderNotesList();
  scheduleSync();
}
$("#notes-bulk-one").addEventListener("click", () => addBulkNotes("one"));
$("#notes-bulk-lines").addEventListener("click", () => addBulkNotes("lines"));

$("#notes-search").addEventListener("input", (e) => {
  notesSearch = e.target.value;
  $("#notes-search-clear").hidden = !notesSearch;
  renderNotesList();
});
$("#notes-search-clear").addEventListener("click", () => {
  notesSearch = "";
  $("#notes-search").value = "";
  $("#notes-search-clear").hidden = true;
  renderNotesList();
  $("#notes-search").focus();
});

$("#notes-copy-all").addEventListener("click", async () => {
  flushNoteEditor();
  const btn = $("#notes-copy-all");
  if (!notesDoc.notes.length) {
    $("#notes-count").textContent = "No notes to copy.";
    return;
  }
  const ok = await copyText(notesToText(notesDoc.notes));
  btn.textContent = ok ? "Copied" : "Copy failed";
  setTimeout(() => { btn.textContent = "Copy all"; }, 1800);
});

function notePreview(text) {
  const first = String(text).split(/\r?\n/).find((l) => l.trim()) || "";
  return first.length > 90 ? first.slice(0, 89) + "..." : first;
}

function renderNotesList() {
  const box = $("#notes-list");
  if (!box) return;
  box.replaceChildren();
  const all = notesNewestFirst(notesDoc.notes);
  const shown = filterNotes(all, notesSearch);
  const count = $("#notes-count");
  if (notesSearch.trim()) count.textContent = "Showing " + shown.length + " of " + all.length + " notes";
  else count.textContent = all.length + (all.length === 1 ? " note" : " notes");
  const empty = $("#notes-empty");
  empty.hidden = shown.length > 0;
  empty.textContent = all.length ? 'No notes match "' + notesSearch.trim() + '"' : "No notes yet.";
  for (const n of shown) {
    const b = el("button", "note-row" + (n.id === openNoteId ? " open" : ""));
    b.type = "button";
    b.dataset.noteId = n.id;
    const main = el("span", "note-preview", notePreview(n.text) || "(empty note)");
    b.appendChild(main);
    const meta = [];
    if (n.conflictOf) meta.push("Conflict copy");
    if (n.updatedAt) {
      const p = lisbonParts(new Date(n.updatedAt));
      meta.push(p.lisbonDate + " " + p.lisbonTime.slice(0, 5));
    }
    b.appendChild(el("span", "note-meta muted small", meta.join(" | ")));
    b.addEventListener("click", () => openNote(n.id));
    box.appendChild(b);
  }
  const err = $("#notes-sync-error");
  err.hidden = !notesSyncError;
  err.textContent = notesSyncError;
}

function renderNotes() {
  renderNotesList();
  updateNoteDeleteButton();
}

function fullMarkdown() {
  flushNoteEditor();
  return exportMarkdown(state).replace(/\n*$/, "\n") + "\n" + notesMarkdown(notesDoc);
}

// Apply notes merged by sync without disturbing the open editor.
function applySyncedNotes(merged) {
  const ta = noteEditor();
  const focused = document.activeElement === ta;
  notesDoc = normalizeNotesDoc(merged);
  saveNotes();
  if (openNoteId && ta && !focused) {
    const n = notesDoc.notes.find((x) => x.id === openNoteId);
    if (n && ta.value === (ta.dataset.base ?? ta.value) && n.text !== ta.value) {
      ta.value = n.text;
      ta.dataset.base = n.text;
    }
  }
  if (ta && openNoteId) ta.dataset.base = ta.dataset.base ?? ta.value;
  renderNotesList();
  updateNoteDeleteButton();
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushNoteEditor(); });
window.addEventListener("pagehide", flushNoteEditor);

// ---------- Suggested roll themes ----------
let suggestionsDoc = loadSuggestionsCache();
let suggestionRun = loadSuggestionRun();
let suggestionArmed = null; // { suggestionId, index } while the form holds a suggestion question
let openSuggestionId = null;

function loadSuggestionsCache() {
  try {
    const raw = localStorage.getItem(SUGGESTIONS_CACHE_KEY);
    if (!raw) return null;
    const parsed = parseSuggestions(raw);
    return parsed.ok ? parsed.doc : null;
  } catch {
    return null;
  }
}

function saveSuggestionsCache() {
  try {
    if (suggestionsDoc) localStorage.setItem(SUGGESTIONS_CACHE_KEY, JSON.stringify(suggestionsDoc));
  } catch {}
}

function loadSuggestionRun() {
  try {
    const raw = localStorage.getItem(SUGGESTION_RUN_KEY);
    const r = raw ? JSON.parse(raw) : null;
    return r && typeof r.suggestionId === "string" && r.rolled && typeof r.rolled === "object" ? r : null;
  } catch {
    return null;
  }
}

function saveSuggestionRun() {
  try {
    if (suggestionRun) localStorage.setItem(SUGGESTION_RUN_KEY, JSON.stringify(suggestionRun));
    else localStorage.removeItem(SUGGESTION_RUN_KEY);
  } catch {}
}

function loadDismissalMirror() {
  try {
    return JSON.parse(localStorage.getItem(DISMISSALS_MIRROR_KEY) || "[]");
  } catch {
    return [];
  }
}

function withMirroredDismissals(st) {
  return { ...st, suggestionDismissals: mergeDismissals(st.suggestionDismissals, loadDismissalMirror()) };
}

function mirrorDismissals() {
  try {
    localStorage.setItem(DISMISSALS_MIRROR_KEY, JSON.stringify(mergeDismissals(state.suggestionDismissals, loadDismissalMirror())));
  } catch {}
}

state = withMirroredDismissals(state);

function disarmSuggestion() {
  suggestionArmed = null;
}

function currentSuggestion(id) {
  const list = suggestionsDoc && suggestionsDoc.suggestions ? suggestionsDoc.suggestions : [];
  return list.find((s) => s.id === id) || null;
}

function placeSuggestionEntry(entry, index) {
  const run = suggestionRun;
  const s = currentSuggestion(run.suggestionId);
  const questions = s ? s.questions : run.questions || [];
  // Forget rolls deleted since.
  const rolled = {};
  for (const [k, id] of Object.entries(run.rolled || {})) if (state.rolls.some((r) => r.id === id)) rolled[k] = id;
  const runRolls = Object.values(rolled).map((id) => state.rolls.find((r) => r.id === id)).filter(Boolean);
  const treeRoot = runRolls.length ? state.rolls.find((r) => r.id === runRolls[0].treeId) : null;
  const spot = suggestionPlacement(questions, rolled, index, treeRoot ? treeRoot.id : null);
  const target = spot.targetId ? state.rolls.find((r) => r.id === spot.targetId) : null;
  const placed = placeInTree(entry, target ? spot.branch : "root", target);
  run.rolled = { ...rolled, [index]: placed.id };
  if (!run.rootRollId || !state.rolls.some((r) => r.id === run.rootRollId)) run.rootRollId = placed.treeId;
  saveSuggestionRun();
  return placed;
}

function armSuggestionQuestion(s, index) {
  const q = s.questions[index];
  if (!q) return;
  if (!suggestionRun || suggestionRun.suggestionId !== s.id) {
    suggestionRun = { suggestionId: s.id, rolled: {}, rootRollId: null, questions: s.questions };
    saveSuggestionRun();
  }
  setBranch("root");
  loadTemplateStep(q);
  suggestionArmed = { suggestionId: s.id, index };
  renderSuggested();
}

questionInput.addEventListener("input", disarmSuggestion);
$("#option-a").addEventListener("input", disarmSuggestion);
$("#option-b").addEventListener("input", disarmSuggestion);
for (const b of document.querySelectorAll("#branch-switch .seg, #mode-switch .seg")) b.addEventListener("click", disarmSuggestion);

function renderSuggested() {
  const box = $("#suggested");
  if (!box) return;
  const visible = visibleSuggestions(suggestionsDoc, state.suggestionDismissals);
  const runSuggestion = suggestionRun ? currentSuggestion(suggestionRun.suggestionId) : null;
  const runDismissed = !!suggestionRun && (state.suggestionDismissals || []).some((d) => d.id === suggestionRun.suggestionId) && !visible.some((s) => s.id === suggestionRun.suggestionId);
  const showRun = !!suggestionRun && !runDismissed && !visible.some((s) => s.id === suggestionRun.suggestionId);
  if (!visible.length && (!suggestionRun || runDismissed)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const chips = $("#suggested-chips");
  chips.replaceChildren();
  for (const s of visible) {
    const c = el("button", "chip" + (openSuggestionId === s.id ? " active" : ""), s.name);
    c.type = "button";
    c.dataset.suggestionId = s.id;
    c.setAttribute("aria-expanded", String(openSuggestionId === s.id));
    c.addEventListener("click", () => {
      openSuggestionId = openSuggestionId === s.id ? null : s.id;
      renderSuggested();
    });
    chips.appendChild(c);
  }
  if (showRun || (!visible.length && suggestionRun)) {
    const c = el("button", "chip", "Run: " + (runSuggestion ? runSuggestion.name : "suggested theme"));
    c.type = "button";
    c.addEventListener("click", () => { openSuggestionId = suggestionRun.suggestionId; renderSuggested(); });
    chips.appendChild(c);
  }
  const detail = $("#suggested-detail");
  const s = openSuggestionId ? currentSuggestion(openSuggestionId) : null;
  if (!openSuggestionId || (!s && !(suggestionRun && suggestionRun.suggestionId === openSuggestionId))) {
    detail.hidden = true;
    detail.replaceChildren();
    return;
  }
  detail.hidden = false;
  detail.replaceChildren();
  const questions = s ? s.questions : (suggestionRun && suggestionRun.questions) || [];
  detail.appendChild(el("div", "suggested-title", s ? s.name : "Suggested theme"));
  if (s && s.why) detail.appendChild(el("p", "suggested-why", s.why));
  const run = suggestionRun && suggestionRun.suggestionId === openSuggestionId ? suggestionRun : null;
  const ol = el("ol", "suggested-questions");
  questions.forEach((q, i) => {
    const li = el("li", q.branchType === "sibling" ? "side" : "");
    li.style.setProperty("--depth", String(Math.min(q.depth || 0, 4)));
    const done = run && run.rolled && run.rolled[i] && state.rolls.some((r) => r.id === run.rolled[i]);
    const b = el("button", "step-btn" + (done ? " done" : "") + (suggestionArmed && suggestionArmed.index === i && suggestionArmed.suggestionId === openSuggestionId ? " armed" : ""));
    b.type = "button";
    b.dataset.qIndex = String(i);
    if (q.branchType === "sibling") b.appendChild(el("span", "side-badge", "side"));
    b.appendChild(document.createTextNode((done ? "Rolled: " : "") + q.text));
    b.addEventListener("click", () => armSuggestionQuestion(s || { id: openSuggestionId, questions }, i));
    li.appendChild(b);
    ol.appendChild(li);
  });
  detail.appendChild(ol);
  detail.appendChild(el("p", "muted small", "Tap a question to put it in the roll form, then roll. Rolls from this theme join one tree."));
  const actions = el("div", "row suggested-actions");
  if (s) {
    const saved = (state.savedTrees || []).some((t) => t.sourceTreeId === "suggestion:" + s.id);
    const saveBtn = el("button", "btn small-btn", saved ? "Saved" : "Save");
    saveBtn.type = "button";
    saveBtn.disabled = saved;
    saveBtn.addEventListener("click", () => {
      state = saveTemplate(state, templateFromSuggestion(s));
      save();
      renderNp();
      renderSuggested();
    });
    actions.appendChild(saveBtn);
    const dis = el("button", "btn small-btn", "Dismiss");
    dis.type = "button";
    dis.addEventListener("click", () => {
      state = { ...state, suggestionDismissals: dismissSuggestion(state.suggestionDismissals, s) };
      mirrorDismissals();
      save();
      if (suggestionRun && suggestionRun.suggestionId === s.id) {
        suggestionRun = null;
        suggestionArmed = null;
        saveSuggestionRun();
      }
      openSuggestionId = null;
      renderSuggested();
    });
    actions.appendChild(dis);
  }
  if (run) {
    const again = el("button", "btn small-btn", "Start again");
    again.type = "button";
    again.addEventListener("click", () => {
      suggestionRun = { suggestionId: run.suggestionId, rolled: {}, rootRollId: null, questions };
      suggestionArmed = null;
      saveSuggestionRun();
      renderSuggested();
    });
    const fin = el("button", "btn small-btn", "Finish run");
    fin.type = "button";
    fin.addEventListener("click", () => {
      suggestionRun = null;
      suggestionArmed = null;
      saveSuggestionRun();
      renderSuggested();
    });
    actions.appendChild(again);
    actions.appendChild(fin);
  }
  detail.appendChild(actions);
}


window.__pdNotesReady = true;
renderSuggested();
renderNotes();
if ((location.hash || "#roll").slice(1) === "notes") showTab("notes");
