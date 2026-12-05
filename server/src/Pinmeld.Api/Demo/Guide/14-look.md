# Look and feel

Pinmeld can wear your colours.

## The accent colour

Instance administrators choose the app's accent colour under **Admin → Appearance**. It's used for buttons, links and
highlights across the web app and the extension (its panel, comment bubbles and popup).

![Admin → Appearance](images/appearance.webp)

*Admin → Appearance: the accent colour and the server's default docs look.*

## The docs look

A **docs look** is:

- the colours offered when someone picks an icon colour;
- a default icon and colour for each kind of thing: docs, boards, kanbans, hosted sites, and comments and tags on
  [the graph](04-graph.md).

There are three layers, and each one only needs to set what it wants to change:

1. **The organisation's look.** Its Owners and Admins set it on the organisation's **Docs look** tab.
2. **The server's default look.** Instance administrators set it under **Admin → Appearance**.
3. **Pinmeld's built-in look,** for anything neither sets.

```mermaid
flowchart LR
  item[A doc with no icon of its own] --> org{Organisation's look<br/>sets one?}
  org -- yes --> use1[Use it]
  org -- no --> server{Server's default look<br/>sets one?}
  server -- yes --> use2[Use it]
  server -- no --> builtin[Pinmeld's built-in look]
```

![An organisation's Docs look tab](images/docs-look.webp)

*An organisation's Docs look tab. Anything left alone follows the server's look.*

## Per doc and per tag

On top of the defaults, every doc, board, kanban and site can choose its own icon and colour (click its icon), and so can
each `#tag`. This demo's docs and tags each have their own, to show it off.

Back to the [Pinmeld guide](00-pinmeld-guide.md).
