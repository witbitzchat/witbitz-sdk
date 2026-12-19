// roomRoles.js — OWNERS AND ADMINS BY EMAIL OR BY THEIR @USERNAME TAG (docs/spaces-usernames.md § 13.1; the owner, 2026-11-29:
// "Change it."). A verified room's roles are `owners: { emails, tags }` and `admins: { emails, tags }`: an owner or admin who prefers
// their @username ("Add me to Spaces as @username", § 13) is named by the room's TAG for them (§ 12) — the value that also admits them
// from `allow.mh` — so their email is nowhere in the sealed config the members read. One rule for the Spaces apps and the SDK:
//   • a tag goes into a role only when the server says it may (`op:'user' mode:'tag'` answers `roles: true` — the Lambda's
//     ROLE_TAGS switch, set once the Lambda and the turn enclave check tag roles); otherwise the role names the email, as before;
//   • a role never admits anyone: whoever holds a role by tag is put on the list by it too;
//   • who holds a role tag is read from the guest book (roster_seen records the entries each person signed in by: 'mh:<tag>').
// Pure of the DOM; the client is injected.
import { validUsername } from './address.js'

const lc = (s) => String(s || '').trim().toLowerCase()
const TAG = /^[A-Za-z0-9_-]{16,128}$/

/** A role's emails (lowercased, unique). */
export const roleEmails = (o) => [...new Set((o && Array.isArray(o.emails) ? o.emails : []).map(lc).filter(Boolean))]
/** A role's tags (valid, unique — base64url, case kept). */
export const roleTags = (o) => [...new Set((o && Array.isArray(o.tags) ? o.tags : []).filter((t) => typeof t === 'string' && TAG.test(t)))]
/** A role in the config's shape: emails always, tags only when there are any (a room with none is sealed exactly as before). */
export const roleOf = (emails, tags) => { const t = [...new Set((tags || []).filter((x) => typeof x === 'string' && TAG.test(x)))]; return { emails: [...new Set((emails || []).map(lc).filter(Boolean))], ...(t.length ? { tags: t } : {}) } }

/** The room's roles: owners and admins (admins without the owners — an owner is an admin), by email and by tag. */
export function rolesOf (cfg) {
  const owners = roleEmails(cfg && cfg.owners), ownerTags = roleTags(cfg && cfg.owners)
  return { owners, admins: roleEmails(cfg && cfg.admins).filter((e) => !owners.includes(e)), ownerTags, adminTags: roleTags(cfg && cfg.admins).filter((t) => !ownerTags.includes(t)) }
}
/** Does the room name any owner or admin (by email or by tag)? */
export const hasRoles = (cfg) => { const r = rolesOf(cfg); return !!(r.owners.length || r.admins.length || r.ownerTags.length || r.adminTags.length) }
/** The role a person holds here: 'owner' | 'admin' | ''. `who` = { email, tags: [their tag(s) for this room] }. */
export function roleFor (cfg, who = {}) {
  const r = rolesOf(cfg), e = lc(who.email), tags = Array.isArray(who.tags) ? who.tags : []
  if ((e && r.owners.includes(e)) || tags.some((t) => r.ownerTags.includes(t))) return 'owner'
  if ((e && r.admins.includes(e)) || tags.some((t) => r.adminTags.includes(t))) return 'admin'
  return ''
}

/** The signed-in account's admission tag (including rooms created before tag roles). */
export async function signedInRoomTags(client, room, idToken) {
  return (await readSignedInRoomTags(client, room, idToken)) || []
}
/** The same, telling NOT KNOWN from NONE: null when the answer could not be read (no sign-in, a failed whoami or tag lookup); [] when
 *  the account holds no tag here (no username, or none for this room). (sync sweep 2026-12-14 #26: a member without a username was
 *  shown admin controls — an empty list read as "not known".) */
export async function readSignedInRoomTags(client, room, idToken) {
  if (!room || !idToken || !client?.userWhoami || !client.userTag) return null
  try {
    const account = await client.userWhoami(idToken)
    if (account?.status !== 200) return null
    if (!account.username) return []
    const result = await client.userTag(account.username, room)
    if (result?.status !== 200) return null
    return typeof result.tag === 'string' && TAG.test(result.tag) ? [result.tag] : []
  } catch { return null }
}

/** The tag a name may hold a role by in this room — only when the server says tag roles are on (`roles: true`). → tag | ''. */
export async function roleTagFor (client, username, room) {
  const u = validUsername(String(username || '').replace(/^@/, ''))
  if (!u || !client || typeof client.userTag !== 'function') return ''
  try { const t = await client.userTag(u, room); return t && t.status === 200 && t.roles === true && typeof t.tag === 'string' && TAG.test(t.tag) ? t.tag : '' } catch { return '' }
}

/** The @username a signed-in person prefers to be named by in a role (whoami: a username, and the preference not switched off). → name | ''. */
export async function ownRoleName (client, idToken) {
  try {
    if (!idToken || !client || typeof client.userWhoami !== 'function') return ''
    const w = await client.userWhoami(idToken)
    return w && w.status === 200 && w.username && w.asUser !== false ? (validUsername(String(w.username)) || '') : ''
  } catch { return '' }
}

