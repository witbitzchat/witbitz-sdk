// Tier-2 email invite — RECEIVE (docs/spaces-email-invite.md). Poll YOUR inbox, open each sealed box with your boxPriv,
// and hand the recovered { room, mk, title, from } to onInvite (which adds it to your Space list when it's new). The
// inbox is append-only, so this re-reads every box each poll — onInvite MUST be idempotent (no-op a room you already
// have or have deleted; recents + tombstones are the dedup). onInvite returns truthy when it actually added a room.
import { validPilotHandoff, isSealedAppRoom, sealedAppRoomFromHash } from './sealedRoomWire.js'
import { openBox } from './e2ee.js'

export async function checkInbox({ client, inviteKey, onInvite, onSealedPilotInvite }) {
  if (!client || !inviteKey || !inviteKey.inbox || !inviteKey.boxPriv || typeof onInvite !== 'function') return 0
  const r = await client.inboxFetch(inviteKey.inbox, 0)
  if (!r || r.status !== 200 || !Array.isArray(r.boxes)) return -1 // NOT READ (offline, refused): -1, so a caller can tell it from "nothing new" (emailInvites.js pollInbox's first pass)
  let added = 0
  for (const box of r.boxes) {
    let plain = null
    try { plain = await openBox(box, inviteKey.boxPriv) } catch { continue } // not sealed to us / corrupt → skip
    if (!plain) continue
    let inv = null
    try { inv = JSON.parse(plain) } catch { continue }
    if (inv?.v === 3 || inv && Object.hasOwn(inv, 'sealedRoom')) {
      if (inv.v === 3 && Object.keys(inv).length === 2 && validPilotHandoff(inv.sealedRoom) && onSealedPilotInvite) {
        try { if (await onSealedPilotInvite(inv.sealedRoom)) added++ } catch { /* retry at the next inbox read */ }
      }
      continue
    }
    if (isSealedAppRoom(inv?.room)) continue
    if (typeof inv?.link === 'string') {
      try {
        const url = new URL(inv.link)
        if (isSealedAppRoom(url.searchParams.get('room')) || sealedAppRoomFromHash(url.hash)) continue
      } catch { /* older invites can use their explicit room and key */ }
    }
    if (!inv || !inv.room || (!inv.mk && !inv.link && !inv.us)) continue // a SPLIT invite carries the key in `link` (#us=), not `mk` — onInvite reverse-parses it; an ATTESTED split invite carries `us` itself (2026-11-24: skipped here, never reached onInvite)
    try { if (await onInvite(inv)) added++ } catch { /* one bad invite must not stop the rest */ }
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
  .filter((r) => r && typeof r.inbox === 'string' && r.boxPriv && Number(r.until) > now && r.inbox !== (id && id.inbox))
/** `next` (the account's identity), with `local` (this device's, being replaced) and what it had retired kept as retired. */
export function retireInto (local, next, now = Date.now()) {
  const was = local && local.inbox && local.boxPriv && local.inbox !== next.inbox ? [{ inbox: local.inbox, boxPriv: local.boxPriv, boxPub: local.boxPub, until: now + RETIRED_MS }] : []
  const seen = new Set([next.inbox])
  const retired = [...was, ...liveRetired(local, now), ...liveRetired(next, now)].filter((r) => !seen.has(r.inbox) && seen.add(r.inbox)).slice(0, RETIRED_MAX)
  const { retired: _drop, ...rest } = next
  return retired.length ? { ...rest, retired } : rest
}

/** Sent within the last day — only such an invite is announced ("X invited you to …"); an older one, or one with no time (an
 *  old sender), is added to the menu quietly (emailInvites.onSpaceInvite; the owner, 2026-11-10: "It is an old invite"). */
export const ANNOUNCE_MS = 24 * 3600 * 1000
export const inviteIsFresh = (at, now = Date.now()) => { const t = Number(at) || 0; return t > 0 && now - t >= -60_000 && now - t < ANNOUNCE_MS }
