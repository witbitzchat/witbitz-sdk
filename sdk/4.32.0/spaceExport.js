// Export / recreate a Space (this file is the description — there is no separate doc). EXPORT decrypts the FULL ledger + the agent config into a portable,
// human-readable JSON — for debugging, a plaintext backup, and recreating the room elsewhere. RECREATE mints a fresh
// room from such a bundle (its config) and replays the entries (mirror, server-deduped by id). Unlike the sealed offline
// backup (offlineBundle.js), this file is DECRYPTED cleartext — treat it exactly like the conversation it contains.
export const EXPORT_KIND = 'witbitz-space-export'

// Build a decrypted snapshot of a room: { v, kind, room, title, exportedAt, count, config?, entries }.
// entries = the COMPLETE ledger (poll with sinceCount=0 returns all of it, decrypted). config is best-effort.
// READER, not (mk, client). The export is now assembled ENTIRELY IN L1: `reader` is the l1 façade, so the ledger is
// polled and the config read by the realm that HOLDS mk, and only plaintext comes back. The app never needs the key.
//
// That is what finally fixes this. The old signature forced the caller to produce mk in the app realm, which under
// mk-confinement it does not have — and the three attempts to find it there each failed differently: `recallMk` (the
// main thread has none), then `awaitVaultKey` (the vault answers from a page-level keyring that a worker-remembered
// key never reaches). Asking the holder to do the work removes the question instead of answering it.
//
// `reader` needs exactly two methods, both already l1 ops: poll(room, undefined, 0) and getConfig(room).
import { readAllPages } from './ledgerView.js'
import { buildAppFile, cleanAppFile } from './miniAppFile.js'
const EXPORT_READS = 3 // whole reads of a room that keeps changing between its pages, before the export asks for a retry
export async function exportSpace(room, reader, meta = {}) {
  if (!room || !reader || typeof reader.poll !== 'function') throw new Error('bad_args')
  // the whole history, every page — ONE revision of it: pages read while the room changed are read again, a few times, before the
  // export gives up and asks for a retry (side sweep: portable-export-mixes-history-revisions)
  let p = null
  for (let tries = 0; tries < EXPORT_READS; tries++) { p = await readAllPages((since) => reader.poll(room, undefined, since)); if (!(p && p.mixed && !p.incomplete)) break }
  // A page that failed would make a SHORT export look whole: refuse it, so the person tries again (sync sweep, 2026-10-10).
  // …and so would a page that opened only part of its entries (`refused`: an earlier room key out of reach just now — side sweep 2026-11-28)
  if (p && (p.incomplete || p.refused)) throw Object.assign(new Error('export_incomplete'), { userMsg: 'Part of this Space’s history couldn’t be read — try the export again.' })
  if (p && p.mixed) throw Object.assign(new Error('export_changing'), { userMsg: 'This Space changed while it was being exported — try the export again.' })
  const raw = p && Array.isArray(p.entries) ? p.entries : []
  // Collapse fork/relink mirror duplicates by canonical id (a fork changes the `sh:<sharedRoom>:` prefix), so an export
  // matches what's shown in-app and a recreate doesn't carry doubles — even if the server ledger hasn't been collapsed yet.
  const canon = (id) => { const s = String(id == null ? '' : id); const m = /^sh:sp-[^:]+:(.+)$/.exec(s); return m ? 'sh:' + m[1] : s }
  const seenC = new Set()
  const entries = raw.filter((e) => { if (!e || e.id == null) return true; const c = canon(e.id); if (seenC.has(c)) return false; seenC.add(c); return true })
  let config = null
  try { config = typeof reader.getConfig === 'function' ? portableConfig(await reader.getConfig(room)) : null } catch { /* config is best-effort — a ledger-only export is still useful */ }
  const withBytes = typeof reader.blob === 'function' ? await Promise.all(entries.map((e) => inlineAttachments(e, room, reader))) : entries
  // DIAGNOSTICS (the owner, 2026-10-04, after a members sheet nobody could explain from the file: "add more info to the
  // export"). The guest book and the server's sign-in records are what the members sheet is built from; the authors
  // summary says which keys each name posted under; `device` is what the exporting device holds (public keys only).
  let guestBook = null
  try {
    const g = typeof reader.state === 'function' ? await reader.state(room, 'roster') : null
    // The roster is kept as `{ people: [...] }` OR as a bare array (roomRoster.js `rows`, the SDK keeps that shape).
    const people = Array.isArray(g && g.state) ? g.state : (g && g.state && Array.isArray(g.state.people)) ? g.state.people : []
    if (g && (g.state || g.seen)) guestBook = { people, ...(g.seen ? { seen: g.seen } : {}) }
  } catch { /* best-effort, like the config */ }
  // the cards the messages point at (itinerary, places, a shared location) — each the Space's own document, read as it is now
  let views = null
  if (typeof reader.state === 'function') {
    for (const name of viewNamesOf(entries)) {
      try { const d = await reader.state(room, name); if (d && d.state != null) (views = views || {})[name] = { state: d.state, ...(typeof d.summary === 'string' && d.summary ? { summary: d.summary } : {}) } } catch { /* a card that will not read is left out */ }
    }
  }
  const { apps, unread: appsMissing } = await readApps(room, reader, entries)
  return {
    v: 1, kind: EXPORT_KIND, room, title: meta.title || '', exportedAt: meta.now || Date.now(), count: entries.length,
    ...(meta.device ? { device: meta.device } : {}),
    ...(config ? { config } : {}),
    ...(guestBook ? { guestBook } : {}),
    authors: authorsOf(entries),
    ...(views ? { views } : {}),
    ...(apps.length ? { apps } : {}),
    ...(appsMissing ? { appsMissing } : {}),
    entries: withBytes,
  }
}

