# Make an Audiobook

Browser-based audiobook converter for supported EPUB, PDF, DOCX, Markdown and text files. The application parses and narrates supported content in the browser and exports audiobook files.

This repository is a snapshot of the production deployment from 2026-12-08. It contains the deployed site assets, Cloudflare Pages Worker and the account/payment Worker source in `server-source/`, not the original private development history or a complete source-build pipeline. Google sign-in requires independently configured OAuth and session secrets. Payment and account features also require a separately configured database, administrator authorization, payment credentials and webhook. No secrets are included. Analytics configuration in this snapshot refers to the production site's public tracking IDs and should be replaced or disabled for another deployment.

## Assemble and verify locally

Prerequisites: Git and Node.js 18 or newer, with a checkout of the repository. From its root run:

```sh
node scripts/build-snapshot.mjs
node scripts/verify-snapshot.mjs
```

The first command replaces `dist-snapshot/` with copies of tracked site files, runtime assets, notices, Pages Worker configuration and the separately managed account Worker source. It does not compile the original application or download dependencies. The second compares staged tracked files byte-for-byte with the checkout, checks the entrypoints, Worker configuration, notices, PDF worker and model-part manifest entries, and reports missing or unexpected files with a nonzero exit status. It is an inventory check, not a browser, license, or full dependency-graph test.

The supplied snapshot references assets that are not present in the repository, including `vendor/pdfjs/pdf.worker.min.mjs` and the binary files listed in `model-parts/manifest.json`. Consequently verification reports these missing files; staging cannot recreate them from unavailable private source. Other dynamically referenced or externally hosted assets may also be unavailable. Do not treat a staged directory as a complete production deployment without resolving and reviewing these dependencies.

Cloudflare Pages routing and headers require the corresponding platform configuration; a plain static server does not emulate the Pages Worker or its API. Deploying the account/payment Worker requires separately configured Cloudflare bindings, database migration, OAuth, session secrets, administrator authorization, Waffo credentials and webhook. The server package exposes `npm test`, but staging does not install or run its dependencies. Review production analytics IDs before any separate deployment; this assembly deliberately leaves production configuration unchanged.

Third-party software, model terms, source packages and notices are documented in [THIRD-PARTY.md](THIRD-PARTY.md) and the included license files. No blanket open-source license is granted for all project-authored files by this repository. Before public distribution, independently verify the license texts and notices for every shipped artifact, GPL corresponding source and delivery, lamejs replacement and source arrangements, and Spellophone provenance signature or reproducible build. Review bundled and CDN-delivered assets in the final configuration; staging is not a license audit.

The account/payment Worker bundles the Waffo Pancake TypeScript SDK (MIT); its license is included at [server-source/licenses/waffo-pancake-ts-MIT.txt](server-source/licenses/waffo-pancake-ts-MIT.txt).

Website: https://makeanaudiobook.com/
