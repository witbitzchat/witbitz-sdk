// memberLeave.js — A MEMBER LEAVES A VERIFIED SPACE: the list and roles once they are gone (agent/roomRekey.checkLeave accepts exactly
// this), and the only-owner rule. Pure; shared by the app (rekeyMembers.leaveThisSpace) and the SDK (sdkRekey.leaveSpace). Its own
// module, not memberChange.js: tests serve memberChange.js as a stub with a fixed list of exports.
import { memberHash } from './rosterHash.js'

const lc = (s) => String(s || '').trim().toLowerCase()
// ── LEAVING (the owner, 2026-12-07: "Is there a way to self exit a group I am a member of" → "Yes. Build it.") ─────────────
/** The list and roles once THIS member has left: their email, its hash, their tags and the hashed entries the gate recorded at
 *  their sign-in (roster_seen `entries`: 'mh:…', 'u:…') off `allow`; their email and tags off the owners and admins; nothing else
 *  touched, each field kept in the shape it had. agent/roomRekey.checkLeave accepts exactly this.
 *  → { allow, owners, admins, ownHashes } | { error: 'admitted_by_domain' | 'not_a_member' } */
export async function leaveAfter (cfg, room, { me, tags = [], entries = [] } = {}) {
  const email = lc(me), allow = (cfg && cfg.allow) || {}
  if (!email) return { error: 'not_a_member' }
  const own = new Set([await memberHash(email, room), ...tags.filter(Boolean)])
  for (const id of entries) { const s = String(id || ''); if (s.startsWith('mh:')) own.add(s.slice(3)); else if (s.startsWith('u:')) { own.add(s.slice(2)); own.add(s.slice(2).toLowerCase()) } }
  const isOwn = (h) => typeof h === 'string' && (own.has(h) || own.has(h.toLowerCase()))
  const domains = (Array.isArray(allow.domains) ? allow.domains : []).map((d) => lc(d).replace(/^@/, ''))
  if (domains.includes(email.split('@')[1])) return { error: 'admitted_by_domain' }
  const next = { ...allow }
  if (Array.isArray(allow.emails)) next.emails = allow.emails.filter((e) => lc(e) !== email)
  if (Array.isArray(allow.mh)) next.mh = allow.mh.filter((h) => !isOwn(h))
  if (Array.isArray(allow.users)) next.users = allow.users.filter((u) => !isOwn(u && u.handle))
  const role = (r) => {
    if (!r || typeof r !== 'object') return r
    if (Array.isArray(r)) return r.filter((e) => lc(e) !== email)
    const out = { ...r }
    if (Array.isArray(r.emails)) out.emails = r.emails.filter((e) => lc(e) !== email)
    if (Array.isArray(r.tags)) out.tags = r.tags.filter((t) => !tags.includes(t))
    return out
  }
  const changed = JSON.stringify(next) !== JSON.stringify(allow) || JSON.stringify(role(cfg.owners)) !== JSON.stringify(cfg.owners) || JSON.stringify(role(cfg.admins)) !== JSON.stringify(cfg.admins)
  if (!changed) return { error: 'not_a_member' }
  return { allow: next, owners: role(cfg.owners), admins: role(cfg.admins), ownHashes: [...own] }
}

/** Is this member the Space's ONLY owner (by email or tag)? Then they cannot leave while anyone else is in it. */
export function soleOwner (cfg, { me, tags = [] } = {}) {
  const ids = (r) => (!r ? [] : Array.isArray(r) ? r.map(lc) : [...(Array.isArray(r.emails) ? r.emails.map(lc) : []), ...(Array.isArray(r.tags) ? r.tags.map((t) => 't:' + t) : [])])
  const o = ids(cfg && cfg.owners), mine = [lc(me), ...tags.map((t) => 't:' + t)]
  return o.length > 0 && o.every((x) => mine.includes(x))
}
