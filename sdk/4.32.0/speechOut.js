// speechOut.js — text read aloud (the Spaces app's "Play aloud" on a bubble, and the SDK's wb.speak()): the bubble's text read by Tinfoil's attested speech model, billed to the account's
// OWN capped key, exactly like press-to-talk the other way round (agent/sttKey.mjs § SPEECH OUTPUT; docs/stt-cloud.md §
// Speech output). The page POSTs the text STRAIGHT to the attested host and plays what comes back; our servers see
// neither the text nor the audio.
//
// Measured 2026-10-03: voxtral-tts bills $0.002 PER REQUEST whatever the length; a sentence answers in ~1.8 s, 1,500
// characters in ONE request take 15 s and arrive all at once. So a long message is cut into chunks at sentence ends — a
// SHORT first chunk for a quick first sound, larger ones after — and each chunk is fetched one ahead while the previous
// plays. A paragraph-long bubble is 2–4 requests, under a cent.
//
// ⚑ Neither speech model has Hebrew (their own transcriber hears a stuck syllable / mangled words back). Hebrew-dominant
//    text is REFUSED with `no_hebrew` before any spend, so the person gets a sentence instead of gibberish and a charge.
//
// One module for both: the app's ttsPlay.js adds its surface stamp, the SDK's sdkSpeech.js its own key (sdk-assistant.md#speak).

// THE ENDPOINT IS PINNED HERE, as press-to-talk's (sttCloud.js STT_URL): the key comes from op:'tts', where the TEXT goes does
// not — the answer's `url` is ignored. And the page checks the key's evidence itself before any text goes (voiceAttest.js).
import { checkSpeechKey } from './voiceAttest.js'
export const TTS_URL = 'https://inference.tinfoil.sh/v1/audio/speech'
// a tenth of a second of silence (8 kHz, 8-bit WAV) — what self.unlock plays inside a tap
const SILENCE_WAV = 'data:audio/wav;base64,' + (typeof btoa === 'function' ? btoa(String.fromCharCode(82, 73, 70, 70, 36, 3, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, 100, 97, 116, 97, 0, 3, 0, 0) + String.fromCharCode(128).repeat(768)) : '')

export const FIRST_CHUNK = 240 // characters: a quick first sound (~2 s)
export const CHUNK = 900 // characters: the later chunks (~8 s of generation each, fetched while the previous plays)
const KEY_SLACK_MS = 10 * 60_000 // ask for a new key this long before the old one expires (as sttCloud does)

// Split at sentence ends (., !, ?, Hebrew/Arabic full stops, newlines), the first piece short, the rest up to CHUNK; a
// sentence longer than a chunk is split at a space. Markdown is read as text: code fences and headings lose their marks.
export function chunkText (text, { first = FIRST_CHUNK, max = CHUNK } = {}) {
  const t = String(text || '').replace(/```[\s\S]*?```/g, ' code block ').replace(/^#+\s*/gm, '').replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim()
  if (!t) return []
  const sentences = t.match(/[^.!?؟。\n]+[.!?؟。]*\s*/g) || [t]
  const out = []; let cur = ''
  const limit = () => (out.length === 0 ? first : max)
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = '' }
  for (let s of sentences) {
    while (s.length > limit()) { // a run-on sentence: cut at the last space before the limit
      const room = limit() - cur.length
      if (room < 40) { push(); continue }
      const cut = s.lastIndexOf(' ', room); const at = cut > 20 ? cut : room
      cur += s.slice(0, at); push(); s = s.slice(at).trimStart()
    }
    if (cur && cur.length + s.length > limit()) push()
    cur += s
  }
  push()
  return out
}

// Hebrew-dominant? (letters only: a Hebrew message with Latin product names is still Hebrew; an English message quoting a
// Hebrew word is still English.)
export function isHebrew (text) {
  const he = (String(text || '').match(/[֐-׿]/g) || []).length
  const latin = (String(text || '').match(/[A-Za-z]/g) || []).length
  return he > 0 && he >= latin
}