/** A readable file carries no credential: a connection's callKey spends it, and keyChain holds the room's earlier keys. The
 *  connections stay listed by name. Every export goes through it — the regular app's as the SDK's (side sweep:
 *  portable-export-includes-room-credentials). A new copy; the room's config object is not changed. */
export function portableConfig(config) {
  if (!config || typeof config !== 'object') return config
  const { keyChain, ...out } = config
  if (Array.isArray(out.connections)) out.connections = out.connections.map((c) => { if (!c || typeof c !== 'object') return c; const { callKey, ...rest } = c; return rest })
  return out
}

const keyIdOf = (k) => (k && k.x && k.y ? k.x.slice(0, 8) + '…' : '')
/** Per author: how many entries, under which signing keys, verified or not, the attested @username, first/last time. */
export function authorsOf(entries = []) {
  const by = new Map()
  for (const e of entries) {
    if (!e || e.self) continue
    const name = String(e.name || e.from || (e.kind === 'agent' ? 'agent' : '?'))
    const a = by.get(name) || { name, kinds: {}, entries: 0, verified: 0, keys: [], first: e.ts || 0, last: e.ts || 0 }
    a.entries++; if (e.verified === true) a.verified++
    a.kinds[e.kind || 'text'] = (a.kinds[e.kind || 'text'] || 0) + 1
    if (e.user && !a.user) a.user = e.user
    const k = keyIdOf(e.spk || e.vspk); if (k && !a.keys.includes(k)) a.keys.push(k)
    if (e.ts) { a.first = Math.min(a.first || e.ts, e.ts); a.last = Math.max(a.last, e.ts) }
    by.set(name, a)
  }
  return [...by.values()]
}

