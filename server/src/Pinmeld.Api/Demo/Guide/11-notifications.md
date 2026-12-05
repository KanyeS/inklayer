# Notifications and integrations

## In the app

Everyone gets in-app notifications: a bell in the web app, and a count on the extension's toolbar icon. You hear about:

- being `@mentioned` in a comment, reply or doc;
- replies in a thread you're in;
- your comment being resolved;
- an issue linked to your comment being closed.

The extension's **Notifications** tab lists them. One on the page you're on opens right there.

## Email, Slack and webhooks

Organisation Admins add integrations under the organisation's **Integrations** tab:

| Integration | What it does |
|---|---|
| **Email** | Emails people their own notifications. Each person can turn emails off in **Settings → Notifications**. |
| **Slack** | Posts to a channel through an incoming webhook. Choose the events (new comments, mentions, replies, resolved, issues) and, optionally, one product. |
| **Webhook** | Posts signed JSON to any https address: for Teams, Discord or your own tools. |

```mermaid
flowchart LR
  event([Mention, reply, resolve, issue closed]) --> bell[Bell and extension badge]
  event --> outbox[(Outbox)]
  outbox --> email[Email]
  outbox --> slack[Slack]
  outbox --> hook[Webhook]
  outbox -. failed: retried, up to 8 tries .-> outbox
```

![Adding an integration](images/integrations.webp)

*An organisation's Integrations tab, adding a Slack channel.*

Messages wait in an outbox and are retried with growing gaps, up to 8 tries. The last error shows on the integration.
Webhook addresses and secrets are stored encrypted.

The demo doesn't send emails.

Back to the [Pinmeld guide](00-pinmeld-guide.md).
