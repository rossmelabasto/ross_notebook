# Changelog

## 2026-12-25 — 2.1.0: works offline, trash, spaced review and a new look

- **Offline.** The app opens without a connection and shows the notes kept on the device (the 30 most recent, plus any you opened). Text, photos and voice notes written offline wait in a durable outbox, survive closing the app and are sent once: every message carries a client id, so a resend never duplicates it. Creating a new note still needs a connection. Signing out erases the copies on the device.
- **Installed app.** Back closes menus, dialogs and drawers before leaving a note; each note, *Ask* and *Study* has its own address; share text or photos from another app; shortcuts for new note, ask and study; updates install as a whole and wait for you to tap *Reload*.
- **Trash.** Deleting a note moves it to the trash for 30 days, with *Undo*. Trashed notes are invisible to search, the AI and the API.
- **Notes.** *All* view across subjects, pinned notes, a color per subject, Markdown in messages (code with a copy button, checklists you can tick), camera capture, and long threads that load their latest 150 messages first.
- **Study.** Flashcards ask how well you knew each one and come back when they are due (Leitner boxes); *Today's review* gathers the due cards of every deck. Shuffling is now uniform.
- **Look.** Brand typeface for titles, better contrast, menus and dialogs as bottom sheets on phones, larger touch targets.
- Fixed: a photo or voice note could land in another note if you switched while it was uploading; the open note did not refresh after changing it on another device.
- Fixed: in the installed Android app the bottom bar could end up below the screen, because Chrome sometimes adds its hidden toolbar to `dvh`.
- The installed app picks up the current icon and the short name *Notebook*.
- Migration v4 adds columns to `notes` and `messages` and the `card_reviews` table.

## 2026-12-25 — Access tokens and API v1

- *Account → Access tokens*: personal tokens with read or write scope and an expiry of 7 to 365 days. The value is shown once and only its SHA-256 is stored. Changing or resetting a password revokes every token of that account.
- `/api/v1`: search, list, read and add notes with a token. Paginated, rate limited, and documented in [docs/API.md](docs/API.md). Session cookies do not work there, and tokens do not work anywhere else.
- Notes added through the API carry the token's name as their sender, so the thread shows what you did not write yourself.
- API search waits at most 4 seconds for the embedding and then answers with keywords only. Demo accounts always search by keyword, to spare the free quota.
- Rate limited responses now include `Retry-After`.
- Migration v3 adds the `api_tokens` table and changes nothing else.

## 2026-10-07 — Public demo and quota meters

- *Try the demo* (`DEMO_ENABLED=1`): a temporary 24-hour account with sample notes in Spanish or English, a pre-read whiteboard photo, and ready-made flashcards and quiz. Limits per account (8 AI questions, 2 study sets, 2 small photos, 2 short voice notes, no imports, no password changes), at most 3 demos per IP per hour, 25 active at once, and global daily caps. Leaving the demo deletes it; expired demos are cleaned up every 30 minutes. Demo accounts are hidden from the admin user list.
- Identical chunks reuse an existing embedding instead of calling the API again (sample notes cost no quota).
- Admin panel: today's free AI quota — exact for Groq (from its rate-limit headers), estimated for Gemini (counted locally against the free daily limits).

## 2026-10-07 — Open source

- Public release under the MIT license, with a clean history.
- Public landing page when signed out (features, screenshots, links to the repository and the author's portfolio). The installed PWA still opens straight to sign-in; `/#login` opens it too.
- Brand accent by default (lime in dark mode, violet in light mode); portable `sqlite-vec` loading (Linux/macOS, x64/arm64).
- README (EN/ES), architecture notes, contributing guide, security policy, GitHub Actions CI, configurable SSH deploy (`.deploy.env`).

## 2026-10-07 — v3: free tiers, fluid writing, themes

- All AI on free tiers: chat on Groq (`gpt-oss-120b`) with Gemini as fallback; embeddings (`gemini-embedding-001`) and image reading on Gemini; speech-to-text on Groq Whisper. Embeddings are paced to the free-tier limit; changing the embedding model triggers a full re-index; keyword search keeps working if embeddings fail.
- Outbox for writing: messages appear instantly and are sent in order in the background; the input never blocks or loses focus; failed sends can be retried and are retried automatically when the connection returns; per-note drafts survive reloads.
- Enter sends with a physical keyboard and inserts a newline on touch screens; pasting several lines offers "send as N messages"; long-press opens a message's menu on phones.
- Light / dark / system theme with accent colors and a full visual redesign.

## 2026-10-07 — v2: rebuilt from the ground up

- Hybrid retrieval: chunks of whole messages (with date and sender), sqlite-vec cosine search + FTS5/BM25, Reciprocal Rank Fusion; incremental indexing; follow-up questions rewritten as standalone queries; calibrated relevance threshold (Recall@6 93 % on real data).
- Streaming answers (SSE) with Markdown and clickable citations that jump to the exact message.
- Voice notes and WhatsApp audio transcribed; study mode (summaries, flashcards, quizzes); global `Ctrl+K` search; Markdown/zip export; message editing.
- Security: IDOR fix, localhost-only binding, trusted client IP only from the local proxy, CSRF protection, CSP, upload validation by file signature, sandboxed file serving, hashed session tokens with sliding expiry and session management, admin user management.
- Spanish/English UI, mobile layout with bottom navigation, modular code, versioned migrations, 30 tests, deploy with database snapshot and automatic rollback, backups including images and audio.

## 2026-08 — v1

- Notes as chat threads, images with OCR, WhatsApp import, a first RAG over sqlite-vec, accounts and a PWA.
