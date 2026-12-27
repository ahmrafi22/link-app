import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import React, { memo, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import { Cover, pressStyles } from "@/components/cards";
import { folderLabel, type Folder } from "@/lib/folders";
import { fonts, platformTile, useTheme } from "@/lib/theme";

const FOLDER_H = 176;
const BACK_TOP = 13;
const PANE_TOP = 98;
const PHOTO_H = 114;

/** How far each photo leans, and where it sits, by how many there are. */
const FANS: Record<number, { x: number; y: number; rot: number }[]> = {
  1: [{ x: 0, y: 18, rot: -3 }],
  2: [
    { x: 0.15, y: 24, rot: 8 },
    { x: -0.13, y: 19, rot: -6 },
  ],
  3: [
    { x: 0.19, y: 28, rot: 10 },
    { x: -0.19, y: 28, rot: -10 },
    { x: 0, y: 16, rot: -1 },
  ],
};

/** Folders look alike, so the ones that aren't a plain category get a mark. */
function folderIcon(key: string): IoniconsIconName | null {
  if (key.startsWith("cat:")) return null;
  if (key === "starred") return "star";
  return platformTile(key, key === "note" ? "text" : "link").icon;
}

/**
 * One folder: a tabbed back, the newest saves standing in it, and a frosted
 * pane in front. The frost is the front photo drawn a second time, blurred across
 * the whole pane, so it needs no native blur view per folder in a scrolling list
 * and looks the same on every Android version.
 */
export const Pocket = memo(function Pocket({
  folder,
  width,
  onOpen,
}: {
  folder: Folder;
  width: number;
  onOpen: (key: string) => void;
}) {
  const c = useTheme();
  const [pressed, setPressed] = useState(false);
  // drawn back to front: the newest save goes last, on top
  const photos = folder.items.slice(0, 3).reverse();
  const fan = FANS[photos.length] ?? [];
  const photoW = Math.round(width * 0.54);
  const count = folder.items.length;
  const icon = folderIcon(folder.key);
  const frost = folder.items.slice(0, 3).find((i) => i.thumbnailUrl)?.thumbnailUrl;

  const place = (i: number): ViewStyle => ({
    position: "absolute",
    width: photoW,
    height: PHOTO_H,
    left: (width - photoW) / 2 + fan[i].x * width,
    top: fan[i].y,
    transform: [{ translateY: pressed ? -6 : 0 }, { rotate: `${fan[i].rot}deg` }],
  });

  return (
    <Pressable
      onPress={() => onOpen(folder.key)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={`${folderLabel(folder.key)}, ${count} ${count === 1 ? "save" : "saves"}`}
    >
      <Animated.View
        style={[
          { width, height: FOLDER_H },
          pressStyles.pressable,
          pressed && { transform: [{ scale: 0.97 }] },
        ]}
      >
        <View style={[styles.tab, { backgroundColor: c.folderBack }]} />
        <View style={[styles.back, { backgroundColor: c.folderBack }]} />

        {photos.map((item, i) => (
          <Animated.View key={item.id} style={[styles.photo, pressStyles.pressable, place(i)]}>
            <Cover item={item} size="sm" style={styles.photoFace} />
          </Animated.View>
        ))}

        <View style={[styles.pane, { backgroundColor: c.folderBack }]}>
          {frost ? (
            <Image
              source={{ uri: frost }}
              style={styles.frost}
              resizeMode="cover"
              blurRadius={16}
            />
          ) : null}
          <View style={[styles.glass, { backgroundColor: c.glass, borderColor: c.glassEdge }]}>
            <View style={styles.nameRow}>
              {icon ? <Ionicons name={icon} size={15} color={c.text} /> : null}
              <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
                {folderLabel(folder.key)}
              </Text>
            </View>
            <Text style={[styles.count, { color: c.text }]}>
              {count} {count === 1 ? "save" : "saves"}
            </Text>
          </View>
        </View>
      </Animated.View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tab: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "42%",
    height: 34,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 14,
  },
  back: {
    position: "absolute",
    top: BACK_TOP,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 20,
    borderTopLeftRadius: 0,
  },
  photo: {
    borderRadius: 11,
    padding: 2.5,
    backgroundColor: "rgba(255,255,255,0.92)",
    boxShadow: "0 3px 8px rgba(0,0,0,0.2)",
  },
  photoFace: { flex: 1, borderRadius: 9 },
  pane: {
    position: "absolute",
    top: PANE_TOP,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 20,
    overflow: "hidden",
    boxShadow: "0 -3px 12px rgba(20,16,60,0.16)",
  },
  // overshoots the pane, so the blur's faded rim stays out of sight
  frost: { position: "absolute", top: -24, left: -24, right: -24, bottom: -24 },
  glass: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    justifyContent: "center",
    gap: 1,
  },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: {
    flexShrink: 1,
    fontFamily: fonts.heading,
    fontSize: 17.5,
    lineHeight: 23,
    letterSpacing: -0.3,
  },
  count: { fontSize: 12.5, opacity: 0.78 },
});
