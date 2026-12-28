/**
 * The newest Android build on GitHub, for the download button.
 *
 * GitHub's API allows 60 calls an hour per address, and a host shares its
 * addresses, so none of this uses it: the "latest" download link says which
 * release it leads to, and that release's own app.json says its version.
 */
const REPO = "ahmrafi22/link-app";
const LATEST = `https://github.com/${REPO}/releases/latest/download/app-release.apk`;

/** Shown only when GitHub can't be reached while the site is being built. */
const FALLBACK: Release = { version: "0.9.1", url: LATEST, megabytes: 57 };

export type Release = { version: string; url: string; megabytes: number };

const ask = (url: string, init?: RequestInit) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(8000) });

async function findLatest(): Promise<Release> {
  const hop = await ask(LATEST, { method: "HEAD", redirect: "manual" });
  const url = hop.headers.get("location");
  const tag = url?.match(/\/releases\/download\/([\w.-]+)\//)?.[1];
  if (!url || !tag) throw new Error("GitHub didn't say which release is the latest");

  const [app, file] = await Promise.all([
    ask(`https://raw.githubusercontent.com/${REPO}/${tag}/apps/mobile/app.json`),
    ask(url, { method: "HEAD" }),
  ]);
  const version = app.ok ? (await app.json())?.expo?.version : null;
  const bytes = Number(file.headers.get("content-length"));
  if (typeof version !== "string" || !file.ok || !bytes) {
    throw new Error(`Release ${tag} is missing its version or its file`);
  }
  return { version, url, megabytes: Math.round(bytes / 1e6) };
}

/**
 * While the site runs, a failure is thrown on purpose: the page then stays as it
 * was, with the last version it found, and asks again. A build has no page to
 * fall back on yet.
 */
export async function latestRelease(): Promise<Release> {
  try {
    return await findLatest();
  } catch (error) {
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    return FALLBACK;
  }
}
