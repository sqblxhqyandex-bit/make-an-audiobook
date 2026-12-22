# Evidence handoff — /guide/text-to-audiobook (task_8caebbf2f46b46cbbc4d)

## Sample source and licence

- Source file: `samples/chaptered-text.txt` in this repository (pinned base 69ee30d530014656146209a5da670d43160257b4).
- Content: two headings and two sentences — the same text already published on `/txt-to-mp3` under "Before and after: a real sample TXT".
- Licence position: the file is project-authored site content shipped with the repository. The repository README states that no blanket open-source licence is granted for project-authored files, and no separate licence file for this specific .txt was inside this task's readable scope. A separate CC0 notice exists for the unrelated story sample under `samples/last-ferry/` (referenced in the Change plan) but was outside this task's readable, so it is NOT cited as the licence for `samples/chaptered-text.txt`. If a cleaner licence statement is required, add a LICENSE notice next to `samples/chaptered-text.txt` in a follow-up task.

## Exact input text

```
Chapter 1
The last train left at midnight.

Chapter 2
By morning the platform was quiet.
```

(Includes the blank lines between headings and sentences. Opened via `/txt-to-mp3` → "Or paste your text" → "Use this text", or by dropping the .txt file on the upload button.)

## Exact settings written into the guide

- Narration mode: Fast (default) · 4 voices
- Narrator: Heart · US female
- Reading speed: 1× · Normal
- Reading options: "Read text inside parentheses" and "Read text inside square brackets" left ticked (default)
- Download format: M4B with chapters and cover

## Expected/observed result (grounded in shipped code, not a live browser run)

This agent has no tool access and did not execute the browser workbench. Every behaviour claim on the page was verified by reading the shipped files:

- `txt-to-mp3.html`: upload/paste entry (`#choose-file`, `#file`, `#source`, `#review` "Use this text"); steps Upload → Chapters → Audio → Generate → Complete; Chapters controls `Select all` / `Deselect all` / `Invert`, `Additional book sections` collapsed and off by default, chapter editor dialog with `Title` and `Text to narrate` and the note "Changes affect this session and exported review files"; Audio step voices Heart/Puck/Isabella/Fable, speeds 0.75–1.5 with 1× default, `Generate reading preview` described as "A short excerpt from your first selected chapter, with these settings"; format options ZIP (default) / single MP3 / M4B / podcast ZIP; privacy copy that completed chapter audio may remain on device for seven days; keep-tab-open rules.
- `txt-to-mp3.html` body copy: importer starts a new section at a blank-line break and at headings such as `Chapter 1`, `Chapter II: Arrival`, `Part Three`; UTF-8 expected, legacy encodings garble smart quotes/accents; the same sample produces two listed sections and two M4B chapter markers, with the heading read as "Chapter one"/"Chapter two" before the sentence.
- `audio-packaging.js`: M4B support requires WebAssembly + Worker + AudioContext (`supportedM4b`, error text "M4B packaging is unavailable in this browser. Choose MP3."); chapter markers written as a Nero `chpl` atom, hard limit `tracks.length > 255` throws "M4B currently supports up to 255 chapter markers. Choose fewer chapters or MP3 ZIP."; M4B decodes each MP3 track and re-encodes AAC at ~96 kbps (slower than ZIP); ZIP contains `chapters.json` plus `cover.png`/`cover.jpg` only when the book supplies a cover; M4B tags title/artist from the book card; a single-chapter MP3 is returned without a re-encode pass.
- `samples/chaptered-text.txt` has no numbers or abbreviations, so the guide states plainly that the numbers/abbreviations check must be done on the reader's own text via the reading preview rather than claiming it was verified on this sample.

## Independent check specified for the reader

1. Save the downloaded `.m4b` before closing the tab (no server copy exists).
2. Reopen the saved file from disk in a chapter-aware player and confirm exactly two chapter entries, both playable, and that jumping to the second starts at "By morning the platform was quiet."
3. Reproduce the preview check for numbers/abbreviations on your own first selected chapter with `Generate reading preview`.

## What was NOT executed here

- No browser run of the workbench, no M4B file generated, no player compatibility test, no `npm run build`. The deterministic runtime performs the build and preview after this patch; live M4B verification in a player remains for the maintainer.

## Scope

- Only `guide/text-to-audiobook.html` was edited. No new pages, no prices/paywalls/upgrades changed, no changes to `/ebook-to-audiobook`, `/pdf-to-audiobook`, `/guide`, `/guide/how-to-make-an-audiobook-for-free`, audio book maker pages or `guide/multi-voice-audiobook.html`.
- Internal links in the body are limited to the requested `/txt-to-mp3` tool link; the pre-existing `reading-path` and `format-directory` chrome links were left as they were.
