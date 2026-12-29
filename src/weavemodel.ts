// A weave is an arrangement of the notes a note links to. It lives inside that note, in a
// ```weave code block, so it travels and syncs with the note. This file is the plain-data
// side: reading and writing the block, and keeping it in step with the note's links.

export interface WItem {
	id: string;
	/** Link target as written in the note, e.g. "Folder/Note". */
	link: string;
	/** Kept in its place and linked in the note, but not shown on the board (unless hidden notes are shown). */
	hidden?: boolean;
}
export interface WBeat {
	item: WItem;
	/** Side notes tied to this beat, by lane id. */
	sides: Record<string, WItem[]>;
}
export interface WScene {
	id: string;
	name: string;
	loose: WItem[];
	beats: WBeat[];
	/** Folded shut on the board. Kept in the note so it stays that way when the weave is reopened. */
	collapsed?: boolean;
	/** Lines of the scene that this version doesn't know, kept as they are. */
	extra?: string[];
}
export interface WLane {
	id: string;
	name: string;
	side: "L" | "R";
}
export interface WeaveModel {
	/** Name of the middle lane. */
	thread: string;
	lanes: WLane[];
	/** Linked notes that have not been placed in a scene yet. */
	basket: WItem[];
	scenes: WScene[];
	/** Lines at the top of the block that this version doesn't know (a newer Yarn's, say): kept as they are. */
	extra?: string[];
}
export interface WeaveDefaults {
	left: string;
	thread: string;
	right: string;
}
export interface FoundLink {
	link: string;
	line: number;
}

let seq = 0;
const uid = (p: string) => p + (++seq).toString(36) + Date.now().toString(36);
export const newItem = (link: string): WItem => ({ id: uid("n"), link });
export const newScene = (name: string): WScene => ({ id: uid("s"), name, loose: [], beats: [] });
export const newLane = (name: string, side: "L" | "R"): WLane => ({ id: uid("l"), name, side });

// ---------- lane names ----------
// The block lists the lanes with commas between them, and names a side note's lane in brackets before its link. That
// name is all that says which lane it is in, so no two lanes have the same one.

/** A list of names with commas between them. A comma in a name is written with a backslash before it, as is a backslash. */
const names = (s: string) => (s.match(/(?:\\.|[^,])+/g) ?? []).map((x) => x.replace(/\\([\\,])/g, "$1").trim()).filter(Boolean);
const listed = (name: string) => name.replace(/[\\,]/g, "\\$&");
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Up to 1.5.5 commas went missing from the list, and brackets from the side notes. */
const older = (name: string) => name.replace(/[(),]/g, " ").replace(/\s+/g, " ");

/** The name as a lane can have it: numbered if another of these lanes has it already, and without what would read as a link. */
export function laneName(name: string, others: WLane[]): string {
	const base = name.replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim() || "Lane";
	let v = base;
	for (let n = 2; others.some((l) => sameName(l.name, v)); n++) v = `${base} ${n}`;
	return v;
}

/** Lanes by these names. A name that comes twice on one side is one lane: the notes of both stand in the first. */
function lanesOf(left: string[], right: string[]): WLane[] {
	const out: WLane[] = [];
	for (const [side, all] of [["L", left], ["R", right]] as const)
		for (const n of all) if (!out.some((l) => l.side === side && sameName(l.name, n))) out.push(newLane(laneName(n, out), side));
	return out;
}

export function emptyWeave(d: WeaveDefaults): WeaveModel {
	return {
		thread: d.thread.trim() || "Thread",
		lanes: lanesOf(names(d.left), names(d.right)),
		basket: [],
		scenes: [],
	};
}

export function allItems(m: WeaveModel): WItem[] {
	const out = [...m.basket];
	for (const sc of m.scenes) {
		out.push(...sc.loose);
		for (const b of sc.beats) {
			out.push(b.item);
			for (const l of m.lanes) out.push(...(b.sides[l.id] ?? []));
		}
	}
	return out;
}

// ---------- the block inside the note ----------

const BLOCK = /^```weave[^\n]*\n([\s\S]*?)^```[ \t]*$/m;

export function findBlock(text: string): { start: number; end: number; body: string } | null {
	const m = BLOCK.exec(text);
	return m ? { start: m.index, end: m.index + m[0].length, body: m[1] } : null;
}

export function replaceBlock(text: string, body: string): string {
	const fenced = "```weave\n" + body + "```";
	const b = findBlock(text);
	if (b) return text.slice(0, b.start) + fenced + text.slice(b.end);
	return text.replace(/\s*$/, "") + (text.trim() ? "\n\n" : "") + fenced + "\n";
}

