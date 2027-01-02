// deviceImage.js — WHICH CLOUD DEVICE IS THIS? (docs/cloud-device-enclave-plan.md § 9). Pure; the apps, the SDK, the Space Lambda and the keeper
// share it, so there is one answer.
//
// Until 2026-12-26 a device was its image, one PCR0. Now its image can be a KERNEL — the supervisor and Node, no device code — that loads Star's
// code at boot and measures it into PCR16. So an IMAGE ID is either
//   "<pcr0>"            a whole image, its code inside (cd-7855aa31 and before), or
//   "<pcr0>+<pcr16>"    a kernel AND the code it loaded.
// ⛔ A kernel's PCR0 alone names no device: it runs whatever the host gives it. So a document that carries a loaded register is never accepted as
//   a whole image, whatever lists its PCR0 (idOfDoc, checkImage) — one bare entry somewhere must not vouch for any code.
export const CODE_PCR = 16
const HEX = /^[0-9a-f]{96}$/, ZERO = '0'.repeat(96)
const low = (v) => String(v || '').toLowerCase()

/** "<pcr0>" | "<pcr0>+<pcr16>" → { pcr0, code: '' | pcr16 }, or null when it is neither. */
export function parseImage (id) {
  const [pcr0, code, more] = low(id).split('+')
  return HEX.test(pcr0) && more === undefined && (code === undefined || (HEX.test(code) && code !== ZERO)) ? { pcr0, code: code || '' } : null
}
export const imageId = (pcr0, code = '') => { const p = parseImage(code ? `${low(pcr0)}+${low(code)}` : low(pcr0)); return p ? (p.code ? `${p.pcr0}+${p.code}` : p.pcr0) : '' }

/** The image a VERIFIED document says it is ('' when it names none). */
export function idOfDoc (doc) {
  const p = (doc && doc.pcrs) || {}, code = low(p[CODE_PCR])
  return imageId(p[0], code && code !== ZERO ? code : '')
}

/** Check a document against accepted image ids, each ON ITS OWN (a set per register would let one image's kernel pass with another's code).
 *  `verify(expectedPCRs)` → the verified document, or throws. → the document; throws the last reason. */
export async function checkImage (verify, ids) {
  let last = new Error('no cloud device image is accepted here')
  for (const id of ids || []) {
    const im = parseImage(id); if (!im) continue
    try {
      const doc = await verify({ 0: [im.pcr0], ...(im.code ? { [CODE_PCR]: [im.code] } : {}) })
      if (idOfDoc(doc) !== imageId(im.pcr0, im.code)) throw new Error('attestation: the device loaded code this app does not know')
      return doc
    } catch (e) { last = e }
  }
  throw last
}

/** An image as the KEEPER lists it: 96 hex characters either way (cloud-device/keeper.mjs PCR_RE). A whole image is its PCR0, as always; a kernel
 *  with its code is a hash of both — so a keeper from before the loader takes the list, and simply never matches it. */
export async function keeperEntry (id) {
  const im = parseImage(id); if (!im) return ''
  if (!im.code) return im.pcr0
  const h = new Uint8Array(await crypto.subtle.digest('SHA-384', new TextEncoder().encode(`witbitz-cloud-device\n${im.pcr0}\n${im.code}`)))
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('')
}
export const keeperList = async (ids) => [...new Set((await Promise.all((ids || []).map(keeperEntry))).filter(Boolean))]

// THE CLOUD DEVICES AN ACCOUNT ACCEPTED beyond those its app names: [{ id, at }] in its sealed `builds` doc (trustedBuilds.js, the SDK's sdkBuilds.js)
export const DEVICES_MAX = 8 // the keeper takes 16 images: these and the app's own
/** Lists of accepted cloud devices → their union, the newest last, no more than the keeper takes. */
export const mergeDevices = (...lists) => {
  const m = new Map()
  for (const e of lists.flatMap((l) => (Array.isArray(l) ? l : []))) if (e && parseImage(e.id) && Number.isFinite(+e.at) && !(m.get(e.id) >= +e.at)) m.set(e.id, +e.at)
  return [...m].map(([id, at]) => ({ id, at })).sort((a, b) => a.at - b.at).slice(-DEVICES_MAX)
}
