// spaces/public/miniAppActions.js — what the ⋯ menu on a mini-app's card DOES (miniAppMenu.js draws it). Rename, Previous design and
// Delete send a REQUEST (`{ manage, title? }`) that the server applies to the stored code inside its compare-and-set (miniAppOps
// appStateAfter; the 12-21 sync sweep #5: the whole new state was over the 32 KB write cap for most real apps); Reset writes the app's
// starting data. The server accepts only these (agent/spaceService.mjs op 'state'). No DOM here: `state` is the room's state op
// (l1.state's signature), so the same code runs against the real server in agent/miniAppsManage.test.mjs.
import { managed, dataResetOk } from './miniAppOps.js'

export const dataDocOf = (name) => 'appdata-' + String(name).replace(/^app-/, '')
export const NOT_ADMIN = 'Only this Space’s admins can change this app.'
export const COULD_NOT = 'That didn’t go through. Check your connection and try again.'

export async function readDoc (state, room, name) {
  let r = null
  try { r = await state(room, name) } catch { return null }
  return r && r.status === 200 && typeof r.v === 'number' ? r : null
}

/** Write `make(currentState)` over the stored doc, compare-and-set; a version that moved meanwhile is read again (twice). */
export async function writeDoc (state, room, name, make, summary) {
  for (let i = 0; i < 3; i++) {
    const cur = await readDoc(state, room, name)
    if (!cur) return { ok: false, why: COULD_NOT }
    const next = make(cur.state)
    if (next === undefined) return { ok: false, why: 'That can’t be done for this app any more.' }
    let w = null
    try { w = await state(room, name, next, summary, 'member', cur.v) } catch { return { ok: false, why: COULD_NOT } }
    if (w && w.status === 409) continue
    if (w && (w.status === undefined || w.status === 200)) return { ok: true }
    if (w && w.error === 'not_admin') return { ok: false, why: NOT_ADMIN }
    return { ok: false, why: COULD_NOT }
  }
  return { ok: false, why: 'Someone else changed the app at the same moment. Try again.' }
}

/** One action on the app `st` (its code state as read): 'rename' (with `title`), 'revert', 'reset', 'delete' → { ok, why? }.
 *  A delete that deleted the app and could not empty its data → { ok: false, why, deleted: true }. */
export async function appAction (state, room, name, st, action, title) {
  // checked here against the code as read (a request that cannot apply is not sent), applied by the server to the code as stored
  const ask = (act, t) => (s) => (managed(s, act, t) ? { manage: act, ...(t !== undefined ? { title: String(t) } : {}) } : undefined)
  if (action === 'rename') return writeDoc(state, room, name, ask('rename', String(title || '').replace(/\s+/g, ' ').trim()), String(title || '').trim())
  if (action === 'revert') return writeDoc(state, room, name, ask('revert'), st.title)
  if (action === 'reset') return writeDoc(state, room, dataDocOf(name), () => (dataResetOk(st, st.initial) ? st.initial : undefined), (st.title || 'App') + ' — reset')
  if (action === 'delete') {
    // DONE ONLY WHEN THE DATA IS GONE TOO (the 12-21 sync sweep #3), and a delete that stopped half-way can be run again: an app already
    // deleted skips to emptying its data. (The server empties it after the delete as well; this finishes one it could not.)
    const code = await readDoc(state, room, name)
    if (!code) return { ok: false, why: COULD_NOT }
    if (!(code.state && code.state.deleted)) { const r = await writeDoc(state, room, name, ask('delete'), st.title); if (!r.ok) return r }
    const d = await readDoc(state, room, dataDocOf(name))
    if (d && d.state === null) return { ok: true }
    // not emptied: `deleted` says the app itself IS deleted (the 12-27 sync sweep) — the caller has no app left to "try again" on; the
    // card that reads the deleted app finishes this (miniAppCard.js finishDelete), and so does running the delete again
    const r = await writeDoc(state, room, dataDocOf(name), () => null, (st.title || 'App') + ' — deleted')
    return r.ok ? r : { ...r, deleted: true }
  }
  return { ok: false, why: COULD_NOT }
}
