import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { Cover, hasPicture, IconButton } from "@/components/cards";
import {
  CELL_H,
  CELL_W,
  cellWindow,
  contentRect,
  hashId,
  hitsCard,
  homeCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  slotCell,
  visibleSlots,
  windowCenter,
  type Camera,
  type Cell,
  type CellWindow,
} from "@/lib/canvas";
import { itemDisplayTitle, type VaultItem } from "@/lib/store";
import { useTheme } from "@/lib/theme";

/**
 * The infinite canvas: prints scattered on a surface you can drag, fling, and
 * pinch in any direction, newest in the middle.
 *
 * How it stays fast however many saves there are:
 *  - the camera is three shared values on the UI thread; dragging never waits
 *    for React, and moves one parent view instead of the cards;
 *  - only cards in or next to the viewport are mounted (lib/canvas.ts finds
 *    them by cell, without scanning the list), and React hears about the camera
 *    only when it crosses into a new cell;
 *  - taps are hit-tested in one place, so a card is just a picture and a title.
 *
 * Searching gathers the matches where you are looking: each match already on
 * screen glides to its new place, the rest fade in, everything else fades out.
 * Clearing the search sends them home and the camera back to where it was.
 */

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const MOVE = { duration: 340, easing: EASE_OUT };
const FLY = { duration: 380, easing: EASE_OUT };
const APPEAR = { duration: 240, easing: EASE_OUT };
const LEAVE = { duration: 150, easing: EASE_OUT };
const PRESS = { duration: 120, easing: EASE_OUT };
/** Long enough for every card of a scene change to finish moving. */
const SCENE_MS = 400;
/** First opening of a folder: cards bloom outward from the middle. */
const BLOOM_STEP_MS = 26;
const BLOOM_CARDS = 16;

const BROWSE_SCALE = 1;
/** Results sit slightly further back, so more of them fit. */
const SEARCH_SCALE = 0.85;

/** Folders already opened this session; the bloom plays once per folder. */
const bloomed = new Set<string>();

const CENTER: Cell = { col: 0, row: 0 };

type Placed = { item: VaultItem; slot: number; x: number; y: number; deg: number };

/** What is laid out, and what is still on its way out. */
type Scene = {
  id: number;
  shown: VaultItem[];
  searching: boolean;
  origin: Cell;
  leaving: Placed[];
  /** Cards mounted during a scene change animate in; ones panned to do not. */
  changing: boolean;
};

/** Print shapes on the board: a mix, but the same one for a save every time. */
const PRINTS = [
  { w: 124, h: 124 },
  { w: 116, h: 142 },
  { w: 134, h: 104 },
];
const PAPER = 5;
const TITLE_H = 24;

function printOf(item: VaultItem): { w: number; h: number; faceH: number } {
  const p = PRINTS[(hashId(item.id) >> 9) % PRINTS.length];
  const h = p.h + TITLE_H + PAPER * 2;
  return { w: p.w + PAPER * 2, h, faceH: hasPicture(item) ? p.h : p.h + TITLE_H };
}

function place(item: VaultItem, slot: number, scene: Scene): Placed {
  const cell = slotCell(slot, scene.shown.length);
  const h = hashId(item.id);
  // scattered while browsing; results straighten up so they read as a set
  const mess = scene.searching ? 0.3 : 1;
  return {
    item,
    slot,
    x: (cell.col + scene.origin.col) * CELL_W + ((h % 56) - 28) * mess,
    y: (cell.row + scene.origin.row) * CELL_H + (((h >> 3) % 56) - 28) * mess,
    deg: (((h >> 6) % 22) - 11) * mess,
  };
}

function placedIn(win: CellWindow | null, scene: Scene): Placed[] {
  if (!win) return [];
  return visibleSlots(win, scene.shown.length, scene.origin).map((i) =>
    place(scene.shown[i], i, scene)
  );
}

