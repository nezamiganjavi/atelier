import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorSelection, EditorState, findClusterBreak, type TransactionSpec } from "@codemirror/state";
import { apply, nudge, parts, split, storyField } from "../src/loompage";
import { B, I, plainText, toRuns } from "../src/loominline";
import { linesOf, markOf, joinNote, headingOf } from "../src/loommodel";

const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** As much of a view as the keys need. */
class View {
	hasFocus = true;
	constructor(public state: EditorState) {}
	dispatch(...specs: TransactionSpec[]) {
		this.state = this.state.update(...specs).state;
	}
	textDirectionAt() {
		return 0;
	}
	moveByGroup(c: { head: number }, forward: boolean) {
		const line = this.state.doc.lineAt(c.head);
		let i = c.head - line.from;
		const w = (k: number) => /\w/.test(line.text[k] ?? "");
		if (forward) { while (i < line.length && !w(i)) i++; while (i < line.length && w(i)) i++; }
		else { while (i > 0 && !w(i - 1)) i--; while (i > 0 && w(i - 1)) i--; }
		return EditorSelection.cursor(line.from + i);
	}
	get text() { return this.state.doc.toString(); }
	get cursor() { return this.state.selection.main.head; }
	at(pos: number) { this.dispatch({ selection: { anchor: pos } }); return this; }
	type(s: string) { for (const c of s) { const { from, to } = this.state.selection.main; this.dispatch({ changes: { from, to, insert: c }, selection: { anchor: from + c.length }, userEvent: "input.type" }); } return this; }
	/** The text with "|" where the cursor is. */
	get shown() { return this.text.slice(0, this.cursor) + "|" + this.text.slice(this.cursor); }
}
const open = (s: string) => {
	const at = s.indexOf("|"), doc = s.replace("|", "");
	return new View(EditorState.create({ doc, extensions: parts.setup, selection: { anchor: Math.max(0, at) } })) as View & any;
};
/** What a reader sees: every line but the marks, without the signs. */
const visible = (doc: string) => doc.split("\n").filter((l) => !markOf(l)).map((l) => { const p = parts.partOf(l); return plainText(p.body); });

test("keys at the edges of notes and scenes", () => {
	const key = (s: string, k: "back" | "del" | "enter" | "split" | "up" | "down" | "right" | "left") => {
		const v = open(s);
		({ back: () => parts.remove(v, false, false), del: () => parts.remove(v, true, false), enter: () => parts.enter(v), split: () => split(v), up: () => nudge(v, -1), down: () => nudge(v, 1), right: () => parts.step(v, true, false, false), left: () => parts.step(v, false, false, false) })[k]();
		return v.shown;
	};
	const S = "## One\nabc\n%% note: T %%\ndef\n## Two\nghi";
	assert.equal(key(S.replace("def", "|def"), "back"), "## One\n%% note: T %%\nabc\n|def\n## Two\nghi");
	assert.equal(key(S.replace("abc", "abc|"), "del"), "## One\n%% note: T %%\nabc|\ndef\n## Two\nghi");
	assert.equal(key(S.replace("abc", "|abc"), "back"), S.replace("abc", "|abc"));
	assert.equal(key(S.replace("ghi", "|ghi"), "back"), S.replace("ghi", "|ghi"));
	assert.equal(key(S.replace("Two", "|Two"), "back"), S.replace("Two", "|Two"));
	assert.equal(key(S.replace("def", "def|"), "del"), S.replace("def", "def|"));
	assert.equal(key("## One\nabc\n## |\nx", "back"), "## One\nabc\n|x");
	assert.equal(key("abc\n%% note %%\n|\n%% note %%\nd", "back"), "abc|\n%% note %%\nd");
	assert.equal(key("abc\n|def", "back"), "abc|def");
	assert.equal(key(S.replace("abc", "abc|"), "right"), S.replace("def", "|def"));
	assert.equal(key(S.replace("def", "|def"), "left"), S.replace("abc", "abc|"));
	assert.equal(key(S.replace("def", "def|"), "right"), S.replace("Two", "|Two"));
	assert.equal(key(S.replace("Two", "|Two"), "left"), S.replace("def", "def|"));
	assert.equal(key(S.replace("One", "One|"), "enter"), S.replace("abc", "|\nabc"));
	assert.equal(key(S.replace("One", "O|ne"), "enter"), S.replace("One\nabc", "O\n|ne\nabc"));
	assert.equal(key("## New|\n", "enter"), "## New\n|");
	assert.equal(key(S.replace("abc", "a|bc"), "split"), S.replace("abc", "a\n%% note %%\n|bc"));
	assert.equal(key("a *b|c* d", "split"), "a *b*\n%% note %%\n|*c* d");
	assert.equal(key("a *b|c* d", "enter"), "a *b*\n|*c* d");
	assert.equal(key("a |# b", "enter"), "a \n|\\# b");
	assert.equal(key(S.replace("def", "d|ef"), "up"), "## One\n%% note: T %%\nd|ef\n%% note %%\nabc\n## Two\nghi");
	assert.equal(key(S.replace("def", "d|ef"), "down"), "## One\nabc\n## Two\n%% note: T %%\nd|ef\n%% note %%\nghi");
});

