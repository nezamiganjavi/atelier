// The looks a Loom can have, one for each story. The colours of a theme are in styles.css, under [data-story="…"];
// its pictures are built into main.js. To add one: a folder in src/themes with an index.ts like Lalka's, and a line in src/themes/index.ts.
import { Text } from "@codemirror/state";
import { LineEdit } from "./loommodel";

/** A piece of paint that lies on the page beside the paper, sizes in pixels as they are meant to be seen. */
export interface Smear {
	light: string;
	/** Another picture for dark mode, where the light one won't do. */
	dark?: string;
	width: number;
	height: number;
	/** Which margin it was painted for, or either. */
	side: "left" | "right" | "any";
	/** How far from the window's edge: below zero, and it runs out over it. */
	edge: number;
}
export interface LoomTheme {
	/** What the note says: never change it. */
	id: string;
	name: string;
	/** What the picture is. */
	by: string;
	tile: { light: string; dark: string };
	/** The picture behind the first page, as wide as the window, and the shape its lower edge has. */
	open?: { light: string; dark?: string; edge?: string; ratio: number };
	/** The page itself, a small piece that repeats. */
	ground?: { light: string; dark: string; size: number };
	/** Beside the paper, and beside the cards of Titles. */
	smears: Smear[];
	loose: Smear[];
	/** The strokes a coloured note has on the timeline, a few of each to take turns. */
	strokes: Record<string, string[]>;
}

/** The property of a note that says which theme its Loom has. */
export const THEME_KEY = "loom-theme";
const THEME_LINE = new RegExp(`^${THEME_KEY}[ \\t]*:[ \\t]*["']?([^"'#]*?)["']?[ \\t]*(?:#.*)?$`);

/** Where the properties end: the line of the closing "---", or 0 if there are none. */
function properties(doc: Text): number {
	if (!/^---[ \t]*$/.test(doc.line(1).text)) return 0;
	for (let i = 2; i <= doc.lines; i++) if (/^---[ \t]*$/.test(doc.line(i).text)) return i;
	return 0;
}
/** What the note says its theme is, known or not; "" is the look every Loom has. */
export function themeIn(doc: Text): string {
	for (let i = properties(doc) - 1; i > 1; i--) {
		const m = THEME_LINE.exec(doc.line(i).text);
		if (m) return m[1];
	}
	return "";
}
/** The change that gives a note a theme, or takes it away. */
export function themeEdit(doc: Text, id: string): LineEdit[] {
	const end = properties(doc);
	for (let i = 2; i < end; i++) if (THEME_LINE.test(doc.line(i).text)) return themeIn(doc) === id ? [] : [{ at: i - 1, del: 1, ins: id ? [`${THEME_KEY}: ${id}`] : [] }];
	if (!id) return [];
	return end ? [{ at: end - 1, del: 0, ins: [`${THEME_KEY}: ${id}`] }] : [{ at: 0, del: 0, ins: ["---", `${THEME_KEY}: ${id}`, "---"] }];
}

/** The pictures as short addresses: a style that holds a whole picture is slow to work out. */
const short = new Map<string, string>();
export function address(data: string): string {
	let url = short.get(data);
	if (!url) {
		const [, type, body] = /^data:([^;,]+);base64,(.*)$/s.exec(data) ?? [];
		if (!body) return data;
		const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
		short.set(data, (url = URL.createObjectURL(new Blob([bytes], { type }))));
	}
	return url;
}
export function forgetAddresses(): void {
	short.forEach((u) => URL.revokeObjectURL(u));
	short.clear();
}
/** Always the same number from 0 to 1 for the same place, so that paint stays where it is. */
export function chance(...at: number[]): number {
	let n = 2166136261;
	for (const x of at) for (let k = 0, v = x + 1013; k < 3; k++, v >>>= 8) n = Math.imul(n ^ (v & 255), 16777619);
	n = Math.imul(n ^ (n >>> 15), 2246822507);
	n = Math.imul(n ^ (n >>> 13), 3266489909);
	return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
