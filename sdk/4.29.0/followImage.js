// followImage.js — AN ENCLAVE IMAGE THE APP DOES NOT PIN, ACCEPTED BY ITS RELEASE LOG (docs/release-trust-design.md § 6; the owner,
// 2026-11-23: "Do the plan as you recommend"). Until now a new cloud-device image needed its PCR0 in cloudDevicePins.js and an
// Official release BEFORE the switch. Now the app also accepts the newest FOLLOW_WINDOW images of that subject whose release records
// verify HERE: made by a build enclave this app trusts (its anchors + the whole chain, sentinelRelease.js), for THIS record, signed by
// the key its attestation names, the image rebuilt from its source. The log comes from Witbitz's server (then this app's own site) —
// a carrier only: it can withhold a record, never invent one. The window is a policy: an old image is not brought back. A bad image
// is stopped by IMAGE_DENY (compiled in, held equal to agent/followImage.mjs by a test). The KMS key policy that releases an image's
// secrets stays an explicit list, moved by hand — following never hands a new image the data by itself.
import { BUILD_ENCLAVE_PCR0, trustedBuilders, chainFromSite, recordPcrBy } from './sentinelRelease.js'
import { verifyAttestation } from './nitroVerify.js'
import { checkPinSets } from './pinSets.js'
import { imageId } from './deviceImage.js'

export const FOLLOW_WINDOW = 2 // the newest two that verify: a rollover's new image and the one it replaces
export const FOLLOWED_SUBJECTS = Object.freeze(['cloud-device', 'cloud-device-kernel', 'cloud-device-code', 'tools-enclave', 'cloud-computer', 'cc-sentinel'])
export const IMAGE_DENY = Object.freeze({ 'cloud-device': Object.freeze([]), 'cloud-device-kernel': Object.freeze([]), 'cloud-device-code': Object.freeze([]), 'tools-enclave': Object.freeze([]), 'cloud-computer': Object.freeze([]), 'cc-sentinel': Object.freeze([]) })
// THE CLOUD DEVICE IN TWO PARTS (docs/cloud-device-enclave-plan.md § 9): a kernel (subject cloud-device-kernel, PCR0) and the code it loads
// (cloud-device-code, PCR16), each with its own record. A device is one of the newest kernels WITH one of the newest codes (deviceImage.js ids) —
// ⛔ neither record alone is a device, so neither is ever returned as one.
export const REGISTER_OF = Object.freeze({ 'cloud-device-code': 'pcr16' })
export const TRUST_BASE = 'https://api.witbitz.chat/v1/trust/'

/** The passing records of `subject` in a log's text (jsonl), newest first. */
export function recordsOfLogText (text, subject) {
  const out = []
  for (const l of String(text || '').split('\n')) { try { const r = JSON.parse(l); if (r && typeof r === 'object' && r.subject === subject && r.verdict === 'pass') out.push(r) } catch { /* not a record */ } }
  return out.reverse()
}

const _logs = new Map() // subject → { at, p }
// A LOG READ IS KEPT TEN MINUTES, NOT FOR THE PAGE'S LIFE (2026-12-21): an app left open had read the tools enclave's log once, and
// when a new image was released and switched in hours later, that page refused it until it was reloaded — its copy of the log
// did not name it. Ten minutes is what the server's readers keep (agent/buildEnclaveLog.mjs), and why a new image is switched in
// ten minutes after its record is published.
export const LOG_KEEP_MS = 10 * 60_000
/** One subject's passing records — the server first, this app's site second; kept LOG_KEEP_MS (nothing read: asked again next time). */
export function subjectLog (subject, { fetchFn = (typeof fetch === 'function' ? fetch : null) } = {}) {
  if (!fetchFn || !FOLLOWED_SUBJECTS.includes(subject)) return Promise.resolve([])
  if (typeof process !== 'undefined' && process.env && process.env.NODE_TEST_CONTEXT && fetchFn === globalThis.fetch) return Promise.resolve([]) // tests read no network
  const kept = _logs.get(subject)
  if (!kept || Date.now() - kept.at >= LOG_KEEP_MS) {
    const mine = { at: Date.now(), p: null }
    _logs.set(subject, mine)
    mine.p = ((async () => {
      for (const u of [TRUST_BASE + subject + '.jsonl', '/audit/releases/' + subject + '.jsonl']) {
        try {
          const res = await fetchFn(u, { cache: 'no-store' })
          if (!res || res.status !== 200 || /text\/html/.test((res.headers && res.headers.get && res.headers.get('content-type')) || '')) continue
          const l = recordsOfLogText(await res.text(), subject)
          if (l.length) return l
        } catch { /* the next */ }
      }
      return []
    })().then((l) => { if (!l.length && _logs.get(subject) === mine) _logs.delete(subject); return l }))
  }
  return _logs.get(subject).p
}

/** The newest `window` images of `subject` whose records verify here (never the denied): [{ pcr0, measurement }] — a tools-enclave
 *  image's measurement names the tool registers it was released with, so a PCR0 and a register are held to the SAME release. */
