// acctHeld.js — THE HOSTED APP'S HALF of "the account's Siri and A2A private keys are the vault's" (vaultAcctSecrets.js;
// docs/vault-core-convergence-review.md § 7.6). No dependencies: appStore.js (started before the app's modules) imports it.
//
// HELD_KINDS — what THIS build can keep as a stub (an entry with no private half, `held: 1`): the app asks its vault for stubs of
// these kinds only, and the vault serves every other kind whole. 'a2a': a2aCore.js normA2A keeps a held lane. ⚑ 'siri' joins
// the list ONLY together with store.js normSiri keeping a held room and a `tokenHash` (§ 7.6 has the exact change) — with 'siri'
// here and the old normSiri, the app would read its Siri setup as empty. acctHeld.test.mjs holds the two equal.
// 'usage', 'invite', 'intake' (vaultIdKeys.js): the account's usage keys, invitation key and intake key — usageReceipts.js, inviteReceive.js /
// inviteEnroll.js and roomIntake.js keep held stubs. 'signin' (vaultSignIn.js, signInHeld.js): the sign-in and the
// message-signing keys. 'computers', 'cloud' (vaultComputers.js, codeHeld.js): Code's pairing secrets, and what opens a cloud computer.
// 'attested' (vaultAttested.js, attestedHeld.js): the attested Spaces' keys, their backup and their invitation box.
// 'rooms' (vaultRoomKeys.js): a Space's key or half in anything the page stored before — it keeps the Space's name, the worker its key.
// ⚑ New kinds go LAST: an older vault reads the first four.
export const HELD_KINDS = Object.freeze(['a2a', 'siri', 'usage', 'invite', 'intake', 'signin', 'computers', 'cloud', 'attested', 'rooms'])

const st = () => { try { const s = globalThis.__wbAppStoreState; return s && typeof s.ask === 'function' ? s : null } catch { return null } }
/** Does the vault hold this kind's private keys for this app (it said so on the snapshot or kvGet answer)? */
export function vaultHolds (kind) {
  const s = st()
  return !!(s && HELD_KINDS.includes(kind) && Array.isArray(s.acctHeld) && s.acctHeld.includes(kind))
}
/** Does the vault make a new Space's key itself (vaultMake.js; it said `spaceMake` on its snapshot or kvGet answer)? */
export function vaultMakesSpaces () { const s = st(); return !!(s && s.spaceMake === true) }
/** A key was just kept by this page: whoever moves keys to the vault looks at once (signInHeld.js). */
export const keptSecret = () => { try { globalThis.dispatchEvent(new Event('wb-secret-kept')) } catch { /* no page */ } }
/** What may be written to the account of a key this page has: itself — but a STUB only through a vault that fills it. Under one that does not
 *  (an older vault put back), the account's own copy (`theirs`) stays: a stub written there would take the key from every device. */
export const forAccount = (kind, mine, theirs) => (mine && mine.held && !vaultHolds(kind) ? theirs : mine)
/** Ask the vault (vault-loader `acctSecret`) → its answer; throws when it refused or did not answer. */
export const askVault = (op, body = {}, ms = 8000) => askVaultWith(op, body, null, ms)
/** …with something handed over (`xfer`: a MessagePort, speechHeld.js). */
export async function askVaultWith (op, body, xfer, ms) {
  const s = st(); if (!s) throw new Error('no vault')
  const r = await s.ask('acctSecret', { op, ...body }, xfer, ms)
  if (!r || r.ok === false) throw new Error((r && r.err) || 'the vault refused')
  return r
}
/** A fresh keypair minted IN the vault → its public half { x, y } (the private half stays there) — and, minted with Step B's switch
 *  on, its ML-KEM public key `mlk` (docs/pq-remaining-plan.md, phase 2): kept beside the point, SENT only once the vault confirms it
 *  (the stub's `pqc`, vaultAcctSecrets.js). */
const MLK = /^[A-Za-z0-9_-]{1579}$/ // an ML-KEM-768 public key (1,184 bytes), base64url — pqBox.hasMlkem; no import here (above)
export async function vaultMint (kind) { const r = await askVault('mint', { kind }); if (!r.pub || typeof r.pub.x !== 'string') throw new Error('the vault minted nothing'); return { x: r.pub.x, y: r.pub.y, ...(MLK.test(String(r.pub.mlk || '')) ? { mlk: r.pub.mlk } : {}) } }
/** Open boxes sealed to keys the vault holds: [{ pub, box }] → [plaintext | null]. */
export async function vaultOpen (items) { const r = await askVault('open', { items }, 15000); return Array.isArray(r.texts) ? r.texts : [] }
/** The public key's id the vault answers with (vaultAcctSecrets.pubId). */
export const pubIdOf = (p) => (p && typeof p.x === 'string' && typeof p.y === 'string' ? p.x + '.' + p.y : '')

// ── THE OUTSIDE AGENTS' SETUP TOKENS (vaultPeerTokens.js): in the hosted app the token an outside agent (A2A / MCP door) is let in
// with is minted by the VAULT, which keeps it in memory only and shows it on its own screen; the app gets its HASH (all the record
// and the Sentinel need) and builds what it shows with a REFERENCE in the token's place — `{{a2a-token:<hash>}}` — drawn masked and
// copied through the vault. A vault that does not say `peerTokens` (an older one), or no vault: the app mints its own, as before.
const TOKEN_HASH = /^[A-Za-z0-9+/]{43}=$/
const REF_ONE = /\{\{a2a-token:([A-Za-z0-9+/]{43}=)\}\}/, REF_ALL = /\{\{a2a-token:[A-Za-z0-9+/]{43}=\}\}/g
export const PEER_TOKEN_MASK = 'a2a_•••'
/** Does this app's vault mint and show the setup tokens (it said `peerTokens` on its snapshot or kvGet answer)? */
export function vaultMintsPeerTokens () { const s = st(); return !!(s && s.peerTokens === true) }
export function ownAgentUnavailable (crossOrigin) {
  return (crossOrigin || vaultMintsPeerTokens()) && st()?.ownAgentLink !== true ? 'update your vault to connect an always-on Space to this private room' : ''
}
export async function prepareOwnAgent (spec) {
  const { jobHash, reportHash } = await askVault('ownAgentPrepare', spec, 60000)
  if (![jobHash, reportHash].every(hash => typeof hash === 'string' && TOKEN_HASH.test(hash)) || jobHash === reportHash) throw new Error('the vault returned invalid agent keys')
  return { jobHash, reportHash }
}
/** The reference that stands in for a token the vault holds. */
export const peerRef = (tokenHash) => `{{a2a-token:${tokenHash}}}`
/** Does `v` hold a reference to a vault-held token? */
export const hasPeerRef = (v) => typeof v === 'string' && REF_ONE.test(v)
/** `v` as drawn here: each reference masked. */
export const maskPeerRef = (v) => String(v == null ? '' : v).replace(REF_ALL, PEER_TOKEN_MASK)
/** A fresh setup token minted IN the vault → its hash (the token stays there). */
export async function vaultMintPeerToken () {
  const r = await askVault('peerMint')
  if (!TOKEN_HASH.test(String(r.tokenHash))) throw new Error('the vault minted nothing')
  return r.tokenHash
}
/** Show one item that holds a reference on the VAULT's screen — the token is put in there, with its Copy. */
export async function showPeerRefInVault ({ title = '', value = '', hint = '' } = {}) {
  if (!hasPeerRef(value)) throw new Error('nothing of the vault\'s to show')
  return askVault('peerShow', { title: String(title).slice(0, 120), value: String(value).slice(0, 4000), hint: String(hint).slice(0, 400) })
}
