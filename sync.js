// Private GitHub sync through the GitHub Contents API.
// Settings (repo slug and token) are passed in by the app and are never stored here.

import {
  decodeUtf8Base64,
  encodeUtf8Base64,
  emptySyncDoc,
  mergeSyncState,
  parseImportJson,
  syncContentEquals,
  toSyncDoc,
  mergeNotesDocs,
  normalizeNotesDoc,
  notesContentEquals,
  notesDocIsStrictlyValid,
  parseSuggestions,
  notesBaseMap,
  validateNpSeedImport,
} from "./logic.js";

export const SYNC_STORAGE_KEY = "productivity_dice_sync_v1";
export const NP_PATH = "sync/np.json";
export const STATE_PATH = "sync/state.json";
export const NOTES_PATH = "sync/notes.json";
export const SUGGESTIONS_PATH = "sync/suggestions.json";
const API = "https://api.github.com/repos/";

export function validateRepoSlug(str) {
  return typeof str === "string" && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(str.trim());
}

export class SyncError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function describeSyncError(err) {
  const status = err && err.status;
  if (status === 401) return "401: Check token";
  if (status === 403) return "403: Token lacks access, or rate limit reached";
  if (status === 404) return "404: Check repo name or token access";
  if (status === 409 || status === 422) return "Conflict while saving. Try Sync Now again.";
  if (status) return "Sync error " + status;
  return "Offline (saved locally)";
}

function headers(cfg, extra = {}) {
  return {
    Authorization: "Bearer " + cfg.token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...extra,
  };
}

function contentsUrl(cfg, path) {
  const [owner, repo] = cfg.repo.trim().split("/");
  return API + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/contents/" + path;
}

// GET one file. Returns { missing: true } on 404, otherwise { sha, text }.
async function getFile(cfg, path, fetchImpl) {
  const res = await fetchImpl(contentsUrl(cfg, path), { method: "GET", headers: headers(cfg), cache: "no-store" });
  if (res.status === 404) return { missing: true, sha: null, text: null };
  if (!res.ok) throw new SyncError(res.status, "GET " + path + " failed");
  const body = await res.json();
  let text = "";
  if (body && typeof body.content === "string" && body.content.length) text = decodeUtf8Base64(body.content);
  else if (body && body.download_url) {
    const raw = await fetchImpl(body.download_url, { cache: "no-store" });
    if (raw.ok) text = await raw.text();
  }
  return { missing: false, sha: body.sha || null, text };
}

async function putFile(cfg, path, text, sha, message, fetchImpl) {
  const payload = { message, content: encodeUtf8Base64(text) };
  if (sha) payload.sha = sha;
  return fetchImpl(contentsUrl(cfg, path), {
    method: "PUT",
    headers: headers(cfg, { "Content-Type": "application/json" }),
    cache: "no-store",
    body: JSON.stringify(payload),
  });
}

// Pull the NP history file. Returns { found, seed } or throws SyncError.
export async function pullNpHistory(cfg, fetchImpl = fetch) {
  const file = await getFile(cfg, NP_PATH, fetchImpl);
  if (file.missing) return { found: false, seed: null };
  const check = parseImportJson(file.text);
  if (!check.ok || check.kind !== "np-seed") {
    // Also accept a bare history object without the type field, if it validates as a seed.
    let parsed = null;
    try { parsed = JSON.parse(file.text); } catch {}
    const alt = parsed && typeof parsed === "object" ? validateNpSeedImport({ ...parsed, type: "np-history-seed" }) : { ok: false };
    if (!alt.ok) throw new SyncError(0, "sync/np.json is not a valid NP history file");
    return { found: true, seed: alt.seed };
  }
  return { found: true, seed: validateNpSeedImport(check.parsed).seed };
}

