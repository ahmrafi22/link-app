import { router, useLocalSearchParams } from "expo-router";
import React, { useCallback, useDeferredValue, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CanvasBoard } from "@/components/canvas-board";
import { createCardStyles, IconButton, MasonryGrid } from "@/components/cards";
import { SearchField } from "@/components/search-field";
import { folderLabel, itemsInFolder } from "@/lib/folders";
import { useSimilar } from "@/lib/meaning";
import { searchVault, whyFound } from "@/lib/search";
import { useVault, type VaultItem } from "@/lib/store";
import { fonts, useTheme, type ThemeColors } from "@/lib/theme";
import { usePaged } from "@/lib/use-paged";

/**
 * Folder view. Default is the infinite canvas (components/canvas-board.tsx);
 * the header button switches to a two-column grid. Search works on both.
 */
export default function FolderScreen() {
  const c = useTheme();
  const styles = useMemo(
    () => StyleSheet.create({ ...createCardStyles(c), ...createStyles(c) }),
    [c]
  );
  const params = useLocalSearchParams<{ name: string }>();
  const key = typeof params.name === "string" ? params.name : "all";

  const { items, loaded } = useVault();
  const folderItems = useMemo(() => itemsInFolder(items, key), [items, key]);
  const [view, setView] = useState<"canvas" | "grid">("canvas");

  // the field follows every key press; the board follows a deferred copy, so
  // typing stays instant however long a search takes
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const found = useMemo(
    () => searchVault(folderItems, deferredQuery),
    [folderItems, deferredQuery]
  );
  const { similar, looking } = useSimilar(folderItems, found);
  // best first: what has the words, then what is about them; saves that have
  // only some of the words come last
  const matches = useMemo(() => {
    if (!found) return null;
    if (similar.length === 0) return found.items;
    return found.exact ? [...found.items, ...similar] : [...similar, ...found.items];
  }, [found, similar]);
  const noteOf = useMemo(
    () => (found ? (item: VaultItem) => whyFound(item, found) : undefined),
    [found]
  );
  const grid = usePaged(matches ?? folderItems, deferredQuery);

  const openItem = useCallback((item: VaultItem) => {
    router.push(`/item/${item.id}`);
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={styles.topBar}>
        <IconButton icon="chevron-back" label="Back" color={c.text} onPress={() => router.back()} />
        <Text style={styles.title} numberOfLines={1}>
          {folderLabel(key)}
          {loaded && folderItems.length > 0 ? (
            <Text style={styles.count}>{`  ${folderItems.length}`}</Text>
          ) : null}
        </Text>
        {/* one button that names where it goes, instead of a two-part switch */}
        <IconButton
          icon={view === "canvas" ? "grid-outline" : "albums-outline"}
          label={view === "canvas" ? "Show as grid" : "Show as board"}
          color={c.text}
          onPress={() => setView(view === "canvas" ? "grid" : "canvas")}
        />
      </View>

      {folderItems.length > 1 && (
        <View style={styles.searchRow}>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={key === "all" ? "Search every save" : `Search ${folderLabel(key)}`}
            note={
              matches && found
                ? matches.length === 0 && looking
                  ? "Looking…"
                  : `${matches.length} ${found.exact ? "found" : "close"}`
                : undefined
            }
          />
        </View>
      )}

      {!loaded ? null : folderItems.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Nothing here yet.</Text>
        </View>
      ) : view === "canvas" ? (
        <CanvasBoard name={key} items={folderItems} matches={matches} onOpen={openItem} />
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.gridPad}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onScroll={grid.onScroll}
          scrollEventThrottle={100}
        >
          {grid.shown.length > 0 ? (
            <MasonryGrid items={grid.shown} styles={styles} noteOf={noteOf} />
          ) : (
            <Text style={[styles.emptyText, styles.gridEmpty]}>No matches here</Text>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function createStyles(c: ThemeColors) {
  return StyleSheet.create({
    flex: { flex: 1 },
    safe: { flex: 1, backgroundColor: c.bg },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 10,
      paddingTop: 6,
      paddingBottom: 8,
      gap: 4,
    },
    searchRow: { paddingHorizontal: 20, paddingBottom: 12 },
    title: {
      flex: 1,
      fontFamily: fonts.display,
      fontSize: 28,
      lineHeight: 36,
      letterSpacing: -0.8,
      color: c.text,
    },
    count: { fontFamily: fonts.heading, fontSize: 18, letterSpacing: 0, color: c.dim },
    emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
    emptyText: { color: c.dim, textAlign: "center", fontSize: 15, lineHeight: 22 },
    gridPad: { paddingHorizontal: 20, paddingBottom: 24, paddingTop: 4 },
    gridEmpty: { marginTop: 24 },
  });
}
