// sdkKeptIntake.js — A KEPT ASSISTANT'S JOBS GO TO THE CLOUD DEVICE, AS IN THE APP (side sweep: sdk-kept-agent-missing-cloud-delivery).
// The cloud device reads an outside agent's message for one of its Spaces only from the account's MESSAGE INTAKE (docs/message-intake.md;
// cloud-device/worker.mjs collectDrops). The app gives each outside agent a drop address there (intakeProducers.js) and hands the device
// the message room (cloudDeviceSheet.js `msgroom`). The SDK had neither: its grant kept a drop address only for a peer the Sentinel
// already held, so the kept Space's peer that lane.linkKept made had none, and its jobs waited at the Sentinel for a client holding
// the lane's key — the always-on Space answered only while some client was awake.
//
// Now, for that ONE peer, the SDK does what the app does, with the app's own pieces:
//   • the account's message room — the one the account index names (`msgsRoom`, accountIndexDoc.js, the pointer the app adopts),
//     else one made like the app's (roomSync.js ensureMsgsRoom) and published there over the version read;
//   • its drop address — roomIntake.js address(): derived from the intake key kept IN the message room, registered with kind 'a2a'
//     and the kept Space as its only target, id 'a2a:<space>:<peer>' (= intakeProducers.js a2aProducerId — the device checks it);
//   • the cloud device is handed the message room FIRST (door.mjs `msgroom`), then the record is pushed naming the intake. A step that
//     fails stops there: nothing is dropped into an intake the device does not read.
// ONLY the kept Space's peer — and any peer the intake already lists (registered by the account's app devices) — gets an address: the SDK
// reads no message room, so a private lane's peer keeps the Sentinel's inbox, which its client collects (lane.a2a.collect()).
import { makeRoomIntake } from './roomIntake.js'
import { validPointer, indexDoc } from './accountIndexDoc.js'
import { APP_DOC } from './sdkAccountDoc.js'
import { sealDoc } from './accountSeal.js'

const fail = (code, text) => Object.assign(new Error('witbitz: ' + text), { code })
/** = intakeProducers.js a2aProducerId — and cloud-device/worker.mjs checks exactly this id. */
export const keptProducerId = (room, peerId) => `a2a:${room}:${peerId}`
const MSGS_ROOM = Object.freeze({ agentReplies: false, kind: 'msgs', retention: 'purgeable' }) // roomSync.js ensureMsgsRoom

/** The account's message room → { room, mk }: the index's, else made and published (a 409 re-reads and takes the winner's). With
 *  `create: false`, null when the index names none. */
export async function keptMessageRoom(w, guard, { create = true } = {}) {
  const acc = w.account, c = acc._client()
  let made = null
  for (let i = 0; i < 5; i++) {
    const loc = await acc._where(); guard()
    const got = await acc._read(loc, APP_DOC, loc.app); guard()
    if (!got.ok) throw fail('unreadable', 'the account index could not be read')
    const have = validPointer(got.doc && got.doc.msgsRoom)
    if (have) return { room: String(have.room), mk: String(have.mk) }
    if (got.doc && got.doc.msgsRoom && got.doc.msgsRoom.room) throw fail('no_key', 'the account’s message room is named without its key') // never replaced by a second one
    if (!create) return null
    if (!made) { const s = await c.create({ ...MSGS_ROOM }, { base: acc._viewer || undefined }); guard(); made = { room: s.room, mk: s.mk } }
    const doc = { ...(got.doc || indexDoc({ rooms: {}, devices: {}, signouts: {}, name: '' })), msgsRoom: made, at: Date.now() }
    const r = await c.state(loc.room, loc.mk, APP_DOC, await sealDoc(loc.app, doc), 'account index', 'device', got.v); guard()
    if (r && r.status === 409) continue
    if (!r || r.status !== 200) throw fail('save_failed', 'the account’s message room could not be recorded')
    return made
  }
  throw fail('version_conflict', 'the account index kept changing')
}

/** roomIntake.js over the message room, with this client. The SDK only gives addresses; the cloud device collects. */
export function keptIntakeOf(w, ptr) {
  const c = w.account._client()
  return makeRoomIntake({
    room: async () => ptr.room, ensureRoom: async () => ptr.room,
    state: (room, name, patch, ifV) => c.state(room, ptr.mk, name, patch, undefined, undefined, ifV),
    intakeReg: (room, ops) => c.intakeReg(room, ptr.mk, ops),
  })
}

/** Deliver the kept Space's peer `sPeer` to the cloud device. → 'device'; throws the reason (nothing named at the Sentinel then). */
export async function deliverKeptToDevice(w, { space, sPeer }, guard) {
  if (typeof w.a2a?._pushIntake !== 'function' || typeof w.cloudDevice?._ask !== 'function' || typeof w.account?._client !== 'function') throw fail('not_available', 'this client cannot hand jobs to the cloud device')
  const peer = (w.a2a._s.lanes[space]?.peers || []).find((p) => p.id === sPeer)
  if (!peer) throw fail('not_in_record', 'the kept assistant’s peer is not in this account’s record')
  const ptr = await keptMessageRoom(w, guard)
  const intake = keptIntakeOf(w, ptr)
  await intake.address({ id: keptProducerId(space, sPeer), label: peer.name, kind: 'a2a', target: space }); guard()
  await w.cloudDevice._ask('msgroom', { room: ptr.room, mk: ptr.mk }); guard() // the device reads the room BEFORE anything is dropped there
  await w.a2a._pushIntake(async (rec) => {
    const listed = new Map((await intake.addresses()).map((a) => [a.id, a])) // one read: every address the intake lists (an unreadable one throws)
    const drops = {}
    let base = null
    for (const [room, l] of Object.entries(rec.lanes || {})) for (const p of l.peers || []) {
      const a = listed.get(keptProducerId(room, p.id))
      if (a) { drops[room + '|' + p.id] = a.token; base = a }
    }
    if (!base || !drops[space + '|' + sPeer]) throw fail('not_in_record', 'the kept assistant’s peer left the record')
    return { room: base.room, pub: base.pub, drops }
  })
  guard()
  return 'device'
}

/** As deliverKeptToDevice, never throwing (an account change aside): → { delivery: 'device' } | { delivery: 'client', deliveryError }.
 *  'client': the link works as before — its jobs wait at the Sentinel until a client collects them. */
export async function keptDelivery(w, args, guard) {
  try { return { delivery: await deliverKeptToDevice(w, args, guard) } } catch (e) {
    if (e && e.code === 'account_changed') throw e
    return { delivery: 'client', deliveryError: String((e && e.code) || 'failed') }
  }
}

/** The link is gone: its peer's drop address goes too (best effort — revoking the peer at the Sentinel already stopped it). */
export async function revokeKeptDrop(w, { space, sPeer }, guard) {
  try {
    if (typeof w.account?._client !== 'function' || !w.account.enabled) return
    const ptr = await keptMessageRoom(w, guard, { create: false })
    if (ptr) await keptIntakeOf(w, ptr).revokeAddress(keptProducerId(space, sPeer))
  } catch { /* the Sentinel already refuses the removed peer's token; a leftover address only lets nothing in */ }
}
