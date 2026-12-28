// spaces/public/l1-worker.js — A2a of the thin-L1 migration (docs/verified-client-l1-interface.md):
// the mk-CUSTODY KERNEL as a Web Worker. It hosts the sealed-ledger client, holds the room mk, and does
// all mk-crypto (keyFields) + entry signing (turn's identity JWK). The main thread posts SEMANTIC ops
// ({op, room, args}); mk NEVER posts back out — a main-thread (L3) compromise cannot read this realm's
// memory. spaceClient + its whole dep chain (e2ee/entrySig/mkseal/ownerPolicy/rosterHash/spaceConfig/
// invite) are localStorage/DOM-free, so they run here unmodified.
//
// FLAG-GATED: only used when the page is opened with ?l1worker=1 (l1.js). Default OFF → the A1 direct
// façade runs and this worker is never spawned. Ships safe; validate behind the flag before enabling.
//
// Auth stays on the main thread (localStorage-backed cachedEmailAuth): when the client needs auth for a
// room, `auth(room)` round-trips to the main thread via {authReq}. The enclave tier (mkPub/enclave) is
// read SYNCHRONOUSLY by keyFields, so we keep a pushed snapshot {enclaveKey, enclaveRooms} and read it
// locally rather than round-trip.
import { routingIndex } from './opRouting.js'
import { prefetchUsable, positionOf, prefetchAnswer, prefetchHashKey } from './prefetchPoll.js'
import { markOhttpPending, resolveOhttpPending, configureOhttp, requireOhttp, ohttpRequired, workerEnvelopeTransport, makeSpaceClient, setAttestProvider, setPushSelf, setPushAcct, pushAcctSecretOf, viewingTag, setEnclaveBusyGate, setForegroundRoom } from './spaceClient.js'
import { idb } from './idb.js'
import { armIdbNaming, setIdbNaming } from './idbSeal.js' // §NAMES (docs/desktop-protection.md phase 2): this realm's store keeps opaque names on a protected device
import { _hasGzip, _jsonBytes, gunzipB64, gzipB64 } from './compress.js' // Atlas index docs: gzip/absorb/inject worker-side
import { isSealedAppRoom } from './sealedRoomWire.js'
import { newKey, combineShares, commit as commitMk } from './e2ee.js' // §9 split-key: reconstruct mk = userShare ⊕ appShare inside the worker (confinement mode)
import { deriveNotifKey } from './notifKey.js'
import { keyOpensRoom } from './roomKeyCheck.js'
import { importRaw as importSealKey, sealIf, open as openSealed, isSealed } from './deviceSeal.js' // DEVICE STORAGE PROTECTION (docs/device-storage-protection.md): with the switch on, every key this worker persists is ciphertext under a key held only HERE, in memory
import { sealDoc, openDoc, isSealedDoc, rawSealKey } from './accountSeal.js' // acctSeal / acctOpen: room messages sealed under the account key (roomMail.js); rawSealKey: the temp index's own seal key
import { editTempList, addToTempList, removeFromTempList, keylessTempList, isTempRoomId } from './tempList.js' // the temporary-Spaces list, kept HERE for the hosted app (op tempList)
import { pipeKeysToKeep } from './pipesAbsorb.js' // a deleted Space's key is never taken back from the pipes doc (2026-12-13)
import { makeAccountStore } from './accountStores.js' // the account's sync docs SEALED on the device (docs/sdk-convergence.md § The account stores)
import { openRoomStream } from './roomStreamClient.js' // ROOM STREAMS: the socket lives HERE, beside the key it derives from (docs/change-inbox.md § Room streams)
import { roomRegion, DEFAULT_REGION } from './regions.js' // a room's region is in its id — its enclave's key seals it
import { opensEnvelopes, sealsIdentity } from './reqEnvelope.js' // does a live enclave open the sealed request envelope
import { gatedKey } from './enclaveAccept.js' // the user's accepted builds: the SAME seal gate as enclave.js, run here because mk is sealed HERE // §Phase-4: mirror NK=HKDF(mk,'notif') to idb HERE (the confined kernel) so vault-sw.js gets a preview key for SPLIT rooms — whose mk only ever materializes in this worker, never the main-thread loader (that's why split rooms showed the generic nudge)
import { makeAccountRoomAccess, ACCOUNT_ROOM_ASK, signInOf, SIGNIN_RENEW_AUTH } from './roomPass.js' // the room pass: which sign-in a request carries (the page answers for it)
// One room's stream socket here (the key never leaves): events go up to the page; `tag` names this device as viewing it.
// A CARRIED ENTRY (roomStreamClient `tail`): kept here, beside the key, for the poll the event asks for — the page gets the event
// without the box. room → { count, box, at }; used once, for a poll from count-1, within FRAME_TAIL_MS.
const frameTails = new Map()
const FRAME_TAIL_MS = 30000
function openStreamHere (room, mk, grants, tag) {
  return openRoomStream({ mk, grants: Array.isArray(grants) ? grants : null, tag, onEvent: (ev) => {
    if (ev && ev.tail) { frameTails.set(room, { ...ev.tail, at: Date.now() }); const { tail, ...rest } = ev; ev = rest }
    self.postMessage({ t: 'stream', room, ev })
  }, onState: (up) => { const held = streams.get(room); if (held) held.up = !!up; self.postMessage({ t: 'stream', room, up }) } })
}
// A STREAM ALREADY HELD, ASKED FOR AGAIN (2026-12-07: in the hosted app each page of the frame opens its account streams anew on this one
// worker; it held them already, said nothing, and the new page never heard "up" — it polled every account doc twice every 10 s for as
// long as it was open): the state it is in, said again. Before the socket's first answer there is nothing to say (it says it then).
const sayStreamState = (room) => { const held = streams.get(room); if (held && typeof held.up === 'boolean') self.postMessage({ t: 'stream', room, up: held.up }) }
// a room's stream, for one more holder (case 'streamOpen'), or opened again for a frame whose stream this worker dropped (case 'streamState')
async function openHeldStream (m) {
  if (ohttpRequired()) return
  const { room } = m
  const grants = m.grants || grantsByRoom.get(room)
  let held = streams.get(room)
  if (held) {
    held.holders++
    if (Array.isArray(grants)) { held.grants = grants; held.s?.setGrants(grants) }
    sayStreamState(room)
    return
  }
  held = { holders: 1, mk: null, s: null, tag: '', grants: Array.isArray(grants) ? grants : null }
  streams.set(room, held)
  // ⛔ A FIRST OPEN THAT A RELOCK OVERTOOK (sync sweep 2026-12-11 #15): it waited for the viewing tag, then opened with the key it had read
  //   BEFORE the lock — the stream ran behind the lock with the room key. As the resumed path (reopenQuietStreams), it checks the lock
  //   generation after each wait; the record stays, so the unlock opens it.
  const gen = lockGen
  try {
    await Promise.all([keysReady, privacyReady])
    const mk = (typeof m.mk === 'string' && m.mk) || mks.get(room) || await resolveMk(room)
    if (streams.get(room) !== held || gen !== lockGen) return
    if (!mk) { streams.delete(room); return }
    const tag = await viewingTag(room).catch(() => '')
    if (streams.get(room) !== held || gen !== lockGen) return
    held.tag = tag; held.mk = mks.get(room) || mk
    held.s = openStreamHere(room, held.mk, held.grants, tag)
  } catch (error) { if (streams.get(room) === held) streams.delete(room) }
  return
}

