# Live cursors and presence

Pinmeld shows who else is looking at the same thing as you, and where.

## In docs, boards and kanbans

- The faces of everyone who has it open are in the header. Click one to scroll to where they are.
- Their pointers move over the text with their names.
- While editing, their carets and selections show in their colours.
- While reading, their pointers and selections show over the rendered page too.
- Edits appear as they type. Nothing needs saving or merging.

![Others' carets and selections while editing](images/doc-edit.webp)

*Editing with others: Riley's and Sam's carets, selections and pointers, and their faces in the header.*

On the demo, two sample people (**Riley** and **Sam**) wander around each doc, so you can see what it looks like even
on your own. They only exist in your browser.

```mermaid
sequenceDiagram
  participant A as Alex's browser
  participant S as Pinmeld server
  participant B as Sam's browser
  A->>S: Edit + pointer at word 120
  S->>B: Edit + Alex's pointer
  B->>B: Apply the edit, draw Alex's pointer on word 120
  Note over A,B: Pointers are kept as a place in the text,<br/>so they land on the same words at any window size
```

## On web pages

With the extension, turn on live presence for a tab, and people on the same page who've done the same see each
other's pointers and selections, and who's there. The page's address is turned into a hash before it reaches the server.

## Turning it off

Administrators can turn **Live cursors** off for the whole server under **Admin → Features**. Docs still update live
for everyone. Only the pointers, selections and faces go. See [Administering a server](15-admin.md).

Back to the [Pinmeld guide](00-pinmeld-guide.md).
