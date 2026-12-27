# Link Vault — mobile app

Local-first capture inbox for [the Link Vault plan](../PLAN.md) (Phase 2, local-only stage). Share a link from **any** app — X, Instagram, YouTube, your browser — tap **Link Vault** in the share sheet, and it is stored on-device and listed here — **without ever leaving the app you were using**. No server, no accounts, no other services yet.

## What it does

- **Seamless share-sheet capture** — a native invisible trampoline activity (`ReceiverActivity`, injected by the local config plugin `plugins/with-android-share-target.js`) receives the share (`ACTION_SEND`, `text/*`), puts it in `files/linkvault/inbox/`, shows a "Saved to Link Vault" toast, and finishes in milliseconds. You stay in the app you were using. See [Background capture](#background-capture) for what happens next.
- **On-device enrichment** — when the app is opened (or foregrounded), links are auto-enriched 3 at a time (`src/lib/extract.ts`): YouTube/TikTok oEmbed, Reddit `.json`, GitHub API, then generic OG/Twitter-card tags as fallback. The phone's residential IP reaches what a datacenter server cannot (plan: hybrid device-assisted model). Results cached 7 days (failed lookups 1 day), 7 s timeout per step, attempt budget for dead pages. X/Instagram/Facebook stay login-walled → "Link only" — no anti-bot evasion.
- **Platform folders + infinite canvas** — the home screen is a folder grid, one folder per platform (plus All / Starred / Notes), each showing fanned thumbnails. Opening a folder defaults to an **infinite canvas**: items scattered like stamps on a pannable surface (deterministic pseudo-random placement + rotation), with a ✦/▦ toggle for the two-column grid view.
- **Item detail screen** — tap a card to see everything captured: thumbnail, title, description, platform + enrichment-level chip (green "Platform data" / blue "Page metadata" / gray "Link only"), source/domain, per-platform facts (subreddit, score, stars, author), timestamps, and actions: open / re-fetch / share out / copy / delete / star.
- **Local storage only** — items persist in AsyncStorage. Everything works offline.
- **Deduplication** — URLs are normalized (scheme/host lowercased, `utm_*`, `fbclid`, `igsh`, YouTube `si`, X `s`, etc. stripped) and re-shares bump a `×N` counter instead of creating a second entry, matching the plan's `seen_count` model.
- **Links and notes** — a share with only text (no URL) is saved as a note; captions shared with a link are kept with it.
- **Favorites** — star an item from its detail screen; a "★ Starred" filter chip appears when any starred item exists; starred cards carry a ★ badge.
- **Search** — instant and offline, over titles, categories, topics, authors, summaries, what is said in a video and what is in its picture. It forgives accents, endings and typing mistakes, and understands platforms ("insta"), kinds ("videos", "notes", "starred") and times ("last week", "in march"). A result says where the word was found if its card doesn't show it. With a server connected, saves about the same thing appear as *Similar* once you pause typing.
- **Open, copy, delete** — tap a row to open the link in an in-app browser tab; long-press for copy/open/delete.
- **Manual paste** — the input at the top doubles as the quick-capture form (and is the capture surface on web via `npm run web`).

## Running it (no Android Studio needed)

> The share target cannot run in **Expo Go** — the share extension/intent filters are native code compiled into the app binary, and Expo Go is a fixed pre-built binary. A one-time cloud-built dev client replaces Expo Go (and replaces any local Android SDK install).

Prerequisites: Node 24, npm, a free Expo account, and an Android phone (the share-sheet flow needs a real phone anyway).

One-time setup — build the dev client in Expo's cloud and install it on your phone:

```bash
npm install
npx eas login                      # free account at expo.dev
npm run build:dev                  # EAS cloud build (~15–20 min on the free tier)
```

When the build finishes, the terminal shows a QR code / link — open it on the phone and install the APK (allow "install unknown apps" when prompted).

Day-to-day development after that — live reload from your PC, no more builds:

```bash
npm start                          # phone and PC on the same Wi-Fi (or: npx expo start --tunnel)
```

Open **Link Vault** on the phone — it connects to Metro from your PC and hot-reloads JS changes. Native config changes (app.json/plugins) are the only thing that needs another `npm run build:dev`.

Testing the share target: open any app with a link (X, YouTube, browser…), tap **Share**, pick **Link Vault** — a toast confirms the save and you stay in the sender app. Open Link Vault afterwards and the item is in the list; sharing the same link twice bumps the `×N` badge.

`npm run build:apk` builds a standalone APK (no Metro connection) if you want to install it somewhere without the dev server.

## CI: APK from GitHub, no local Android SDK

Every push to `master`/`main` runs [.github/workflows/build-apk.yml](.github/workflows/build-apk.yml): GitHub's runner installs deps, runs `expo prebuild` (the `/android` folder is gitignored, so CI regenerates it), builds a **standalone release APK** (JS bundled, signed with the template's auto-generated debug keystore — fine for sideloading, no Metro or dev server needed) and publishes it two ways:

