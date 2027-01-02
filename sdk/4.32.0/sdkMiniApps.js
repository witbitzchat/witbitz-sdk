// spaces/public/sdkMiniApps.js — `space.apps`: THE ASSISTANT'S MINI-APPS IN A BUILDER'S APP (the owner, 2026-12-20: "App cards in
// builders' apps (the SDK) … So let's do these"; docs/mini-apps-design.md). The same card the Spaces app draws:
//   list()                         the Space's apps, from the messages that announced them: [{ name, title }]
//   mount(name, iframe, opts?)     run one in an <iframe> of yours — framed on witbitz-apps.com, which runs the app in a sandbox with
//                                  no network (your page's CSP needs `frame-src https://witbitz-apps.com`) → { kick(), stop() }
//   rename / revert / reset / remove   the card's ⋯ menu: the four changes a member may make (the server checks each one;
//                                  in a Space with admins only an admin) → resolves, or throws with `code` 'not_admin' / 'refused'
//   export / import                an app as a file, as the card's Export and the Space's Import an app (docs/mini-apps-design.md § 13;
//                                  the owner, 2026-12-23: "do what is left") — list() names who imported one
//   report(name, { reason, note }) the card's Report: the app's code to Witbitz (App Store guideline 4.7)
// IN A VAULT the same calls work: the page's Space holds no key, its client sends each read and write to the vault (op 'state', which
// the vault allows for a Space it holds), and the server checks every write as it does for the Spaces app.
import { mountMiniApp, MINIAPP_SRC } from './miniAppCard.js'
import { appAction, readDoc, dataDocOf, NOT_ADMIN } from './miniAppActions.js'
import { buildAppFile, readAppFile, appFileName, appReportEntry, FILE_MAX_BYTES } from './miniAppFile.js'
import { fileAppReport } from './sdkReport.js'

const fail = (code, message) => Object.assign(new Error('witbitz: ' + message), { code })
const newAppId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return [...b].map((x) => 'abcdefghijklmnopqrstuvwxyz234567'[x & 31]).join('') } // miniAppImport.js's
// the server's refusals of an import (miniAppImport.js importRefusal's cases), as codes
const IMPORT_CODES = { bad_app: 'bad_app', too_many_apps: 'too_many_apps', server_doc: 'not_supported', state_too_large: 'not_supported' }
const appName = (name) => { const n = String(name || ''); if (!/^app-[a-z0-9]{6,24}$/.test(n)) throw fail('bad_name', 'an app is named app-<id>, as list() gives it'); return n }

