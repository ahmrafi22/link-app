import { createHash } from "node:crypto";

import { linkKey } from "./link";

const TRACKING_KEYS = new Set([
  "si", "fbclid", "gclid", "ref_src", "ref_url", "spm", "scid",
  "_hsenc", "_hsmi", "mc_cid", "mc_eid",
]);
const TRACKING_PREFIXES = ["utm_", "igsh", "sc_", "trk_"];

/**
 * Clean up a shared URL for keeping: add a missing https://, drop the fragment,
 * strip tracking params. Returns null when the string is not a URL.
 * Whether two links are the same is linkKey's call, not this one's.
 */
export function normalizeUrl(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) {
    if (!/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(s)) return null;
    s = `https://${s}`;
  }
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_KEYS.has(key) || TRACKING_PREFIXES.some((p) => key.startsWith(p))) {
        u.searchParams.delete(key);
      }
    }
    return u.toString();
  } catch {
    return null;
  }
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The dedupe key on items: the same for every form of one link. */
export function urlHash(url: string): string {
  return sha256(linkKey(url) ?? url);
}

/**
 * Every hash a link may be stored under. Rows saved before linkKey existed are
 * keyed by their exact address, with or without www and a closing slash, until
 * upkeep has gone over them.
 */
export function urlHashes(url: string): string[] {
  const [, scheme, host, path, query] =
    /^(https?:\/\/)(?:www\.)?([^/?#]+)([^?#]*?)\/*(\?.*)?$/i.exec(url) ?? [];
  const forms = host
    ? ["", "www."].flatMap((www) =>
        ["", "/"].map((slash) => `${scheme}${www}${host}${path}${slash}${query ?? ""}`)
      )
    : [];
  return [...new Set([urlHash(url), ...[url, ...forms].map(sha256)])];
}

export function cap(s: string | null | undefined, max: number): string | null {
  if (!s) return null;
  const t = s.trim();
  if (!t) return null;
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}
