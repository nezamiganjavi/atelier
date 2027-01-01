// The looks a Loom can have, one for each story. The colours of a theme are in styles.css, under [data-story="…"];
// its pictures are built into main.js. To add one: a folder in src/themes with an index.ts like Lalka's, and a line in src/themes/index.ts.
import { Text } from "@codemirror/state";
import { LineEdit } from "./loommodel";

/** A piece of paint that lies on the page beside the paper, sizes in pixels as they are meant to be seen. */
export interface Smear {
	src: string;
	width: number;
	height: number;
	/** The part of the picture that has paint in it: left, top, right, bottom. */
	paint: [number, number, number, number];
	/** Which margin it was painted for, or either. */
	side: "left" | "right" | "any";
	/** Cut by the window's edge, so that is where it has to lie. */
	edge: boolean;
}
export interface LoomTheme {
	/** What the note says: never change it. */
	id: string;
	name: string;
	/** What the picture is. */
	by: string;
	tile: { light: string; dark: string };
	/** The picture behind the first page. How it lies there, and how it is dimmed in the dark, is said in styles.css. */
	open?: string;
	/** The page itself, a piece of 512 pixels that repeats. */
	ground?: { light: string; dark: string };
	/** Beside the paper, and beside the cards of Titles; and one big one for the foot of Titles. */
	smears: Smear[];
	loose: Smear[];
	foot?: Smear;
	/** The strokes a coloured note has on the timeline: one picture with a row for each colour, and some shapes side by side. */
	lines?: { src: string; colors: string[]; shapes: number };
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

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Laid { smear: Smear; left: number; top: number; scale: number }
/** What is kept free round titles, comments, cards and the paper. */
const CALM = 22;
const wide = (s: Smear) => s.paint[2] - s.paint[0], high = (s: Smear) => s.paint[3] - s.paint[1];
const laid = (smear: Smear, x: number, y: number, scale = 1): Laid => ({ smear, left: Math.round(x - smear.paint[0] * scale), top: Math.round(y - smear.paint[1] * scale), scale });
export const paintOf = ({ smear: { paint: p }, left, top, scale: k }: Laid): Box => ({ left: left + p[0] * k, top: top + p[1] * k, right: left + p[2] * k, bottom: top + p[3] * k });
export const touches = (a: Box, b: Box, calm = CALM): boolean => a.left < b.right + calm && a.right > b.left - calm && a.top < b.bottom + calm && a.bottom > b.top - calm;

/** How a piece lies across a margin. Room: from the window's edge to the paper. */
export function across(s: Smear, right: boolean, room: number, width: number, lean: number): { x: number; scale: number } | null {
	const scale = room < 240 ? 0.7 : 1, w = wide(s) * scale;
	if (w * (s.edge ? 0.6 : 1) + 2 * CALM > room) return null;
	if (s.edge) return { x: right ? Math.max(width - w, width - room + CALM) : Math.min(0, room - CALM - w), scale };
	return { x: (right ? width - room : 0) + CALM + Math.max(0, room - w - 2 * CALM) * lean, scale };
}
/** The same piece never lies twice within this: three screens or so. And no two pieces at all within the second. */
export const AGAIN = 3000, APART = 500;
export interface Lain { smear: Smear; y: number }
/** The pieces that lie too near this height to be used there again. Null: something lies so near that there should be nothing here. */
export const tooNear = (lain: Lain[], y: number, apart = APART): Smear[] | null => (lain.some((l) => Math.abs(l.y - y) < apart) ? null : lain.filter((l) => Math.abs(l.y - y) < AGAIN).map((l) => l.smear));
/** Find a piece for one margin, at a height or a little below it, clear of what stands there. */
export function lay(all: Smear[], right: boolean, room: number, width: number, y: number, end: number, taken: Box[], not: Smear[], ...at: number[]): Laid | null {
	const list = all.filter((s) => s.side !== (right ? "left" : "right") && across(s, right, room, width, 0) && !not.includes(s));
	const from = Math.floor(chance(...at, 1) * list.length), lean = chance(...at, 2);
	for (let step = 0; step < 6; step++)
		for (let k = 0; k < list.length; k++) {
			const s = list[(from + k) % list.length], a = across(s, right, room, width, lean)!, got = laid(s, a.x, y + step * 70, a.scale), box = paintOf(got);
			if (box.bottom < end && !taken.some((t) => touches(box, t))) return got;
		}
	return null;
}
/** Titles: end is the right of a scene's last card, top and bottom are that card's. Paint in the room after a scene's last card, for half of the scenes at most, and a big patch once, at the foot. */
export function layRows(theme: Pick<LoomTheme, "loose" | "foot">, width: number, rows: { top: number; bottom: number; end: number; widest: number }[], floor: number): Laid[] {
	const out: Laid[] = [], lain: Lain[] = [], big = theme.foot;
	let last = rows.length;
	if (big) {
		let foot = last;
		for (let i = last - 1; i >= 0 && width - rows[i].end >= wide(big) + 60; i--) {
			foot = i;
			if (width - rows[i].widest < wide(big) + 60) break; // only its last line leaves room
		}
		if (foot < last && floor - rows[foot].top >= high(big) + 20) {
			const top = Math.max(rows[foot].top + 10, floor - high(big) - 40), first = rows.findIndex((r) => r.bottom + 16 > top);
			out.push(laid(big, width - wide(big), top));
			if (first >= 0) last = first;
		}
	}
	for (let i = 0, k = 0, done = 0; i < last; i++) {
		if (done >= (i + 2) / 2) continue;
		const room = width - rows[i].end, n = theme.loose.length, not = tooNear(lain, rows[i].top, 0)!;
		for (let j = 0; j < n; j++) {
			const s = theme.loose[(k + j) % n], w = wide(s);
			if (w + (s.edge ? CALM : 2 * CALM) > room || not.includes(s)) continue;
			lain.push({ smear: s, y: rows[i].top });
			out.push(laid(s, s.edge ? width - w : rows[i].end + CALM + (room - w - 2 * CALM) * 0.38, (rows[i].top + rows[i].bottom - high(s)) / 2 + (i % 2 ? 6 : -8)));
			k = (k + j + 1) % n;
			done++;
			break;
		}
	}
	return out;
}
/** Hang a piece of paint in the page, or move it. */
export function hang(into: HTMLElement, l: Laid, el?: HTMLElement | null): HTMLElement {
	if (!el) (el = into.createDiv({ cls: "lm-smear" })).style.backgroundImage = `url(${address(l.smear.src)})`;
	const at = [l.left, l.top, l.smear.width * l.scale, l.smear.height * l.scale].map(Math.round).join();
	if (el.dataset.at === at) return el;
	el.dataset.at = at;
	const [left, top, width, height] = at.split(",").map((n) => n + "px");
	Object.assign(el.style, { left, top, width, height });
	return el;
}
