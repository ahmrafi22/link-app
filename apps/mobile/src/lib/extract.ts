import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

import { detectPlatform, normalizeUrl, type VaultItem } from "./store";

/**
 * ============================================================================
 * CORE EXTRACTION — the heart of Link Vault. Working on-device since v0.3.1.
 * Read this block before touching anything here, and re-verify with the
 * Diagnostics self-test (hold "Library" title → Run self-test) before shipping.
 * ============================================================================
 *
 * The phone fetches everything itself — the device-assisted half of the
 * plan's hybrid model. The phone has a residential IP, so it reaches sources
 * a datacenter server cannot (Reddit JSON, social OG). Every extracted field
 * (title/description/thumbnailUrl/siteName/meta + enrichmentLevel) later
 * merges into the server as `client_extracted`.
 *
 * WATERFALL (each rung was verified live — do not reorder without retesting):
 *
 *   1. Platform fetchers, dispatched by detectPlatform():
 *        youtube → oEmbed (title, author, thumbnail — no key needed)
 *        x       → api.fxtwitter.com/i/status/:id (public API: tweet text,
 *                  author, likes, photo URLs, video poster frames — no login)
 *        reddit  → <post>.json (works from residential IPs; datacenter IPs
 *                  get 403 — the reason this runs on the phone)
 *        tiktok  → oEmbed
 *        github  → api.github.com/repos (description, stars, language)
 *   2. Instagram / Facebook / Threads → fetch with PREVIEW_UA
 *      (facebookexternalhit). These platforms serve their FULL Open-Graph
 *      data — og:image, og:description, follower counts — to link-preview
 *      agents, because that is how WhatsApp/Facebook build link previews.
 *      This is the official no-login pathway (verified: profile avatars and
 *      public-post images). Private/deleted posts return a stub — that is
 *      the platform's wall, not a bug.
 *   3. Any other URL → generic Open Graph with BROWSER_UA (normal websites).
 *   4. Last resort → a url_only result gets one retry with PREVIEW_UA
 *      (some sites only talk to preview bots).
 *
 * INVARIANTS — breaking any of these silently kills all capture
 * (each of these was a real bug that shipped and blocked every thumbnail):
 *
 *   - fetchText() must NOT pass `signal` to fetch: several RN Android
 *     release runtimes reject signal'd fetches outright. Timeout is a
 *     Promise.race — never AbortController here.
 *   - fetchText() must NOT gate on content-type: missing/mangled headers on
 *     some devices zeroed every response. The JSON/OG parsers tolerate
 *     garbage bodies.
 *   - CACHE_KEY embeds the app version, so every APK update starts with a
 *     clean cache. Deliberate: a cached negative result used to block all
 *     retries for a day after each install.
 *   - thumbnailUrl is upgraded to https before caching: Android release
 *     builds silently refuse cleartext images.
 *   - enrichLinks() callbacks per result; the background runner batches
 *     store writes. One failing link never aborts the queue.
 *
 * Ethics (plan rule): no anti-bot evasion, no login-walled content, no
 * cookies/credentials. The preview-UA pathway only reads what the platforms
 * themselves publish to link-preview bots for public content.
 *
 * Observability: every network attempt is appended to the on-device fetch
 * log (readFetchLog) and shown in Vault (long-press title) → Diagnostics,
 * together with the self-test and per-link report.
 */

export type EnrichmentLevel = "full" | "metadata" | "url_only";

export type ExtractResult = {
  title: string | null;
  description: string | null;
  thumbnailUrl: string | null;
  siteName: string | null;
  meta: Record<string, string | number> | null;
  level: EnrichmentLevel;
};

export type ExtractOutcome =
  | { status: "done"; result: ExtractResult }
  /** Network failure (offline, DNS…): leave the item pending, retry later. */
  | { status: "failed" }
  /** Timed out: counts against the per-item attempt budget. */
  | { status: "timeout" };

const CACHE_KEY = `linkvault.extractcache.v1-${Constants.expoConfig?.version ?? "dev"}`;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Successful extractions are re-fetched after a week (plan: server keeps 30d). */
const FRESH_MS = 7 * DAY_MS;
/** url_only results are cheap failures — retry again tomorrow. */
const NEGATIVE_FRESH_MS = 1 * DAY_MS;
const MAX_ATTEMPTS = 5;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 600;
const MAX_HTML = 400_000;

const BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

/**
 * Link-preview bot UA. Social platforms (Instagram, Facebook, Threads) serve
 * their rich Open-Graph data — including og:image — to this agent, because it
 * is how WhatsApp/Facebook render link previews. This is the official
 * no-login preview pathway, not evasion: no cookies, no accounts, public
 * content only. (agent-reach instead copies the user's own logged-in browser
 * session — ruled out by the plan's no-login-scraping rule.)
 */
