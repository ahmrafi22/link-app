import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { router, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  Cover,
  createCardStyles,
  formatWhen,
  hasPicture,
  IconButton,
  isLongTitle,
  ItemCard,
  sourceLabel,
  useImageRatio,
} from "@/components/cards";
import { ActionSheet, type SheetAction } from "@/components/sheet";
import {
  createCategory,
  getApiConfig,
  listCategories,
  relatedCaptures,
  retryCapture,
  setItemCategory,
  type CategoryInfo,
} from "@/lib/api";
import { patchFromResult } from "@/lib/enrich-patch";
import { extractForUrl } from "@/lib/extract";
import { mergeServerIntoLocal, noteItemDeleted } from "@/lib/sync";
import { domainOf, itemDisplayTitle, useVault, type VaultItem } from "@/lib/store";
import {
  fonts,
  isKnownPlatform,
  platformTile,
  STAR,
  useTheme,
  type ThemeColors,
} from "@/lib/theme";

/** Human labels for the plan's enrichment_level values. */
function levelLabel(item: VaultItem): string {
  if (!item.enrichmentLevel) return "Not fetched yet";
  switch (item.enrichmentLevel) {
    case "full":
      return "Platform data";
    case "metadata":
      return "Page metadata";
    case "url_only":
      return "Link only";
  }
}

type DetailStyles = ReturnType<typeof createStyles>;

/** A new save gets its summary and category within a few minutes. */
const SORTED_AFTER_MS = 10 * 60_000;

/**
 * Shown only when a save came back thin, so healthy ones stay quiet. `retry` is
 * who gets asked again: the server, or the page itself.
 */
function thinReason(item: VaultItem): { text: string; retry: "server" | "page" } | null {
  const isLink = item.kind === "link";
  if (isLink && item.serverStatus === "failed") {
    return { text: "The server couldn't read this page.", retry: "server" };
  }
  if (isLink && !item.enrichmentLevel) {
    return { text: "The preview hasn't been fetched yet.", retry: "page" };
  }
  const age = Date.now() - Date.parse(item.createdAt);
  if (item.serverId && item.serverStatus === "ready" && !item.summary && age > SORTED_AFTER_MS) {
    const missing = item.categoryName ? "summary" : "summary or category";
    return { text: `No ${missing} from the server yet.`, retry: "server" };
  }
  if (isLink && item.enrichmentLevel === "url_only") {
    return { text: "This site doesn't share a preview.", retry: "page" };
  }
  return null;
}

/** Who made it, when the platform told us. */
function byline(item: VaultItem): string | null {
  const v = item.meta?.author ?? item.meta?.subreddit;
  return v ? String(v) : null;
}

