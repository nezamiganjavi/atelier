// The page a Loom is written on: one CodeMirror editor over the whole note, dressed as sheets of paper. What it holds
// is the note's own text; the marks and signs in it are only hidden, and every change made here is a change of that
// text that can be undone.
import { Annotation, ChangeSpec, EditorSelection, EditorState, Extension, Prec, RangeSetBuilder, StateEffect, StateField, Text, Transaction, TransactionSpec, findClusterBreak } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, PluginValue, ViewPlugin, ViewUpdate, WidgetType, keymap } from "@codemirror/view";
import { standardKeymap, history, historyKeymap, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { B, I, Inline, Run, U, escapeStart, plainText, readInline, shownAt, sourceAt, toMarkdown, toRuns } from "./loominline";
import { ASIDE, LineEdit, Move, Story, addNote, headingOf, isOrnament, joinNote, linesOf, markOf, moveNote, noteAt, readStory, setTitle, splitAt, toChanges } from "./loommodel";
import { lineOf, readHtml, readPlain } from "./docx";

export type At = [number, number];
export interface PageHost {
	/** The writer changed the text. */
	edited(): void;
	/** Anything the bar and the timeline show may have changed. */
	moved(): void;
	menu(e: MouseEvent, at: At | null, where: "text" | "title"): void;
	icon(el: HTMLElement, name: string): void;
	say(text: string): void;
}

/** Came from the file, not from the writer: a sync, or another window. */
const outside = Annotation.define<boolean>();
/** A change of whole lines, already right as it is. */
const whole = Annotation.define<boolean>();
const setPending = StateEffect.define<number | null>();
const setName = StateEffect.define<string>();
const setQuery = StateEffect.define<string>();

// --- a line and what is shown of it ---

interface Part { at: number; body: string; head: boolean }
/** The part of a line that is shown and written in: all of it, or a heading's name. */
function partOf(text: string): Part {
	const h = headingOf(text);
	if (!h) return { at: 0, body: text, head: false };
	const body = h.aside ? text.slice(h.at).replace(ASIDE, "") : text.slice(h.at);
	return { at: h.at, body, head: true };
}
const inlineOf = (p: Part): Inline => readInline(p.body);

function frontLines(doc: Text): number {
	if (!/^---[ \t]*$/.test(doc.line(1).text)) return 0;
	for (let i = 2; i <= doc.lines; i++) if (/^---[ \t]*$/.test(doc.line(i).text)) return i;
	return 0;
}
const isMark = (doc: Text, n: number) => !!markOf(doc.line(n).text);

/** The nearest place that can be written in: not among the properties, not in a mark, and left of any hidden sign. */
function settle(doc: Text, pos: number, ahead: boolean, front = frontLines(doc)): number {
	let line = doc.lineAt(pos);
	if (line.number <= front) {
		if (front >= doc.lines) return doc.length;
		line = doc.line(front + 1);
		pos = line.from;
		ahead = true;
	}
	if (isMark(doc, line.number)) {
		let n = line.number;
		const step = (d: number) => {
			let k = n;
			while (k > front && k <= doc.lines && isMark(doc, k)) k += d;
			return k > front && k <= doc.lines ? k : 0;
		};
		n = (ahead ? step(1) || step(-1) : step(-1) || step(1)) || line.number;
		const was = line.number;
		line = doc.line(n);
		const p = partOf(line.text);
		pos = n > was ? line.from + p.at : line.from + p.at + p.body.length;
	}
	const p = partOf(line.text), { hidden } = inlineOf(p);
	let i = Math.max(0, Math.min(p.body.length, pos - line.from - p.at));
	while (i > 0 && hidden[i - 1]) i--;
	return line.from + p.at + i;
}
/** Past the hidden signs to the right, to the next letter that is shown. */
function skipRight(doc: Text, pos: number): number {
	const line = doc.lineAt(pos), p = partOf(line.text), { hidden } = inlineOf(p);
	let i = pos - line.from - p.at;
	if (i < 0) return line.from + p.at;
	while (i < p.body.length && hidden[i]) i++;
	return line.from + p.at + i;
}
function flagsAt(doc: Text, pos: number): number {
	const line = doc.lineAt(pos), p = partOf(line.text), { flags, hidden } = inlineOf(p);
	for (let i = pos - line.from - p.at - 1; i >= 0; i--) if (!hidden[i]) return flags[i];
	return 0;
}

const join = (...parts: Run[][]): Run[] => {
	const out: Run[] = [];
	for (const r of parts.flat()) {
		const last = out[out.length - 1];
		if (!r.text) continue;
		if (last && last.f === r.f) last.text += r.text;
		else out.push({ ...r });
	}
	return out;
};
const sameRuns = (a: Run[], b: Run[]) => a.length === b.length && a.every((r, i) => r.f === b[i].f && r.text === b[i].text);
const lengthOf = (r: Run[]) => r.reduce((n, x) => n + x.text.length, 0);

/**
 * Put text in place of a stretch of the story, keeping each letter's own formatting. The lines at its ends are written
 * anew only where cutting them would leave a sign without its other half, or make a paragraph into a heading.
 */
function replace(doc: Text, from: number, to: number, insert: string, how: { typed?: number | null; markdown?: boolean }): { changes: ChangeSpec; cursor: number } {
	const a = doc.lineAt(from), b = doc.lineAt(to), pa = partOf(a.text), pb = partOf(b.text);
	const ia = Math.max(0, from - a.from - pa.at), ib = Math.max(0, Math.min(pb.body.length, to - b.from - pb.at));
	const head = toRuns(pa.body, 0, Math.min(ia, pa.body.length)), tail = toRuns(pb.body, ib);
	const signs = !how.markdown && !how.typed && /[*_~=\\<]/.test(insert);
	const f = how.typed ?? (to > from ? flagsAt(doc, settle(doc, skipRight(doc, from) + 1, true)) : flagsAt(doc, from));
	const runs = (l: string): Run[] => (how.markdown ? toRuns(l) : l ? [{ text: l, f }] : []);
	const lines = insert.split("\n");
	const pre = a.text.slice(0, pa.at), post = a.text.slice(pa.at + pa.body.length);
	// a heading taken into the paragraph above it leaves nothing of its mark behind
	const rest = a.number !== b.number && (post || pb.at + pb.body.length < b.length);
	const rawFrom = Math.max(from, a.from + pa.at), rawTo = b.from + pb.at + ib;

	const write = (r: Run[], raw: string, starts: boolean, was: boolean): string => {
		let s = signs || sameRuns(toRuns(raw), r) ? raw : toMarkdown(r, false);
		// a "#" that has come to stand first in a paragraph is still only a letter in it
		if (starts && !was && !insert.includes("#") && !insert.includes("%") && (headingOf(s) || markOf(s))) s = escapeStart(s.replace(/^%%/, "\\%%"));
		return s;
	};
	const rawHead = a.text.slice(pa.at, rawFrom - a.from), rawTail = pb.body.slice(ib);
	if (lines.length === 1) {
		const r = join(head, runs(insert), tail), raw = rawHead + insert + rawTail;
		const line = write(r, raw, !pa.head, pa.head);
		if (line === raw && rawTo === to && rawFrom === from && !rest) return { changes: { from, to, insert }, cursor: from + insert.length };
		const shown = lengthOf(head) + (signs ? plainText(insert).length : lengthOf(runs(insert)));
		return { changes: { from: a.from, to: b.to, insert: pre + line + post }, cursor: a.from + pre.length + (line === raw ? rawHead.length + insert.length : sourceAt(line, shown)) };
	}
	const last = lines[lines.length - 1];
	const first = pre + write(join(head, runs(lines[0])), rawHead + lines[0], !pa.head, pa.head) + post;
	const end = write(join(runs(last), tail), last + rawTail, true, false);
	const text = [first, ...lines.slice(1, -1), end].join("\n");
	return { changes: { from: a.from, to: b.to, insert: text }, cursor: a.from + text.length - end.length + (end === last + rawTail ? last.length : sourceAt(end, lengthOf(runs(last)))) };
}

/** Sees every change the writer makes before it happens, and every place the cursor goes. */
const keeper = EditorState.transactionFilter.of((tr) => {
	if (tr.annotation(outside)) return tr;
	const doc = tr.startState.doc, event = tr.annotation(Transaction.userEvent);
	const composing = tr.isUserEvent("input.type.compose");
	if (tr.docChanged && !tr.annotation(whole) && !composing && (tr.isUserEvent("input") || tr.isUserEvent("delete"))) {
		let n = 0, from = 0, to = 0, insert = "";
		tr.changes.iterChanges((a, b, _c, _d, text) => {
			n++;
			from = a;
			to = b;
			insert = text.toString();
		});
		if (n === 1) {
			const front = frontLines(doc), start = front >= doc.lines ? doc.length : front ? doc.line(front + 1).from : 0;
			if (front >= doc.lines && insert) return [{ changes: { from: doc.length, insert: "\n" + insert }, selection: { anchor: doc.length + 1 + insert.length }, userEvent: event, annotations: whole.of(true) }];
			from = Math.max(from, start);
			to = Math.max(to, from);
			// taking away up to where a note begins leaves that note where it is
			let b = doc.lineAt(to);
			if (to > from && b.from > from && to <= b.from + partOf(b.text).at && b.number > 1 && (partOf(b.text).head || isMark(doc, b.number - 1))) {
				let k = b.number - 1;
				while (k > front + 1 && isMark(doc, k)) k--;
				b = doc.line(k);
				to = Math.max(from, b.to);
				if (to === from && !insert) return [];
			}
			const got = replace(doc, from, to, insert, { typed: tr.isUserEvent("input.type") ? tr.startState.field(pending) : null, markdown: tr.isUserEvent("input.paste") });
			const effects = [...tr.effects];
			if (tr.isUserEvent("input.type") && insert && !insert.trim()) {
				// a space at the edge of a formatted passage can't be written as part of it, but what follows is meant to be
				const f = tr.startState.field(pending) ?? flagsAt(doc, from), after = tr.startState.changes(got.changes).apply(doc);
				if (flagsAt(after, got.cursor) !== f) effects.push(setPending.of(f));
			}
			if (tr.isUserEvent("input.type") && /^[*_~=>]$/.test(insert)) {
				// a sign that closes a format has been typed: what follows is outside it
				const after = tr.startState.changes(got.changes).apply(doc), line = after.lineAt(got.cursor), p = partOf(line.text), at = got.cursor - line.from - p.at;
				if (at > 0 && inlineOf(p).hidden[at - 1]) effects.push(setPending.of(toRuns(p.body.slice(0, at) + " x").pop()!.f));
			}
			return [{ changes: got.changes, selection: { anchor: got.cursor }, effects, userEvent: event, scrollIntoView: tr.scrollIntoView, annotations: whole.of(true) }];
		}
	}
	if (composing || (!tr.selection && !tr.docChanged)) return tr;
	const now = tr.newDoc, sel = tr.newSelection.main, was = tr.changes.mapPos(tr.startState.selection.main.head, 1), front = frontLines(now);
	const ahead = sel.head >= was;
	const head = settle(now, sel.head, ahead, front), anchor = sel.empty ? head : settle(now, sel.anchor, sel.anchor < sel.head, front);
	return head === sel.head && anchor === sel.anchor ? tr : [tr, { selection: EditorSelection.single(anchor, head), sequential: true }];
});

/** Formatting asked for with nothing selected: it waits for the next letter. */
const pending = StateField.define<number | null>({
	create: () => null,
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setPending)) return e.value;
		return tr.selection || tr.docChanged ? null : v;
	},
});