export const CanvasBoard = memo(function CanvasBoard({
  name,
  items,
  matches,
  onOpen,
}: {
  /** Identifies the folder, for the once-per-session bloom. */
  name: string;
  items: VaultItem[];
  /** Search results, best first; null while not searching. */
  matches: VaultItem[] | null;
  onOpen: (item: VaultItem) => void;
}) {
  const c = useTheme();
  const rootRef = useRef<View>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [covered, setCovered] = useState(0);
  const [win, setWin] = useState<CellWindow | null>(null);
  const [away, setAway] = useState(false);
  const [bloom] = useState(() => !bloomed.has(name));

  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(BROWSE_SCALE);
  const pressed = useSharedValue("");
  const gliding = useSharedValue(false);
  const caught = useSharedValue(false);

  // ---- scene: derived during render, so leavers never blink out for a frame
  const shown = matches ?? items;
  const [scene, setScene] = useState<Scene>({
    id: 0,
    shown,
    searching: matches !== null,
    origin: CENTER,
    leaving: [],
    changing: true,
  });
  if (scene.shown !== shown) {
    const searching = matches !== null;
    const next: Scene = {
      id: scene.id + 1,
      shown,
      searching,
      // results gather around whatever the user is looking at
      origin: !searching ? CENTER : scene.searching ? scene.origin : win ? windowCenter(win) : CENTER,
      leaving: [],
      changing: true,
    };
    const staying = new Set(placedIn(win, next).map((p) => p.item.id));
    const before = new Map(scene.leaving.map((p) => [p.item.id, p]));
    for (const p of placedIn(win, scene)) before.set(p.item.id, p);
    next.leaving = [...before.values()].filter((p) => !staying.has(p.item.id));
    setScene(next);
  }

  useEffect(() => {
    if (!scene.changing) return;
    const ms = scene.id === 0 ? SCENE_MS + BLOOM_CARDS * BLOOM_STEP_MS : SCENE_MS;
    const t = setTimeout(() => {
      setScene((s) => (s.id === scene.id ? { ...s, leaving: [], changing: false } : s));
    }, ms);
    return () => clearTimeout(t);
  }, [scene.id, scene.changing]);

  useEffect(() => {
    bloomed.add(name);
  }, [name]);

  // ---- camera
  const home = useMemo<Camera | null>(
    () =>
      size &&
      homeCamera(
        scene.shown.length,
        scene.origin,
        size.w,
        size.h,
        scene.searching ? covered : 0,
        scene.searching ? SEARCH_SCALE : BROWSE_SCALE
      ),
    [size, covered, scene.shown.length, scene.origin, scene.searching]
  );

  const flyTo = useCallback(
    (to: Camera) => {
      gliding.set(false);
      // from far away, skip the middle: crossing it would mount every card on
      // the path only to throw it away
      const reach = 1100;
      const dx = to.tx - tx.get();
      const dy = to.ty - ty.get();
      if (Math.abs(dx) > reach) tx.set(to.tx - Math.sign(dx) * reach);
      if (Math.abs(dy) > reach) ty.set(to.ty - Math.sign(dy) * reach);
      tx.set(withTiming(to.tx, FLY));
      ty.set(withTiming(to.ty, FLY));
      scale.set(withTiming(to.scale, FLY));
    },
    [gliding, scale, tx, ty]
  );

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width: w, height: h } = e.nativeEvent.layout;
      if (w <= 0 || h <= 0) return;
      if (!size) {
        const cam = homeCamera(shown.length, CENTER, w, h, 0, BROWSE_SCALE);
        tx.set(cam.tx);
        ty.set(cam.ty);
        scale.set(cam.scale);
        setWin(cellWindow(cam.tx, cam.ty, cam.scale, w, h));
      }
      if (size?.w !== w || size?.h !== h) setSize({ w, h });
    },
    [size, shown.length, scale, tx, ty]
  );

  // follow the results while searching; put the camera back afterwards
  const before = useRef<Camera | null>(null);
  useEffect(() => {
    if (!home) return;
    if (scene.searching) {
      before.current ??= { tx: tx.get(), ty: ty.get(), scale: scale.get() };
      flyTo(home);
    } else if (before.current) {
      flyTo(before.current);
      before.current = null;
    }
  }, [scene.id, scene.searching, home, flyTo, scale, tx, ty]);

  // how much of the board the keyboard hides (0 where the window resizes)
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      rootRef.current?.measureInWindow((_x, y, _w, h) =>
        setCovered(Math.max(0, y + h - e.endCoordinates.screenY))
      );
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setCovered(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const viewW = size?.w ?? 0;
  const viewH = size?.h ?? 0;

  // tell React which cells are in view, only when that changes
  useAnimatedReaction(
    () => (viewW ? cellWindow(tx.get(), ty.get(), scale.get(), viewW, viewH) : null),
    (now, was) => {
      if (!now) return;
      if (was && was.c0 === now.c0 && was.c1 === now.c1 && was.r0 === now.r0 && was.r1 === now.r1)
        return;
      scheduleOnRN(setWin, now);
    },
    [viewW, viewH]
  );

  // and when the way back is no longer on screen
  useAnimatedReaction(
    () =>
      !!home &&
      (Math.abs(tx.get() - home.tx) > viewW ||
        Math.abs(ty.get() - home.ty) > viewH ||
        Math.abs(scale.get() - home.scale) > 0.3),
    (now, was) => {
      if (now !== was) scheduleOnRN(setAway, now);
    },
    [home, viewW, viewH]
  );

  // ---- what is mounted. Drawn in library order, which searching never
  // changes, so cards move without being re-inserted
  const order = useMemo(() => new Map(items.map((item, i) => [item.id, i])), [items]);
  const cards = useMemo(() => {
    const live = placedIn(win, scene);
    const ids = new Set(live.map((p) => p.item.id));
    const all = live.map((p) => ({ ...p, leaving: false }));
    for (const p of scene.leaving) if (!ids.has(p.item.id)) all.push({ ...p, leaving: true });
    return all.sort((a, b) => (order.get(b.item.id) ?? 0) - (order.get(a.item.id) ?? 0));
  }, [win, scene, order]);

  // ---- touch
  const cardAt = useCallback(
    (x: number, y: number): VaultItem | null => {
      for (let i = cards.length - 1; i >= 0; i--) {
        const p = cards[i];
        if (p.leaving) continue;
        const { w, h } = printOf(p.item);
        if (hitsCard({ x, y }, { x: p.x, y: p.y, w, h, deg: p.deg })) return p.item;
      }
      return null;
    },
    [cards]
  );
  const onTouch = useCallback(
    (x: number, y: number) => pressed.set(cardAt(x, y)?.id ?? ""),
    [cardAt, pressed]
  );
  const goHome = useCallback(() => {
    if (!home) return;
    flyTo(home);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [home, flyTo]);
  const lastEmptyTap = useRef(0);
  const onTap = useCallback(
    (x: number, y: number) => {
      const item = cardAt(x, y);
      if (item) {
        onOpen(item);
        return;
      }
      Keyboard.dismiss();
      // double tap on the surface goes home. Counted here rather than with a
      // double-tap gesture, which would hold back every single tap to wait
      const now = Date.now();
      if (now - lastEmptyTap.current < 300) goHome();
      lastEmptyTap.current = now;
    },
    [cardAt, goHome, onOpen]
  );

  const rect = useMemo(
    () => contentRect(scene.shown.length, scene.origin),
    [scene.shown.length, scene.origin]
  );
  const gesture = useMemo(() => {
    // the middle of the view may reach any card, and not leave them all behind
    const lo = (max: number, s: number) => {
      "worklet";
      return -max * s;
    };
    const hi = (min: number, s: number) => {
      "worklet";
      return -min * s;
    };
    const pan = Gesture.Pan()
      .averageTouches(true)
      .onBegin(() => {
        // a finger down on a moving board stops it, and does not open a card
        caught.set(gliding.get());
        gliding.set(false);
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
      })
      .onStart(() => {
        pressed.set("");
        scheduleOnRN(Keyboard.dismiss);
      })
      .onChange((e) => {
        const s = scale.get();
        const x = tx.get();
        const y = ty.get();
        const pastX = x < lo(rect.maxX, s) || x > hi(rect.minX, s);
        const pastY = y < lo(rect.maxY, s) || y > hi(rect.minY, s);
        tx.set(x + e.changeX * (pastX ? 0.4 : 1));
        ty.set(y + e.changeY * (pastY ? 0.4 : 1));
      })
      .onEnd((e) => {
        const s = scale.get();
        gliding.set(true);
        tx.set(
          withDecay({
            velocity: e.velocityX,
            clamp: [lo(rect.maxX, s), hi(rect.minX, s)],
            rubberBandEffect: true,
            rubberBandFactor: 0.6,
          })
        );
        ty.set(
          withDecay(
            {
              velocity: e.velocityY,
              clamp: [lo(rect.maxY, s), hi(rect.minY, s)],
              rubberBandEffect: true,
              rubberBandFactor: 0.6,
            },
            (finished) => {
              if (finished) gliding.set(false);
            }
          )
        );
      });
    const pinch = Gesture.Pinch().onChange((e) => {
      const s = scale.get();
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s * e.scaleChange));
      // keep whatever is between the fingers between the fingers
      const fx = e.focalX - viewW / 2;
      const fy = e.focalY - viewH / 2;
      tx.set(fx - (fx - tx.get()) * (next / s));
      ty.set(fy - (fy - ty.get()) * (next / s));
      scale.set(next);
    });
    const tap = Gesture.Tap()
      // unlimited by default, which lets a quick flick open the card under it
      .maxDistance(10)
      .onBegin((e) => {
        const s = scale.get();
        scheduleOnRN(onTouch, (e.x - viewW / 2 - tx.get()) / s, (e.y - viewH / 2 - ty.get()) / s);
      })
      .onEnd((e, success) => {
        if (!success || caught.get()) return;
        const s = scale.get();
        scheduleOnRN(onTap, (e.x - viewW / 2 - tx.get()) / s, (e.y - viewH / 2 - ty.get()) / s);
      })
      .onFinalize(() => {
        pressed.set("");
      });
    return Gesture.Simultaneous(pan, pinch, tap);
  }, [caught, gliding, onTap, onTouch, pressed, rect, scale, tx, ty, viewH, viewW]);

  const worldStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }],
  }));

  // The world view is centered on (0, 0) and big enough to hold every card of
  // any scene, so nothing depends on drawing outside a parent's bounds.
  const half = useMemo(() => {
    const r = contentRect(items.length, CENTER);
    return 2 * Math.max(r.maxX, r.maxY) + 4 * Math.max(CELL_W, CELL_H);
  }, [items.length]);

  return (
    <View style={styles.board}>
      <GestureDetector gesture={gesture}>
        <View ref={rootRef} style={styles.root} onLayout={onLayout} collapsable={false}>
          {size ? (
            <Animated.View
              style={[
                styles.world,
                {
                  width: half * 2,
                  height: half * 2,
                  left: size.w / 2 - half,
                  top: size.h / 2 - half,
                },
                worldStyle,
              ]}
            >
              {cards.map((p) => (
                <Print
                  key={p.item.id}
                  item={p.item}
                  x={p.x}
                  y={p.y}
                  deg={p.deg}
                  half={half}
                  leaving={p.leaving}
                  appearAfter={
                    !scene.changing
                      ? null
                      : scene.id > 0
                        ? 0
                        : bloom
                          ? Math.min(p.slot, BLOOM_CARDS) * BLOOM_STEP_MS
                          : null
                  }
                  pressed={pressed}
                  onOpen={onOpen}
                />
              ))}
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>

      {/* outside the touch surface: pressing these must not also tap a card */}
      {scene.searching && scene.shown.length === 0 ? (
        <Animated.View
          entering={EMPTY_IN}
          exiting={EMPTY_OUT}
          style={[styles.empty, { bottom: covered }]}
          pointerEvents="none"
        >
          <Text style={[styles.emptyText, { color: c.dim }]}>No matches here</Text>
        </Animated.View>
      ) : null}

      {away ? (
        <Animated.View entering={EMPTY_IN} exiting={EMPTY_OUT} style={styles.home}>
          <IconButton
            icon="locate-outline"
            label="Back to the middle"
            color={c.text}
            background={c.surface}
            size={48}
            onPress={goHome}
          />
        </Animated.View>
      ) : null}
    </View>
  );
});

