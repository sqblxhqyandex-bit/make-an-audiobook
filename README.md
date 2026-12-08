# Make an Audiobook

Browser-based audiobook converter for supported EPUB, PDF, DOCX, Markdown and text files. The application parses and narrates supported content in the browser and exports audiobook files.

This repository is a snapshot of the production deployment from 2026-12-08. It contains the deployed site assets, Cloudflare Pages Worker and the account/payment Worker source in `server-source/`, not the original private development history or a complete source-build pipeline. Google sign-in requires independently configured OAuth and session secrets. Payment and account features also require a separately configured database, administrator authorization, payment credentials and webhook. No secrets are included. Analytics configuration in this snapshot refers to the production site's public tracking IDs and should be replaced or disabled for another deployment.

Third-party software, model terms, source packages and notices are documented in [THIRD-PARTY.md](THIRD-PARTY.md) and the included license files. No blanket open-source license is granted for all project-authored files by this repository.

The account/payment Worker bundles the Waffo Pancake TypeScript SDK (MIT); its license is included at [server-source/licenses/waffo-pancake-ts-MIT.txt](server-source/licenses/waffo-pancake-ts-MIT.txt).

Website: https://makeanaudiobook.com/