// An export is the WHOLE conversation, attachments included. A photo or document stored OUT OF LINE is a pointer in its
// entry (`ref` / `parts`) to a blob sealed to THIS room's key — useless in a file, and useless to a recreated room (a new
// key). So the export carries the bytes inline (reader.blob = the l1 op that opens a blob), and a recreate's mirror
// stores them out of line again under the new room. Best-effort per attachment: one that will not open keeps its pointer.
const isStored = (a) => !!a && !(typeof a.b64 === 'string' && a.b64) && ((typeof a.ref === 'string' && !!a.ref) || (Array.isArray(a.parts) && a.parts.length > 0))
async function inlineAttachments(e, room, reader) {
  if (!e || typeof e !== 'object') return e
  const out = { ...e }
  for (const k of ['images', 'files']) {
    if (!Array.isArray(e[k]) || !e[k].some(isStored)) continue
    out[k] = await Promise.all(e[k].map(async (a) => {
      if (!isStored(a)) return a
      try {
        const refs = Array.isArray(a.parts) && a.parts.length ? a.parts : [a.ref] // empty parts → `ref`, media.js's rule (sync sweep, 2026-10-10)
        if (!refs[0]) return a
        const parts = await Promise.all(refs.map((ref) => reader.blob(room, ref)))
        if (parts.some((p) => !p || p.status !== 200 || typeof p.b64 !== 'string' || !p.b64)) return a
        const { ref, parts: _p, size, ...rest } = a
        return { ...rest, b64: parts.map((p) => p.b64).join(''), mime: a.mime || parts[0].mime || 'application/octet-stream' }
      } catch { return a }
    }))
  }
  return out
}

/** A linked continuation's EARLIER VERSIONS' entries (bundle.earlier): their attachments are sealed to the version each entry came
 *  from (`epochRoom`, spaceFork readEpochChain), so `blob(epochRoom, ref)` reads them with that version's key — bytes inline, as the
 *  room's own; one that will not open keeps its pointer and is counted (side sweep: portable-export-silent-attachment-read-failure). */
export async function inlineEarlier(entries, blob) {
  if (!Array.isArray(entries) || typeof blob !== 'function') return entries
  return Promise.all(entries.map((e) => inlineAttachments(e, e && e.epochRoom, { blob })))
}

/** How many attachments an export still carries only as a pointer to the room (their bytes could not be read): the export
 *  says so — a recreated room cannot open them (side sweep: portable-export-silent-attachment-read-failure). The earlier
 *  versions' entries count too. */
export function missingAttachments(bundle) {
  let n = 0
  const all = [...(bundle && Array.isArray(bundle.entries) ? bundle.entries : []), ...(bundle && bundle.earlier && Array.isArray(bundle.earlier.entries) ? bundle.earlier.entries : [])]
  for (const e of all) for (const k of ['images', 'files']) for (const a of (e && Array.isArray(e[k]) ? e[k] : [])) if (isStored(a)) n++
  return n
}

/** How many MESSAGES an export holds, as the member saw them: a photo's Safe media copy (`kind: 'safe'`) is its own stored entry but is
 *  drawn in the photo's place, so it is not counted (it stays in the file) — side sweep: room-export-counts-hidden-records-as-messages. */
export function messageCount(entries) {
  return (Array.isArray(entries) ? entries : []).filter((e) => !(e && e.kind === 'safe')).length
}

export function isExport(bundle) { return !!bundle && bundle.kind === EXPORT_KIND && Array.isArray(bundle.entries) }

// Recreate a room from an export: mint a NEW room carrying the exported agent config, then replay the entries. Injected
// `createSpace(config) → { room, mk }` and `mirror(room, mk, entries)` keep this decoupled from the app's create wiring
// (and testable). The new room gets a fresh key — the export's room id/key are NOT reused (a clone, not the same room).
// A whole history goes to op 'mirror' in SLICES, as the lane mirror (mirrorLoop.js) and the SDK do: one request with every
// entry — attachment bytes included — went over the request limit on a long room (sync sweep, 2026-10-10). A slice the
// server refuses STOPS the copy (later slices would leave a hole in the middle) and the count says how far it got; it
// never throws, so a fork that already minted its room still finishes.
export const MIRROR_BATCH = 25
export async function mirrorInBatches(mirror, room, mk, entries, counts = null, onBatch = null) {
  let sent = 0
  for (let i = 0; i < entries.length; i += MIRROR_BATCH) {
    const slice = entries.slice(i, i + MIRROR_BATCH)
    let r; try { r = await mirror(room, mk, slice) } catch { break }
    if (r && typeof r.status === 'number' && r.status !== 200) break
    sent += slice.length
    // what the server STORED of the slice (op mirror answers `added`): a message it could not keep is not "copied" (the owner's review,
    // 2026-12-25: a recreate said 10 of 10 while three were not stored). `counts.known` turns false once a server does not say.
    if (counts) { if (r && Number.isInteger(r.added)) counts.added += r.added; else counts.known = false }
    if (typeof onBatch === 'function') { try { onBatch(sent, entries.length) } catch { /* progress only */ } }
  }
  return sent
}

