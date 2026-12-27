import Ionicons from "@react-native-vector-icons/ionicons";
import React from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { useTheme } from "@/lib/theme";

/** Glass search pill, shared by the library and every folder. */
export function SearchField({
  value,
  onChange,
  placeholder,
  note,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  /** Short result count shown inside the field while searching. */
  note?: string;
}) {
  const c = useTheme();
  return (
    <View style={[styles.field, { backgroundColor: c.glassSoft, borderColor: c.glassEdge }]}>
      <Ionicons name="search" size={18} color={c.dim} />
      <TextInput
        style={[styles.input, { color: c.text }]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.dim}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {value && note ? (
        <Text
          style={[styles.note, { color: c.dim }]}
          numberOfLines={1}
          accessibilityLiveRegion="polite"
        >
          {note}
        </Text>
      ) : null}
      {value ? (
        <Pressable
          onPress={() => onChange("")}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
        >
          <Ionicons name="close-circle" size={19} color={c.dim} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: 48,
    paddingHorizontal: 15,
    borderRadius: 24,
    borderWidth: 1,
  },
  input: { flex: 1, height: 46, paddingVertical: 0, fontSize: 15.5 },
  note: { flexShrink: 0, fontSize: 13, fontVariant: ["tabular-nums"] },
});
