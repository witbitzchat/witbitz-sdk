// addPreferred.js — "ADD ME TO SPACES AS @USERNAME": HOW A PERSON IS ADDED IS THEIR PREFERENCE (docs/spaces-usernames.md § 13;
// owner, 2026-11-27 / 11-29). Before a member list is written (New Space, Add members, Change members — and the SDK), each address
// goes the way its person prefers:
//   • an EMAIL whose person prefers their @username — the email door (op 'dir' get) names it, and only for a person who left
//     "find me by email" ON (§ 12: a closed door answers like an unknown address, so nothing is learned) — is added as @username,
//     and the list holds the room's tag, not the email: the other members never get it;
//   • a @USERNAME whose person switched the preference OFF, when the adder knows them by email too, is added by the email;
//   • everything else stays as typed: your own email, domains, a person not on Spaces, any lookup that fails.
// One person once: an email that turns into a @username already on the list is dropped. Pure of the DOM; the client is injected.
import { resolveHandle, usernameSlotApp } from './inviteEnroll.js'
import { parseAddress, validUsername } from './address.js'

const lc = (s) => String(s || '').trim().toLowerCase()

/** The @username the email door names for `email` — the person prefers it and is findable by email — or null. The GLOBAL handle:
 *  the username pointer lives there (a scoped app's own slot is under another handle and never carries one). Never throws. */
export async function preferredUsernameOf(email, client) {
  try {
    if (!client || typeof client.oprf !== 'function' || typeof client.dirGet !== 'function') return null
    const handle = await resolveHandle(email, client, '')
    if (!handle) return null
    // ⛔ ONLY THIS APP'S OWN SLOT — NEVER ANOTHER APP'S (the owner, 2026-12-25: "That was the root cause. Don't fall back"). A scoped app
    // (the hosted app) used to fall back to the REGULAR app's slot: @tomer_shtern was learned from it and the email became that @username,
    // which the hosted app could not reach (no slot of his there) — Add members said "hasn't opened this app yet" for someone it reached by
    // email. A person with no @username slot in this app stays as typed: their email.
    const slot = usernameSlotApp()
    const g = slot ? await client.dirGet(handle, { app: slot }) : await client.dirGet(handle)
    return g && g.status === 200 ? validUsername(String(g.username || '')) : null
  } catch { return null }
}

/** Has `username` a slot in this (scoped) app? Unknown (a failed lookup) counts as yes: nothing is switched on a guess. */
async function usernameSlotHere(username, client) {
  try {
    if (!client || typeof client.userResolve !== 'function') return true
    const r = await client.userResolve(username, usernameSlotApp())
    if (!r || r.status !== 200) return r && r.status === 404 ? false : true
    return !!(r.entry && r.entry.boxPub && r.entry.inbox)
  } catch { return true }
}

/** Does the person at `username` prefer to be added by it? false only on a definite "no" (resolve's `asUser:false`). */
async function prefersUsername(username, client) {
  try {
    if (!client || typeof client.userResolve !== 'function') return true
    const r = await client.userResolve(username)
    return !(r && r.status === 200 && r.asUser === false)
  } catch { return true }
}

/** `keys`: address keys (emails, "@username", "@domain.tld"). `people`: the adder's contacts ({ email?, username? }).
 *  → { keys (the same order, as each person prefers, one person once), learned: [{ email, username }] (for the contacts) } */
export async function preferredAddresses(keys, { client, people = [], me = '' } = {}) {
  const mine = lc(me)
  const learned = []
  const out = await Promise.all((Array.isArray(keys) ? keys : []).map(async (raw) => {
    const k = String(raw || '').trim()
    const a = parseAddress(k)
    if (!a) return k // a domain, or anything that is not a person's address: as typed
    if (a.kind === 'email') {
      if (a.email === mine) return a.email
      const u = await preferredUsernameOf(a.email, client)
      if (!u) return a.email
      learned.push({ email: a.email, username: u })
      return '@' + u
    }
    const c = (people || []).find((p) => p && lc(p.username).replace(/^@/, '') === a.username && p.email)
    if (!c) return '@' + a.username // known only by the name: nothing to switch to
    // a scoped app: a @username with no slot in THIS app is not reachable by it here — the email you know them by is (never a fallback
    // to another app's slot, above)
    if (usernameSlotApp() && !(await usernameSlotHere(a.username, client))) return lc(c.email)
    return (await prefersUsername(a.username, client)) ? '@' + a.username : lc(c.email)
  }))
  const seen = new Set()
  return { keys: out.filter((k) => { const x = lc(k); if (!x || seen.has(x)) return false; seen.add(x); return true }), learned }
}
