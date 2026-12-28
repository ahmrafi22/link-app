import { aiConfigured, aiEmbed, aiJson, aiVision } from "./ai";
import { findCategory, findOrCreateCategory, listCategories, type Category } from "./categories";
import { cap } from "./normalize";
import { fetchPublic } from "./public-fetch";
import { ownedBy, sb, sbRows, type Library } from "./supabase";

/**
 * Phase ④ — one LLM call per item (quota-friendly), exactly per PLAN.md:
 *   embed → store vector → top-8 semantic neighbors (also the >0.96
 *   near-duplicate source) → RAG context (categories + neighbors + last-10
 *   feedback events) → gemini-2.5-flash JSON mode → thresholds:
 *     existing category, confidence ≥ 0.7 → assign (ai_matched)
 *     nothing fits, new proposal ≥ 0.8      → auto-create (ai_new)
 *     otherwise                             → stays uncategorized (none)
 * Manual categories are never overwritten; the AI still adds summary/topics.
 */

const MIN_MATCH = 0.7;
const MIN_NEW = 0.8;
const DUP_SIMILARITY = 0.96;
const TOPICS_MAX = 6;
const VISION_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Phase ⑥ — vision pass: look INSIDE the item's thumbnail (og:image) and
 * store what it shows (scene + visible text) as image_context. Runs BEFORE
 * aiEnrichItem so the category decision sees the picture, not just metadata.
 * Bytes pass through to Gemini and are never stored.
 */
export async function visionPassItem(id: string): Promise<{ done: boolean }> {
  try {
    if (!aiConfigured()) return { done: false };
    const item = await loadItem(id);
    if (!item?.thumbnail_url || item.image_context) return { done: false };

    const imgRes = await fetchPublic(item.thumbnail_url, {
      signal: AbortSignal.timeout(8000),
    });
    if (!imgRes.ok) return { done: false };
    const mimeType = (imgRes.headers.get("content-type") ?? "").split(";")[0];
    if (!mimeType.startsWith("image/")) return { done: false };
    const buf = await imgRes.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > VISION_MAX_BYTES) return { done: false };

    const description = await aiVision(
      Buffer.from(buf).toString("base64"),
      mimeType,
      "Describe what is visually in this image in 2-3 plain sentences. Transcribe any visible text verbatim (usernames, captions, headlines, watermarks). Output plain text only — no markdown, no preamble."
    );
    if (!description) return { done: false };

    const patch: Record<string, unknown> = { image_context: cap(description, 800) };
    const wrote = await sb(`items?id=eq.${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    // image_context needs migration 0004 — enrich anyway, skip the column
    if (!wrote.ok && patch.image_context) {
      delete patch.image_context;
      if (Object.keys(patch).length > 0) {
        await sb(`items?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(patch) });
      }
    }
    return { done: true };
  } catch {
    return { done: false };
  }
}

type Item = Record<string, any>;

async function loadItem(id: string): Promise<Item | null> {
  const res = await sb(`items?id=eq.${id}&select=*&limit=1`);
  const rows = (await res.json().catch(() => null)) as Item[] | null;
  return rows?.[0] ?? null;
}

async function categoriesWithCounts(
  library: Library
): Promise<Array<Category & { count: number }>> {
  const cats = (await listCategories(library)) ?? [];
  const countsRes = await library.db(
    "items?category_id=not.is.null&state=neq.archived&select=category_id"
  );
  const rows = await sbRows<{ category_id: string }>(countsRes);
  const counts = new Map<string, number>();
  for (const r of rows ?? []) counts.set(r.category_id, (counts.get(r.category_id) ?? 0) + 1);
  return cats.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }));
}

type Correction = {
  category_name?: string | null;
  from_name?: string | null;
  item_title?: string | null;
};

async function recentCorrections({ db }: Library): Promise<string[]> {
  const res = await db(
    "feedback_events?kind=eq.recategorize&order=created_at.desc&limit=10&select=payload"
  );
  const rows = await sbRows<{ payload: Correction | null }>(res);
  return (rows ?? [])
    .map((r) => {
      const to = r.payload?.category_name;
      const from = r.payload?.from_name;
      if (!to) return null;
      const what = r.payload?.item_title ? `"${r.payload.item_title}"` : "an item";
      return from ? `owner moved ${what} from "${from}" to "${to}"` : `owner filed ${what} under "${to}"`;
    })
    .filter((s): s is string => Boolean(s));
}

/** A category name out of the model's reply. Told to leave it null, it may write "null". */
function nameFrom(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  return /^(null|none|n\/?a|undefined|uncategori[sz]ed)$/i.test(name) ? "" : name;
}

function sanitizeTopics(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is string => typeof t === "string")
    .map((t) =>
      t
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9\s-]/g, "")
        .replace(/\s+/g, "-")
        .slice(0, 24)
    )
    .filter((t) => t.length >= 2)
    .slice(0, TOPICS_MAX);
}

export type AiOutcome =
  | { status: "done"; category: string | null; duplicate: boolean }
  | { status: "failed"; reason: string }
  | { skipped: true; reason: string };

