// spaces/public/miniAppFile.js — A MINI-APP AS A FILE (the owner, 2026-12-21: "I want to export and import a mini app";
// docs/mini-apps-design.md § 13). Export and the reading of a chosen file, pure: no DOM, no network, no key.
//
//   { v: 1, kind: 'witbitz-mini-app', title, about, html, size?, start?, data?, exportedAt }
//     start — the data the app started with (what Reset goes back to); data — what is in it now, only when the person chose so
//     size — 'thumbnail' when the app was made to first show as one (agent/miniApps.mjs `size`); absent = full size. The designer's
//     default goes with the app (the 12-27 sync sweep: a copy of a thumbnail app opened at full size in the other Space)
//
// EACH MEMBER'S OWN ENTRY NEVER LEAVES (`byMember`): the ids are this Space's (an email hashed with the room), so they would name nobody
// elsewhere, and an answer is its member's. The file is not encrypted: it holds the app's code and whatever data was included.
import { DATA_MAX_BYTES, MEMBERS_KEY, cleanTitle, dataBytes } from './miniAppOps.js'

export const APP_FILE_KIND = 'witbitz-mini-app'
export const HTML_MAX_BYTES = 150_000 // agent/miniApps.mjs HTML_MAX_BYTES (held equal by agent/miniAppsImport.test.mjs)
export const FILE_MAX_BYTES = 1_000_000 // a file larger than this is not read at all
const ABOUT_MAX = 1200
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const clone = (v) => JSON.parse(JSON.stringify(v))
const bytes = (s) => new TextEncoder().encode(s).length

/** The data without anyone's own entry. */
export function withoutMembers (data) {
  if (!isObj(data) || !(MEMBERS_KEY in data)) return data === undefined ? undefined : clone(data)
  const { [MEMBERS_KEY]: _theirs, ...rest } = data
  return clone(rest)
}

/** The file for an app: `st` = its code doc's state; `data` = its data now, or undefined for the app alone. */
export function buildAppFile (st, data, now = Date.now()) {
  if (!isObj(st) || st.kind !== 'app' || st.deleted || typeof st.html !== 'string') return null
  return {
    v: 1, kind: APP_FILE_KIND, title: cleanTitle(st.title) || 'App', about: String(st.about || '').slice(0, ABOUT_MAX), html: st.html,
    ...(st.size === 'thumbnail' ? { size: 'thumbnail' } : {}),
    ...(st.initial !== undefined ? { start: withoutMembers(st.initial) } : {}),
    ...(data !== undefined ? { data: withoutMembers(data) } : {}),
    exportedAt: new Date(now).toISOString(),
  }
}

/** A file name a phone and a computer both take: the app's name, letters of any language kept. */
export function appFileName (title) {
  const t = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60).trim()
  return (t || 'App') + '.witbitz-app.json'
}

/** Is this pasted text a mini-app (Copy on an app's card, or a file's contents)? A cheap look: readAppFile says whether it is a good one. */
export const looksLikeApp = (text) => typeof text === 'string' && text.length > 40 && text.length <= FILE_MAX_BYTES && /^\s*\ufeff?\{/.test(text) && /"kind"\s*:\s*"witbitz-mini-app"/.test(text.slice(0, 200))

const bad = (userMsg) => Object.assign(new Error('bad_app_file'), { userMsg })
/** A chosen file's text → { title, about, html, size?, start?, data? }, only what an app has; throws with `userMsg`. */
export function readAppFile (text) {
  if (typeof text !== 'string' || bytes(text) > FILE_MAX_BYTES) throw bad('That file is too large to be an app.')
  let o = null
  try { o = JSON.parse(text.replace(/^\ufeff/, '')) } catch { throw bad('That file isn’t a Witbitz app.') }
  return cleanAppFile(o)
}
/** The same for a file already parsed — an app carried inside a Space's export (spaceExport.js `apps`). Throws with `userMsg`. */
export function cleanAppFile (o) {
  if (!isObj(o) || o.kind !== APP_FILE_KIND || typeof o.html !== 'string' || !o.html.trim()) throw bad('That file isn’t a Witbitz app.')
  if (!(Number(o.v) === 1)) throw bad('That app was exported by a newer version of Witbitz. Update the app and try again.')
  if (bytes(o.html) > HTML_MAX_BYTES) throw bad('That app is too large to import.')
  const out = { title: cleanTitle(o.title) || 'App', about: typeof o.about === 'string' ? o.about.slice(0, ABOUT_MAX) : '', html: o.html, ...(o.size === 'thumbnail' ? { size: 'thumbnail' } : {}) }
  for (const k of ['start', 'data']) {
    if (o[k] === undefined) continue
    const v = withoutMembers(o[k])
    if (dataBytes(v) > DATA_MAX_BYTES) throw bad('That app’s data is too large to import.')
    out[k] = v
  }
  return out
}

/** The report of a MINI-APP (its card's ⋯ → Report; App Store guideline 4.7, docs/mini-apps-design.md § 13): the app as it is in the
 *  Space now — its name, what it says it is, its code, and who imported it if a member did. No earlier messages: an app is not a reply. */
export function appReportEntry(name, st) {
  const s = st && typeof st === 'object' ? st : {}
  return { app: { name: String(name || ''), title: String(s.title || 'App').slice(0, 80), about: String(s.about || '').slice(0, 1200), html: String(s.html || ''), ...(s.imported && typeof s.imported === 'object' ? { imported: { by: String(s.imported.by || 'a member').slice(0, 80), ...(Number.isFinite(+s.imported.at) ? { at: +s.imported.at } : {}) } } : {}) } }
}
