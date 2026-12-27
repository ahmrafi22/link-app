import { useEffect, useMemo, useState } from "react";

import { getApiConfig, searchCaptures } from "./api";
import type { Found } from "./search";
import type { VaultItem } from "./store";

/**
 * Searching by meaning: "cheap places to eat in Japan" finds a ramen video that
 * uses none of those words. The server knows what each save is about; the phone
 * asks once typing has paused, and shows the answer next to its own matches.
 * Offline or without a server there simply is no answer.
 */
const PAUSE_MS = 500;
const MOST_SIMILAR = 8;

/** Answers of this session, by question: editing a query back costs nothing. */
const answers = new Map<string, string[]>();
const ANSWERS_MAX = 50;

/** Ids of the saves that match, best first. */
async function ask(question: string): Promise<string[]> {
  const known = answers.get(question);
  if (known) return known;
  const config = await getApiConfig();
  if (!config) return [];
  const answer = await searchCaptures(config, question);
  if (!answer.ok) return [];
  if (answers.size >= ANSWERS_MAX) answers.delete(answers.keys().next().value!);
  answers.set(question, answer.ids);
  return answer.ids;
}

/**
 * Saves about what was asked that don't have the words for it. `looking` until
 * the server has answered.
 */
export function useSimilar(
  items: VaultItem[],
  found: Found | null
): { similar: VaultItem[]; looking: boolean } {
  const question = found?.meaning ?? null;
  const [answer, setAnswer] = useState<{ question: string; ids: string[] } | null>(null);

  useEffect(() => {
    if (!question) return;
    let wanted = true;
    const timer = setTimeout(
      () => {
        void ask(question).then((ids) => {
          if (wanted) setAnswer({ question, ids });
        });
      },
      answers.has(question) ? 0 : PAUSE_MS
    );
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
  }, [question]);

  const ids = answer?.question === question ? answer.ids : null;
  const similar = useMemo(() => {
    if (!found || !ids || ids.length === 0) return [];
    const shown = new Set(found.items);
    const byServerId = new Map<string, VaultItem>();
    for (const item of items) if (item.serverId) byServerId.set(item.serverId, item);
    return ids
      .flatMap((id) => byServerId.get(id) ?? [])
      .filter((item) => !shown.has(item) && found.allows(item))
      .slice(0, MOST_SIMILAR);
  }, [found, ids, items]);

  return { similar, looking: question !== null && ids === null };
}