/** Run the AI pass for one item. Safe to call repeatedly; never throws. */
export async function aiEnrichItem(
  id: string,
  opts: { force?: boolean } = {}
): Promise<AiOutcome> {
  try {
    if (!aiConfigured()) return { skipped: true, reason: "ai_not_configured" };
    const item = await loadItem(id);
    if (!item) return { skipped: true, reason: "not_found" };
    if (
      !opts.force &&
      (item.category_source === "ai_matched" || item.category_source === "ai_new")
    ) {
      return { skipped: true, reason: "already_ai" };
    }

    // everything the AI gets to see besides the item comes from this library
    const library = ownedBy(item.owner_id);

    // 1) embed → store (needed by the related_items RPC + future search)
    const embedText = [
      item.title,
      item.description,
      item.platform ? `platform: ${item.platform}` : null,
      item.raw_text,
      item.image_context,
      (item.transcript ?? "").slice(0, 1200), // spoken content — the head carries the topic
      (item.extracted_text ?? "").slice(0, 1500),
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 6000);
    const embedding = await aiEmbed(embedText);
    if (embedding) {
      await sb(`items?id=eq.${id}`, {
        method: "PATCH",
        body: JSON.stringify({ embedding }),
      });
    }

    // 2) semantic neighbors — same call doubles as the duplicate check
    const neighbors: Array<{ title: string; category_id: string | null }> = [];
    let duplicateOf: string | null = null;
    if (embedding) {
      const rel = await library.db("rpc/related_items", {
        method: "POST",
        body: JSON.stringify({ source_item: id, match_count: 8 }),
      });
      const rows = await sbRows<{
        id: string;
        title: string | null;
        platform: string | null;
        category_id: string | null;
        similarity: number;
      }>(rel);
      for (const r of rows ?? []) {
        if (r.id === id) continue;
        if (
          !duplicateOf &&
          r.similarity > DUP_SIMILARITY &&
          item.platform &&
          r.platform === item.platform
        ) {
          duplicateOf = r.id;
        }
        neighbors.push({ title: r.title ?? "(untitled)", category_id: r.category_id });
      }
    }

    // 3) RAG context
    const cats = await categoriesWithCounts(library);
    const context: Record<string, unknown> = {};
    context.item = {
        platform: item.platform,
        url: item.url,
        title: item.title,
        description: item.description,
        caption: item.raw_text,
        image_context: item.image_context ?? undefined,
        transcript: (item.transcript ?? "").slice(0, 4000) || undefined,
        page_excerpt: (item.extracted_text ?? "").slice(0, 1200),
      };
    context.existing_categories = cats.map((c) => ({
      name: c.name,
      description: c.description,
      item_count: c.count,
    }));
    context.similar_items_in_vault = neighbors.map((n) => ({
      title: n.title,
      category: cats.find((c) => c.id === n.category_id)?.name ?? null,
    }));
    context.recent_owner_corrections = await recentCorrections(library);

    // 4) one strict-JSON call
    const parsed = await aiJson(
      [
        "You organize one person's personal link vault.",
        "Summarize the item and decide its category.",
        "Respond with STRICT JSON only, no markdown:",
        '{"summary": "two sentences", "topics": ["kebab-case", "..."],',
        ' "category_decision": {"existing_category": "exact name" or null,',
        '  "new_category": {"name": "...", "description": "one line"} or null,',
        '  "confidence": 0.0-1.0, "reason": "short"}}',
        "Rules:",
        "- Prefer an existing category; only propose new_category when nothing fits.",
        "- similar_items_in_vault shows where the closest saves are filed. When this item belongs with them, use the same category.",
        "- confidence is your certainty; 0.7+ assigns an existing category, 0.8+ creates a new one. Below those, leave both null — never guess.",
        "- topics: max 6, lowercase kebab-case.",
        "- Recent owner corrections are strong signals; follow them.",
      ].join("\n"),
      JSON.stringify(context)
    );
    if (!parsed) return { status: "failed", reason: "llm_call_failed" };

    // 5) apply thresholds
    const decision = (parsed.category_decision ?? {}) as Record<string, any>;
    const confidence = Math.min(1, Math.max(0, Number(decision.confidence) || 0));
    const patch: Record<string, unknown> = {
      status: "ready",
    };
    // a thin reply must not erase what an earlier pass already produced
    const summary = cap(typeof parsed.summary === "string" ? parsed.summary : null, 500);
    if (summary) patch.summary = summary;
    const topics = sanitizeTopics(parsed.topics);
    if (topics.length) patch.topics = topics;

    let assignedName: string | null = null;
    const manual = item.category_source === "manual";
    if (!manual) {
      const existingName = nameFrom(decision.existing_category);
      const newName = nameFrom(decision.new_category?.name);
      const known =
        findCategory(cats, existingName) ?? (existingName ? null : findCategory(cats, newName));
      // naming a category that isn't there amounts to proposing it
      const proposed = known ? "" : newName || existingName;

      if (known && confidence >= (existingName ? MIN_MATCH : MIN_NEW)) {
        patch.category_id = known.id;
        patch.category_source = "ai_matched";
        assignedName = known.name;
      } else if (proposed && proposed.length <= 40 && confidence >= MIN_NEW) {
        const about = decision.new_category?.description;
        const made = await findOrCreateCategory(library, proposed, {
          description: typeof about === "string" ? cap(about, 200) : null,
          is_ai_created: true,
        });
        if (made) {
          patch.category_id = made.category.id;
          patch.category_source = made.created ? "ai_new" : "ai_matched";
          assignedName = made.category.name;
        }
      }
      // no confident decision: keep the current category if there is one
      if (assignedName) {
        patch.category_confidence = Math.round(confidence * 100) / 100;
      } else if (!item.category_id) {
        patch.category_id = null;
        patch.category_source = "none";
        patch.category_confidence = Math.round(confidence * 100) / 100;
      }
    }

    if (duplicateOf) patch.duplicate_of = duplicateOf;

    const wrote = await sb(`items?id=eq.${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    if (!wrote.ok) return { status: "failed", reason: "db_error" };

    return {
      status: "done",
      category: assignedName,
      duplicate: Boolean(duplicateOf),
    };
  } catch {
    return { status: "failed", reason: "unexpected" };
  }
}