// IMPORTED HISTORY KEEPS WHAT A FILE CAN HONESTLY CARRY (the owner, 2026-12-25: "Review that exported chat is imported exactly — will the
// message identities also be kept?" → option 1). A file anyone can edit cannot prove who wrote a message, so the recreated Space never
// stamps the export's `verified` / signing key as its own. Each message instead carries `imported`: when the file was made and what the
// ORIGINAL Space had said about its sender (verified, the @username) — shown as the file's word, never as this Space's. Its reactions, its
// edited time, its location's place and an answer's model come along. Your own messages are marked `impMine` with the key
// this device signs the NEW Space with (`impBy`), so they stay on your side for you alone. The server keeps these marks only while the
// Space holds nothing but imported history (agent/spaceService.mjs importWindow) — then only its maker, who alone holds its key, wrote them.
// A message the server leaves out on purpose — a settings line, a deleted message, a room name, a Safe media copy — is not one it lost.
const NOT_COPIED_KINDS = new Set(['title', 'purged', 'mcp', 'fork', 'safe', 'deleted', 'rekey', 'attest-accept'])
export const meantToCopy = (e) => !!e && !e.sys && !e.mcp && e.deleted !== true && !NOT_COPIED_KINDS.has(e.kind)
const USER_RE = /^[a-z0-9_.-]{1,40}$/i
export function importMark(e, exportedAt) {
  const user = typeof e.user === 'string' ? e.user.replace(/^@/, '') : ''
  return { at: Number.isFinite(exportedAt) ? exportedAt : Date.now(), ...(e.verified === true ? { verified: true } : {}), ...(e.verified === true && USER_RE.test(user) ? { user: user.toLowerCase() } : {}) }
}
const lc = (x) => String(x || '').trim().toLowerCase()
const keyStr = (jwk) => (jwk && jwk.x && jwk.y ? jwk.x + '.' + jwk.y : '')
/** Which of an export's messages are YOURS: written under one of your signing keys, stamped with one of your @usernames, or under a key
 *  the original Space's guest book (`bundle.guestBook.seen`) names with your email. An unsigned message (an old open Space) by your name. */
export function makeIsMine({ seen = null, keys = [], usernames = [], emails = [], names = [] } = {}) {
  const K = new Set(keys.map(keyStr).filter(Boolean)), U = new Set(usernames.map((u) => lc(u).replace(/^@/, '')).filter(Boolean))
  const E = new Set(emails.map(lc).filter(Boolean)), N = new Set(names.map((n) => String(n || '').trim()).filter(Boolean))
  return (e) => {
    if (!e || e.self === true) return false
    const k = keyStr(e.vspk || e.spk)
    if (k && K.has(k)) return true
    if (e.verified === true && typeof e.user === 'string' && U.has(lc(e.user).replace(/^@/, ''))) return true
    const rec = k && seen && typeof seen === 'object' ? seen[k] : null
    if (rec && !rec.swapped && E.has(lc(rec.email))) return true
    if (e.verified === true && E.has(lc(e.email))) return true
    return !k && !e.user && N.has(String(e.name || '').trim())
  }
}

// `writeView(room, name, { state, summary }) → written?`: the cards the file's messages point at are put back with it (copyIntoSpace);
// the result then says how many (`views`). `writeApp(room, name, app) → in?`: its mini-apps, likewise (`apps`).
export async function recreateSpace(bundle, { createSpace, mirror, isMine = null, writeView = null, writeApp = null }) {
  if (!isExport(bundle)) throw new Error('bad_export')
  const made = await createSpace(bundle.config || {})
  if (!made || !made.room || (!made.mk && made.keyless !== true)) throw new Error('create_failed')
  const impBy = typeof made.impBy === 'string' && made.impBy.length <= 400 ? made.impBy : ''
  const { carried, total, views, apps } = await copyIntoSpace(bundle, { room: made.room, mk: made.mk, mirror, impBy, isMine, writeView, writeApp })
  return { ...made, carried, total, ...(typeof writeView === 'function' ? { views } : {}), ...(typeof writeApp === 'function' ? { apps } : {}) }
}

