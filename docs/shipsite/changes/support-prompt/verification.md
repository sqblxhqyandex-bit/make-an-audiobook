# Support prompt verification

## Repeatable browser check

From the repository root, with Node.js and Playwright available outside the repository (do not commit dependencies):

```sh
node -e "require('playwright')"
npx playwright install chromium
node tests/support-prompt/interaction.cjs
```

The test serves only the real home page, workbench code and relevant styles locally. It replaces book parsing, narration worker, progress, ZIP parsing and output packaging with controlled fixtures, blocks unrelated scripts and external requests, and serves a stub account page. It exercises failed and canceled generation, two successful generations, prompt count and revisiting results, focus and Tab cycling, button and Escape dismissal, the support link and new-tab destination, result visibility and a browser download at desktop and mobile viewport sizes. Downloaded bytes are fixture data, not audio. It checks the home page's existing footer and result support links.

## Result and limitations

No browser test was executed during preparation of this record; execution and output must be captured by the runtime or a reviewer. No assertion in this document is a claim of a passing run. The account destination is a local stub: real account availability, sign-in, actual payment and the real support page were not verified. Real model synthesis, ZIP/audio encoding and playback, other browsers, mobile hardware and other converter pages were not verified. The snapshot lacks several referenced assets and production credentials, so this isolated test is not an end-to-end production test.

For the requested change review, compare the implementation against its pre-change parent, for example `git diff 29fd341e1539 7583ca1d21d1 -- index.html workbench.js workbench.css free-export.js audio-packaging.js account.js account-production.js server-source`. Inspect the complete diff and existing support links; do not infer payment or free-conversion regression results from the stubbed test. The configured live product price is external to these source files and cannot be verified here. Record the actual command output and reviewer conclusions when available. The supplied snapshot shows the home page links to `/account#support-project`; the supplied studio page does not contain those support links, so its pre-change state requires separate comparison rather than assuming all pages have identical entries.
