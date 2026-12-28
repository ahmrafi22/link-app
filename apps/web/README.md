# Moonstash — website and API

Next.js (App Router) on Vercel Hobby: the landing page at `/`, and the API the phones use.

## Landing page

Live at https://mooonstash.vercel.app (three o's). The app calls the API at https://web-two-lake-29.vercel.app, the same project under its first address, so that one has to stay.

`app/page.tsx`, with its parts in `app/landing/`. No animation library: scroll and hover are CSS, and each demo runs only while it is on screen and never for people who asked for less motion.

- **Download button and version** come from GitHub (`lib/release.ts`), checked once an hour, so a new release shows up without a deploy. If GitHub is down, the page keeps the last version it found.
- **The app's screens** are redrawn in HTML from the app's own sizes and colors (`app-ui.tsx`, `app-ui.css`). When `apps/mobile/src/lib/theme.ts` or `pocket.tsx` changes, change them too.
- **The saves shown** are made up (`saves.ts`), with pictures drawn for the page (`public/covers`).
- **What it says each place gives** (`works-with.tsx`) has to match `lib/enrich.ts` and `lib/transcripts.ts`.
- **Not ours:** the button is React Bits' Specular Button (MIT + Commons Clause, notice in `specular-link.tsx`), the marks are Ionicons (MIT) and Reddit's is Simple Icons (CC0). `logos.tsx` gives the platforms their original colors; the logos themselves belong to their owners.
- `app/opengraph-image.png` is a screenshot of the hero, for link previews.

## Endpoints

| Route | Auth | What |
|---|---|---|
| `GET /api/health` | none | liveness + config report; pings Supabase when configured |
| `POST /api/session` | none | sign in: `{idToken}` from Google → `{token, user}`; 403 if Firebase refuses it |
| `DELETE /api/session` | signed in | sign this phone out |
| `POST /api/captures` | signed in | capture intake: `{url?, text?, title?, capturedAt?, clientExtracted?}`; dedupes on `url_hash` (existing → bumps `seen_count`, returns `{saved:"existing"}`); new → inserts `status=pending`, returns 201 with the row |
| `GET /api/captures?state=&limit=&offset=&known=` | signed in | newest-first feed (`state` ∈ inbox/saved/follow_up/archived, limit 1–200, default 50); without `state`, archived saves are left out. Each page has a `tag`; send it back as `known` and an unchanged page comes back as `{unchanged:true}` without its rows. Page one also starts the upkeep below |
| `GET /api/search?q=&state=` | signed in | best first; each match says what it is `by`: `words`, `meaning` or `both`. Saves that are merely nearest, not near, are left out (`lib/meaning.ts`) |
| `DELETE /api/captures/:id` | signed in | remove one item (phone delete sync) |
| `POST /api/captures/:id/retry` | signed in | forced re-enrichment + AI pass for one item (phone retry button) |
| `POST /api/captures/:id/recategorize` | signed in | manual correction `{category_id: uuid\|null}` — sets `category_source=manual` (AI never overrides), records a feedback event |
| `GET\|POST /api/categories` | signed in | list with item counts / create manually |
| `GET\|POST /api/cron/sweep` | Bearer `CRON_SECRET` | **manual only** — re-enrich stale pending/failed items (batch 10) + Supabase heartbeat. Not scheduled; daily cron is a future improvement |

**Signed in** means `Authorization: Bearer <token>`, with the token from `POST /api/session`. It opens that person's library and no other: routes get their database access from `openLibrary()` (`lib/auth.ts`), which adds the owner to every query (`ownedBy()` in `lib/supabase.ts`). Only a token nobody has is a 401, and that makes the phone ask to sign in again; when the database doesn't answer it is a 503.

AI layer (Phase ④): after enrichment, one `gemini-2.5-flash` JSON-mode call per item → summary + topics + category (existing ≥0.7 assigned, new ≥0.8 auto-created, else uncategorized) + `gemini-embedding-001` @ 768 dims (near-duplicates >0.96 same platform). Any OpenAI-compatible endpoint works instead via `OPENAI_API_KEY`/`OPENAI_BASE_URL`/`OPENAI_MODEL`/`OPENAI_EMBEDDING_MODEL` — Gemini wins when both are set. Without a key everything degrades gracefully: items just stay uncategorized.

**Upkeep** (`lib/upkeep.ts`) needs no schedule: it runs after a feed pull, at most every 5 minutes, up to 5 saves a round, for each person on their own. It retries saves the AI never answered for.

**Links people send in** are fetched through `lib/public-fetch.ts`, which refuses addresses inside a private network.

**Link rules** (`lib/link.ts`): platform names and "is this the same link" must match the phone, so the file is identical to `apps/mobile/src/lib/link.ts`. Change both.

`clientExtracted` carries the phone's on-device extraction result (`{title, description, image, source}`) so the server skips re-fetching — sets `enrichment_level` to `full_device`/`metadata`. The server fills gaps in `after()` (Phase ③ waterfall: platform fetchers → OG, 6 s/step, successes cached 30 days in `fetch_cache`, errors 1 day) and the daily cron sweeps anything left stale.

Missing Supabase or Firebase env: 503.

## Local dev

```bash
npm install
cp .env.example .env.local   # fill in real values
npm run dev
```

## Deploy (Vercel)

1. Import the repo; set **Root Directory = `apps/web`** (framework auto-detects Next.js).
2. Environment variables (Project → Settings → Environment Variables): `FIREBASE_API_KEY`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` — and later `GEMINI_API_KEY`, `CRON_SECRET`.
3. Deploy, then smoke test:

```bash
curl https://<app>.vercel.app/api/health          # auth: "google", supabase: "ok"
curl -i https://<app>.vercel.app/api/captures     # 401 without signing in
```

## Secrets

- The APK carries no key. The token a phone gets at sign-in is stored here only as a hash.
- `SUPABASE_SECRET_KEY` (service role) bypasses all row-level security — Vercel env vars only, never in the app, never committed.
