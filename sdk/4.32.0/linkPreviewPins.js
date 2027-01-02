// linkPreviewPins.js — WHICH tools-enclave builds may have made a link preview (docs/link-previews.md). A device draws a preview
// only if its attestation names one of these images (PCR0) AND one of these link_meta tool blobs (register 22) — or an image the
// tools enclave's public release log names, each PCR0 paired with ITS register (followImage.js checkToolPaired; the newest two).
//
// A release adds its values here and KEEPS the old ones for as long as
// previews made by them should still be drawn: a stored preview is checked as of its own time, and the release log vouches only
// for the newest two images. A preview that no longer verifies is drawn as the bare link card — never on trust.
// The list may grow past two: it is checked two at a time (pinSets.js).
export const LINK_PREVIEW_PINS = Object.freeze({
  // aa6c9bd5 (2026-12-21, at 55749615; build enclave PASS, Rekor 4524439292): the first image with the link reader (register b3ee74a8)
  // 4ee6663f (2026-12-21, at fdf82df6; Rekor 4525728146): the page read to 2 MB (YouTube), the preview crawler names (X, the New York
  // Times, Reddit), a page that gives only its own name is no preview — the link reader's register 5645b440. Pairs by position.
  // + 9d0d9f09 (2026-12-25, a1943c72; Rekor 4584331989): render_app (look_at_app) beside the five; this tool's register unchanged.
  pcr0: Object.freeze(['9d0d9f09b868c5fb6966101f1d31f520a5ea73e0686108d5cd84b2043d8d19f9821df31c1ac32f0889fcc048f1ae98ba', '4ee6663f9d04160fcdb86d18e630db1bb65cbb5812575cb98c49d2458bfebb6ce2ff4225dce2ac76d9d66c09b4ffeb71', 'aa6c9bd58c2e03863a1e01eeb17b685059a67526b46e9dd21e1ff08a24601108342c8abe069a531baf62cc9696c87d67']),
  register: Object.freeze(['5645b440a602a7f8d246e532a77f2150851b28e481c34bfdb23f5a46905ba60baac2af4d3c22f13b39b10371e8ce5c15', '5645b440a602a7f8d246e532a77f2150851b28e481c34bfdb23f5a46905ba60baac2af4d3c22f13b39b10371e8ce5c15', 'b3ee74a8038d295e983a3cc73ad3f000b4e0a5bdf7bd49067f246070da66f057deb8ff414c8cb8fe781320bd9714b01b']),
})