test("formatting while typing", () => {
	let v = open("a *bc|* d");
	assert.equal(v.type(" x").text, "a *bc x* d");
	v = open("foo |bar");
	parts.toggle(v, I);
	assert.deepEqual(toRuns(v.type("so ").type("it").text).filter((r) => r.f).map((r) => r.text), ["so", "it"]);
	parts.toggle(v, I);
	assert.equal(plainText(v.type(" on ").text), "foo so it on bar");
	assert.deepEqual(toRuns(v.text).filter((r) => r.f).map((r) => r.text), ["so", "it"]);
	v = open("one *two* three");
	v.dispatch({ selection: EditorSelection.single(0, v.text.length) });
	parts.toggle(v, B);
	assert.equal(v.text, "**one *two* three**");
	parts.toggle(v, B);
	assert.equal(v.text, "one *two* three");
	v = open("a *b|* c");
	parts.remove(v, false, false);
	assert.equal(v.shown, "a | c");
	v = open("a |*bc* d");
	parts.remove(v, true, false);
	assert.equal(v.text, "a *c* d");
	assert.equal(open("5 |").type("*3").text, "5 *3");
	assert.equal(open("*wo|rd*").type("*").text, "*wo*rd*");
	assert.equal(open("a\\*|b").at(2).cursor, 1);
});

test("a selection taken away up to where a note begins leaves that note alone", () => {
	const v = open("abc\n%% note: T %%\ndef");
	v.dispatch({ selection: EditorSelection.single(0, 18) });
	parts.remove(v, false, false);
	assert.equal(v.shown, "|\n%% note: T %%\ndef");
});

test("properties can't be written over", () => {
	const v = open("---\na: 1\n---\nstory");
	v.dispatch({ selection: EditorSelection.single(0, v.text.length) });
	assert.equal(v.type("x").text, "---\na: 1\n---\nx");
	assert.equal(open("---\na: 1\n---").type("x").text, "---\na: 1\n---\nx");
});

test("thousands of keys: what is seen is always what was typed", () => {
	const r = rng(99), pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
	const start = ["## One", "He *said* that **it** was\\*", "“*No*,” she *said* to **him *twice***.", "%% note: T {sand} %%", "", "plain words here", "%% note %%", "_x_ and <u>under</u> snake_case # no", "## Two *it*", "%% note %%", "~~gone~~ ==kept==", "## Set aside %%aside%%", "%% note %%", "5 \\* 3"].join("\n");
	let ops = 0;
	for (let k = 0; k < 400; k++) {
		const v = open(start);
		for (let s = 0; s < 60; s++) {
			const len = v.state.doc.length, kind = r();
			const a = Math.floor(r() * (len + 1)), b = r() < 0.7 ? Math.min(len, a + Math.floor(r() * 12)) : Math.floor(r() * (len + 1));
			const why = () => `run ${k} step ${s} ${kind}\n${before}\n[${sel.from},${sel.to}]\n→\n${v.text}`;
			v.dispatch({ selection: kind < 0.45 ? EditorSelection.single(a, b) : EditorSelection.single(a) });
			const before = v.text, sel = v.state.selection.main, was = visible(before), doc = v.state.doc;
			// the cursor never rests inside a mark or left of nothing
			assert.ok(!markOf(doc.lineAt(sel.head).text), "cursor in a mark " + why());
			const place = (pos: number) => {
				const l = doc.lineAt(pos), p = parts.partOf(l.text);
				let n = 0;
				for (let i = 1; i < l.number; i++) if (!markOf(doc.line(i).text)) n++;
				return { n, i: plainText(p.body.slice(0, Math.max(0, pos - l.from - p.at))).length };
			};
			const off = (pos: number) => { const { n } = place(pos), l = doc.lineAt(pos), p = parts.partOf(l.text); let i = 0; for (const x of toRuns(p.body, 0, Math.max(0, pos - l.from - p.at))) i += x.text.length; return was.slice(0, n).reduce((t, x) => t + x.length + 1, 0) + i; };
			const flat = was.join("\n");
			let want: string;
			if (kind < 0.7) {
				const c = pick(["a", "b", " ", ",", "”", "é", "."]);
				let to = off(sel.to);
				// (a selection that ends where a note or a scene begins stops at the end of the line before)
				const l = doc.lineAt(sel.to);
				if (to > off(sel.from) && l.from + parts.partOf(l.text).at === sel.to && (headingOf(l.text) || (l.number > 1 && markOf(doc.line(l.number - 1).text)))) to--;
				want = flat.slice(0, off(sel.from)) + c + flat.slice(to);
				v.type(c);
				assert.equal(visible(v.text).join("\n"), want, why());
			} else if (kind < 0.8) {
				const at = off(sel.head), line = doc.lineAt(sel.head), p = parts.partOf(line.text);
				const edge = sel.head === line.from + p.at;
				parts.remove(v, false, false);
				if (!edge) {
					want = flat.slice(0, at - (at - findBack(flat, at))) + flat.slice(at);
					assert.equal(visible(v.text).join("\n"), want, why());
				} else assert.equal(visible(v.text).join(""), was.join(""), why());
			} else if (kind < 0.85) {
				parts.remove(v, true, false);
				assert.ok(was.join("").length - visible(v.text).join("").length <= 1, why());
			} else if (kind < 0.92) {
				parts.enter(v);
				assert.equal(visible(v.text).join("").replace(/\s/g, ""), was.join("").replace(/\s/g, ""), why());
			} else if (kind < 0.96) {
				split(v);
				assert.equal(visible(v.text).join("").replace(/\s/g, ""), was.join("").replace(/\s/g, ""), why());
			} else {
				nudge(v, r() < 0.5 ? 1 : -1);
				assert.deepEqual(visible(v.text).filter((x) => x.trim()).sort(), was.filter((x) => x.trim()).sort(), why());
			}
			ops++;
		}
	}
	assert.ok(ops > 20000);
	void apply; void joinNote; void linesOf; void storyField;
});
function findBack(s: string, at: number): number {
	const from = s.lastIndexOf("\n", at - 1) + 1;
	return from + findClusterBreak(s.slice(from), at - from, false);
}