let client = null
let clientRealm = '' // the realm (endpoint · app · tenant) `client` was made for — 'open' keeps it within one (sweep 11-07 #6)
// ⛔ The account's sync docs (index, index2, pipes, …) carry every room key — sealed under acctKey before they leave
// (accountStores.js). acctKey comes from the page that owns this worker (regular app) or the vault hosting it (tenant).
let acctKey = null
let oldAcctKeys = [] // the account keys of PREVIOUS masters (accountStores.js oldKeys: documents sealed before a new master)
const unzipDoc = async (st) => (st && typeof st === 'object' && typeof st.z === 'string') ? await gunzipB64(st.z).catch(() => null) : st
const acct = makeAccountStore({ call: (...a) => client.state(...a), key: async () => acctKey, oldKeys: async () => oldAcctKeys })
// THE TEMPORARY-SPACES LIST (tempRooms.js; the owner, 2026-11-13: "Do 1+3+4"): in the hosted app the vault hands this worker the
// temp index's pointer (op tempHold — { room, sk }, its key into `mks`), and the frame reads and edits the list through op tempList,
// keyless. The list carries every temp room's key, sealed under the pointer's own random key `sk` (as the page seals it).
let tempPtr = null
const tempStore = makeAccountStore({ call: (...a) => client.state(...a), key: async () => (tempPtr && tempPtr.sk ? rawSealKey(tempPtr.sk) : null) })
const TEMP_SK = /^[A-Za-z0-9_-]{43}$/
// ROOM STREAMS: room → { s, holders }. The stream client needs mk, so it runs in this realm; only EVENTS go out — the
// reply text as it grows (the same plaintext a poll's partialText already carries out), "poll now", "the turn ended".
// Several frames can share this worker (the hoisted vault: the app + a lane panel), hence a holder count.
const grantsByRoom = new Map()
const streams = new Map()
function rekeyStream(room, mk) {
  const held = streams.get(room)
  if (!held?.s || held.mk === mk) return
  held.s.stop()
  grantsByRoom.delete(room)
  held.mk = mk
  held.grants = null
  held.s = openStreamHere(room, mk, null, held.tag)
}
// ⛔ A RELOCK STOPS EVERY STREAM (sync sweep 2026-12-10, still open since 12-09, P8): our hosted vault does not reload when its lock
//   engages (vault-loader.js onLock posts `relock` and keeps running; the builders' vault reloads), and `relock` cleared the key maps —
//   but an open room stream kept its OWN copy of the room key (its record's `mk`, and its socket's closure) and its socket up behind the
//   lock. Each is stopped and its key dropped; the record stays, with its holders, so the unlock opens it again for the frames that hold
//   it (their pages never closed it), and says "down" now so a page polls meanwhile. A carried entry waiting for its poll goes too.
function quietStreams () {
  for (const [room, h] of streams) { h.s?.stop(); h.s = null; h.mk = null; h.grants = null; h.up = false; self.postMessage({ t: 'stream', room, up: false }) }
  grantsByRoom.clear(); frameTails.clear()
}
function reopenQuietStreams () {
  const gen = lockGen
  for (const [room, h] of streams) {
    if (h.s) continue
    ;(async () => {
      const mk = mks.get(room) || await resolveMk(room).catch(() => null)
      if (gen !== lockGen || streams.get(room) !== h || h.s) return // relocked again, closed, or opened meanwhile
      if (!mk) { streams.delete(room); return } // no key here now: forgotten, as openHeldStream does — a page's next ask opens it afresh
      const tag = await viewingTag(room).catch(() => '')
      if (gen !== lockGen || streams.get(room) !== h || h.s || !mks.get(room)) return
      h.tag = tag; h.mk = mks.get(room); h.s = openStreamHere(room, h.mk, null, tag)
    })().catch(() => {})
  }
}
const streamFeed = (room, result) => {
  const h = streams.get(room)
  if (!result || result.status !== 200) return
  if (Array.isArray(result.streamGrants)) grantsByRoom.set(room, result.streamGrants)
  if (!h) return
  if (Array.isArray(result.streamGrants)) { h.s?.setGrants(result.streamGrants); h.grants = result.streamGrants }
  h.s?.sync(typeof result.partialText === 'string' ? result.partialText : '')
}
const mks = new Map()               // room → mk — the worker's authoritative key store (A2b); mk never posts back out
// §9 SPLIT-KEY (confinement mode): a split room's key store is the user's userShare + the commit. resolveMk fetches the
// app half from the same-origin tenant backend, combines, verifies the commit, and CACHES the reconstructed mk in `mks`
// — so every mk-using op below works unchanged. The vault/worker never holds K_eco (that unwrap is the backend's job).
const splits = new Map()            // room → { userShare, commit }
// §PERSIST (2026-09-01): mirror BOTH maps to this origin's idb and reload at boot. iOS reclaims workers under memory
// pressure; the heartbeat recreates one, but everything the old worker had ABSORBED (index-doc userShares, resolved mks)
// lived only in memory — so there was a window where opens failed ('key hasn't reached this device'). A recreated worker
// now self-restores instantly. The signout/reset path wipes this store (vault-loader _idbWipe) — the audit still holds.
// §PROTECT (docs/device-storage-protection.md). `sealKey` is the device's AES key, imported from raw bytes the page derived from
// its passkey (PRF/largeBlob) and sent over postMessage — non-extractable here, never written anywhere. While it is set, every
// persisted key is sealed; at boot, sealed entries are PARKED until the page unlocks and sends the key again; `relock` drops
// the maps and the key from memory. With the switch off (no key, no sealed entries) every store is byte-identical to before.
let sealKey = null
// THE ACCOUNT TAG ASKED BEFORE ITS KEY WAS HERE (side sweep 2026-11-28): a restarted worker is told setPushAcct before the store is
// unsealed and the account rooms are remembered — the tag came out empty and the sender's other devices were notified of its turns.
// The room is kept and the tag derived when its key arrives (remember, unseal).
let pushAcctRoom = ''
const derivePendingAcct = async () => { const mk = pushAcctRoom && mks.get(pushAcctRoom); if (!mk) return; pushAcctRoom = ''; try { setPushAcct(await pushAcctSecretOf(mk)) } catch { /* */ } }
let storageEpoch = 0, storageWiped = false
let nkClear = false                 // §PREVIEWS (opt-in under protection): the push-preview keys (nk:) are written CLEAR so a locked device's tickle still shows sender + first line; everything else stays sealed
let memoryOnlyVisit = false        // a 'memoryOnly' visit (a room link on an unsecured computer, a guest's demo link): nothing reaches the disk
let protectedAtRest = false         // sealed entries were seen at boot (or `seal` ran): the store is protected — NEVER write a clear key over it
const parked = new Map()            // idb key ('mk:'/'us:'/'nk:' + room) → sealed blob awaiting the device key
// WHAT THE DISK ALREADY HOLDS (2026-12-08, the owner's iPhone: the first room's cached messages waited ~1 s at every launch): the page
// re-seeds every room key it holds at each launch (`remember`, after the unlock), and keep()/keepSplit() wrote each one back — its mk:
// and its nk: — one read-write transaction each, ~150 for 50 rooms, ~900+ for the owner's 441, all queued ahead of the page's first read
// of the open room's cache in this same database (members/launchRepro.mjs measured it). idb key ('mk:'/'us:' + room) → the clear value
// known to be stored there, in the store's current form: set by the boot scan, the unlock and every write; a key that arrives again
// unchanged is not written again (its nk: was written with it, or reconciled by the unlock). Dropped wherever the stored key goes.
const onDisk = new Map()
// A RELOCK EMPTIES IT TOO (sync sweep 2026-12-09 #3): its values are the clear room keys and split shares, and our hosted vault keeps
// running behind its lock (vault-loader.js onLock posts `relock`, no reload) — the cache kept every key the relock had just dropped.
// `lockGen` moves at each relock: a write still in flight then reaches the disk (sealed) but never puts its key back in here.
let lockGen = 0
const sameOnDisk = (k, v) => onDisk.has(k) && (k.startsWith('us:') ? (onDisk.get(k) || {}).userShare === (v || {}).userShare && (onDisk.get(k) || {}).commit === (v || {}).commit : onDisk.get(k) === v)
// A key that reaches a protected-but-locked worker (the page re-sends a room key it still holds at open) stays in memory
// only; the `unseal` that follows persists everything held, sealed. Without protection: the clear write, as always.
// VOLATILE ROOMS (docs/emulated-attested-rooms.md; "attested rooms cannot be watched offline"): an attested room's key is held in
// this map only — never written, and anything an older build wrote is removed (op `volatile`). The page names them first.
const volatile = new Set()
const postAttNk = (room, nk) => { if (!room || !nk || String(room).startsWith('tmp-')) return; try { self.postMessage({ t: 'attNk', room, nk }) } catch { /* */ } }
const roomOfKey = (k) => String(k).slice(String(k).indexOf(':') + 1)
// A TEMPORARY room's key is never written either (side sweep: temporary-worker-persists-room-keys): the page keeps no saved key
// for a tmp- room (space.js rememberMk) — its keys live in the shreddable temp index — and this worker's copy on disk let a
// temporary Space's key survive an app restart. Held in memory only; the boot scan drops what an older build wrote.
const memOnlyRoom = (room) => volatile.has(room) || String(room).startsWith('tmp-')
const persist = (k, v) => {
  const epoch = storageEpoch, gen = lockGen
  return storageWiped || (memOnlyRoom(roomOfKey(k)) && !(k.startsWith('us:') && isSealedAppRoom(roomOfKey(k)))) ? Promise.resolve() : keysReady.then(() => ((!sealKey && protectedAtRest) ? undefined : sealIf(sealKey, v).then((stored) => epoch === storageEpoch && !storageWiped ? idb.set(k, stored).then(() => { if (epoch === storageEpoch && !storageWiped && gen === lockGen) onDisk.set(k, v) }) : undefined))).catch(() => {})
} // a wipe also cancels keys whose asynchronous sealing was still running
// AN ATTESTED ROOM'S PREVIEW KEY (the owner, 2026-11-24: "the notification preview for attested rooms doesn't work"): its room key stays
// in this worker's memory, so the vault — whose service worker and native shell show the notification — never learned its preview key.
// The vault gets the PREVIEW KEY alone (it opens a notification's preview, never the room): `attNk`. Nothing is written here.
const persistNk = (room, nk) => storageWiped ? Promise.resolve() : volatile.has(room) ? (postAttNk(room, nk), Promise.resolve()) : memOnlyRoom(room) ? Promise.resolve() : (nkClear ? keysReady.then(() => storageWiped ? undefined : idb.set('nk:' + room, nk)).catch(() => {}) : protectedAtRest ? keysReady.then(() => idb.delRaw('nk:' + room)).catch(() => {}) : persist('nk:' + room, nk))
// A ROOM'S KEY EPOCH (docs/key-rotation-design.md § (b)): a verified room re-keyed in place counts its keys. Kept per room
// (not secret: a count) so a key arriving from the account index can be refused when it is OLDER than the one held — a
// device that had not yet learned the new key, writing the index, must not put the old key back (never backwards).
const eps = new Map()
const noteEp = (room, ep) => { const n = Number(ep) || 0; if (room && n > (eps.get(room) || 0)) { eps.set(room, n); if (!memOnlyRoom(room)) idb.set('ep:' + room, n).catch(() => {}) } }
// NEVER BACKWARDS: a key for a room this worker holds a NEWER key of (a higher epoch) is refused — the hosted vault re-seeds
// every key it holds at each launch with no epoch, an old link carries its old key, the index of a device that had not yet
// learned the change carries the old one. A room never re-keyed has epoch 0 everywhere: nothing is refused (as before).
const backwards = (room, held, incoming, ep) => held !== incoming && (Number(ep) || 0) < (eps.get(room) || 0) // nothing held is no exception: a dropped old key re-seeded without an epoch must not come back
// THE VAULT LEARNS A RE-KEYED ROOM'S KEY (`keyEpoch`): the hosted vault keeps its own copy of every key (its keyring, the
// account cache) and seeds a fresh worker from it — told here, it holds the new key and its epoch (vault-loader.js), and
// never hands the frame or the next worker the old one. Only a key with an epoch, only when it changed. The vault page is
// this worker's owner and already holds every key; the regular app's page ignores the message.
const tellEpoch = (room, ep, key) => { if (volatile.has(room) || String(room).startsWith('tmp-')) return; try { self.postMessage({ t: 'keyEpoch', room, ep, ...key }) } catch { /* */ } } // never a memory-only (attested) or temporary room's key: the vault would keep it in its account cache
const keep = (room, mk, ep) => { if (isSealedAppRoom(room)) return false; if (backwards(room, mks.get(room), mk, ep)) return false; if ((Number(ep) || 0) > 0 && (mks.get(room) !== mk || Number(ep) > (eps.get(room) || 0))) tellEpoch(room, Number(ep), { mk }); if (ep) noteEp(room, ep); const stored = mks.get(room) === mk && sameOnDisk('mk:' + room, mk); mks.set(room, mk); rekeyStream(room, mk); if (stored) return; persist('mk:' + room, mk); deriveNotifKey(mk).then((nk) => persistNk(room, nk)).catch(() => {}) } // + NK mirror: every mk the kernel holds (normal OR reconstructed-split) yields a push-preview key, so a background notification for THIS room shows sender+text (vault-sw.js notifPreview), not the generic nudge
// WHY a room has no key, per room — the worker's own verdict rides the no_key answer (the owner's trail said only "no key on
// this device" while the index held a share for every room, 2026-10-03).
const APPSHARE_URL = (() => { try { const o = self.location && self.location.origin; return (o && o !== 'null') ? o + '/api/appshare' : '/api/appshare' } catch (e) { return '/api/appshare' } })()
const noKeyWhy = new Map()
let appHalfFetches = 0 // how many times resolveMk asked the server for a split room's app half (the tap's note says when one ran)
const noKeyReason = (room) => 'no key on this device' + (noKeyWhy.has(room) ? ' — ' + noKeyWhy.get(room) : '')
// Every DIFFERENT split share seen for a room, besides the held one. The index absorb replaces a held share on every read
// (seconds apart), so a share seeded from the room's own link was shadowed by the index's copy within a breath; resolveMk
// tries them all against the server's half and promotes the one whose commitment holds.
const splitAlts = new Map()
// A NEWER SHARE MAKES THE HELD KEY OLD (the owner, 2026-10-22: "the second device did not follow"): a split room's grant is the
// new user half; the full key this worker held is the room's OLD key, and resolveMk prefers a held key — so every read went
// out with it, came back stale_key, and the device fetched its grant for ever. It is dropped; the next read rebuilds the
// key from the new share and the app's half, checked against the room's commitment (resolveMk).
// A HELD KEY THAT IS NOT THE SHARE'S (the owner's second device, 2026-10-22): an older worker kept a re-keyed split room's OLD
// key beside its new share, on disk — and the held key wins in resolveMk. For a re-keyed split room (epoch > 0) the held key
// must be the one the share's commitment names; if not, it is dropped and the key rebuilt from the share and the app half.
// Checked once per key (a hash), never for a room that was not re-keyed.
const heldOk = new Map() // room → the held key that was checked against the share's commitment
async function heldMatchesShare (room, have) {
  const sp = splits.get(room)
  if (!sp || !sp.commit || !((eps.get(room) || 0) > 0) || heldOk.get(room) === have) return true
  let ok = false
  try { ok = (await commitMk(have)) === sp.commit } catch { ok = false }
  if (ok) { heldOk.set(room, have); return true }
  dropOldKey(room); return false
}
const dropOldKey = (room) => { if (!mks.has(room)) return; const h = streams.get(room); if (h) { h.s?.stop(); h.mk = null; h.grants = null }; grantsByRoom.delete(room); mks.delete(room); onDisk.delete('mk:' + room); keysReady.then(() => idb.del('mk:' + room)).catch(() => {}) }
const keepSplit = (room, sp, ep) => { if (isSealedAppRoom(room)) return false; if (backwards(room, splits.get(room) && splits.get(room).userShare, sp.userShare, ep)) return false; if ((Number(ep) || 0) > 0 && ((splits.get(room) || {}).userShare !== sp.userShare || Number(ep) > (eps.get(room) || 0))) { tellEpoch(room, Number(ep), { split: { userShare: sp.userShare, commit: sp.commit || '' } }); if (Number(ep) > (eps.get(room) || 0) || (splits.get(room) || {}).userShare !== sp.userShare) dropOldKey(room) } if (ep) noteEp(room, ep); const held = splits.get(room); if (held && held.userShare !== sp.userShare) { const alts = splitAlts.get(room) || []; if (!alts.some((a) => a.userShare === held.userShare)) splitAlts.set(room, [held, ...alts].slice(0, 4)) } const stored = held && sameOnDisk('us:' + room, sp) && held.userShare === sp.userShare && held.commit === sp.commit; splits.set(room, sp); if (!stored) persist('us:' + room, sp) }
// The mirror of keep/keepSplit, and the thing that makes "delete this Space" mean anything: without it the app cleared
// localStorage while the WORKER kept the key — in memory AND in idb, from which a freshly-created worker reloads it at
// boot (the idb.entries('mk:') restore below). So a deleted room's key came BACK on the next page load. Clears every
// trace: the live maps, the persisted mk, the derived notification key, and the split half.
// the rooms never to take a key back for from the pipes doc (pipesAbsorb.js): the index's deleted Spaces and the ones forgotten here
const goneRooms = new Set()
const forget = (room) => {
  goneRooms.add(room)
  grantsByRoom.delete(room); streams.get(room)?.s?.stop(); streams.delete(room)
  mks.delete(room); splits.delete(room); eps.delete(room); onDisk.delete('mk:' + room); onDisk.delete('us:' + room)
  for (const prefix of ['mk:', 'us:', 'nk:']) parked.delete(prefix + room)
  lastPos.delete(room); heldOk.delete(room); splitAlts.delete(room)
  return Promise.all(['mk:', 'nk:', 'us:', 'ep:', 'cnt:'].map(prefix => idb.delStrict(prefix + room)))
}
function phoneRoom(room, packet) {
  const channel = new MessageChannel()
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { channel.port1.close(); reject(Error('Private room verification timed out')) }, 90000)
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout); channel.port1.close()
      if (data?.result) resolve(data.result)
      else reject(Error('Private room verification failed'))
    }
    self.postMessage({ sealedPhoneRoom: room, packet }, [channel.port2])
  })
}
/** A split Space's key from a half someone sent (not kept) → the key, '' when it does not make the Space's, null when it could not be asked. */
async function wholeKeyOf (room, userShare) {
  let r = null
  try { const x = await fetch(APPSHARE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'get', room }) }); if (!x.ok) return null; r = await x.json() } catch { return null }
  try { const mk = combineShares(userShare, r.appShare); return !r.commit || await commitMk(mk) === r.commit ? mk : '' } catch { return '' }
}
/** A key someone brought for a Space this worker has one for: 'keep' — the held one stands (it is the same, or the Space opens with it);
 *  'take' — the Space opens with the brought one and not with the held one; 'unknown' — the Space could not be asked. */