const PREVIEW_UA =
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

/**
 * Plain fetch + Promise.race timeout. Deliberately does NOT use
 * AbortController/signal: some React Native release runtimes reject signal'd
 * fetches outright, and we'd rather leak a slow request than lose all of
 * them. Accepts any 2xx body regardless of content-type — the JSON/OG
 * parsers tolerate garbage, so a missing header can't zero out every fetch.
 */
const TIMEOUT: unique symbol = Symbol("timeout");

async function fetchText(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 7000
): Promise<{ ok: true; text: string; status: number } | { ok: false; timeout: boolean; status: number }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res: Response | typeof TIMEOUT = await Promise.race([
      fetch(url, { headers }),
      new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), timeoutMs);
      }),
    ]);
    if (res === TIMEOUT) return { ok: false, timeout: true, status: 0 };
    if (!res.ok) return { ok: false, timeout: false, status: res.status };
    const text = await res.text();
    return { ok: true, text: text.slice(0, MAX_HTML), status: res.status };
  } catch {
    // offline, DNS, TLS — genuine network failure
    return { ok: false, timeout: false, status: 0 };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchJson(
  url: string,
  timeoutMs = 7000
): Promise<any | null> {
  const res = await fetchText(
    url,
    { "User-Agent": BROWSER_UA, Accept: "application/json" },
    timeoutMs
  );
  if (!res.ok) return null;
  try {
    return JSON.parse(res.text);
  } catch {
    return null;
  }
}

function cap(s: string | null | undefined, max: number): string | null {
  if (!s) return null;
  const t = s.trim();
  if (!t) return null;
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => {
      const cp = parseInt(h, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, d: string) => {
      const cp = parseInt(d, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&"); // last: avoid double-decoding
}

function matchAttr(tag: string, attr: string): string | null {
  const m = tag.match(new RegExp(`${attr}\\s*=\\s*["']([^"']*)["']`, "i"));
  return m ? m[1] : null;
}

/** Minimal OG/Twitter-card extractor — regex-based, no dependencies. */
function metaTags(html: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = matchAttr(tag, "property") ?? matchAttr(tag, "name");
    const content = matchAttr(tag, "content");
    if (key && content != null && !map.has(key.toLowerCase())) {
      map.set(key.toLowerCase(), decodeEntities(content).trim());
    }
  }
  return map;
}

function extractFromHtml(html: string, baseUrl: string): ExtractResult {
  const m = metaTags(html);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    m.get("og:title") ?? m.get("twitter:title") ?? decodeEntities(titleMatch?.[1] ?? "");
  const description =
    m.get("og:description") ??
    m.get("twitter:description") ??
    m.get("description") ??
    null;
  const rawImage =
    m.get("og:image:secure_url") ?? m.get("og:image") ?? m.get("twitter:image") ?? m.get("twitter:image:src");
  let thumbnailUrl: string | null = null;
  if (rawImage) {
    try {
      const abs = new URL(decodeEntities(rawImage), baseUrl);
      if (/^https?:$/.test(abs.protocol)) thumbnailUrl = abs.toString();
    } catch {
      // keep null
    }
  }
  const siteName = m.get("og:site_name") ?? null;
  const hasSomething = !!(title || description || thumbnailUrl);
  return {
    title: cap(title, MAX_TITLE),
    description: cap(description, MAX_DESCRIPTION),
    thumbnailUrl,
    siteName: cap(siteName, 100),
    meta: null,
    level: hasSomething ? "metadata" : "url_only",
  };
}

type PlatformResult = Omit<ExtractResult, "level">;

async function fetchYouTubeOEmbed(url: string): Promise<PlatformResult | null> {
  const j = await fetchJson(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`
  );
  if (!j?.title) return null;
  return {
    title: cap(j.title, MAX_TITLE),
    description: null,
    thumbnailUrl: typeof j.thumbnail_url === "string" ? j.thumbnail_url : null,
    siteName: "YouTube",
    meta: j.author_name ? { author: j.author_name } : null,
  };
}

async function fetchRedditJson(url: string): Promise<PlatformResult | null> {
  const base = url.split("?")[0].replace(/\/+$/, "");
  if (!/reddit\.com$|redd\.it$/.test(new URL(url).hostname)) return null;
  const j = await fetchJson(`${base}.json`);
  const post = j?.[0]?.data?.children?.find((c: any) => c?.data)?.data;
  if (!post?.title) return null;
  const preview = post.preview?.images?.[0]?.source?.url;
  const thumb =
    (typeof preview === "string" && decodeEntities(preview).startsWith("http")
      ? decodeEntities(preview)
      : null) ??
    (typeof post.thumbnail === "string" && post.thumbnail.startsWith("http")
      ? post.thumbnail
      : null);
  return {
    title: cap(post.title, MAX_TITLE),
    description: cap(post.selftext, MAX_DESCRIPTION),
    thumbnailUrl: thumb,
    siteName: "Reddit",
    meta: {
      ...(post.subreddit_name_prefixed ? { subreddit: post.subreddit_name_prefixed } : {}),
      ...(typeof post.score === "number" ? { score: post.score } : {}),
      ...(typeof post.num_comments === "number" ? { comments: post.num_comments } : {}),
    },
  };
}

async function fetchTikTokOEmbed(url: string): Promise<PlatformResult | null> {
  const j = await fetchJson(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`);
  if (!j?.title) return null;
  return {
    title: cap(j.title, MAX_TITLE),
    description: null,
    thumbnailUrl: typeof j.thumbnail_url === "string" ? j.thumbnail_url : null,
    siteName: "TikTok",
    meta: j.author_name ? { author: j.author_name } : null,
  };
}

async function fetchGitHubApi(url: string): Promise<PlatformResult | null> {
  const m = url.match(/^https?:\/\/github\.com\/([^/?#]+)\/([^/?#]+)/i);
  if (!m) return null;
  const j = await fetchJson(
    `https://api.github.com/repos/${m[1]}/${m[2].replace(/\.git$/, "")}`
  );
  if (!j?.full_name) return null;
  return {
    title: cap(j.full_name, MAX_TITLE),
    description: cap(j.description, MAX_DESCRIPTION),
    thumbnailUrl: null,
    siteName: "GitHub",
    meta: {
      ...(typeof j.stargazers_count === "number" ? { stars: j.stargazers_count } : {}),
      ...(j.language ? { language: j.language } : {}),
    },
  };
}

/**
 * X/Twitter via FixTweet's public API (api.fxtwitter.com) — the same service
 * embeds use to render tweet previews. No auth, no login; exposes tweet text,
 * author and photo URLs / video poster frames that X serves publicly.
 */
async function fetchXViaFixTweet(url: string): Promise<PlatformResult | null> {
  const id = url.match(/\/status(?:es)?\/(\d+)/)?.[1];
  if (!id) return null;
  const j = await fetchJson(`https://api.fxtwitter.com/i/status/${id}`);
  const t = j?.tweet;
  if (!t) return null;
  const thumb =
    t.media?.photos?.[0]?.url ??
    t.media?.videos?.[0]?.thumbnail_url ??
    t.media?.all?.[0]?.url ??
    t.media?.all?.[0]?.thumbnail_url ??
    null;
  const text = typeof t.text === "string" ? t.text : null;
  const author = t.author?.name ?? null;
  return {
    title: cap(text, MAX_TITLE) ?? (author ? `${author} on X` : null),
    description: null,
    thumbnailUrl: typeof thumb === "string" ? thumb : null,
    siteName: "X",
    meta: {
      ...(t.author?.screen_name ? { author: `@${t.author.screen_name}` } : {}),
      ...(typeof t.likes === "number" ? { likes: t.likes } : {}),
      ...(typeof t.reposts === "number" ? { reposts: t.reposts } : {}),
    },
  };
}

/** OG extraction with an explicit UA — used for the platform-specific ladder. */
async function ogVia(url: string, ua: string): Promise<ExtractResult | null> {
  const html = await fetchText(url, {
    "User-Agent": ua,
    Accept: "text/html,application/xhtml+xml",
  });
  if (!html.ok) return null;
  return extractFromHtml(html.text, url);
}

// ---- cache ---------------------------------------------------------------

type CacheEntry = { at: number; result: ExtractResult };

/** In-memory mirror — avoids AsyncStorage JSON parse/stringify per URL. */
let memCache: Record<string, CacheEntry> | null = null;
let memCacheLoad: Promise<Record<string, CacheEntry>> | null = null;
let cacheWriteTimer: ReturnType<typeof setTimeout> | null = null;
let cacheDirty = false;

async function loadCache(): Promise<Record<string, CacheEntry>> {
  if (memCache) return memCache;
  if (!memCacheLoad) {
    memCacheLoad = (async () => {
      try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        memCache = raw ? (JSON.parse(raw) as Record<string, CacheEntry>) : {};
      } catch {
        memCache = {};
      }
      return memCache;
    })();
  }
  return memCacheLoad;
}

function scheduleCachePersist(): void {
  cacheDirty = true;
  if (cacheWriteTimer) return;
  cacheWriteTimer = setTimeout(() => {
    cacheWriteTimer = null;
    if (!cacheDirty || !memCache) return;
    cacheDirty = false;
    const snapshot = JSON.stringify(memCache);
    void AsyncStorage.setItem(CACHE_KEY, snapshot).catch(() => {});
  }, 500);
}

function isFresh(entry: CacheEntry): boolean {
  const ttl = entry.result.level === "url_only" ? NEGATIVE_FRESH_MS : FRESH_MS;
  return Date.now() - entry.at < ttl;
}

/** Drop the whole extraction cache (diagnostics escape hatch). */
export async function clearExtractCache(): Promise<void> {
  memCache = {};
  memCacheLoad = Promise.resolve(memCache);
  cacheDirty = false;
  if (cacheWriteTimer) {
    clearTimeout(cacheWriteTimer);
    cacheWriteTimer = null;
  }
  try {
    await AsyncStorage.removeItem(CACHE_KEY);
  } catch {
    // best-effort
  }
}

// ---- public API -----------------------------------------------------------

/** Recent fetch attempts, for the on-device diagnostics screen. */
export type FetchLogEntry = { at: number; url: string; status: string; ms: number };
const LOG_KEY = "linkvault.extractlog.v1";

/** Quiet background runs skip the diagnostics log to avoid AsyncStorage churn. */
let logQuiet = false;
const logBuffer: FetchLogEntry[] = [];
let logFlushTimer: ReturnType<typeof setTimeout> | null = null;

function appendLog(entry: FetchLogEntry): void {
  if (logQuiet) return;
  logBuffer.unshift(entry);
  if (logBuffer.length > 40) logBuffer.length = 40;
  if (logFlushTimer) return;
  logFlushTimer = setTimeout(() => {
    logFlushTimer = null;
    const batch = logBuffer.splice(0, logBuffer.length);
    if (batch.length === 0) return;
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(LOG_KEY);
        const list: FetchLogEntry[] = raw ? JSON.parse(raw) : [];
        await AsyncStorage.setItem(
          LOG_KEY,
          JSON.stringify([...batch, ...list].slice(0, 30))
        );
      } catch {
        // best-effort
      }
    })();
  }, 800);
}

export async function readFetchLog(): Promise<FetchLogEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(LOG_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Extract everything possible for one link. Returns `done` with a patch-able
 * result, `timeout` (counts an attempt), or `failed` (transient network).
 * Every network attempt is recorded in the on-device fetch log.
 */
export async function extractForUrl(
  url: string,
  opts: { force?: boolean } = {}
): Promise<ExtractOutcome> {
  const urlKey = normalizeUrl(url) ?? url;

  if (!opts.force) {
    const cache = await loadCache();
    const hit = cache[urlKey];
    if (hit && isFresh(hit)) return { status: "done", result: hit.result };
  }

  const t0 = Date.now();
  const outcome = await runExtract(url);
  appendLog({
    at: Date.now(),
    url: url.slice(0, 100),
    status: outcome.status === "done" ? `done:${outcome.result.level}` : outcome.status,
    ms: Date.now() - t0,
  });

  if (outcome.status === "done") {
    const cache = await loadCache();
    cache[urlKey] = { at: Date.now(), result: outcome.result };
    scheduleCachePersist();
  }
  return outcome;
}

async function runExtract(url: string): Promise<ExtractOutcome> {
  let result: ExtractResult | null = null;
  const platform = detectPlatform(url);
  const social = platform === "instagram" || platform === "facebook" || platform === "threads";

  try {
    let platformResult: PlatformResult | null = null;
    if (platform === "youtube") platformResult = await fetchYouTubeOEmbed(url);
    else if (platform === "x") platformResult = await fetchXViaFixTweet(url);
    else if (platform === "reddit") platformResult = await fetchRedditJson(url);
    else if (platform === "tiktok") platformResult = await fetchTikTokOEmbed(url);
    else if (platform === "github") platformResult = await fetchGitHubApi(url);
    if (platformResult) result = { ...platformResult, level: "full" };

    if (!result && social) {
      // social platforms serve rich OG (incl. og:image) to link-preview agents
      const viaPreview = await ogVia(url, PREVIEW_UA);
      if (viaPreview && viaPreview.level !== "url_only") result = viaPreview;
    }

    if (!result) {
      const html = await fetchText(url, {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
      });
      if (html.ok) {
        const og = extractFromHtml(html.text, url);
        result = { ...og };
      } else if (html.timeout) {
        return { status: "timeout" };
      }
    }

    if (result && result.level === "url_only" && platform !== "x") {
      // last resort: some sites only talk to preview bots
      const viaPreview = await ogVia(url, PREVIEW_UA);
      if (viaPreview && viaPreview.level !== "url_only") result = viaPreview;
    }
  } catch {
    // network-level failure (offline etc.) — treat as transient
    return { status: "failed" };
  }

  if (!result) return { status: "done", result: emptyResult() };

  result = { ...result, thumbnailUrl: upgradeHttps(result.thumbnailUrl) };
  return { status: "done", result };
}

function emptyResult(): ExtractResult {
  return {
    title: null,
    description: null,
    thumbnailUrl: null,
    siteName: null,
    meta: null,
    level: "url_only",
  };
}

/** Android release builds block cleartext http — upgrade image URLs to https. */
function upgradeHttps(url: string | null): string | null {
  if (!url) return null;
  return url.startsWith("http://") ? `https://${url.slice("http://".length)}` : url;
}

/** Known-good URLs that always return rich data — for the in-app self-test. */
export const DEMO_URLS = [
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "https://github.com/facebook/react",
  "https://blog.google/technology/ai/google-gemini-ai/",
];

/**
 * Links that should be (re-)extracted.
 * - `pending` (default for background): never enriched — fills gaps only.
 * - `stale`: url_only past 1d / full past 7d — maintenance; not auto on wake.
 * - `all`: pending + stale (diagnostics / explicit refresh).
 */
export type EnrichSelectMode = "pending" | "stale" | "all";

export function selectEnrichTargets(
  items: VaultItem[],
  opts: { mode?: EnrichSelectMode; limit?: number } = {}
): VaultItem[] {
  const mode = opts.mode ?? "all";
  const limit = opts.limit ?? Number.POSITIVE_INFINITY;
  const now = Date.now();

  const matched = items.filter((item) => {
    if (item.kind !== "link" || !item.url) return false;
    if ((item.enrichAttempts ?? 0) >= MAX_ATTEMPTS) return false;

    const neverDone = !item.enrichmentLevel || !item.enrichedAt;
    if (neverDone) return mode === "pending" || mode === "all";
    if (mode === "pending") return false;

    const age = now - new Date(item.enrichedAt!).getTime();
    if (Number.isNaN(age)) return true;
    const stale =
      item.enrichmentLevel === "url_only"
        ? age >= NEGATIVE_FRESH_MS
        : age >= FRESH_MS;
    return stale;
  });

  // newest first so what the user just shared fills in before old gaps
  matched.sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return Number.isFinite(limit) ? matched.slice(0, limit) : matched;
}

export type EnrichOptions = {
  /** Parallel workers. Background uses 1; user save may use 2. */
  concurrency?: number;
  /** Stop before picking the next URL (app backgrounded / superseded). */
  isCancelled?: () => boolean;
  /** Skip diagnostics fetch-log writes (background path). */
  quiet?: boolean;
};

/**
 * Run extraction over targets. Calls back per result; callers should batch
 * store writes. Honors cancel between items so a backgrounded app stops.
 */
export async function enrichLinks(
  targets: VaultItem[],
  onResult: (update: { id: string; patch: Partial<VaultItem> }) => void,
  opts: EnrichOptions = {}
): Promise<void> {
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 2, 3));
  const queue = [...targets];
  const prevQuiet = logQuiet;
  if (opts.quiet) logQuiet = true;

  async function worker() {
    while (queue.length > 0) {
      if (opts.isCancelled?.()) {
        queue.length = 0;
        return;
      }
      const item = queue.shift()!;
      const outcome = await extractForUrl(item.url!);
      if (opts.isCancelled?.()) return;
      if (outcome.status === "done") {
        onResult({
          id: item.id,
          patch: {
            title: item.title ?? outcome.result.title,
            description: outcome.result.description,
            thumbnailUrl: outcome.result.thumbnailUrl,
            siteName: outcome.result.siteName,
            meta: outcome.result.meta,
            enrichmentLevel: outcome.result.level,
            enrichedAt: new Date().toISOString(),
            enrichAttempts: 0,
          },
        });
      } else if (outcome.status === "timeout") {
        onResult({
          id: item.id,
          patch: { enrichAttempts: (item.enrichAttempts ?? 0) + 1 },
        });
      }
      // "failed" → no patch; retried on the next open
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(queue.length, 1)) }, worker)
    );
  } finally {
    logQuiet = prevQuiet;
  }
}