const EMPTY_IN = FadeIn.duration(200);
const EMPTY_OUT = FadeOut.duration(150);

/**
 * One print. It owns its position so a new one is an animation, not a jump, and
 * re-renders only when its own data does: `appearAfter` matters at mount only.
 */
const Print = memo(
  function Print({
    item,
    x,
    y,
    deg,
    half,
    leaving,
    appearAfter,
    pressed,
    onOpen,
  }: {
    item: VaultItem;
    x: number;
    y: number;
    deg: number;
    half: number;
    leaving: boolean;
    /** Delay before fading in; null = just be there. */
    appearAfter: number | null;
    pressed: SharedValue<string>;
    onOpen: (item: VaultItem) => void;
  }) {
    const px = useSharedValue(x);
    const py = useSharedValue(y);
    const lean = useSharedValue(deg);
    const there = useSharedValue(appearAfter === null ? 1 : 0);
    const id = item.id;

    const placed = useRef(false);
    useEffect(() => {
      if (!placed.current) {
        placed.current = true;
        return;
      }
      px.set(withTiming(x, MOVE));
      py.set(withTiming(y, MOVE));
      lean.set(withTiming(deg, MOVE));
    }, [x, y, deg, px, py, lean]);

    const [delay] = useState(appearAfter);
    const began = useRef(false);
    useEffect(() => {
      if (!began.current) {
        began.current = true;
        if (delay !== null) there.set(withDelay(delay, withTiming(1, APPEAR)));
        return;
      }
      there.set(withTiming(leaving ? 0 : 1, leaving ? LEAVE : APPEAR));
    }, [leaving, delay, there]);

    const style = useAnimatedStyle(() => ({
      opacity: there.get(),
      transform: [
        { translateX: px.get() },
        { translateY: py.get() },
        { rotate: `${lean.get()}deg` },
        { scale: 0.88 + 0.12 * there.get() },
        { scale: withTiming(pressed.get() === id ? 0.96 : 1, PRESS) },
      ],
    }));

    const { w, h, faceH } = printOf(item);
    return (
      <Animated.View
        style={[styles.print, { width: w, height: h, left: half - w / 2, top: half - h / 2 }, style]}
        accessible={!leaving}
        accessibilityRole="button"
        accessibilityLabel={itemDisplayTitle(item)}
        onAccessibilityTap={() => onOpen(item)}
      >
        <Cover item={item} size="print" style={[styles.face, { height: faceH }]} />
        {hasPicture(item) && (
          <Text style={styles.title} numberOfLines={1}>
            {itemDisplayTitle(item)}
          </Text>
        )}
      </Animated.View>
    );
  },
  (a, b) =>
    a.item === b.item &&
    a.x === b.x &&
    a.y === b.y &&
    a.deg === b.deg &&
    a.half === b.half &&
    a.leaving === b.leaving &&
    a.onOpen === b.onOpen
);

const styles = StyleSheet.create({
  board: { flex: 1 },
  root: { flex: 1, overflow: "hidden" },
  world: { position: "absolute" },
  print: {
    position: "absolute",
    padding: PAPER,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    // a blurred boxShadow is redrawn per card per frame; elevation is not
    ...Platform.select({
      android: { elevation: 3 },
      default: { boxShadow: "0 4px 12px rgba(0,0,0,0.22)" },
    }),
  },
  face: { borderRadius: 8 },
  // prints are white paper in both themes, so their ink is fixed too
  title: {
    height: TITLE_H,
    paddingTop: 6,
    paddingHorizontal: 3,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "600",
    color: "#1A1A1E",
  },
  empty: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: { fontSize: 16 },
  home: {
    position: "absolute",
    right: 20,
    bottom: 24,
    borderRadius: 24,
    boxShadow: "0 4px 14px rgba(0,0,0,0.22)",
  },
});
