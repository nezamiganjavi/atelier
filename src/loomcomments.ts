// The comments of a Loom. Letters that are commented on stand between two small signs, %%c3%% and %%/c3%%, and what is
// said about them is on lines of its own under the note's properties, before the story:
//
//     %% comment 3 (Arash, 2026-12-31 14:05): Is this the right word? %%
//     %% reply 3 (Mireille): It is. %%
//
// Obsidian shows neither when reading. Only the number ties them together, so a passage can be split, moved and joined
// without its comment, and a comment that has lost its words is still in the note.
import { COMMENT, Run, commentOf, toRuns } from "./loominline";

export interface Said { who: string; when: string; text: string }
export interface Thread { id: number; done: boolean; said: Said[] }

const LINE = /^%%[ \t]*(comment|reply)[ \t]+(\d{1,7})([ \t]+done)?(?:[ \t]*\(([^()]*)\))?[ \t]*:[ \t]?(.*?)[ \t]*%%[ \t]*$/;
const WHEN = /(?:^|,[ \t]*)(\d{4}-\d\d-\d\d(?: \d\d:\d\d)?)$/;

export interface CommentLine extends Said { id: number; done: boolean; reply: boolean }
export function readComment(line: string): CommentLine | null {
	if (line.charCodeAt(0) !== 37) return null;
	const m = LINE.exec(line);
	if (!m) return null;
	const meta = (m[4] ?? "").trim(), when = WHEN.exec(meta);
	return {
		id: +m[2],
		reply: m[1] === "reply",
		done: !!m[3],
		who: (when ? meta.slice(0, when.index) : meta).trim(),
		when: when?.[1] ?? "",
		text: m[5].replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c)),
	};
}
export function writeComment(c: CommentLine): string {
	const who = c.who.replace(/[()%\s]+/g, " ").trim(), meta = [who, c.when].filter(Boolean).join(", ");
	const text = c.text.replace(/\r\n?/g, "\n").trim().replace(/[\\%]/g, "\\$&").replace(/\n/g, "\\n");
	return `%% ${c.reply ? "reply" : "comment"} ${c.id}${c.done ? " done" : ""}${meta ? ` (${meta})` : ""}: ${text} %%`;
}
export const threadLines = (t: Thread): string[] => t.said.map((s, i) => writeComment({ ...s, id: t.id, done: !i && t.done, reply: i > 0 }));

