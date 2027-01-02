// cloudDeviceSeal.js — EVERY REQUEST TO THE CLOUD DEVICE, SEALED TO ITS ENCLAVE (docs/cloud-device-enclave-plan.md § 4). One writer
// for the regular app (spaceClient.cloudDevice) and the hosted app's vault (vault-loader.js cloudDevicePost):
//   1. op 'clouddevice' {t:'attest', nonce} → the device's attestation; held to CLOUD_DEVICE_PCR0 and role "clouddevice";
//   2. the request sealed to the attested share key (sealShare.js — the Sentinel's scheme), carrying the person's OWN sign-in
//      (the device acts for the account it names, never the Lambda's word) and a one-time answer key;
//   3. op 'clouddevice' {t:'sealed', sealed} → the answer, sealed under that key, opened here.
// The Space Lambda carries both and can read neither. No pins → REFUSED (sync sweep 11-22: it sent the plain request, a fallback for
// the EC2 prototype, retired 2026-11-17 — an empty pin list must never mean "in the clear").
import { verifyAttestation } from './nitroVerify.js'
import { sealTo, shareMlkOf, pairShareMlk } from './sealShare.js'
import { CLOUD_DEVICE_PCR0 } from './cloudDevicePins.js'
import { checkImage, idOfDoc, CODE_PCR } from './deviceImage.js' // an image, or a kernel and the code it loaded
import { followedImages } from './followImage.js' // an image this build does not pin, accepted by its release log (docs/release-trust-design.md § 6)

const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)))
const unb64 = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0))
const refuse = (error, message, status = 502, detail = '') => ({ status, ok: false, error, message, ...(detail ? { detail: String(detail).slice(0, 200) } : {}) })

/** post(body) → { status, ...answer } (the Space API). cd = { t, … }. → the device's answer as a plain post would give it.
 *  `consent` { auto(), accepted() → ids, accept(id) }: THE PERSON'S SETTING, "Accept new Witbitz builds automatically" (trustedBuilds.js; owner,
 *  2026-12-26). An image this build does not name but whose public release record verifies here: on → accepted and noted; off → nothing is
 *  sent until they accept it (`new_build`, with its `image`). None given → by the record alone, as before (a turn's
 *  read of Star's Spaces, `agent`: that version holds no key of an account that did not accept it, so it can open none of its record).
 *  `agent`: A TURN, not a person (agent/sourceReader.mjs; docs/personal-agent.md § 10.8 step 2) — no sign-in anywhere: the device acts on the
 *  read token sealed inside (it names the agent's home), through the carried kinds agentattest / agentsealed. */