export default function ItemDetailScreen() {
  const c = useTheme();
  const styles = useMemo(
    () => StyleSheet.create({ ...createCardStyles(c), ...createStyles(c) }),
    [c]
  );
  const { id } = useLocalSearchParams<{ id: string }>();

  const { items, loaded, remove, updateMany, toggleFavorite } = useVault();
  const item = items.find((i) => i.id === id);

  const [notice, setNotice] = useState<string | null>(null);
  const [pageTextOpen, setPageTextOpen] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [related, setRelated] = useState<
    Array<{ id: string; title: string | null; platform: string | null }> | null
  >(null);
  const [catPicker, setCatPicker] = useState(false);
  const [cats, setCats] = useState<CategoryInfo[]>([]);
  const [newCat, setNewCat] = useState("");
  const [catBusy, setCatBusy] = useState(false);

  const heroRatio = useImageRatio(item?.thumbnailUrl ?? null);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2400);
    return () => clearTimeout(t);
  }, [notice]);

  // related items — server vector neighbors, only navigable ones shown
  useEffect(() => {
    let alive = true;
    setRelated(null);
    void (async () => {
      if (!item?.serverId) return;
      const config = await getApiConfig();
      if (!config) return;
      const r = await relatedCaptures(config, item.serverId);
      if (alive && r.ok && r.items.length > 0) setRelated(r.items);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.serverId]);

  const openLink = useCallback(async (url: string) => {
    try {
      await WebBrowser.openBrowserAsync(url, { showTitle: true });
    } catch {
      Linking.openURL(url).catch(() => {});
    }
  }, []);

  const confirmDelete = useCallback(() => {
    if (!item) return;
    remove(item.id);
    void noteItemDeleted(item);
    router.back();
  }, [item, remove]);

  const refresh = useCallback(async () => {
    if (!item?.url || refreshing) return;
    setRefreshing(true);
    try {
      const outcome = await extractForUrl(item.url, { force: true });
      if (outcome.status === "done") {
        updateMany([{ id: item.id, patch: patchFromResult(item, outcome.result) }]);
        setNotice(
          outcome.result.level === "url_only"
            ? "Nothing more found — this page hides its data"
            : "Updated from the page"
        );
      } else {
        setNotice("Couldn't reach the page");
      }
    } finally {
      setRefreshing(false);
    }
  }, [item, refreshing, updateMany]);

  // forced re-enrichment on the SERVER — only surfaced when it came back empty
  const retryServer = useCallback(async () => {
    if (!item?.serverId || retrying) return;
    setRetrying(true);
    try {
      const config = await getApiConfig();
      if (!config) {
        setNotice("Connect a server in Settings first");
        return;
      }
      const r = await retryCapture(config, item.serverId);
      if (!r.ok) {
        setNotice(`Server retry failed: ${r.error}`);
        return;
      }
      updateMany([{ id: item.id, patch: { ...mergeServerIntoLocal(item, r.item) } }]);
      setNotice(
        r.item.status !== "ready"
          ? "Server still can't read this page — try again later"
          : r.item.summary
            ? "Updated by the server"
            : "The server is busy — try again later"
      );
    } finally {
      setRetrying(false);
    }
  }, [item, retrying, updateMany]);

  const openPicker = useCallback(async () => {
    const config = await getApiConfig();
    if (!config) {
      setNotice("Connect a server in Settings first");
      return;
    }
    setCatBusy(true);
    const r = await listCategories(config);
    setCatBusy(false);
    if (!r.ok) {
      setNotice(`Couldn't load categories: ${r.error}`);
      return;
    }
    setCats(r.categories);
    setNewCat("");
    setCatPicker(true);
  }, []);

  const applyCategory = useCallback(
    async (categoryId: string | null, categoryName: string | null) => {
      if (!item?.serverId) return;
      const config = await getApiConfig();
      if (!config) {
        setNotice("Connect a server in Settings first");
        return;
      }
      setCatBusy(true);
      const r = await setItemCategory(config, item.serverId, categoryId);
      setCatBusy(false);
      if (!r.ok) {
        setNotice(`Failed: ${r.error}`);
        return;
      }
      updateMany([
        { id: item.id, patch: { categoryId, categoryName: r.category_name } },
      ]);
      setCatPicker(false);
      setNotice(r.category_name ? `Filed under “${r.category_name}”` : "Removed from category");
    },
    [item, updateMany]
  );

  const createAndApply = useCallback(async () => {
    const name = newCat.trim();
    if (!name || catBusy || !item?.serverId) return;
    setCatBusy(true);
    const config = await getApiConfig();
    if (!config) {
      setCatBusy(false);
      return;
    }
    const cr = await createCategory(config, name);
    if (!cr.ok) {
      setCatBusy(false);
      setNotice(`Failed: ${cr.error}`);
      return;
    }
    const r = await setItemCategory(config, item.serverId, cr.category.id);
    setCatBusy(false);
    if (!r.ok) {
      setNotice(`Failed: ${r.error}`);
      return;
    }
    // the server may have had it already, spelled its own way
    const filedAs = cr.category.name;
    updateMany([{ id: item.id, patch: { categoryId: cr.category.id, categoryName: filedAs } }]);
    setCatPicker(false);
    setNotice(`Filed under “${filedAs}”`);
  }, [newCat, catBusy, item, updateMany]);

  if (!loaded) {
    return (
      <SafeAreaView style={styles.safe}>
      </SafeAreaView>
    );
  }
  if (!item) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.topBar}>
          <IconButton icon="chevron-back" label="Back" color={c.text} onPress={() => router.back()} />
        </View>
        <Text style={styles.dim}>This save was deleted.</Text>
      </SafeAreaView>
    );
  }

  const isNote = item.kind === "text";
  const picture = hasPicture(item);
  const domain = domainOf(item);
  const shareText = item.url ?? item.rawText ?? "";
  const thin = thinReason(item);
  const retryBusy = refreshing || retrying;
  // what the page said about itself; the summary, when there is one, leads
  // (for posts the page text can simply be the title again — say it once)
  const title = itemDisplayTitle(item);
  const description = item.description?.trim() === title.trim() ? null : item.description;
  const lead = item.summary ?? description;
  const pageText = item.summary ? description : null;
  const by = byline(item);

  const detailRows: Array<[string, string]> = [];
  if (domain) detailRows.push(["Site", item.siteName ? `${item.siteName} (${domain})` : domain]);
  for (const [k, v] of Object.entries(item.meta ?? {})) {
    detailRows.push([k.charAt(0).toUpperCase() + k.slice(1), String(v)]);
  }
  if (!isNote && item.rawText) detailRows.push(["Shared with", item.rawText]);
  detailRows.push(["Saved", new Date(item.createdAt).toLocaleString()]);
  if (item.seenCount > 1) {
    detailRows.push([
      "Saved again",
      `${item.seenCount} times, last ${new Date(item.lastSeenAt).toLocaleString()}`,
    ]);
  }
  if (!isNote) {
    detailRows.push([
      "Page data",
      `${levelLabel(item)}${item.enrichAttempts > 0 ? `, ${item.enrichAttempts} attempts` : ""}`,
    ]);
  }

  const relatedItems = (related ?? [])
    .map((r) => items.find((i) => i.serverId === r.id))
    .filter((i): i is VaultItem => !!i && i.id !== item.id)
    .slice(0, 6);

  const copy = () => {
    if (shareText) void Clipboard.setStringAsync(shareText);
    setNotice("Copied");
  };
  const menuActions: SheetAction[] = [];
  if (!isNote) {
    menuActions.push({ icon: "copy-outline", label: "Copy link", onPress: copy });
  }
  if (item.serverId) {
    menuActions.push({
      icon: "albums-outline",
      label: "Change category",
      onPress: () => void openPicker(),
    });
  }
  menuActions.push({
    icon: "trash-outline",
    label: "Delete",
    destructive: true,
    onPress: () =>
      Alert.alert("Delete this save?", itemDisplayTitle(item), [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: confirmDelete },
      ]),
  });

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <IconButton icon="chevron-back" label="Back" color={c.text} onPress={() => router.back()} />
        <IconButton
          icon={item.favorite ? "star" : "star-outline"}
          label={item.favorite ? "Remove star" : "Star"}
          color={item.favorite ? STAR : c.text}
          onPress={() => toggleFavorite(item.id)}
        />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {!isNote && (
          <Cover
            item={item}
            size="lg"
            style={[
              styles.hero,
              picture
                ? { aspectRatio: Math.min(Math.max(heroRatio ?? 1.5, 0.8), 2.2) }
                : { minHeight: 230 },
            ]}
          />
        )}

        <View style={styles.headline}>
          {/* a cover without a picture already carries the title */}
          {(isNote ? !!item.title : picture) && (
            <Text style={[styles.title, isLongTitle(title) && styles.titleLong]}>{title}</Text>
          )}
          <View style={styles.source}>
            <Ionicons
              name={platformTile(item.platform, item.kind).icon}
              size={14}
              color={c.dim}
            />
            <Text style={styles.byline} numberOfLines={1}>
              {[sourceLabel(item), by, formatWhen(item.lastSeenAt || item.createdAt)]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        </View>

        {isNote && item.rawText ? <Text style={styles.note}>{item.rawText}</Text> : null}

        {thin && (
          <View style={styles.thin}>
            <Text style={styles.thinText}>{thin.text}</Text>
            <Pressable
              onPress={() => void (thin.retry === "server" ? retryServer() : refresh())}
              disabled={retryBusy}
              hitSlop={10}
              accessibilityRole="button"
            >
              <Text style={[styles.link, retryBusy && { opacity: 0.5 }]}>
                {retryBusy ? "Trying…" : "Try again"}
              </Text>
            </Pressable>
          </View>
        )}

        {lead ? <Text style={styles.lead}>{lead}</Text> : null}

        {pageText ? (
          <Pressable
            onPress={() => setPageTextOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: pageTextOpen }}
            accessibilityHint="Shows the full text from the page"
          >
            <Text style={styles.pageText} numberOfLines={pageTextOpen ? undefined : 3}>
              {pageText}
            </Text>
          </Pressable>
        ) : null}

        {(item.categoryName || item.serverId || (item.topics?.length ?? 0) > 0) && (
          <View style={styles.tags}>
            {(item.categoryName || item.serverId) && (
              <Pressable
                onPress={() => void openPicker()}
                disabled={!item.serverId || catBusy}
                accessibilityRole="button"
                accessibilityLabel={
                  item.categoryName ? `Category: ${item.categoryName}` : "Add to a category"
                }
                style={({ pressed }) => [styles.category, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.categoryText}>{item.categoryName ?? "Add to a category"}</Text>
                {item.serverId ? (
                  <Ionicons name="chevron-down" size={14} color={c.accent} />
                ) : null}
              </Pressable>
            )}
            {(item.topics ?? []).map((t) => (
              <Text key={t} style={styles.topic}>
                #{t}
              </Text>
            ))}
          </View>
        )}

        <View style={styles.folds}>
          {item.transcript ? (
            <Fold icon="mic-outline" label="Transcript" styles={styles} color={c.dim}>
              <Text style={styles.foldText}>{item.transcript}</Text>
            </Fold>
          ) : null}
          {item.imageContext ? (
            <Fold icon="image-outline" label="In the picture" styles={styles} color={c.dim}>
              <Text style={styles.foldText}>{item.imageContext}</Text>
            </Fold>
          ) : null}
          <Fold icon="information-circle-outline" label="Details" styles={styles} color={c.dim}>
            {item.url ? (
              <Text style={[styles.link, styles.url]} onPress={() => void openLink(item.url!)}>
                {item.url}
              </Text>
            ) : null}
            {detailRows.map(([label, value]) => (
              <DetailRow key={label} label={label} value={value} styles={styles} />
            ))}
            <Pressable
              onPress={() => setRawOpen((v) => !v)}
              hitSlop={8}
              accessibilityRole="button"
              style={styles.rawToggle}
            >
              <Text style={styles.link}>{rawOpen ? "Hide raw fields" : "Show raw fields"}</Text>
            </Pressable>
            {rawOpen
              ? flattenItem(item).map(([key, value], i) => (
                  <DetailRow key={`${key}-${i}`} label={key} value={value} styles={styles} />
                ))
              : null}
          </Fold>
        </View>

        {relatedItems.length > 0 && (
          <View style={styles.related}>
            <Text style={styles.relatedTitle}>Related</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.relatedScroll}
              contentContainerStyle={styles.relatedRow}
            >
              {relatedItems.map((r) => (
                <View key={r.id} style={styles.relatedItem}>
                  <ItemCard
                    item={r}
                    styles={styles}
                    coverStyle={styles.relatedCover}
                    onPress={() => router.push(`/item/${r.id}`)}
                  />
                </View>
              ))}
            </ScrollView>
          </View>
        )}
      </ScrollView>

      <View style={styles.actions}>
        <Pressable
          style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
          onPress={() => (item.url ? void openLink(item.url) : copy())}
          accessibilityRole="button"
        >
          <Text style={styles.primaryBtnText} numberOfLines={1}>
            {!item.url
              ? "Copy text"
              : isKnownPlatform(item.platform)
                ? `Open on ${sourceLabel(item)}`
                : `Open ${domain ?? "link"}`}
          </Text>
        </Pressable>
        <IconButton
          icon="share-social-outline"
          label="Share"
          size={52}
          color={c.text}
          background={c.surfaceAlt}
          onPress={() => {
            if (shareText) void Share.share({ message: shareText });
          }}
        />
        <IconButton
          icon="ellipsis-horizontal"
          label="More"
          size={52}
          color={c.text}
          background={c.surfaceAlt}
          onPress={() => setMenuOpen(true)}
        />
      </View>

      {notice ? (
        <View style={styles.snackbar} pointerEvents="none">
          <Text style={styles.snackbarText}>{notice}</Text>
        </View>
      ) : null}

      <ActionSheet
        title={menuOpen ? itemDisplayTitle(item) : null}
        actions={menuActions}
        onClose={() => setMenuOpen(false)}
      />

      <Modal
        visible={catPicker}
        transparent
        animationType="slide"
        onRequestClose={() => setCatPicker(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setCatPicker(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Choose category</Text>
            <ScrollView style={styles.sheetList}>
              {cats.map((cat) => (
                <Pressable
                  key={cat.id}
                  style={[
                    styles.sheetRow,
                    item.categoryId === cat.id && styles.sheetRowActive,
                  ]}
                  onPress={() => void applyCategory(cat.id, cat.name)}
                  accessibilityRole="button"
                >
                  <Text style={styles.sheetRowName} numberOfLines={1}>
                    {cat.name}
                  </Text>
                  <Text style={styles.sheetRowCount}>{cat.count}</Text>
                </Pressable>
              ))}
              <Pressable
                style={styles.sheetRow}
                onPress={() => void applyCategory(null, null)}
                accessibilityRole="button"
              >
                <Text style={[styles.sheetRowName, { color: c.dim }]}>Uncategorized</Text>
              </Pressable>
            </ScrollView>
            <View style={styles.sheetNewRow}>
              <TextInput
                style={styles.sheetInput}
                value={newCat}
                onChangeText={setNewCat}
                placeholder="New category…"
                placeholderTextColor={c.dim}
                autoCapitalize="words"
                onSubmitEditing={() => void createAndApply()}
              />
              <Pressable
                style={styles.sheetCreateBtn}
                onPress={() => void createAndApply()}
                accessibilityRole="button"
              >
                <Text style={styles.sheetCreateText}>{catBusy ? "…" : "Add"}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

/** A closed row that opens in place: there when wanted, silent when not. */
function Fold({
  icon,
  label,
  color,
  styles,
  children,
}: {
  icon: IoniconsIconName;
  label: string;
  color: string;
  styles: DetailStyles;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.fold}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.foldHead, pressed && { opacity: 0.6 }]}
      >
        <Ionicons name={icon} size={19} color={color} />
        <Text style={styles.foldLabel}>{label}</Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={17} color={color} />
      </Pressable>
      {open ? <View style={styles.foldBody}>{children}</View> : null}
    </View>
  );
}

