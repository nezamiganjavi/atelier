// The formatting inside a line of a Loom: which letters are bold or italic, and which signs of Markdown only say so.
// Loom hides those signs, so it has to keep them right by itself: a changed line is written anew from its letters.

export const B = 1, I = 2, S = 4, U = 8, H = 16;
/** Above the formats, a letter also has the number of the comment it is under: `f` is `number * COMMENT + formats`. */
export const COMMENT = 32;
export const commentOf = (f: number): number => Math.floor(f / COMMENT);
const START = (id: number) => `%%c${id}%%`, END = (id: number) => `%%/c${id}%%`;
const ANCHOR = /%%(\/?)c([1-9]\d{0,6})%%/y;
const SIGNS = /[*_~=\\<]|%%/;
export interface Run { text: string; f: number }
export interface Inline {
	/** The formatting of each character of the line, and its comment. */
	flags: Uint32Array;
	/** 1 for a character that is only a sign, and isn't shown. */
	hidden: Uint8Array;
	/** Whether anything is formatted or hidden at all. */
	plain: boolean;
}

const SPACE = /\s/, WORD = /[\p{L}\p{N}]/u, PUNCT = /[\p{P}\p{S}]/u;
const ESCAPES = "\\*_~=<%#-+>.`[]()|!{}$^&\"':;/?@,)";
interface Delim { at: number; n: number; c: string; open: boolean; close: boolean }

let cache = new Map<string, Inline>();
export function readInline(s: string): Inline {
	let r = cache.get(s);
	if (r) return r;
	if (cache.size > 4000) cache = new Map();
	cache.set(s, (r = parse(s)));
	return r;
}

function parse(s: string): Inline {
	const flags = new Uint32Array(s.length), hidden = new Uint8Array(s.length);
	if (!SIGNS.test(s)) return { flags, hidden, plain: true };
	const delims: Delim[] = [];
	const under: number[] = [], said: { id: number; from: number }[] = [];
	let plain = true, m: RegExpExecArray | null = null;
	const mark = (from: number, to: number, f: number) => {
		for (let i = from; i < to; i++) flags[i] |= f;
	};
	const hide = (from: number, n: number) => {
		for (let i = from; i < from + n; i++) hidden[i] = 1;
		plain = false;
	};
	for (let i = 0; i < s.length; ) {
		const c = s[i];
		if (c === "\\" && i + 1 < s.length && ESCAPES.includes(s[i + 1])) {
			hide(i, 1);
			i += 2;
		} else if (c === "%" && s[i + 1] === "%" && ((ANCHOR.lastIndex = i), (m = ANCHOR.exec(s)))) {
			// a sign without its other half says nothing, and isn't shown either
			const id = +m[2], end = i + m[0].length;
			hide(i, m[0].length);
			if (!m[1]) said.push({ id, from: end });
			else {
				let k = said.length - 1;
				while (k >= 0 && said[k].id !== id) k--;
				if (k >= 0) {
					// of two around the same letter, the nearer one has it
					for (let x = said[k].from; x < i; x++) if (flags[x] < COMMENT) flags[x] += id * COMMENT;
					said.splice(k, 1);
				}
			}
			i = end;
		} else if (c === "<" && s.startsWith("<u>", i)) {
			under.push(i);
			i += 3;
		} else if (c === "<" && s.startsWith("</u>", i) && under.length) {
			const from = under.pop()!;
			hide(from, 3);
			hide(i, 4);
			mark(from + 3, i, U);
			i += 4;
		} else if (c === "*" || c === "_" || c === "~" || c === "=") {
			let n = 1;
			while (s[i + n] === c) n++;
			const before = i ? s[i - 1] : " ", after = i + n < s.length ? s[i + n] : " ";
			const sb = SPACE.test(before), sa = SPACE.test(after), pb = PUNCT.test(before), pa = PUNCT.test(after);
			let open = !sa && (!pa || sb || pb), close = !sb && (!pb || sa || pa);
			// a space just typed at the end of a formatted passage doesn't end it
			if (sb && (sa || pa) && c !== "=" && c !== "~") close = true;
			if (c === "_") {
				const o = open, k = close;
				open = o && (!k || pb) && !WORD.test(before);
				close = k && (!o || pa) && !WORD.test(after);
			}
			if ((c === "~" || c === "=") && n !== 2) open = close = false;
			if (open || close) delims.push({ at: i, n, c, open, close });
			i += n;
		} else i++;
	}
	// CommonMark's way of pairing them: each closing run looks back for the nearest that can open
	for (let k = 0; k < delims.length; k++) {
		const end = delims[k];
		if (!end.close) continue;
		for (let j = k - 1; j >= 0 && end.n > 0; j--) {
			const start = delims[j];
			if (start.c !== end.c || !start.open || start.n <= 0) continue;
			if ((start.close || end.open) && end.c !== "~" && end.c !== "=" && (start.n + end.n) % 3 === 0 && (start.n % 3 !== 0 || end.n % 3 !== 0)) continue;
			const use = start.n >= 2 && end.n >= 2 ? 2 : 1;
			if ((end.c === "~" || end.c === "=") && use !== 2) continue;
			const inner = start.at + start.n, outer = end.at;
			if (inner >= outer) continue;
			hide(inner - use, use);
			hide(end.at, use);
			mark(inner, outer, end.c === "~" ? S : end.c === "=" ? H : use === 2 ? B : I);
			start.n -= use;
			end.n -= use;
			end.at += use;
			// whatever stood between the two and found no partner is only text
			for (let x = j + 1; x < k; x++) delims[x].n = 0;
			if (start.n > 0) j++;
		}
		if (end.n > 0 && !end.open) end.n = 0;
	}
	return { flags, hidden, plain };
}

