// spaces/public/codeSent.js — did a prompt reach the computer? For a turn whose REQUEST failed.
//
// A turn POST answers only when the model has finished, so on a long run it outlives the connection that carried it: the
// phone sleeps, the relay redials, a minute offline and the transport gives up on it (codeTransport.js GIVE_UP_MS) — while
// the computer is still working on the prompt. The page used to take that as a failed send and put the prompt back in the
// box (the owner: "When there is a long run I sometimes get my prompt back in the input box"). Now it asks the computer
// first: a prompt it has is a turn that ran or is running. Pure: no DOM.

import { splitPdfBlocks } from './pdfText.js'
import { unwrapJsonMessage } from './opencodeWire.js'
import { parseAttachmentNote, shownName } from './codeAttachments.js'

export function providerRefusal(result) {
  const err = result?.info?.error
  return err ? unwrapJsonMessage(err.data?.message || err.message || err.name || 'the provider refused this turn') : ''
}

const words = (s) => String(s == null ? '' : s).trim()

/** The ids of the user messages there are now — taken when a prompt is sent. */
export const userIds = (messages) => new Set((Array.isArray(messages) ? messages : []).filter((m) => m && m.info && m.info.role === 'user' && m.info.id).map((m) => m.info.id))

/**
 * Is there a user message that was not there when the prompt was sent, carrying its words? (A prompt with only files has no
 * words, so history alone cannot confirm delivery.) `text` is what the person typed; the message may carry more after it (a PDF's text)
 * and a language line beside it, never less.
 */
// The files a user message carries: its file parts' names, and the PDFs read in the page (their text blocks name them —
// in a /command's synthetic expansion too).
/** The names a list of staged files goes out under (opencodeWire.partsFor's filename). */
export const sentNames = (list) => (Array.isArray(list) ? list : []).map((f) => String((f && f.name) || 'attachment'))
// …and the files the CONNECTOR saved (side sweep round 5): it replaces a document's file part with its saved-attachment note
// (codeAttachments.js), so those names are read from the note; an image keeps its part and is listed as `inline` — counted once.
// Names compare in the note's shown form (shownName), on both sides.
const namesOf = (m) => {
  const names = []
  for (const p of m.parts || []) {
    if (p?.type === 'file') names.push(shownName(String(p.filename || '')))
    else if (p?.type === 'text') {
      const note = p.synthetic ? parseAttachmentNote(p.text) : null
      if (note) { for (const e of note) if (!e.inline) names.push(e.name); continue }
      for (const d of splitPdfBlocks(words(p.text)).pdfs) names.push(shownName(String(d.name)))
    }
  }
  return names.sort()
}
// `files` (optional: the names of the files sent; side sweep round 3, code-attachment-delivery-matched-by-caption): when given,
// the message must carry exactly those files too — a caption alone confirmed files that never arrived, and a file-only
// prompt (no words) could never be confirmed. Without it, the words alone decide, as before.
export function promptLanded(messages, { knownUserIds, text, files }) {
  const known = knownUserIds instanceof Set ? knownUserIds : new Set()
  const want = words(text)
  const wantFiles = Array.isArray(files) ? files.map((f) => shownName(String(f || ''))).sort() : null
  if (!want && !(wantFiles && wantFiles.length)) return false
  const history = Array.isArray(messages) ? messages : []
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i], info = m?.info
    if (info?.role !== 'user' || !info.id) continue
    if (known.has(info.id)) break
    const saidIt = !want || (m.parts || []).some(p => p?.type === 'text' && !p.synthetic && (words(p.text) === want || splitPdfBlocks(words(p.text)).text === want))
    if (!saidIt) continue
    if (!wantFiles) return true
    const got = namesOf(m)
    if (got.length === wantFiles.length && got.every((n, j) => n === wantFiles[j])) return true
  }
  return false
}

/**
 * Has the prompt waiting on screen (`state.pending`) come back from the computer? By ITS message — the user ids known at send,
 * its words and files — not by the count of user messages, which another device's message raised as well and so cleared the
 * waiting prompt and its filenames (side sweep round 3: code-pending-attachment-cleared-by-unrelated-message). A pending
 * prompt that carries no `known` set falls back to the count (`shownUsers` = user messages drawn now).
 */
export function pendingEchoed(messages, pending, shownUsers) {
  if (!pending) return false
  if (!(pending.known instanceof Set)) return shownUsers > pending.users
  return promptLanded(messages, { knownUserIds: pending.known, text: pending.landed != null ? pending.landed : pending.text, files: pending.files })
}

export function firstOutputStarted(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.info?.role === 'user') break
    if (message?.parts?.some(part => part && part.type !== 'step-start')) return true
  }
  return false
}

/** In-memory failed submissions, scoped to the computer/session chosen by the caller. */
export class PendingCodeDrafts {
  constructor() { this.sessions = new Map(); this.sequence = 0 }
  list(key) { return [...(this.sessions.get(key)?.values() || [])] }
  get(key, id) { return this.sessions.get(key)?.get(id) || null }
  close() { this.closed = true; this.sessions.clear() }
  add(key, draft) {
    if (this.closed) return null
    const id = String(++this.sequence)
    if (!this.sessions.has(key)) this.sessions.set(key, new Map())
    this.sessions.get(key).set(id, { ...draft, id })
    return id
  }
  discard(key, id) {
    const queue = this.sessions.get(key)
    if (!queue?.delete(id)) return false
    if (!queue.size) this.sessions.delete(key)
    return true
  }
}
