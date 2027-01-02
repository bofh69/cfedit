# Notes for coding agents

See [DESIGN.md](DESIGN.md) for how Crossfire Creator is built and [docs/development.md](docs/development.md) for its tests.

## Tell users about important changes

When a change is important for users to know about (a new feature they would look for, something that works differently from what they are used to, something they must do), it should come with a notification to every user. Fixes, refactoring and small improvements do not need one.

**Ask the developer first.** Propose the exact text, and add the notification only once they approve it. If they have not answered, leave it out and say so.

It is a migration of its own in `crates/crossfire-creator-server/migrations/`, in the same change, so each server tells its users once, when it is updated:

```sql
-- News: <what changed>.
INSERT INTO notification (user_id, kind, actor, body)
    SELECT id, 'news', 'CF Creator', '<the approved text>' FROM user
    WHERE disabled = 0 AND EXISTS (SELECT 1 FROM event);
```

- Leave the `email` column out: it is 0 by default, and news must never be e-mailed.
- `EXISTS (SELECT 1 FROM event)` keeps old news from the first user of a new server, whose audit log is still empty.
- Write for users, not developers: what they can do now and where to find it, in a sentence or two of plain text (it is not Markdown). Double any `'`.
- A migration that has been released must not be edited, so get the text right first.