async function getRemoteState(cfg, fetchImpl) {
  const file = await getFile(cfg, STATE_PATH, fetchImpl);
  if (file.missing) return { exists: false, sha: null, doc: emptySyncDoc() };
  let doc;
  try {
    doc = JSON.parse(file.text);
  } catch {
    throw new SyncError(0, "sync/state.json is not valid JSON");
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new SyncError(0, "sync/state.json has an unexpected shape");
  return { exists: true, sha: file.sha, doc };
}

// Two-way sync of rolls, lists and phone-logged NP closes.
// Returns { mergedState, pushed, pulled, syncedAtIso }.
export async function syncStateTwoWay(cfg, localState, fetchImpl = fetch, maxRetries = 2) {
  let remote = await getRemoteState(cfg, fetchImpl);
  for (let attempt = 0; ; attempt++) {
    const mergedState = mergeSyncState(localState, remote.doc);
    const pulled = !syncContentEquals(mergedState, localState);
    const needsPush = !remote.exists || !syncContentEquals(mergedState, remote.doc);
    if (!needsPush) {
      return { mergedState, pushed: false, pulled, syncedAtIso: new Date().toISOString() };
    }
    const text = JSON.stringify(toSyncDoc(mergedState), null, 2) + "\n";
    const res = await putFile(cfg, STATE_PATH, text, remote.sha, "Sync state from Productivity Dice PWA", fetchImpl);
    if (res.ok) {
      return { mergedState, pushed: true, pulled, syncedAtIso: new Date().toISOString() };
    }
    if ((res.status === 409 || res.status === 422) && attempt < maxRetries) {
      remote = await getRemoteState(cfg, fetchImpl);
      continue;
    }
    throw new SyncError(res.status, "PUT sync/state.json failed");
  }
}

// ---- Notes: separate private file sync/notes.json ----

async function getRemoteNotes(cfg, fetchImpl) {
  const file = await getFile(cfg, NOTES_PATH, fetchImpl);
  if (file.missing) return { exists: false, sha: null, doc: null };
  let parsed;
  try {
    parsed = JSON.parse(file.text);
  } catch {
    return { exists: true, invalid: true, sha: file.sha };
  }
  if (!notesDocIsStrictlyValid(parsed)) return { exists: true, invalid: true, sha: file.sha };
  return { exists: true, invalid: false, sha: file.sha, doc: normalizeNotesDoc(parsed) };
}

// Two-way sync of notes. A 404 creates the file on first push.
// An existing but unreadable or invalid remote file is never overwritten.
// Returns { mergedDoc, pushed, pulled, invalidRemote }.
export async function syncNotesTwoWay(cfg, localDoc, fetchImpl = fetch, maxRetries = 2, syncedBase = null) {
  let remote = await getRemoteNotes(cfg, fetchImpl);
  if (remote.invalid) return { mergedDoc: normalizeNotesDoc(localDoc), pushed: false, pulled: false, invalidRemote: true, base: syncedBase };
  for (let attempt = 0; ; attempt++) {
    const remoteDoc = remote.exists ? remote.doc : { version: 1, notes: [], deleted: [] };
    const mergedDoc = mergeNotesDocs(localDoc, remoteDoc, syncedBase);
    const pulled = !notesContentEquals(mergedDoc, localDoc);
    const needsPush = !remote.exists || !notesContentEquals(mergedDoc, remoteDoc);
    if (!needsPush) return { mergedDoc, pushed: false, pulled, invalidRemote: false, base: notesBaseMap(mergedDoc) };
    const text = JSON.stringify({ ...mergedDoc, updatedAt: new Date().toISOString() }, null, 2) + "\n";
    const res = await putFile(cfg, NOTES_PATH, text, remote.exists ? remote.sha : null, "Sync notes from Productivity Dice PWA", fetchImpl);
    if (res.ok) return { mergedDoc, pushed: true, pulled, invalidRemote: false, base: notesBaseMap(mergedDoc) };
    if ((res.status === 409 || res.status === 422) && attempt < maxRetries) {
      remote = await getRemoteNotes(cfg, fetchImpl);
      if (remote.invalid) return { mergedDoc: normalizeNotesDoc(localDoc), pushed: false, pulled: false, invalidRemote: true, base: syncedBase };
      continue;
    }
    throw new SyncError(res.status, "PUT sync/notes.json failed");
  }
}

// ---- Suggestions: read only. The app never writes sync/suggestions.json. ----
// Returns { status: "ok" | "missing" | "invalid", doc, skipped }.
export async function pullSuggestions(cfg, fetchImpl = fetch) {
  const file = await getFile(cfg, SUGGESTIONS_PATH, fetchImpl);
  if (file.missing) return { status: "missing", doc: null, skipped: 0 };
  const parsed = parseSuggestions(file.text);
  if (!parsed.ok) return { status: "invalid", doc: null, skipped: 0 };
  return { status: "ok", doc: parsed.doc, skipped: parsed.skipped };
}