export class SpaceApps {
  constructor (space) { this._sp = space; this._mounted = new Map() } // name → the cards mounted here (reset, close, a delete reach them)
  _state () {
    const s = this._sp // in a vault s._mk is null and the client is the vault's keyless one (sdkVault.js): it drops the key argument
    return (room, name, patch, summary, by, ifV) => s._client.state(room, s._mk, name, patch, summary, by, ifV)
  }
  /** The apps this Space's messages announced, newest name last: [{ name, title, imported? }] — `imported`: who brought it in from a
   *  file (the Space's own word, written by the server), absent for the assistant's. A deleted one is still listed — mount() says so. */
  list () {
    const out = new Map()
    // the import's own line names who brought it in; a message of an imported history that shows the app comes before it and says only that a member did
    for (const m of this._sp.messages || []) for (const w of (m && Array.isArray(m.widgets) ? m.widgets : [])) if (w && w.kind === 'app' && typeof w.name === 'string' && (!out.has(w.name) || (m.sys && String(m.id || '') === 'appimport:' + w.name.slice(4)))) out.set(w.name, { name: w.name, title: String(w.title || 'App'), ...(typeof w.imported === 'string' && w.imported ? { imported: w.imported } : {}) })
    return [...out.values()]
  }
  async _code (name) {
    const n = appName(name), s = this._sp
    const code = await readDoc(this._state(), s.room, n)
    const st = code && code.state && code.state.kind === 'app' ? code.state : null
    if (!st) throw fail('unreadable', 'the app could not be read')
    if (st.deleted) throw fail('deleted', 'this app was deleted')
    return { n, st }
  }
  /** The app as a file, as the card's Export saves it → { fileName, text, file }. `data: true` puts in what is in it now (never a member's
   *  own answers); without it the app starts over where it is imported. Nothing is sent: save `text` as `fileName`. Not encrypted.
   *  An app made before apps kept their starting data has no start to go back to: its data always goes in (as the card's Export
   *  offers only "The app and its data" for it) — without it, it would arrive empty (sync sweep 2026-12-24 P3). */
  async export (name, { data = false } = {}) {
    const { n, st } = await this._code(name)
    if (st.initial === undefined) data = true
    let now
    if (data) {
      const d = await readDoc(this._state(), this._sp.room, dataDocOf(n))
      if (!d) throw fail('unreadable', 'the app’s data could not be read')
      now = d.state
    }
    const file = buildAppFile(st, data ? now : undefined)
    if (!file) throw fail('deleted', 'this app was deleted')
    return { fileName: appFileName(file.title), text: JSON.stringify(file, null, 2), file }
  }
  /** Bring an app into this Space from a file (its text, its parsed object, or a File/Blob), as Import an app does → { name, title }.
   *  `fresh: true` starts it as it was made, without the file's data — only when the file holds that start: a file without one keeps
   *  its data, which is then its only starting copy (as the Spaces app offers "Start fresh" only then). Ask the person first: it is
   *  someone's code, for everyone here. A File / Blob over 1 MB is refused before it is read.
   *  Throws `bad_app_file` (message: what is wrong, in words for the person), `bad_app` (it uses what apps cannot), `too_many_apps`,
   *  `not_supported` (a server from before), `refused`. */
  async import (source, { fresh = false, from = 'A member' } = {}) {
    let text = source
    if (source && typeof source === 'object' && typeof source.text === 'function') {
      // the size first, as the Spaces app's Import (miniAppImport.js): a large Blob is never read into memory (sync sweep 2026-12-24 P3)
      if (Number(source.size) > FILE_MAX_BYTES) throw fail('bad_app_file', 'That file is too large to be an app.')
      text = await source.text()
    } else if (source && typeof source === 'object') text = JSON.stringify(source)
    let app
    try { app = readAppFile(String(text == null ? '' : text)) } catch (e) { throw fail('bad_app_file', (e && e.userMsg) || 'That file isn’t a Witbitz app.') }
    if (fresh && app.start !== undefined) delete app.data // no start in the file: its data is the only starting copy — never an empty app
    const n = 'app-' + newAppId(), s = this._sp
    let r = null
    try { r = await this._state()(s.room, n, { manage: 'import', app }, undefined, String(from || 'A member').slice(0, 80), 0) } catch (e) { throw fail(String((e && e.code) || 'unavailable'), 'the app could not be imported — try again') }
    if (!r || r.status !== 200) throw fail(IMPORT_CODES[r && r.error] || 'refused', 'the Space did not take the app' + (r && r.error ? ` (${r.error})` : ''))
    try { s._kick() } catch { /* */ }
    return { name: n, title: app.title }
  }
  /** Report the app to Witbitz, as the card's Report does: its name, what it says it is, its code, who imported it →
   *  { ok: true, id } | { ok: false, error, detail? }. `reason`: one of REPORT_REASONS (as space.report). */
  async report (name, { reason, note = '' } = {}) {
    if (this._sp._client && this._sp._client.vault) throw fail('vault_unsupported', 'a report from a vault is not available yet — the vault holds the sign-in and the room key') // as space.report
    const { n, st } = await this._code(name)
    return fileAppReport(this._sp, appReportEntry(n, st), { reason, note })
  }
  /** Run the app `name` in `iframe` (an HTMLIFrameElement of yours). opts: { onGone(state) — the app was deleted; onTitle(title) —
   *  renamed; onSaveError(res) — a member's change was refused; dataStore: { get(), set(v) } — keep the data on the device (when the
   *  app is deleted it is called with set(null): drop the copy);
   *  onOpenLink(url) — the person tapped a link in the app: an http(s) address, checked; show it WHOLE and open it only if they agree
   *  (none given: nothing opens) }. */
  mount (name, iframe, opts = {}) {
    const state = this._state(), n = appName(name), s = this._sp
    if (!iframe || typeof iframe.setAttribute !== 'function') throw fail('bad_frame', 'mount needs an <iframe> element')
    iframe.referrerPolicy = 'no-referrer'; iframe.setAttribute('allow', '') // the host's site gets nothing of yours
    iframe.src = MINIAPP_SRC
    const l1 = { state: (room, docName, patch, summary, by, ifV) => state(room, docName, patch, summary, by, ifV) }
    const set = this._mounted.get(n) || new Set(); this._mounted.set(n, set)
    let entry = null
    // A DELETED APP LEAVES NOTHING TAPPABLE BEHIND (the 12-21 sync sweep #8): the Spaces app replaces its card with a notice; here the
    // frame is emptied whether or not the page passed onGone — an app left on screen would take taps it can no longer save
    const onGone = (st) => {
      try { iframe.removeAttribute('srcdoc'); iframe.src = 'about:blank' } catch { /* the page took the frame away */ }
      // …AND NOTHING KEPT (the 12-27 sync sweep): the Spaces app drops its device copy of a deleted app's data (widgetCard.js appDeleted);
      // the page's own `dataStore` was never told, and kept the deleted app's data — members' answers included. It is told: set(null).
      const store = opts.dataStore
      if (store && typeof store.set === 'function') {
        const failed = (e) => { try { console.warn('witbitz: the deleted app\'s data could not be cleared from dataStore', e && e.message) } catch { /* */ } }
        try { Promise.resolve(store.set(null)).catch(failed) } catch (e) { failed(e) }
      }
      if (entry) set.delete(entry)
      try { if (typeof opts.onGone === 'function') opts.onGone(st) } catch { /* the page's own */ }
    }
    const card = mountMiniApp({ iframe, l1, room: s.room, name: n, onGone, onTitle: opts.onTitle, onSaveError: opts.onSaveError, onOpenLink: opts.onOpenLink, dataStore: opts.dataStore || null })
    entry = { card }
    set.add(entry)
    return { kick: () => card.kick(), stop: () => { set.delete(entry); card.stop() } }
  }
  /** Every card mounted here stops — Space.close() calls it (the 12-21 sync sweep #7: a closed Space's apps kept polling and writing). */
  _stopAll () { for (const set of this._mounted.values()) for (const e of set) { try { e.card.stop() } catch { /* */ } } this._mounted.clear() }
  _each (name, fn) { for (const e of this._mounted.get(name) || []) { try { fn(e.card) } catch { /* */ } } }
  async _act (name, action, title) {
    const state = this._state(), n = appName(name), s = this._sp
    const code = await readDoc(state, s.room, n)
    const st = code && code.state && code.state.kind === 'app' ? code.state : null
    if (!st) throw fail('unreadable', 'the app could not be read')
    if (st.deleted && action !== 'delete') throw fail('deleted', 'this app was deleted') // remove() of a deleted app finishes emptying its data (#3)
    const r = await appAction(state, s.room, n, st, action, title)
    // deleted, its data not emptied yet (r.deleted): the cards mounted here read the deleted app, empty their frames and finish the
    // data (miniAppCard.js finishDelete); calling remove() again finishes it too
    if (!r.ok && r.deleted) this._each(n, (c) => c.kick())
    if (!r.ok) throw fail(r.why === NOT_ADMIN ? 'not_admin' : 'refused', r.why)
    // the cards mounted here follow at once: a reset drops the taps they have not sent (the 12-21 sync sweep #6 — the Spaces app's card
    // does; an SDK card retried an old vote on top of the reset), and each reads the app again
    if (action === 'reset') this._each(n, (c) => { if (c.forget) c.forget() })
    this._each(n, (c) => c.kick())
    try { s._kick() } catch { /* */ }
  }
  /** Rename the app, for everyone in the Space. */
  rename (name, title) { const t = String(title || '').replace(/\s+/g, ' ').trim(); if (!t) return Promise.reject(fail('bad_title', 'give a name')); return this._act(name, 'rename', t) }
  /** Bring back the design the app had before its last change; its data stays. */
  revert (name) { return this._act(name, 'revert') }
  /** Put the app's data back to how it started — everyone's answers included. */
  reset (name) { return this._act(name, 'reset') }
  /** Delete the app and its data, for everyone in the Space. */
  remove (name) { return this._act(name, 'delete') }
}