/** THE ROLES OF A NEW SPACE, as each person prefers. `people` = [{ role: 'owners'|'admins', email, username }] — the creator, and anyone
 *  made owner or admin who prefers their @username. Each whose name may hold a role here (roleTagFor) is named by the tag in that role
 *  and goes on the list by the name (`allow.tagUsers` — the create stores it as the same tag), and their email leaves the role and the
 *  list; anyone else keeps their email. `allow`: the create's list ({ emails, hidden?, tagUsers?, … }). → { owners, admins, allow, placed } */
export async function placeRoles ({ room, owners, admins, allow }, people, { client } = {}) {
  const roles = { owners: { emails: roleEmails(owners), tags: roleTags(owners) }, admins: { emails: roleEmails(admins), tags: roleTags(admins) } }
  const al = { ...(allow || {}) }
  const placed = []
  for (const p of (Array.isArray(people) ? people : [])) {
    if (!p || (p.role !== 'owners' && p.role !== 'admins')) continue
    const email = lc(p.email), name = validUsername(String(p.username || '').replace(/^@/, ''))
    if (!name) continue
    const tag = await roleTagFor(client, name, room)
    if (!tag) continue // the server cannot take a tag role yet (or the name did not tag): the email stays
    const r = roles[p.role]
    if (!r.tags.includes(tag)) r.tags.push(tag)
    if (email) { r.emails = r.emails.filter((e) => e !== email); if (p.role === 'owners') roles.admins.emails = roles.admins.emails.filter((e) => e !== email) }
    for (const k of ['emails', 'hidden']) if (Array.isArray(al[k]) && email) al[k] = al[k].filter((e) => lc(e) !== email)
    al.tagUsers = [...new Set([...(Array.isArray(al.tagUsers) ? al.tagUsers : []), name])]
    placed.push({ role: p.role, email, username: name, tag })
  }
  return { owners: roleOf(roles.owners.emails, roles.owners.tags), admins: roleOf(roles.admins.emails, roles.admins.tags), allow: al, placed }
}

/** WHO HOLDS EACH ROLE TAG, from the guest book (`roster_seen` people: { email?, user?, entries: ['mh:<tag>', …] }). → Map tag → { email, user }. */
export function tagHolders (people, tags) {
  const want = new Set((tags || []).filter((t) => typeof t === 'string' && t))
  const out = new Map()
  for (const p of (Array.isArray(people) ? people : Object.values(people || {}))) {
    if (!p || p.left || !Array.isArray(p.entries)) continue
    for (const x of p.entries) if (typeof x === 'string' && x.startsWith('mh:') && want.has(x.slice(3)) && !out.has(x.slice(3))) out.set(x.slice(3), { email: lc(p.email), user: lc(p.user).replace(/^@/, '') })
  }
  return out
}

/** WHO HOLDS EACH ROLE TAG — the guest book's entries first, then each member's @username asked for its tag here (`userTag(name, room)`):
 *  a role granted in place to someone on the list by email is not among the entries they signed in by, and every tag-role holder has a
 *  username (the tag is their name's). Only tags still unmatched are asked for, each name once. → Map tag → { email, user }. */
export async function roleTagHolders (people, tags, { room, userTag } = {}) {
  const list = Array.isArray(people) ? people : Object.values(people || {})
  const out = tagHolders(list, tags)
  const left = new Set((tags || []).filter((t) => typeof t === 'string' && t && !out.has(t)))
  if (!left.size || typeof userTag !== 'function') return out
  const asked = new Set([...out.values()].map((h) => h.user).filter(Boolean)) // a person holds one tag in a room: one already matched is not asked
  for (const p of list) {
    if (!left.size) break
    if (!p || p.left || !p.user) continue
    const u = lc(p.user).replace(/^@/, '')
    if (!u || asked.has(u)) continue
    asked.add(u)
    const t = await Promise.resolve().then(() => userTag(u, room)).catch(() => null)
    const tag = t && t.status === 200 && typeof t.tag === 'string' ? t.tag : ''
    if (tag && left.has(tag)) { out.set(tag, { email: lc(p.email), user: u }); left.delete(tag) }
  }
  return out
}

/** Read a verified roster item's role the same way in Members and the Help index. */
export function rosterRole(cfg, holders, member, own = {}) {
  const email = lc(member.tag === 'you' ? own.email : member.address)
  const user = lc(member.user || (email.startsWith('@') ? email : '')).replace(/^@/, '')
  const tags = member.tag === 'you' ? [...(own.tags || [])] : []
  for (const [tag, person] of holders) {
    if (email && email === person.email || user && user === person.user) tags.push(tag)
  }
  return roleFor(cfg, { email, tags })
}

/** The role tags a guest-book person (by email or @username) holds them by — what a demotion or removal drops. */
export async function tagsOfPerson (people, cfg, { email = '', user = '' } = {}, { room, userTag } = {}) {
  const r = rolesOf(cfg), all = [...r.ownerTags, ...r.adminTags], e = lc(email), u = lc(user).replace(/^@/, '')
  if (!all.length) return []
  const held = await roleTagHolders(people, all, { room, userTag })
  return all.filter((t) => { const h = held.get(t); return !!h && ((e && h.email === e) || (u && h.user === u)) })
}