/** createTtsPlayer({ getKey, fetchImpl, AudioImpl, now, URLImpl }) → { play(text), stop(), playing }.
 *  getKey() → { key, model, voice, expiresAt, v3 } from op:'tts' (its `url` is not used: TTS_URL). play() resolves when the whole text has played (or
 *  rejects: `no_hebrew`, `empty`, a fetch/HTTP failure); stop() ends playback and aborts fetches in flight. */
// an aside whose audio is not ready by then is passed over (self.stream). 1200 until 2026-12-30: the speech model takes 1–2.5 s for a short line,
// so every narration line was passed over (the owner: "No narration"); what keeps a line from being stale is the answer queued after it
export const ASIDE_READY_MS = 4000
// THE NARRATION'S COMMON LINES, MADE ONCE (prefetch): a line said again plays at once — its audio is kept for the page's life
const ASIDE_KEEP_MAX = 24, ASIDE_KEEP_CHARS = 48

export function createTtsPlayer ({ getKey, checkKey = checkSpeechKey, fetchImpl = (...a) => globalThis.fetch(...a), AudioImpl = globalThis.Audio, now = () => Date.now(), URLImpl = globalThis.URL, asideReadyMs = ASIDE_READY_MS } = {}) {
  let keyEpoch = 0, key = null, session = 0, audio = null, ctrl = null
  const self = { playing: false }
  // ⛔ ONE KEY AT A TIME (2026-12-30: the account's six speech keys of the hour were spent, and Play aloud said "Couldn't read this aloud
  //   right now"): Talk to Star warms the key and makes four narration lines in the same moment, and a 402 is seen by every sentence in
  //   flight — each asked for a key of its own while none was held. Asks that overlap now share one.
  let keyAsk = null, refused = '' // the key last refused (401/402/403): a kept copy of it is not handed back (space.js keeps one across launches)
  const freshKey = async () => {
    if (key && Date.parse(key.expiresAt) - now() >= KEY_SLACK_MS) return key
    if (!keyAsk) {
      const epoch = keyEpoch
      const ask = keyAsk = (async () => { const k = await getKey({ not: refused }); await checkKey(k); if (epoch !== keyEpoch) throw new Error('speech payer changed'); key = k; return k })() // checkKey throws voice_unattested: no text is sent
      ask.then(() => { if (keyAsk === ask) keyAsk = null }, () => { if (keyAsk === ask) keyAsk = null })
    }
    return keyAsk
  }
  const fetchChunk = async (text, k, signal) => {
    const r = await fetchImpl(TTS_URL, { method: 'POST', headers: { authorization: 'Bearer ' + k.key, 'content-type': 'application/json' }, body: JSON.stringify({ model: k.model, input: text, ...(k.voice ? { voice: k.voice } : {}), response_format: 'mp3' }), signal })
    if (!r.ok) { if (r.status === 401 || r.status === 402 || r.status === 403) { refused = String(k.key || ''); if (key === k) key = null }; throw Object.assign(new Error('speech ' + r.status), { code: 'http_' + r.status }) }
    return r.blob()
  }
  const playBlob = (blob, signal) => new Promise((resolve, reject) => {
    const url = URLImpl.createObjectURL(blob)
    // the unlocked player when there is one (self.unlock — the same element played again needs no new tap), else a new one
    let a
    if (unlocked) { a = unlocked; try { a.src = url } catch { /* */ } } else a = new AudioImpl(url)
    audio = a
    const done = (err) => { try { URLImpl.revokeObjectURL(url) } catch { /* */ } if (audio === a) audio = null; err ? reject(err) : resolve() }
    a.onended = () => done(); a.onerror = () => done(Object.assign(new Error('audio failed'), { code: 'audio' }))
    if (signal) signal.addEventListener('abort', () => { try { a.pause() } catch { /* */ } done(Object.assign(new Error('stopped'), { code: 'stopped' })) }, { once: true })
    Promise.resolve(a.play()).catch((e) => done(Object.assign(e || new Error('play refused'), { code: 'play' })))
  })
  // THE KEY READY BEFORE THE FIRST SENTENCE (Talk to Star calls it while Star thinks): a key is minted and its model attested once
  self.warm = () => freshKey().then(() => true, () => false)
  // the narration's lines, kept by their words (short ones only); a failed one is forgotten, so the next use asks again
  const asideKept = new Map()
  const keptAside = (text) => {
    if (text.length > ASIDE_KEEP_CHARS) return null
    let p = asideKept.get(text)
    if (!p) {
      if (asideKept.size >= ASIDE_KEEP_MAX) asideKept.delete(asideKept.keys().next().value)
      p = freshKey().then((k) => fetchChunk(text, k, null))
      p.catch(() => { if (asideKept.get(text) === p) asideKept.delete(text) })
      asideKept.set(text, p)
    }
    return p
  }
  // ⛔ ONE PLAYER, UNLOCKED BY A TAP (the owner, 2026-12-30, the web app on an iPhone: "I don't hear it with the earpiece" — every line of
  //   Talk to Star played its whole length without a sound, while Play aloud, started by a tap, is heard): iOS lets a web page's audio
  //   be heard only from a player a tap started. Talk to Star speaks seconds after any tap, through a new player per line. unlock(),
  //   called inside the tap that starts the conversation, plays a moment of silence on one player; every line after is played on it.
  let unlocked = null
  self.unlock = () => {
    try {
      if (!unlocked) unlocked = new AudioImpl(SILENCE_WAV)
      else unlocked.src = SILENCE_WAV
      const p = unlocked.play(); if (p && p.catch) p.catch(() => {})
      return true
    } catch { return false }
  }
  /** Diagnostics: the player now playing — was it the unlocked one, is it moving, is it muted. */
  self.audioState = () => { const a = audio; return a ? { unlocked: a === unlocked, paused: !!a.paused, at: Math.round((Number(a.currentTime) || 0) * 10) / 10, muted: !!a.muted, volume: a.volume } : { unlocked: !!unlocked, none: true } }
  /** Make these lines' audio now (Talk to Star, while Star thinks): said later, they play at once. */
  self.prefetch = (lines) => { for (const t of lines || []) { try { const p = keptAside(String(t)); if (p) p.catch(() => {}) } catch { /* */ } } }
  self.stop = () => { session++; self.playing = false; try { ctrl && ctrl.abort() } catch { /* */ } ctrl = null; try { audio && audio.pause() } catch { /* */ } audio = null }
  self.resetKey = () => { keyEpoch++; key = null; keyAsk = null; self.stop() }
  self.play = async (text) => {
    self.stop()
    if (isHebrew(text)) throw Object.assign(new Error('Hebrew is not supported by the speech model'), { code: 'no_hebrew' })
    const chunks = chunkText(text)
    if (!chunks.length) throw Object.assign(new Error('nothing to read'), { code: 'empty' })
    const mine = ++session; ctrl = new AbortController(); const signal = ctrl.signal
    self.playing = true
    try {
      let k = await freshKey()
      if (session !== mine) return
      // ⛔ A KEY'S CAP IS NOT THE END OF THE READING (side sweep: read-aloud-key-cap-restarts-long-reply): every chunk of one reading
      //   used one capped key; its 402 cleared the key and ended playback, and the next Play started again at chunk one — a reply
      //   longer than one key's allowance stopped at the same place every time. A 402 now takes a NEW key (op 'tts' — its own hourly
      //   limit bounds this) once, and the same chunk is asked again; a chunk asked with an older key just goes again on the new one.
      let renewing = null
      const fetchRenewing = async (text) => {
        const used = k
        try { return await fetchChunk(text, used, signal) } catch (e) {
          if (!(e && /^http_40[123]$/.test(e.code)) || session !== mine) throw e // …and one that is dead (401/403), as the stream below
          if (k === used) { renewing = renewing || freshKey().then((nk) => { k = nk; renewing = null; return nk }, (er) => { renewing = null; throw er }); await renewing }
          if (session !== mine) throw Object.assign(new Error('stopped'), { code: 'stopped' })
          return fetchChunk(text, k, signal)
        }
      }
      let next = fetchRenewing(chunks[0])
      for (let i = 0; i < chunks.length; i++) {
        const blob = await next
        if (session !== mine) return
        next = i + 1 < chunks.length ? fetchRenewing(chunks[i + 1]) : null // one ahead, while this one plays
        if (next) next.catch(() => {}) // judged when awaited; never an unhandled rejection
        await playBlob(blob, signal)
        if (session !== mine) return
      }
    } catch (e) {
      if (session === mine && e && e.code !== 'stopped') throw e
    } finally { if (session === mine) { self.playing = false; ctrl = null } }
  }
  // A STREAM (Talk to Star, talkMode.js): sentences arrive while the reply is still being written. Each is fetched the moment it arrives and
  // they play in order, so the first sound comes after the first sentence, not after the whole reply. → { push(text), end(), done } —
  // done settles once everything pushed has played; stop() ends it (done then resolves). A Hebrew sentence ends it with `no_hebrew`.
  self.stream = ({ onFirstSound, onSkip } = {}) => {
    self.stop()
    const mine = ++session; ctrl = new AbortController(); const signal = ctrl.signal
    self.playing = true
    const items = []; let ended = false, failure = null, wake = null
    const fetchRenewing = async (c) => { // a refused key (401/402/403 — fetchChunk forgets it) is replaced once, and the chunk asked again
      const k = await freshKey()
      try { return await fetchChunk(c, k, signal) } catch (e) {
        if (!(e && /^http_40[123]$/.test(e.code)) || session !== mine) throw e
        return fetchChunk(c, await freshKey(), signal)
      }
    }
    const notify = () => { if (wake) { const w = wake; wake = null; w() } }
    signal.addEventListener('abort', notify, { once: true }) // stop() while it waits for the next sentence: done settles
    // AN ASIDE (Talk to Star's narration — "Searching your Spaces."): said only while it is still news. The owner, 2026-12-29: "the
    // narration makes sound a long time after the turn is finished" — each line waited for its own audio and the answer waited behind it.
    // An aside is passed over once the answer's words are queued after it, or when it cannot start within ASIDE_READY_MS of being
    // pushed (its audio is late, or another line played meanwhile); a failed aside is no failure of the reply.
    const answerAfter = (j) => items.slice(j).some((x) => !x.aside)
    // ⛔ ONE SENTENCE THAT FAILS IS NOT THE END OF THE ANSWER (the owner, 2026-12-29: "I cannot hear the talk" → "It sometimes works and
    //   sometimes not"): a chunk refused because the key's allowance ran out (402) — or any one failed request — ended the whole stream
    //   silently while the screen said "Star is speaking". As play() does, a refused key is replaced once and the chunk asked again; a
    //   sentence that still fails is passed over (onSkip says why) and the rest is read. Nothing read at all → that failure ends it.
    let played = 0, lastFail = null
    const run = (async () => {
      let i = 0, first = true
      for (;;) {
        if (session !== mine) return
        if (failure) throw failure
        if (i >= items.length) { if (ended) { if (!played && lastFail) throw lastFail; return } await new Promise((r) => { wake = r }); continue }
        const it = items[i++]
        let blob
        if (it.aside) {
          const left = asideReadyMs - (Date.now() - it.at)
          if (answerAfter(i) || left <= 0) continue // the answer is here, or it is no longer news (a line before it played long)
          blob = await Promise.race([it.p.catch(() => null), new Promise((r) => setTimeout(() => r(null), left))])
          if (!blob || answerAfter(i)) continue
        } else {
          blob = await it.p.catch((e) => { if (session === mine && !(e && e.code === 'stopped')) { lastFail = e; try { onSkip && onSkip(e) } catch { /* */ } } return null })
          if (!blob) continue
        }
        if (session !== mine) return
        if (first) { first = false; try { onFirstSound && onFirstSound() } catch { /* */ } }
        await playBlob(blob, signal)
        played++
      }
    })()
    const done = run.catch((e) => { if (session === mine && e && e.code !== 'stopped') throw e }).finally(() => { if (session === mine) { self.playing = false; ctrl = null } })
    return {
      push (text, { aside = false } = {}) {
        if (session !== mine || ended) return
        if (isHebrew(text)) { if (aside) return; failure = Object.assign(new Error('Hebrew is not supported by the speech model'), { code: 'no_hebrew' }); notify(); return }
        for (const c of chunkText(text)) { const p = (aside && keptAside(c)) || fetchRenewing(c); p.catch(() => {}); items.push({ p, aside: !!aside, at: Date.now() }) }
        notify()
      },
      end () { ended = true; notify() },
      done,
    }
  }
  return self
}
