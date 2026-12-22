// spaces/public/sdkMiniApps.js — `space.apps`: THE ASSISTANT'S MINI-APPS IN A BUILDER'S APP (the owner, 2026-12-20: "App cards in
// builders' apps (the SDK) … So let's do these"; docs/mini-apps-design.md). The same card the Spaces app draws:
//   list()                         the Space's apps, from the messages that announced them: [{ name, title }]
//   mount(name, iframe, opts?)     run one in an <iframe> of yours — framed on witbitz-apps.com, which runs the app in a sandbox with
//                                  no network (your page's CSP needs `frame-src https://witbitz-apps.com`) → { kick(), stop() }
//   rename / revert / reset / remove   the card's ⋯ menu: the four changes a member may make (the server checks each one;
//                                  in a Space with admins only an admin) → resolves, or throws with `code` 'not_admin' / 'refused'
// IN A VAULT the same calls work: the page's Space holds no key, its client sends each read and write to the vault (op 'state', which
// the vault allows for a Space it holds), and the server checks every write as it does for the Spaces app.
import { mountMiniApp, MINIAPP_SRC } from './miniAppCard.js'
import { appAction, readDoc, NOT_ADMIN } from './miniAppActions.js'

const fail = (code, message) => Object.assign(new Error('witbitz: ' + message), { code })
const appName = (name) => { const n = String(name || ''); if (!/^app-[a-z0-9]{6,24}$/.test(n)) throw fail('bad_name', 'an app is named app-<id>, as list() gives it'); return n }

export class SpaceApps {
  constructor (space) { this._sp = space; this._mounted = new Map() } // name → the cards mounted here (reset, close, a delete reach them)
  _state () {
    const s = this._sp // in a vault s._mk is null and the client is the vault's keyless one (sdkVault.js): it drops the key argument
    return (room, name, patch, summary, by, ifV) => s._client.state(room, s._mk, name, patch, summary, by, ifV)
  }
  /** The apps this Space's messages announced, newest name last: [{ name, title }]. A deleted one is still listed — mount() says so. */
  list () {
    const out = new Map()
    for (const m of this._sp.messages || []) for (const w of (m && Array.isArray(m.widgets) ? m.widgets : [])) if (w && w.kind === 'app' && typeof w.name === 'string' && !out.has(w.name)) out.set(w.name, { name: w.name, title: String(w.title || 'App') })
    return [...out.values()]
  }
  /** Run the app `name` in `iframe` (an HTMLIFrameElement of yours). opts: { onGone(state) — the app was deleted; onTitle(title) —
   *  renamed; onSaveError(res) — a member's change was refused; dataStore: { get(), set(v) } — keep the data on the device;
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