const LINK = /(!?)\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;

/** Wikilinks in the note, in order, ignoring embeds, frontmatter and code blocks (the weave block included). */
export function extractLinks(text: string): FoundLink[] {
	const out: FoundLink[] = [];
	const lines = text.split(/\r?\n/);
	let fence = false;
	let i = 0;
	if (lines[0]?.trim() === "---") {
		const end = lines.indexOf("---", 1);
		if (end > 0) i = end + 1;
	}
	for (; i < lines.length; i++) {
		if (/^\s*(```|~~~)/.test(lines[i])) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		LINK.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = LINK.exec(lines[i]))) if (!m[1] && m[2].trim()) out.push({ link: m[2].trim(), line: i });
	}
	return out;
}

const first = (s: string) => {
	LINK.lastIndex = 0;
	const m = LINK.exec(s);
	return m ? m[2].trim() : null;
};

export function parseWeave(body: string, d: WeaveDefaults): WeaveModel {
	const m: WeaveModel = { thread: "", lanes: [], basket: [], scenes: [] };
	let sawLanes = false;
	const left: string[] = [], right: string[] = [];
	let scene: WScene | null = null;
	let beat: WBeat | null = null;
	for (const raw of body.split(/\r?\n/)) {
		if (!raw.trim()) continue;
		const head = /^(left|right|thread):\s*(.*)$/i.exec(raw.trim());
		if (head && !scene && !m.basket.length) {
			const key = head[1].toLowerCase();
			if (key === "thread") m.thread = head[2].trim();
			else (key === "left" ? left : right).push(...names(head[2]));
			m.lanes = lanesOf(left, right); // these lines come before any side note
			sawLanes = true;
			continue;
		}
		const h = /^#{1,6}\s+(.*)$/.exec(raw);
		if (h) {
			scene = newScene(h[1].trim() || "Untitled scene");
			m.scenes.push(scene);
			beat = null;
			continue;
		}
		if (scene && /^collapsed\s*:\s*(yes|true)\s*$/i.test(raw.trim())) {
			scene.collapsed = true;
			continue;
		}
		const link = first(raw);
		if (!link) {
			// not ours to drop: it goes back at the top of the scene (or of the block) on saving
			const at = scene ?? m;
			(at.extra = at.extra ?? []).push(raw);
			continue;
		}
		const item = newItem(link);
		if (/\]\][ \t]*\(hidden\)\s*$/i.test(raw)) item.hidden = true;
		const indented = /^\s+/.test(raw);
		const lane = /^\s*[-*+]\s+\((.*?)\)\s*\[\[/.exec(raw) ?? /^\s*[-*+]\s+\(([^)]*)\)/.exec(raw);
		if (/^\s*(?:[-*+]\s+)?~/.test(raw) || !scene) (scene ? scene.loose : m.basket).push(item);
		else if (indented && beat && lane) {
			const name = lane[1].trim();
			let l = m.lanes.find((x) => sameName(x.name, name));
			if (!l && (l = m.lanes.find((x) => sameName(older(x.name), older(name)))) && name.includes(",")) l.name = name; // the list lost its comma
			if (!l) m.lanes.push((l = newLane(name || "Lane", "R")));
			(beat.sides[l.id] = beat.sides[l.id] ?? []).push(item);
		} else if (indented && beat) scene.loose.push(item);
		else scene.beats.push((beat = { item, sides: {} }));
	}
	if (!sawLanes) m.lanes = emptyWeave(d).lanes;
	if (!m.thread) m.thread = d.thread.trim() || "Thread";
	return m;
}

/** A weave ID as it can stand in a property name: letters, digits, - and _. */
export function cleanId(s: string): string {
	return s.normalize("NFD").replace(/\p{M}/gu, "").trim().replace(/\s+/g, "_").replace(/[^\p{L}\p{N}_-]/gu, "").replace(/_triaged$/i, "");
}

/** The property that marks a note as already taken in by the weave with this ID. */
export const triagedKey = (id: string): string => `${id}_triaged`;

/** An ID to propose for a weave: the first letters of its name's main words, or the start of a one-word name; numbered when `taken`. */
export function proposeId(title: string, taken: (id: string) => boolean): string {
	const words = title.split(/[\s_-]+/).map((w) => cleanId(w).toLowerCase()).filter(Boolean);
	const main = words.filter((w) => !/^(a|an|the|of|by|and|in|on|at|to|for|with|de|la|le|les|du|des|et)$/.test(w));
	const use = main.length ? main : words;
	const base = (use.length > 1 ? use.slice(0, 4).map((w) => Array.from(w)[0]).join("") : Array.from(use[0] ?? "").slice(0, 3).join("")) || "weave";
	let id = base;
	for (let n = 2; taken(id); n++) id = base + n;
	return id;
}

export function serializeWeave(m: WeaveModel): string {
	const l = (it: WItem) => `[[${it.link}]]` + (it.hidden ? " (hidden)" : "");
	const list = (side: "L" | "R") => m.lanes.filter((x) => x.side === side).map((x) => listed(x.name)).join(", ");
	const out = [`left: ${list("L")}`, `thread: ${m.thread}`, `right: ${list("R")}`];
	out.push(...(m.extra ?? []));
	for (const it of m.basket) out.push(`~ ${l(it)}`);
	for (const sc of m.scenes) {
		out.push("", `## ${sc.name}`);
		if (sc.collapsed) out.push("collapsed: yes");
		out.push(...(sc.extra ?? []));
		for (const b of sc.beats) {
			out.push(`- ${l(b.item)}`);
			for (const lane of m.lanes) for (const it of b.sides[lane.id] ?? []) out.push(`    - (${lane.name}) ${l(it)}`);
		}
		for (const it of sc.loose) out.push(`~ ${l(it)}`);
	}
	return out.join("\n") + "\n";
}

// ---------- keeping the weave in step with the note ----------

/**
 * Make the weave hold exactly the notes the note links to: drop the ones no longer linked,
 * put newly linked ones in the basket. `keyOf` says when two links mean the same note; a kept
 * note takes the link text the note uses now, so a renamed note keeps its place.
 * Returns true if anything changed.
 */
export function reconcile(m: WeaveModel, links: FoundLink[], keyOf: (link: string) => string): boolean {
	const wanted = new Map<string, string>();
	for (const f of links) if (!wanted.has(keyOf(f.link))) wanted.set(keyOf(f.link), f.link);
	const seen = new Set<string>();
	let changed = false;
	const keep = (arr: WItem[]) =>
		arr.filter((it) => {
			const k = keyOf(it.link);
			const ok = wanted.has(k) && !seen.has(k);
			if (ok) {
				seen.add(k);
				// same note, written differently (e.g. renamed since): keep its place, take the note's spelling
				const link = wanted.get(k) as string;
				if (it.link !== link) {
					it.link = link;
					changed = true;
				}
			} else changed = true;
			return ok;
		});
	m.basket = keep(m.basket);
	for (const sc of m.scenes) {
		const beats: WBeat[] = [];
		for (const b of sc.beats) {
			const [self] = keep([b.item]);
			if (self) {
				for (const k of Object.keys(b.sides)) b.sides[k] = keep(b.sides[k]);
				beats.push(b);
			} else sc.loose.push(...Object.values(b.sides).flat()); // its side notes stay, as loose notes of the scene
		}
		sc.beats = beats;
		sc.loose = keep(sc.loose);
	}
	for (const [k, link] of wanted) {
		if (seen.has(k)) continue;
		m.basket.push(newItem(link));
		changed = true;
	}
	return changed;
}

/**
 * First weave for a note: follow the shape the note already has. Links under a heading, or on
 * a line like "Scene 2: [[a]], [[b]]", become that scene's thread in order; the rest go to the basket.
 */
export function seedWeave(text: string, links: FoundLink[], keyOf: (link: string) => string, d: WeaveDefaults): WeaveModel {
	const m = emptyWeave(d);
	const lines = text.split(/\r?\n/);
	const sceneAt: Array<string | null> = [];
	let current: string | null = null;
	// the note's properties and its code blocks name no scenes
	const body = lines[0]?.trim() === "---" ? lines.indexOf("---", 1) + 1 : 0;
	let fence = false;
	for (const [i, line] of lines.entries()) {
		const mark = /^\s*(```|~~~)/.test(line);
		if (mark) fence = !fence;
		if (mark || fence || i < body) {
			sceneAt.push(current);
			continue;
		}
		const h = /^\s*(#{1,6})\s+(.*)$/.exec(line);
		const label = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?\**([^[\]:*]{1,80}?)\**\s*:\**\s*(.*)$/.exec(line);
		if (h) current = h[1].length === 1 ? null : h[2].trim(); // an H1 is the note's title, not a scene
		else if (label && (label[2].trim() === "" || /^\s*\[\[/.test(label[2]))) current = label[1].trim();
		sceneAt.push(current);
	}
	const seen = new Set<string>();
	const scenes = new Map<string, WScene>();
	for (const f of links) {
		const k = keyOf(f.link);
		if (seen.has(k)) continue;
		seen.add(k);
		const name = sceneAt[f.line];
		if (!name) {
			m.basket.push(newItem(f.link));
			continue;
		}
		let sc = scenes.get(name);
		if (!sc) {
			sc = newScene(name);
			scenes.set(name, sc);
			m.scenes.push(sc);
		}
		sc.beats.push({ item: newItem(f.link), sides: {} });
	}
	return m;
}

/**
 * The block with new links for renamed notes, or null if it needs none. `to` gives the link the note's own text now has
 * for the note that a link in the block meant.
 */
export function relinkBlock(text: string, d: WeaveDefaults, to: (link: string) => string | null): string | null {
	const block = findBlock(text);
	if (!block) return null;
	const m = parseWeave(block.body, d);
	let changed = false;
	for (const it of allItems(m)) {
		const link = to(it.link);
		if (!link || link === it.link) continue;
		it.link = link;
		changed = true;
	}
	return changed ? replaceBlock(text, serializeWeave(m)) : null;
}

// ---------- snipping a note out of the weave ----------

/** Take one note out of the arrangement. A beat's side notes stay in its scene, as loose notes (as when its link is removed). */
export function removeItem(m: WeaveModel, id: string): WItem | null {
	let gone: WItem | null = null;
	const drop = (arr: WItem[]) =>
		arr.filter((it) => {
			if (it.id !== id) return true;
			gone = it;
			return false;
		});
	m.basket = drop(m.basket);
	for (const sc of m.scenes) {
		sc.loose = drop(sc.loose);
		const beats: WBeat[] = [];
		for (const b of sc.beats) {
			if (b.item.id === id) {
				gone = b.item;
				sc.loose.push(...m.lanes.flatMap((l) => b.sides[l.id] ?? []));
				continue;
			}
			for (const k of Object.keys(b.sides)) b.sides[k] = drop(b.sides[k]);
			beats.push(b);
		}
		sc.beats = beats;
	}
	return gone;
}

const HOLE = "\u0000";
/** What is left of a line once its links are gone: only a list marker, checkbox, heading mark or punctuation. */
const BARE = /^\s*(?:>\s*)*(?:#{1,6}|[-*+]|\d+[.)])?\s*(?:\[.\]\s*)?[\s,;.·|&]*$/;

/**
 * Remove the note's [[links]] from the note text: every one that `hit` says points to it, with or
 * without an alias or heading. Embeds, front matter and code blocks (the weave block among them)
 * are left alone. A comma that went with the link goes too, and a line left with nothing but a
 * list marker is removed whole. Returns the new text and how many links were removed.
 */
export function cutLinks(text: string, hit: (link: string) => boolean): { text: string; count: number } {
	const lines = text.split("\n");
	const out: string[] = [];
	let fence = false;
	let i = 0;
	let count = 0;
	if (lines[0]?.replace(/\r$/, "").trim() === "---") {
		const end = lines.findIndex((l, k) => k > 0 && l.replace(/\r$/, "") === "---");
		if (end > 0) {
			out.push(...lines.slice(0, end + 1));
			i = end + 1;
		}
	}
	for (; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*(```|~~~)/.test(line)) fence = !fence;
		if (fence || /^\s*(```|~~~)/.test(line)) {
			out.push(line);
			continue;
		}
		let n = 0;
		const holed = line.replace(/(!?)\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g, (m, bang: string, target: string) => {
			if (bang || !target.trim() || !hit(target.trim())) return m;
			n++;
			return HOLE;
		});
		if (!n) {
			out.push(line);
			continue;
		}
		count += n;
		const cr = holed.endsWith("\r") ? "\r" : "";
		let s = cr ? holed.slice(0, -1) : holed;
		// "[[a]] and [[x]]" -> "[[a]]"; "[[x]] and [[b]]" -> "[[b]]" (only between links: in a sentence "and" stays)
		s = s.replace(/\]\][ \t]*,?[ \t]+(?:and|or|&)[ \t]+\u0000/g, "]]").replace(/\u0000[ \t]*,?[ \t]+(?:and|or|&)[ \t]+(?=!?\[\[)/g, "");
		// "a, [[x]]" -> "a"; "[[x]], b" -> "b"; "see [[x]] here" -> "see here"
		while (s.includes(HOLE)) {
			const t = s.replace(/[ \t]*,[ \t]*\u0000/, "");
			if (t !== s) {
				s = t;
				continue;
			}
			const u = s.replace(/\u0000[ \t]*,[ \t]*/, "");
			if (u !== s) {
				s = u;
				continue;
			}
			s = s.replace(/([ \t]?)\u0000([ \t]?)/, (_m, a: string, b: string) => (a && b ? " " : ""));
		}
		if (BARE.test(s)) continue;
		out.push(s + cr);
	}
	return { text: out.join("\n"), count };
}

/**
 * Put a snip back: if the note outside the weave block is still exactly as the snip left it,
 * return it to how it was before; otherwise (it was edited since) add the links back as list
 * lines just above the block. The block itself is set to `body` either way.
 */
export function uncutLinks(now: string, before: string, after: string, links: string[], body: string): string {
	const outside = (t: string) => {
		const b = findBlock(t);
		return b ? [t.slice(0, b.start), t.slice(b.end)] : [t, ""];
	};
	const [n0, n1] = outside(now), [a0, a1] = outside(after);
	if (n0 === a0 && n1 === a1) return replaceBlock(before, body);
	const add = links.map((l) => `- [[${l}]]`).join("\n");
	const b = findBlock(now);
	const text = b
		? now.slice(0, b.start).replace(/\s*$/, "") + "\n\n" + add + "\n\n" + now.slice(b.start)
		: now.replace(/\s*$/, "") + "\n\n" + add + "\n";
	return replaceBlock(text, body);
}

// ---------- adding a link to the note ----------

/**
 * Take back links that `addLink` added: if the note outside the weave block is still as the add left it, return
 * it to how it was before (a heading made for the link goes too). If it was edited since, only the list lines that
 * were added are removed, those that are still there. The block is set to `body` either way.
 */
export function unaddLink(now: string, before: string, after: string, links: string[], body: string): string {
	const outside = (t: string) => {
		const b = findBlock(t);
		return b ? t.slice(0, b.start) + "\u0000" + t.slice(b.end) : t;
	};
	if (outside(now) === outside(after)) return replaceBlock(before, body);
	const lines = now.split("\n");
	const left = new Set(links.map((l) => `- [[${l}]]`));
	const fenced: boolean[] = [];
	let fence = false;
	for (const l of lines) {
		const mark = /^\s*(```|~~~)/.test(l);
		fenced.push(fence || mark);
		if (mark) fence = !fence;
	}
	// from the end, where they were added; one line for each
	for (let i = lines.length - 1; i >= 0; i--) if (!fenced[i] && left.delete(lines[i].replace(/\s+$/, ""))) lines.splice(i, 1);
	return replaceBlock(lines.join("\n"), body);
}

/**
 * Add a link to a new note as a list item: at the end of the note, or, when `heading` is given, at the end of
 * that heading's section (the heading is made at the end of the note if the note has none by that name).
 * Headings inside code blocks, the weave block's scenes among them, do not count.
 */
export function addLink(text: string, link: string, heading = ""): string {
	const item = `- [[${link}]]`;
	const lines = text.split(/\r?\n/);
	// put the item after line `at`, right under a list item or a heading, otherwise after a blank line
	const after = (at: number) => {
		const prev = lines[at] ?? "";
		const tight = /^\s*[-*+]\s/.test(prev) || /^#{1,6}\s/.test(prev);
		lines.splice(at + 1, 0, ...(tight ? [item] : ["", item]));
		return lines.join("\n");
	};
	const lastFilled = (from: number, to: number) => {
		for (let i = to - 1; i >= from; i--) if (lines[i].trim()) return i;
		return -1;
	};
	const name = heading.trim().replace(/^#+\s*/, "");
	if (name) {
		let fence = false, at = -1, level = 0, end = lines.length;
		for (let i = 0; i < lines.length; i++) {
			if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
			if (fence) continue;
			const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
			if (!h) continue;
			if (at < 0 && h[2].toLowerCase() === name.toLowerCase()) (at = i), (level = h[1].length);
			else if (at >= 0 && h[1].length <= level) {
				end = i;
				break;
			}
		}
		if (at >= 0) return after(Math.max(at, lastFilled(at + 1, end)));
		const body = text.replace(/\s*$/, "");
		return (body ? body + "\n\n" : "") + `## ${name}\n${item}\n`;
	}
	const last = lastFilled(0, lines.length);
	if (last < 0) return item + "\n";
	lines.length = last + 1;
	return after(last) + "\n";
}
