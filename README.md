# Moonstash

A library for the links you save. Share a link from any app → saved silently, enriched on-device, summarized and filed on a $0/month backend. People sign in with Google, and each has a library of their own.

## Layout

```
apps/mobile   Expo app (Android): silent share target, on-device extraction,
              folders + infinite-canvas UI, CI-built APK
apps/web      Next.js API + web UI (Vercel Hobby) — backend phases
supabase/     Postgres schema migrations (pgvector + hybrid search RPC),
              applied via the Supabase SQL editor
PLAN.md       master plan: architecture, free-tier limits, phase checklist
```

## CI

Every push to `main` that touches `apps/mobile/**` triggers a GitHub Actions build that publishes the APK as a Release (`build-N`). Commits scoped to `apps/web` skip the Android build.

## Secrets

Only `.env.example` files are ever committed. Real keys (`SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`, `FIREBASE_API_KEY`) live in the Vercel dashboard, and the signing key in two GitHub secrets. The APK carries no key at all: a phone gets a token of its own when someone signs in on it.

This repository is public. A Firebase admin key (`…-firebase-adminsdk-….json`) gives full control of the Firebase project; nothing here needs one, and `.gitignore` keeps it out.

## Signing in

Google is the only way in. Google tells the phone who it is, the server has Firebase confirm that, and gives the phone a token (`apps/web/lib/auth.ts`). To set it up:

1. **Firebase** → Authentication → Sign-in method: turn on Google. Project settings → Your apps → the Android app (`com.linkvault.app`): add the SHA-1 of the key the APK is signed with. The build prints it, in the step "Sign with our own key".
2. **App**: `extra.google.webClientId` in `apps/mobile/app.json` is the project's *web* client ID (`client_type: 3` in `google-services.json`).
3. **Vercel**: `FIREBASE_API_KEY` (`current_key` in `google-services.json`).
4. **Supabase**: `supabase/migrations/0006_accounts.sql`; see [supabase/README.md](supabase/README.md).
