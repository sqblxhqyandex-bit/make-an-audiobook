# Multi-voice audiobook guide change evidence

Task: task_da8f208dc2554fd4adfe
Page changed: guide/multi-voice-audiobook.html
Pinned base: 69ee30d530014656146209a5da670d43160257b4

## Baseline and sample verification
- The repository contains the live page, its embedded cast editor markup and scripts (`cast-editor.js`, `cast-script.js`, `dialogue-rules.js`, `audio-packaging.js`) plus a reproducible CC0 sample under `samples/last-ferry/`.
- No missing runnable baseline or missing licensed sample was found in the repository evidence.
- The runtime performs `npm run build` and preview/checks after this change; this record does not claim those ran here.

## Sample source and licence
- Repository sample: `samples/last-ferry/` — The Last Ferry Home, original demonstration story and EPUB created for Make an Audiobook on 2026-12-03. `samples/last-ferry/LICENSE.txt` dedicates the story text, EPUB and generated demonstration narration under CC0 1.0 and confirms it is not an excerpt from a third-party book.
- `samples/last-ferry/source-and-settings.json` records: licence `CC0-1.0 (original demonstration material)`, EPUB SHA-256 `6740d292ae2afbf4b3c4feccda6a7d05b343c968d36fbf893ce82e59b5b0d6ba`, 3 chapters, 595 story words, settings `engine: fast`, `voice: af_heart`, `speed: 1`, `multiVoice: false`, and the documented correction `We can still get home,` before `Narrator` after `Female dialogue`.
- Recorded sample outputs include `the-last-ferry-home.m4b`, `the-last-ferry-home.mp3`, `the-last-ferry-home.zip`, `chapter-1-single.mp3`, `chapter-1-dialogue.mp3` and `chapter-1-dialogue.zip` with SHA-256 values. Observed timings recorded there: `chapter1AudioSeconds: 69.408`, `wholeMp3AudioSeconds: 214.248`, `observedWarmGenerationUiMs: 10334` on AMD Ryzen 9 8945HX / Chrome headless on Windows.
- `dialogue-example.json` supplies the repository example text and voice map: `Narrator af_heart`, `Male dialogue am_puck`, `Female dialogue bf_isabella`, with `rulesSha256` recorded.
- The worked example passage added to the guide is an original 14-line demonstration passage written for this task; no third-party text is used.

## Exact ten-plus-line dialogue input
`The station clock struck six. “You are early,” the man said. “I wanted a quiet crossing,” Mara replied. “The coffee is fresh,” the woman added. “Then I will take a cup,” Mara said. “Tom will bring the bags,” the clerk answered. “He is always late,” Mara whispered. “The tide is turning,” the clerk remarked. “We should board now,” Mara said. “The deck is slippery,” the clerk replied. “Hold the rail,” she added. “I will,” Mara said. “The captain is waiting,” the clerk answered. “Thank you,” Mara replied. “It is nothing,” the man said.`

## Auto-assignment result
- Fourteen quoted dialogue passages are detected.
- Four are clearly assigned:
  - Line 1 `“You are early,”` — speaker `the man` — Male dialogue.
  - Line 3 `“The coffee is fresh,”` — speaker `the woman` — Female dialogue.
  - Line 10 `“Hold the rail,”` — pronoun cue `she` — Female dialogue.
  - Line 14 `“It is nothing,”` — speaker `the man` — Male dialogue.
- Ten remain with the narrator as gender not stated:
  - Mara lines 2, 4, 6, 8, 11, 13.
  - The clerk lines 5, 7, 9, 12.
- No quoted line is in the no-cue/uncertain state because each has an attribution; narrative segments remain narrator.

## Edited tags
Exact steps applied in the editor:
1. In `Voices by character name`, set `Mara` to `Female dialogue`; all unedited Mara lines change together.
2. In `Voices by character name`, set `The clerk` to `Male dialogue`; all four clerk lines change together.
3. Leave `the man`, `the woman` and the pronoun-cued `she` line as assigned.
4. Review with the `Dialogue only` or `Needs a decision` filter; use the per-line dropdown or keyboard `1`/`2`/`3` if a single passage needs changing.

Final per-line tags for lines 1–14: `[M] [F] [F] [F] [M] [F] [M] [F] [M] [F] [F] [M] [F] [M]`.

## Export settings
- Worked example settings: narration mode `Fast (default)`, Narrator `af_heart`, Male dialogue `am_puck`, Female dialogue `bf_isabella`, reading speed `1×`.
- Chaptered export: `M4B with sections and cover`.
- Alternative exports: `Single MP3 file` for one continuous file; `ZIP with MP3 sections and cover` for per-section MP3s plus `chapters.json`.
- Repository Last Ferry sample settings remain `fast`, `af_heart`, `1`, `multiVoice: false` as recorded in `source-and-settings.json`.

## Observed output and independent check
- Static rule-trace observation for the worked example: 14 dialogue passages; 4 clear assignments and 10 gender-not-stated narrator assignments before editing; final tags as listed above. No audio file was generated during this repository-only edit.
- Repository-recorded audio output evidence is the SHA-256 and timing data in `samples/last-ferry/source-and-settings.json`; those values are cited from the repository, not re-generated here.
- Independent check against `dialogue-rules.js` and `cast-script.js`: `cueOf` maps non-narrator dialogue to clear, a speaker role left on narrator to ambiguous/gender-not-stated, and a quote with no speaker role to uncertain. The 14-line trace matches that three-state model.
- Independent voice-map check: `dialogue-rules.js voices('fast', 'af_heart')` returns `Narrator af_heart`, `Male dialogue am_puck`, `Female dialogue bf_isabella`, matching `dialogue-example.json`.
- The Last Ferry documented correction (`We can still get home,` Narrator to Female dialogue) is consistent with the editor behaviour where an ambiguous line stays narrator until reassigned.
- Only `guide/multi-voice-audiobook.html` and this evidence record are changed; the cast editor markup/scripts, route, title, meta, canonical, tracking/analytics, nav, footer and other in-flight pages are preserved.
