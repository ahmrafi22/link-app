import { useCallback, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

/** Cards a list starts with, and adds each time its end comes near. */
const PAGE = 40;

/**
 * The part of a long list worth drawing so far. Give `onScroll` to the
 * ScrollView around it. Starts over when `key` changes.
 */
export function usePaged<T>(all: T[], key: string) {
  const [state, setState] = useState({ key, count: PAGE });
  const count = state.key === key ? state.count : PAGE;
  const more = count < all.length;

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const left = contentSize.height - contentOffset.y - layoutMeasurement.height;
      if (left < layoutMeasurement.height * 1.5) {
        setState((s) => ({ key, count: (s.key === key ? s.count : PAGE) + PAGE }));
      }
    },
    [key]
  );
  return { shown: more ? all.slice(0, count) : all, more, onScroll: more ? onScroll : undefined };
}
