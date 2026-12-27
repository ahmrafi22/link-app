import { aiEnrichItem, visionPassItem } from "./aiEnrich";
import { transcriptPassItem } from "./transcripts";

/**
 * The passes that follow metadata enrichment, shared by capture, retry and
 * sweep. Order matters: transcript and vision run first so categorization can
 * hear and see the item. Each pass is optional; one failing never stops the rest.
 */
export async function runContentPasses(
  id: string,
  opts: { force?: boolean } = {}
): Promise<void> {
  const passes = [
    () => transcriptPassItem(id),
    () => visionPassItem(id),
    () => aiEnrichItem(id, opts),
  ];
  for (const pass of passes) {
    try {
      await pass();
    } catch {
      // item stays as it is; retry and sweep can pick it up later
    }
  }
}
