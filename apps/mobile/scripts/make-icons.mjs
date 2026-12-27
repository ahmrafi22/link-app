// Generates the Link Vault icon set from an inline SVG.
// Usage: npm run icons  (requires the sharp devDependency)
import sharp from "sharp";

// Feather "link" glyph (MIT): https://feathericons.com/icon/link
const LINK_PATHS = [
  "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
  "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
];

function glyph(size, stroke, color = "#FFFFFF") {
  // glyph is drawn in a 24x24 box, scaled up to `size` px
  const scale = size / 24;
  const paths = LINK_PATHS.map(
    (d) =>
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
  ).join("");
  return `<g transform="scale(${scale})">${paths}</g>`;
}

const APP_ICON = 1024;
const appIconSvg = `<svg width="${APP_ICON}" height="${APP_ICON}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4F46E5"/>
      <stop offset="1" stop-color="#312E81"/>
    </linearGradient>
  </defs>
  <rect width="${APP_ICON}" height="${APP_ICON}" fill="url(#bg)"/>
  <g transform="translate(${(APP_ICON - 528) / 2}, ${(APP_ICON - 528) / 2})">
    ${glyph(528, 2.1)}
  </g>
</svg>`;

// Android adaptive foreground: 1024 canvas, glyph well inside the 66% safe zone
const ADAPTIVE = 1024;
const adaptiveSvg = `<svg width="${ADAPTIVE}" height="${ADAPTIVE}" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(${(ADAPTIVE - 440) / 2}, ${(ADAPTIVE - 440) / 2})">
    ${glyph(440, 2.1)}
  </g>
</svg>`;

const SPLASH = 512;
const splashSvg = `<svg width="${SPLASH}" height="${SPLASH}" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(${(SPLASH - 264) / 2}, ${(SPLASH - 264) / 2})">
    ${glyph(264, 2.1)}
  </g>
</svg>`;

// In-app logo: the app icon with a larger glyph, because it is shown at ~40px
const LOGO = 192;
const logoSvg = `<svg width="${LOGO}" height="${LOGO}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4F46E5"/>
      <stop offset="1" stop-color="#312E81"/>
    </linearGradient>
  </defs>
  <rect width="${LOGO}" height="${LOGO}" fill="url(#bg)"/>
  <g transform="translate(${(LOGO - 124) / 2}, ${(LOGO - 124) / 2})">
    ${glyph(124, 2.3)}
  </g>
</svg>`;

// Soft light behind the home screen: glass needs something to sit on
const ambientSvg = (color, top, low) => `<svg width="390" height="844" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="a"><stop offset="0" stop-color="${color}" stop-opacity="${top}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>
    <radialGradient id="b"><stop offset="0" stop-color="${color}" stop-opacity="${low}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse cx="350" cy="40" rx="330" ry="300" fill="url(#a)"/>
  <ellipse cx="20" cy="600" rx="320" ry="340" fill="url(#b)"/>
</svg>`;

const out = "assets/images";
await sharp(Buffer.from(appIconSvg)).png().toFile(`${out}/icon.png`);
await sharp(Buffer.from(appIconSvg)).resize(48).png().toFile(`${out}/favicon.png`);
await sharp(Buffer.from(adaptiveSvg)).png().toFile(`${out}/android-icon-foreground.png`);
await sharp(Buffer.from(adaptiveSvg)).png().toFile(`${out}/android-icon-monochrome.png`);
await sharp(Buffer.from(splashSvg)).png().toFile(`${out}/splash-icon.png`);
await sharp(Buffer.from(logoSvg)).png().toFile(`${out}/logo.png`);
await sharp(Buffer.from(ambientSvg("#6C63F0", 0.3, 0.2))).png().toFile(`${out}/ambient-light.png`);
await sharp(Buffer.from(ambientSvg("#5B50E6", 0.34, 0.22))).png().toFile(`${out}/ambient-dark.png`);
console.log("icons generated in", out);