/** The letters of a line with their formatting. */
export function toRuns(s: string, from = 0, to = s.length): Run[] {
	const { flags, hidden } = readInline(s);
	const out: Run[] = [];
	for (let i = from; i < to; i++) {
		if (hidden[i]) continue;
		const last = out[out.length - 1];
		if (last && last.f === flags[i]) last.text += s[i];
		else out.push({ text: s[i], f: flags[i] });
	}
	return out;
}
export const plainText = (s: string): string => (SIGNS.test(s) ? toRuns(s).map((r) => r.text).join("") : s);

/** Runs as they can be written: neighbours alike are one, and a space at the edge of a format has none. */
export function tidy(runs: Run[]): Run[] {
	const chars: Run[] = [];
	const push = (text: string, f: number) => {
		if (!text) return;
		const last = chars[chars.length - 1];
		if (last && last.f === f) last.text += text;
		else chars.push({ text, f });
	};
	for (const r of runs) push(r.text, r.f);
	// one format at a time: a space keeps it only with that format on both sides
	const flat: { c: string; f: number }[] = [];
	for (const r of chars) for (const c of r.text) flat.push({ c, f: r.f });
	for (const bit of [B, I, S, U, H]) {
		for (let i = 0; i < flat.length; ) {
			if (!(flat[i].f & bit)) { i++; continue; }
			let j = i;
			while (j < flat.length && flat[j].f & bit) j++;
			let a = i, b = j;
			while (a < b && SPACE.test(flat[a].c)) flat[a++].f &= ~bit;
			while (b > a && SPACE.test(flat[b - 1].c)) flat[--b].f &= ~bit;
			i = j;
		}
	}
	const out: Run[] = [];
	for (const { c, f } of flat) {
		const last = out[out.length - 1];
		if (last && last.f === f) last.text += c;
		else out.push({ text: c, f });
	}
	return out;
}

const LETTER = /[\p{L}\p{N}]/u;
/** Runs whose formats begin and end with letters wherever a letter stands right outside them. */
function narrower(runs: Run[]): Run[] {
	const flat = runs.flatMap((r) => Array.from(r.text, (c) => ({ text: c, f: r.f })));
	for (const bit of [B, I, S, H]) {
		for (let i = 0; i < flat.length; ) {
			if (!(flat[i].f & bit)) { i++; continue; }
			let j = i;
			while (j < flat.length && flat[j].f & bit) j++;
			let a = i, b = j;
			if (a && !SPACE.test(flat[a - 1].text)) while (a < b && !LETTER.test(flat[a].text)) flat[a++].f &= ~bit;
			if (b < flat.length && !SPACE.test(flat[b].text)) while (b > a && !LETTER.test(flat[b - 1].text)) flat[--b].f &= ~bit;
			i = j;
		}
	}
	return tidy(flat);
}

