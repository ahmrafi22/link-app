import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  Image,
  InteractionManager,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { Easing, FadeInDown, FadeOutDown } from "react-native-reanimated";

import {
  Cover,
  createCardStyles,
  IconButton,
  ItemCard,
  MasonryGrid,
  PressableScale,
  SourceLine,
  type CardStyles,
} from "@/components/cards";
import { Pocket } from "@/components/pocket";
import { SearchField } from "@/components/search-field";
import { ActionSheet, type SheetAction } from "@/components/sheet";
import { getApiConfig } from "@/lib/api";
import { pauseBackgroundWork, requestBackgroundWork } from "@/lib/background";
import { DEMO_URLS } from "@/lib/extract";
import {
  defaultFolderMode,
  foldersFromItems,
  loadFolderMode,
  saveFolderMode,
  type FolderMode,
} from "@/lib/folders";
import { useSimilar } from "@/lib/meaning";
import { searchVault, whyFound, type Found } from "@/lib/search";
import { noteItemDeleted } from "@/lib/sync";
import { itemDisplayTitle, useStorageProblem, useVault, type VaultItem } from "@/lib/store";
import { fonts, useTheme, type ThemeColors } from "@/lib/theme";
import { usePaged } from "@/lib/use-paged";

// module scope — layout-animation builders rebuilt in render re-fire on every
// re-render; a toast is uninvited, so it moves quicker and quieter than motion
// the user asked for, and exits the way it entered (~20% faster)
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const TOAST_ENTER = FadeInDown.duration(300).easing(EASE_OUT);
const TOAST_EXIT = FadeOutDown.duration(240).easing(EASE_OUT);

const LOGO = require("@/assets/images/logo.png");
const AMBIENT = {
  light: require("@/assets/images/ambient-light.png"),
  dark: require("@/assets/images/ambient-dark.png"),
};

const PAGE_PAD = 20;
const POCKET_GAP = 12;
/** Saves on the "Just saved" shelf. */
const SHELF_SIZE = 8;
const LOOK_BACK_AFTER_MS = 7 * 86_400_000;
const LOOK_BACK_COUNT = 3;
const NONE: VaultItem[] = [];

/**
 * A few older saves, different each day but steady within one, so the library
 * gives things back instead of only taking them in.
 */
