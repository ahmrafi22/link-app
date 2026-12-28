/* The night the page opens and closes with: stars, a moon, banks of cloud. */

type Puff = [x: number, y: number, r: number];

/** Three banks, from the horizon to right in front of us; below its floor a bank is solid. */
const BANKS: Record<"far" | "mid" | "near", { height: number; floor: number; puffs: Puff[] }> = {
  far: {
    height: 330,
    floor: 165,
    puffs: [[20, 170, 74], [130, 142, 58], [228, 176, 66], [330, 140, 80], [446, 172, 62], [560, 150, 74], [668, 176, 58], [770, 132, 84], [890, 166, 66], [1000, 138, 72], [1110, 172, 60], [1210, 134, 82], [1330, 164, 66], [1430, 140, 78]],
  },
  mid: {
    height: 300,
    floor: 172,
    puffs: [[0, 130, 92], [140, 176, 78], [268, 142, 88], [410, 186, 72], [536, 160, 92], [680, 192, 70], [806, 158, 84], [936, 190, 74], [1064, 150, 96], [1210, 184, 80], [1330, 140, 90], [1450, 172, 84]],
  },
  near: {
    height: 260,
    floor: 156,
    puffs: [[-20, 170, 120], [160, 196, 104], [330, 214, 96], [500, 190, 112], [690, 218, 100], [860, 196, 108], [1040, 214, 98], [1200, 180, 116], [1390, 200, 112], [1480, 170, 90]],
  },
};

export function Clouds({ bank }: { bank: keyof typeof BANKS }) {
  const { height, floor, puffs } = BANKS[bank];
  return (
    <svg className={`clouds clouds--${bank}`} viewBox={`0 0 1440 ${height}`} preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <linearGradient id={`cloud-${bank}`} gradientUnits="userSpaceOnUse" x1="0" y1={height * 0.18} x2="0" y2={floor + 14}>
        <stop className="cloud-lit" />
        <stop className="cloud-shade" offset="1" />
      </linearGradient>
      <g fill={`url(#cloud-${bank})`}>
        <path d={`M0 ${floor}h1440v${height}H0z`} />
        {puffs.map(([x, y, r]) => (
          <circle key={x} cx={x} cy={y} r={r} />
        ))}
      </g>
    </svg>
  );
}

/** The visible part of a disc of radius 100 lit from the right: 0 is new, 1 is full. */
function litShape(phase: number) {
  const bulge = 100 * Math.abs(1 - 2 * phase);
  return `M0-100A100 100 0 0 1 0 100A${bulge} 100 0 0 ${phase < 0.5 ? 0 : 1} 0-100Z`;
}

const CRATERS: Puff[] = [[34, -46, 17], [58, 2, 11], [22, 34, 24], [-34, -30, 21], [-52, 30, 13], [-8, 70, 12], [-14, -72, 9], [66, 40, 8], [2, -10, 8]];

/** `id` keeps the shapes of two moons on one page apart. */
export function Moon({ id, phase = 1 }: { id: string; phase?: number }) {
  return (
    <svg className="moon" viewBox="-100 -100 200 200" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}-lit`} cx=".62" cy=".3" r=".85">
          <stop stopColor="#fffdf7" />
          <stop offset=".55" stopColor="#f3e9ff" />
          <stop offset="1" stopColor="#c3b1f4" />
        </radialGradient>
        <clipPath id={`${id}-clip`}>
          <path d={litShape(phase)} />
        </clipPath>
      </defs>
      {phase < 1 ? <circle r="99.5" className="moon__dark" /> : null}
      <g clipPath={`url(#${id}-clip)`}>
        <circle r="100" fill={`url(#${id}-lit)`} />
        {CRATERS.map(([x, y, r]) => (
          <g key={`${x} ${y}`}>
            <circle cx={x} cy={y} r={r} fill="#b9a5ee" opacity=".42" />
            <circle cx={x - r * 0.1} cy={y + r * 0.14} r={r * 0.84} fill="#f4ecff" opacity=".55" />
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Scattered by the golden angle: even, but with no pattern to see. */
const STARS = Array.from({ length: 74 }, (_, i) => ({
  x: +(((i * 0.61803398875) % 1) * 1440).toFixed(1),
  y: +(((i * 0.7548776662) % 1) ** 1.25 * 560).toFixed(1),
  r: +(0.6 + ((i * 7) % 10) / 9).toFixed(2),
}));

/** `words` is where the text is (left, right, top, bottom): a star there could pass for a full stop. */
export function Stars({ words: [left, right, top, bottom] }: { words: [number, number, number, number] }) {
  const clear = STARS.filter(({ x, y }) => x < left || x > right || y < top || y > bottom);
  return (
    <svg className="stars" viewBox="0 0 1440 600" preserveAspectRatio="xMidYMin slice" fill="#fff" aria-hidden="true">
      {clear.map(({ x, y, r }) => (
        <circle key={x} cx={x} cy={y} r={r} opacity={+(0.3 + r / 3.2).toFixed(2)} />
      ))}
    </svg>
  );
}