/** The file's messages as they are sent to the new Space: each marked as imported (and yours, with `impBy`), rows as data, a "moved"
 *  notice left out. A "room moved" notice (kind 'fork') is a forwarding address of the OLD room's history — every other copy path drops
 *  it, or the new room's poll follows a stale move (spaceFork.js; sync sweep, 2026-10-10). Rows ride as DATA (`carry: 'fork'`, as
 *  spaceFork.js marks them), so the new room's store holds the same rows. */
export function importEntries(bundle, { impBy = '', isMine = null } = {}) {
  const at = Number(bundle.exportedAt)
  // a card whose contents the file does not carry (an export made before it carried them) would come back an empty shell: its pointer stays behind
  const have = new Set([...Object.keys(importViews(bundle)), ...importApps(bundle).map((a) => a.name)])
  return bundle.entries.filter((e) => e && e.kind !== 'fork').map((e) => {
    if (e.kind === 'data' && Array.isArray(e.ops)) return { ...e, carry: 'fork' }
    if (!meantToCopy(e)) return e // the server leaves it out on purpose; it is not counted below
    const { widgets, ...rest } = e
    const keep = Array.isArray(widgets) ? widgets.filter((w) => w && have.has(w.name)) : []
    return { ...rest, ...(keep.length ? { widgets: keep } : {}), imported: importMark(e, at), ...(impBy && typeof isMine === 'function' && isMine(e) ? { impMine: true, impBy } : {}) }
  })
}

/** A FILE'S HISTORY INTO A SPACE ALREADY MADE (the owner, 2026-12-25: "The flow is unclear … should I press the create" → Create makes
 *  the Space with every choice of the create screen, verified included, and then this copies the file in, before the Space opens).
 *  → { carried, total, views, apps } — `views`: how many of the file's cards (itinerary, places…) were put back; `apps`: of its mini-apps. */
export async function copyIntoSpace(bundle, { room, mk = null, mirror, impBy = '', isMine = null, onProgress = null, writeView = null, writeApp = null }) {
  if (!isExport(bundle)) throw new Error('bad_export')
  const entries = importEntries(bundle, { impBy, isMine })
  const total = entries.filter((e) => e.kind === 'data' || meantToCopy(e)).length
  const counts = { added: 0, known: true }
  const say = (n) => { if (typeof onProgress === 'function') { try { onProgress(Math.min(n, total), total) } catch { /* progress only */ } } }
  say(0)
  const sent = entries.length ? await mirrorInBatches(mirror, room, mk, entries, counts, (n) => say(entries.slice(0, n).filter((e) => e.kind === 'data' || meantToCopy(e)).length)) : 0
  // a message with no id (an older open room's) is skipped by the server's mirror, which still answers 200 — it is not copied, and
  // the short-copy warning must say so (side sweep 2026-11-28)
  const carried = counts.known && sent === entries.length ? Math.min(counts.added, total) : sent - entries.slice(0, sent).filter((e) => e.id == null || !(e.kind === 'data' || meantToCopy(e))).length
  let views = 0
  if (typeof writeView === 'function') {
    for (const [name, v] of Object.entries(importViews(bundle))) { try { if (await writeView(room, name, v)) views++ } catch { /* a card that could not be put back */ } }
  }
  // the apps LAST: each adds the Space's own line ("… imported an app") to the chat, and it belongs after the history, not above it
  let apps = 0
  if (typeof writeApp === 'function') {
    for (const { name, app } of importApps(bundle)) { try { if (await writeApp(room, name, app)) apps++ } catch { /* an app that could not be put back */ } }
  }
  return { carried, total, views, apps }
}

