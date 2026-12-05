# Screenshots, recordings and page details

A comment can carry everything a developer needs to reproduce the problem without asking. The sample comment on the
practice page's **Add to basket** button has all of these. Open it to see what they look like.

## What can go with a comment

The comment box has these choices. The first two are remembered for next time.

- **Screenshot and page details** (on by default): a screenshot of the area around the comment (the page and its marks,
  not Pinmeld's panel), plus:
  - the browser, operating system, window size and pixel ratio;
  - the element's selector and HTML, with anything typed into forms left out;
  - the page's last console errors and warnings;
  - its failed network requests (addresses are kept without their query strings).
- **Full-page screenshot**: the whole page, top to bottom, not just what's on screen.
- **Recording**: a video of the tab, up to a minute.

## From the page to the developer

```mermaid
sequenceDiagram
  participant P as The page
  participant X as Extension
  participant S as Pinmeld server
  participant D as Developer
  P->>P: Keeps the last 20 errors and failed requests, in memory
  X->>P: Save comment: collect details
  P-->>X: Console, network, element, browser
  X->>X: Screenshot (and full page, recording)
  X->>S: Comment + captures
  S-->>D: Extension, web app, issue, or Claude (MCP)
```

## Recording a tab

1. Choose **Record the tab** in the comment box and pick what to share.
2. A bar at the bottom of the page shows the recording. It has **Stop** and **Draw** (draw on the page while
   recording).
3. You can move between pages: the recording, and the comment you're writing, carry on with you.
4. Stop, finish the comment, and save. The video is attached to the comment.

In Chrome the recording is made in the background. In Firefox it's made from Pinmeld's sidebar (or a small window),
because Firefox only lets a page that's sharing start the recording.

## How console and network details are collected

A small script in each page keeps only the last 20 errors and failed requests, in the page's own memory. Nothing is sent
anywhere until someone saves a comment, and you can untick the details for any comment.

## Where you see them

![A comment's page with its captures](images/comment-page.webp)

*A comment's page in the web app: the screenshot, the recording, the full-page screenshot and the page details.*

- In the extension, under the comment.
- On the comment's page in the web app: the screenshot, a **Page details** section, the full-page screenshot and the
  video.
- In issues created from the comment (see [Issue trackers](10-trackers.md)).
- In AI assistants through MCP: `list_open_comments` includes the details, and `get_comment_screenshot` returns the
  picture. See [Pinmeld and Claude](12-claude.md).

## Turning it off

Administrators can turn **Bug context** off for the whole server under **Admin → Features**. See
[Administering a server](15-admin.md). In the demo, visitors can't attach captures. Only the sample comments have them.

Back to the [Pinmeld guide](00-pinmeld-guide.md).