async function judgeKey (room, k) {
  const held = mks.get(room) || null, half = (splits.get(room) || {}).userShare || null
  if ((k.mk && k.mk === held) || (k.userShare && k.userShare === half)) return 'keep'
  const opens = async (x) => { const mk = x.mk || await wholeKeyOf(room, x.userShare); return typeof mk === 'string' && mk ? keyOpensRoom(client, room, mk) : mk === null ? null : false }
  const now = await opens(half ? { userShare: half } : { mk: held }); if (now === true) return 'keep'
  const theirs = await opens(k); if (theirs === false || theirs === 'stale') return 'keep'
  return theirs === true && now !== null ? 'take' : 'unknown'
}
async function resolveMk(room) {
  // ⚑ WAIT for the idb key map. EVERY page load starts a FRESH worker (plus browsers evict them), and the map loads
  // asynchronously — so a room opened before that load finishes resolves against an EMPTY map and reports "no key". The
  // user sees "This link is missing its key" while the key sits in idb the whole time (hasMk reads false too: presence
  // hasn't published yet). Platform-independent — desktop and Android hit it as readily as iOS. keysReady settles once,
  // so this costs nothing after boot. THE cold-start race behind the recurring missing-key report.
  try { await keysReady } catch { /* load failed → fall through to the stores as they stand */ }
  const have = !isSealedAppRoom(room) && mks.get(room); if (have && await heldMatchesShare(room, have)) return have
  const sp = splits.get(room); if (!sp) { noKeyWhy.set(room, 'no split share held'); return undefined }
  // A sealed hosted room needs the authenticated share relay. Its ordinary
  // same-origin app-share endpoint accepts the room identifier in clear.
  if (isSealedAppRoom(room)) {
    try {
      const r = await phoneRoom(room, null)
      for (const c of [sp, ...(splitAlts.get(room) || [])]) {
        const mk = combineShares(c.userShare, r.appShare)
        if (c.commit && c.commit === r.commit && await commitMk(mk) === c.commit && splits.get(room) === sp) return mk
      }
      noKeyWhy.set(room, 'Private room key commitment mismatch')
    } catch { noKeyWhy.set(room, 'Private room verification failed') }
    return undefined
  }
  let r = null
  try {
    // ABSOLUTE, on this worker's own origin. The vault spawns this worker from a blob: URL, and a relative URL cannot be
    // resolved against one — WebKit: "URL is not valid or contains user credentials." So the app half was NEVER fetched
    // from the hoisted worker: every room that reached a device as a split share through the index read no_key (the owner's
    // fresh install, 2026-10-03). A blob worker's origin is its creator's, so this lands on the vault's /api/appshare.
    appHalfFetches++
    const x = await fetch(APPSHARE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'get', room }) }) // op 'get': the builder's template (spaces/templates/appshare) needs it; Witbitz's own function reads any non-create as a get
    if (!x.ok) { noKeyWhy.set(room, 'app half: HTTP ' + x.status); return undefined }
    r = await x.json()
  } catch (e) { noKeyWhy.set(room, 'app half: ' + String((e && e.message) || e).slice(0, 60)); return undefined } // offline / tenant down → no key
  if (!r || !r.appShare) { noKeyWhy.set(room, 'app half: no share in the answer'); return undefined }
  const cands = [sp, ...(splitAlts.get(room) || [])]
  for (const c of cands) { // §6.4 commit-check, over every share seen for the room (held first)
    const mk = combineShares(c.userShare, r.appShare)
    if (mk && (!c.commit || (await commitMk(mk)) === c.commit)) { if (c !== sp) keepSplit(room, c); keep(room, mk, c === sp ? eps.get(room) : 0); noKeyWhy.delete(room); return mk } // an alternate that holds becomes the held share
  }
  noKeyWhy.set(room, 'commitment mismatch: ' + cands.length + ' share(s) tried against the server half' + (r.commit ? ' (server commit ' + String(r.commit).slice(0, 8) + '…)' : ''))
  return undefined
}
// §ID-CONFINE: the per-room SIGNING IDENTITY (the priv key that authors turns) lives HERE, not on the app main thread.
// Seeded by the vault (rememberId) from the account backup / at create+join; the turn op signs with it so the app never
// holds — or passes up — the private signing key. An invite/open room's id is {name, sign:{priv,pub?}, grant, gk}; an
// email room's is {email, sign:{priv,pub}, googleIdToken}. Never posts back out (same discipline as mk).
const ids = new Map()                // room → identity (priv included)
let encKey = null                   // pushed enclave snapshot
let encKeys = {}                    // { region: { key, attested } } — each room seals to ITS region's enclave (docs/multi-region.md)
let encAttested = null              // {pcrs, policyVersion, platform:{pcrs}} — the live attestation the room blocks are checked against
let encTrusted                      // the builds THIS USER accepted (trustedBuilds.js, pushed with the snapshot); undefined = not known yet → the gate refuses
const encRooms = new Set()
const encGated = new Set() // the confidential rooms the page knows are verified (case 'enclave' `gated`)
const authWaiters = new Map()
let aseq = 0
const attestWaiters = new Map()
// a create's DELETION COMMITMENT, asked of the vault that started this worker (vault-core.js) — never of a page
const delWaiters = new Map()
let dseq = 0, delAsking = 0
const askDel = (room) => new Promise((resolve) => {
  const a = ++dseq
  delWaiters.set(a, resolve)
  self.postMessage({ delReq: a, room })
  setTimeout(() => { if (delWaiters.delete(a)) resolve(null) }, 5000) // no answer: the room is made without one, as before
})
let atseq = 0

// Mirror WHICH rooms we hold a key for (room ids only — never the keys) so the main thread can answer
// hasMk(room) synchronously without holding mk (A2b presence mirror, feeds A2c value-eviction).
const publishPresence = () => self.postMessage({ t: 'presence', rooms: [...new Set([...mks.keys(), ...splits.keys()])], rk: 3, tl: 1 }) // tl: this worker keeps the temp-Spaces list (ops tempHold / tempList) — a hosted frame on a newer build than its vault checks it // rk: what this worker can re-key in place — 2 = split rooms (only the user's half) + never backwards + keyEpoch to its vault; a hosted frame on a newer build checks it (the vault's worker follows Official) // §9: a split room counts as "held" (userShare present; mk reconstructed on demand) // rk 3: passes a member's `leave` to the server (spaceClient.rekey; rekeyMembers.leaveThisSpace) — an older vault's worker would drop it

// Load the COMPLETE, persistent map from idb at boot (rememberMk mirrors every mk under 'mk:'+room).
// This makes hasMk correct across sessions without the main thread ever pushing keys.
// ⚑ keysReady: indexWrite MUST await this. The load is async, and indexWrite DROPS any room whose key this worker doesn't
// hold — so an index push that lands before the map is loaded (iOS evicts workers aggressively; a fresh one starts empty)
// would strip EVERY room's key from the shared index doc in a single write, account-wide and unrecoverable.
// §NAMES: a store already kept under opaque names (the flag, or any `p:` key) is protected: the names go on, LOCKED, before the
// scan — the scan then finds nothing until the unlock gives the key, and no clear key is ever written meanwhile.
const dropTempCopy = (k) => { const room = k.slice(3); for (const pfx of ['mk:', 'us:', 'nk:', 'ep:']) idb.del(pfx + room).catch(() => {}) } // an older build's copy of a temporary room's key (memOnlyRoom)
const namesReady = Promise.all([idb.getRaw('protectedNames'), idb.keysRaw('p:')]).then(([f, ks]) => { if (f || (ks && ks.length)) { setIdbNaming({ on: true }); protectedAtRest = true } }).catch(() => {})
const keysReady = namesReady.then(() => Promise.all([
  idb.entries('mk:').then((es) => { let n = 0; for (const [k, v] of es) if (k.startsWith('mk:tmp-')) dropTempCopy(k); else if (isSealed(v)) { parked.set(k, v); protectedAtRest = true } else if (v) { mks.set(k.slice(3), v); onDisk.set(k, v); n++ } if (n) publishPresence() }).catch(() => {}), // a sealed entry waits for the device key (§PROTECT)
  idb.entries('ep:').then((es) => { for (const [k, v] of es) { const n = Number(v); if (n > 0) eps.set(k.slice(3), n) } }).catch(() => {}), // key epochs (noteEp)
  idb.entries('us:').then((es) => { let n = 0; for (const [k, v] of es) if (k.startsWith('us:tmp-')) dropTempCopy(k); else if (isSealed(v)) { parked.set(k, v); protectedAtRest = true } else if (v && v.userShare) { splits.set(k.slice(3), v); onDisk.set(k, v); n++ } if (n) publishPresence() }).catch(() => {}), // reload the split shares too — the reclaim-window fix
]))

// auth shim → main thread (which holds the localStorage-backed cachedEmailAuth)
const AUTH_WAIT_MS = 20_000 // longer than a silent renewal (the email session's /refresh), far shorter than for ever
const auth = (room) => {
  // §ID-CONFINE: when we HOLD the room's email identity ({email, sign:{priv,pub}, googleIdToken}), resolve the gated-room
  // READ auth ({idToken, spk}) HERE — so the token never has to travel to the app (no authReq round-trip). Rooms we don't
  // hold (flag off / not yet seeded / invite rooms) fall back to the main-thread shim, unchanged. Inert until an email
  // identity is seeded (nothing does so yet — the email slice wires the vault seed).
  const id = ids.get(room)
  if (id && id.googleIdToken && id.sign && id.sign.pub) return Promise.resolve({ idToken: id.googleIdToken, spk: id.sign.pub })
  return new Promise((resolve) => {
    const a = ++aseq
    authWaiters.set(a, resolve)
    self.postMessage({ authReq: a, room })
    // A request nobody answers (the frame it went to is gone — liveFrames.js) must not hold the read for ever: after
    // AUTH_WAIT_MS it goes out unsigned, exactly as when the page answers "no sign-in", and the room says so.
    setTimeout(() => { const w = authWaiters.get(a); if (w) { authWaiters.delete(a); w({}) } }, String(room).startsWith('#ohttp:') && room.length > 100000 ? 65000 : AUTH_WAIT_MS) // Hide my IP: a photo or file on its way through the relay (space.js waits 60 s for it)
  })
}

// attestation shim → main thread (which reaches the L1 vault that mints client-release attestations). A verified room's
// material read runs HERE (mk stays worker-side), so the worker's spaceClient asks the main thread for the attestation.
const attestShim = (room, o) => new Promise((resolve) => {
  const a = ++atseq
  attestWaiters.set(a, resolve)
  self.postMessage({ attestReq: a, room, ...(o && typeof o === 'object' ? { o: { read: o.read === true, challenge: typeof o.challenge === 'string' ? o.challenge : undefined } } : {}) }) // o: an attested READ (docs/emulated-attested-rooms.md step 2)
})
setAttestProvider(attestShim)