function pickLookBack(items: VaultItem[]): VaultItem[] {
  const now = Date.now();
  const older = items
    .slice(SHELF_SIZE)
    .filter((i) => now - new Date(i.lastSeenAt || i.createdAt).getTime() > LOOK_BACK_AFTER_MS);
  const day = new Date().toDateString();
  const rank = (id: string) => {
    let h = 0;
    for (const ch of day + id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    // one multiply-xor round, or ids differing in their last letter stay adjacent
    return Math.imul(h ^ (h >>> 15), 2654435761) >>> 0;
  };
  return older
    .map((item) => ({ item, r: rank(item.id) }))
    .sort((a, b) => a.r - b.r)
    .slice(0, LOOK_BACK_COUNT)
    .map((x) => x.item);
}

export default function InboxScreen() {
  const c = useTheme();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const styles = useMemo(
    () => StyleSheet.create({ ...createCardStyles(c), ...createStyles(c) }),
    [c]
  );

  const { items, loaded, add, remove, updateMany, toggleFavorite, applySync, reload, itemsRef } =
    useVault();

  const [search, setSearch] = useState("");
  // typing stays snappy: the filter runs on a deferred copy of the query so
  // every keystroke doesn't re-filter + re-render the whole grid synchronously
  const deferredSearch = useDeferredValue(search);
  const [draft, setDraft] = useState("");
  const [composing, setComposing] = useState(false);
  const [menuItem, setMenuItem] = useState<VaultItem | null>(null);
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  const [syncOn, setSyncOn] = useState(() => getApiConfig() !== null);
  // null until the user picks one — then the library's own default applies
  const [pickedMode, setPickedMode] = useState<FolderMode | null>(null);
  const { width: screenW } = useWindowDimensions();
  const trouble = useStorageProblem();

  useEffect(() => {
    void loadFolderMode().then((m) => m && setPickedMode(m));
  }, []);
  const chooseMode = useCallback((mode: FolderMode) => {
    setPickedMode(mode);
    saveFolderMode(mode);
  }, []);

  // hardware back closes the composer before it leaves the app
  useEffect(() => {
    if (!composing || Platform.OS === "web") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setComposing(false);
      return true;
    });
    return () => sub.remove();
  }, [composing]);

  const flash = useCallback((text: string) => {
    setNotice({ id: Date.now(), text });
  }, []);

  // auto-hide the snackbar; enter/exit are Reanimated layout animations —
  // it exits the way it entered, ~20% faster than it arrived (toast recipe)
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2400);
    return () => clearTimeout(t);
  }, [notice]);

  // Stable handlers for the quiet background runner (ref so the cycle always
  // sees the latest vault without re-subscribing AppState every render).
  const handlersRef = useRef({
    getItems: () => itemsRef.current,
    add,
    applySync,
    updateMany,
  });
  handlersRef.current = { getItems: () => itemsRef.current, add, applySync, updateMany };

  const runQuietWork = useCallback((reason: "wake" | "user") => {
    return requestBackgroundWork(reason, {
      getItems: () => handlersRef.current.getItems(),
      add: (input) => handlersRef.current.add(input),
      applySync: (base, synced) => handlersRef.current.applySync(base, synced),
      updateMany: (patches) => handlersRef.current.updateMany(patches),
    });
  }, []);

  // The server may have signed this phone out; defer vault reload so it
  // doesn't fight first-paint / in-flight background patches.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      setSyncOn(getApiConfig() !== null);
      const task = InteractionManager.runAfterInteractions(() => {
        if (!cancelled) void reload();
      });
      return () => {
        cancelled = true;
        task.cancel?.();
      };
    }, [reload])
  );

  // Quiet wake: drain share inbox → light sync → enrich pending only.
  // Cooldown + cancel-on-background live in lib/background.ts.
  useEffect(() => {
    if (!loaded) return;
    void runQuietWork("wake");
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void runQuietWork("wake");
      else pauseBackgroundWork();
    });
    return () => {
      pauseBackgroundWork();
      sub.remove();
    };
  }, [loaded, runQuietWork]);

  // one folder per category — or per platform, per the tabs
  const folderMode = pickedMode ?? defaultFolderMode(items);
  const folders = useMemo(
    () => foldersFromItems(items, folderMode),
    [items, folderMode]
  );
  const latest = useMemo(() => items.slice(0, SHELF_SIZE), [items]);
  const lookBack = useMemo(() => pickLookBack(items), [items]);

  // while searching, the folder grid is replaced by matching items
  const found = useMemo(() => searchVault(items, deferredSearch), [items, deferredSearch]);
  const { similar, looking } = useSimilar(items, found);
  const results = usePaged(found?.items ?? NONE, deferredSearch);

  const openLink = useCallback(async (url: string) => {
    try {
      await WebBrowser.openBrowserAsync(url, { showTitle: true });
    } catch {
      Linking.openURL(url).catch(() => {});
    }
  }, []);

  const copyItem = useCallback(
    (item: VaultItem) => {
      const text = item.url ?? item.rawText ?? "";
      if (!text) return;
      void Clipboard.setStringAsync(text);
      flash("Copied");
    },
    [flash]
  );

  const confirmDelete = useCallback(
    (item: VaultItem) => {
      remove(item.id);
      void noteItemDeleted(item);
      flash("Deleted");
    },
    [remove, flash]
  );

  const menuActions = useMemo<SheetAction[]>(() => {
    if (!menuItem) return [];
    const actions: SheetAction[] = [];
    if (menuItem.url) {
      actions.push({ icon: "open-outline", label: "Open link", onPress: () => void openLink(menuItem.url!) });
    }
    actions.push(
      {
        icon: menuItem.favorite ? "star" : "star-outline",
        label: menuItem.favorite ? "Remove star" : "Star",
        onPress: () => toggleFavorite(menuItem.id),
      },
      {
        icon: "copy-outline",
        label: menuItem.url ? "Copy link" : "Copy text",
        onPress: () => copyItem(menuItem),
      },
      {
        icon: "trash-outline",
        label: "Delete",
        destructive: true,
        onPress: () => confirmDelete(menuItem),
      }
    );
    return actions;
  }, [menuItem, openLink, copyItem, confirmDelete, toggleFavorite]);

  const openItem = useCallback((item: VaultItem) => router.push(`/item/${item.id}`), []);
  const openFolder = useCallback(
    (key: string) => router.push({ pathname: "/folder/[name]", params: { name: key } }),
    []
  );

  const saveText = useCallback(
    (text: string) => {
      const result = add({ text });
      if (!result) {
        flash("Type or paste a link first");
        return;
      }
      setDraft("");
      setComposing(false);
      flash(result.duplicate ? "Already in your library" : "Saved");
      // quiet user cycle — fills the new card without subtitle spam
      void runQuietWork("user");
    },
    [add, flash, runQuietWork]
  );

  /** A copied link saves in one tap; other text lands in the field to review. */
  const pasteFromClipboard = useCallback(async () => {
    const text = (await Clipboard.getStringAsync().catch(() => "")).trim();
    if (!text) {
      flash("Nothing copied yet");
      return;
    }
    if (/^https?:\/\/\S+$/i.test(text)) saveText(text);
    else setDraft(text);
  }, [flash, saveText]);

  const addDemoLinks = useCallback(() => {
    for (const url of DEMO_URLS) add({ text: url });
    flash("Added 3 demo links");
    void runQuietWork("user");
  }, [add, flash, runQuietWork]);

  const waiting = syncOn && items.some((i) => !i.serverId);
  const columns = screenW >= 700 ? 4 : 2;
  const pocketW = Math.floor((screenW - PAGE_PAD * 2 - POCKET_GAP * (columns - 1)) / columns);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <Image source={AMBIENT[scheme]} style={styles.ambient} resizeMode="stretch" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <Pressable
            onLongPress={() => router.push("/diagnostics")}
            delayLongPress={400}
            accessibilityRole="header"
            style={styles.flex}
          >
            <View style={styles.brand}>
              <Image source={LOGO} style={styles.logo} />
              <Text style={styles.title}>Library</Text>
            </View>
          </Pressable>
          <IconButton
            icon="settings-outline"
            label={
              !syncOn
                ? "Settings, sign in again"
                : waiting
                  ? "Settings, some saves are waiting to sync"
                  : "Settings"
            }
            color={c.text}
            dot={!syncOn ? c.danger : waiting ? c.accent : undefined}
            onPress={() => router.push("/settings")}
          />
        </View>

        <View style={styles.searchRow}>
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder={items.length > 1 ? `Search ${items.length} saves` : "Search your saves"}
          />
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onScroll={results.onScroll}
          scrollEventThrottle={100}
        >
          {trouble && (
            <Text style={styles.trouble} accessibilityRole="alert">
              {trouble === "unsaved"
                ? "This phone couldn’t store your latest changes. Free up some space, then open the app again."
                : "Some of your saves couldn’t be read. They’re still on this phone, and new ones save normally."}
            </Text>
          )}

          {found ? (
            <SearchResults
              found={found}
              query={search.trim()}
              shown={results.shown}
              more={results.more}
              similar={similar}
              looking={looking}
              styles={styles}
              onLongPress={setMenuItem}
            />
          ) : !loaded ? null : items.length === 0 ? (
            <EmptyState styles={styles} onDemo={addDemoLinks} />
          ) : (
            <View style={styles.sections}>
              <View>
                <View style={styles.sectionHead}>
                  <Text style={styles.sectionTitle}>Just saved</Text>
                  <Pressable
                    onPress={() => openFolder("all")}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel="See every save"
                    style={({ pressed }) => [styles.seeAll, pressed && { opacity: 0.6 }]}
                  >
                    <Text style={styles.seeAllText}>See all</Text>
                    <Ionicons name="chevron-forward" size={15} color={c.accent} />
                  </Pressable>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.shelf}
                  keyboardShouldPersistTaps="handled"
                >
                  {latest.map((item) => (
                    <View key={item.id} style={styles.shelfItem}>
                      <ItemCard
                        item={item}
                        styles={styles}
                        coverStyle={styles.shelfCover}
                        onPress={() => openItem(item)}
                        onLongPress={() => setMenuItem(item)}
                      />
                    </View>
                  ))}
                </ScrollView>
              </View>

              <View style={styles.pad}>
                <View style={styles.tabs} accessibilityRole="tablist">
                  <ModeTab
                    icon="albums-outline"
                    label="Categories"
                    active={folderMode === "category"}
                    onPress={() => chooseMode("category")}
                    styles={styles}
                  />
                  <ModeTab
                    icon="globe-outline"
                    label="Platforms"
                    active={folderMode === "platform"}
                    onPress={() => chooseMode("platform")}
                    styles={styles}
                  />
                </View>
                <View style={styles.pockets}>
                  {folders.map((folder) => (
                    <Pocket key={folder.key} folder={folder} width={pocketW} onOpen={openFolder} />
                  ))}
                </View>
              </View>

              {lookBack.length > 0 && (
                <View style={styles.pad}>
                  <Text style={[styles.sectionTitle, styles.lookBackTitle]}>From a while back</Text>
                  {lookBack.map((item) => (
                    <LookBackRow
                      key={item.id}
                      item={item}
                      styles={styles}
                      onPress={() => openItem(item)}
                      onLongPress={() => setMenuItem(item)}
                    />
                  ))}
                </View>
              )}
            </View>
          )}
        </ScrollView>

        {composing ? (
          // no entrance animation: it hides the field for a frame, and a hidden
          // field can't take focus. The keyboard's own slide is motion enough.
          <View style={styles.composer}>
            <IconButton
              icon="close"
              label="Cancel"
              color={c.dim}
              onPress={() => setComposing(false)}
            />
            <TextInput
              style={styles.composerInput}
              value={draft}
              onChangeText={setDraft}
              placeholder="Link or note"
              placeholderTextColor={c.dim}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => saveText(draft)}
            />
            <Pressable
              style={({ pressed }) => [styles.composerBtn, pressed && { opacity: 0.8 }]}
              onPress={() => (draft.trim() ? saveText(draft) : void pasteFromClipboard())}
              accessibilityRole="button"
            >
              <Text style={styles.composerBtnText}>{draft.trim() ? "Save" : "Paste"}</Text>
            </Pressable>
          </View>
        ) : !loaded ? null : (
          <View style={styles.fabWrap}>
            <PressableScale
              onPress={() => setComposing(true)}
              accessibilityLabel="Add a link or note"
              pressedScale={0.93}
              style={styles.fab}
            >
              <Ionicons name="add" size={30} color="#FFFFFF" />
            </PressableScale>
          </View>
        )}

        <ActionSheet
          title={menuItem ? itemDisplayTitle(menuItem) : null}
          actions={menuActions}
          onClose={() => setMenuItem(null)}
        />

        {notice && (
          <Animated.View
            entering={TOAST_ENTER}
            exiting={TOAST_EXIT}
            style={styles.snackbar}
            pointerEvents="none"
          >
            <Text style={styles.snackbarText}>{notice.text}</Text>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type HomeStyles = CardStyles & ReturnType<typeof createStyles>;

/**
 * What a search found: the saves with the words, and those the server says are
 * about the same thing. When no save has every word, the latter lead.
 */
function SearchResults({
  found,
  query,
  shown,
  more,
  similar,
  looking,
  styles,
  onLongPress,
}: {
  found: Found;
  query: string;
  /** The part of `found.items` to draw so far, and whether there is more. */
  shown: VaultItem[];
  more: boolean;
  similar: VaultItem[];
  /** The server hasn't answered yet. */
  looking: boolean;
  styles: HomeStyles;
  onLongPress: (item: VaultItem) => void;
}) {
  const noteOf = useMemo(() => (item: VaultItem) => whyFound(item, found), [found]);
  const { items, exact, corrected, understood } = found;

  if (items.length === 0 && similar.length === 0) {
    return (
      <Text style={styles.noResults} accessibilityLiveRegion="polite">
        {looking ? "Looking for something similar…" : `Nothing matches “${query}”.`}
      </Text>
    );
  }

  const count = `${items.length} ${items.length === 1 ? "save" : "saves"}`;
  const meant = corrected.length > 0 ? ` for “${corrected.join(" ")}”` : "";
  const matches = items.length > 0 && (
    <View key="matches">
      {exact ? (
        <Text style={styles.resultLine} accessibilityLiveRegion="polite">
          {[count + meant, ...understood].join(" · ")}
        </Text>
      ) : (
        <Text style={styles.resultTitle}>Has some of those words</Text>
      )}
      <MasonryGrid items={shown} styles={styles} noteOf={noteOf} onLongPress={onLongPress} />
    </View>
  );
  // below a list that is still growing they would be out of reach
  const alike = similar.length > 0 && !(exact && more) && (
    <View key="similar">
      <Text style={styles.resultTitle}>Similar</Text>
      <MasonryGrid items={similar} styles={styles} onLongPress={onLongPress} />
    </View>
  );
  return <View style={styles.results}>{exact ? [matches, alike] : [alike, matches]}</View>;
}

function ModeTab({
  icon,
  label,
  active,
  onPress,
  styles,
}: {
  icon: IoniconsIconName;
  label: string;
  active: boolean;
  onPress: () => void;
  styles: HomeStyles;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      style={[styles.tab, active && styles.tabActive]}
    >
      <Ionicons
        name={icon}
        size={16}
        color={active ? styles.tabTextActive.color : styles.tabText.color}
      />
      <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
    </Pressable>
  );
}

function LookBackRow({
  item,
  styles,
  onPress,
  onLongPress,
}: {
  item: VaultItem;
  styles: HomeStyles;
  onPress: () => void;
  onLongPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityLabel={itemDisplayTitle(item)}
      style={styles.lookBackRow}
    >
      <Cover item={item} size="sm" style={styles.lookBackCover} />
      <View style={styles.lookBackBody}>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {itemDisplayTitle(item)}
        </Text>
        <SourceLine item={item} styles={styles} />
      </View>
    </PressableScale>
  );
}

function EmptyState({ styles, onDemo }: { styles: HomeStyles; onDemo: () => void }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>Nothing on the shelves yet</Text>
      <Text style={styles.emptyBody}>
        In any app, tap Share and pick <Text style={styles.emptyBold}>Moonstash</Text>. The link
        lands here and you stay where you were. You can also add one with the plus button.
      </Text>
      <Pressable
        style={({ pressed }) => [styles.demoBtn, pressed && { opacity: 0.7 }]}
        onPress={onDemo}
        accessibilityRole="button"
      >
        <Text style={styles.demoBtnText}>Try it with 3 sample links</Text>
      </Pressable>
    </View>
  );
}

function createStyles(c: ThemeColors) {
  return StyleSheet.create({
    flex: { flex: 1 },
    safe: { flex: 1, backgroundColor: c.bg },
    // room for the add button below the last row
    body: { paddingBottom: 96 },
    pad: { paddingHorizontal: PAGE_PAD },
    sections: { gap: 34 },
    header: {
      paddingLeft: PAGE_PAD,
      paddingRight: PAGE_PAD - 10,
      paddingTop: 10,
      flexDirection: "row",
      alignItems: "center",
    },
    ambient: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, width: "100%", height: "100%" },
    brand: { flexDirection: "row", alignItems: "center", gap: 12 },
    logo: { width: 40, height: 40, borderRadius: 12 },
    title: {
      fontFamily: fonts.display,
      fontSize: 36,
      lineHeight: 44,
      letterSpacing: -1.2,
      color: c.text,
    },
    searchRow: {
      paddingHorizontal: PAGE_PAD,
      paddingTop: 8,
      paddingBottom: 14,
    },
    trouble: {
      marginHorizontal: PAGE_PAD,
      marginBottom: 18,
      paddingHorizontal: 16,
      paddingVertical: 13,
      borderRadius: 16,
      overflow: "hidden",
      backgroundColor: c.surfaceAlt,
      color: c.text,
      fontSize: 14,
      lineHeight: 20,
    },
    results: { paddingHorizontal: PAGE_PAD, gap: 34 },
    resultLine: { color: c.dim, fontSize: 13.5, marginBottom: 14 },
    resultTitle: {
      fontFamily: fonts.heading,
      fontSize: 19,
      lineHeight: 25,
      letterSpacing: -0.4,
      color: c.text,
      marginBottom: 14,
    },
    noResults: {
      color: c.dim,
      textAlign: "center",
      marginTop: 24,
      paddingHorizontal: PAGE_PAD,
      fontSize: 15,
    },
    sectionHead: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      paddingHorizontal: PAGE_PAD,
      marginBottom: 12,
    },
    sectionTitle: {
      fontFamily: fonts.heading,
      fontSize: 22,
      lineHeight: 28,
      letterSpacing: -0.5,
      color: c.text,
    },
    seeAll: { flexDirection: "row", alignItems: "center", gap: 2 },
    seeAllText: { fontSize: 14, fontWeight: "600", color: c.accent },
    shelf: { paddingHorizontal: PAGE_PAD, gap: 12 },
    shelfItem: { width: 152 },
    shelfCover: { height: 196 },
    tabs: {
      flexDirection: "row",
      padding: 4,
      marginBottom: 18,
      borderRadius: 24,
      backgroundColor: c.glassSoft,
      borderWidth: 1,
      borderColor: c.glassEdge,
    },
    tab: {
      flex: 1,
      height: 40,
      borderRadius: 20,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
    },
    tabActive: { backgroundColor: c.glassRaised, boxShadow: "0 2px 8px rgba(20,16,60,0.12)" },
    tabText: { fontSize: 15, fontWeight: "600", color: c.dim },
    tabTextActive: { color: c.text },
    pockets: { flexDirection: "row", flexWrap: "wrap", columnGap: POCKET_GAP, rowGap: 20 },
    lookBackTitle: { marginBottom: 6 },
    lookBackRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 8 },
    lookBackCover: { width: 68, height: 68, borderRadius: 14 },
    lookBackBody: { flex: 1, gap: 4 },
    // add
    fabWrap: { position: "absolute", right: PAGE_PAD, bottom: 18 },
    fab: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: c.accentFill,
      alignItems: "center",
      justifyContent: "center",
      boxShadow: "0 6px 18px rgba(0,0,0,0.28)",
    },
    composer: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingLeft: 6,
      paddingRight: 12,
      paddingVertical: 10,
      backgroundColor: c.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    composerInput: { flex: 1, height: 44, paddingVertical: 0, fontSize: 16, color: c.text },
    composerBtn: {
      height: 44,
      paddingHorizontal: 20,
      borderRadius: 22,
      backgroundColor: c.accentFill,
      alignItems: "center",
      justifyContent: "center",
    },
    composerBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
    // empty + snackbar
    empty: { paddingHorizontal: PAGE_PAD, paddingTop: 48, gap: 12 },
    emptyTitle: {
      fontFamily: fonts.display,
      fontSize: 28,
      lineHeight: 33,
      letterSpacing: -0.7,
      color: c.text,
    },
    emptyBody: { fontSize: 16, color: c.dim, lineHeight: 24 },
    emptyBold: { fontWeight: "700", color: c.text },
    demoBtn: {
      alignSelf: "flex-start",
      backgroundColor: c.surfaceAlt,
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingVertical: 12,
      marginTop: 6,
    },
    demoBtnText: { color: c.text, fontWeight: "600", fontSize: 15 },
    snackbar: {
      position: "absolute",
      bottom: 92,
      alignSelf: "center",
      backgroundColor: c.text,
      borderRadius: 999,
      paddingHorizontal: 18,
      paddingVertical: 10,
      boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
    },
    snackbarText: { color: c.bg, fontWeight: "600", fontSize: 13.5 },
  });
}
