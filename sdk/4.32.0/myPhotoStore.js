// myPhotoStore.js — YOUR PICTURE, ON EVERY DEVICE OF YOUR ACCOUNT (the owner, 2026-12-27: "my profile picture did not sync between
// devices"). Until now the picture chosen in Settings → Profile → Profile picture lived only on the device it was chosen on
// (profilePhoto.js `space:myphoto`); a second device of the same account showed the initial and published none.
//
// The synced doc `my-photo` — { v: 1, img: '<the small JPEG as a data URL>' | '' (taken back), at: <when it was set, ms> } — sealed in
// the account's index room like every account doc (roomSync.js), carried in the backup (a restored device has the picture before its
// first sync) and, in the hosted app, in the vault's copy of the app's storage (durableStore.js, appAccountFields.js). The LATER `at`
// wins, whole: a picture is one thing. Only the account's own devices can open it; other people still get the picture only through
// the Spaces you open (profilePhoto.js publishFace), exactly as before.
//
// THE SIGNAL (as the chat lock's and the lists' — chatListStore.js — so an account with no picture syncs exactly as before:
// spaces/test/accountFormatGolden.test.mjs): a device reads the doc only when it has a picture (or took one back), or when the index's
// sign-out map carries PHOTO_MARK — a pseudo-entry every client merges as one more number and no reader takes for a device.
// Pure of the page: no DOM, no import — backup.js, roomSync.js and the vault's page read it too.
export const MINE = 'space:myphoto' // the picture as profilePhoto.js keeps it: a data URL, or 'none' once taken back
export const MINE_AT = 'space:myphoto-at' // when it was set (ms); absent for a picture chosen before this existed
export const MINE_SAFE = 'space:myphoto:safe'
export const PHOTO_DOC = 'my-photo'
export const PHOTO_MARK = '@myphoto'
// A 128 px JPEG is 4–8 thousand characters as a data URL; the account's doc is kept, sealed, up to 32,000 bytes (agent/spaceService.mjs
// STATE_MAX_BYTES). A picture past this — none the app makes — stays on its device.
export const PHOTO_SYNC_MAX = 20_000
let notify = () => {}
export const setPhotoSync = (fn) => { notify = typeof fn === 'function' ? fn : () => {} }
const isImg = (s) => typeof s === 'string' && s.length <= PHOTO_SYNC_MAX && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(s)
const tell = (name) => { try { dispatchEvent(new Event(name)) } catch { /* not a page */ } }

/** { v, img, at } as kept and synced, or null for anything else. */
export function cleanPhotoDoc (v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const at = Number(v.at); if (!Number.isFinite(at) || at < 0) return null
  const img = v.img == null ? '' : v.img
  if (img !== '' && !isImg(img)) return null
  return { v: 1, img, at: Math.floor(at) }
}
/** What this device holds: null when it never had a picture (or holds one that cannot be synced). */
export function readPhotoDoc (store = globalThis.localStorage) {
  let raw, at
  try { raw = store.getItem(MINE); at = Number(store.getItem(MINE_AT)) } catch { return null }
  if (raw == null) return null
  return cleanPhotoDoc({ img: raw === 'none' ? '' : raw, at: Number.isFinite(at) && at > 0 ? at : 0 })
}
/** The later one, whole; at the same time, a picture over none, then `a`. */
export function mergePhotoDocs (a, b) {
  a = cleanPhotoDoc(a); b = cleanPhotoDoc(b)
  if (!a || !b) return a || b
  if (a.at !== b.at) return a.at > b.at ? a : b
  return a.img || !b.img ? a : b
}
/** The person chose (or took back) a picture HERE: stamped now, and pushed (the sync hook moves PHOTO_MARK). */
export function photoSetHere (store = globalThis.localStorage, now = Date.now()) {
  try { store.setItem(MINE_AT, String(now)) } catch { return false }
  notify()
  return true
}
/** Another copy (the account's doc, a backup): taken when it is LATER than this device's (or this device has none). → true when taken. */
export function adoptPhotoDoc (remote, store = globalThis.localStorage) {
  const r = cleanPhotoDoc(remote); if (!r) return false
  const local = readPhotoDoc(store)
  let held = null; try { held = store.getItem(MINE) } catch { return false }
  if (held != null && !local) return false // this device holds a picture that cannot be read as one: left alone
  if (local && !(r.at > local.at)) return false
  if (local && local.img === r.img) { try { store.setItem(MINE_AT, String(r.at)) } catch { /* */ } return false } // the same picture: only its time
  try { store.setItem(MINE, r.img || 'none'); store.setItem(MINE_AT, String(r.at)); store.removeItem(MINE_SAFE) } catch { return false }
  tell('wb-photo-arrived') // profilePhoto.js: publish it to the Spaces again, make its safe copy
  tell('wb-photo-changed') // the page draws it (Settings, the member list, this Space's row)
  return true
}
/** Does this account use a picture? (one here — or taken back here — or the mark in the index's sign-out map) */
export const photoInPlay = (remoteSignouts, store = globalThis.localStorage) => {
  let here = false; try { here = store.getItem(MINE) != null } catch { here = false }
  return here || !!(remoteSignouts && typeof remoteSignouts === 'object' && Number(remoteSignouts[PHOTO_MARK]) > 0)
}
/** The sealed account doc: read → take it if later → write ours back only when ours is later (or the account has none).
 *  An unknown read authorises nothing. A picture chosen before this existed (no time) is stamped as it is first written. */
export async function syncPhotoDocument ({ read, write = null, store = globalThis.localStorage, now = Date.now }) {
  let r; try { r = await read() } catch { return { status: 0 } }
  if (!r || ![200, 404].includes(r.status)) return { status: 0 }
  const raw = r.state, remote = cleanPhotoDoc(raw)
  const empty = raw == null || (typeof raw === 'object' && !Array.isArray(raw) && !Object.keys(raw).length)
  if (!remote && !empty) return { status: 0 }
  const local = readPhotoDoc(store)
  if (remote) adoptPhotoDoc(remote, store)
  if (!write || !local || (remote && !(local.at > remote.at))) return { status: 200 }
  let mine = local
  if (!mine.at) { mine = { ...mine, at: now() }; try { store.setItem(MINE_AT, String(mine.at)) } catch { /* written with the time all the same */ } }
  try { return await write(mine) } catch { return { status: 0 } }
}