// THE CARDS A HISTORY POINTS AT (the owner, 2026-12-25: "Also I didn't get the artifacts"). An itinerary, a places map, a shared location
// are each a document of their Space; a message only names it (`widgets: [{ name, kind, title }]`). The export carries those documents
// (`views`), and the import puts back only the ones the file's own messages name — never a mini-app (those are `apps`, below), never the
// Space's own records.
export const VIEW_MAX = 40
const VIEW_NAME = /^[A-Za-z0-9_-]{1,64}$/
const NOT_A_VIEW = /^(app-|appdata-|apps$|roster|face-|title$|toolrules|x?index|x?pipes)/i
export function viewNamesOf(entries) {
  const names = []
  for (const e of entries || []) {
    for (const w of (e && Array.isArray(e.widgets) ? e.widgets : [])) {
      const n = w && typeof w.name === 'string' ? w.name : ''
      if (VIEW_NAME.test(n) && !NOT_A_VIEW.test(n) && !names.includes(n)) names.push(n)
    }
  }
  return names.slice(0, VIEW_MAX)
}
export function importViews(bundle) {
  const out = {}, want = new Set(viewNamesOf(bundle && bundle.entries)), views = bundle && bundle.views
  if (!views || typeof views !== 'object' || Array.isArray(views)) return out
  for (const [name, v] of Object.entries(views)) {
    if (!want.has(name) || !v || typeof v !== 'object' || v.state == null) continue
    out[name] = { state: v.state, summary: typeof v.summary === 'string' ? v.summary.slice(0, 500) : '' }
  }
  return out
}

// ITS MINI-APPS (the owner, 2026-12-31: "When we export a chat do we include in it all the mini app data" → "yes"). Each app the messages
// name rides in the file (`apps`) as its own Export makes it — the code, what it started with, what is in it now — with its name here, and
// NEVER a member's own entry (a vote: the ids are the old Space's, and an answer is its member's; miniAppFile.js withoutMembers). The import
// hands each to the server's checked way in (op `state` { manage: 'import' }, agent/miniApps.mjs importApp) under the same name, so the
// message that showed it still does; its card says who imported it, never "Made by the assistant".
export const APPS_MAX = 40 // a Space holds no more (agent/miniApps.mjs APPS_MAX)
const APP_NAME = /^app-[a-z0-9]{6,24}$/
export function appNamesOf(entries) {
  const names = new Set()
  for (const e of entries || []) for (const w of (e && Array.isArray(e.widgets) ? e.widgets : [])) if (w && w.kind === 'app' && typeof w.name === 'string' && APP_NAME.test(w.name)) names.add(w.name)
  return [...names]
}
/** → { apps, unread }: `unread` = apps that are there and could not be read (the export says so). A deleted one, or one this room does not
 *  hold (a private assistant's copy of its Space's message), is neither. */
async function readApps(room, reader, entries) {
  const apps = []; let unread = 0
  if (typeof reader.state !== 'function') return { apps, unread }
  const read = async (name) => { const d = await reader.state(room, name); if (!d || (typeof d.status === 'number' && d.status !== 200)) throw new Error('unread'); return d.state }
  for (const name of appNamesOf(entries)) {
    try {
      const code = await read(name)
      if (!code || code.kind !== 'app' || code.deleted) continue
      const data = await read('appdata-' + name.slice('app-'.length))
      const file = buildAppFile(code, data == null ? undefined : data)
      if (file && apps.length < APPS_MAX) apps.push({ name, ...file }); else unread++
    } catch { unread++ }
  }
  return { apps, unread }
}
/** A file's mini-apps as they are sent: only what an app has, each name once, a broken one left out → [{ name, app }]. */
export function importApps(bundle) {
  const out = []
  for (const a of (bundle && Array.isArray(bundle.apps) ? bundle.apps : [])) {
    if (!a || typeof a.name !== 'string' || !APP_NAME.test(a.name) || out.some((x) => x.name === a.name) || out.length >= APPS_MAX) continue
    try { out.push({ name: a.name, app: cleanAppFile(a) }) } catch { /* not an app: left out; appsListed still counts it */ }
  }
  return out
}
/** How many apps the file lists (for "N of M could not be put back"). */
export const appsListed = (bundle) => (bundle && Array.isArray(bundle.apps) ? bundle.apps.length : 0)
