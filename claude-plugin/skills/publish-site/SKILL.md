---
name: publish-site
description: Build a front-end prototype and publish it to Inklayer as a hosted site, so the team can open it and comment on it, using the Inklayer MCP tools (create_site, get_site_upload_url) and the person's terminal. Use when asked to publish, upload, host, share or deploy a prototype, a dist or build folder, or a vibe-coded site to Inklayer, or to upload a new version of a hosted site.
---

# Publishing a prototype to Inklayer

Inklayer hosts built prototypes (plain static files) at an address people open and comment on with the extension. Its MCP server can't read files on this computer. You get a one-off upload token from it and send the zip from the terminal with curl, so the build never passes through you.

You need the Inklayer MCP tools (`whoami`, `create_site`, `get_site_upload_url`, `read_site`). If they aren't available, tell the person to connect Inklayer to Claude Code (in Inklayer: Settings → Connected apps), then stop.

## Steps

1. **Find the site.** If the person named an existing site, or `list_sites` has one for this prototype, reuse it. A new version keeps the address, so links and comments stay. Otherwise use `whoami` to find the organisation (ask if there are several), then `create_site` with a clear title and a short `description` of what it is and what to look at.
2. **Build it.** Use the project's own build (`npm run build`, `pnpm build`…). The output is usually `dist/` (Vite), `build/` (Create React App) or `out/` (Next.js with `output: 'export'`).
   - **Next.js** must be a static export. A `.next/` server build is refused.
   - **Vite:** if the build uses the default `base: '/'`, it mostly works, but `base: './'` is the most reliable. Suggest it; don't change config without asking.
3. **Check it can run as plain files.** Look for `index.html` at the top of the build folder. Search the built JavaScript for `localhost`, `127.0.0.1` and API keys. Tell the person before uploading if it calls a backend of its own: that won't work once hosted. If you can, serve the folder (`npx serve <folder>`) with their backend off and make sure the page loads.
4. **Zip the build folder's contents** with `index.html` at the top of the zip, in a temporary location, not inside the repository:
   - `cd dist && zip -qr /tmp/site.zip .`
   - Without `zip`: `python3 -c "import shutil; shutil.make_archive('/tmp/site', 'zip', 'dist')"`

   Never include `node_modules`, source files or `.env` files.
5. **Upload.** Call `get_site_upload_url` with the site id, then run the curl command it gives, with `@/tmp/site.zip` in place of `@site.zip`. The token lasts 15 minutes and works for this site only. Don't write it to files, commits or chat messages beyond the command itself.
6. **Read the answer.**
   - **201:** the new version and what the checks found. The version is live unless a finding is `blocked`.
   - **422:** refused, with the reasons. Fix the build and try again: a new token isn't needed within 15 minutes.
   - **401:** the token expired. Get a new one.
   - **507:** the organisation's storage is full; an admin can free some on the Storage page.
7. **Finish.** Delete the zip. Tell the person:
   - the site's address (from `create_site` or `read_site`);
   - the version number;
   - each warning in plain words (vulnerable libraries, calls to localhost or backends, keys visible to everyone).

   Mention that everyone sees a short warning that the site isn't part of Inklayer before it opens, and that they comment on it with the Inklayer extension.

## Cautions

- **It's visible to the organisation:** everyone in it can open the site. Make sure the person means to share this build, and that it has no real customer data or secrets in it.
- **Uploads are versions:** each one replaces what people see. Only the newest three are kept, and any of them can be made live again in Inklayer.
- **Limits:** at most 100 MB zipped, 20 MB a file, 2000 files.
