import { aiConfigured } from "@/lib/ai";
import { enrichItem } from "@/lib/enrich";
import { runContentPasses } from "@/lib/pipeline";
import { sb, sbErrorMessage, sbRows } from "@/lib/supabase";

export const dynamic = "force-dynamic";
// Hobby max with Fluid Compute — the sweep enriches a batch of 10 within it
export const maxDuration = 300;

const BATCH = 10;
const SWEEP_BUDGET_MS = 150_000;
type Row = { id: string; created_at: string };

/**
 * Manual/optional sweep — re-runs enrichment for stale pending/failed items
 * and heartbeat-writes Supabase. NOT currently scheduled: the daily cron was
 * parked as a future improvement (see PLAN.md). Trigger by hand with:
 *   curl -H "Authorization: Bearer $CRON_SECRET" <app>/api/cron/sweep
 * Auth: fail-closed — requires the CRON_SECRET bearer header.
 */
async function sweep(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json(
      { error: "cron_not_configured", hint: "set CRON_SECRET in Vercel env vars" },
      { status: 401 }
    );
  }
  const m = /^Bearer\s+(.+?)\s*$/i.exec(req.headers.get("authorization") ?? "");
  if (!m || m[1] !== secret) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  // items that never finished enriching, oldest first, small batch.
  // (Two plain queries — nested and()/or() logic trees parse unreliably.)
  const startedAt = Date.now();
  const cutoff = new Date(startedAt - 86400_000).toISOString();
  const base = `select=id,created_at&order=created_at.asc&limit=${BATCH}`;
  const unfinished = `items?${base}&status=in.(pending,failed)`;
  const responses = await Promise.all([
    sb(`${unfinished}&enriched_at=is.null`),
    sb(`${unfinished}&enriched_at=lt."${cutoff}"`),
  ]);
  // enriched, but the AI pass never landed (quota, outage, key added later)
  if (aiConfigured()) {
    responses.push(await sb(`items?${base}&status=eq.ready&summary=is.null`));
  }
  const byId = new Map<string, Row>();
  for (const res of responses) {
    if (!res.ok) {
      return Response.json(
        { error: "db_error", detail: sbErrorMessage(res, await res.json().catch(() => null)) },
        { status: 500 }
      );
    }
    for (const row of (await sbRows<Row>(res)) ?? []) byId.set(row.id, row);
  }
  const stale = [...byId.values()]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, BATCH);

  const results: Array<{ id: string; level: string; status: string }> = [];
  for (const item of stale) {
    // leave headroom under maxDuration; the next sweep takes the rest
    if (Date.now() - startedAt > SWEEP_BUDGET_MS) break;
    try {
      const r = await enrichItem(item.id);
      if (!r) continue;
      await runContentPasses(item.id);
      results.push({ id: item.id, level: r.level, status: r.status });
    } catch {
      // keep sweeping the rest
    }
  }

  // heartbeat: a write counts as activity for Supabase's pause timer
  await sb(`fetch_cache?on_conflict=url_hash`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      url_hash: "__heartbeat__",
      provider: "heartbeat",
      payload: { at: new Date().toISOString() },
      fetched_at: new Date().toISOString(),
    }),
  });

  return Response.json({
    ok: true,
    swept: results.length,
    results,
    time: new Date().toISOString(),
  });
}

export async function GET(req: Request) {
  return sweep(req);
}

export async function POST(req: Request) {
  return sweep(req);
}