// passFor(t, idToken, { ts?, renew? }) → { pass, psig } | {} (renew: take a new pass first): this device's room pass for a request of kind `t` under that sign-in (the caller's pass maker answers
// roomPass.js cloudDevicePassAsk — nothing of the pass code is imported here: this file is also the Space server's, agent/sourceReader.mjs). Sealed in
// with the request; the device asks for it once the account's cloud device was kept through a sign-out of the others (cloud-device/doorGate.mjs).
// None to be had: the request goes without, and the device decides.
export async function cloudDeviceCall (post, cd, idToken, opts = {}) {
  const r = await callOnce(post, cd, idToken, opts)
  // THIS DEVICE'S CLOCK IS OFF (the pass's signature names a time, and the device takes ±2 minutes): it said its own — asked once more with that
  // (a gated device's hello is answered either way, cut down, and says so: `refused`)
  const stale = r && r.status === 200 && Number.isFinite(r.serverNow) && ((r.error === 'device_required' && r.detail === 'psig_stale') || (r.gated === true && r.refused === 'psig_stale'))
  if (stale && typeof opts.passFor === 'function' && !opts.passTs) return callOnce(post, cd, idToken, { ...opts, passTs: r.serverNow })
  // THIS DEVICE'S PASS IS FROM BEFORE THE ACCOUNT'S OTHER DEVICES WERE SIGNED OUT (`pass_epoch`: it was taken minutes ago, and is still good for
  // the Spaces): a new one names the account as it is now — taken, and asked once more. A device that WAS signed out gets none, and stays refused.
  const old = r && r.status === 200 && ((r.error === 'device_required' && r.detail === 'pass_epoch') || (r.gated === true && r.refused === 'pass_epoch'))
  if (old && typeof opts.passFor === 'function' && !opts.passRenew) return callOnce(post, cd, idToken, { ...opts, passRenew: true })
  return r
}
async function callOnce (post, cd, idToken, { pins = CLOUD_DEVICE_PCR0, verify = verifyAttestation, now, follow = followedImages, agent = false, consent = null, passFor = null, passTs = 0, passRenew = false } = {}) {
  if (!pins || !pins.length) return refuse('no_pins', 'This app names no cloud device build, so nothing was sent to it.')
  const nonce = crypto.getRandomValues(new Uint8Array(32))
  const a = await post(agent ? { op: 'clouddevice', cd: { t: 'agentattest', nonce: b64(nonce) } } : { op: 'clouddevice', cd: { t: 'attest', nonce: b64(nonce) }, idToken })
  if (!a || a.status !== 200 || typeof a.doc !== 'string') return a && a.status && a.status !== 200 ? a : refuse((a && a.error) || 'attest_failed', 'The cloud device could not show what it runs.')
  let doc
  const check = (list) => checkImage((expectedPCRs) => verify(unb64(a.doc), { nonce, expectedPCRs, maxAgeMs: 5 * 60_000, ...(now ? { now } : {}) }), list) // each image on its own (deviceImage.js)
  try { doc = await check(pins) } catch (e) {
    // NOT THIS BUILD'S PIN: the newest cloud-device images whose release records verify here (followImage.js) — else refused, as before
    const more = follow ? (await follow('cloud-device')).filter((p) => !pins.includes(p)) : []
    // ★ EACH ON ITS OWN (2026-11-24, the owner's iPhone: "PCR0 pins 3 values; at most 2" — pins {cd13, cd11} + the running cd14
    //   followed made three, which the verifier refuses as a set; connections.js learned the same on 10-21): checkImage does
    try { if (!more.length) throw e; doc = await check(more) } catch (e2) {
      return refuse('attestation', 'The cloud device is not running the published Witbitz image, so nothing was sent to it.', 502, (e2 && e2.message) || e2)
    }
    const id = idOfDoc(doc)
    // `forget` goes to a published version either way: a version the person declined must not keep the account signed in there (review 2026-12-26)
    if (consent && !agent && cd.t !== 'forget' && !consent.accepted().includes(id)) {
      if (!consent.auto()) return { ...refuse('new_build', 'Witbitz has a new version of your cloud device. Nothing is sent to it until you accept it.', 409), image: id }
      consent.accept(id)
    }
  }
  let said = null; try { said = JSON.parse(new TextDecoder().decode(doc.userData || new Uint8Array(0))) } catch { said = null }
  if (!said || said.role !== 'clouddevice' || !doc.publicKey) return refuse('attestation', 'The attestation does not name a cloud device, so nothing was sent to it.', 502, 'role ' + (said && said.role))
  const key = await crypto.subtle.importKey('spki', doc.publicKey, { name: 'ECDH', namedCurve: 'P-384' }, false, [])
  // POST-QUANTUM (sealShare.js): the device's ML-KEM key, checked against a second document verified as the first (its PCR0)
  try { pairShareMlk(key, await shareMlkOf({ answer: a, doc, verify: (bytes) => verify(bytes, { nonce, expectedPCRs: { 0: [doc.pcrs[0]], ...(doc.pcrs[CODE_PCR] ? { [CODE_PCR]: [doc.pcrs[CODE_PCR]] } : {}) }, maxAgeMs: 5 * 60_000, ...(now ? { now } : {}) }) })) }
  catch (e) { return refuse('attestation', 'The cloud device did not show its post-quantum key, so nothing was sent to it.', 502, (e && e.message) || e) }
  const answerRaw = crypto.getRandomValues(new Uint8Array(32))
  const hint = a.hint && typeof a.hint === 'object' ? a.hint : null // the Lambda's word on the token's issuer (a hosted-app sign-in's own) — the enclave checks it
  let pf = {}
  if (!agent && typeof passFor === 'function') { try { pf = (await passFor(String((cd && cd.t) || ''), idToken, { ...(passTs ? { ts: passTs } : {}), ...(passRenew ? { renew: true } : {}) })) || {} } catch { pf = {} } }
  const passed = pf && pf.pass && pf.psig ? { pass: pf.pass, psig: pf.psig } : {}
  const sealed = await sealTo(key, nonce, agent ? { ...cd, answerKey: b64(answerRaw) } : { ...cd, idToken, ...(hint ? { hint } : {}), ...passed, answerKey: b64(answerRaw) })
  const r = await post(agent ? { op: 'clouddevice', cd: { t: 'agentsealed', sealed } } : { op: 'clouddevice', cd: { t: 'sealed', sealed }, idToken })
  if (!r || r.status !== 200) return r
  if (!r.sealed || typeof r.sealed.iv !== 'string' || typeof r.sealed.ct !== 'string') return r.ok === false ? { status: 200, ok: false, error: r.error, message: r.message } : refuse('unsealed', 'The cloud device\'s answer was not sealed to this request.')
  let ans
  try {
    const k = await crypto.subtle.importKey('raw', answerRaw, 'AES-GCM', false, ['decrypt'])
    ans = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(r.sealed.iv) }, k, unb64(r.sealed.ct))))
  } catch { return refuse('unsealed', 'The cloud device\'s answer did not open.') }
  const { re: _re, ...rest } = ans || {}
  return { status: 200, ...rest }
}
