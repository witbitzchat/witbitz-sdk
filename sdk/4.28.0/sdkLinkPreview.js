// sdkLinkPreview.js — LINK PREVIEWS from a builder's page (docs/link-previews.md; the owner, 2026-12-21: "the SDK's space.linkPreview
// — do it"). The Spaces app's own engine (linkPreview.js makePreview / verifyPreview): the SENDING device asks the tools enclave once
// (sealed to its attested key; the Space server relays ciphertext), the enclave fetches and reads the page and attests what it found,
// and every READER checks that attestation itself before it draws anything — the people who receive it never contact the site.
//
//   await space.linkPreview(url)            → { url, final, title, description, site, image: { w, h, b64 } | null, preview }
//                                             checked here before it is handed over; needs a signed-in session (it is counted
//                                             to the account), never in a temporary Space. Throws with `code`:
//                                             invalid_argument · temporary_room · sign_in_required · link_preview_unavailable
//                                             (previews cannot be made right now — back off) · no_preview (this link gives none)
//   await space.send(text, { preview })      the message carries it (the result above, or its `.preview`); its link must be in `text`
//   await space.readPreview(message)        → { url, final, title, description, site, image: { w, h, b64 } | null } | null —
//                                             VERIFIED here (the attestation, the link is in the message, made within a day of it);
//                                             the picture only when it hashes to what the enclave attested, else image: null
//
// A Lane takes the same three. The app makes a preview only while its "Link previews" switch is on; a builder asks when it wants one.

import { makePreview, verifyPreview, previewForMessage, linksIn, previewable, previewBytes } from './linkPreview.js'

const fail = (code, message) => Object.assign(new Error('witbitz: ' + message), { code })
const stdB64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
const urlOf = (statement) => { try { const st = JSON.parse(statement); return st && typeof st.url === 'string' ? st.url : '' } catch { return '' } }
const shape = (st, image) => ({ url: st.url, final: st.final || st.url, title: st.title || '', description: st.desc || '', site: st.site || '', image })

/** The wire form a message carries, from linkPreview()'s result or its `.preview`; refused unless its link is in `text`. */
export function previewForSend (preview, text) {
  const wire = preview && preview.preview && typeof preview.preview === 'object' ? preview.preview : preview
  if (!wire || typeof wire !== 'object' || typeof wire.statement !== 'string' || typeof wire.att !== 'string' || !wire.statement || !wire.att) throw fail('invalid_argument', 'preview takes what space.linkPreview(url) returned')
  const url = urlOf(wire.statement)
  if (!url || !linksIn(String(text || '')).includes(url)) throw fail('invalid_argument', 'the preview is of a link that is not in this message')
  const im = wire.image
  if (im && !(Number.isInteger(im.w) && Number.isInteger(im.h) && typeof im.b64 === 'string' && im.b64)) throw fail('invalid_argument', 'the preview\'s picture is not as linkPreview() made it')
  return { statement: wire.statement, att: wire.att, ...(im ? { image: { w: im.w, h: im.h, b64: im.b64 } } : {}) }
}

export class SpaceLinkPreviews {
  /** @param {object} space the Space or Lane; @param {object} [deps] injectable engine (tests): { makePreview, verifyPreview, pins, root, now } */
  constructor (space, deps = {}) {
    this._s = space
    this._d = { makePreview, verifyPreview, pins: undefined, root: undefined, ...deps }
  }

  async make (url) {
    if (this._s && typeof this._s._needKey === 'function') this._s._needKey('link previews') // in a vault: refused by name — the sign-in a preview is counted to is the vault's
    const u = String(url || '').trim()
    if (!previewable(u)) throw fail('invalid_argument', 'only an https link gets a preview')
    if (String((this._s && this._s.room) || '').startsWith('tmp-')) throw fail('temporary_room', 'a temporary Space makes no link previews — the Spaces app never does')
    const wb = this._s._wb
    if (!wb || typeof wb._auth !== 'function') throw fail('sign_in_required', 'sign in first — a link preview is counted to an account')
    const idToken = wb._auth('a link preview is counted').idToken
    let made
    try { made = await this._d.makePreview(u, { client: this._s._client, idToken, pins: this._d.pins, root: this._d.root, ...(this._d.now ? { now: this._d.now } : {}) }) } catch (e) {
      if (e && e.code) throw e
      const why = String((e && e.message) || e)
      throw Object.assign(fail(e && e.unavailable ? 'link_preview_unavailable' : 'no_preview', why), e && e.status ? { status: e.status } : {})
    }
    const image = made.image ? { w: made.image.w, h: made.image.h, b64: stdB64(made.image.bytes) } : null
    return { ...shape(made.st, image), preview: previewForMessage(made) }
  }

  async read (message) {
    const pv = message && message.preview
    if (!pv || typeof pv !== 'object' || typeof pv.statement !== 'string' || typeof pv.att !== 'string') return null
    const text = String(message.text || ''), at = Number.isFinite(message.ts) ? message.ts : undefined
    const trust = { pins: this._d.pins, root: this._d.root }
    let v
    try { v = await this._d.verifyPreview({ statement: pv.statement, att: pv.att }, { text, at, ...trust }) } catch { return null }
    if (!v || !v.ok) return null
    let image = null
    if (v.st.image && pv.image && typeof pv.image === 'object') {
      try {
        const b64 = typeof pv.image.b64 === 'string' && pv.image.b64 ? pv.image.b64 : (await this._s.attachment({ ...pv.image, mime: 'image/jpeg' })).b64
        const ok = await this._d.verifyPreview({ statement: pv.statement, att: pv.att }, { text, at, imageBytes: previewBytes(b64), ...trust })
        if (ok && ok.ok) image = { w: v.st.image.w, h: v.st.image.h, b64 }
      } catch { image = null } // not readable, or not the enclave's: the card without its picture
    }
    return shape(v.st, image)
  }
}
