# Review evidence: strat-2026-12-08-2145baae

- Change: strat-2026-12-08-2145baae
- Review task: task_a04884d3cd3744eb92ad
- Pinned base: 700eba63ee783dd59f09772edbef21857184fbdf
- Review date: 2026-12-08
- Scope: new `guide/audiobook-ai.html`; entry changes in `guide.html` and `sitemap.xml`; related cross-link in `guide/ai-audiobook.html`.
- Product files changed by this review: none. This file is review evidence only.

## Method and check status

Static source review only. I read the supplied snapshot and compared the guide's statements with `workbench.js`, `book-import.js`, `pdf-import.js`, `free-export.js`, `pricing.html`, `pricing-preview.js`, `index.html`, `studio.html`, `faq.html`, `server-source/worker.mjs`, `server-source/accounts.mjs`, `_worker.js`, `_routes.json`, and the supplied guide pages.

The required local static-service and deterministic link check is executed by the runtime; this review does not self-report its outcome. The results below are source-level inspection results.

## Accessibility, entry points and links

| Check | Result |
| --- | --- |
| New page exists in snapshot | PASS: `guide/audiobook-ai.html` |
| Page is indexable | PASS: no `noindex`; canonical present |
| Canonical URL | PASS: `https://makeanaudiobook.com/guide/audiobook-ai` |
| Guide hub entry | PASS: `guide.html` links to `/guide/audiobook-ai` under Choose a voice |
| Related page cross-link | PASS: `guide/ai-audiobook.html` links to `/guide/audiobook-ai` |
| Sitemap entry | PASS: URL present with `lastmod` 2026-12-08 |
| Sitemap/canonical exact match | PASS: no trailing slash or `.html` mismatch |
| Internal link targets present in snapshot | PASS for the targets listed below |
| Targets outside snapshot | NOT VERIFIABLE here: runtime link check required |

Links whose target files are in the supplied snapshot and resolve by source inspection: `/`, `/guide`, `/guide/ai-audiobook`, `/guide/free-ebooks`, `/guide/audiobook-voices`, `/guide/play-audiobook-zip`, `/guide/text-to-audiobook`, `/guide/m4b-format`, `/guide/multi-voice-audiobook`, `/guide/turn-book-into-audiobook`, `/guide/audiobook-generation-time`, `/faq`, `/pricing`, `/guide/audiobook-ai`.

Links referenced by the new page that are in the sitemap but whose files were not supplied: `/word-to-audiobook`, `/markdown-to-audiobook`, `/pdf-to-audiobook`, `/txt-to-mp3`, `/m4b-audiobook-creator`, `/epub-to-m4b`. These are consistent with existing site nav and sitemap, but this review could not open the target files.

Site-wide footer targets not supplied: `/about`, `/privacy`, `/terms`, `/third-party`, `/privacy#optional-analytics`. Existing pages use the same footer; not independently verified here.

Fragment checks: `/#convert` resolves to `index.html` `id=convert`; `/faq#troubleshooting` resolves to `faq.html` `id=troubleshooting`; `/guide/multi-voice-audiobook#cast-editor` resolves to `guide/multi-voice-audiobook.html` `id=cast-editor`. The new guide's voice sample asset `/samples/fast/af_heart.mp3` is not in the supplied file index; the existing voice guide references the same path, but the asset itself was not independently checked.

## Sitemap consistency

- XML is well formed by inspection; the new URL appears once and the canonical matches.
- `/guide` is still dated `2026-12-03` although `guide.html` gained the new entry. This is a minor lastmod freshness inconsistency, not a URL or canonical mismatch.
- `/guide/ai-audiobook` is also dated `2026-12-03`; if its cross-link to the new guide was added in this change, that lastmod is likewise stale.
- `/pricing` is absent from the sitemap, consistent with its `noindex,follow`; `/studio` is absent and `noindex`.

## Content and pricing verification

| Guide claim | Implementation evidence | Result |
| --- | --- | --- |
| Inputs: DRM-free EPUB, text PDF, TXT, DOCX, Markdown, `.ABM`; up to 50 MB | `workbench.js` accept list and `file.size > 50 * 1024 * 1024`; `book-import.js`; `pdf-import.js` | PASS |
| EPUB uses spine order and rejects encrypted EPUBs | `book-import.js` spine loop and `META-INF/encryption.xml` check | PASS |
| PDF: readable pages become sections; max 200 pages; scans need OCR | `pdf-import.js` page loop, `doc.numPages > 200`, no selectable text error | PASS |
| TXT splits on `Chapter 1` / `Chapter II`; spelled-out numbers do not split | `book-import.js` `plain()` regex | PASS |
| DOCX Heading 1, Heading 2, Title start sections; `.doc` unsupported | `book-import.js` `docx()` style mapping and markdown split | PASS |
| Markdown level 1/2 headings split; link labels kept; images/code fences dropped | `book-import.js` `plain(..., markdown=true)` | PASS for ATX headings (`#`, `##`); setext headings are not covered by the implementation |
| `.ABM` review archive uses `manifest.json` and `chapters/*.txt` | `book-import.js` `reviewArchive()` / `exportReview()` | PASS |
| Fast: 4 voices, about 9 MB; Enhanced: 7 Kokoro voices, about 92 MB; both free | `index.html`, `faq.html`, `guide/audiobook-voices.html`, `workbench.js` | PASS |
| Speed 0.75x-1.5x applies to export and voice sample | `workbench.js` speed options and `play-voice` playbackRate | PASS |
| Parentheses/brackets read by default and can be turned off | `workbench.js` checked controls; `book-import.js` `narration()` | PASS |
| Default one narrator; optional experimental male/female dialogue; three voice types | `workbench.js` `dialogue-voices`; `guide/multi-voice-audiobook.html` | PASS |
| Exports: chapter MP3 ZIP with `chapters.json`, single MP3, conditional M4B, podcast ZIP, `.ABM` review | `workbench.js` output-format handling; `index.html` / `studio.html`; `guide/m4b-format.html`; `book-import.js` | PASS; M4B remains browser-conditional as the guide states |
| No account or paid plan needed for the described tools | `index.html` free/no-account copy; `pricing.html` says current local converter remains free | PASS |
| Pricing preview is research only; no checkout/reservation/email collection | `pricing.html`; `pricing-preview.js` sends fixed analytics events only with consent | PASS |
| Local processing, no server book storage, 7-day local recovery, clearable | `index.html`, `faq.html`, `studio.html`, `workbench.js`; no upload path in `_worker.js` | PASS |
| Limits: English only, language warning, OCR needed for scans, password PDFs refused, no cloning/transcription/per-character voice | `workbench.js` language warning; `pdf-import.js`; `guide/multi-voice-audiobook.html`; `guide/m4b-format.html` | PASS |

Minor non-blocking notes:
1. The guide's 50 MB statement is the upload cap. `book-import.js` also enforces a 20 MB expanded-text safety cap for archive/pasted text; this is not mentioned in the new guide.
2. The Markdown row should be read as ATX `#` and `##` headings only; setext headings are not split by the current parser.

Unresolved verification gaps:
- Target files and the sample audio asset outside the supplied snapshot could not be independently opened here.
- The required local static-service and deterministic link check is a runtime check, not reported by this review.

## Review verdict

No blocking product-code defect was found in the supplied snapshot. The new guide is present, indexable, linked from the guide hub and the existing AI audiobook page, and contains the new URL in the sitemap with a matching canonical. Tool and pricing statements match the supplied implementation and pricing-preview rules, subject to the minor notes and verification gaps above. No product files were modified.
