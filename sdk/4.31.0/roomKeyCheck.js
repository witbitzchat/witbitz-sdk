// roomKeyCheck.js — DOES THIS KEY OPEN THAT SPACE? Asked before an invitation's key is taken for a Space already in the list
// (emailInvites.onSpaceInvite). In the hosted app the vault's key worker asks, so the key never enters the app's page (l1-worker 'keyOpens').
import { open as openSealed, commit as commitOf } from './e2ee.js'

// A LISTED Space takes only a key the room accepts (sync sweep 2026-10-20 #4): "listed" let any invite naming the room hand it
// any key, and that key replaced the row's link and title — a forged invite left the Space broken here (a wrong key opens
// nothing, so nothing leaked). The room's sealed config must open under the key, else its public commitment must match.
// → true | false | 'stale' | null (cannot tell: offline, a gated room before sign-in — taken as before).
export async function keyOpensRoom (c, room, mk) {
  if (!c) return null
  try {
    const r = typeof c.policyOf === 'function' ? await c.policyOf(room, mk) : null
    if (r && r.status === 200 && r.configSealed) { try { return (await openSealed(JSON.parse(r.configSealed), { mk })) !== null } catch { return false } } // open answers null for a wrong key
    if (r && r.error === 'stale_key') return 'stale' // an older key of this room: not the one to keep — but proof this device was let in (V#10)
  } catch { /* fall through to the commitment */ }
  try {
    const want = typeof c.roomCommit === 'function' ? await c.roomCommit(room) : undefined
    if (typeof want === 'string' && want) return (await commitOf(mk)) === want
  } catch { /* unknown */ }
  return null
}
