// Generates the Moonstash icon set from the drawings in assets/icon.
// Usage: npm run icons  (requires the sharp devDependency)
import { readFileSync } from "node:fs";

import sharp from "sharp";

const drawing = readFileSync("assets/icon/moonstash.svg", "utf8");
const oneColor = readFileSync("assets/icon/moonstash-one-color.svg", "utf8");

/** The drawing without its `background` or its `mark`. */
function without(id) {
  const group = new RegExp(`\\n  <g id="${id}"[\\s\\S]*?\\n  </g>`);
  if (!group.test(drawing)) throw new Error(`moonstash.svg has no <g id="${id}">`);
  return drawing.replace(group, "");
}

/** The folder is 580 of the 1024 units wide; draw it `scale` times that. */
const folderAt = (svg, scale) => svg.replace(/scale\(1\.16\)/, `scale(${scale})`);

const viewing = (svg, x, y, size) =>
  svg.replace('viewBox="0 0 1024 1024"', `viewBox="${x} ${y} ${size} ${size}"`);

// Android shows the middle two thirds of an adaptive icon, cut to any shape: a
// circle on some phones. The folder has to fit in that, the background spill out.
const adaptiveFolder = folderAt(without("background"), 0.83);
const adaptiveBackground = viewing(without("mark"), -256, -256, 1536).replaceAll(
  '<rect width="1024" height="1024" fill="url(',
  '<rect x="-256" y="-256" width="1536" height="1536" fill="url('
);
const adaptiveOneColor = viewing(oneColor, -157, -157, 1338);

// The folder alone, edge to edge, on the splash color
const splash = viewing(folderAt(without("background"), 1), 200, 200, 624);

// In the header it is about 40px: less background, more folder
const small = folderAt(drawing, 1.36);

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
const png = (svg, size) =>
  sharp(Buffer.from(svg), { density: (72 * size) / 1024 + 72 }).resize(size, size).png();
await png(drawing, 1024).toFile(`${out}/icon.png`);
await png(small, 48).toFile(`${out}/favicon.png`);
await png(adaptiveFolder, 1024).toFile(`${out}/android-icon-foreground.png`);
await png(adaptiveBackground, 1024).toFile(`${out}/android-icon-background.png`);
await png(adaptiveOneColor, 1024).toFile(`${out}/android-icon-monochrome.png`);
await png(splash, 512).toFile(`${out}/splash-icon.png`);
await png(small, 192).toFile(`${out}/logo.png`);
await sharp(readFileSync("assets/icon/google-g.svg"), { density: 192 }).resize(96, 96).png().toFile(`${out}/google.png`);
await sharp(Buffer.from(ambientSvg("#6C63F0", 0.3, 0.2))).png().toFile(`${out}/ambient-light.png`);
await sharp(Buffer.from(ambientSvg("#5B50E6", 0.34, 0.22))).png().toFile(`${out}/ambient-dark.png`);
console.log("icons generated in", out);
