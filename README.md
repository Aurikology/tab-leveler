# Tab Leveler

[![ci](https://github.com/Aurikology/tab-leveler/actions/workflows/ci.yml/badge.svg)](https://github.com/Aurikology/tab-leveler/actions/workflows/ci.yml)

A Chrome extension that evens out loudness across tabs: quiet videos come up and loud ads come down. The audio is measured and levelled on your own device by a C++ DSP core compiled to WebAssembly.

**[Try it live in your browser](https://aurikology.github.io/tab-leveler/)**: the same WASM core levels a test clip or your own audio file, and you can switch it on and off while it plays.

**Install it:** it is not on the Chrome Web Store yet. Download the zip from the [latest release](https://github.com/Aurikology/tab-leveler/releases/latest) and extract it. Then open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick the extracted folder. It needs Chrome 116 or later.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/level-dark.svg">
  <img alt="Loudness over 30 seconds of a synthetic test programme, before and after the leveler: quiet talk at -39 LUFS is lifted to -27, a loud ad at -9 LUFS is brought to the -18 target, music after the ad is back within 3 LU of the target 1.7 seconds after the ad ends, and silence stays silent." src="docs/img/level-light.svg" width="100%">
</picture>

**What the chart shows,** measured from [the trace](docs/data/level-trace.csv) of the real C++ core (`dsp/tests/trace.cpp`; the input is a synthetic test programme, not a recording):
- **The loud ad** (-9 LUFS in) is within 1 LU of the -18 target 0.5 s after it starts, and never comes out louder than it went in (peak -13.7 LUFS). Before the onset guard (below) it peaked at -5.1 LUFS, *louder* than the ad itself, and took 1.4 s to settle.
- **Quiet talk** (-38.9 LUFS) comes up to -27.3. The +12 dB boost cap stops it there on purpose, so very quiet tabs are not pumped up with their noise.
- **The onset guard.** The 400 ms meter lags a sudden loud onset, so a quiet tab's +12 dB boost used to play over the first half-second of an ad. Now every 128-frame block (2.7 ms) also checks the newest audio, 10 ms or more of it: if it would come out more than 10 LU above the target at the current gain, the gain is cut toward the target with a 30 ms attack, latched until it gets there. The 10 LU margin keeps ordinary speech peaks from triggering it: the quiet-talk segment comes out identical (-27.34 LUFS, same spread). A test fails on the old code (peak -2.7 LUFS) and passes now.
- **Recovery after the ad.** The 3 s reading still holds the ad for 3 s after it ends, so the music that followed used to come out at -32 LUFS and took 5.8 s to get within 3 LU of the target. Now a sustained drop (the 400 ms reading 6 LU below the 3 s reading for 0.5 s, above the gate) is followed on the 400 ms reading with a 0.4 s release: the music is within 3 LU in **1.7 s**. The 0.5 s hold keeps pauses in speech from triggering it: the quiet-talk segment is unchanged (mean -28.36 LUFS, spread 7.52 LU, before and after), and so is the ad's peak. A test fails on the old code (5.80 s) and passes now.
- **Pauses.** The gain holds whenever the 400 ms reading is below the -50 LUFS gate. It used to follow the 3 s reading, which still includes the music for 3 s, so the gain crept from 5.5 to 9.9 dB through the first seconds of a pause. Now it stays at 5.50 dB for the whole pause, so the next sound does not start louder than it should. A test fails on the old code (10.76 to 11.83 dB) and passes now.

**Status:** steps 1-3 of 6 are done: the DSP core, the WASM build and the MV3 extension. The privacy policy for the store listing is written and published. Still to do: a listen in desktop Chrome, the rest of the store listing, and Chrome Web Store review.

## How it works

```
toolbar click ─► popup ─► chrome.tabCapture stream id ─► offscreen document
                                                         │
                       MediaStream ─► AudioWorkletNode (worklet.js, audio thread)
                                          │  128-frame blocks copied into WASM memory
                                          ▼
                     leveler.wasm  (C++17, no JS glue, 38.2 KB)
                       ├─ BS.1770-4 / EBU R128 loudness meter (K-weighting, gated)
                       ├─ leveler: gain toward the target LUFS, +12 dB boost cap, -24 dB cut cap,
                       │           held below a -50 LUFS gate so silence and room noise stay quiet
                       └─ look-ahead peak limiter: -1 dBFS ceiling, 5 ms look-ahead (240 frames at 48 kHz)
                                          │
                                          ▼
                                   speakers  +  meters back to the popup every 100 ms
```

- **Meter.** The K-weighting filters are computed from BS.1770-4 for any sample rate, then momentary (400 ms), short-term (3 s) and integrated loudness, using the -70 LUFS absolute gate and the -10 LU relative gate.
- **Leveler.** It moves the gain toward `target - short-term loudness`. Gain falls in about 0.3 s when a tab gets louder and rises over about 2 s when it gets quieter. When the 400 ms reading jumps 6 LU above the 3 s reading (an ad, a jump scare), the leveler follows the 400 ms reading until the 3 s one catches up. Otherwise speech would make it pump.
- **Limiter.** It keeps a sliding minimum of the gain each frame needs, then averages that over the look-ahead window. The output never passes the ceiling, and the gain ramps instead of stepping, so it does not click (see `dsp/include/leveler.hpp`).
- **No allocation in the audio path** after construction, in both the C++ and the worklet.

## Privacy

The [privacy policy](https://aurikology.github.io/tab-leveler/privacy.html) is the version for the store listing. `extension/tests/privacy.test.mjs` fails if the manifest asks for any permission the policy does not explain, or if the extension's code contains a network call outside its own package.

- **Permissions:** `tabCapture` (the audio of the tab you click it on), `offscreen` (to play that audio) and `storage` (your target level).
- **No host permissions and no network access.** Audio never leaves the device.
- The CSP allows `wasm-unsafe-eval` so the bundled `leveler.wasm` can be compiled. It loads no remote code.

## Build and test

| | Windows | Linux / macOS |
|---|---|---|
| DSP + 36 tests | `dsp\build.cmd` (VS Build Tools) | `bash dsp/build.sh` (CMake, GCC/Clang) |
| WASM + parity check | `dsp\build-wasm.cmd` (emsdk) | `bash dsp/build-wasm.sh` (em++ on PATH) |
| Extension audio path | `npm test` | `npm test` |

`npm test` copies `dsp/out/leveler.wasm` into `extension/`. Then it renders the shipped worklet in headless Chromium through Playwright, using an `OfflineAudioContext`. Last, it packs `dist/tab-leveler-<version>.zip` and loads that zip in Chromium as an extension, and runs the extension on a real tab with captured audio. For your own build, load `extension/` unpacked. Pushing a `v*` tag runs all of this and publishes the zip as a release ([release.yml](.github/workflows/release.yml)).

## What is verified, and how

CI ([ci.yml](.github/workflows/ci.yml)) runs all three steps on every push. The numbers below are from CI on Ubuntu 24.04 and match the local Windows build.

| Claim | Evidence |
|---|---|
| The meter is BS.1770-4 / EBU R128 | K-weighting coefficients match BS.1770-4. EBU Tech 3341 cases 1-5 are within ±0.1 LU at 44.1 and 48 kHz. The cases are synthesized from their definitions, not the official WAV files |
| The leveler does its job | A -30 LUFS tab is lifted to the -18 target. A -6 LUFS tab is cut to it. A -40 LUFS tab stops at -28 (the +12 dB cap). A sudden +20 dB jump is back near the target within 1.5 s. A noise floor below -50 LUFS is never boosted |
| The limiter holds the ceiling | A full-scale noise burst peaks at 0.8913 (-1 dBFS) or less, even during a jump before the gain has fallen |
| WASM = native | The same 10 s stereo programme gives max \|wasm − native\| = **0**: bit-identical, on both MSVC and GCC |
| Fast enough for the audio thread | 10 s of stereo processed in 47 ms: **211x real time** |
| The shipped worklet works in Chromium | A quiet tone (-30.5 dBFS) is lifted to -19.2 dBFS, and a loud tone (-3.1 dBFS) is cut to -17.3. Output never passes -1.00 dBFS, and mono tabs play on both channels |
| The release zip is a working extension | CI extracts it and loads it in Chromium: the service worker starts, the popup's target setting is saved, and `leveler.wasm` compiles under the extension's CSP. |
| It levels a real tab | CI clicks the popup's toggle on a page playing a tone, and the audio goes through `tabCapture`, the offscreen document and the worklet. A tone at -33.98 LUFS is measured as -33.98 and lifted 12 dB. Turned up to -3.1 LUFS, it is cut to the -18 target. Levelling and the ON badge survive a page reload, and turning it off or closing the tab frees everything |

**Not verified yet:** how it sounds to a person in desktop Chrome. Automation can't click a toolbar icon, so in the real-tab test a Chromium flag grants the capture permission that click would give. It has also not been through Chrome Web Store review.

## Layout

```
dsp/        C++ core (include/, src/), native tests, WASM entry points, build scripts
extension/  manifest.json, popup, background service worker, offscreen document, AudioWorklet
tools/      copy-wasm.mjs, icon generator
```

## License

[MIT](LICENSE)
