import { aiConfigured } from "./ai";
import { aiEnrichItem, visionPassItem } from "./aiEnrich";
import { enrichItem } from "./enrich";
import { sb, sbRows, type Library } from "./supabase";

/**
 * Keeps a library in order without a schedule: runs after its owner's phone has
 * pulled the feed, at most every few minutes, and a little at a time. Saves the
 * AI never got to, because it was busy or down when they arrived, are tried
 * again.
 *
 * What it needs to remember lives in fetch_cache, next to the sweep's heartbeat.
 */
const runMark = (owner: string) => `__upkeep__:${owner}`;
const tryPrefix = (owner: string) => `sort:${owner}:`;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const EVERY = 5 * MINUTE;
/** A new save is still on its first way through the pipeline until then. */
const SETTLED = 10 * MINUTE;
const BATCH = 5;
const BUDGET = 120_000;
/** Wait before each next try; after the last one it's up to the retry button. */
const WAITS = [0, HOUR, 6 * HOUR, 24 * HOUR, 72 * HOUR];

type Mark = { url_hash: string; payload: { tries?: number }; fetched_at: string };

async function setMark(key: string, payload: Mark["payload"] = {}): Promise<boolean> {
  const res = await sb("fetch_cache?on_conflict=url_hash", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      url_hash: key,
      provider: "upkeep",
      payload,
      fetched_at: new Date().toISOString(),
    }),
  });
  return res.ok;
}

/** Never throws. Safe to call as often as you like. */
export async function runUpkeep(library: Library): Promise<void> {
  try {
    if (!aiConfigured()) return;
    const mark = runMark(library.owner);
    const last = await sbRows<Mark>(
      await sb(`fetch_cache?url_hash=eq.${encodeURIComponent(mark)}&select=fetched_at&limit=1`)
    );
    if (!last || (last[0] && Date.now() - Date.parse(last[0].fetched_at) < EVERY)) return;
    if (await setMark(mark)) await sortLeftovers(library);
  } catch {
    // the next pull gives it another go
  }
}

/** Saves the AI never answered for. */
async function sortLeftovers({ owner, db }: Library): Promise<void> {
  const prefix = tryPrefix(owner);
  const settled = new Date(Date.now() - SETTLED).toISOString();
  const [unanswered, marks] = await Promise.all([
    db(
      `items?summary=is.null&created_at=lt.${settled}&state=neq.archived` +
        "&select=id&order=created_at.desc&limit=1000"
    ).then((r) => sbRows<{ id: string }>(r)),
    sb(
      `fetch_cache?url_hash=like.${encodeURIComponent(prefix)}*&select=url_hash,payload,fetched_at`
    ).then((r) => sbRows<Mark>(r)),
  ]);
  if (!unanswered || !marks) return;

  const tried = new Map(marks.map((m) => [m.url_hash.slice(prefix.length), m]));
  const due = unanswered.filter(({ id }) => {
    const mark = tried.get(id);
    if (!mark) return true;
    const wait = WAITS[mark.payload.tries ?? 1];
    return wait !== undefined && Date.now() - Date.parse(mark.fetched_at) >= wait;
  });

  const startedAt = Date.now();
  for (const { id } of due.slice(0, BATCH)) {
    if (Date.now() - startedAt > BUDGET) break;
    // counted before it runs, so one that never comes back can't loop
    if (!(await setMark(prefix + id, { tries: (tried.get(id)?.payload.tries ?? 0) + 1 }))) return;
    await enrichItem(id).catch(() => null);
    await visionPassItem(id);
    const outcome = await aiEnrichItem(id, { force: true });
    // the AI is busy: leave the others for later instead of using up their tries
    if ("status" in outcome && outcome.status === "failed") return;
  }
}
