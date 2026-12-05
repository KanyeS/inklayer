# Sharing read-only links

People without an account can read comments and docs through a link, even from outside your network.

| What | Who can share | Where |
|---|---|---|
| **A page's comments** | Commenters and above in the product | **Share this page** (the link icon) in the extension's panel. Open comments only; the link lasts 30 days. |
| **A product's comments** | Commenters and above in the product | The product's **Sharing** tab. Choose whether to include resolved comments, and when the link expires. |
| **A doc** | Commenters and above in the organisation | **Make public** in the doc's **More** menu. One link per doc; **Make private** turns it off. |

```mermaid
flowchart LR
  guest([Someone with the link]) --> share[/s/… share page/]
  share --> sees[Names, comments, replies, screenshots<br/>or the doc's text]
  share -. never .-> hidden[Emails, roles, page details,<br/>issues, the rest of the app]
```

## What guests see

- **Comments:** names, comments, replies and screenshots. No email addresses, roles, page details, issues or links into
  the app.
- **Docs:** the text, with mentions as names. `[[Links]]` lead to other public docs and are plain text otherwise. Comment
  embeds and tags aren't shown.

## Keeping links safe

- Links are long random tokens, stored hashed. Turning a link off stops it at once, and every view is counted.
- A product's **Sharing** tab lists its links. Whoever made a link, or a product Admin, can turn it off. Instance
  administrators see every working link under **Admin → Shared links**.
- Share pages aren't indexed by search engines, send no referrer, and are rate-limited.
- With the network allow list on, share pages are the only way in from outside it, and only while **Sharing** is on.

To share a doc *inside* Pinmeld with another organisation, see [Docs](03-docs.md).

Back to the [Pinmeld guide](00-pinmeld-guide.md).
