import type { LoomTheme } from "../../loomthemes";
import open from "./open.webp";
import edge from "./open-edge.webp";
import groundLight from "./ground-light.webp";
import groundDark from "./ground-dark.webp";
import tileLight from "./tile-light.webp";
import tileDark from "./tile-dark.webp";
import left1 from "./smear-left-1.webp";
import right1 from "./smear-right-1.webp";
import right2 from "./smear-right-2.webp";
import loose1 from "./loose-1.webp";
import loose2 from "./loose-2.webp";
import stroke1 from "./stroke-1.webp";

const theme: LoomTheme = {
	id: "lalka",
	name: "A Portrait of Lalka",
	by: "Poplars on the Epte, Monet",
	tile: { light: tileLight, dark: tileDark },
	open: { light: open, edge, ratio: 1.6 },
	ground: { light: groundLight, dark: groundDark, size: 128 },
	smears: [
		{ light: left1, width: 200, height: 70, side: "left", edge: 20 },
		{ light: right1, width: 260, height: 90, side: "right", edge: -30 },
		{ light: right2, width: 120, height: 150, side: "right", edge: 60 },
	],
	loose: [
		{ light: loose1, width: 260, height: 90, side: "any", edge: -30 },
		{ light: loose2, width: 180, height: 110, side: "any", edge: 40 },
	],
	strokes: { sand: [stroke1], sage: [stroke1] },
};
export default theme;