/** All that is said in a note, by number. */
export function readThreads(lines: Iterable<string>): Map<number, Thread> {
	const out = new Map<number, Thread>();
	for (const l of lines) {
		const c = readComment(l);
		if (!c) continue;
		const t = out.get(c.id) ?? { id: c.id, done: false, said: [] };
		t.done ||= c.done;
		t.said.push({ who: c.who, when: c.when, text: c.text });
		out.set(c.id, t);
	}
	return out;
}
export const stamp = (d = new Date()): string => {
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
/** The numbers in a stretch of the story, in their order. */
export function numbersIn(line: string): number[] {
	const out: number[] = [];
	if (line.includes("%%c")) for (const r of toRuns(line)) if (commentOf(r.f) && !out.includes(commentOf(r.f))) out.push(commentOf(r.f));
	return out;
}
/** The same line with other numbers in it; one that has none given loses its signs, never its letters. */
export const renumber = (line: string, to: (id: number) => number | undefined): string => line.replace(/%%(\/?)c(\d{1,7})%%/g, (_, end: string, n: string) => {
	const id = to(+n);
	return id ? `%%${end}c${id}%%` : "";
});

/** Give the letters from `a` up to `b` a comment. Letters that have one already keep it, unless `over`. */
export function paint(runs: Run[], a: number, b: number, id: number, over = false): Run[] {
	const out: Run[] = [];
	let i = 0;
	for (const r of runs) {
		const x = Math.max(0, Math.min(r.text.length, a - i)), y = Math.max(x, Math.min(r.text.length, b - i));
		if (x) out.push({ text: r.text.slice(0, x), f: r.f });
		if (y > x) out.push({ text: r.text.slice(x, y), f: commentOf(r.f) && !over ? r.f : (r.f % COMMENT) + id * COMMENT });
		if (y < r.text.length) out.push({ text: r.text.slice(y), f: r.f });
		i += r.text.length;
	}
	return out.filter((r) => r.text);
}
export function cutRuns(runs: Run[], a: number, b: number): Run[] {
	const out: Run[] = [];
	let i = 0;
	for (const r of runs) {
		const text = r.text.slice(0, Math.max(0, a - i)) + r.text.slice(Math.max(0, b - i));
		if (text) out.push({ text, f: r.f });
		i += r.text.length;
	}
	return out;
}

// --- comments that came as text ---
// Where Word can only copy text, a comment is "[AS1]" after the words it is about, and "[AS1]What it says" in a line at
// the end of what was copied.

const LABEL = /\[(\p{L}[\p{L}\p{M}.\-' ]{0,8}?)(\d{1,4})\]/gu;
interface Place { line: number; at: number; to: number }
export interface WordMark { who: string; text: string; /** The lines that only say it. */ lines: number[]; places: Place[] }

/** The comments written into some lines (null for one that isn't a paragraph and can't be a comment's own). */
export function wordMarks(lines: { text: string; own: boolean }[]): WordMark[] {
	const heads = new Map<string, { line: number; who: string; text: string }[]>(), spots = new Map<string, Place[]>();
	lines.forEach(({ text, own }, line) => {
		if (!text.includes("[")) return;
		for (const m of text.matchAll(LABEL)) {
			const rest = text.slice(m.index + m[0].length);
			if (own && !text.slice(0, m.index).trim() && rest.trim()) heads.set(m[0], [...(heads.get(m[0]) ?? []), { line, who: m[1].trim(), text: rest.trim() }]);
			else spots.set(m[0], [...(spots.get(m[0]) ?? []), { line, at: m.index, to: m.index + m[0].length }]);
		}
	});
	const out: WordMark[] = [];
	// only a sign that is there twice, once in the text and once before what it says, is a comment for certain
	for (const [label, h] of heads) {
		const places = (spots.get(label) ?? []).filter((p) => p.line !== h[0].line && wordBefore(lines[p.line].text, p.at));
		if (h.length === 1 && places.length) out.push({ who: h[0].who, text: h[0].text, lines: [h[0].line], places });
	}
	out.sort((a, b) => a.lines[0] - b.lines[0]);
	// a comment of more than one paragraph goes on until the next one begins
	out.forEach((c, i) => {
		const next = out[i + 1]?.lines[0];
		if (next === undefined) return;
		const more: number[] = [];
		for (let l = c.lines[0] + 1; l < next; l++) {
			if (!lines[l].own) return;
			if (lines[l].text.trim()) more.push(l);
		}
		if (more.length > 4 || more.some((l) => out.some((o) => o.places.some((p) => p.line === l)))) return;
		c.lines.push(...more);
		c.text = [c.text, ...more.map((l) => lines[l].text.trim())].join("\n");
	});
	// nothing that is itself a comment is a place for another
	const own = new Set(out.flatMap((c) => c.lines));
	return out.filter((c) => (c.places = c.places.filter((p) => !own.has(p.line))).length);
}
/** The word that ends at a place in a line, with the comma or the quotation mark after it. */
function wordBefore(text: string, at: number): [number, number] | null {
	const before = text.slice(0, at).replace(/(?:\[\p{L}[\p{L}\p{M}.\-' ]{0,8}?\d{1,4}\]\s*)+$/u, "");
	const m = /[\p{L}\p{M}\p{N}]+(?:['’\-‐‑][\p{L}\p{M}\p{N}]+)*(?=[^\p{L}\p{N}\s]*\s*$)/u.exec(before);
	return m ? [m.index, m.index + m[0].length] : null;
}
/** A line without those signs, and with the comments on its words. Two on the same word become one with an answer. */
export function settleMarks(runs: Run[], marks: { at: number; to: number; id: number }[]): { runs: Run[]; joined: [number, number][] } {
	const text = runs.map((r) => r.text).join(""), joined: [number, number][] = [];
	for (const m of marks) {
		const w = wordBefore(text, m.at)!;
		const there = commentOf(runsAt(runs, w[0]));
		if (there) joined.push([m.id, there]);
		else runs = paint(runs, w[0], w[1], m.id);
	}
	for (const m of [...marks].sort((a, b) => b.at - a.at)) {
		// Word puts a space of its own after the sign
		const next = text[m.to] ?? "", then = text[m.to + 1] ?? "";
		const spare = /\s/.test(next) && (!then || /[^\p{L}\p{N}“‘"'(\[]/u.test(then) || /\s/.test(text[m.at - 1] ?? " "));
		runs = cutRuns(runs, m.at, m.to + (spare ? 1 : 0));
	}
	return { runs, joined };
}
function runsAt(runs: Run[], at: number): number {
	let i = 0;
	for (const r of runs) if (at < (i += r.text.length)) return r.f;
	return 0;
}

/** All of them at once: what each line becomes (null: it only held a comment), and the comments. Numbers begin after `from`. */
export function takeMarks(lines: { runs: Run[]; own: boolean }[], from = 0): { changed: Map<number, Run[] | null>; threads: Thread[] } | null {
	const marks = wordMarks(lines.map((l) => ({ text: l.runs.map((r) => r.text).join(""), own: l.own })));
	if (!marks.length) return null;
	const changed = new Map<number, Run[] | null>(), threads = new Map<number, Thread>(), at = new Map<number, { at: number; to: number; id: number }[]>();
	// numbered as they come in the story
	const order = [...marks].sort((a, b) => a.places[0].line - b.places[0].line || a.places[0].at - b.places[0].at);
	order.forEach((m, i) => {
		const id = from + i + 1;
		threads.set(id, { id, done: false, said: [{ who: m.who, when: "", text: m.text }] });
		for (const l of m.lines) changed.set(l, null);
		for (const p of m.places) at.set(p.line, [...(at.get(p.line) ?? []), { at: p.at, to: p.to, id }]);
	});
	at.forEach((list, line) => {
		const got = settleMarks(lines[line].runs, list.sort((a, b) => a.at - b.at));
		changed.set(line, got.runs);
		for (const [id, into] of got.joined) {
			const t = threads.get(id), to = threads.get(into);
			if (!t || t === to) continue;
			if (to) to.said.push(...t.said);
			else continue;
			threads.delete(id);
		}
	});
	return { changed, threads: [...threads.values()] };
}
