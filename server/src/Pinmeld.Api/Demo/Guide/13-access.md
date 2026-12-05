# Organisations, products and access

Pinmeld is organised so that everyone sees what they need and nothing they shouldn't, with as few settings as possible.

## The pieces

- **Organisation:** your company or team. People join it as members, with a role.
- **Product:** something you build, such as an app or a site. Comments belong to a product, and so can docs. Every member
  sees which products exist. Seeing inside one needs access to it.
- **Feature:** part of a product (checkout, onboarding…), defined by the page addresses it covers. New comments on those
  pages start in its product. A feature can be **restricted** to the people given it, or narrowed to an **audience**.
- **Team:** a group of members (designers, QA, a client's people), so access can be given to everyone in it at once.
- **General:** the organisation-wide docs space everyone can see.

## Roles

From least to most: **Viewer < Commenter < Editor < Admin < Owner**.

| Role | Can |
|---|---|
| Viewer | Read comments and docs |
| Commenter | Also comment, reply, resolve, and write docs |
| Editor | The same as Commenter today |
| Admin | Also manage members, products, teams, integrations and settings |
| Owner | Everything, including the organisation itself |

Organisation Admins and Owners have their role everywhere in the organisation. Everyone else gets their role in a
product from the access given to them, or to a team they're in, on that product's **Access** tab. A product's
**Features** tab defines its features and who can see restricted ones.

How Pinmeld works out your role in a product:

```mermaid
flowchart TD
  start([You open a product]) --> org{Organisation Admin or Owner?}
  org -- yes --> full[That role, everywhere]
  org -- no --> grants{Access given to you<br/>or a team you're in?}
  grants -- no --> none[Name only: Request access]
  grants -- yes --> best[The highest role given]
  best --> feature{Restricted feature?}
  feature -- not given it --> hiddenf[Its comments are hidden]
  feature -- given it, or not restricted --> ok[See and act with that role]
```

![A product's Access tab](images/access.webp)

*A product's Access tab: the access given, and who can see it and why.*

## Asking for access

Someone who can see a product's name but not inside it can **Request access**. The product's managers and the
organisation's Admins are notified, and can grant it in one click.

## Joining

- **Invitations:** invite people by email, with a role.
- **Allowed domains:** let anyone who signs in with your company's verified domain join automatically, with the
  organisation's default role.
- In the demo, everyone who signs in joins the demo organisation as a Commenter.

## Signing in

Pinmeld stores no passwords. People sign in with Google or your company's OpenID Connect provider (JumpCloud, Okta,
Entra ID, Keycloak, Authentik, Auth0, or the small Dex server that comes with Pinmeld). Disabling someone, or **Sign out
everywhere**, ends every session and token at once.

## Seeing who has access

Each product's **Access** tab lists who can reach it and why. The access map draws it as a chart, and can show what
someone else would see.

In the demo, visitors are Commenters in **Pinmeld tour** and Viewers in **Pinmeld guide**, which is why these docs are
read-only.

Back to the [Pinmeld guide](00-pinmeld-guide.md).