export const storyField = StateField.define<Story>({
	create: (s) => readStory(s.doc),
	update: (v, tr) => (tr.docChanged ? readStory(tr.newDoc) : v),
});
const nameField = StateField.define<string>({
	create: () => "",
	update: (v, tr) => tr.effects.reduce((n, e) => (e.is(setName) ? e.value : n), v),
});

// --- how lines look ---

/** Stands where a mark is: the room between two notes. */
class Seam extends WidgetType {
	constructor(readonly first: boolean, readonly titled: boolean, readonly hollow: boolean, readonly last: boolean) {
		super();
	}
	eq(o: Seam): boolean {
		return o.first === this.first && o.titled === this.titled && o.hollow === this.hollow && o.last === this.last;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("div");
		el.className = `lm-seam${this.first ? " is-first" : ""}${this.titled ? " is-titled" : ""}${this.hollow ? " is-hollow" : ""}${this.last ? " is-last" : ""}`;
		if (this.hollow) el.createSpan({ text: "Write here" });
		return el;
	}
	get estimatedHeight(): number {
		return (this.first ? 0 : 31) + (this.hollow ? 31 : 0);
	}
	ignoreEvent(e: Event): boolean {
		return !(this.hollow && e.type === "mousedown");
	}
}
/** The story's name over the page, when the note has no "# Title" of its own. */
class Name extends WidgetType {
	constructor(readonly name: string) {
		super();
	}
	eq(o: Name): boolean {
		return o.name === this.name;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("div");
		el.className = "lm-h1 is-name";
		el.textContent = this.name;
		return el;
	}
	get estimatedHeight(): number {
		return 152;
	}
}
const lineClass: Record<string, Decoration> = {};
const lineDeco = (c: string) => (lineClass[c] ??= Decoration.line({ class: c }));
const gone = Decoration.replace({ block: true });

function dress(state: EditorState): DecorationSet {
	const { doc } = state, story = state.field(storyField), b = new RangeSetBuilder<Decoration>();
	const start = story.front < doc.lines ? doc.line(story.front + 1).from : doc.length;
	if (story.front) b.add(0, doc.line(story.front).to, gone);
	if (story.title < 0) b.add(start, start, Decoration.widget({ widget: new Name(state.field(nameField)), block: true, side: -1 }));
	else b.add(doc.line(story.title + 1).from, doc.line(story.title + 1).from, lineDeco("lm-h1"));
	story.scenes.forEach((s, si) => {
		if (s.head >= 0) {
			const at = doc.line(s.head + 1).from;
			b.add(at, at, lineDeco(`lm-h2${si ? " lm-gap" : ""}${s.level === 1 ? " lm-part" : ""}${s.aside ? " lm-aside" : ""}${s.to === s.head + 1 ? " lm-last" : ""}`));
		}
		let fresh = true, ni = 0;
		for (let i = s.head >= 0 ? s.head + 1 : s.from; i < s.to; i++) {
			const line = doc.line(i + 1), last = i === s.to - 1;
			while (ni < s.notes.length && s.notes[ni].mark < i && s.notes[ni].from <= i) ni++;
			const n = s.notes[ni];
			if (n && n.mark === i) {
				b.add(line.from, line.to, Decoration.replace({ widget: new Seam(!ni, !!(n.title || n.color), n.from === n.to, last), block: true }));
				continue;
			}
			const orn = line.length < 24 && isOrnament(plainText(line.text));
			const c = (orn ? "lm-orn " : fresh ? "lm-first " : "") + (last ? "lm-last " : "") + (s.aside ? "lm-out" : "");
			if (c) b.add(line.from, line.from, lineDeco(c.trim()));
			if (line.length) fresh = orn;
		}
	});
	return b.finish();
}
const dressField = StateField.define<DecorationSet>({
	create: dress,
	update: (v, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setName)) ? dress(tr.state) : v),
	provide: (f) => EditorView.decorations.from(f),
});

