import type { CSSProperties } from "react";

import { Icon } from "./icons";
import type { Folder, Save } from "./saves";

/*
 * Pieces of the app, redrawn for the page from its own measurements
 * (apps/mobile/src/components). Sizes are the app's; colors come from app-ui.css.
 */

/** Only decoration: every demo has its text beside it. */
export function Cover({ save, className = "" }: { save: Save; className?: string }) {
  return <img className={`cover ${className}`} src={save.cover} alt="" loading="lazy" decoding="async" draggable={false} />;
}

export function SourceLine({ save }: { save: Save }) {
  return (
    <span className="source">
      <Icon name={save.from} size={12} />
      {save.source} · {save.when}
    </span>
  );
}

/** How far each photo leans, and where it sits, by how many there are. */
const FANS: Record<number, [x: number, y: number, lean: number][]> = {
  1: [[0, 18, -3]],
  2: [[15, 24, 8], [-13, 19, -6]],
  3: [[19, 28, 10], [-19, 28, -10], [0, 16, -1]],
};

/** A folder: a tabbed back, the newest saves standing in it, a frosted pane in front. */
export function Pocket({ folder, fresh = false }: { folder: Folder; fresh?: boolean }) {
  const photos = folder.saves.slice(0, 3).reverse();
  return (
    <div className={`pocket${fresh ? " pocket--fresh" : ""}`}>
      <span className="pocket__tab" />
      <span className="pocket__back" />
      {photos.map((save, i) => {
        const [x, y, lean] = FANS[photos.length][i];
        const place = { left: `${23 + x}%`, top: y, "--lean": `${lean}deg`, "--fan": x / 19 } as CSSProperties;
        return (
          <span key={save.cover} className="pocket__photo" style={place}>
            <Cover save={save} />
          </span>
        );
      })}
      <span className="pocket__pane">
        <img className="pocket__frost" src={folder.saves[0].cover} alt="" loading="lazy" decoding="async" />
        <span className="pocket__glass">
          <span className="pocket__name">
            {folder.icon ? <Icon name={folder.icon} size={15} /> : null}
            {folder.name}
          </span>
          <span className="pocket__count">{folder.count} saves</span>
        </span>
      </span>
    </div>
  );
}

export function SearchField({ children, typing = false }: { children: string; typing?: boolean }) {
  return (
    <span className={`field${typing ? " field--typing" : ""}`}>
      <Icon name="search" size={18} />
      <span className="field__text">{children}</span>
    </span>
  );
}
