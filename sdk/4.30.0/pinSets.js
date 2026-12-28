// pinSets.js — A LONG LIST OF ACCEPTED BUILDS, CHECKED IN THE SETS THE VERIFIER TAKES.
//
// nitroVerify.js refuses a pin that names more than two values (MAX_PIN_SET: a rollover is {outgoing, incoming}) BEFORE it
// compares anything. That cap is right for what may SERVE now. But a list of builds whose stored work must stay readable grows
// with every release — safeMediaPins.js keeps each build that ever made a safe copy, so old copies stay drawable. Handed whole
// to the verifier, a list of three or more refused every document: "PCR0 pins 5 values; at most 2" (found 2026-12-21 against the
// live tools enclave — Safe media could neither make a copy nor verify one since the third build was pinned, 2026-11-13;
// connections.js met the same on 10-21 and cloudDeviceSeal.js on 11-24).
//
// So: the same lists, tried two at a time. Nothing more is accepted than the lists name; no check is skipped.
//
//   checkPinSets(check, pcr0List, registerList, register) → the verified document, or throws the verifier's own reason
//   check(pcr0Set, registerSet) verifies ONE document against at most two images and at most two tool blobs.
export const PIN_SET = 2 // nitroVerify.js MAX_PIN_SET (held equal by pinSets.test)

const setsOf = (list) => { const l = Array.isArray(list) ? list : [], out = []; for (let i = 0; i < l.length; i += PIN_SET) out.push(l.slice(i, i + PIN_SET)); return out }
const msg = (e) => String((e && e.message) || e)

export async function checkPinSets (check, pcr0, registers, register) {
  const images = setsOf(pcr0), tools = setsOf(registers)
  // nothing pinned: said as a mismatch, so a caller that also follows released images goes on to them
  let miss = new Error('attestation: PCR0 mismatch\n  expected one of this app\'s pinned builds (it pins none)')
  if (!images.length || !tools.length) throw miss
  const toolMiss = new RegExp('PCR' + Number(register) + ' mismatch')
  for (const im of images) {
    let imageHere = false
    for (const tl of tools) {
      try { return await check(im, tl) } catch (e) {
        const m = msg(e)
        if (/PCR0 mismatch/.test(m)) { miss = e; break } // the image is not in this set: the next set of images
        if (toolMiss.test(m)) { miss = e; imageHere = true; continue } // the image is; its tool blob may be in the next set
        throw e // a bad signature, a wrong nonce, an expired chain: never retried
      }
    }
    if (imageHere) break // the document's image was found and none of the tool blobs is its: no other image set can match
  }
  throw miss
}