const hide = Decoration.replace({});
const marks: Record<number, Decoration> = {};
const markDeco = (f: number) => (marks[f] ??= Decoration.mark({ class: ["lm-b", "lm-i", "lm-s", "lm-u", "lm-hl"].filter((_, i) => f & (1 << i)).join(" ") }));
/** Letters as they are formatted, without the signs that say so. */
const letters = ViewPlugin.fromClass(
	class implements PluginValue {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = this.build(view);
		}
		update(u: ViewUpdate): void {
			if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
		}
		build(view: EditorView): DecorationSet {
			const b = new RangeSetBuilder<Decoration>(), { doc } = view.state;
			for (const { from, to } of view.visibleRanges) {
				for (let pos = from; pos <= to; ) {
					const line = doc.lineAt(pos);
					pos = line.to + 1;
					const p = partOf(line.text);
					if (p.at) b.add(line.from, line.from + p.at, hide);
					const { flags, hidden, plain } = inlineOf(p);
					if (!plain) {
						const at = line.from + p.at;
						for (let i = 0; i < p.body.length; ) {
							let j = i + 1;
							while (j < p.body.length && hidden[j] === hidden[i] && (hidden[i] || flags[j] === flags[i])) j++;
							if (hidden[i]) b.add(at + i, at + j, hide);
							else if (flags[i]) b.add(at + i, at + j, markDeco(flags[i]));
							i = j;
						}
					}
					if (p.at + p.body.length < line.length) b.add(line.from + p.at + p.body.length, line.to, hide);
				}
			}
			return b.finish();
		}
	},
	{ decorations: (v) => v.decorations },
);

// --- finding words ---

interface Found { query: string; hits: { from: number; to: number }[]; deco: DecorationSet }
const fold = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
function search(doc: Text, query: string): Found {
	const hits: Found["hits"] = [], q = fold(query), b = new RangeSetBuilder<Decoration>(), front = frontLines(doc);
	if (q) {
		for (let n = front + 1; n <= doc.lines; n++) {
			const line = doc.line(n);
			if (markOf(line.text)) continue;
			const p = partOf(line.text), shown = plainText(p.body), hay = fold(shown);
			if (hay.length !== shown.length) continue; // a letter that has no lower case of its own length
			for (let i = hay.indexOf(q); i >= 0; i = hay.indexOf(q, i + q.length)) {
				const from = skipRight(doc, line.from + p.at + sourceAt(p.body, i)), to = line.from + p.at + sourceAt(p.body, i + q.length);
				hits.push({ from, to });
				b.add(from, to, Decoration.mark({ class: "lm-hit" }));
			}
		}
	}
	return { query, hits, deco: b.finish() };
}
const foundField = StateField.define<Found>({
	create: () => ({ query: "", hits: [], deco: Decoration.none }),
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setQuery)) return search(tr.newDoc, e.value);
		return tr.docChanged && v.query ? search(tr.newDoc, v.query) : v;
	},
	provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

// --- keys ---

const nextText = (doc: Text, n: number, d: number, front: number): number => {
	for (n += d; n > front && n <= doc.lines; n += d) if (!isMark(doc, n)) return n;
	return 0;
};
function step(view: EditorView, right: boolean, extend: boolean, group: boolean): boolean {
	const { doc, selection } = view.state, sel = selection.main;
	const forward = right === (view.textDirectionAt(sel.head) === 0);
	let to: number;
	if (!sel.empty && !extend && !group) to = forward ? sel.to : sel.from;
	else {
		const line = doc.lineAt(sel.head), p = partOf(line.text), a = line.from + p.at, b = a + p.body.length;
		const from = forward ? skipRight(doc, sel.head) : sel.head;
		if (forward ? from >= b : from <= a) {
			const n = nextText(doc, line.number, forward ? 1 : -1, frontLines(doc));
			if (!n) to = sel.head;
			else {
				const l = doc.line(n), q = partOf(l.text);
				to = l.from + q.at + (forward ? 0 : q.body.length);
			}
		} else to = Math.max(a, Math.min(b, group ? view.moveByGroup(EditorSelection.cursor(from), right).head : line.from + findClusterBreak(line.text, from - line.from, forward)));
	}
	view.dispatch({ selection: extend ? EditorSelection.single(sel.anchor, to) : EditorSelection.single(to), scrollIntoView: true, userEvent: "select" });
	return true;
}

function remove(view: EditorView, forward: boolean, group: boolean): boolean {
	const { state } = view, { doc } = state, sel = state.selection.main;
	if (state.readOnly) return true;
	if (!sel.empty) {
		view.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: "delete.selection", scrollIntoView: true });
		return true;
	}
	const line = doc.lineAt(sel.head), p = partOf(line.text), a = line.from + p.at, b = a + p.body.length;
	const from = forward ? skipRight(doc, sel.head) : sel.head;
	if (forward ? from < b : from > a) {
		const to = Math.max(a, Math.min(b, group ? view.moveByGroup(EditorSelection.cursor(from), forward === (view.textDirectionAt(from) === 0)).head : line.from + findClusterBreak(line.text, from - line.from, forward)));
		view.dispatch({ changes: { from: Math.min(from, to), to: Math.max(from, to) }, userEvent: forward ? "delete.forward" : "delete.backward", scrollIntoView: true });
		return true;
	}
	// at the edge of a paragraph
	const story = state.field(storyField), n = line.number, at = noteAt(story, n - 1);
	const cut = (x: number, y: number) => (view.dispatch({ changes: { from: x, to: y }, userEvent: forward ? "delete.forward" : "delete.backward", scrollIntoView: true }), true);
	const cutLine = () => (view.dispatch({ changes: toChanges(doc, [{ at: n - 1, del: 1, ins: [] }]), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "delete", scrollIntoView: true }), true);
	if (forward) {
		if (n === doc.lines) return true;
		if (isMark(doc, n + 1)) {
			const next = noteAt(story, n);
			if (next && next[1] > 0) apply(view, joinNote(story, linesOf(doc), next), { was: sel.head });
			return true;
		}
		if (p.head || headingOf(doc.line(n + 1).text)) return true;
		return cut(line.to, line.to + 1);
	}
	if (n - 1 <= story.front) return true;
	if (p.head) return p.body.trim() || n - 1 === story.title ? true : cutLine(); // a scene with a name isn't undone by one key
	const note = at && at[1] >= 0 ? story.scenes[at[0]].notes[at[1]] : null;
	const above = doc.line(n - 1);
	if (isMark(doc, n - 1) || headingOf(above.text)) {
		if (at && at[1] > 0) {
			const back = nextText(doc, n, -1, story.front), end = back ? doc.line(back).to : 0;
			apply(view, joinNote(story, linesOf(doc), at), !line.length && back ? { was: end } : undefined);
		} else if (!line.length && note && note.to - note.from > 1) cutLine();
		return true;
	}
	return cut(above.to, line.from);
}

