# /guide/ai-audiobook expansion — baseline, sample and verification record

Change: strat-2026-12-31-409a5252
Task: task_bda7ff10b4294584b7f4
Pinned base commit: 32d84be2a08769eac67b3be631a34f8eb78d38a9

## 1. What this task could and could not verify

- The repository snapshot was read only. The content agent had no tools to run the site, a browser, a conversion or `npm run build`. The deterministic runtime runs `npm run build` and the deterministic review after this patch.
- The worked example on the page uses the checked-in CC0 demonstration book `samples/last-ferry/the-last-ferry-home.epub`. No Project Gutenberg EPUB, no network fetch and no fresh narration run were available in this environment. The page says plainly that no Gutenberg run is recorded in this snapshot and that the checked-in figures are a measured reference, not a promise for another book.
- Every figure quoted on the page is copied from checked-in records (`samples/last-ferry/source-and-settings.json`, `samples/last-ferry/LICENSE.txt`, `guide/m4b-format.html`, `book-import.js`, `audio-packaging.js`, `ai-audiobook.html`). Nothing was estimated or invented as product behaviour.

## 2. Reproducible sample

### 2.1 Source and licence

- Local path: `samples/last-ferry/the-last-ferry-home.epub` (repository file, README snapshot date 2026-12-08).
- `samples/last-ferry/LICENSE.txt`: "The Last Ferry Home — original sample story and EPUB, created for Make an Audiobook on 2026-12-03. This is original demonstration material, not an excerpt from a third-party book." Dedicated under CC0 1.0 to the extent rights are held.
- External source URL: none recorded (the material is original to this project). Pending: a downloadable Project Gutenberg edition URL and licence line for a Gutenberg run — none is stored in this repository.

### 2.2 Exact input

- File: `the-last-ferry-home.epub`, SHA-256 `6740d292ae2afbf4b3c4feccda6a7d05b343c968d36fbf893ce82e59b5b0d6ba` (identical digest in `source-and-settings.json` source block and files block).
- Chapters and words: "The Empty Pier" 193, "A Light in the Window" 203, "Across the Water" 199; total 595 story words, three chapters.

### 2.3 Settings

- Engine: `fast` (local). Voice: `af_heart` (Heart, US English). Speed: `1`. Multi-voice dialogue: `false`.
- Export target for the step quoted on the page: M4B with chapters and cover (additional recorded exports: single MP3, chapter ZIP, per-chapter MP3s).

### 2.4 Observed output (as recorded in `source-and-settings.json`)

- Chapter 1 audio: 69.408 seconds. Whole-book MP3: 214.248 seconds.
- Warm generation UI time: 10,334 ms (10.334 s) on AMD Ryzen 9 8945HX, 32 logical processors, Chrome headless on Windows. "Warm" means the model was already available.
- Recorded digests: `the-last-ferry-home.mp3` `7259a50a…`, `the-last-ferry-home.zip` `0e892c0e…`, `the-last-ferry-home.m4b` `e9e2d176ac1b50db332d33d63ce6a87ac451a2b37c0a59dbb46149ac823e9d7d`, `chapter-1-single.mp3` `b452e531…`, `chapter-1-dialogue.mp3` `0164edb6…`, `chapter-1-dialogue.zip` `54cb16c6…`.
- Dialogue review note: the line "We can still get home," was assigned to "Narrator" before review and moved to "Female dialogue" after review. Used on the page in the speakers check.

### 2.5 Independent cross-check

- `guide/m4b-format.html` independently reports the same record: three chapters (193 / 203 / 199 words), 595 words, chapter one 69.408 audio seconds, whole-book MP3 214.248 audio seconds, 10.334 s warm UI time on the same hardware — and notes that the record stores no byte count for the M4B. The digests in the source and files blocks of the JSON agree.
- This cross-check confirms which files were recorded and that two repository documents agree. It is not a fresh playback test: chapter menus and playability of the recorded M4B were not re-verified in this task.

### 2.6 Pending items and missing evidence

- Fresh end-to-end run on this base commit (import EPUB → settings → export → playback check): not executed here. Missing evidence: a new run log and a playback check in a named player.
- Project Gutenberg run: no file, source URL, licence line, timing or digest recorded in the repository. The page states this explicitly instead of quoting Gutenberg numbers.
- M4B duration and byte size for the sample: not stored in the record (stated on the page and in the M4B guide).
- Cloud-voice run, non-English narration, Gutenberg EPUB chapter split / running-header cleanup on a real file: not verified by a run in this task; the page explains the importer rules from `book-import.js` and the cloud-voice requirements from the tool markup (`cloud-voice-block`, `cloud-voice-fallback`) without inventing results.
- Per-word pronunciation control: no such control is visible in the checked-in markup, scripts or records. The page says this snapshot records none and does not claim one.
- Live production verification of the updated page on makeanaudiobook.com: handled by Shipsite after release.

## 3. Page changes made (guide/ai-audiobook.html)

- Kept `head` (meta, canonical, JSON-LD including the FAQPage that mirrors the five FAQ answers), header, breadcrumbs, `h1`, lead paragraph, footer, `format-directory`, `reading-path` and all four audio samples with their original `src` and `aria-label`.
- Added an answer-first paragraph linking to `/ai-audiobook` (keyword: ai audiobook narration free).
- Section 1 "Listen first: three ways to read the same lines" reuses the two existing `voice-pair` blocks (one narrator / three voices; Heart US / Isabella UK) and the existing links to `/guide/multi-voice-audiobook` and `/guide/audiobook-voices`.
- Section 2 "Full walkthrough: a Project Gutenberg book from import to M4B" replaces the old "How to make an AI audiobook" heading and list; keeps the `/ebook-to-audiobook`, `/pdf-to-audiobook`, `/word-to-audiobook`, `/txt-to-mp3`, `/guide/m4b-format` links; covers create audio book with ai and epub to audiobook.
- Sections 3 and 4 replace the old "Which languages and voices are available?" heading and paragraphs; section 3 answers what each voice family needs, section 4 answers how far the no-account local route goes and when a cloud voice is required.
- Section 5 replaces the old "Which download should I choose?" block with the EPUB import clean-up section.
- Section 6 replaces the old "How long does narration take?" block with the six listening checks; the timing figures now sit in section 8. The `/guide/play-audiobook-zip` link is retained here.
- Section 7 renames "AI audiobook questions" to "Common questions about AI narration"; the five existing FAQ answers are kept verbatim so the head FAQPage JSON-LD still matches.
- Section 8 "Turn the chapter you auditioned into the whole book" sits before the reading path, keeps the `/guide/audiobook-generation-time` and `/guide/turn-book-into-audiobook` links, the timing figures and the final `/ai-audiobook` button.
- No stylesheet file was added or edited; no price, paywall or upgrade copy was introduced.
- Body word count target 800–1400 (aim ~1200) is to be confirmed by the deterministic review, which counts words from the patched file.

## 4. Notes for the next run

- To replace the pending Gutenberg statement with a real run, add a Project Gutenberg EPUB plus a new `source-and-settings.json`-style record (source URL, licence, SHA-256, chapter list, settings, durations, digests) and update section 2 of the page from that record.
- To replace the pending playback note, record the player name, version and the chapter count shown for the exported M4B.
