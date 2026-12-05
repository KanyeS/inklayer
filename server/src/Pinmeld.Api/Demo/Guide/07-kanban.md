# Kanbans and tasks

A kanban is a board of columns with tasks, like Jira's, kept with your docs. [Demo roadmap](https://demo.pinmeld.online/orgs/0193d000-0000-7000-8000-00000000de01/docs/0193d000-0000-7000-8000-00000000de33) is one: drag a card to
another column, and anyone else with it open sees it move.

![A kanban with a task open](images/task-panel.webp)

*The Demo roadmap kanban, with a task open in the panel beside it.*

## Tasks

Each task gets a key from its kanban (`DEMO-1`, `DEMO-2`…) and can have:

- a type (task, story, bug) and a priority;
- assignees and a due date;
- tags;
- a description in Markdown, with `[[links]]` and `@mentions`;
- sub-tasks, with progress shown on the card;
- links to other tasks, including **blocked by**.

Click a card to open the task in a panel at the side, where every field changes it live. Group the columns into
**swimlanes** by assignee. Link a task from any doc with `[[task:DEMO-1]]`.

```mermaid
flowchart LR
  todo[To do] --> doing[In progress] --> done[Done]
  jira[(Jira project)] <-->|statuses mapped to columns| doing
```

## The Tasks page

**Tasks** in the top bar collects work from every kanban you can see:

- **My tasks**: everything assigned to you, grouped into overdue, due this week, later, and no due date.
- **Unassigned**: open tasks nobody has picked up yet.

![The Tasks page](images/tasks.webp)

*Tasks → Unassigned: open tasks nobody has yet, from every kanban.*

## Keeping in step with Jira

A kanban can follow a Jira project: connect one, map its statuses to columns, and sync. See [Issue trackers](10-trackers.md).

## Import and export

- **Import** a CSV from Jira, Linear, Trello or a spreadsheet (column names are matched), or Pinmeld's own JSON. Tasks
  get new keys here, and sub-tasks and links between tasks follow.
- **Export** as CSV (for spreadsheets, or to move to Jira or Linear), Markdown, a web page or PDF, or JSON with
  everything.

**History** shows what changed. Turn kanbans off under **Admin → Features** (see [Administering a server](15-admin.md)).

Back to the [Pinmeld guide](00-pinmeld-guide.md).