export async function followedImageRecords (subject, { window = FOLLOW_WINDOW, fetchFn, verify = verifyAttestation, builders = null, records = null } = {}) {
  try {
    const recs = records || await subjectLog(subject, fetchFn ? { fetchFn } : {})
    if (!recs.length) return []
    const trusted = builders || await trustedBuilders(await chainFromSite(fetchFn ? { fetchFn } : {}), { anchors: BUILD_ENCLAVE_PCR0, verify, max: Infinity })
    const deny = IMAGE_DENY[subject] || [], reg = REGISTER_OF[subject] || 'pcr0'
    const out = []
    for (const r of recs) {
      if (out.length >= window) break
      try { const { pcr0: p } = await recordPcrBy(r, subject, trusted, verify, reg); if (!deny.includes(p) && !out.some((x) => x[reg] === p)) out.push({ [reg]: p, measurement: r.measurement || {} }) } catch { /* not this one */ }
    }
    return out
  } catch { return [] }
}

/** The release of ONE value (a kernel's PCR0, a code's PCR16, …) by its log: { at, commit, logIndex } from the first record that names it and verifies here;
 *  null when none does. `at` and `commit` are signed; `logIndex` is where to look it up (the entry itself is not checked here). */
export async function releaseOf (subject, value, { fetchFn, verify = verifyAttestation, builders = null, records = null } = {}) {
  const reg = REGISTER_OF[subject] || 'pcr0', want = String(value || '').toLowerCase()
  const recs = (records || await subjectLog(subject, fetchFn ? { fetchFn } : {})).filter((r) => r && r.measurement && String(r.measurement[reg] || '').toLowerCase() === want)
  if (!recs.length) return null
  const trusted = builders || await trustedBuilders(await chainFromSite(fetchFn ? { fetchFn } : {}), { anchors: BUILD_ENCLAVE_PCR0, verify, max: Infinity })
  for (const r of recs) {
    try {
      await recordPcrBy(r, subject, trusted, verify, reg)
      const commit = String((r.source && r.source.commit) || '')
      if (/^[0-9a-f]{40}$/.test(commit) && Number.isFinite(r.at)) return { at: r.at, commit, logIndex: Number((r.rekor && r.rekor.logIndex) || 0) || null }
    } catch { /* not this one */ }
  }
  return null
}

/** The PCR0s of the newest `window` images of `subject` whose records verify here (never the denied). Never throws. */
export async function followedImages (subject, opts = {}) {
  if (subject === 'cloud-device') return followedDevices(opts)
  return subject in REGISTER_OF || subject === 'cloud-device-kernel' ? [] : (await followedImageRecords(subject, opts)).map((x) => x.pcr0)
}
/** The cloud devices the logs vouch for, as image ids: each followed kernel with each followed code, then the whole images from before. */
export async function followedDevices (opts = {}) {
  const { kernels, codes, ...o } = opts, given = !!o.records // given records (a test, or a caller with the log in hand): its own kernels and codes too
  const [k, c, whole] = await Promise.all([followedImageRecords('cloud-device-kernel', given ? { ...o, records: kernels || [] } : o), followedImageRecords('cloud-device-code', given ? { ...o, records: codes || [] } : o), followedImageRecords('cloud-device', o)])
  return [...k.flatMap((x) => c.map((y) => imageId(x.pcr0, y.pcr16))), ...whole.map((x) => x.pcr0)]
}

/** An attestation check for a tools-enclave image + one tool register: the pins first; on "not this build", the followed images, each
 *  PCR0 paired with ITS register (never mixed). `check(pcr0List, registerList)` → the verified document (throws as verifyAttestation). */
export async function checkToolPaired (check, pins, register, { follow = followedImageRecords } = {}) {
  // the pins two at a time (pinSets.js): a list of every build whose stored work must stay readable is longer than the verifier's
  // rollover cap, and handed whole it refused every document
  try { return await checkPinSets(check, pins.pcr0, pins.register, register) } catch (e) {
    if (!follow || !/PCR\d+ mismatch/.test(String((e && e.message) || e))) throw e
    const pairs = (await follow('tools-enclave')).map((m) => ({ p0: m.pcr0, reg: String((m.measurement && m.measurement['pcr' + register]) || '').toLowerCase() })).filter((x) => /^[0-9a-f]{96}$/.test(x.reg))
    if (!pairs.length) throw e
    let doc
    try { doc = await check(pairs.map((x) => x.p0), pairs.map((x) => x.reg)) } catch { throw e } // neither: the pins' own reason
    const g0 = String(doc.pcrs[0] || '').toLowerCase(), gR = String(doc.pcrs[register] || '').toLowerCase()
    if (!pairs.some((x) => x.p0 === g0 && x.reg === gR)) throw new Error('attestation: the image and the tool register are from different releases')
    return doc
  }
}

/** The PCR0s an attestation of `subject` may name: this build's pins, then the followed images. */
export async function acceptedImages (subject, pins, opts = {}) {
  const deny = IMAGE_DENY[subject] || []
  const own = (pins || []).map((x) => String(x).toLowerCase()).filter((x) => !deny.includes(x))
  const more = (await followedImages(subject, opts)).filter((x) => !own.includes(x))
  return [...own, ...more]
}