function DetailRow({
  label,
  value,
  styles,
}: {
  label: string;
  value: string;
  styles: DetailStyles;
}) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

/** Every field on the item, flat — the alpha "see inside" view. */
function flattenItem(item: VaultItem): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(item)) {
    if (value !== null && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length === 0) {
        rows.push([key, "{}"]);
        continue;
      }
      for (const [k2, v2] of entries) rows.push([`${key}.${k2}`, String(v2)]);
    } else {
      rows.push([
        key,
        value === null || value === undefined || value === "" ? "—" : String(value),
      ]);
    }
  }
  return rows;
}

function createStyles(c: ThemeColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    topBar: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      paddingTop: 4,
      paddingBottom: 6,
    },
    content: { paddingHorizontal: 20, paddingBottom: 32, gap: 18 },
    hero: { borderRadius: 24 },
    headline: { gap: 8 },
    title: {
      fontFamily: fonts.display,
      fontSize: 29,
      lineHeight: 34,
      letterSpacing: -0.8,
      color: c.text,
    },
    titleLong: { fontFamily: fonts.heading, fontSize: 21, lineHeight: 28, letterSpacing: -0.3 },
    byline: { flexShrink: 1, fontSize: 14, color: c.dim },
    note: { fontSize: 19, lineHeight: 29, color: c.text },
    lead: { fontSize: 17, lineHeight: 26, color: c.text },
    pageText: { fontSize: 15, lineHeight: 22, color: c.dim },
    link: { fontSize: 14, fontWeight: "600", color: c.accent },
    url: { fontWeight: "400", paddingBottom: 8 },
    thin: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: c.surfaceAlt,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 13,
    },
    thinText: { flex: 1, fontSize: 14, lineHeight: 20, color: c.text },
    tags: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 8 },
    category: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      backgroundColor: c.accentSoft,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    categoryText: { fontSize: 14, fontWeight: "600", color: c.accent },
    topic: { fontSize: 14, color: c.dim },
    folds: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
    fold: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
    foldHead: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
    foldLabel: { flex: 1, fontSize: 15.5, fontWeight: "500", color: c.text },
    foldBody: { paddingBottom: 16 },
    foldText: { fontSize: 15, lineHeight: 23, color: c.text },
    detailRow: { flexDirection: "row", gap: 12, paddingVertical: 6 },
    detailLabel: { width: 104, fontSize: 13.5, lineHeight: 19, color: c.dim },
    detailValue: { flex: 1, fontSize: 13.5, lineHeight: 19, color: c.text },
    rawToggle: { paddingVertical: 10 },
    related: { gap: 12 },
    relatedTitle: {
      fontFamily: fonts.heading,
      fontSize: 22,
      lineHeight: 28,
      letterSpacing: -0.5,
      color: c.text,
    },
    relatedScroll: { marginHorizontal: -20 },
    relatedRow: { paddingHorizontal: 20, gap: 12 },
    relatedItem: { width: 132 },
    relatedCover: { height: 156 },
    actions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 12,
    },
    primaryBtn: {
      flex: 1,
      height: 52,
      borderRadius: 26,
      paddingHorizontal: 18,
      backgroundColor: c.accentFill,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 16 },
    sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 24,
      gap: 10,
    },
    sheetTitle: {
      fontFamily: fonts.heading,
      fontSize: 20,
      letterSpacing: -0.3,
      paddingHorizontal: 10,
      color: c.text,
    },
    sheetList: { maxHeight: 280 },
    sheetRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 10,
      gap: 10,
    },
    sheetRowActive: { backgroundColor: c.accentSoft },
    sheetRowName: { flex: 1, fontSize: 15, color: c.text, fontWeight: "600" },
    sheetRowCount: { fontSize: 12.5, color: c.dim },
    sheetNewRow: { flexDirection: "row", gap: 8 },
    sheetInput: {
      flex: 1,
      backgroundColor: c.surfaceAlt,
      borderRadius: 22,
      paddingHorizontal: 16,
      paddingVertical: 11,
      fontSize: 15,
      color: c.text,
    },
    sheetCreateBtn: {
      backgroundColor: c.accentFill,
      borderRadius: 22,
      paddingHorizontal: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    sheetCreateText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
    snackbar: {
      position: "absolute",
      bottom: 104,
      alignSelf: "center",
      backgroundColor: c.text,
      borderRadius: 999,
      paddingHorizontal: 18,
      paddingVertical: 10,
      boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
    },
    snackbarText: { color: c.bg, fontWeight: "600", fontSize: 13.5 },
    dim: { color: c.dim, padding: 24, fontSize: 15 },
  });
}
