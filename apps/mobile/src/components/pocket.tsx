import React, { memo, useState } from "react";
import { Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import { Cover, pressStyles } from "@/components/cards";
import { folderLabel, type Folder } from "@/lib/folders";
import { deepen, fonts } from "@/lib/theme";

const POCKET_H = 172;
const FRONT_H = 70;

/** How far each photo leans, and where it sits, by how many there are. */
const FANS: Record<number, Array<{ x: number; y: number; rot: number }>> = {
  1: [{ x: 0, y: 16, rot: -3 }],
  2: [
    { x: 0.16, y: 24, rot: 9 },
    { x: -0.15, y: 17, rot: -7 },
  ],
  3: [
    { x: 0.2, y: 28, rot: 12 },
    { x: -0.2, y: 26, rot: -12 },
    { x: 0, y: 14, rot: -1 },
  ],
};

/**
 * One folder, as a cloth pocket: the newest saves stick out of the top and the
 * name is printed on the front. Pressing it lifts the photos, as if someone
 * had started to pull them out.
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
  const [pressed, setPressed] = useState(false);
  const { color } = folder;
  // drawn back to front: the newest save goes last, on top
  const photos = folder.items.slice(0, 3).reverse();
  const fan = FANS[photos.length] ?? [];
  const photoW = Math.round(width * 0.52);
  const count = folder.items.length;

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
          styles.pocket,
          { width, backgroundColor: deepen(color) },
          pressStyles.pressable,
          pressed && { transform: [{ scale: 0.97 }] },
        ]}
      >
        {photos.map((item, i) => {
          const f = fan[i];
          const place: ViewStyle = {
            width: photoW,
            left: (width - photoW) / 2 + f.x * width,
            top: f.y,
          };
          return (
            <Animated.View
              key={item.id}
              style={[
                styles.photo,
                place,
                pressStyles.pressable,
                {
                  transform: [{ translateY: pressed ? -7 : 0 }, { rotate: `${f.rot}deg` }],
                },
              ]}
            >
              <Cover item={item} size="sm" style={styles.photoFace} />
            </Animated.View>
          );
        })}
        <View style={[styles.front, { backgroundColor: color }]}>
          <Text style={styles.name} numberOfLines={1}>
            {folderLabel(folder.key)}
          </Text>
          <Text style={styles.count}>
            {count} {count === 1 ? "save" : "saves"}
          </Text>
        </View>
      </Animated.View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  pocket: { height: POCKET_H, borderRadius: 22, overflow: "hidden" },
  photo: {
    position: "absolute",
    height: 104,
    borderRadius: 10,
    padding: 3,
    backgroundColor: "#FFFFFF",
    boxShadow: "0 3px 8px rgba(0,0,0,0.25)",
  },
  photoFace: { flex: 1, borderRadius: 7 },
  front: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: FRONT_H,
    paddingHorizontal: 14,
    justifyContent: "center",
    gap: 1,
    boxShadow: "0 -4px 12px rgba(0,0,0,0.28)",
  },
  name: { fontFamily: fonts.heading, fontSize: 18, lineHeight: 23, letterSpacing: -0.3, color: "#FFFFFF" },
  count: { fontSize: 12.5, color: "rgba(255,255,255,0.9)" },
});