function enter(view: EditorView): boolean {
	const { state } = view, { doc } = state, sel = state.selection.main;
	const line = doc.lineAt(sel.head), p = partOf(line.text);
	if (!p.head || !sel.empty) {
		const f = state.field(pending) ?? flagsAt(doc, sel.from), end = sel.to >= doc.lineAt(sel.to).to;
		view.dispatch({ changes: { from: sel.from, to: sel.to, insert: "\n" }, userEvent: "input", scrollIntoView: true, effects: f && end ? setPending.of(f) : [] });
		return true;
	}
	// from a heading into the writing under it
	const cut = sel.head - line.from - p.at;
	if (cut <= 0 && p.body) return true;
	const story = state.field(storyField), tail = toRuns(p.body, cut), n = line.number;
	const s = story.scenes.find((x) => x.head === n - 1), first = s?.notes[0];
	const into = s ? (first ? first.from : s.to) : n;
	const there = first && first.to > first.from ? doc.line(first.from + 1) : !s && n < doc.lines ? doc.line(n + 1) : null;
	if (!lengthOf(tail) && there && !there.length) {
		view.dispatch({ selection: { anchor: there.from }, scrollIntoView: true });
		return true;
	}
	const text = toMarkdown(tail), name = toMarkdown(toRuns(p.body, 0, cut), false);
	const edits: LineEdit[] = [{ at: into, del: 0, ins: [text] }];
	if (lengthOf(tail)) edits.push({ at: n - 1, del: 1, ins: [line.text.slice(0, p.at) + name + line.text.slice(p.at + p.body.length)] });
	const changes = state.changes(toChanges(doc, edits)), after = changes.apply(doc);
	view.dispatch({ changes, selection: { anchor: after.line(into + 1).from }, annotations: whole.of(true), userEvent: "input", scrollIntoView: true });
	return true;
}

function toggle(view: EditorView, bit: number): boolean {
	const { state } = view, { doc } = state, sel = state.selection.main;
	if (sel.empty) {
		const f = state.field(pending) ?? flagsAt(doc, sel.head);
		view.dispatch({ effects: setPending.of(f ^ bit) });
		return true;
	}
	const spans: { line: { from: number; text: string }; p: Part; a: number; b: number }[] = [];
	let all = true;
	for (let n = doc.lineAt(sel.from).number; n <= doc.lineAt(sel.to).number; n++) {
		const line = doc.line(n), p = partOf(line.text);
		if (markOf(line.text) || p.head) continue;
		const a = shownAt(p.body, Math.max(0, sel.from - line.from)), b = shownAt(p.body, Math.min(p.body.length, sel.to - line.from));
		if (a >= b) continue;
		spans.push({ line, p, a, b });
		let i = 0;
		for (const r of toRuns(p.body)) for (const c of r.text) {
			if (i >= a && i < b && !/\s/.test(c) && !(r.f & bit)) all = false;
			i += c.length;
		}
	}
	if (!spans.length) return true;
	const changes = spans.map(({ line, p, a, b }) => {
		const out: Run[] = [];
		let i = 0;
		for (const r of toRuns(p.body)) {
			const cut = (x: number, y: number, f: number) => x < y && out.push({ text: r.text.slice(x - i, y - i), f });
			const end = i + r.text.length;
			cut(i, Math.min(end, a), r.f);
			cut(Math.max(i, a), Math.min(end, b), all ? r.f & ~bit : r.f | bit);
			cut(Math.max(i, b), end, r.f);
			i = end;
		}
		return { from: line.from, to: line.from + line.text.length, insert: toMarkdown(join(out)) };
	});
	const set = state.changes(changes), after = set.apply(doc);
	const place = (pos: number, right: boolean) => {
		const line = doc.lineAt(pos), p = partOf(line.text);
		if (p.head || markOf(line.text)) return set.mapPos(pos, right ? 1 : -1);
		const now = after.line(line.number), at = now.from + sourceAt(now.text, shownAt(p.body, pos - line.from));
		return right ? skipRight(after, at) : at;
	};
	const x = place(sel.from, true), y = place(sel.to, false);
	view.dispatch({ changes: set, selection: sel.anchor < sel.head ? EditorSelection.single(x, y) : EditorSelection.single(y, x), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "input.format" });
	return true;
}

