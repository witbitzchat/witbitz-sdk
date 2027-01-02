// cloudDevicePins.js — WHICH cloud-device enclave images this build hands a Space to (docs/cloud-device-enclave-plan.md § 4). A
// request goes only to an attestation naming one of these PCR0s (and role "clouddevice"), sealed to its key. EMPTY = the EC2
// prototype (plain, through the Space Lambda) — until the first enclave image is reproduced, logged and pinned here; an image
// rollover names two (new first), then narrows.
// cd5 (2026-11-17, 96afffbe): the cloud device's image as REPRODUCED — 460b4daf: built twice on a fresh host and by the build enclave
// (ba3), the same context (08d727c8). Narrowed 2026-11-18 to it alone (197266f5, what the first host built, runs nowhere; KMS opens
// for 460b4daf alone).
// cd7 (2026-11-18, aaa48807, 2b142dad — reproduced by the build enclave, a throwaway host and this host once its builder was fresh;
// the host first built cb790fd4 from a stale BuildKit builder, c0a6f94bf): a hosted-app account served as the hosted app; a split Space keeps only its user share, the app half asked
// per wake with the member's proof (cloud-device/apps.mjs). Rollover: cd7 first, cd5 until the switch has run; narrow at the next release.
// cd8 (2026-11-18, 9e8a2d45, bc8f09da): cd7 + the hosted app's vault in its egress (cd7 could not sign a hosted account in). Rollover:
// cd8 first, cd7 (running since 08:59Z) until the switch; cd5 runs nowhere (KMS dropped it).
// cd9 (2026-11-18, 655ddf95, f80f246b — reproduced twice on the host and by the build enclave, Rekor 3976675384): the image on Debian 13
// (trixie) — the Sentinel family's first; and the 11-18 sweep's scope rules (no lanes, no links, people counted for solo; a tick
// re-checks and lets go). Running since 2026-11-18 ~20:00Z; narrowed the same day to it alone (cd8 runs nowhere; KMS {cd9}).
// cd10 (2026-11-21, c3a286c3, 1c348ebf — reproduced twice on the host and by the build enclave, Rekor 4033371976): an attested
// Space can be kept always on (the device enrols in it as platform 'clouddevice', its key bound to this enclave's attestation);
// the 11-21 sweep's lane mark and kept-Space rules. Running since 2026-11-21 15:4xZ (end-to-end PASS); narrowed the same day to it alone (cd9 runs nowhere; KMS {cd10}).
// cd11 (2026-11-23, 275454ac, b2505169 — reproduced twice on the host and by the build enclave, Rekor 4050389884): it seals turns only to
// turn-enclave builds the owner accepted (the phone hands the account's list; a refused build makes the Space wait — docs/cloud-device.md
// § 4.9) and the 11-22 sweep's scope fixes. Switched with no Official release first — the apps followed its release record
// (followImage.js); end to end PASS, and the pause proven live. Narrowed the same day to it alone (cd10 runs nowhere; KMS {cd11}).
// cd13/cd14 (2026-11-23/24): the always-on agent (no drafts, held tasks, endHeld); cd14 ran on its release record alone.
// cd15 (2026-11-24, 25a6cbc9 — reproduced twice on the host and by the build enclave): an always-on Space as an outside agent of a
// private room, like Grok Bot (the owner: "Like grokbot") — door request `report`, the answer also sent into that room's door
// (cloud-device/report.mjs), agents.witbitz.chat in its egress. Rollover: cd15 first, cd14 until the switch; narrow at the next release.
// cd16 (2026-11-25, 63d78329 — reproduced twice on the host and by the build enclave, Rekor 4102269470): the SDK opens a split-key
// Enclave Space (the hosted vault's enc mark is read; the room is routed to the enclave) — a hosted Enclave Space can be kept always on.
// Rollover: cd16 first, cd15 until the switch; narrow at the next release.
// cd17 (2026-11-25, 28779188 — PASS Rekor 4111966802): the device's trail reaches the `logs` op. cd18 (2026-11-25, 234eed2e — PASS on a
// fresh build-enclave boot, Rekor 4112152120): a hosted sign-in acts on the hosted app's own Sentinel account (an own agent's report
// came back). cd19 runs and KMS opens for cd19. Devices on an older release follow it by its record (followImage FOLLOW_WINDOW).
// cd-7b15ae9b (2026-12-04, 7b15ae9b, e905d892 — reproduced twice on the host and by the build enclave, Rekor 4252883610): the Sentinel
// supervisor's ML-KEM-768 key beside its P-384 share key (the post-quantum plan, part 4). Running since 13:04Z; narrowed the same day to it
// alone (a0f36722 and d89c0daf run nowhere; KMS {e905d892}).
// cd-8b34ea3b (2026-12-26, 8b34ea3b — reproduced twice on the host and by the build enclave, Rekor 4591219009): Star's copy of the room list
// (docs/personal-agent.md § 10.9). Running since 05:44Z, after Official v521 / hosted v442 named it here: the keeper gives an account's key
// only to an image on the list the app left with it. A new image is named here ONE RELEASE BEFORE it runs, from now on.
// cd-96f24732 (2026-12-26, 96f24732 — reproduced twice on the host and by the build enclave, Rekor 4591816576): a check-in asks for each Space's key half
// once and reads five Spaces at a time. Named here one Official release before it runs.
// cd-7855aa31 (2026-12-26, 7855aa31 — reproduced twice on the host and by the build enclave, Rekor 4593078424): Star's index of all it reads
// (docs/personal-agent.md § 11), verified Spaces only, reading on until it has read everything. Named here one Official release before it runs.
// ck-ee55b7be + the code of 1f54611c (2026-12-26 — both reproduced by the build enclave, Rekor 4593945383 and 4593935846): THE FIRST KERNEL, with Star's code loaded
// at boot (docs/cloud-device-enclave-plan.md § 9). ⛔ Always the pair, "<pcr0>+<pcr16>": the kernel's PCR0 alone runs any code. Named here one Official release
// before it runs; after it, a new version of the CODE needs no line here (the account's setting decides, by its public record). de7c8858 runs nowhere.
// The code of 9346adc5 on that kernel (2026-12-26 — reproduced by the build enclave, Rekor 4594142495): What Star knows gains a summary, a kind
// and days per fact, and Coming up (docs/personal-agent.md § 10.2). Named with the code before it; the whole image c8013f21 (cd-7855aa31) is dropped:
// the way back is the code before on the same kernel.
// The code of 7b2050ed on that kernel (2026-12-26 — reproduced by the build enclave, Rekor 4594533062): Star learns, then tidies up — what the person
// tells it in its Space sticks, and it writes the page of What Star knows (docs/personal-agent.md § 10.3a). Named with the code before it.
// The code of 3cdfffb7 (Rekor 4594582539): the tidy-up runs as its own job after the check-in, so "check now" answers as fast as before.
// The code of e137d67d (Rekor 4594617604): the tidy-up job gets Star's index; guidance in the person's words, their corrections in "you".
// The code of e503cd1c (2026-12-28, Rekor 4615190322): the device stays signed in through "Sign out all other devices" and a new recovery code, and then
// answers signed-in devices alone (docs/cloud-device.md § 6.1). Named one Official release before it runs; 924bb4ad, never switched in, is dropped.
// The code of 2a46e9c8 (2026-12-28, Rekor 4615466203): every account whose device is registered answers signed-in devices alone — a phone signed out
// by name loses the cloud device too (docs/cloud-device.md § 6.1 REQUIRE_PASS). It runs since 2026-12-28 18:29 UTC; the code before it, 4954fe73, was
// dropped the same day (owner: "Drop the previous cloud-device code") — KMS admits 237a6704 alone, so there is no way back to it: fix forward.
// The code of e72aef5b (2026-12-28, Rekor 4616262571): the post-quantum switch is on (pqBox.js writeOn — the owner: "So let's switch it on"), so the
// device's own keys gain their ML-KEM half. Named one Official release before it runs, with 237a6704 (recorded again, Rekor 4616267046) as the way back.
// The code of 20a89749 (2026-12-29, Rekor 4622786446): a check-in is shown the copy of Apple Health the person's iPhone left in Star's Space (docs/apple-health.md
// § 5). Named one Official release before it runs, with the running df3177d9 (recorded again, Rekor 4622799782) as the way back. NOT switched in yet.
export const CLOUD_DEVICE_PCR0 = Object.freeze(['d6f3ceaa551040a56622e56fe2c36cfb4082762a9e214e8724b727beaf866e25623ee3d2aa9ff20f4d2bb3017230b182+050ef1002f29407a8a3e122ea5a05cf7dab74856322f52ad321d0e80bb1df53271d982db1069571f1bd0d7312bd4f53c', 'd6f3ceaa551040a56622e56fe2c36cfb4082762a9e214e8724b727beaf866e25623ee3d2aa9ff20f4d2bb3017230b182+df3177d95c923b341c52cb215d5c2938f0603e651ec8ba66112ef95872b93f232909d74274452a3276e43c70a4392adf']) // the SECOND is the one running (since 2026-12-28 21:43 UTC)
