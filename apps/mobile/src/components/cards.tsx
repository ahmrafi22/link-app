import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { router } from "expo-router";
import React, { memo, useEffect, useState } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type AccessibilityRole,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated from "react-native-reanimated";

import { domainOf, itemDisplayTitle, type VaultItem } from "@/lib/store";
import { fonts, isKnownPlatform, platformTile, STAR, useTheme, type ThemeColors } from "@/lib/theme";

/**
 * Press feedback — the recipe: a near-imperceptible 120ms scale to ~3%, the
 * same on every pressable. Press is a discrete state change, so timing (CSS
 * transition), not a spring — bounce belongs to gestures that carry momentum.
 * Runs on the UI thread via Reanimated's CSS transitions (New Architecture).
 */
export const pressStyles = StyleSheet.create({
  pressable: {
    transform: [{ scale: 1 }],
    // CSS-transition styles are supported at runtime on the New Architecture
    // but the RN style types don't include them yet
    ...({
      transitionProperty: "transform",
      transitionDuration: "120ms",
      transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)",
    } as any),
  },
});

export function PressableScale({
  onPress,
  onLongPress,
  style,
  children,
  accessibilityRole = "button",
  accessibilityLabel,
  pressedScale = 0.97,
}: {
  onPress?: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  pressedScale?: number;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      pressRetentionOffset={10}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
    >
      <Animated.View
        style={[
          style,
          pressStyles.pressable,
          pressed && { transform: [{ scale: pressedScale }] },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

/** Round icon-only button used in every header. */
export function IconButton({
  icon,
  onPress,
  label,
  color,
  background,
  dot,
  size = 42,
}: {
  icon: IoniconsIconName;
  onPress: () => void;
  label: string;
  color: string;
  background?: string;
  /** Small marker in the corner: something behind this button needs a look. */
  dot?: string;
  size?: number;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        local.iconButton,
        { width: size, height: size, borderRadius: size / 2 },
        background ? { backgroundColor: background } : null,
        pressed && { opacity: 0.6 },
      ]}
    >
      <Ionicons name={icon} size={21} color={color} />
      {dot ? <View style={[local.dot, { backgroundColor: dot }]} /> : null}
    </Pressable>
  );
}

/** Relative-time label shared by every item surface. */
export function formatWhen(iso: string): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const min = Math.floor((Date.now() - then.getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d}d ago`;
  if (d < 35) return `${Math.floor(d / 7)}w ago`;
  const sameYear = then.getFullYear() === new Date().getFullYear();
  return then.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Where a save came from, in the words a person would use. */
export function sourceLabel(item: VaultItem): string {
  if (item.kind === "text") return "Note";
  if (isKnownPlatform(item.platform)) return platformTile(item.platform, "link").label;
  return item.siteName ?? domainOf(item) ?? "Website";
}

/** Platform mark, source, and age — the only metadata a card carries. */
export function SourceLine({ item, styles }: { item: VaultItem; styles: CardStyles }) {
  return (
    <View style={styles.source}>
      <Ionicons
        name={platformTile(item.platform, item.kind).icon}
        size={12}
        color={styles.sourceText.color}
      />
      <Text style={styles.sourceText} numberOfLines={1}>
        {sourceLabel(item)} · {formatWhen(item.lastSeenAt || item.createdAt)}
      </Text>
    </View>
  );
}

/** Styles shared by all item surfaces (home search, folder grid, canvas). */
export function createCardStyles(c: ThemeColors) {
  return StyleSheet.create({
    masonry: { flexDirection: "row", gap: 14 },
    masonryCol: { flex: 1, gap: 22 },
    cardBody: { paddingTop: 9, paddingHorizontal: 2, gap: 4 },
    cardTitle: { fontSize: 14.5, fontWeight: "600", color: c.text, lineHeight: 19 },
    source: { flexDirection: "row", alignItems: "center", gap: 5 },
    sourceText: { flexShrink: 1, fontSize: 12, color: c.dim },
    cardNote: { fontSize: 12.5, lineHeight: 17, color: c.dim, fontStyle: "italic" },
  });
}

export type CardStyles = ReturnType<typeof createCardStyles>;

/**
 * Android decodes remote images at full size unless told otherwise, and a
 * screen of 1280px thumbnails is over 100 MB. Decode at the size shown, times
 * 1.5 so the canvas stays sharp when zoomed in. (resizeMultiplier is a real
 * Android prop that the RN types leave out; other platforms ignore both.)
 */
const THUMB_DECODE = { resizeMethod: "resize" as const, resizeMultiplier: 1.5 };

/** Thumbnail aspect ratios measured once per session (Image.getSize decodes
 * the image header — doing it on every card mount is wasted work). */
const ratioCache = new Map<string, number>();

/** width / height of a remote image once known; null until then. */
export function useImageRatio(url: string | null): number | null {
  // keyed by url, so a recycled component never shows the previous ratio
  const [measured, setMeasured] = useState<{ url: string; ratio: number } | null>(null);
  useEffect(() => {
    if (!url || ratioCache.has(url)) return;
    let alive = true;
    Image.getSize(
      url,
      (w, h) => {
        if (w > 0 && h > 0) {
          ratioCache.set(url, w / h);
          if (alive) setMeasured({ url, ratio: w / h });
        }
      },
      () => {}
    );
    return () => {
      alive = false;
    };
  }, [url]);
  if (!url) return null;
  return ratioCache.get(url) ?? (measured?.url === url ? measured.ratio : null);
}

/**
 * The face of a save. With a picture, the picture; without one, its title set
 * on a plain cover like a book — so nothing in the library ever
 * looks like a failed thumbnail. Fills whatever box the parent gives it.
 */
export const Cover = memo(function Cover({
  item,
  size = "md",
  style,
}: {
  item: VaultItem;
  /** sm = mark only (too small for type) · print = board · md = card · lg = detail. */
  size?: "sm" | "print" | "md" | "lg";
  style?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const tile = platformTile(item.platform, item.kind);
  const showImage = !!item.thumbnailUrl && brokenUrl !== item.thumbnailUrl;
  const title = itemDisplayTitle(item);

  return (
    <View style={[local.cover, { backgroundColor: c.cover }, style]}>
      {showImage ? (
        <Image
          source={{ uri: item.thumbnailUrl! }}
          style={local.fill}
          resizeMode="cover"
          {...(size === "lg" ? null : THUMB_DECODE)}
          onError={() => setBrokenUrl(item.thumbnailUrl)}
        />
      ) : size === "sm" ? (
        <View style={local.coverMark}>
          <Ionicons name={tile.icon} size={24} color={c.dim} />
        </View>
      ) : (
        <View
          style={[
            local.coverType,
            size === "lg" && local.coverTypeLg,
            size === "print" && local.coverTypePrint,
          ]}
        >
          <Ionicons
            name={tile.icon}
            size={size === "lg" ? 26 : size === "print" ? 15 : 18}
            color={c.accent}
          />
          <Text
            style={[
              local.coverTitle,
              { color: c.text },
              size === "lg" && (isLongTitle(title) ? local.coverTitleLong : local.coverTitleLg),
              size === "print" && local.coverTitlePrint,
            ]}
            // the detail cover is the only place a long title is shown in full
            numberOfLines={size === "lg" ? undefined : 5}
          >
            {title}
          </Text>
        </View>
      )}
      {item.favorite && (size === "md" || size === "print") && (
        <View style={local.star}>
          <Ionicons name="star" size={12} color={STAR} />
        </View>
      )}
    </View>
  );
});

/** A post's text often arrives as its title; that needs reading, not display, size. */
export function isLongTitle(title: string): boolean {
  return title.length > 80;
}

/** Whether a save's cover already spells out its title (no picture to show). */
export function hasPicture(item: VaultItem): boolean {
  return !!item.thumbnailUrl;
}

export function ItemCard({
  item,
  styles,
  coverStyle,
  note,
  onPress,
  onLongPress,
}: {
  item: VaultItem;
  styles: CardStyles;
  /** A line under the title, such as why a search found this. */
  note?: string | null;
  /** Fixed cover box (shelves); omitted, the cover takes the image's shape. */
  coverStyle?: StyleProp<ViewStyle>;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const ratio = useImageRatio(coverStyle ? null : item.thumbnailUrl);
  const picture = hasPicture(item);
  // tall images get a tall cover, clamped so an extreme reel can't take over
  const shape: ViewStyle = picture
    ? { aspectRatio: Math.min(Math.max(ratio ?? 1.25, 0.72), 1.9) }
    : { minHeight: 168 };
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityLabel={itemDisplayTitle(item)}
    >
      <Cover item={item} style={[local.cardCover, coverStyle ?? shape]} />
      <View style={styles.cardBody}>
        {picture && (
          <Text style={styles.cardTitle} numberOfLines={2}>
            {itemDisplayTitle(item)}
          </Text>
        )}
        {note ? (
          <Text style={styles.cardNote} numberOfLines={3}>
            {note}
          </Text>
        ) : null}
        <SourceLine item={item} styles={styles} />
      </View>
    </PressableScale>
  );
}

/** Two-column masonry of item cards. Memoized: parent re-renders (snackbar,
 * sync ticks, favorite toggles) skip the whole grid unless `items` itself
 * changes — item references are stable in the store's updateMany paths. */
export const MasonryGrid = memo(function MasonryGrid({
  items,
  styles,
  noteOf,
  onLongPress,
}: {
  items: VaultItem[];
  styles: CardStyles;
  /** Must be stable, like `items`. */
  noteOf?: (item: VaultItem) => string | null;
  onLongPress?: (item: VaultItem) => void;
}) {
  return (
    <View style={styles.masonry}>
      {[0, 1].map((col) => (
        <View key={col} style={styles.masonryCol}>
          {items
            .filter((_, i) => i % 2 === col)
            .map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                styles={styles}
                note={noteOf?.(item)}
                onPress={() => router.push(`/item/${item.id}`)}
                onLongPress={onLongPress ? () => onLongPress(item) : undefined}
              />
            ))}
        </View>
      ))}
    </View>
  );
});

const local = StyleSheet.create({
  fill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  iconButton: {
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { position: "absolute", top: 9, right: 9, width: 8, height: 8, borderRadius: 4 },
  cover: { overflow: "hidden" },
  cardCover: { borderRadius: 16 },
  coverMark: { flex: 1, alignItems: "center", justifyContent: "center" },
  // grows from its text, so a cover with only a minHeight never clips a title
  coverType: { flexGrow: 1, justifyContent: "space-between", padding: 13, gap: 10 },
  coverTypeLg: { padding: 22, gap: 28 },
  coverTypePrint: { padding: 10, gap: 8 },
  coverTitle: {
    fontFamily: fonts.heading,
    fontSize: 16.5,
    lineHeight: 20,
    letterSpacing: -0.2,
  },
  coverTitleLg: { fontFamily: fonts.display, fontSize: 32, lineHeight: 36, letterSpacing: -0.6 },
  coverTitleLong: { fontSize: 22, lineHeight: 29, letterSpacing: -0.3 },
  coverTitlePrint: { fontSize: 13, lineHeight: 16, letterSpacing: 0 },
  star: {
    position: "absolute",
    top: 9,
    right: 9,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
});
