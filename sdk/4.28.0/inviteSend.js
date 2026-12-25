// Tier-2 invite — SEND (docs/spaces-email-invite.md; by username: docs/spaces-usernames.md §5). Resolve the invitee's
// ADDRESS — an email (via the blinded OPRF, so the email never leaves the device) or a public "@username" (via the
// registry, which answers the account's handle) — to the SAME directory slot, wrap THIS room's key to the recipient's
// boxPub (an anonymous sealed box), and drop it in their inbox. The server only ever sees a blinded lookup or a public
// name, and an anonymous ciphertext landing in some inbox — never the email, the room, or the key.
import { resolveHandle, usernameSlotApp } from './inviteEnroll.js' // ⛔ THIS address: the vault sets the hosted app's directory scope on it (setDirScope); its build leaves a plain './inviteEnroll.js' plain = a second, unscoped copy, and every invitee was looked up in the regular app's directory (2026-11-17; vaultModuleOneAddress.test.mjs)
import { validUsername } from './address.js'
import { isSealedAppRoom, validPilotHandoff } from './sealedRoomWire.js'
import { boxApp } from './attestedBox.js'
import { sealTo } from './e2ee.js'

// ≡ agent/spaceHandlerCommon.mjs appTag: the names a directory slot can have
const slotName = (v) => { const t = typeof v === 'string' ? v.trim().toLowerCase() : ''; return !!t && t.length <= 64 && /^[a-z0-9][a-z0-9_.-]*$/.test(t) }

// THE SAME PERSON BY THE EMAIL YOU KNOW (the owner's iPhone, 2026-12-25: @tomer_shtern "hasn't opened this app yet" — he had, by email;
// his @username slot in the hosted app was never published, an older build published it only at a later launch). Set by the app
// (emailInvites.js): the email a contact of yours carries beside that @username, or null. Used only when the directory confirms they
// are ONE account — the username's handle equals that email's own — so a wrong email in a contact never receives a Space's key.
let _emailFor = () => null
export const setUsernameEmailHint = (fn) => { _emailFor = typeof fn === 'function' ? fn : () => null }
async function slotByConfirmedEmail (u, handle, client) {
  let email = null
  try { email = _emailFor(u) } catch { email = null }
  if (!email || !handle || typeof client.dirGet !== 'function') return null
  if (await resolveHandle(email, client, '') !== handle) return null // not the same account: never
  const g = await client.dirGet(await resolveHandle(email, client)) // this app's slot for that email
  return g && g.status === 200 && g.entry && g.entry.boxPub && g.entry.inbox ? g.entry : null
}

/** The invitee's directory handle for `{ email } | { username }`. Returns `{ handle }` or `{ reason }`:
 *  `no_user` = no such username (distinct from an enrolled-or-not email — a name is either claimed or it is not).
 *  Throws only if the OPRF/DLEQ round-trip fails. */
export async function resolveInvitee({ email, username, app, scope }, client) {
  if (username !== undefined && username !== null && username !== '') {
    const u = validUsername(username)
    if (!u) return { reason: 'bad_args' }
    // the slot of THIS app: an attested kind's box, else — in a scoped app (the hosted app) — its own slot under the global
    // handle (inviteEnroll.js enrollUsernameSlot), never the regular app's default one
    const slot = app || (scope === undefined ? usernameSlotApp() : scope) || undefined
    // A SLOT NAME THE SERVER CANNOT HOLD (side sweep 2026-11-28): a builder SDK's scope is 'app:<origin>', which no username slot is
    // named after (agent/spaceHandlerCommon.mjs appTag) — every lookup answered "not enrolled" for a person who is. Said plainly.
    if (slot && !slotName(slot)) return { reason: 'username_unsupported' }
    const r = await client.userResolve(u, slot)
    if (!r || r.status === 404) return { reason: 'no_user' }
    if (r.status !== 200) return { reason: 'resolve_failed:' + (r ? r.status : 'net') }
    let entry = r.entry && r.entry.boxPub && r.entry.inbox ? r.entry : null
    const handle = typeof r.handle === 'string' && r.handle ? r.handle : null // §12: absent for a member who closed the email door
    if (!entry && slot && !app) entry = await slotByConfirmedEmail(u, handle, client).catch(() => null) // this app's slot, reached by their confirmed email
    if (!entry && slot) return { reason: 'not_enrolled' } // no slot for this app: they have not opened it — never another app's inbox
    if (!entry && !handle) return { reason: 'not_enrolled' }
    return { ...(handle ? { handle } : {}), ...(entry ? { entry } : {}) } // the resolve carries the invite slot itself (docs/spaces-usernames.md §10)
  }
  if (!email) return { reason: 'bad_args' }
  return { handle: await (scope === undefined ? resolveHandle(email, client) : resolveHandle(email, client, scope)) } // blinded — the email never leaves the device
}

