"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import { Cover, Pocket, SearchField, SourceLine } from "./app-ui";
import { Icon } from "./icons";
import { CATEGORIES, PLATFORMS, SAVES, type Save } from "./saves";
import { useOnScreen, useSteps, wantsStillness } from "./use-steps";

function Tile({ name, title, text, children }: { name: string; title: string; text: string; children: ReactNode }) {
  return (
    <article className={`tile tile--${name}`}>
      <div className="tile__text">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      {children}
    </article>
  );
}

function Row({ save, children }: { save: Save; children?: ReactNode }) {
  return (
    <div className="row">
      <Cover save={save} />
      <span className="row__text">
        <b>{save.title}</b>
        {children ?? <SourceLine save={save} />}
      </span>
    </div>
  );
}

/* ---- search ---- */

const ASKS = [
  { how: "What it means", query: "something warm to eat", hits: [SAVES.ramen, SAVES.bread] },
  { how: "What it shows", query: "the red desk lamp", hits: [SAVES.desk] },
  { how: "What was said", query: "save the pasta water", hits: [SAVES.pasta] },
];

function SearchDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useOnScreen(ref);
  const [ask, setAsk] = useState(0);
  // starts finished, so the demo reads right before it plays
  const [typed, setTyped] = useState(ASKS[0].query.length);
  const [auto, setAuto] = useState(true);
  const { query, hits } = ASKS[ask];
  const done = typed >= query.length;

  useEffect(() => {
    if (!seen || wantsStillness() || (done && !auto)) return;
    const timer = setTimeout(
      () => {
        if (!done) return setTyped(typed + 1);
        setAsk((ask + 1) % ASKS.length);
        setTyped(0);
      },
      done ? 3400 : 46
    );
    return () => clearTimeout(timer);
  }, [seen, ask, typed, done, auto]);

  const pick = (i: number) => {
    setAuto(false);
    setAsk(i);
    setTyped(wantsStillness() ? ASKS[i].query.length : 0);
  };

  return (
    <div className="find" ref={ref}>
      <div className="find__how">
        {ASKS.map(({ how }, i) => (
          <button key={how} type="button" aria-pressed={i === ask} onClick={() => pick(i)}>
            {how}
          </button>
        ))}
      </div>
      <div className="find__screen" aria-hidden="true">
        <SearchField typing>{query.slice(0, typed)}</SearchField>
        <div className={`find__hits${done ? " find__hits--in" : ""}`}>
          {hits.map((save) => (
            <div key={save.cover} className="find__hit">
              <Cover save={save} />
              <b>{save.title}</b>
              <SourceLine save={save} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---- folders ---- */

function FolderDemo() {
  const [byPlatform, setByPlatform] = useState(false);
  const folders = byPlatform ? PLATFORMS : [CATEGORIES[0], CATEGORIES[1], CATEGORIES[2], CATEGORIES[5]];
  return (
    <div className="folders">
      <div className="modes">
        <button type="button" aria-pressed={!byPlatform} onClick={() => setByPlatform(false)}>
          <Icon name="albums" size={16} /> Categories
        </button>
        <button type="button" aria-pressed={byPlatform} onClick={() => setByPlatform(true)}>
          <Icon name="website" size={16} /> Platforms
        </button>
      </div>
      <div className="pockets" key={String(byPlatform)}>
        {folders.map((folder) => (
          <Pocket key={folder.name} folder={folder} />
        ))}
      </div>
    </div>
  );
}

/* ---- canvas ---- */

const CELL_W = 214;
const CELL_H = 226;
const COLUMNS = 5;
const ROWS = 3;
const LEANS = [-5, 4, -2, 6, -6, 3, 5, -4, 2, -3, 6, -5, 4, -6, 3];

/** Where a print lies, given how far the board has been moved. */
function lay(i: number, x: number, y: number) {
  const wrap = (n: number, size: number) => ((n % size) + size) % size;
  const column = i % COLUMNS;
  const row = Math.floor(i / COLUMNS);
  const left = wrap(column * CELL_W + (row % 2) * 70 + x, COLUMNS * CELL_W) - 180;
  const top = wrap(row * CELL_H + (column % 2) * 46 + y, ROWS * CELL_H) - 214;
  return `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0) rotate(${LEANS[i]}deg)`;
}
const START = { x: 40, y: 30 };

/** Every sample save and three notes: one full board, which then repeats for ever. */
const BOARD: (Save | string)[] = [
  SAVES.cabin, SAVES.type, SAVES.pasta, "Gift ideas for Mum: the blue teapot, a rosemary plant", SAVES.camera,
  SAVES.lighthouse, SAVES.plants, SAVES.watch, SAVES.coast, SAVES.ramen,
  "Cabin wifi: ask Sam", SAVES.code, SAVES.desk, SAVES.bread, "Read next: the one about tides",
];

function CanvasDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useOnScreen(ref);
  const camera = useRef({ ...START, vx: -0.24, vy: -0.07, held: false });

  useEffect(() => {
    const board = ref.current;
    if (!board || !seen) return;
    const still = wantsStillness();
    const prints = [...board.children] as HTMLElement[];
    let raf = 0;
    let last = performance.now();
    const draw = (now: number) => {
      const cam = camera.current;
      // speeds are per 60th of a second, whatever the screen's own rate
      const ticks = Math.min(4, Math.max(0, now - last) * 0.06);
      last = now;
      if (!cam.held) {
        cam.x += cam.vx * ticks;
        cam.y += cam.vy * ticks;
        // a fling slows down to a slow drift, or to a stop
        const settle = 1 - 0.965 ** ticks;
        cam.vx += ((still ? 0 : -0.24) - cam.vx) * settle;
        cam.vy += ((still ? 0 : -0.07) - cam.vy) * settle;
      }
      prints.forEach((print, i) => {
        print.style.transform = lay(i, cam.x, cam.y);
      });
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [seen]);

  const last = useRef({ x: 0, y: 0 });
  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = { x: event.clientX, y: event.clientY };
    Object.assign(camera.current, { held: true, vx: 0, vy: 0 });
  };
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const cam = camera.current;
    if (!cam.held) return;
    cam.vx = event.clientX - last.current.x;
    cam.vy = event.clientY - last.current.y;
    cam.x += cam.vx;
    cam.y += cam.vy;
    last.current = { x: event.clientX, y: event.clientY };
  };
  const onUp = () => {
    const cam = camera.current;
    const brake = Math.min(1, 38 / Math.max(1, Math.hypot(cam.vx, cam.vy)));
    Object.assign(cam, { held: false, vx: cam.vx * brake, vy: cam.vy * brake });
  };

  return (
    <div className="board" aria-hidden="true" ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {BOARD.map((entry, i) =>
        typeof entry === "string" ? (
          <div className="print print--note" key={entry} style={{ transform: lay(i, START.x, START.y) }}>
            <p>{entry}</p>
            <span>Note</span>
          </div>
        ) : (
          <div className="print" key={entry.cover} style={{ transform: lay(i, START.x, START.y) }}>
            <Cover save={entry} />
            <span>{entry.title}</span>
          </div>
        )
      )}
    </div>
  );
}

/* ---- spoken words ---- */

const WAVE = Array.from({ length: 44 }, (_, i) => Math.round(18 + 34 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37)) + 40 * Math.abs(Math.sin(i * 2.3)) ** 3));

function VoiceDemo() {
  return (
    <div className="voice" aria-hidden="true">
      <div className="voice__wave">
        {WAVE.map((height, i) => (
          <i key={i} style={{ height: `${height}%`, animationDelay: `${(i % 7) * -0.23}s` }} />
        ))}
      </div>
      <p>
        “…and before you drain it, <mark>save the pasta water</mark>. That&apos;s the whole sauce, right there…”
      </p>
    </div>
  );
}

/* ---- saving from another app ---- */

const QUICK_TIMES = [1300, 3000] as const;

function QuickDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useSteps(ref, QUICK_TIMES);
  return (
    <div className="quick" data-step={step} ref={ref} aria-hidden="true">
      <Cover save={SAVES.camera} />
      <span className="quick__share">
        <Icon name="share" size={24} />
      </span>
      <span className="toast">
        <img src="/icon.svg" alt="" />
        Saved to Moonstash
      </span>
    </div>
  );
}

