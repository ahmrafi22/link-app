import { aiEmbed } from "./ai";
import { sbRows, type Library } from "./supabase";

/**
 * Searching by meaning: every save has an embedding, and so gets the query. The
 * database can always name the nearest saves, but in a library without a single
 * recipe the nearest to "pasta" is still something else. How close counts as
 * close differs per model and per library, so it is measured: a save matches
 * when it stands out from what this library looks like to this query.
 */

/** Query embeddings by query, for as long as this server instance lives. */
const asked = new Map<string, number[]>();
const ASKED_MAX = 200;

/** The query's embedding, or null when no AI can make one right now. */
export async function embedQuery(query: string): Promise<number[] | null> {
  const key = query.toLowerCase().replace(/\s+/g, " ");
  const known = asked.get(key);
  if (known) return known;
  const embedding = await aiEmbed(query, "RETRIEVAL_QUERY");
  if (!embedding) return null;
  if (asked.size >= ASKED_MAX) asked.delete(asked.keys().next().value!);
  asked.set(key, embedding);
  return embedding;
}

/** pgvector columns arrive as text: "[0.1,0.2]". */
function toVector(raw: unknown): number[] | null {
  try {
    const v: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) && v.length > 0 ? (v as number[]) : null;
  } catch {
    return null;
  }
}

/** Cosine similarity. */
function likeness(a: number[], b: number[]): number {
  let [dot, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

const SAMPLE_SIZE = 60;
const SAMPLE_MS = 10 * 60_000;
/** With fewer saves than this there is no telling what is ordinary. */
const SAMPLE_MIN = 8;
const samples = new Map<string, { at: number; vectors: number[][] }>();
const SAMPLES_MAX = 100;

/** Some of the library, picked at random: ids are random, so any order by id is. */
async function librarySample({ owner, db }: Library): Promise<number[][]> {
  const sample = samples.get(owner);
  if (sample && Date.now() - sample.at < SAMPLE_MS) return sample.vectors;
  const rows = await sbRows<{ embedding: unknown }>(
    await db(
      `items?select=embedding&embedding=not.is.null&state=neq.archived&order=id&limit=${SAMPLE_SIZE}`
    )
  );
  if (!rows) return sample?.vectors ?? [];
  const vectors = rows.map((r) => toVector(r.embedding)).filter((v) => v !== null);
  if (samples.size >= SAMPLES_MAX) samples.delete(samples.keys().next().value!);
  samples.set(owner, { at: Date.now(), vectors });
  return vectors;
}

/** How similar a save has to be to `query` to stand out in this library. */
async function standsOutAt(library: Library, query: number[]): Promise<number> {
  const all = (await librarySample(library)).map((v) => likeness(query, v)).sort((a, b) => a - b);
  if (all.length < SAMPLE_MIN) return 0;
  const middle = all[all.length >> 1];
  // the spread of the lower half: real matches, in the upper one, don't count
  const lower = all.filter((s) => s < middle);
  const spread = Math.sqrt(
    lower.reduce((sum, s) => sum + (s - middle) ** 2, 0) / Math.max(lower.length, 1)
  );
  return middle + Math.max(2.2 * spread, 0.04);
}

/** Similarity of each row that is really about the query, by id. */
export async function matchesByMeaning(
  library: Library,
  query: number[],
  rows: { id: string; embedding: unknown }[]
): Promise<Map<string, number>> {
  const bar = await standsOutAt(library, query);
  const matches = new Map<string, number>();
  for (const row of rows) {
    const vector = toVector(row.embedding);
    const similarity = vector ? likeness(query, vector) : 0;
    if (vector && similarity >= bar) matches.set(row.id, similarity);
  }
  return matches;
}