/** Text as it has to be written so that it is read as itself. */
export function escapeText(t: string, starts: boolean): string {
	let s = t.replace(/\\(?=[\\*_~=<%#\-+>.`[\]()|!{}$^&"':;/?@,)])|\\$/g, "\\\\").replace(/\*/g, "\\*").replace(/_/g, (m, i: number) => (i > 0 && i + 1 < t.length && WORD.test(t[i - 1]) && WORD.test(t[i + 1]) ? m : "\\_"));
	s = s.replace(/~~/g, "\\~\\~").replace(/==/g, "\\=\\=").replace(/<(?=\/?[a-zA-Z!])/g, "\\<").replace(/%%/g, "\\%\\%");
	return starts ? escapeStart(s) : s;
}
/** The first signs of a line can make it a heading, a list, a quotation or a rule. */
export function escapeStart(s: string): string {
	return s
		.replace(/^(\s*)(#{1,6})(?=\s|$)/, "$1\\$2")
		.replace(/^(\s*)([-+>])(?=\s|$)/, "$1\\$2")
		.replace(/^(\s*)(-(?:\s*-){2,}\s*)$/, "$1\\$2")
		.replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
		.replace(/^(\s*)(```|\$\$|\|)/, "$1\\$2");
}

const NEST: [number, string, string][] = [[U, "<u>", "</u>"], [H, "==", "=="], [S, "~~", "~~"], [B, "**", "**"], [I, "*", "*"]];
function write(runs: Run[], italic: string, starts: boolean): string {
	let out = "", said = 0;
	const open: number[] = [];
	const sign = (k: number, end: boolean) => (NEST[k][0] === I ? italic : NEST[k][end ? 2 : 1]);
	runs.forEach((r, i) => {
		// close from the inside out down to the outermost format that ends here, then open what this run has and isn't open
		const at = open.findIndex((k) => !(r.f & NEST[k][0]));
		if (at >= 0) while (open.length > at) out += sign(open.pop()!, true);
		// (the signs of a comment stand outside those of a format that begins or ends with it)
		const id = commentOf(r.f);
		if (id !== said) {
			out += (said ? END(said) : "") + (id ? START(id) : "");
			said = id;
		}
		// what lasts longest is opened first
		const want = NEST.map((_, k) => k).filter((k) => r.f & NEST[k][0] && !open.includes(k));
		const lasts = (k: number) => {
			let j = i;
			while (j < runs.length && runs[j].f & NEST[k][0]) j++;
			return j;
		};
		want.sort((a, b) => lasts(b) - lasts(a) || a - b);
		for (const k of want) {
			out += sign(k, false);
			open.push(k);
		}
		out += escapeText(r.text, starts && !i);
	});
	while (open.length) out += sign(open.pop()!, true);
	return said ? out + END(said) : out;
}

const same = (a: Run[], b: Run[]) => a.length === b.length && a.every((r, i) => r.f === b[i].f && r.text === b[i].text);

/** Letters with their formatting as a line of Markdown. Letters always survive; formatting that can't be written is let go. */
export function toMarkdown(runs: Run[], starts = true): string {
	const t = tidy(runs);
	if (!t.length) return "";
	if (t.length === 1 && !t[0].f) return escapeText(t[0].text, starts);
	for (const it of ["*", "_"]) {
		const s = write(t, it, starts);
		if (same(toRuns(s), t)) return s;
	}
	// a format can't begin or end with a comma, a dash or the like against a letter: that sign goes without it
	const slim = narrower(t);
	for (const it of ["*", "_"]) {
		const s = write(slim, it, starts);
		if (same(toRuns(s), slim)) return s;
	}
	// formats that begin or end inside a word can be beyond Markdown: give up the least of them first
	for (const drop of [H, S, I, B, I | B, I | B | S | H, I | B | S | H | U]) {
		const less = tidy(t.map((r) => ({ text: r.text, f: r.f & ~drop })));
		for (const it of ["*", "_"]) {
			const s = write(less, it, starts);
			if (same(toRuns(s), less)) return s;
		}
	}
	return write(tidy(t.map((r) => ({ text: r.text, f: r.f - (r.f % COMMENT) }))), "*", starts);
}

/** Where the n-th shown letter of a line is, as far left as it can be. */
export function sourceAt(s: string, shown: number): number {
	const { hidden } = readInline(s);
	let i = 0;
	for (let n = 0; n < shown && i < s.length; i++) if (!hidden[i]) n++;
	return i;
}
export function shownAt(s: string, at: number): number {
	const { hidden } = readInline(s);
	let n = 0;
	for (let i = 0; i < at; i++) if (!hidden[i]) n++;
	return n;
}
