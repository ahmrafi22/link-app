import type { ReactNode } from "react";

import { MARKS, type IconName } from "./icons";

/** Each place's own color. The ones left out are black, or white on a dark ground, by their own rules. */
const COLORS: Partial<Record<IconName, string>> = {
  youtube: "#ff0000",
  facebook: "#0866ff",
  reddit: "#ff4500",
  pinterest: "#e60023",
  linkedin: "#0a66c2",
  // not brands: the blue and the orange of our own icon
  website: "#1d8bff",
  note: "#ff8a1f",
};

/** What shows through the holes in a mark: white, whatever it lies on. */
const BACKS: Partial<Record<IconName, ReactNode>> = {
  youtube: <path d="M190 130h180v250H190z" fill="#fff" />,
  facebook: <circle cx="256" cy="256" r="212" fill="#fff" />,
  pinterest: <circle cx="256" cy="256" r="212" fill="#fff" />,
  linkedin: <rect x="60" y="60" width="392" height="392" fill="#fff" />,
};

/** Reddit's filled mark, from Simple Icons (CC0). Ionicons only has an outline. */
const REDDIT =
  "M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z";

function Shapes({ name }: { name: IconName }) {
  const shapes = MARKS[name][1];
  if (name === "instagram") {
    return (
      <>
        <radialGradient id="instagram-colors" gradientUnits="userSpaceOnUse" cx="150" cy="510" r="520">
          <stop offset=".05" stopColor="#ffd350" />
          <stop offset=".3" stopColor="#ff7a2f" />
          <stop offset=".52" stopColor="#ee2f6b" />
          <stop offset=".74" stopColor="#c22bb0" />
          <stop offset="1" stopColor="#6a3fe8" />
        </radialGradient>
        <g fill="url(#instagram-colors)">{shapes}</g>
      </>
    );
  }
  if (name === "tiktok") {
    return (
      <>
        <g fill="#25f4ee" transform="translate(-15 -13)">
          {shapes}
        </g>
        <g fill="#fe2c55" transform="translate(15 13)">
          {shapes}
        </g>
        {shapes}
      </>
    );
  }
  if (name === "reddit") {
    return (
      <>
        <circle cx="12" cy="12" r="11" fill="#fff" />
        <path d={REDDIT} />
      </>
    );
  }
  return (
    <>
      {BACKS[name]}
      {shapes}
    </>
  );
}

/** A place's mark in its original colors. */
export function Logo({ name, size }: { name: IconName; size: number }) {
  const side = name === "reddit" ? 24 : MARKS[name][0];
  return (
    <svg width={size} height={size} viewBox={`0 0 ${side} ${side}`} fill="currentColor" color={COLORS[name]} aria-hidden="true">
      <Shapes name={name} />
    </svg>
  );
}