/** Do a change of whole lines, as one step of undo. The cursor goes to the line of the move, or to a place given in the new text, or stays at one of the old. */
export function apply(view: EditorView, move: Move | null, cursor?: number | { was: number }, focus = true): boolean {
	if (!move || !move.edits.length) return false;
	const { doc } = view.state, changes = view.state.changes(toChanges(doc, move.edits));
	const after = changes.apply(doc), line = after.line(Math.min(after.lines, Math.max(1, move.line + 1)));
	const anchor = cursor === undefined ? line.from + partOf(line.text).at : Math.min(after.length, typeof cursor === "number" ? cursor : changes.mapPos(cursor.was, 1));
	view.dispatch({ changes, selection: { anchor: settle(after, anchor, true) }, annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom", effects: focus ? EditorView.scrollIntoView(anchor, { y: "nearest", yMargin: 60 }) : [] });
	return true;
}

export function split(view: EditorView): boolean {
	const { state } = view, got = splitAt(state.field(storyField), state.doc, state.selection.main.head, halves);
	if (!got) return true;
	view.dispatch({ changes: got.changes, selection: { anchor: got.pos }, annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom.split", scrollIntoView: true });
	return true;
}
const halves = (line: string, at: number): [string, string] => {
	const raw: [string, string] = [line.slice(0, at), line.slice(at)];
	const a = toRuns(line, 0, at), b = toRuns(line, at);
	const second = sameRuns(toRuns(raw[1]), b) ? raw[1] : toMarkdown(b, false);
	return [sameRuns(toRuns(raw[0]), a) ? raw[0] : toMarkdown(a, false), headingOf(second) || markOf(second) ? escapeStart(second.replace(/^%%/, "\\%%")) : second];
};

/** One place up or down: past a note, or over the edge of a scene. */
export function nudge(view: EditorView, d: number): boolean {
	const { state } = view, { doc } = state, story = state.field(storyField), pos = state.selection.main.head;
	const at = noteAt(story, doc.lineAt(pos).number - 1);
	if (!at || at[1] < 0) return true;
	const [s, n] = at, note = story.scenes[s].notes[n], into = pos - doc.line(note.from + 1).from;
	let to: At;
	if (d < 0) to = n > 0 ? [s, n - 1] : [s - 1, story.scenes[s - 1]?.notes.length ?? 0];
	else to = n < story.scenes[s].notes.length - 1 ? [s, n + 2] : [s + 1, 0];
	if (!story.scenes[to[0]]) return true;
	const move = moveNote(story, linesOf(doc), at, to);
	if (!move) return true;
	const after = state.changes(toChanges(doc, move.edits)).apply(doc);
	return apply(view, move, after.line(move.line + 1).from + into);
}

const keys = Prec.high(
	keymap.of([
		{ key: "ArrowLeft", run: (v) => step(v, false, false, false), shift: (v) => step(v, false, true, false) },
		{ key: "ArrowRight", run: (v) => step(v, true, false, false), shift: (v) => step(v, true, true, false) },
		{ key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: (v) => step(v, false, false, true), shift: (v) => step(v, false, true, true) },
		{ key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: (v) => step(v, true, false, true), shift: (v) => step(v, true, true, true) },
		{ key: "Backspace", run: (v) => remove(v, false, false), shift: (v) => remove(v, false, false) },
		{ key: "Delete", run: (v) => remove(v, true, false) },
		{ key: "Mod-Backspace", mac: "Alt-Backspace", run: (v) => remove(v, false, true) },
		{ key: "Mod-Delete", mac: "Alt-Delete", run: (v) => remove(v, true, true) },
		{ key: "Enter", run: enter, shift: enter },
		{ key: "Mod-Enter", run: split },
		{ key: "Alt-ArrowUp", run: (v) => nudge(v, -1) },
		{ key: "Alt-ArrowDown", run: (v) => nudge(v, 1) },
		{ key: "Mod-b", run: (v) => toggle(v, B) },
		{ key: "Mod-i", run: (v) => toggle(v, I) },
		{ key: "Mod-u", run: (v) => toggle(v, U) },
		{
			key: "Mod-a",
			run: (v) => {
				const { doc } = v.state;
				v.dispatch({ selection: EditorSelection.single(settle(doc, 0, true), settle(doc, doc.length, false)), userEvent: "select" });
				return true;
			},
		},
		{ key: "Tab", run: () => true },
	]),
);

// --- copying and pasting ---

const OWN = "text/x-yarn-loom";
function copyOut(state: EditorState): { plain: string; html: string; own: string } {
	const { from, to } = state.selection.main, { doc } = state, plain: string[] = [], html: string[] = [], own: string[] = [];
	const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
		const line = doc.line(n), p = partOf(line.text);
		if (markOf(line.text)) {
			own.push(line.text);
			continue;
		}
		const a = Math.max(0, from - line.from - p.at), b = Math.max(a, Math.min(p.body.length, to - line.from - p.at)), runs = toRuns(p.body, a, b);
		const full = p.head && b - a === p.body.length;
		plain.push(runs.map((r) => r.text).join(""));
		own.push((full ? line.text.slice(0, p.at) : "") + (a === 0 && b === p.body.length ? p.body : toMarkdown(runs, false)));
		const tag = full ? "h" + Math.min(6, p.at - 1) : "p";
		html.push(`<${tag}>${runs.map((r) => ((s) => ((s = r.f & U ? `<u>${s}</u>` : s), (s = r.f & I ? `<i>${s}</i>` : s), r.f & B ? `<b>${s}</b>` : s))(esc(r.text))).join("")}</${tag}>`);
	}
	return { plain: plain.join("\n"), html: html.join(""), own: own.join("\n") };
}
function pasteIn(view: EditorView, data: DataTransfer): boolean {
	const own = data.getData(OWN), html = data.getData("text/html"), text = data.getData("text/plain");
	let lines: string[];
	if (own) lines = own.split("\n");
	else if (html) lines = readHtml(html).paras.map(lineOf);
	else lines = readPlain(text.replace(/\n$/, "")).paras.map((p) => (p.runs.length ? toMarkdown(p.runs) : ""));
	if (!own && html && !lines.some((l) => l.trim())) lines = readPlain(text).paras.map((p) => (p.runs.length ? toMarkdown(p.runs) : ""));
	if (!lines.some((l) => l)) return !!(own || html || text);
	const { doc, selection } = view.state, { from, to } = selection.main;
	const a = doc.lineAt(from), pa = partOf(a.text), own1 = (l: string) => !!(headingOf(l) || markOf(l));
	// a heading or a mark needs a line of its own
	if (pa.head && lines.length === 1 && own1(lines[0])) lines = [partOf(lines[0]).body];
	else {
		if (own1(lines[0]) && (pa.head || from > a.from)) lines.unshift("");
		if (own1(lines[lines.length - 1])) lines.push("");
	}
	view.dispatch({ changes: { from, to, insert: lines.join("\n") }, userEvent: "input.paste", scrollIntoView: true });
	return true;
}
const clipboard = Prec.high(
	EditorView.domEventHandlers({
		copy: (e, v) => {
			if (!e.clipboardData) return false;
			e.preventDefault();
			if (v.state.selection.main.empty) return true;
			const { plain, html, own } = copyOut(v.state);
			e.clipboardData.setData("text/plain", plain);
			e.clipboardData.setData("text/html", html);
			e.clipboardData.setData(OWN, own);
			return true;
		},
		cut: (e, v) => {
			if (!e.clipboardData) return false;
			e.preventDefault();
			if (v.state.selection.main.empty) return true;
			const { plain, html, own } = copyOut(v.state);
			e.clipboardData.setData("text/plain", plain);
			e.clipboardData.setData("text/html", html);
			e.clipboardData.setData(OWN, own);
			const { from, to } = v.state.selection.main;
			v.dispatch({ changes: { from, to }, userEvent: "delete.cut", scrollIntoView: true });
			return true;
		},
		paste: (e, v) => {
			if (!e.clipboardData) return false;
			e.preventDefault();
			return pasteIn(v, e.clipboardData);
		},
		// dragging a selection about by accident is how sentences get lost
		dragstart: (e) => {
			e.preventDefault();
			return true;
		},
		drop: (e, v) => {
			e.preventDefault();
			const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
			if (pos === null || !e.dataTransfer) return true;
			v.dispatch({ selection: { anchor: pos } });
			pasteIn(v, e.dataTransfer);
			return true;
		},
	}),
);

// --- the paper, and what stands in its margins ---

const words = (s: string) => plainText(s).trim().split(/\s+/).slice(0, 7).join(" ") + (plainText(s).trim().split(/\s+/).length > 7 ? "…" : "");
/** What a note goes by: its title, or how it begins. */
export function nameOf(doc: Text, n: { title: string; from: number; to: number }): { text: string; own: boolean } {
	if (n.title) return { text: n.title, own: true };
	for (let i = n.from; i < n.to; i++) {
		const t = doc.line(i + 1).text;
		if (/\S/.test(t)) return { text: words(t), own: false };
	}
	return { text: "Nothing written yet", own: false };
}

interface Box { key: string; cls: string; top: number; left: number; width?: number; height?: number }
interface Tab { key: string; at: At; pos: number; top: number; max: number; title: string; color: string; inside: boolean }
interface Shot {
	boxes: Box[];
	tabs: Tab[];
	/** The seam under the mouse. */
	pill: { top: number; at: At; join: boolean } | null;
	slot: number | null;
	split: number | null;
	grip: { top: number; at: At } | null;
	left: number;
	width: number;
	narrow: boolean;
}

const PAD = 90;
class Margins implements PluginValue {
	private under: HTMLElement;
	private over: HTMLElement;
	private hover: { y: number } | null = null;
	private drag: { at: At; y: number; to: At | null; ghost: HTMLElement } | null = null;
	private editing: { el: HTMLElement; pos: number; tab: Tab } | null = null;
	private tabs = new Map<string, HTMLElement>();
	private pill: HTMLElement;
	private splitter: HTMLElement;
	private grip: HTMLElement;
	private slot: HTMLElement;
	private last = "";
	private stop = new AbortController();
	private scrolling = 0;

	constructor(private view: EditorView, private host: PageHost) {
		const s = view.scrollDOM;
		this.under = document.createElement("div");
		this.under.className = "lm-under";
		this.over = document.createElement("div");
		this.over.className = "lm-over";
		s.prepend(this.under);
		s.append(this.over);
		// what stands in the margins doesn't take the cursor out of the text
		this.over.addEventListener("mousedown", (e) => (e.target as HTMLElement).isContentEditable || e.preventDefault());
		this.pill = this.over.createDiv({ cls: "lm-pill" });
		this.splitter = this.button(this.over, "lm-split", "separator-horizontal", "Split here", () => split(this.view));
		this.grip = this.over.createDiv({ cls: "lm-grip", attr: { "aria-label": "Drag to move this note" } });
		host.icon(this.grip, "grip-vertical");
		this.slot = this.over.createDiv({ cls: "lm-slot" });
		const sig = { signal: this.stop.signal };
		s.addEventListener("mousemove", (e) => {
			const y = e.clientY - s.getBoundingClientRect().top + s.scrollTop;
			this.hover = { y };
			this.measure();
		}, sig);
		s.addEventListener("mouseleave", () => ((this.hover = null), this.measure()), sig);
		s.addEventListener("scroll", () => this.hover && ((this.hover = null), this.measure()), sig);
		view.contentDOM.addEventListener("keydown", () => this.hover && ((this.hover = null), this.measure()), sig);
		this.grip.addEventListener("pointerdown", (e) => this.lift(e), sig);
		this.measure();
	}
	private button(into: HTMLElement, cls: string, icon: string, text: string, run: () => void): HTMLElement {
		const b = into.createEl("button", { cls: "lm-tool " + cls, attr: { "aria-label": text } });
		this.host.icon(b.createSpan({ cls: "lm-ic" }), icon);
		b.createSpan({ cls: "lm-t", text });
		b.addEventListener("mousedown", (e) => e.preventDefault());
		b.addEventListener("click", run);
		return b;
	}
	destroy(): void {
		this.stop.abort();
		this.drag?.ghost.remove();
		cancelAnimationFrame(this.scrolling);
		this.under.remove();
		this.over.remove();
	}
	update(u: ViewUpdate): void {
		if (this.editing && u.docChanged) this.editing.pos = u.changes.mapPos(this.editing.pos, 1);
		if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.viewportChanged) this.measure();
	}
	measure(): void {
		this.view.requestMeasure({ key: this, read: (v) => this.read(v), write: (shot) => this.write(shot) });
	}

	private read(view: EditorView): Shot {
		const { state } = view, { doc } = state, story = state.field(storyField), sc = view.scrollDOM;
		const box = sc.getBoundingClientRect(), paper = view.contentDOM.getBoundingClientRect();
		const left = paper.left - box.left + sc.scrollLeft, width = paper.width, base = view.documentTop - box.top + sc.scrollTop;
		const narrow = left < 150;
		const block = (line: number) => view.lineBlockAt(doc.line(line + 1).from);
		const top = (line: number) => base + block(line).top, bottom = (line: number) => base + block(line).bottom;
		const pad = parseFloat(getComputedStyle(view.contentDOM).getPropertyValue("--lm-pad")) || PAD;
		const shot: Shot = { boxes: [], tabs: [], pill: null, slot: null, split: null, grip: null, left, width, narrow };
		const a = doc.lineAt(view.viewport.from).number - 1, z = doc.lineAt(view.viewport.to).number - 1;
		const sel = state.selection.main, cur = view.hasFocus && !this.drag ? noteAt(story, doc.lineAt(sel.head).number - 1) : null;
		const y = this.drag ? null : this.hover?.y ?? null;
		const add = (key: string, cls: string, t: number, b: number, l = left, w = width) => shot.boxes.push({ key, cls, top: t, left: l, width: w, height: b - t });
		const drops: { y: number; to: At }[] = [];
		if (!story.scenes.length) add("s0", "lm-sheet is-top", base, base + view.contentHeight - view.documentPadding.top - view.documentPadding.bottom);
		story.scenes.forEach((s, si) => {
			if (s.to - 1 < a || s.from > z) return;
			const end = bottom(Math.max(s.from, s.to - 1)), start = si ? top(s.from) + 34 : base;
			add("s" + si, "lm-sheet" + (si ? "" : " is-top") + (s.aside ? " is-aside" : ""), start, end);
			s.notes.forEach((n, ni) => {
				const head = n.mark < 0 ? n.from : n.mark;
				if (n.to - 1 < a - 1 || head > z + 1) return;
				const hollow = n.from === n.to, active = !!cur && cur[0] === si && cur[1] === ni;
				const seam = ni ? top(n.mark) + 15 : 0; // the middle of the room between this note and the one above
				const first = hollow ? top(n.mark) + (ni ? 31 : 0) : top(n.from), foot = bottom(hollow ? n.mark : n.to - 1);
				const lastOne = ni === s.notes.length - 1;
				if (ni && !active && !(cur && cur[0] === si && cur[1] === ni - 1)) add(`l${si}.${ni}`, "lm-line", seam, seam + 1, left + pad, width - 2 * pad);
				if (active) {
					const up = first - 12, down = lastOne ? end : foot + 13;
					add("cut-a", "lm-cut", up - 5, up);
					if (!lastOne) add("cut-b", "lm-cut", down, down + 5);
					add("act", "lm-act" + (lastOne ? " is-last" : ""), up, down);
					shot.grip = { top: first + 6, at: [si, ni] };
					if (sel.empty && view.hasFocus) {
						const c = view.coordsAtPos(sel.head);
						const line = doc.lineAt(sel.head);
						const begins = line.number - 1 === n.from && sel.head <= line.from, over = !line.length && n.to - n.from === 1;
						if (c && !begins && !over) shot.split = (c.top + c.bottom) / 2 - box.top + sc.scrollTop;
					}
				}
				const hovered = y !== null && y >= first - 15 && y < foot + (lastOne ? 0 : 15);
				if (n.title || n.color || hovered || active) {
					const inside = narrow;
					if (!inside || n.mark >= 0) shot.tabs.push({ key: `${si}.${ni}`, at: [si, ni], pos: doc.line(head + 1).from, top: inside ? (ni ? seam - 15 : first - 31) : first, max: Math.max(1, Math.floor((foot - first) / 25)), title: n.title, color: n.color, inside });
				}
				if (y !== null && ni && Math.abs(y - seam) < (this.pill.hasClass("is-on") ? 21 : 15)) shot.pill = { top: seam, at: [si, ni], join: true };
				if (y !== null && lastOne && y > foot - 34 && y < foot + 4 && !shot.pill) shot.pill = { top: foot - 17, at: [si, ni + 1], join: false };
				if (this.drag) {
					drops.push({ y: ni ? seam : first - 8, to: [si, ni] });
					if (lastOne) drops.push({ y: foot - 22, to: [si, ni + 1] });
				}
			});
			if (this.drag && !s.notes.length) drops.push({ y: end - 20, to: [si, 0] });
		});
		if (this.drag) {
			const at = this.drag.y - box.top + sc.scrollTop;
			drops.sort((p, q) => Math.abs(p.y - at) - Math.abs(q.y - at));
			this.drag.to = drops[0]?.to ?? null;
			shot.slot = drops[0]?.y ?? null;
		}
		return shot;
	}

	private write(shot: Shot): void {
		const px = (n: number) => Math.round(n * 2) / 2 + "px";
		const root = this.view.dom;
		if (root.hasClass("is-narrow") !== shot.narrow) {
			root.toggleClass("is-narrow", shot.narrow);
			this.view.requestMeasure(); // the titles take other room now
		}
		const sig = JSON.stringify(shot.boxes);
		if (sig !== this.last) {
			this.last = sig;
			const have = new Map(Array.from(this.under.children).map((c) => [(c as HTMLElement).dataset.k!, c as HTMLElement]));
			for (const b of shot.boxes) {
				let el = have.get(b.key);
				if (!el) {
					el = this.under.createDiv();
					el.dataset.k = b.key;
				}
				have.delete(b.key);
				el.className = b.cls;
				el.style.cssText = `top:${px(b.top)};left:${px(b.left)};width:${px(b.width!)};height:${px(b.height!)}`;
			}
			have.forEach((el) => el.remove());
		}
		const right = shot.left + shot.width;
		const seen = new Set<string>();
		for (const t of shot.tabs) {
			seen.add(t.key);
			let el = this.tabs.get(t.key);
			if (el && this.editing?.el === el) continue;
			if (!el) {
				el = this.over.createDiv({ cls: "lm-tab" });
				this.tabs.set(t.key, el);
				const me = el;
				el.addEventListener("click", () => this.edit(me));
				el.addEventListener("contextmenu", (e) => {
					const tab = (me as unknown as { tab: Tab }).tab;
					e.preventDefault();
					this.host.menu(e, tab.at, "title");
				});
			}
			(el as unknown as { tab: Tab }).tab = t;
			el.toggleClass("is-none", !t.title);
			el.toggleClass("is-inside", t.inside);
			if (t.color) el.dataset.color = t.color;
			else delete el.dataset.color;
			const text = t.title || (t.color ? "" : "Add title");
			if (el.textContent !== text) el.textContent = text;
			el.style.top = px(t.top);
			el.style.setProperty("--lines", String(t.max));
			if (t.inside) {
				el.style.right = "";
				el.style.left = `calc(${px(shot.left)} + var(--lm-pad))`;
				el.style.maxWidth = `calc(${px(shot.width)} - 2 * var(--lm-pad))`;
			} else {
				el.style.left = "";
				el.style.right = `calc(100% - ${px(shot.left)})`;
				el.style.maxWidth = px(Math.min(300, shot.left - 14));
			}
		}
		this.tabs.forEach((el, k) => {
			if (seen.has(k) || this.editing?.el === el) return;
			el.remove();
			this.tabs.delete(k);
		});
		// a title over two lines is as wide as its lines, not as the margin
		const fresh: [HTMLElement, string][] = [];
		for (const t of shot.tabs) {
			const el = this.tabs.get(t.key)!, fit = [el.textContent, el.style.maxWidth, t.inside, this.view.defaultLineHeight].join();
			if (this.editing?.el === el || el.dataset.fit === fit) continue;
			el.dataset.fit = fit;
			el.style.width = "";
			if (!t.inside && t.title) fresh.push([el, ""]);
		}
		for (const f of fresh) {
			const r = document.createRange();
			r.selectNodeContents(f[0]);
			const box = r.getBoundingClientRect(), cs = getComputedStyle(f[0]);
			if (box.height > 1.5 * parseFloat(cs.lineHeight)) f[1] = Math.ceil(box.width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) + 1 + "px";
		}
		for (const [el, w] of fresh) el.style.width = w;
		const p = shot.pill;
		this.pill.toggleClass("is-on", !!p);
		this.slot.toggleClass("is-on", shot.slot !== null || !!(p && p.join));
		const slotAt = shot.slot ?? p?.top;
		if (slotAt !== undefined && slotAt !== null) this.slot.style.cssText = `top:${px(slotAt - 1)};left:${px(shot.left)};width:${px(shot.width)}`;
		if (p) {
			const key = p.at.join() + p.join;
			if (this.pill.dataset.k !== key) {
				this.pill.dataset.k = key;
				this.pill.empty();
				this.button(this.pill, "", "plus", "Add note", () => {
					const { state } = this.view;
					this.hover = null;
					apply(this.view, addNote(state.field(storyField), linesOf(state.doc), p.at));
					this.view.focus();
				});
				if (p.join)
					this.button(this.pill, "", "fold-vertical", "Join", () => {
						const { state } = this.view;
						this.hover = null;
						apply(this.view, joinNote(state.field(storyField), linesOf(state.doc), p.at));
						this.view.focus();
					});
			}
			this.pill.style.top = px(p.top);
			this.pill.style.left = shot.narrow ? "" : px(right + 14);
			this.pill.style.right = shot.narrow ? `calc(100% - ${px(right - 10)})` : "";
		}
		this.splitter.toggleClass("is-on", shot.split !== null && !p);
		if (shot.split !== null) {
			this.splitter.style.top = px(shot.split);
			this.splitter.style.left = px(shot.narrow ? right - 46 : right + 22);
		}
		this.grip.toggleClass("is-on", !!shot.grip);
		if (shot.grip) {
			this.grip.style.top = px(shot.grip.top);
			this.grip.style.left = px(shot.left + (shot.narrow ? 6 : 30));
			(this.grip as unknown as { at: At }).at = shot.grip.at;
		}
	}

	/** Write a note's title where it stands. */
	private edit(el: HTMLElement): void {
		if (this.editing) return;
		const tab = (el as unknown as { tab: Tab }).tab;
		this.editing = { el, pos: tab.pos, tab };
		el.textContent = tab.title;
		el.style.width = el.dataset.fit = "";
		el.removeClass("is-none");
		el.addClass("is-editing");
		el.contentEditable = "plaintext-only";
		el.focus();
		const range = document.createRange();
		range.selectNodeContents(el);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(range);
		const end = (keep: boolean, back: boolean) => {
			const e = this.editing;
			if (e?.el !== el) return;
			this.editing = null;
			ac.abort();
			const text = el.textContent ?? "";
			el.contentEditable = "false";
			el.removeClass("is-editing");
			if (keep) {
				const { doc } = this.view.state, story = this.view.state.field(storyField);
				const at = noteAt(story, doc.lineAt(Math.min(e.pos, doc.length)).number - 1);
				if (at && at[1] >= 0) change(this.view, setTitle(story, at, text));
			}
			if (back) this.view.focus();
			this.measure();
		};
		const ac = new AbortController();
		el.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter" || e.key === "Escape") {
				e.preventDefault();
				end(e.key === "Enter", true);
			}
		}, ac);
		el.addEventListener("blur", () => end(true, false), ac);
	}
	/** Begin writing the title of a note that may not show one yet. */
	editTitle(at: At): void {
		const key = at.join("."), go = () => {
			const el = this.tabs.get(key);
			if (el) this.edit(el);
		};
		if (this.tabs.has(key)) return go();
		window.setTimeout(go, 60);
	}

	private lift(e: PointerEvent): void {
		if (e.button) return;
		e.preventDefault();
		const at = (this.grip as unknown as { at: At }).at, { state } = this.view, start = { x: e.clientX, y: e.clientY };
		const n = state.field(storyField).scenes[at[0]]?.notes[at[1]];
		if (!n) return;
		const ac = new AbortController();
		const move = (m: PointerEvent) => {
			if (!this.drag) {
				if (Math.hypot(m.clientX - start.x, m.clientY - start.y) < 5) return;
				const name = nameOf(state.doc, n), root = this.view.dom.closest<HTMLElement>(".lm-root") ?? document.body;
				const ghost = root.createDiv({ cls: "lm-card is-lifted" + (name.own ? "" : " is-untitled") });
				ghost.createEl("b", { text: name.text });
				if (n.color) ghost.dataset.color = n.color;
				this.drag = { at, y: m.clientY, to: null, ghost };
				root.addClass("is-dragging");
				this.roll();
			}
			this.drag.y = m.clientY;
			const r = this.drag.ghost.offsetParent?.getBoundingClientRect();
			this.drag.ghost.style.left = m.clientX - (r?.left ?? 0) + 8 + "px";
			this.drag.ghost.style.top = m.clientY - (r?.top ?? 0) - 24 + "px";
			this.measure();
		};
		const end = (drop: boolean) => {
			ac.abort();
			const d = this.drag;
			this.drag = null;
			cancelAnimationFrame(this.scrolling);
			this.view.dom.closest(".lm-root")?.removeClass("is-dragging");
			d?.ghost.remove();
			// anything that came in meanwhile has put the notes in other places
			if (d && drop && d.to && this.view.state.doc.eq(state.doc)) {
				apply(this.view, moveNote(this.view.state.field(storyField), linesOf(this.view.state.doc), d.at, d.to));
				this.view.focus();
			}
			this.measure();
		};
		window.addEventListener("pointermove", move, ac);
		window.addEventListener("pointerup", () => end(true), ac);
		window.addEventListener("pointercancel", () => end(false), ac);
		window.addEventListener("keydown", (k) => k.key === "Escape" && (k.preventDefault(), k.stopPropagation(), end(false)), { signal: ac.signal, capture: true });
	}
	/** The page rolls on while a note is held near its edge. */
	private roll(): void {
		const s = this.view.scrollDOM, step = () => {
			if (!this.drag) return;
			const r = s.getBoundingClientRect(), up = r.top + 130 - this.drag.y, down = this.drag.y - (r.bottom - 150);
			const by = up > 0 ? -Math.min(26, up / 5) : down > 0 ? Math.min(26, down / 5) : 0;
			if (by) {
				s.scrollTop += by;
				this.measure();
			}
			this.scrolling = requestAnimationFrame(step);
		};
		this.scrolling = requestAnimationFrame(step);
	}
}

