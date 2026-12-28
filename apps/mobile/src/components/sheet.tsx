import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import React from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, SlideInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/lib/theme";

const SHEET_ENTER = SlideInDown.duration(260).easing(Easing.bezier(0.23, 1, 0.32, 1));

export type SheetAction = {
  icon: IoniconsIconName;
  label: string;
  onPress: () => void;
  destructive?: boolean;
};

/** Bottom sheet with a short list of things to do, mostly to one save. */
export function ActionSheet({
  title,
  note,
  actions,
  onClose,
}: {
  /** null = closed. */
  title: string | null;
  /** What doing it means, if that needs saying. */
  note?: string;
  actions: SheetAction[];
  onClose: () => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={title !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.wrap}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <Animated.View
          entering={SHEET_ENTER}
          style={[styles.sheet, { backgroundColor: c.surface, paddingBottom: insets.bottom + 14 }]}
        >
          <Text style={[styles.title, { color: c.dim }]} numberOfLines={1}>
            {title}
          </Text>
          {note && <Text style={[styles.note, { color: c.text }]}>{note}</Text>}
          {actions.map((a) => {
            const color = a.destructive ? c.danger : c.text;
            return (
              <Pressable
                key={a.label}
                onPress={() => {
                  onClose();
                  a.onPress();
                }}
                accessibilityRole="button"
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}
              >
                <Ionicons name={a.icon} size={21} color={color} />
                <Text style={[styles.label, { color }]}>{a.label}</Text>
              </Pressable>
            );
          })}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: "flex-end" },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 18, paddingHorizontal: 10 },
  title: { fontSize: 13, paddingHorizontal: 14, paddingBottom: 8 },
  note: { fontSize: 16, lineHeight: 23, paddingHorizontal: 14, paddingBottom: 10 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 50,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  label: { fontSize: 16, fontWeight: "500" },
});
