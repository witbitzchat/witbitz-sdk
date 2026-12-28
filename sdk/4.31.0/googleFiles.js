// googleFiles.js — THE FILES A PERSON LETS WITBITZ OPEN IN GOOGLE DOCS, SHEETS AND SLIDES (2026-12-23; docs/google-calendar-verification.md).
//
// Google refused the permissions that open every document (documents / spreadsheets / presentations) and asked for the narrow one,
// `drive.file`: only the files a person chooses in Google's own list, and the files the assistant makes. The list opens INSIDE the Google
// sign-in (`trigger_onepick`), so there is no picker page of ours and no key of ours in it. Tried on 2026-12-23 with a test app: the
// permission belongs to the app and the account, so a file chosen later opens for the sign-in the connection already has — a later choice
// needs no new connection, and its code is thrown away.
//
// Pure (no DOM, no storage): the page (connectionsSheet.js, allowGoogleFile.js, callWords.js), the SDK and the server
// (agent/connectionTools.mjs, asyncTurn.mjs) read the same table.

const KINDS = {
  'docs.googleapis.com': { mime: 'application/vnd.google-apps.document', path: /^\/v1\/documents\/([A-Za-z0-9_-]{20,120})(?=[/:?]|$)/, web: 'document' },
  'sheets.googleapis.com': { mime: 'application/vnd.google-apps.spreadsheet', path: /^\/v4\/spreadsheets\/([A-Za-z0-9_-]{20,120})(?=[/:?]|$)/, web: 'spreadsheets' },
  'slides.googleapis.com': { mime: 'application/vnd.google-apps.presentation', path: /^\/v1\/presentations\/([A-Za-z0-9_-]{20,120})(?=[/:?]|$)/, web: 'presentation' },
}
const kindOf = (host) => (Object.hasOwn(KINDS, String(host || '').toLowerCase()) ? KINDS[String(host).toLowerCase()] : null)
export const GOOGLE_FILE_HOSTS = Object.freeze(Object.keys(KINDS))
export const FILE_SCOPE = 'drive.file'
const CONN = /^[A-Za-z0-9_-]{1,80}$/

/** Google's sign-in address with its file list in it: the kind of `host`, or one file alone (`fileId`). Anything else comes back as it was. */
export function withFilePicker (authUrl, { host, fileId = '' } = {}) {
  const k = kindOf(host)
  let u; try { u = new URL(String(authUrl)) } catch { return authUrl }
  if (!k || u.origin !== 'https://accounts.google.com') return authUrl
  u.searchParams.set('prompt', 'consent') // Google shows the list only with it
  u.searchParams.set('trigger_onepick', 'true')
  if (/^[A-Za-z0-9_-]{20,120}$/.test(fileId)) u.searchParams.set('file_ids', fileId)
  else { u.searchParams.set('mimetypes', k.mime); u.searchParams.set('allow_multiple', 'true') }
  return u.href
}

// ⚑ THE CONNECTION'S OWN ID SAYS SO (the owner's test, 2026-12-23): a mark beside it in the Space's settings was dropped by the hosted
// app's vault, which runs the last Official code — as any older app does when it writes those settings. An id is kept by every version.
const FILES_ID = 'conn_gfiles_'
/** A new connection's id for `host`: `random` as given, marked when the sign-in opens only chosen files. */
export const connectionIdFor = (random, chosen) => (chosen ? FILES_ID : 'conn_') + random
/** Does this connection open only the files its owner chose? */
export const opensChosenFiles = (c) => !!c && String(c.id || '').startsWith(FILES_ID) && !!kindOf(c.host)

/** The file a refused call was about — only through a connection whose files are chosen, only when Google said "not found" or
 *  "no permission" (it answers 404 for a file that was not chosen). → { host, id } or null */
export function refusedFile (connection, { path, status } = {}) {
  if (!opensChosenFiles(connection) || (status !== 404 && status !== 403)) return null
  const k = kindOf(connection.host)
  const m = k && k.path.exec(String(path || ''))
  return m ? { host: String(connection.host).toLowerCase(), id: m[1] } : null
}

/** Google's own list of the files a connection of this kind may open (the chosen ones and the ones made here), newest first: the path the
 *  Sentinel lets such a connection read beside its own API (custody.mjs hostOfCall). '' for any other host. */
export const filesListPath = (host) => { const k = kindOf(host); return k ? `/drive/v3/files?q=${encodeURIComponent(`mimeType='${k.mime}' and trashed=false`).replace(/'/g, '%27')}&orderBy=modifiedTime%20desc&pageSize=50&fields=files(id,name,modifiedTime,webViewLink)` : '' }

const MARK = '#witbitz-allow='
/** The link under an answer: the file's own address, marked with the connection it is for. The app opens Google's list for that one file;
 *  an app that does not know the mark opens the file. */
export function allowLink ({ host, id }, connectionId) {
  const k = kindOf(host)
  return k && CONN.test(String(connectionId || '')) ? `https://docs.google.com/${k.web}/d/${id}/edit${MARK}${connectionId}` : ''
}
/** The other way. → { host, id, connection } or null: nothing but an address allowLink writes. */
export function readAllowLink (href) {
  const s = String(href || ''), at = s.indexOf(MARK)
  if (at < 0) return null
  const m = /^https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{20,120})\/edit$/.exec(s.slice(0, at))
  const connection = s.slice(at + MARK.length)
  if (!m || !CONN.test(connection)) return null
  return { host: GOOGLE_FILE_HOSTS.find((h) => KINDS[h].web === m[1]), id: m[2], connection }
}
