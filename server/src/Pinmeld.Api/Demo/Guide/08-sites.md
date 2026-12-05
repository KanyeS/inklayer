# Hosted sites

Upload a built prototype, such as a Vite app's `dist` folder, and Pinmeld serves it so the team can comment on it with
the extension, like any other page. Sites live in the docs tree, next to [Docs](03-docs.md), [Boards](06-boards.md) and [Kanbans and tasks](07-kanban.md).

## Uploading

1. Create a **hosted site** from the docs sidebar. (Sites in the top bar lists them all.)
2. Upload the **built** site as a zip, with `index.html` at the top. Not the source code.
3. Pinmeld checks the files and makes that version live. Every upload is kept as a version, with what the checks found.
4. Open the site and comment on it with the extension.

Claude can publish a site for you too (see [Pinmeld and Claude](12-claude.md)).

## What happens to an upload

```mermaid
flowchart LR
  zip[/dist.zip/] --> checks{Pinmeld checks the files}
  checks -- problems --> report[Listed on the version]
  checks -- ok --> live[New live version]
  live --> warn[Warning page, once per version]
  warn --> sandbox[Site, sandboxed, at /sites/name/]
  sandbox --> ext([Comment with the extension])
```

## What works

- The site must run as plain files, with no backend of its own. Try it first with `npx serve dist` with your backend
  switched off: if it doesn't work that way, it won't work here.
- Sites that need sign-in, a database, server code or secret keys won't run. Anything in the files is visible to
  everyone who opens the site.
- Saved data (localStorage, cookies) only lasts until the page is reloaded.
- For the fewest surprises, build with `base: './'` in `vite.config`.

## Safety

A site is someone's code running on your Pinmeld server, so it's kept apart from everything else:

- Each site runs sandboxed. It can't reach Pinmeld, your session or anything else on the server, and it can only load
  from the addresses its own files name.
- Before a site opens, Pinmeld shows a warning that the site isn't part of Pinmeld and its safety isn't guaranteed. Each
  new version asks again.
- Only members of the organisation can open its sites.

Turn sites off under **Admin → Features** (see [Administering a server](15-admin.md)). The demo doesn't take uploads.

Back to the [Pinmeld guide](00-pinmeld-guide.md).
