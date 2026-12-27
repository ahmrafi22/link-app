import { aiConfigured } from "./ai";
import { aiEnrichItem, visionPassItem } from "./aiEnrich";
import { enrichItem } from "./enrich";
import { detectPlatform } from "./link";
import { urlHash } from "./normalize";
import { sb, sbRows } from "./supabase";

/**
 * Keeps the vault in order without a schedule: runs after the phone has pulled
 * its feed, at most every few minutes, and a little at a time.
 *
 *  - once: rows saved under older rules get today's platform and link key, and
 *    extra copies of a link are set aside (archived, never deleted);
 *  - from then on: saves the AI never got to, because it was busy or down when
 *    they arrived, are tried again.
 *
 * What it needs to remember lives in fetch_cache, next to the sweep's heartbeat.
 */
const RUN_MARK = "__upkeep__";
const REPAIR_MARK = "__upkeep:links-v2__";
const TRY_PREFIX = "sort:";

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

/** undefined = not set; null = the database didn't answer. */
async function readMark(key: string): Promise<Mark | undefined | null> {
  const rows = await sbRows<Mark>(
    await sb(`fetch_cache?url_hash=eq.${key}&select=url_hash,payload,fetched_at&limit=1`)
  );
  return rows && rows[0];
}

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

const patchItems = (filter: string, patch: Record<string, unknown>) =>
  sb(`items?${filter}`, { method: "PATCH", body: JSON.stringify(patch) }).then((r) => r.ok);

/** Never throws. Safe to call as often as you like. */
export async function runUpkeep(): Promise<void> {
  try {
    const last = await readMark(RUN_MARK);
    if (last === null) return;
    if (last && Date.now() - Date.parse(last.fetched_at) < EVERY) return;
    if (!(await setMark(RUN_MARK))) return;

    const repaired = await readMark(REPAIR_MARK);
    if (repaired === null) return;
    if (!repaired) {
      // not marked unless all of it worked, so a cut-off repair starts over
      if (!(await repairLinks()) || !(await keepChosenUncategorized())) return;
      if (!(await setMark(REPAIR_MARK))) return;
    }
    await sortLeftovers(repaired?.fetched_at ?? new Date().toISOString());
  } catch {
    // the next pull gives it another go
  }
}

// ---- once: rows from before the shared link rules --------------------------

type LinkRow = {
  id: string;
  url: string;
  url_hash: string | null;
  platform: string | null;
  state: string;
};

async function repairLinks(): Promise<boolean> {
  const rows: LinkRow[] = [];
  for (;;) {
    const page = await sbRows<LinkRow>(
      await sb(
        "items?url=not.is.null&select=id,url,url_hash,platform,state" +
          `&order=created_at.asc,id.asc&limit=1000&offset=${rows.length}`
      )
    );
    if (!page) return false;
    if (page.length === 0) break;
    rows.push(...page);
  }

  const byLink = new Map<string, LinkRow[]>();
  for (const row of rows) {
    const key = urlHash(row.url);
    byLink.set(key, [...(byLink.get(key) ?? []), row]);
  }

  const jobs: Array<() => Promise<boolean>> = [];
  for (const [hash, same] of byLink) {
    // oldest first, so the one that stays is the first time it was saved
    const main = same.find((r) => r.state !== "archived");
    if (!main) continue;
    const copies = same.filter((r) => r !== main);
    const platform = detectPlatform(main.url);
    if (copies.length > 0) {
      jobs.push(() => joinCopies(main.id, copies, { url_hash: hash, platform }));
    } else if (main.url_hash !== hash || main.platform !== platform) {
      jobs.push(() => patchItems(`id=eq.${main.id}`, { url_hash: hash, platform }));
    }
  }

  let ok = true;
  for (let i = 0; i < jobs.length; i += 8) {
    const done = await Promise.all(jobs.slice(i, i + 8).map((job) => job()));
    ok = ok && done.every(Boolean);
  }
  return ok;
}

/** What the row that stays takes from its copies where it has nothing itself. */
const FILL = [
  "title",
  "description",
  "raw_text",
  "thumbnail_url",
  "extracted_text",
  "summary",
  "image_context",
  "transcript",
  "meta",
];

