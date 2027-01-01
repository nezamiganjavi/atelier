import type { LoomTheme, Smear } from "../../loomthemes";
import open from "./open.webp";
import canvasLight from "./canvas-light.webp";
import canvasDark from "./canvas-dark.webp";
import lines from "./lines.webp";
import tileLight from "./tile-light.webp";
import tileDark from "./tile-dark.webp";
import smearLeft1 from "./smear-left-1.webp";
import smearLeft2 from "./smear-left-2.webp";
import smearLeft3 from "./smear-left-3.webp";
import smearLeft4 from "./smear-left-4.webp";
import smearRight1 from "./smear-right-1.webp";
import smearRight2 from "./smear-right-2.webp";
import smearRight3 from "./smear-right-3.webp";
import smearRight4 from "./smear-right-4.webp";
import titles1 from "./titles-1.webp";
import titles2 from "./titles-2.webp";
import titles3 from "./titles-3.webp";
import titles4 from "./titles-4.webp";

/** The Poplars on the Epte, and paint of its colours on a primed canvas. Drawn in the project's folder loom-themes/lalka. */
// A piece that no edge cuts lies well in either margin; the more there are for one, the longer before one comes back.
const paint: Record<string, Smear> = {
	smearLeft1: { src: smearLeft1, width: 250, height: 120, paint: [33, 26, 250, 79], side: "any", edge: false },
	smearLeft2: { src: smearLeft2, width: 310, height: 190, paint: [0, 34, 305, 124], side: "left", edge: true },
	smearLeft3: { src: smearLeft3, width: 200, height: 140, paint: [44, 18, 178, 129], side: "any", edge: false },
	smearLeft4: { src: smearLeft4, width: 340, height: 150, paint: [25, 40, 288, 116], side: "any", edge: false },
	smearRight1: { src: smearRight1, width: 300, height: 170, paint: [27, 37, 300, 139], side: "right", edge: true },
	smearRight2: { src: smearRight2, width: 210, height: 120, paint: [37, 12, 156, 81], side: "any", edge: false },
	smearRight3: { src: smearRight3, width: 200, height: 150, paint: [54, 27, 200, 107], side: "right", edge: true },
	smearRight4: { src: smearRight4, width: 300, height: 120, paint: [12, 29, 300, 86], side: "any", edge: false },
	titles1: { src: titles1, width: 660, height: 360, paint: [225, 90, 660, 302], side: "any", edge: true },
	titles2: { src: titles2, width: 560, height: 230, paint: [144, 64, 560, 164], side: "right", edge: true },
	titles3: { src: titles3, width: 260, height: 150, paint: [10, 16, 260, 108], side: "right", edge: true },
	titles4: { src: titles4, width: 220, height: 110, paint: [25, 28, 175, 76], side: "any", edge: false },
};

const theme: LoomTheme = {
	id: "lalka",
	name: "A Portrait of Lalka by Milād",
	by: "Poplars on the Epte, Monet",
	tile: { light: tileLight, dark: tileDark },
	open,
	ground: { light: canvasLight, dark: canvasDark },
	smears: [paint.smearLeft1, paint.smearLeft2, paint.smearLeft3, paint.smearLeft4, paint.smearRight1, paint.smearRight2, paint.smearRight3, paint.smearRight4, paint.titles2, paint.titles3, paint.titles4],
	loose: [paint.titles4, paint.titles3, paint.titles2, paint.smearLeft3, paint.smearRight1, paint.smearLeft4, paint.smearRight3, paint.smearRight4],
	foot: paint.titles1,
	lines: { src: lines, colors: ["coral", "peach", "sand", "mint", "sage", "fog", "storm", "dusk", "blossom", "clay", "chalk"], shapes: 4 },
};
export default theme;
