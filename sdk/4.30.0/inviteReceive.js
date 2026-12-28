// Tier-2 email invite — RECEIVE (docs/spaces-email-invite.md). Poll YOUR inbox, open each sealed box with your boxPriv,
// and hand the recovered { room, mk, title, from } to onInvite (which adds it to your Space list when it's new). The
// inbox is append-only, so this re-reads every box each poll — onInvite MUST be idempotent (no-op a room you already
// have or have deleted; recents + tombstones are the dedup). onInvite returns truthy when it actually added a room.
import { validPilotHandoff, isSealedAppRoom, sealedAppRoomFromHash } from './sealedRoomWire.js'
import { openBox } from './e2ee.js'

/** One opened box → the invitation it holds, or null: not JSON, no Space or key in it, a sealed app room's, or a private-room handoff. */
export function inviteOf (plain) {
  let inv = null
  try { inv = JSON.parse(plain) } catch { return null }
  if (!inv || typeof inv !== 'object' || inv.v === 3 || Object.hasOwn(inv, 'sealedRoom') || isSealedAppRoom(inv.room)) return null
  if (typeof inv.link === 'string') {
    try {
      const url = new URL(inv.link)
      if (isSealedAppRoom(url.searchParams.get('room')) || sealedAppRoomFromHash(url.hash)) return null
    } catch { /* older invites can use their explicit room and key */ }
  }
  if (!inv.room || (!inv.mk && !inv.link && !inv.us)) return null // a SPLIT invite carries the key in `link` (#us=), not `mk` — onInvite reverse-parses it; an ATTESTED split invite carries `us` itself (2026-11-24: skipped here, never reached onInvite)
  return inv
}
const pilotOf = (plain) => { try { const o = JSON.parse(plain); return o && o.v === 3 && Object.keys(o).length === 2 && validPilotHandoff(o.sealedRoom) ? o.sealedRoom : null } catch { return null } }

/** `openHeld(inbox, boxes)` (the hosted app): the key is the vault's (`inviteKey.held`) — it opens the boxes and answers each invitation
 *  without the Space's key, or null (emailInvites.openInVault). */
export async function checkInbox({ client, inviteKey, onInvite, onSealedPilotInvite, openHeld }) {
  const held = !!(inviteKey && inviteKey.held && !inviteKey.boxPriv && typeof openHeld === 'function')
  if (!client || !inviteKey || !inviteKey.inbox || !(inviteKey.boxPriv || held) || typeof onInvite !== 'function') return 0
  const r = await client.inboxFetch(inviteKey.inbox, 0)
  if (!r || r.status !== 200 || !Array.isArray(r.boxes)) return -1 // NOT READ (offline, refused): -1, so a caller can tell it from "nothing new" (emailInvites.js pollInbox's first pass)
  let added = 0
  const take = async (inv) => { if (inv) { try { if (await onInvite(inv)) added++ } catch { /* one bad invite must not stop the rest */ } } }
  if (held) {
    let items = null
    try { items = await openHeld(inviteKey.inbox, r.boxes) } catch { return -1 } // the vault did not answer: not read
    for (const inv of items) await take(inv)
    return added
  }
  for (const box of r.boxes) {
    let plain = null
    try { plain = await openBox(box, inviteKey.boxPriv) } catch { continue } // not sealed to us / corrupt → skip
    if (!plain) continue
    const pilot = onSealedPilotInvite ? pilotOf(plain) : null
    if (pilot) { try { if (await onSealedPilotInvite(pilot)) added++ } catch { /* retry at the next inbox read */ } continue }
    await take(inviteOf(plain))
  }
  return added
}

// ⛔ STATE MACHINES PASS 8, A#1: the identity a device gives up when it adopts the account's (roomSync.js convergence) stays
// RETIRED for a week, inside the invite key itself (sealed, backed up, synced), and its inbox is read beside the current one —
// until the directory names the new inbox, invites still arrive at the old one. A retired entry keeps its public key too: the
// account format is held byte for byte (accountFormatGolden.test.mjs) — the SDK backup's limit (12,000) fits three post-quantum ones.
export const RETIRED_MS = 7 * 24 * 3600 * 1000
const RETIRED_MAX = 3
/** The invite identities still to be read besides the current one. */
export const liveRetired = (id, now = Date.now()) => (Array.isArray(id && id.retired) ? id.retired : [])
  .filter((r) => r && typeof r.inbox === 'string' && (r.boxPriv || r.held) && Number(r.until) > now && r.inbox !== (id && id.inbox))
/** `next` (the account's identity), with `local` (this device's, being replaced) and what it had retired kept as retired. */
export function retireInto (local, next, now = Date.now()) {
  const was = local && local.inbox && (local.boxPriv || local.held) && local.inbox !== next.inbox ? [{ inbox: local.inbox, ...(local.boxPriv ? { boxPriv: local.boxPriv } : { held: 1 }), boxPub: local.boxPub, until: now + RETIRED_MS }] : []
  const seen = new Set([next.inbox])
  const retired = [...was, ...liveRetired(local, now), ...liveRetired(next, now)].filter((r) => !seen.has(r.inbox) && seen.add(r.inbox)).slice(0, RETIRED_MAX)
  const { retired: _drop, behind: _b, ...rest } = next // behind: the vault's mark on a stub just read (vaultIdKeys.js), not part of the identity
  return retired.length ? { ...rest, retired } : rest
}

/** Sent within the last day — only such an invite is announced ("X invited you to …"); an older one, or one with no time (an
 *  old sender), is added to the menu quietly (emailInvites.onSpaceInvite; the owner, 2026-11-10: "It is an old invite"). */
export const ANNOUNCE_MS = 24 * 3600 * 1000
export const inviteIsFresh = (at, now = Date.now()) => { const t = Number(at) || 0; return t > 0 && now - t >= -60_000 && now - t < ANNOUNCE_MS }