async function joinCopies(
  mainId: string,
  copies: LinkRow[],
  patch: Record<string, unknown>
): Promise<boolean> {
  const copyIds = copies.map((c) => c.id);
  const all = await sbRows<Record<string, any>>(
    await sb(`items?id=in.(${[mainId, ...copyIds].join(",")})&select=*`)
  );
  const main = all?.find((r) => r.id === mainId);
  if (!all || !main) return false;
  const rest = copyIds.flatMap((id) => all.find((r) => r.id === id) ?? []);

  for (const field of FILL) {
    const from = main[field] == null && rest.find((r) => r[field] != null);
    if (from) patch[field] = from[field];
  }
  if (!main.topics?.length) {
    const from = rest.find((r) => r.topics?.length);
    if (from) patch.topics = from.topics;
  }
  // a category the user picked beats the AI's, wherever it was picked
  const filed =
    [main, ...rest].find((r) => r.category_source === "manual") ??
    [main, ...rest].find((r) => r.category_id);
  if (filed && filed !== main) {
    patch.category_id = filed.category_id;
    patch.category_source = filed.category_source;
    patch.category_confidence = filed.category_confidence;
  }
  // copies set aside by an earlier, cut-off repair have been counted already
  const fresh = rest.filter((r) => r.state !== "archived");
  patch.seen_count = fresh.reduce((n, r) => n + r.seen_count, main.seen_count);
  patch.last_seen_at = [main, ...rest]
    .map((r) => (r.last_seen_at ?? r.created_at) as string)
    .reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  if (copyIds.includes(main.duplicate_of)) patch.duplicate_of = null;

  // copies first: one of them may hold the key the main row is about to get.
  // Without an embedding they stay out of related items and search by meaning.
  const list = `(${copyIds.join(",")})`;
  return (
    (await patchItems(`id=in.${list}`, {
      state: "archived",
      duplicate_of: mainId,
      url_hash: null,
      embedding: null,
    })) &&
    (await patchItems(`duplicate_of=in.${list}&id=neq.${mainId}`, { duplicate_of: mainId })) &&
    (await patchItems(`id=eq.${mainId}`, patch))
  );
}

/** "No category" used to be stored as if nobody had decided; the log knows better. */
async function keepChosenUncategorized(): Promise<boolean> {
  const events = await sbRows<{ item_id: string | null; payload: { category_id?: unknown } | null }>(
    await sb(
      "feedback_events?kind=eq.recategorize&select=item_id,payload&order=created_at.desc&limit=1000"
    )
  );
  if (!events) return false;
  const latest = new Map<string, unknown>();
  for (const e of events) {
    if (e.item_id && !latest.has(e.item_id)) latest.set(e.item_id, e.payload?.category_id);
  }
  const chosen = [...latest].filter(([, category]) => category === null).map(([id]) => id);
  for (let i = 0; i < chosen.length; i += 50) {
    const ids = chosen.slice(i, i + 50).join(",");
    if (!(await patchItems(`id=in.(${ids})&category_source=eq.none`, { category_source: "manual" }))) {
      return false;
    }
  }
  return true;
}

// ---- from then on: saves without a summary or category ---------------------

/**
 * Saves the AI never answered for, and, once each, those it left uncategorized
 * before `repairedAt`, when it couldn't see where similar saves were filed.
 */
async function sortLeftovers(repairedAt: string): Promise<void> {
  if (!aiConfigured()) return;
  const settled = new Date(Date.now() - SETTLED).toISOString();
  const pick = "state=neq.archived&select=id&order=created_at.desc&limit=1000";
  const [unanswered, unfiled, marks] = await Promise.all([
    sb(`items?summary=is.null&created_at=lt.${settled}&${pick}`).then((r) => sbRows<{ id: string }>(r)),
    sb(
      `items?summary=not.is.null&category_id=is.null&category_source=eq.none&created_at=lt.${encodeURIComponent(repairedAt)}&${pick}`
    ).then((r) => sbRows<{ id: string }>(r)),
    sb(`fetch_cache?url_hash=like.${TRY_PREFIX}*&select=url_hash,payload,fetched_at`).then((r) =>
      sbRows<Mark>(r)
    ),
  ]);
  if (!unanswered || !unfiled || !marks) return;

  const tried = new Map(marks.map((m) => [m.url_hash.slice(TRY_PREFIX.length), m]));
  const due = unanswered.filter(({ id }) => {
    const mark = tried.get(id);
    if (!mark) return true;
    const wait = WAITS[mark.payload.tries ?? 1];
    return wait !== undefined && Date.now() - Date.parse(mark.fetched_at) >= wait;
  });
  const batch = [...due, ...unfiled.filter(({ id }) => !tried.has(id))].slice(0, BATCH);

  const startedAt = Date.now();
  for (const { id } of batch) {
    if (Date.now() - startedAt > BUDGET) break;
    // counted before it runs, so one that never comes back can't loop
    if (!(await setMark(TRY_PREFIX + id, { tries: (tried.get(id)?.payload.tries ?? 0) + 1 }))) return;
    await enrichItem(id).catch(() => null);
    await visionPassItem(id);
    const outcome = await aiEnrichItem(id, { force: true });
    // the AI is busy: leave the others for later instead of using up their tries
    if ("status" in outcome && outcome.status === "failed") return;
  }
}
