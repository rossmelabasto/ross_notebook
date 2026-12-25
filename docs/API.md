# API v1

A small JSON API for scripts and assistants. Create a token in *Account → Access tokens* and send it in every request:

```bash
curl -H "Authorization: Bearer $NOTEBOOK_TOKEN" "https://your-notebook.example/api/v1/search?q=binary+search"
```

| Route | Scope | |
|---|---|---|
| `GET /api/v1/me` | any | Username, and the name, scopes and expiry of the token |
| `GET /api/v1/subjects` | `read` | Names and number of notes |
| `GET /api/v1/notes?subject&limit&cursor` | `read` | Notes, last modified first. `limit` 1 to 100, default 20 |
| `GET /api/v1/notes/:id?max_chars&cursor` | `read` | One note in parts of `max_chars` characters, 100 to 50,000, default 8,000 |
| `GET /api/v1/search?q&subject&limit` | `read` | Fragments by meaning and by keyword. `limit` 1 to 20, default 6. Ranked, not paginated |
| `POST /api/v1/notes` `{ title, text, subject? }` | `write` | Adds a note: title up to 200 characters, text up to 20,000. Answers 201 |

- `subject` is the name of an existing subject.
- Lists answer `next_cursor`, which is `null` on the last page. Treat it as opaque.
- When a message does not fit in a part, it is cut and comes with `partial: true`. The next part continues at the same message `id`.
- The text of photos and voice notes is what the AI read in them.
- `search` answers `semantic: false` when it could only use keywords. Each search by meaning spends one embedding of the daily quota.
- There is no way to edit or delete through the API.
- `POST` is not idempotent: repeating it adds another note.

Errors are `{ "error": "message", "code": "stable_code" }`:

| Status | Codes |
|---|---|
| 400 | `bad_query`, `bad_subject`, `bad_limit`, `bad_max_chars`, `bad_cursor`, `bad_title`, `bad_text`, `bad_id`, `bad_json` |
| 401 | `invalid_token`: missing, wrong, revoked or expired |
| 403 | `insufficient_scope` |
| 404 | `note_not_found`, also for notes of other people |
| 413 | `too_large`: the body is over 256 KB |
| 429 | `rate_limited`, with `Retry-After`. `demo_limit` in demo accounts |

Limits per user and minute: 120 reads, 30 searches, 20 writes.

## Tokens

They look like `nbk_` followed by 43 characters (256 random bits). Up to 10 per user, valid for 1 to 365 days. The server keeps only a SHA-256: a fast hash is enough because the token is random, unlike a password. A demo account can create tokens, which stop working when the demo ends.