/* ---- no signal ---- */

function OfflineDemo() {
  const [flying, setFlying] = useState(true);
  return (
    <div className="offline">
      <button type="button" role="switch" aria-checked={flying} onClick={() => setFlying(!flying)}>
        <Icon name="airplane" size={20} />
        Airplane mode
        <i />
      </button>
      <div aria-hidden="true">
        {[SAVES.cabin, SAVES.coast].map((save) => (
          <Row key={save.cover} save={save}>
            <span className={`offline__state${flying ? "" : " offline__state--done"}`}>
              {flying ? "Saved on this phone" : <><Icon name="check" size={14} /> In your account too</>}
            </span>
          </Row>
        ))}
      </div>
    </div>
  );
}

/* ---- the grid ---- */

export function Bento() {
  const grid = useRef<HTMLDivElement>(null);

  // the light on each tile's edge follows the pointer, like the one on the button
  const onPointer = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || !grid.current) return;
    for (const tile of grid.current.children as HTMLCollectionOf<HTMLElement>) {
      const box = tile.getBoundingClientRect();
      tile.style.setProperty("--x", `${event.clientX - box.left}px`);
      tile.style.setProperty("--y", `${event.clientY - box.top}px`);
    }
  };

  return (
    <div className="bento" ref={grid} onPointerMove={onPointer}>
      <Tile
        name="search"
        title="Search the way you remember it"
        text="Half-remember something? Describe it. Search looks at what a save is about, what its picture shows and what was said in it, not only at its title."
      >
        <SearchDemo />
      </Tile>

      <Tile
        name="folders"
        title="Folders that fill themselves"
        text="Every save lands in a folder that fits. Move one, and it learns how you sort."
      >
        <FolderDemo />
      </Tile>

      <Tile
        name="canvas"
        title="One endless table"
        text="Spread everything out and wander. Drag it, pinch it, or type to light up the matches."
      >
        <CanvasDemo />
      </Tile>

      <Tile name="summary" title="The gist, up front" text="A short summary and a few topics, so you know why you kept it.">
        <div className="gist" aria-hidden="true">
          <div className="gist__cover">
            <Cover save={SAVES.ramen} />
          </div>
          <b>{SAVES.ramen.title}</b>
          <SourceLine save={SAVES.ramen} />
          <p>Crisp the miso in butter first, then add stock, noodles and a soft egg. The base freezes well.</p>
          <div className="gist__topics">
            <span>
              Cooking <Icon name="down" size={12} />
            </span>
            #ramen #miso
          </div>
        </div>
      </Tile>

      <Tile name="voice" title="It listens to the video" text="Words spoken in TikToks, reels and Facebook videos become text you can search.">
        <VoiceDemo />
      </Tile>

      <Tile name="quick" title="Saved before you look up" text="Share, and carry on scrolling. It works in the background, then closes itself to spare your battery.">
        <QuickDemo />
      </Tile>

      <Tile name="offline" title="No signal, no problem" text="Saves land on your phone first and reach your account when you're back online.">
        <OfflineDemo />
      </Tile>

      <Tile name="private" title="Your own library" text="Sign in with Google. Everyone gets a library of their own, and you only ever see yours.">
        <div className="own" aria-hidden="true">
          <Pocket folder={{ name: "Someone else", count: 0, saves: [SAVES.watch] }} />
          <Pocket folder={{ name: "You", count: 125, icon: "google", saves: [SAVES.plants, SAVES.type, SAVES.coast] }} />
          <Pocket folder={{ name: "Someone else", count: 0, saves: [SAVES.bread] }} />
        </div>
      </Tile>

      <Tile name="again" title="Old saves come back" text="A few forgotten ones turn up on your home screen.">
        <div className="again" aria-hidden="true">
          <Row save={{ ...SAVES.cabin, when: "5 months ago" }} />
          <Row save={{ ...SAVES.lighthouse, when: "last spring" }} />
        </div>
      </Tile>

      <Tile name="once" title="Same link, kept once" text="However often you share it.">
        <div className="once" aria-hidden="true">
          <span>youtu.be/miso-ramen?si=8f2</span>
          <span>m.youtube.com/watch?v=miso-ramen</span>
          <b>Already in your library</b>
        </div>
      </Tile>
    </div>
  );
}