- **Releases** (the one to use) — `github.com/<you>/<repo>/releases` → newest `build-N` at the top → tap the `.apk` in the phone browser and install. Never expires, no login needed on a public repo.
- **Workflow artifacts** — repo Actions tab → the run → artifacts. Zipped, expires after ~90 days; use Releases instead.

No secrets or Expo account needed. To trigger a build without a push: Actions tab → "Build Android APK" → Run workflow. First build is slow (~15–20 min); later ones are faster thanks to the Gradle cache. Debug-signed is fine for sideloading; a release-signed build can be added later with a keystore secret.

## Project layout

```
plugins/share-target/*.kt # native silent share target: receive, upload, close when idle
plugins/with-android-share-target.js # copies those into the native project at prebuild, with their manifest entries
src/app/_layout.tsx   # RootLayout: themed Stack
src/app/index.tsx     # Home: folder grid, inbox drain, enrichment queue, search, paste input
src/app/folder/[name].tsx # Folder: infinite scattered canvas + grid toggle
src/app/item/[id].tsx # Detail screen: captured fields, enrichment chip, actions
src/app/diagnostics.tsx # hidden: network probe, per-link report, fetch log
src/components/cards.tsx # shared item card, masonry grid, canvas-card styles
src/lib/inbox.ts      # takes shares over from files/linkvault/inbox/ via expo-file-system
src/lib/extract.ts    # CORE EXTRACTION: OG/meta + platform fetchers, cache, enrichment queue
src/lib/search.ts     # search on the phone; search-query.ts reads the query, search-words.ts compares words
src/lib/meaning.ts    # similar saves by meaning, from the server
src/lib/folders.ts    # platform folder derivation + labels
src/lib/store.ts      # item types, loading and saving, useVault()
src/lib/link.ts       # platform names, "is this the same link" (same file as apps/web/lib/link.ts)
src/lib/theme.ts      # light/dark palette
scripts/make-icons.mjs# regenerates assets/images icon set (npm run icons)
```

Data is a single JSON array under AsyncStorage key `linkvault.items.v1`. When the backend phases land (per PLAN.md), this store is the seam to replace with API sync + offline queue.

## Retry

Items the **server** failed to fetch show a "Retry server fetch" button on their detail screen (server marks them `failed`). Healthy items show no retry controls.

## Background capture

Sharing never starts the app. The native share target (`plugins/share-target/*.kt`) runs in a small process of its own, without React Native:

1. `ReceiverActivity` writes the share to `files/linkvault/inbox/`, one file each, and finishes.
2. `ShareJobs` uploads it as an Android job: at once, or as soon as there is a connection. This needs `APP_SECRET` baked in at prebuild (from the repo secret of that name); without it, shares wait until the app opens.
3. A few seconds after the last thing is done, the process ends itself.

The app takes over whatever is still in the inbox when it opens, and the server recognizes a share that arrives both ways. In the app, `src/lib/background.ts` does one short round per visit; when you leave, it finishes what is half done and starts nothing new. After 5 minutes out of sight the app closes itself, unless a page you opened from it is still up.