// The origin's small kv database, shared with the service worker (sw-notif-core.js uses the same name/store): the
// push handler leaves a PREFETCHED poll answer here and reads the room's position from here. Every call is bounded —
// a hung database must never hold a poll.
const IDB_WAIT = 2500
// ONE CONNECTION, KEPT (the owner's iPhone, 2026-12-06: a tapped notification's carried entry took ~570 ms to draw; each lookup opened the
// database afresh, up to three in a row). Opened once and reused; a closed or replaced connection (versionchange, close, a failed
// transaction) is dropped and the next call opens again. A failed open is not kept.
let _idbP = null
const idbDrop = (db) => { if (!db || !_idbP) { _idbP = null; return } _idbP.then((cur) => { if (cur === db) _idbP = null }) }
const idbOpen = () => _idbP || (_idbP = new Promise((res) => { const t = setTimeout(() => res(null), IDB_WAIT); try { const r = indexedDB.open('spaces', 1); r.onupgradeneeded = () => { try { r.result.createObjectStore('kv') } catch { /* */ } }; r.onsuccess = () => { clearTimeout(t); const db = r.result; db.onversionchange = () => { idbDrop(db); db.close() }; db.onclose = () => idbDrop(db); res(db) }; r.onerror = () => { clearTimeout(t); res(null) } } catch { clearTimeout(t); res(null) } }).then((db) => { if (!db) _idbP = null; return db }))
const idbReq = async (mode, fn, fallback) => { let db = null; try { db = await idbOpen(); if (!db) return fallback; return await new Promise((res) => { const t = setTimeout(() => res(fallback), IDB_WAIT); const q = fn(db.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => { clearTimeout(t); res(mode === 'readonly' ? (q.result || null) : true) }; q.onerror = () => { clearTimeout(t); res(fallback) } }) } catch { idbDrop(db); return fallback } }
const idbGet = (k) => idbReq('readonly', (st) => st.get(k), null)
const idbSet = (k, v) => idbReq('readwrite', (st) => st.put(v, k), false)
const idbDel = (k) => idbReq('readwrite', (st) => st.delete(k), false)
// OPENED AT ONCE (the owner's iPhone, 2026-12-06, a cold tap with encrypted storage on: the carried entry's first read took 345 ms — the
// database was opened only by that read, while the app was still booting). Opened as the worker starts, it is ready when the tap asks.
idbOpen()
const lastPos = new Map()          // room → the position last written to cnt:<room> (write only on change)
const prefetchChecked = new Set()  // rooms whose prefetch slot this worker has looked at
const prefetchFlag = new Set()     // rooms the service worker announced a fresh prefetch for
// A NATIVE TAP'S CARRIED ENTRIES, handed in MEMORY by the vault (tapCarried) — taken only by the tapped room's prefetchOnly ask. Filed in
// IndexedDB they were taken by whichever read of the room came first (Android 42, 2026-12-06: "the app handed the carried entry (147)",
// then "none stored" — a background read of the room had used and deleted it). room → { rec, at }
const tapCarried = new Map()
let prefetchLookUntil = 0          // after a 'wakeup' (the page came to the foreground) every poll looks, for a few seconds: the first poll of a resumed page is already on its way before any tap message, and the push's announcement is lost while iOS holds the page suspended
try { const pfc = new BroadcastChannel('wb-prefetch'); pfc.onmessage = (e) => { const r = e && e.data && e.data.room; if (typeof r === 'string') prefetchFlag.add(r) } } catch { /* no BroadcastChannel: the first-poll check still runs */ }

// THE WORKER'S AGE AND ITS QUEUE, for the tap's note (2026-12-06: in WebKit a cold tap's ask reached this worker ~540 ms late)
const WORKER_T0 = Date.now()
let msgsSeen = 0
const process_env_trace = () => { try { return !!(self.location && /localhost|127\.0\.0\.1/.test(self.location.hostname)) } catch { return false } } // the list only in the test harness — the phone's note stays short
let lastUnseal = null // the last unlock's steps (ms since it began), for the tap's note
const bootTrace = [] // the first messages' start times (ms since the worker began): what holds the worker at launch
// A replacement worker can receive a stale room open or a vault-initiated read before
// either page has reconnected. Hold its network traffic until its own preference is known.
let privacyChange = 0
let choosing = 0 // choices being written (privacyPref): a page that opens meanwhile changes nothing (initPushDirect)
markOhttpPending()
const privacyReady = idb.getRawStrict('pushDirectAllowed').catch(() => false).then(direct => {
  if (direct === false && !privacyChange) setWorkerRelay(true)
}).finally(resolveOhttpPending)
function setWorkerRelay(on) {
  if (on === ohttpRequired()) return
  requireOhttp(on)
  configureOhttp(on ? workerEnvelopeTransport(enc => auth('#ohttp:' + enc)) : null)
  if (on) {
    for (const held of streams.values()) held.s?.stop()
    streams.clear()
  }
}

self.onmessage = async (e) => {
  const m = e.data || {}
  msgsSeen++
  if (bootTrace.length < 40) bootTrace.push((m.t === 'op' ? m.op : m.t) + '@' + (Date.now() - WORKER_T0))
  switch (m.t) {
    case 'delRes': {
      const w = delWaiters.get(m.a)
      if (w) { delWaiters.delete(m.a); w(typeof m.v === 'string' ? m.v : null) }
      return
    }
    case 'authRes': {
      const w = authWaiters.get(m.a)
      if (w) { authWaiters.delete(m.a); w(m.v || {}) }
      return
    }
    case 'attestRes': {
      const w = attestWaiters.get(m.a)
      if (w) { attestWaiters.delete(m.a); w(m.v || null) }
      return
    }
    case 'enclave': {                // main pushes {key, attested, acceptance, rooms} at open + on wake/re-attest
      encKey = m.key || null
      encAttested = m.attested || null
      encKeys = (m.keys && typeof m.keys === 'object') ? m.keys : {}
      const snap = (m.acceptance && typeof m.acceptance === 'object') ? m.acceptance : {}
      encTrusted = Array.isArray(snap.trusted) ? snap.trusted : undefined
      encRooms.clear()
      for (const r of (m.rooms || [])) encRooms.add(r)
      encGated.clear() // the page's verified confidential rooms (spaceClient `gated`): their reads carry the sealed key from the first
      for (const r of (Array.isArray(m.gated) ? m.gated : [])) if (typeof r === 'string') encGated.add(r)
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    // ── §PROTECT (docs/device-storage-protection.md): the device key arrives as 32 raw bytes, is imported non-extractable, and lives only here.
    case 'seal': {                   // {id, key} → switch ON: hold the key, rewrite every persisted key sealed
      try {
        sealKey = await importSealKey(m.key); protectedAtRest = true; nkClear = !!m.previews
        await keysReady
        // Sealed entries parked at boot while protection was OFF are an earlier setup's leftovers: no lock names their key,
        // so nothing can open them — and the next unlock would throw on the first one and stay locked. They go.
        for (const k of parked.keys()) { try { await idb.delRaw(k) } catch { /* */ } }
        parked.clear()
        // …and a leftover sealed nk: — the boot scan parks only mk:/us:, so it stayed, and an unlock with no other sealed key
        // re-reads the store and throws on it (the vault drops all three, vault-loader dropStaleKeys; sync sweep backlog P6)
        for (const [k, v] of await idb.entries('nk:')) if (isSealed(v)) { try { await idb.delRaw(k) } catch { /* */ } }
        await armIdbNaming(m.key)
        let n = 0
        for (const [room, mk] of mks) { await persist('mk:' + room, mk); n++; try { await persistNk(room, await deriveNotifKey(mk)) } catch { /* no nk → no sealed nk */ } }
        for (const [room, sp] of splits) { await persist('us:' + room, sp); n++ }
        self.postMessage({ id: m.id, result: { sealed: n } })
      } catch (err) { sealKey = null; self.postMessage({ id: m.id, error: 'seal: ' + String((err && err.message) || err) }) }
      return
    }
    case 'unseal': {                 // {id, key} → unlock: open every parked (or persisted) sealed entry into the maps
      try {
        const t0 = performance.now(), ms = {} // where the unlock's time goes (spaceAtRest.js prints it): the owner's iPhone, 96 ms here
        const key = await importSealKey(m.key); nkClear = !!m.previews
        await keysReady; ms.ready = performance.now() - t0; await armIdbNaming(m.key); ms.names = performance.now() - t0
        const nameIx = await idb.nameIndex() // ONE pass over the names: the check below, then the three reads (2026-12-06: four passes, each one by one)
        if ((await idb.keysRaw('p:')).length && !nameIx.length) { setIdbNaming({ on: true }); throw new Error('this key opens nothing here') } // §NAMES: a wrong key reads no name — refuse, and stay locked (never write under its names)
        ms.check = performance.now() - t0
        if (!parked.size) for (const pfx of ['mk:', 'us:', 'nk:']) for (const [k, v] of await idb.entries(pfx, { index: nameIx })) if (isSealed(v)) parked.set(k, v)
        // …and THE KEY EPOCHS (`ep:`), which the boot scan cannot read while the store is locked (the owner's iPhone app, 2026-12-06: the
        // vault's launch seed of a re-keyed split Space's half, with its epoch, looked newer than anything held — the worker dropped the
        // stored full key and deleted it, at every launch; each cold tap then fetched the app half again, 440 ms)
        for (const [k, v] of await idb.entries('ep:', { index: nameIx })) { const r = k.slice(3), ep = Number(v); if (ep > (eps.get(r) || 0)) eps.set(r, ep) } // after a relock the maps are empty: re-read the sealed store
        // a TEMPORARY room's older copy (memOnlyRoom; 67bea680d recheck): under opaque names the boot scan never saw it — dropped here, never opened
        for (const k of [...parked.keys()]) if (/^(?:mk|us|nk):tmp-/.test(k)) { parked.delete(k); dropTempCopy(k) }
        ms.read = performance.now() - t0; ms.n = parked.size
        let n = 0
        // ALL AT ONCE, then into the maps (2026-11-17: one by one, WebKit's WebCrypto costs a thread hop per key — ~450 rooms on the
        // owner's iPhone): a wrong key THROWS → nothing opened, the page shows the lock again
        const heldBefore = new Map(mks), splitsBefore = new Map(splits) // what reached the LOCKED worker (the page re-sent it at open): the only keys to write sealed below
        const all = [...parked], vals = await Promise.all(all.map(([, blob]) => openSealed(key, blob)))
        all.forEach(([k], i) => {
          const v = vals[i]
          if (k.startsWith('mk:')) { mks.set(k.slice(3), v); onDisk.set(k, v); n++ } else if (k.startsWith('us:')) { if (v && v.userShare) { splits.set(k.slice(3), v); onDisk.set(k, v); n++ } } // nk: is derived from mk at keep(); nothing to hold in memory
        })
        parked.clear(); sealKey = key; protectedAtRest = true
        derivePendingAcct() // the account's index key may have been among them
        // keys that reached the locked worker (the page re-sent them at open) are persisted sealed now — ONLY those (2026-12-06: every key
        // the store had just given back was sealed and written again, ~450 crypto calls and writes at each launch of the owner's iPhone app,
        // and a tapped notification's reads waited behind them): a key opened from the store is already there, sealed
        // HOW MUCH THIS LAUNCH WRITES (2026-12-08, the owner's iPhone: the first room's cached messages wait ~1.2 s at launch in this same
        // database): counted into the unlock's line — keys written back, preview keys written or dropped
        let wroteKeys = 0, wroteNk = 0
        for (const [room, mk] of heldBefore) { if (mks.get(room) !== mk) continue; wroteKeys++; persist('mk:' + room, mk); deriveNotifKey(mk).then((nk) => persistNk(room, nk)).catch(() => {}) }
        for (const [room, sp] of splitsBefore) { if (splits.get(room) !== sp) continue; wroteKeys++; persist('us:' + room, sp) }
        // …and the PREVIEWS CHOICE, for every room, without touching the rest (§PREVIEWS): off → a push-preview key left clear goes; on →
        // a room with none gets its key clear. One listing, then only the rooms that differ (in the steady state, nothing to do)
        try {
          const clearNk = new Set((await idb.keysRaw('nk:')).map((k) => k.slice(3)))
          for (const room of mks.keys()) {
            if (heldBefore.has(room)) continue // written above
            if (!nkClear && clearNk.has(room)) { wroteNk++; idb.delRaw('nk:' + room).catch(() => {}) }
            else if (nkClear && !clearNk.has(room)) { wroteNk++; const mk = mks.get(room); deriveNotifKey(mk).then((nk) => persistNk(room, nk)).catch(() => {}) }
          }
        } catch { /* */ }
        ms.open = performance.now() - t0
        ms.wroteKeys = wroteKeys; ms.wroteNk = wroteNk
        lastUnseal = ms
        if (n) publishPresence()
        reopenQuietStreams() // the streams the relock stopped, for the frames that still hold them (quietStreams)
        self.postMessage({ id: m.id, result: { opened: n, ms } })
      } catch (err) { self.postMessage({ id: m.id, error: 'unseal: ' + String((err && err.message) || err) }) }
      return
    }
    case 'previews': {               // {id, on} → §PREVIEWS toggled while unlocked: rewrite every nk: clear (on) or sealed (off)
      nkClear = !!m.on
      try { if (sealKey) for (const [room, mk] of mks) { try { await persistNk(room, await deriveNotifKey(mk)) } catch { /* */ } } } catch { /* */ }
      if (m.id != null) self.postMessage({ id: m.id, result: { previews: nkClear } })
      return
    }
    case 'memoryOnly': {             // {id} → a room link on an unsecured computer: keys stay in memory, persist() writes nothing
      protectedAtRest = true; sealKey = null; memoryOnlyVisit = true; setIdbNaming({ on: true }) // names on, no key: every write is dropped
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'relock': {                 // {id} → the lock engaged: nothing usable stays in memory
      // …and every other copy of a key or a share (sync sweep 2026-12-09 #3): the on-disk cache, the replaced shares, the checked held keys
      // …and the account's own secrets too (sync sweep 2026-12-11 #4): the account-store key and the previous masters' keys, the temp list's
      // seal key and the confined signing identities. The unlock hands them back (vault-loader.js replays, after `unseal`).
      if (sealKey) { lockGen++; mks.clear(); splits.clear(); parked.clear(); onDisk.clear(); splitAlts.clear(); heldOk.clear(); acctKey = null; oldAcctKeys = []; tempPtr = null; ids.clear(); sealKey = null; setIdbNaming({ on: true }); quietStreams(); publishPresence() } // unprotected devices keep their maps — a relock means nothing to them
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'unprotect': {              // {id, key} → switch OFF: open everything and write it back in the clear
      try {
        const key = await importSealKey(m.key)
        await keysReady; await armIdbNaming(m.key)
        // §NAMES: take every key from under its opaque name (or its real name, if the page moved it back first), then names off
        const held = []
        for (const pfx of ['mk:', 'us:']) for (const [k, v] of await idb.entries(pfx)) { held.push([k, v]); await idb.del(k) }
        setIdbNaming({ on: false })
        for (const [k, v] of await idb.entries('nk:')) if (isSealed(v)) held.push([k, v])
        for (const [k, v] of held) { const clear = isSealed(v) ? await openSealed(key, v) : v; await idb.set(k, clear); if (k.startsWith('mk:')) mks.set(k.slice(3), clear); else if (k.startsWith('us:') && clear && clear.userShare) splits.set(k.slice(3), clear) }
        parked.clear(); sealKey = null; protectedAtRest = false; nkClear = false; publishPresence()
        for (const [room, mk] of mks) deriveNotifKey(mk).then((nk) => persistNk(room, nk)).catch(() => {}) // the preview keys a protected device did not keep
        self.postMessage({ id: m.id, result: true })
      } catch (err) { self.postMessage({ id: m.id, error: 'unprotect: ' + String((err && err.message) || err) }) }
      return
    }
    case 'presenceQuery': {          // say which keys are held now, once the stored ones are in (a late frame asks: the tenant launch, 2026-10-16)
      await keysReady; publishPresence()
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'wipeKeys': { // root-vault only: parked/opaque keys count even when no room list can name them
      storageWiped = true; storageEpoch++; onDisk.clear()
      await keysReady
      for (const h of streams.values()) h.s?.stop()
      streams.clear(); grantsByRoom.clear()
      mks.clear(); splits.clear(); parked.clear(); splitAlts.clear(); eps.clear(); heldOk.clear(); lastPos.clear()
      ids.clear()
      try { await idb.clearStrict(); self.postMessage({ id: m.id, result: true }) }
      catch (error) { self.postMessage({ id: m.id, error: String(error?.message || error) }) }
      finally { publishPresence() }
      return
    }
    case 'volatile': {               // {rooms} → these rooms' keys are memory-only from now on: drop what is stored, write nothing
      for (const r of (Array.isArray(m.rooms) ? m.rooms : [])) if (typeof r === 'string' && r && !volatile.has(r)) { volatile.add(r); keysReady.then(() => Promise.all([idb.del('mk:' + r), ...(isSealedAppRoom(r) ? [] : [idb.del('us:' + r)])])).catch(() => {}) } // its preview key stays (attNk): the room key never did
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'remember': {               // {room, mk} → store a key in the map (the worker becomes the mk store)
      // AFTER the boot scan: the stored key and its epoch are loaded first, so a launch's re-seed (no epoch) is judged against
      // them — before, the scan put the new key back in memory and the re-seed's queued write put the old one on disk
      keysReady.then(() => { if (m.room && m.mk) { goneRooms.delete(m.room); keep(m.room, m.mk, m.ep); publishPresence(); if (m.room === pushAcctRoom) derivePendingAcct() } if (m.id != null) self.postMessage({ id: m.id, result: true }) }) // m.ep: a re-keyed room's epoch (space.js adoptRoomKey)
      return
    }
    case 'keepRoom': { // {id, room, mk | userShare, commit} → true once it is on this worker's disk (or a newer key of that Space is held): only then is the copy it came from dropped (vaultRoomKeys.js, workerKeySeed.js)
      const { id, room } = m, name = (m.mk ? 'mk:' : 'us:') + room
      keysReady.then(async () => {
        if (!room || !(m.mk || m.userShare) || goneRooms.has(room)) return false
        if (m.unlessHeld && (mks.has(room) || splits.has(room))) { const say = await judgeKey(room, m); if (say !== 'take') return say === 'keep' } // a key someone sent never replaces one this account has — only one the Space no longer opens with, by one it does
        const had = m.mk ? mks.get(room) : (splits.get(room) || {}).userShare
        const took = m.mk ? keep(room, m.mk) : keepSplit(room, { userShare: m.userShare, commit: m.commit || '' })
        publishPresence()
        if (took === false) return !!had && !isSealedAppRoom(room)
        for (let i = 0; i < 40 && !onDisk.has(name); i++) await new Promise((r) => setTimeout(r, 50))
        return onDisk.has(name)
      }).then((result) => self.postMessage({ id, result }), () => self.postMessage({ id, result: false }))
      return
    }
    case 'postBody': { // the hosted app's vault: a request its page built, the sign-in filled in (vault-loader signedPost)
      const { id } = m
      Promise.resolve().then(() => { if (!client) throw new Error('l1-worker: postBody before open'); return client.postBody(m.body) })
        .then((result) => self.postMessage({ id, result }), (e) => self.postMessage({ id, error: String((e && e.message) || e) }))
      return
    }
    case 'keyOpens': {               // {id, room, mk} → true | false | 'stale' | null: does this key open that Space? NOT kept — the hosted app's vault asks before it takes an invitation's key (vault-loader inviteKeyOpens)
      const { id, room } = m
      Promise.resolve(m.mk || wholeKeyOf(room, m.userShare)).then((mk) => (typeof mk === 'string' && mk ? keyOpensRoom(client, room, mk) : mk === null ? null : false)).then((result) => self.postMessage({ id, result }), () => self.postMessage({ id, result: null }))
      return
    }
    case 'create': {                 // {id, cfg, base} → mint a Space HERE (vault-core.js, docs/sdk-vault-mode.md): its key is born in
      // this worker and kept here; the reply carries the room and its share link (the vault keeps the link — it is the
      // key — and hands its page only the room id). The client must be open (endpoint/app) first.
      try {
        if (!client) throw new Error('l1-worker: create before open')
        // a SPLIT room is made through the builder's app-half function on this worker's own origin (the same one resolveMk asks)
        if (isSealedAppRoom(m.cfg?.room)) throw Error('Open the private room link to create it')
        const via = m.split ? async (body) => { const x = await fetch(APPSHARE_URL, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await x.json().catch(() => ({})); return { ...(j && typeof j === 'object' ? j : {}), status: x.status } } : null
        if (m.delAsk) delAsking++
        let r
        try { r = await client.create(m.cfg || {}, { base: m.base || undefined, ...(m.enclave ? { enclave: true } : {}), ...(m.split ? { split: true, via } : {}) }) } finally { if (m.delAsk) delAsking-- }
        if (!r || !r.room || !r.mk) throw new Error('create: ' + String((r && (r.error || r.status)) || 'no room'))
        if (m.split) { if (!r.userShare) throw new Error('create: the app-half function gave no share'); keepSplit(r.room, { userShare: r.userShare, commit: r.commit || '' }) }
        keep(r.room, r.mk); publishPresence()
        const link0 = (r.links && r.links[0]) || null
        // a split room's link is the user's HALF (#us=…&spc=…), never the key; a confidential room's sealed config (ciphertext) rides back for the enclave's own copy
        const link = m.split && link0 ? String(link0).split('#')[0] + '#us=' + encodeURIComponent(r.userShare) + (r.commit ? '&spc=' + encodeURIComponent(r.commit) : '') : link0
        self.postMessage({ id: m.id, result: { room: r.room, link, ...(r.enclaveCreated === true ? { enclaveCreated: true } : {}), commit: r.commit || null, ...(r.configSealed ? { configSealed: r.configSealed } : {}), ...(m.returnMk ? { mk: r.mk } : {}) } }) // returnMk: the vault's own move needs the new key for its notice
      } catch (err) { self.postMessage({ id: m.id, error: String((err && err.message) || err) }) }
      return
    }
    case 'forget': {                 // {room} → DROP the key. AWAITS the idb deletes before replying: the caller holds
      // navigation until it resolves, and a dedicated worker dies with its page — a fire-and-forget delete could be
      // cut off mid-write, leaving the key in idb for the next worker to reload.
      try {
        await keysReady
        if (m.room) await forget(m.room)
        if (m.id != null) self.postMessage({ id: m.id, result: true })
      } catch (error) {
        if (m.id != null) self.postMessage({ id: m.id, error: String(error?.message || error) })
      } finally { publishPresence() }
      return
    }
    case 'setPushAcct': {            // {room} = the account's INDEX room → derive the account push secret from ITS key, here,
      // where the key lives (the page holds only the room id). Turns and subscriptions then carry the account tag, so the
      // server skips the poster's OTHER devices too (spaceClient pushAcctField).
      // {secret}: the secret itself (a one-way derivation, never a key), from a page that holds the index key on its own thread —
      // the builders' vault (vault-core.js; sync sweep 11-16 #14). '' clears it (signed out).
      try {
        if (typeof m.secret === 'string') { pushAcctRoom = ''; if (m.secret === '' || /^[A-Za-z0-9_-]{43}$/.test(m.secret)) setPushAcct(m.secret) }
        else { const mk = m.room ? (mks.get(m.room) || await resolveMk(m.room)) : ''; pushAcctRoom = m.room && !mk ? String(m.room) : ''; setPushAcct(await pushAcctSecretOf(mk || '')) } // no key yet: kept for when it comes
      } catch { /* */ }
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'prefetchIdentity': {      // {token} → this worker's client fetches the sign-in's hints now (option B; sweep 11-06 #9)
      try { if (client && typeof client.prefetchIdentity === 'function') await client.prefetchIdentity(String(m.token || '')) } catch { /* */ }
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'setPushSelf': {            // {endpoint} → set THIS worker's spaceClient pushSelf. Turns are composed + POSTed
      // HERE (the worker's own spaceClient instance), so the main-thread setPushSelf never reached the POST — the turn
      // went out with no endpoint and the server fell back to the coarse author-NAME rule, skipping every device sharing
      // the sender's name. With the endpoint, the server skips only THIS device (mode=endpoint) and tickles the others.
      try { setPushSelf(m.endpoint || '') } catch { /* */ }
      // A stream opened before the endpoint arrived carries no viewing tag: reopen it with one (the server then skips this
      // device's tickle for the room on screen). Same room, same key; only the socket's name changes.
      for (const [room, h] of streams) {
        // …and only a stream still HELD after the wait: a final streamClose meanwhile stopped it and dropped it from `streams`, and a
        // socket reopened for it would stay tagged "viewing" with no holder, silencing this device's notices for a room it left (side
        // sweep: room-worker-pending-stream-open-outlives-close)
        try { const tag = await viewingTag(room); if (streams.get(room) !== h) continue; if (tag && tag !== h.tag && h.mk) { h.s?.stop(); h.s = openStreamHere(room, h.mk, h.grants || null, tag); h.tag = tag } } catch { /* the old socket stays */ }
      }
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'serveKeyPort': {           // {room} + a transferred MessagePort → send this room's mk DOWN the port so a SIBLING
      // realm's worker (a same-origin docked lane panel) can adopt it WITHOUT the key ever crossing either main thread.
      // Fire-and-forget: no RPC reply — the port carries the answer ({mk:null} if we don't hold it → the caller falls back).
      const sp = e.ports && e.ports[0]
      if (sp && isSealedAppRoom(m.room)) { sp.postMessage({ room: m.room, mk: null }); return }
      if (sp && m.room) { try { const mk = mks.get(m.room) || await resolveMk(m.room); sp.postMessage({ room: m.room, mk: mk || null }) } catch { try { sp.postMessage({ room: m.room, mk: null }) } catch { /* */ } } }
      return
    }
    case 'adoptKeyPort': {           // {id, room} + a transferred MessagePort → RECEIVE this room's mk over the port (sent by a
      // sibling realm's worker) and store it in the key map. The main thread only relayed an opaque port; the key never
      // touches L2. Reply {ok} on the RPC channel once stored (false on a null answer / timeout) so the caller can fall back.
      const { id: aid, room: aroom } = m; const ap = e.ports && e.ports[0]
      if (!ap || !aroom) { if (aid != null) self.postMessage({ id: aid, result: { ok: false } }); return }
      let settled = false
      const settle = (ok) => { if (settled) return; settled = true; try { ap.close() } catch { /* */ } if (aid != null) self.postMessage({ id: aid, result: { ok } }) }
      ap.onmessage = (ev) => { const d = (ev && ev.data) || {}; if (d.mk && d.room === aroom) { keep(aroom, d.mk); publishPresence(); settle(true) } else settle(false) }
      setTimeout(() => settle(false), m.timeoutMs > 0 ? m.timeoutMs : 8000) // the SERVING side may need a live appshare fetch to reconstruct a split mk (resolveMk) — 1.5s lost that race on cellular and read as 'parent:no'
      return
    }
    case 'tapCarried': { if (typeof m.room === 'string' && m.rec && typeof m.rec === 'object') tapCarried.set(m.room, { rec: m.rec, at: Date.now() }); return }
    // THE ENCLAVE'S BUSY GATE IN THIS WORKER (sync sweep 2026-12-19, open since 12-17): the gate is this module's state (spaceClient.js),
    // and the confidential reads run HERE — the page turning its own gate on held nothing. The page says it (l1.busyGate): on, and the
    // Space on screen, whose reads are never held. Without the message (the SDK, a builder's vault) the gate stays off, as before.
    case 'busyGate': { setEnclaveBusyGate(!!m.on); setForegroundRoom(typeof m.room === 'string' ? m.room : ''); if (m.id != null) self.postMessage({ id: m.id, result: true }); return }
    case 'wakeup': { prefetchLookUntil = Date.now() + 8000; return } // the page came to the foreground (vault-loader.js / space.js onVisibility): look for a push-time prefetch on the polls that follow
    case 'ping': { self.postMessage({ t: 'pong', n: m.n | 0 }); return } // liveness heartbeat — the vault detects a RECLAIMED worker (iOS memory pressure) and recreates it; without this a dead handle ate every message silently and rooms stopped opening
    case 'rememberSplit': {          // {room, userShare, commit} → hold the user's HALF here (the confined split store); mk reconstructs on demand via resolveMk. The main thread never keeps the userShare in a live variable.
      keysReady.then(() => { if (m.room && m.userShare) { keepSplit(m.room, { userShare: m.userShare, commit: m.commit || '' }, m.ep); publishPresence() } if (m.id != null) self.postMessage({ id: m.id, result: true }) }) // after the boot scan, as `remember`
      return
    }
    case 'rememberId': {             // {room, identity} → hold the room's SIGNING IDENTITY here (the confined identity store). The turn op signs with it; the private signing key never crosses back to the app. Seeded by the vault at create/join and from the account backup. NB the identity travels as `identity` (not `id` — `id` is the RPC sequence field).
      if (m.room && m.identity && m.identity.sign && m.identity.sign.priv) ids.set(m.room, m.identity)
      if (m.id != null) self.postMessage({ id: m.id, result: true })
      return
    }
    case 'openPrivatePhoneRoom': {
      // The vault starts this operation after the native owner explicitly opens the private link.
      try {
        const room = m.room
        if (!isSealedAppRoom(room) || !client) throw Error('Private room unavailable')
        await keysReady
        if (!navigator.locks) throw Error('Durable room storage is unavailable')
        await navigator.locks.request('witbitz-private-room-creation', async () => {
          const epoch = storageEpoch, key = sealKey
          const check = () => {
            if (storageWiped || storageEpoch !== epoch || sealKey !== key || (protectedAtRest && !key))
              throw Error('Unlock this device to open the private room')
          }
          check()
          await idb.requireLocalDisk()
          const name = 'us:' + room
          const read = async () => {
            const stored = await idb.getStrict(name)
            check()
            return isSealed(stored) ? openSealed(key, stored) : stored
          }
          const save = async share => {
            const stored = await sealIf(key, share)
            check()
            await idb.set(name, stored)
            const confirmed = await read()
            if (confirmed?.userShare !== share.userShare || confirmed.commit !== share.commit)
              throw Error('The private room share could not be saved')
            check()
            splits.set(room, confirmed)
            return confirmed
          }
          let share = await read()
          if (!share && m.create !== true) throw Error('This device needs its room share')
          const fresh = !share
          if (fresh) share = await save({ userShare: newKey(), commit: null })
          if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(share.userShare)) throw Error('Invalid private room share')
          // A previous create may have committed before the phone received its reply.
          // Every retry uses the same durable user half. Only the authenticated tenant can supply its partner.
          const recover = async () => {
            const released = await phoneRoom(room, null)
            check()
            const mk = combineShares(share.userShare, released.appShare)
            if (!mk || await commitMk(mk) !== released.commit || (share.commit && released.commit !== share.commit))
              throw Error('Private room key commitment mismatch')
            if (!share.commit) share = await save({ userShare: share.userShare, commit: released.commit })
            return mk
          }
          let mk
          if (!fresh) {
            try { mk = await recover() }
            catch (e) { if (share.commit || !m.create) throw e }
          }
          if (!mk) {
            check()
            if (!m.create || typeof m.email !== 'string') throw Error('Private room unavailable')
            await client.create({ room, keyModel: { k: 1, n: 1 }, requireApp: 'app', admission: 'email',
              owners: { emails: [m.email] }, allow: { emails: [m.email] } },
              { split: true, enclave: true, reservedUserShare: share.userShare })
            mk = await recover()
          }
          if (!await client.reopenSealedInvite({ room, mk, gate: 'email' })) throw Error('Private room could not be reopened')
          check()
          splits.set(room, share)
        })
        publishPresence()
        self.postMessage({ id: m.id, result: { opened: true } })
      } catch (e) { self.postMessage({ id: m.id, error: String(e.message || e) }) }
      return
    }
    case 'ensureMk': {               // {id, room} → reconstruct the room's mk HERE (fetch appShare ⊕ combine, commit-checked) + cache it; return only a BOOLEAN availability. mk never crosses back to the main thread — this is the split-room OPEN check without de-confining the key.
      const { id, room } = m
      try { const mk = await resolveMk(room); self.postMessage({ id, result: { ok: !!mk } }) }
      catch (err) { self.postMessage({ id, error: 'ensureMk: ' + String((err && err.message) || err) }) }
      return
    }
    case 'inviteLink': {             // {id, room, base, suffix} → the invite link, with the split key fragment (#us=…&spc=…) INJECTED here from the confined store. Main thread supplies only the non-secret base/suffix; it never sees the userShare. null if we hold no split for the room.
      const { id, room, base, suffix } = m
      try {
        const sp = splits.get(room), held = !(sp && sp.userShare) && m.plain === true && typeof mks.get(room) === 'string' ? mks.get(room) : '' // plain: a non-split room whose key only this worker holds (a protected device)
        const link = (sp && sp.userShare)
          ? (base + '#us=' + encodeURIComponent(sp.userShare) + (sp.commit ? '&spc=' + encodeURIComponent(sp.commit) : '') + (suffix || ''))
          : held ? base + '#mk=' + held + (suffix || '') : null
        self.postMessage({ id, result: { link } })
      } catch (err) { self.postMessage({ id, error: 'inviteLink: ' + String((err && err.message) || err) }) }
      return
    }
    case 'initPushDirect': {
      if (!memoryOnlyVisit) await idb.initPushDirect().catch(() => {}) // absent permission already makes push fail closed; a memory-only visit writes nothing
      // A PAGE OPENS WITH HIDE MY IP OFF. What this worker relays beyond the stored choice came from a page making sure (`kind: 'assert'`)
      // — one still open from before the person switched it off, or a failed read when this worker started — and it stays only while
      // the choice says so: the stored choice read now, no choice being written. A failed read changes nothing. The answer tells the
      // page whether everything still goes through the relay (hideIp.js then turns the switch on: the page sets the relay up and shows it).
      await privacyReady
      if (!memoryOnlyVisit && ohttpRequired() && !choosing) {
        let direct; try { direct = await idb.getRawStrict('pushDirectAllowed') } catch { direct = undefined }
        if (direct === true && !choosing) setWorkerRelay(false)
      }
      if (m.id != null) self.postMessage({ id: m.id, result: { relay: ohttpRequired() } })
      return
    }
    case 'privacyPref': {
      // `kind: 'assert'` — a page making sure this worker relays (l1.js confirmPrivateWorker): held in memory, never kept as the choice.
      // A choice (`kind: 'choice'`, or no kind from an older page, as before) is kept, and a later choice wins.
      const keepIt = m.kind !== 'assert'
      try {
        const choice = keepIt ? ++privacyChange : privacyChange
        if (m.on) setWorkerRelay(true)
        if (keepIt && !memoryOnlyVisit) { choosing++; try { await idb.setRawStrict('pushDirectAllowed', !m.on) } finally { choosing-- } } // a memory-only visit keeps the choice in this worker's relay setting alone
        if (!m.on && choice === privacyChange) setWorkerRelay(false)
        self.postMessage({ id: m.id, result: m.transition ? 'sealed-room-relay-v2' : 'sealed-room-relay-v1' })
      } catch { self.postMessage({ id: m.id, error: 'Could not save the push privacy setting' }) }
      return
    }
    case 'open': {                   // capture the room's mk here; (re)create the client bound to this realm
      try {
        if (m.hideIp) setWorkerRelay(true)
        if (m.room && m.mk) keep(m.room, m.mk)
        // ONE CLIENT PER REALM (sync sweep 2026-11-07 #6): a room open in the SAME realm (endpoint · app · tenant) keeps the client
        // it has — what it learned (option B's prefetched `idextras` hints, gated/verified rooms, older key chains) is the
        // sign-in's and the rooms', not this open's. A new client on every open threw the hints away, so the first sealed request
        // after each open fetched them inline — the timing option B rules out. Every other option reads this worker's state live.
        const realm = JSON.stringify([m.endpoint || '/space', m.app || '', m.tenant || ''])
        if (client && clientRealm === realm) { publishPresence(); self.postMessage({ id: m.id, result: true }); return }
        clientRealm = '' // set again only once the new client is made
        client = makeSpaceClient({
          sealedAccount: true,
          sealedAppRequest: packet => phoneRoom(packet.room, packet),
          endpoint: m.endpoint || '/space',
          app: m.app,
          ...(m.tenant ? { tenant: m.tenant } : {}), // a builder's vault (vault-core.js): the Spaces it creates are its tenant's
          auth,
          mkPub: (r) => (encRooms.has(r) ? (() => { const e = encKeys[roomRegion(r)] || (roomRegion(r) === DEFAULT_REGION ? { key: encKey, attested: encAttested } : {}); return gatedKey({ key: e.key || null, trusted: encTrusted, attested: e.attested || null, platform: e.attested && e.attested.platform, room: r }) })() : null), // r's OWN region's key; another region's is never borrowed // trusted undefined until the account's list is known → the gate refuses
          enclave: (r) => encRooms.has(r),
          gated: (r) => encGated.has(r),
          // a read refused because it went without its key: the trail says so, with whether the page had named the room verified (2026-12-04)
          onKeyFreeRefused: (r, w) => { try { self.postMessage({ t: 'note', line: 'read refused without its key: ' + String(r).slice(0, 10) + ' (' + (w && w.reason) + ') · ' + (w && w.enclave ? 'confidential' : 'standard') + ' · on the verified list: ' + (encGated.has(r) ? 'yes' : 'no') }) } catch { /* only a trail line */ } },
          envelope: (r) => { if (!encRooms.has(r)) return false; const e = encKeys[roomRegion(r)] || (roomRegion(r) === DEFAULT_REGION ? { attested: encAttested } : {}); return opensEnvelopes(e.attested) }, // the sealed request envelope (reqEnvelope.js): this room's live enclave opens it
          identity: (r) => { if (!encRooms.has(r)) return false; const e = encKeys[roomRegion(r)] || (roomRegion(r) === DEFAULT_REGION ? { attested: encAttested } : {}); return sealsIdentity(e.attested) }, // option B: it takes the sign-in from inside
          // A Spaces ACCOUNT's turn token (accountBilling.js) — asked of the page through the auth channel under a reserved
          // name, only when an op can spend. No answer / no session ⇒ '' ⇒ the turn bills as before.
          userToken: async () => { const v = await auth('#account-billing'); return (v && typeof v.userToken === 'string') ? v.userToken : '' },
          // A builder's VAULT (vault-core.js) with an account backup: a create carries the deletion commitment, which only the
          // vault can make (it holds the erase key — sdkErase.js). Asked only while a create that said `delAsk` runs.
          delCommit: (r) => (delAsking > 0 ? askDel(r) : Promise.resolve(null)), // a promise either way: spaceClient .catch()es it
          // THE ROOM PASS (docs/device-gate-design.md): the page holds it (roomPassWiring.js) — asked under the reserved name
          // '#room-pass' with this request's op, room and sign-in (its email and key, never the token); {} = none (off)
          accountRoomAccess: makeAccountRoomAccess({ issueRoom: (room, pub, kind) => auth(ACCOUNT_ROOM_ASK + JSON.stringify({ room, pub, kind })) }),
          roomPass: {
            fieldsFor: async (body, o) => { const si = signInOf(body); if (!si) return {}; const v = await auth('#room-pass:' + JSON.stringify({ op: body.op, room: body.room, email: si.email, spk: si.spk, ...(o && Number.isFinite(o.ts) ? { ts: o.ts } : {}) })); return v && v.pass && v.psig ? { pass: v.pass, psig: v.psig } : {} }, // ts: this realm's sealNow — the server's clock as learned here
            renew: async (body) => { const si = signInOf(body); if (si) return auth('#room-pass:' + JSON.stringify({ renew: true, email: si.email })) },
          },
          // A SIGN-IN THAT NAMES NO APP (docs/device-gate-design.md § 12.1, `pass: app_unnamed`): renewed by whoever holds it — the
          // page, or the vault for an identity it seeded here — and, when it is one held here, kept here renewed too
          renewSignIn: async (body) => {
            const room = body && body.room
            if (!room || !signInOf(body)) return null
            const v = await auth(SIGNIN_RENEW_AUTH + ':' + room)
            if (v?.retryable) return { retryable: true }
            if (!v || typeof v.idToken !== 'string' || !v.spk) return null
            const id = ids.get(room)
            if (id && id.sign && JSON.stringify(id.sign.pub) === JSON.stringify(v.spk)) ids.set(room, { ...id, googleIdToken: v.idToken })
            return { idToken: v.idToken, spk: v.spk }
          },
        })
        clientRealm = realm
        publishPresence()
        self.postMessage({ id: m.id, result: true })
      } catch (err) {
        self.postMessage({ id: m.id, error: 'open: ' + String((err && err.message) || err) })
      }
      return
    }
    case 'acctSeal':                 // {obj} → a doc sealed under the ACCOUNT key (the server never holds it) · null without the key
    case 'acctOpen': {               // {doc} → its object · null when it will not open here
      ;(async () => {
        try {
          if (!acctKey) return self.postMessage({ id: m.id, result: null })
          const result = m.t === 'acctSeal' ? await sealDoc(acctKey, m.obj) : (isSealedDoc(m.doc) ? await openDoc(acctKey, m.doc) : null)
          self.postMessage({ id: m.id, result })
        } catch { self.postMessage({ id: m.id, result: null }) }
      })()
      return
    }
    case 'acctKey': {                // the account-store key (accountSeal.appStoreKey) — from the page's backup master, or the hosting vault's
      acctKey = m.key || null
      oldAcctKeys = Array.isArray(m.old) ? m.old.filter(Boolean) : []
      if (m.id != null) self.postMessage({ id: m.id, result: { ok: !!acctKey } })
      return
    }
    case 'indexRead': {              // Atlas: read an index doc, ABSORB room→mk pointers into the key store, return KEYLESS
      const { id, indexRoom, indexMk, name } = m
      const readGen = lockGen // ⛔ a relock while this read waits: its answer absorbs no key (sync sweep 2026-12-12; below)
      // ⛔ keyless: the caller does not own this worker — the hosted app frame, through its vault (§HOIST; the vault
      // sets it on every relayed read of a frame that says so). It gets NO key back: no mkeys mirror, only which rooms are split
      // (`splits`: room → its commit, which is not secret — roomState isSplitRoom reads it) (the owner, 2026-11-13; docs/sdk-convergence.md)
      const keylessAsk = !!m.keyless
      try {
        if (!client) throw new Error('l1-worker: indexRead before open')
        await keysReady // so hasMk/presence reflect the FULL map right after an absorb (a half-loaded map reads as "no key")
        if (readGen !== lockGen) { self.postMessage({ id, result: { status: 0, state: null } }); return }
        if (indexMk && !mks.get(indexRoom)) { keep(indexRoom, indexMk); publishPresence() } // the app passes the index ROOM's key so we can open the doc even when it was adopted from a backup
        const r = await acct.get(indexRoom, mks.get(indexRoom) || indexMk, name, { plainOpen: unzipDoc }) // SEALED on the device (accountStores.js); the plain doc read through until it moves
        if (!(r && r.status === 200 && r.state)) { self.postMessage({ id, result: { status: (r && r.status) || 0, state: null, ...(r && Number.isInteger(r.v) ? { v: r.v } : {}) } }); return } // v even for an EMPTY doc: the first sealing write is pinned to it (side sweep: index2-version-lost-during-key-transition)
        // ⛔ THE DEVICE RELOCKED WHILE THE READ WAITED (sync sweep 2026-12-12, from 12-11 P8): `relock` emptied the key store; absorbing this
        //   doc now would put every room key and split share back into a locked worker. The answer is "unreadable"; the unlock reads again.
        if (readGen !== lockGen) { self.postMessage({ id, result: { status: 0, state: null } }); return }
        let st = r.state
        // ⛔ A PAUSED DEVICE READS ITS SIGN-OUTS ONLY (sync sweep 2026-12-11 #16): the paused sync read the whole index here, which
        //   absorbed every room key and split share into this store BEFORE the caller saw it was paused. `signoutsOnly`: the doc is
        //   opened, its sign-outs are answered, and nothing of it is kept.
        if (m.signoutsOnly) { self.postMessage({ id, result: { status: 200, state: { signouts: st && typeof st === 'object' ? st.signouts : undefined, devices: st && typeof st === 'object' ? st.devices : undefined }, ...(Number.isInteger(r.v) ? { v: r.v } : {}) } }); return } // + the device list and the version: a paused device's own sign-out push writes over them (roomSync.js pushSignoutsOnly)
        const mirror = {} // → the main thread's localStorage cache (see below); `rooms` itself stays KEYLESS as before
        const splitRooms = {} // room → commit: which listed rooms are split, with no share (what a keyless caller is told)
        if (name === 'index' && st && typeof st === 'object' && st.rooms && typeof st.rooms === 'object') { // the list alone names keys: any other document with `rooms` in it is not one
          const keyless = {}; let replaced = 0 // held split shares the doc's copy differs from (see keepSplit / splitAlts)
          for (const rm of Object.keys(st.rooms)) { const e = st.rooms[rm] || {}; if (e.deleted) { goneRooms.add(rm); const { mk: _dmk, ep: _dep, split: _ds, userShare: _du, commit: _dc, ...rest } = e; keyless[rm] = rest; continue } /* a DELETED Space's key is never taken back (2026-11-12: it returned on every sync and the delete ran again) */ if (e.split && e.userShare) { const held = splits.get(rm); if (keepSplit(rm, { userShare: e.userShare, commit: e.commit || '' }, e.ep) !== false) { if (held && held.userShare !== e.userShare) replaced++; mirror[rm] = { split: true, userShare: e.userShare, commit: e.commit || '' } } splitRooms[rm] = String(((splits.get(rm) || {}).commit) || e.commit || ''); const { split: _s, userShare: _u, commit: _c, ep: _sep, ...rest } = e; keyless[rm] = rest } else { if (e.mk && (mks.get(rm) === e.mk || (Number(e.ep) || 0) >= (eps.get(rm) || 0))) { keep(rm, e.mk, e.ep); mirror[rm] = { mk: e.mk } } const { mk, ep: _ep, ...rest } = e; keyless[rm] = rest } } // ABSORB — never a key OLDER than the one held (noteEp) → strip the key (mk, or a split room's userShare+commit)
          publishPresence()
          { const all = Object.keys(st.rooms); const bare = all.filter((rm) => { const e = st.rooms[rm] || {}; return !e.deleted && !(e.split && e.userShare) && !e.mk && !mks.has(rm) && !splits.has(rm) }); self.postMessage({ t: 'note', line: 'index read: ' + all.length + ' rooms · ' + (all.length - bare.length) + ' with a key here · ' + (bare.length ? 'NO KEY for ' + bare.map((rm) => rm.slice(0, 10)).join(' ') : 'none keyless') + (replaced ? ' · ' + replaced + ' held share(s) differ from the index copy' : '') }) } // the trail says which listed rooms this device cannot open — a fresh device's rooms read 401/422 for a day and nothing said why (2026-10-03)
          st = { ...st, rooms: keyless }
        }
        // ⚑ MIRROR the absorbed keys back to the main thread so it can cache them in localStorage, exactly as a room you
        // CREATE or JOIN here already does (space.js rememberMk writes both stores). Without this, an index-synced room's
        // key lived ONLY in the worker: the open path's synchronous first check missed it and every open had to round-trip
        // the worker (~600ms) while every other room opened instantly — the same key, two storage paths, two speeds.
        // This is a deliberate step AWAY from mk-confinement, chosen knowingly: the device already holds every
        // create/join key in localStorage, so confining only index-synced keys bought no real protection while costing
        // consistency. Real confinement means moving ALL keys into the worker (l1 `evictmk` / confineExistingLaneKeys),
        // not leaving one arrival path out.
        // ⛔ …but NEVER to a keyless caller (above): in the hosted app this answer crossed into the app frame and carried every
        // room key and split share of the account on every index sync. It gets `splits` alone.
        if (name === 'index' && st && typeof st === 'object') {
          for (const field of ['pipesRoom', 'msgsRoom']) {
            const ptr = st[field]
            if (!ptr?.room) continue
            if (ptr.mk) keep(ptr.room, ptr.mk)
            if (keylessAsk) st = { ...st, [field]: { room: ptr.room } }
          }
          publishPresence()
        }
        self.postMessage({ id, result: { status: 200, state: st, splits: splitRooms, ...(keylessAsk ? {} : { mkeys: mirror }), ...(Number.isInteger(r.v) ? { v: r.v } : {}) } }) // v: the version a write names (accountStores put ifV)
      } catch (err) { self.postMessage({ id, error: 'indexRead: ' + String((err && err.message) || err) }) }
      return
    }
    case 'indexWrite': {             // Atlas: build the index doc INJECTING each room's mk from the key store; gzip if large
      const { id, indexRoom, indexMk, name, patch, summary, by, ifV } = m
      const writeGen = lockGen // ⛔ a relock while its read of the doc waits: nothing absorbed, nothing written (sync sweep 2026-12-13 #2)
      try {
        if (!client) throw new Error('l1-worker: indexWrite before open')
        await keysReady // NEVER write the index from a half-loaded key map — an empty `mks` would strip every room's key (below)
        if (indexMk && !mks.get(indexRoom)) { keep(indexRoom, indexMk); publishPresence() } // index ROOM key passed by the app (adopted-from-backup case)
        let p = { ...(patch || {}) }
        // ⛔ A SIGN-OUT-ONLY WRITE (sync sweep 2026-12-12 #11): a PAUSED device signing another out changes the device list and the sign-outs
        //   and nothing else — the document as the account has it, every room and key untouched and none absorbed here.
        if (m.signoutsOnly) {
          const rr = await acct.get(indexRoom, mks.get(indexRoom) || indexMk, name, { plainOpen: unzipDoc, notePlain: false })
          if (!(rr && rr.status === 200 && rr.state && typeof rr.state === 'object')) { self.postMessage({ id, result: { status: (rr && rr.status) || 0 } }); return }
          const only = { ...rr.state, ...(p.devices ? { devices: p.devices } : {}), ...(p.signouts ? { signouts: p.signouts } : {}), at: p.at }
          const r = await acct.put(indexRoom, mks.get(indexRoom) || indexMk, name, only, summary, by, { ifV: Number.isInteger(ifV) ? ifV : (Number.isInteger(rr.v) ? rr.v : undefined) })
          self.postMessage({ id, result: { status: (r && r.status) || 0, bytes: _jsonBytes(only), z: true, ...(r && r.error ? { error: r.error } : {}) } })
          return
        }
        let previousIndex
        if (p.rooms && typeof p.rooms === 'object') {
          // PRESERVE keys we don't hold. The patch arrives KEYLESS (indexRead strips keys before handing it up), so a room
          // whose key is missing from THIS worker used to be dropped outright — silently deleting that key from the shared
          // doc for every device, with no way back. Read the CURRENT doc first and carry its key material over verbatim
          // (and absorb it, self-healing this worker). Only a room whose key exists NOWHERE is dropped, as before.
          let cur = {}
          try {
            let s = null; const rr = await acct.get(indexRoom, mks.get(indexRoom) || indexMk, name, { plainOpen: unzipDoc, notePlain: false }) // for the keys only: the cleanup still empties over the app's read (accountStores.js)
            if (rr && rr.status === 200 && rr.state) s = rr.state
            previousIndex = s
            if (s && s.rooms && typeof s.rooms === 'object') cur = s.rooms
          } catch { /* read failed → fall back to inject-what-we-hold (the pre-existing behaviour) */ }
          // ⛔ THE DEVICE RELOCKED WHILE THAT READ WAITED (sync sweep 2026-12-13 #2, as indexRead and pipesRead): the keys carried over below
          //   would go back into the emptied store. Not written (status 0); the unlock's next sync writes it.
          if (writeGen !== lockGen) { self.postMessage({ id, result: { status: 0 } }); return }
          const rooms = {}
          for (const rm of Object.keys(p.rooms)) {
            const e = p.rooms[rm] || {}
            if (e.deleted) { const { mk: _dmk, ep: _dep, split: _ds, userShare: _du, commit: _dc, ...rest } = e; rooms[rm] = rest; continue } // a deleted Space's entry carries no key (2026-11-12): the doc stops handing it back
            if (splits.has(rm)) { const sp = splits.get(rm); rooms[rm] = { ...e, split: true, userShare: sp.userShare, ...(sp.commit ? { commit: sp.commit } : {}), ...(eps.get(rm) ? { ep: eps.get(rm) } : {}) }; continue }
            const mk = mks.get(rm)
            if (mk) { rooms[rm] = { ...e, mk, ...(eps.get(rm) ? { ep: eps.get(rm) } : {}) }; continue } // + the key's epoch (noteEp)
            const prev = cur[rm] // we hold no key — keep whatever the doc already carries, and absorb it
            if (prev && prev.split && prev.userShare) { keepSplit(rm, { userShare: prev.userShare, commit: prev.commit || '' }, prev.ep); rooms[rm] = { ...e, split: true, userShare: prev.userShare, ...(prev.commit ? { commit: prev.commit } : {}), ...(prev.ep ? { ep: prev.ep } : {}) }; continue }
            if (prev && prev.mk) { keep(rm, prev.mk, prev.ep); rooms[rm] = { ...e, mk: prev.mk, ...(prev.ep ? { ep: prev.ep } : {}) }; continue }
            // no key here and none in the doc → drop (unchanged)
          }
          p.rooms = rooms
          publishPresence()
        }
        // ⛔ SEALED on the device — the doc carries every room key (accountStores.js); without the account key nothing is written
        if (name === 'index') for (const field of ['pipesRoom', 'msgsRoom']) {
          let ptr = p[field]
          if (ptr && ptr.saved) { // the hosted app's page named a room its vault does not hold as the account's (vaultRelayGate.js): only as the document has it
            if (previousIndex === undefined) { const rr = await acct.get(indexRoom, mks.get(indexRoom) || indexMk, name, { plainOpen: unzipDoc, notePlain: false }); if (!(rr && rr.status === 200)) { self.postMessage({ id, result: { status: (rr && rr.status) || 0 } }); return } previousIndex = rr.state || null }
            if (previousIndex?.[field]?.room) p[field] = ptr = previousIndex[field]; else { delete p[field]; continue }
          }
          if (!ptr?.room || ptr.mk) continue
          const saved = previousIndex?.[field]
          const mk = (saved?.room === ptr.room && saved.mk) || mks.get(ptr.room)
          if (!mk) throw new Error('The account room key is unavailable. Retry sync.')
          p[field] = { room: ptr.room, mk }
        }
        const r = await acct.put(indexRoom, mks.get(indexRoom) || indexMk, name, p, summary, by, { ifV }) // ifV: only over the version the app merged
        self.postMessage({ id, result: { status: (r && r.status) || 0, bytes: _jsonBytes(p), z: true, ...(r && r.error ? { error: r.error } : {}) } })
      } catch (err) { self.postMessage({ id, error: 'indexWrite: ' + String((err && err.message) || err) }) }
      return
    }
    case 'pipesRead': {              // Atlas pipes: read the pipes doc, ABSORB each pipe's shared+lane room→mk into the store, return KEYLESS
      const { id, pipesRoom, pipesMk, name } = m
      const readGen = lockGen // ⛔ a relock while this read waits: its answer absorbs no key (sync sweep 2026-12-13 #2 — as indexRead, above)
      try {
        if (!client) throw new Error('l1-worker: pipesRead before open')
        if (pipesMk && !mks.get(pipesRoom)) { keep(pipesRoom, pipesMk); publishPresence() }
        const r = await acct.get(pipesRoom, mks.get(pipesRoom) || pipesMk, name) // SEALED on the device (accountStores.js)
        // ⛔ THE DEVICE RELOCKED WHILE THE READ WAITED (sync sweep 2026-12-13 #2): the index read refused this since 12-12, the private-assistant
        //   registry did not — every lane's and linked Space's key went back into a hosted vault's freshly emptied store. Unreadable; the
        //   unlock reads again.
        if (readGen !== lockGen) { self.postMessage({ id, result: { status: 0, state: null } }); return }
        if (!(r && r.status === 200 && r.state)) { self.postMessage({ id, result: { status: (r && r.status) || 0, state: null, ...(r && Number.isInteger(r.v) ? { v: r.v } : {}) } }); return } // v even for an EMPTY doc: the first sealing write is pinned to it (side sweep: index2-version-lost-during-key-transition)
        let st = r.state
        if (st && typeof st === 'object' && st.pipes && typeof st.pipes === 'object') {
          const keyless = {}
          for (const s of Object.keys(st.pipes)) { const pp = st.pipes[s] || {}; const out = { ...pp }
            for (const [room, mk] of pipeKeysToKeep(pp, goneRooms)) keep(room, mk) // shared + lane, and a lane-to-lane row's two lanes (docs/spaces-linked-lanes.md) — never a deleted Space's (pipesAbsorb.js)
            for (const k of ['shared', 'lane', 'laneA', 'laneB']) { const ep = pp[k]; if (ep && ep.room) { const { mk, ...rest } = ep; out[k] = rest } }
            keyless[s] = out }
          publishPresence(); st = { ...st, pipes: keyless }
        }
        self.postMessage({ id, result: { status: 200, state: st, ...(Number.isInteger(r.v) ? { v: r.v } : {}) } }) // v: the version a write names (accountStores put ifV)
      } catch (err) { self.postMessage({ id, error: 'pipesRead: ' + String((err && err.message) || err) }) }
      return
    }
    case 'pipesWrite': {             // Atlas pipes: build the pipes doc INJECTING each pipe's shared+lane mk from the store
      const { id, pipesRoom, pipesMk, name, patch, summary, by, ifV } = m
      try {
        if (!client) throw new Error('l1-worker: pipesWrite before open')
        if (pipesMk && !mks.get(pipesRoom)) { keep(pipesRoom, pipesMk); publishPresence() }
        let pp = { ...(patch || {}) }
        if (pp.pipes && typeof pp.pipes === 'object') {
          const pipes = {}
          for (const s of Object.keys(pp.pipes)) { const e = pp.pipes[s] || {}; const out = { ...e }
            if (e.shared && e.shared.room) { const mk = mks.get(e.shared.room); out.shared = mk ? { ...e.shared, mk } : e.shared }
            if (e.lane && e.lane.room) { const mk = mks.get(e.lane.room); out.lane = mk ? { ...e.lane, mk } : e.lane }
            for (const k of ['laneA', 'laneB']) { const ep = e[k]; if (ep && ep.room) { const mk = mks.get(ep.room); out[k] = mk ? { ...ep, mk } : ep } } // lane-to-lane rows: both lanes' keys injected
            pipes[s] = out }
          pp.pipes = pipes
        }
        const r = await acct.put(pipesRoom, mks.get(pipesRoom) || pipesMk, name, pp, summary, by, { ifV }) // ⛔ sealed — the doc carries lane + shared keys
        self.postMessage({ id, result: { status: (r && r.status) || 0, ...(r && r.error ? { error: r.error } : {}) } })
      } catch (err) { self.postMessage({ id, error: 'pipesWrite: ' + String((err && err.message) || err) }) }
      return
    }
    case 'tempHold': {               // {ptr: {room, mk, sk}} → hold the temp index (its key memory-only, beside the others) → {ok, room}
      // From the hosted vault only in practice (its replay, its `index` answer, a frame's hand-over it relays after keeping the
      // pointer itself — vault-loader.js). No sk → refused: a list sealed under a key nobody keeps would be lost.
      const p = m.ptr || {}
      const holdGen = lockGen // ⛔ a relock between this ask and keysReady: the pointer (and its key) is not taken back in (sync sweep 2026-12-14 #3)
      keysReady.then(() => {
        const ok = holdGen === lockGen && isTempRoomId(p.room) && typeof p.mk === 'string' && !!p.mk && typeof p.sk === 'string' && TEMP_SK.test(p.sk)
        if (ok) { keep(p.room, p.mk); tempPtr = { room: p.room, sk: p.sk }; publishPresence() } // kept as an opened room's key is (the frame's copy lived in the vault's app store before); the vault re-hands the pointer to a new worker
        if (m.id != null) self.postMessage({ id: m.id, result: { ok, room: ok ? p.room : null } })
      })
      return
    }
    case 'tempList': {               // {do: 'read' | 'add' | 'remove', add?: {room, title, mk?, userShare?, commit?}, rooms?, by} → {status, room, rooms (KEYLESS)}
      // Every listed room's key is ABSORBED here (as an open of the room puts it here — its preview key too); the caller gets the
      // list without them (keylessTempList) and opens the rooms through this worker.
      const { id } = m
      const answer = (result) => self.postMessage({ id, result })
      // ⛔ A RELOCK WHILE THE LIST'S READ OR EDIT WAITS (sync sweep 2026-12-14 #3, as indexRead / pipesRead since 12-12 / 12-13): `relock`
      //   emptied the key store, and the late answer put every listed temporary Space's key or split share back into it. Past a relock
      //   it absorbs nothing and answers unreadable (an add/remove may have landed — both are idempotent; the unlock reads again).
      const listGen = lockGen
      ;(async () => {
        try {
          if (!client) throw new Error('l1-worker: tempList before open')
          await keysReady
          if (!tempPtr) return answer({ status: 0, error: 'no_pointer' })
          const p = tempPtr, pmk = mks.get(p.room) || await resolveMk(p.room).catch(() => null)
          if (!pmk) return answer({ status: 0, error: 'no_key', room: p.room })
          const absorb = (list) => { for (const e of list) { if (!e || !isTempRoomId(e.room)) continue; if (e.mk) keep(e.room, e.mk); else if (e.userShare) keepSplit(e.room, { userShare: e.userShare, commit: e.commit || '' }) } publishPresence() }
          let list = null
          if (m.do === 'read') {
            const r = await tempStore.get(p.room, pmk, 'rooms')
            if (!(r && r.status === 200)) return answer({ status: (r && r.status) || 0, room: p.room })
            list = r.state && Array.isArray(r.state.rooms) ? r.state.rooms : null // null: no list there — the caller keeps what it has
          } else if (m.do === 'add') {
            const a = m.add || {}, room = a.room
            if (!isTempRoomId(room)) return answer({ status: 0, error: 'not_temp', room: p.room })
            const sp = splits.get(room)
            const fresh = a.mk ? { mk: a.mk } : a.userShare ? { userShare: a.userShare, commit: a.commit || '' } : (sp && sp.userShare) ? { userShare: sp.userShare, commit: sp.commit || '' } : mks.get(room) ? { mk: mks.get(room) } : null // the caller's material, else what this worker holds
            list = await editTempList(tempStore, p.room, pmk, (all) => addToTempList(all, { room, title: typeof a.title === 'string' ? a.title.slice(0, 120) : '', fresh }), m.by)
            if (!list) return answer({ status: 0, room: p.room })
          } else if (m.do === 'remove') {
            const rooms = (Array.isArray(m.rooms) ? m.rooms : []).filter(isTempRoomId)
            list = await editTempList(tempStore, p.room, pmk, (all) => removeFromTempList(all, rooms), m.by)
            if (!list) return answer({ status: 0, room: p.room })
          } else throw new Error('tempList: unknown ' + String(m.do))
          if (listGen !== lockGen) return answer({ status: 0, room: p.room, rooms: null })
          if (list) absorb(list)
          answer({ status: 200, room: p.room, rooms: list ? keylessTempList(list) : null })
        } catch (err) { self.postMessage({ id, error: 'tempList: ' + String((err && err.message) || err) }) }
      })()
      return
    }
    case 'streamOpen': { await openHeldStream(m); return }
    // a frame that holds the room already, on a new page (vaultWorkerHost.workerStreams): the state again — or, when this worker
    // dropped that stream (no key for it yet when it was asked, or it failed to start), the stream itself: the host still counts it
    // as sent, so this ask was the only one that page would ever make, and its account streams stayed down (sync sweep 2026-12-08 #11)
    case 'streamState': { if (streams.has(m.room)) sayStreamState(m.room); else if (typeof m.room === 'string' && m.room) await openHeldStream({ room: m.room }); return }
    case 'streamClose': {
      const held = streams.get(m.room)
      if (held && --held.holders <= 0) { held.s?.stop(); streams.delete(m.room) }
      return
    }
    case 'op': {                     // {id, op, room, args} → client[op](room, mks[room], …args) → {id, result}
      const { id, op, room, args } = m
      const msgsIn = msgsSeen - 1
      const tIn = Date.now() // THE TAP'S STEPS, timed (2026-12-06): the prefetch note names each step's ms
      try {
        if (!client) throw new Error('l1-worker: op before open')
        try { await keysReady } catch { /* same cold-start race as resolveMk: never run an op against a half-loaded map */ }
        if (typeof client[op] !== 'function') throw new Error('l1-worker: unknown op ' + op)
        const aa = args || []
        // §ID-CONFINE: turn signature is (room, message, identity, opts). When the app sends NO identity (idconfine on),
        // sign with the identity CONFINED here (seeded by the vault) so the private signing key never leaves L1. A room we
        // hold no identity for stays unsigned (open/legacy), unchanged. Only substitutes when the arg is absent — an app
        // that still passes identity (flag off / email turn) is untouched.
        if ((op === 'turn' || op === 'edit' || op === 'retract') && (aa[1] == null) && ids.has(room)) aa[1] = ids.get(room) // edit / delete: signed by the same confined identity (spaceClient signChange)
        const index = routingIndex(op)
        if (index >= 0 && aa[index] && typeof aa[index] === 'object') {
          const route = { ...aa[index] }
          aa[index] = route
          if (route.bridgeRoom && !route.bridgeMk) {
            const key = mks.get(route.bridgeRoom) || await resolveMk(route.bridgeRoom)
            if (key) route.bridgeMk = key
          }
          if (op === 'turn' && Array.isArray(route.links)) {
            route.links = await Promise.all(route.links.map(async link => {
              if (!link?.room || link.mk) return link
              const key = mks.get(link.room) || await resolveMk(link.room).catch(() => null)
              return key ? { ...link, mk: key } : link
            }))
          }
        }
        const tMk0 = Date.now()
        // WHERE THE ROOM KEY CAME FROM, for the tap's note (the owner's iPhone app, 2026-12-06: 'room key 451' on every cold tap with
        // encrypted storage, 0 in the web app): held already, the device's sealed keys still being opened, or the app's half fetched
        const keyAt = mks.has(room) ? 'held' : splits.has(room) ? 'share only' : 'not held', lockAt = sealKey ? 'unlocked' : protectedAtRest ? 'locked, ' + parked.size + ' sealed waiting' : 'not protected', fetchesAt = appHalfFetches
        const mkHere = await resolveMk(room) // §9: reconstruct a split room's mk (fetch appShare + combine) on demand
        const tMkDone = Date.now()
        let result = null
        let pfNote = '' // what the prefetch lookup found, for the page's tap timeline ('' = not looked up)
        const afterTap = !!(aa[2] && typeof aa[2] === 'object' && aa[2].afterTap) // the page says this poll follows a notification tap
        // A TAPPED OPEN, BEFORE ANY READ (the owner, 2026-12-06: "why do you need the read if the message is in the notification? The
        // read should be if there is a gap"): `prefetchOnly` answers from the entry the push carried — decoded here with the room's key —
        // or says it has none (204). It never reaches the network, so a confidential room needs no enclave check for it; with no answer
        // (a gap, nothing carried) the page reads as before.
        const prefetchOnly = afterTap && !!aa[2].prefetchOnly
        // ★ A BACKGROUND READ NEVER TAKES THE CARRIED ENTRIES (the owner's iPhone, 2026-12-06, a tap with encrypted storage on: "none stored",
        //   3 s from the network, though the vault's worker had kept the push's entry 8 s before). The app's second page (the panel, another
        //   room) swept the unread counts at launch, read the tapped room from the SAME position, and its read used and deleted the entry
        //   while the tap's ask waited for the room key. The unread sweep says `background`: it reads the network, the entry stays for the view.
        const background = !!(aa[2] && typeof aa[2] === 'object' && aa[2].background)
        if ((op === 'poll' || op === 'pollSealed') && !background && mkHere && typeof client.decodeSealed === 'function' && (afterTap || Date.now() < prefetchLookUntil || prefetchFlag.has(room) || !prefetchChecked.has(room))) {
          // PREFETCHED AT PUSH TIME (prefetchPoll.js): the service worker fetched this room's new sealed entries when the
          // notification arrived. The first poll asking from that same position is answered from them at once, and the
          // network is still asked in the background — for freshness, and so the change inbox the first poll carries
          // is still registered with the server. Looked up on a room's FIRST poll in this worker's life (a cold start
          // after the tap) and whenever the service worker announced one (the worker was alive through the push).
          prefetchChecked.add(room); prefetchFlag.delete(room)
          // EVERY CANDIDATE, IN ORDER (sync sweep 2026-12-06: the hashed tail was read only when no plain record existed, so a stale or
          // "position moved" plain record from an earlier push hid the newer tail this push carried): the native tap's (in memory),
          // the room's plain record, then the tail kept under a hash of the room. The first usable one answers; the rest stay as they were.
          const held = prefetchOnly ? tapCarried.get(room) : null
          if (held) tapCarried.delete(room)
          const notes = []
          const steps = [] // what each step took, for the note
          for (const cand of [held ? 'held' : null, 'prefetch:' + room, 'hash']) {
            if (!cand || result) continue
            let pfKey = null, pf = null
            if (cand === 'held') pf = { ...held.rec, at: held.at } // handed in memory (once)
            else { const t0 = Date.now(); pfKey = cand === 'hash' ? await prefetchHashKey(room) : cand; pf = await idbGet(pfKey); steps.push((cand === 'hash' ? 'hash' : 'record') + ' read ' + (Date.now() - t0)) }
            if (!pf) continue
            const why = prefetchUsable(pf, aa[1] | 0)
            // A READ FROM ANOTHER POSITION LEAVES IT (the owner's iPhone, 2026-12-06: the tapped open's enclave check reads the room
            // from 0, found the push's tail "position moved", deleted it — and the tap, a moment later, found "none stored"). Only a
            // record this read uses, or one no read can use (stale, nothing in it), is deleted; and the room is not counted as checked,
            // so the page's own first read still looks.
            if (why === 'position moved') prefetchChecked.delete(room)
            else if (pfKey) idbDel(pfKey) // once: used here, or of no use to anyone
            if (why) { notes.push(why + (why === 'position moved' ? ' (stored since ' + pf.sinceCount + ', asked since ' + (aa[1] | 0) + ' — kept for the next read)' : '')); continue }
            const pfAns = prefetchAnswer(pf, aa[1] | 0)
            if (!pfAns) { notes.push('the tail does not reach this position'); continue }
            const tDec = Date.now()
            try { const out = await client.decodeSealed(room, mkHere, aa[1] | 0, pfAns); steps.push('decode ' + (Date.now() - tDec)); if (out && out.status === 200) { result = { ...out, prefetched: true }; notes.push(pf.tail ? 'used (a tail from ' + pf.sinceCount + ')' : 'used'); if (!prefetchOnly) client[op](room, mkHere, ...aa).catch(() => {}) } else notes.push('decoded to status ' + (out && out.status)) } catch (e) { notes.push('decode failed: ' + String((e && e.message) || e).slice(0, 60)) }
          }
          pfNote = notes.length ? notes.join('; ') : 'none stored'
          const askedAt = Number(aa[2] && aa[2].askedAt) || 0 // the page's clock at the ask (Date.now: one clock for both realms)
          pfNote += ' · ms: ' + [askedAt ? 'to the worker ' + Math.max(0, tIn - askedAt) + ((aa[2] && aa[2].relayedAt) ? ' (app → vault ' + Math.max(0, aa[2].relayedAt - askedAt) + ', vault → worker ' + Math.max(0, tIn - aa[2].relayedAt) + ')' : '') + ' (worker up ' + (tIn - WORKER_T0) + ' ms, ' + msgsIn + ' messages before' + (msgsIn < 40 ? ': ' + bootTrace.slice(0, msgsIn).join(' ') : '') + ')' : null, 'keys ' + (tMk0 - tIn), 'room key ' + (tMkDone - tMk0) + ' (' + keyAt + (volatile.has(room) ? ', attested' : '') + ' · ' + lockAt + (appHalfFetches > fetchesAt ? ' · fetched the app half' : '') + ')', ...steps, 'worker total ' + (Date.now() - tIn) + (lastUnseal ? ' · the unlock: ' + ['ready', 'names', 'check', 'read', 'open'].map((k) => k + ' ' + Math.round(lastUnseal[k] || 0)).join(', ') + ', ' + (lastUnseal.n | 0) + ' sealed keys' : '')].filter(Boolean).join(', ')
        }
        // THE ENTRY THE STREAM CARRIED (frameTails): a poll from exactly count-1 is answered from it at once — decoded with the
        // key here, the decoder the network path uses — and the network is still asked behind it (as for a prefetch).
        if (!result && (op === 'poll' || op === 'pollSealed') && mkHere && typeof client.decodeSealed === 'function' && frameTails.has(room)) {
          const ft = frameTails.get(room); frameTails.delete(room)
          if (ft && Date.now() - ft.at < FRAME_TAIL_MS && (aa[1] | 0) === ft.count - 1) {
            try {
              const out = await client.decodeSealed(room, mkHere, ft.count - 1, { status: 200, changed: true, count: ft.count, from: ft.count - 1, sealed: JSON.stringify({ v: 3, from: ft.count - 1, count: ft.count, boxes: [ft.box] }) })
              if (out && out.status === 200) { result = { ...out, fromFrame: true }; client[op](room, mkHere, ...aa).catch(() => {}) }
            } catch { /* the network answers below */ }
          }
        }
        if (!result && prefetchOnly && (op === 'poll' || op === 'pollSealed')) result = { status: 204, prefetchOnly: true }
        if (!result && op === 'poll' && !mkHere) result = { status: 401, error: 'no_key', reason: noKeyReason(room) } // a keyless plaintext read: the server refuses it with a BARE 401 ({} — no error field, measured 2026-10-03), which the page could not tell from anything. Say it here, and spare the round trip.
        if (op === 'rekey' && splits.has(room)) aa[0] = { ...(aa[0] || {}), split: { userShare: splits.get(room).userShare } } // a SPLIT room rotates only the user's half (spaceClient.rekey)
        if (!result) result = await client[op](room, mkHere, ...aa)
        if (op === 'rekey' && result && result.status === 200 && result.newShare) { keepSplit(room, { userShare: result.newShare, commit: result.newCommit }, result.epoch); keep(room, result.newMk, result.epoch); publishPresence(); const { newMk: _nm, ...up } = result; result = { ...up, split: true } } // the full key stays HERE (the hosted rule: the frame never holds mk)
        else if (op === 'rekey' && result && result.status === 200 && result.newMk) { keep(room, result.newMk, result.epoch); publishPresence() } // A ROOM RE-KEYED IN PLACE (docs/key-rotation-design.md § (b)): this realm made the new key; it holds it from now on
        if (op === 'pollSealed' && !mkHere && result && result.status === 422) result = { ...result, error: 'no_key', reason: noKeyReason(room) } // the boxes came back and nothing here can open them: not a WRONG key — NO key (the owner's lock banner blamed the invite)
        // A WRONG REMEMBERED KEY IS NOT THE ROOM'S KEY. resolveMk takes the remembered plain key before the split entry, and
        // the remembered one is persisted here (idb mk:<room>) — so a wrong plain key, however it arrived, beat the correct,
        // commit-checked split key on every launch: the owner's confidential room drawn blank for weeks (2026-10-03), its
        // ten boxes opening fine with the key the split rebuilds. A read answering 422 'undecodable' from a room that HAS a
        // split entry drops the remembered key, rebuilds from the split (appShare ⊕ userShare, commit-checked) and asks once more.
        if ((op === 'poll' || op === 'pollSealed') && result && result.status === 422 && result.reason === 'undecodable' && splits.has(room) && mks.has(room)) {
          const stale = mks.get(room); mks.delete(room); onDisk.delete('mk:' + room); idb.del('mk:' + room).catch(() => {})
          const fresh = await resolveMk(room).catch(() => undefined)
          if (fresh && fresh !== stale) { const again = await client[op](room, fresh, ...aa); if (again && typeof again === 'object') result = { ...again, rekeyed: true } }
          else if (stale) keep(room, stale) // nothing better — put it back rather than leave the room keyless
        }
        if (pfNote && result && typeof result === 'object') result = { ...result, prefetchNote: pfNote }
        if (op === 'poll' || op === 'pollSealed') { const pos = positionOf(result); const last = lastPos.get(room); if (pos && (!last || last.etag !== pos.etag || last.count !== pos.count)) { lastPos.set(room, pos); if (!protectedAtRest) idbSet('cnt:' + room, pos) /* §NAMES: a protected device keeps no room-named position (the push prefetch is off there) */ } }
        if (op === 'poll' || op === 'pollSealed') streamFeed(room, result) // a streaming room: the poll's reply text + fresh grants re-sync the stream
        try { self.postMessage({ id, result }) }        // structured-clone can throw on a non-cloneable result
        catch (ce) { self.postMessage({ id, error: 'result-clone(' + op + '): ' + String((ce && ce.message) || ce) }) }
      } catch (err) { // a tagged refusal (enclave_not_accepted) keeps its code + verdict so the app can show WHICH stage mismatched
        self.postMessage({ id, error: op + ': ' + String((err && err.message) || err), ...(err && err.code ? { code: err.code, verdict: err.verdict || null, room: err.room || null } : {}) })
      }
      return
    }
  }
}
