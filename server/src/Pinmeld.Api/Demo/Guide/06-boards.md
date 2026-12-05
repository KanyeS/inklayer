# Boards

A board is a canvas for laying things out: doc cards, notes, pictures, links, tasks and whole kanbans, joined by arrows.
[Demo map](https://demo.pinmeld.online/orgs/0193d000-0000-7000-8000-00000000de01/docs/0193d000-0000-7000-8000-00000000de35) is one. It's live like a doc: everyone with it open sees changes as they're made.

![The Demo map board](images/board.webp)

*The demo's board: columns of doc cards, notes, a link to the practice page, and arrows.*

## What goes on a board

- **Doc cards**: a doc's title and opening lines. Open the doc from the card.
- **Notes**: sticky notes in colours, with Markdown.
- **Pictures** and **links** to web pages.
- **Columns**, to group cards.
- **Task cards** and **kanbans**: a whole kanban inside a card, live, with tasks to drag between its columns.
- **Arrows**: draw your own between cards. Arrows for `[[links]]` between docs on the board are drawn for you.

## Diagrams to boards

A Mermaid flowchart in a doc can be turned into a board: each box becomes a note (decisions yellow, starts and ends
green, stores purple) and each line an arrow.

For example, this flowchart becomes a board of five notes and four arrows:

```mermaid
flowchart LR
  start([Bug reported]) --> triage{Can we reproduce it?}
  triage -- yes --> fix[Fix it]
  triage -- no --> ask[Ask for a recording]
  fix --> done([Ship it])
```

## History, export and import

- **History** shows earlier versions of the board.
- **Export** gives a picture of the whole board (SVG, PNG or PDF), drawn from its data, so it's everything and not just
  what's on screen. You can also export an outline in Markdown, a web page, or JSON with everything.
- **Import** a JSON export to bring a board back, in this organisation or another. Doc and task cards reconnect to the
  same docs and tasks where they exist.

Turn boards off under **Admin → Features** (see [Administering a server](15-admin.md)).

Back to the [Pinmeld guide](00-pinmeld-guide.md).