/** Edits that don't move the cursor. */
export function change(view: EditorView, edits: LineEdit[]): boolean {
	if (!edits.length) return false;
	view.dispatch({ changes: toChanges(view.state.doc, edits), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom" });
	return true;
}

/** The smallest stretch in which two texts differ. */
function difference(a: string, b: string): { from: number; to: number; insert: string } | null {
	if (a === b) return null;
	let i = 0, x = a.length, y = b.length;
	while (i < x && i < y && a.charCodeAt(i) === b.charCodeAt(i)) i++;
	while (x > i && y > i && a.charCodeAt(x - 1) === b.charCodeAt(y - 1)) x--, y--;
	return { from: i, to: x, insert: b.slice(i, y) };
}

export class LoomPage {
	readonly view: EditorView;
	private margins;
	/** How the file ends its lines, so that saving doesn't change them all. */
	private eol = "\n";
	/** The file as it was read: as long as nobody writes, that is what it stays, to the last sign. */
	private read = { doc: Text.empty, raw: "" };

	constructor(parent: HTMLElement, private host: PageHost, private spell: boolean) {
		this.margins = ViewPlugin.define((v) => new Margins(v, host));
		this.view = new EditorView({ parent, state: this.fresh("", "") });
	}
	private fresh(text: string, name: string): EditorState {
		const { host } = this;
		const extensions: Extension[] = [
			keeper, pending, storyField, nameField.init(() => name), dressField, foundField, letters, keys, clipboard,
			history({ newGroupDelay: 400 }),
			keymap.of([...historyKeymap, ...standardKeymap]),
			this.margins,
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({ spellcheck: String(this.spell), autocorrect: "on", autocapitalize: "on" }),
			EditorView.scrollMargins.of(() => ({ top: 96, bottom: 140 })),
			EditorView.updateListener.of((u) => {
				if (u.docChanged && !u.transactions.every((t) => !t.docChanged || t.annotation(outside))) host.edited();
				if (u.docChanged || u.selectionSet || u.focusChanged) host.moved();
			}),
			EditorView.inputHandler.of((v, from, to, text) => {
				const f = v.state.field(pending);
				if (f === null || v.composing) return false;
				v.dispatch({ changes: { from, to, insert: text }, userEvent: "input.type", scrollIntoView: true });
				return true;
			}),
			EditorView.domEventHandlers({
				contextmenu: (e, v) => {
					const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
					const at = pos === null ? null : noteAt(v.state.field(storyField), v.state.doc.lineAt(pos).number - 1);
					host.menu(e, at && at[1] >= 0 ? at : null, "text");
					return false; // not prevented: only then does Electron tell of the misspelt word
				},
				mousedown: (e, v) => {
					const seam = (e.target as HTMLElement).closest?.(".lm-seam.is-hollow");
					if (!seam) return false;
					// a mark with nothing after it: give it a line to write on
					const line = v.state.doc.lineAt(v.posAtDOM(seam));
					e.preventDefault();
					v.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 }, annotations: whole.of(true), userEvent: "loom" });
					v.focus();
					return true;
				},
			}),
		];
		return EditorState.create({ doc: text, extensions });
	}
	/** Show another note, forgetting the undo of the last one. */
	open(text: string, name: string): void {
		this.eol = /\r\n/.test(text) && !/[^\r]\n/.test(text) ? "\r\n" : "\n";
		this.view.setState(this.fresh(text, name));
		this.read = { doc: this.doc, raw: text };
	}
	/** The file has changed under us: change only what is different, and keep the cursor and the undo. */
	merge(text: string): void {
		const d = difference(this.view.state.doc.toString(), text.replace(/\r\n?/g, "\n"));
		if (d) this.view.dispatch({ changes: d, annotations: [outside.of(true), Transaction.addToHistory.of(false), Transaction.remote.of(true)] });
		this.read = { doc: this.doc, raw: text };
	}
	text(): string {
		if (this.doc === this.read.doc || this.doc.eq(this.read.doc)) return this.read.raw;
		const s = this.view.state.doc.toString();
		return this.eol === "\n" ? s : s.replace(/\n/g, this.eol);
	}
	rename(name: string): void {
		this.view.dispatch({ effects: setName.of(name) });
	}
	get doc(): Text {
		return this.view.state.doc;
	}
	get story(): Story {
		return this.view.state.field(storyField);
	}
	/** The note the cursor is in. */
	get at(): At | null {
		return noteAt(this.story, this.doc.lineAt(this.view.state.selection.main.head).number - 1);
	}
	get canUndo(): boolean {
		return undoDepth(this.view.state) > 0;
	}
	get canRedo(): boolean {
		return redoDepth(this.view.state) > 0;
	}
	undo(): boolean {
		return undo(this.view);
	}
	redo(): boolean {
		return redo(this.view);
	}
	do(move: Move | null, focus = true): boolean {
		return apply(this.view, move, undefined, focus);
	}
	change(edits: LineEdit[]): boolean {
		return change(this.view, edits);
	}
	editTitle(at: At): void {
		this.view.plugin(this.margins)?.editTitle(at);
	}
	/** Put the cursor at a line and bring it into view, near the top. */
	goTo(line: number, focus = true): void {
		const l = this.doc.line(Math.min(this.doc.lines, line + 1)), pos = settle(this.doc, l.from + partOf(l.text).at, true);
		this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 120 }) });
		if (focus) this.view.focus();
	}
	find(query: string): number {
		this.view.dispatch({ effects: setQuery.of(query) });
		return this.view.state.field(foundField).hits.length;
	}
	get hits(): { from: number; to: number }[] {
		return this.view.state.field(foundField).hits;
	}
	/** Go to the next place found, or the one before. Returns which it is, from 1. */
	next(d: 1 | -1, from?: number): number {
		const { hits } = this, sel = this.view.state.selection.main, at = from ?? (d > 0 ? sel.to : sel.from);
		if (!hits.length) return 0;
		let i = d > 0 ? hits.findIndex((h) => h.from >= at) : hits.length - 1 - [...hits].reverse().findIndex((h) => h.to <= at);
		if (i < 0 || i >= hits.length) i = d > 0 ? 0 : hits.length - 1;
		this.view.dispatch({ selection: EditorSelection.single(hits[i].from, hits[i].to), effects: EditorView.scrollIntoView(hits[i].from, { y: "center" }) });
		return i + 1;
	}
	replaceSelection(text: string): void {
		this.view.dispatch(this.view.state.replaceSelection(text), { userEvent: "input.paste" });
	}
	/** A scene begins where the cursor is. */
	sceneHere(): void {
		const { state } = this.view, sel = state.selection.main, line = state.doc.lineAt(sel.head);
		if (headingOf(line.text)) return;
		const [a, b] = halves(line.text, sel.head - line.from);
		const note = noteAt(this.story, line.number - 1), n = note && note[1] >= 0 ? this.story.scenes[note[0]].notes[note[1]] : null;
		const edits: LineEdit[] = [];
		// at the start of a note its mark goes under the new heading with it
		if (!a && n && n.from === line.number - 1 && n.mark >= 0) edits.push({ at: n.mark, del: 0, ins: ["## "] });
		else edits.push({ at: line.number - 1, del: 1, ins: a ? [a, "## ", b] : ["## ", b] });
		const changes = state.changes(toChanges(state.doc, edits)), at = edits[0].at + (a ? 1 : 0);
		this.view.dispatch({ changes, selection: { anchor: changes.apply(state.doc).line(at + 1).to }, annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom", scrollIntoView: true });
		this.view.focus();
	}
	destroy(): void {
		this.view.destroy();
	}
}

/** For the tests: what can be tried without a window. */
export const parts = { setup: [keeper, pending, storyField], pending, partOf, settle, skipRight, remove, enter, toggle, step, copyOut, difference };