/** The invitee's invite slot — the lookup alone, nothing sent. → { ok: true, entry } | { ok: false, reason }: `not_enrolled` (never
 *  signed in to Spaces — no slot), `no_user` (no such username), `no_entry` / `resolve_failed:…` (could not tell). New Space uses it
 *  to refuse people who are not on Spaces (the owner, 2026-11-21: "You cannot create a room for a person that is not registered"). */
export async function findInvitee({ email, username, app, scope }, client) {
  if ((!email && !username) || !client) return { ok: false, reason: 'bad_args' }
  const who = await resolveInvitee({ email, username, app, scope }, client)
  if (!who.handle && !who.entry) return { ok: false, reason: who.reason }
  // By @username the slot came with the resolve — the EMAIL lookup is never asked, so a member who closed that door is
  // still reachable by the name they chose to be public. By email: the lookup, which answers 404 for a closed door too.
  const g = who.entry ? { status: 200, entry: who.entry } : await client.dirGet(who.handle, app ? { app } : undefined)
  if (!g || g.status === 404) return { ok: false, reason: 'not_enrolled' }
  if (g.status !== 200 || !g.entry || !g.entry.boxPub || !g.entry.inbox) return { ok: false, reason: 'no_entry' }
  return { ok: true, entry: g.entry }
}

// Returns { ok:true } or { ok:false, reason }. `not_enrolled` = the recipient has never opened Spaces, so there is no
// slot to seal to (the UI should say "ask them to open Spaces once"); `no_user` = that username does not exist.
export async function sendInvite({ email, username, room, mk, title, from, gate, link, client, direct, app, scope, kind, enc = false, us = null, spc = '' }) { // app/kind: an ATTESTED room's invite goes to the invitee's box for that kind (attestedBox.js), never with a link
  // A SPLIT room has NO mk to deliver — the self-contained `link` carries the userShare (#us=) instead, so accept when
  // EITHER an mk or a link is present. (`mk` is still delivered for a plain room, and as a v1 fallback field below.)
  // AN ATTESTED SPLIT ROOM (the hosted app's — 2026-11-24, every attested invite there failed bad_args): no mk and no link, the user
  // share and its commitment instead — only into an attested kind's box (an ordinary split room's invite is its link)
  if (isSealedAppRoom(room)) {
    if (kind !== 'attested' || !enc || link || us || (gate && gate !== 'email') || scope) return { ok: false, reason: 'unsupported_sealed_invite' }
    return sendSealedPilotInvite({ email, username, room, mk, gate, client })
  }
  if (us && !kind) return { ok: false, reason: 'bad_args' }
  if ((!email && !username) || !room || (!mk && !link && !us) || !client) return { ok: false, reason: 'bad_args' }
  const f = await findInvitee({ email, username, app, scope }, client)
  if (!f.ok) return f
  const g = { entry: f.entry }
  // Seal the self-contained LINK (room+mk+gate+lanes in ONE grammar) as the source of truth the recipient reverse-parses,
  // so no field is ever hand-dropped again (that was the "synced, can't open" bug — the gate marker went missing). room/mk
  // /gate are ALSO carried for now so a not-yet-updated recipient (a v1 reader) still works during rollout.
  const box = await sealTo(JSON.stringify({ v: 2, ...(link ? { link } : {}), room, ...(mk ? { mk } : {}), ...(us ? { us: String(us), ...(spc ? { spc: String(spc) } : {}) } : {}), ...(gate ? { gate } : {}), title: title || '', from: from || '', ...(kind ? { kind, ...(enc === true ? { enc: true } : {}) } : {}), ...(direct ? { direct: String(direct).slice(0, 254) } : {}), at: Date.now() }), g.entry.boxPub)
  return dropBox(client, g.entry.inbox, box)
}

async function dropBox (client, inbox, box) {
  const r = await client.drop(inbox, box)
  if (r && r.status === 200) return { ok: true }
  if (r && r.status === 507) return { ok: false, reason: 'inbox_full' }
  return { ok: false, reason: 'drop_failed:' + (r ? r.status : 'net') }
}

// A v2-only invite has no legacy room/key fields. An older inbox reader skips it.
export async function sendSealedPilotInvite ({ email, username, room, mk, gate, client }) {
  const handoff = { room, mk, ...(gate ? { gate } : {}) }
  if (!validPilotHandoff(handoff)) return { ok: false, reason: 'bad_args' }
  const found = await findInvitee({ email, username, app: boxApp('attested') }, client)
  if (!found.ok) return found
  const box = await sealTo(JSON.stringify({ v: 3, sealedRoom: handoff }), found.entry.boxPub)
  return dropBox(client, found.entry.inbox, box)
}
