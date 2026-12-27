/**
 * What a link is: the platform it belongs to, and when two links are the same.
 *
 * The phone and the server both decide this, and must agree: otherwise a save
 * lands in the wrong folder or shows up twice. So this file exists twice, word
 * for word: apps/mobile/src/lib/link.ts and apps/web/lib/link.ts. Change both.
 */

/** Short links included: they are what the platforms' own share buttons give. */
const PLATFORM_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)(x|twitter)\.com$|^t\.co$/, "x"],
  [/(^|\.)(instagram\.com|instagr\.am)$/, "instagram"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.watch|fb\.me)$/, "facebook"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)(reddit\.com|redd\.it)$/, "reddit"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)threads\.(net|com)$/, "threads"],
  [/(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$|^pin\.it$/, "pinterest"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, "linkedin"],
  [/(^|\.)github\.com$/, "github"],
];

function parse(url: string): URL | null {
  try {
    const u = new URL(url.trim());
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u : null;
  } catch {
    return null;
  }
}

const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");

function platformOf(host: string): string | null {
  return PLATFORM_HOSTS.find(([hosts]) => hosts.test(host))?.[1] ?? null;
}

/** A platform's name, or the site's own host. null = not a web link. */
export function detectPlatform(url: string | null): string | null {
  const u = url ? parse(url) : null;
  return u && (platformOf(hostOf(u)) ?? hostOf(u));
}

/** Added by whoever passed the link on; they don't change what it opens. */
const TRACKING =
  /^(utm_.*|igsh.*|sc_.*|trk_.*|fbclid|gclid|dclid|msclkid|si|mkt_tok|mc_cid|mc_eid|ref_src|ref_url|_hsenc|_hsmi|spm|scid)$/;
const PLATFORM_TRACKING: Record<string, RegExp> = {
  x: /^(s|t|cn)$/,
  instagram: /^(img_index|story_media_id|hl)$/,
  facebook: /^(mibextid|rdid)$/,
  youtube: /^(feature|pp)$/,
  reddit: /^(share_id|context)$/,
  tiktok: /^(_r|_t|is_from_webapp|sender_device|is_copy_url)$/,
  linkedin: /^(trk|rcm)$/,
};

/**
 * Equal for links that open the same thing: with or without www, on the mobile
 * site, with someone's tracking attached. Only for comparing; what gets opened
 * is always the link as it was saved. null = not a web link.
 */
export function linkKey(url: string): string | null {
  const u = parse(url);
  if (!u) return null;
  let host = hostOf(u);
  let path = u.pathname.replace(/\/+$/, "");
  const platform = platformOf(host);
  const tracking = PLATFORM_TRACKING[platform ?? ""];
  const params: Array<[string, string]> = [];
  u.searchParams.forEach((value, name) => {
    const key = name.toLowerCase();
    if (!TRACKING.test(key) && !tracking?.test(key)) params.push([name, value]);
  });

  if (platform) host = host.replace(/^(m|mobile|mbasic|web|old|new|np)\./, "");
  if (host === "twitter.com") host = "x.com";
  if (platform === "pinterest" && host !== "pin.it") host = "pinterest.com";
  if (platform === "linkedin") host = host.replace(/^[a-z]{2}\.(?=linkedin)/, "");
  if (platform === "youtube") {
    const video =
      host === "youtu.be"
        ? /^\/([\w-]+)$/.exec(path)
        : /^\/(?:shorts|live|embed)\/([\w-]+)$/.exec(path);
    if (video) {
      host = "youtube.com";
      path = "/watch";
      params.push(["v", video[1]]);
    }
  }

  const query = params
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .sort()
    .join("&");
  return `https://${host}${path}${query ? `?${query}` : ""}`;
}
