import assert from "node:assert/strict";
import { test } from "node:test";
import { B, COMMENT, H, I, S, U, commentOf, plainText, readInline, shownAt, sourceAt, tidy, toMarkdown, toRuns, type Run } from "../src/loominline";

const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const show = (s: string) => toRuns(s).map((r) => (r.f ? `[${commentOf(r.f) || ""}${r.f & B ? "b" : ""}${r.f & I ? "i" : ""}${r.f & S ? "s" : ""}${r.f & U ? "u" : ""}${r.f & H ? "h" : ""}:${r.text}]` : r.text)).join("");

test("formatting is read as Obsidian reads it", () => {
	const cases: [string, string][] = [
		["plain", "plain"], ["*a*", "[i:a]"], ["**a**", "[b:a]"], ["***a***", "[bi:a]"], ["_a_ b", "[i:a] b"], ["snake_case_name", "snake_case_name"],
		["“*Hello*,” she", "“[i:Hello],” she"], ["2 * 3 * 4", "2 * 3 * 4"], ["\\*no\\*", "*no*"], ["**a *b* c**", "[b:a ][bi:b][b: c]"], ["**a***b*", "[b:a][i:b]"],
		["~~x~~ ==y==", "[s:x] [h:y]"], ["<u>x</u>", "[u:x]"], ["* * *", "* * *"], ["a*", "a*"], ["*a", "*a"], ["*pass the *", "[i:pass the ]"], ["un*believ*able", "un[i:believ]able"], ["a \\", "a \\"], ["C:\\notes", "C:\\notes"], ["x <u> y", "x <u> y"],
		["a %%c1%%b%%/c1%% c", "a [1:b] c"], ["a %%c1%%*b*%%/c1%% c", "a [1i:b] c"], ["*a %%c12%%b%%/c12%%*", "[i:a ][12i:b]"], ["%%c1%%a %%c2%%b%%/c2%% c%%/c1%%", "[1:a ][2:b][1: c]"], ["a %%c1%%b", "a b"], ["a%%/c1%% b", "a b"], ["100%% c1%%", "100%% c1%%"], ["\\%\\%c1%%", "%%c1%%"],
	];
	for (const [md, want] of cases) assert.equal(show(md), want, md);
});

test("any letters in any formatting survive being written and read", () => {
	const r = rng(11);
	const bits = ["a", "b", "word", " ", " ", "“", "”", ".", ",", "*", "_", "**", "~~", "==", "\\", "%%", "<u>", "</u>", "#", "-", "1.", "é", "’", "\t", "%", "=", "~", "<", ">", "|", "`", "[[x]]", "—", "سلام", "🧶"];
	let kept = 0, all = 0;
	for (let k = 0; k < 60000; k++) {
		const runs: Run[] = [];
		for (let i = 0, n = 1 + Math.floor(r() * 5); i < n; i++) {
			let text = "";
			for (let j = 0, m = 1 + Math.floor(r() * 4); j < m; j++) text += bits[Math.floor(r() * bits.length)];
			runs.push({ text, f: (r() < 0.4 ? 0 : Math.floor(r() * 32)) + (r() < 0.3 ? COMMENT * (1 + Math.floor(r() * 3)) : 0) });
		}
		const md = toMarkdown(runs), text = runs.map((x) => x.text).join("");
		assert.equal(plainText(md), text, JSON.stringify([runs, md]));
		assert.ok(!md.includes("\n"));
		// a comment is never lost, and never moves to another letter
		const said = (a: Run[]) => a.map((x) => String(commentOf(x.f)).repeat(x.text.length)).join("");
		assert.equal(said(toRuns(md)), said(runs), JSON.stringify([runs, md]));
		all++;
		if (JSON.stringify(toRuns(md)) === JSON.stringify(tidy(runs))) kept++;
	}
	console.log(`formatting kept in ${((100 * kept) / all).toFixed(2)}% of absurd lines`);
	assert.ok(kept / all > 0.8);
});

test("ordinary prose keeps all its formatting", () => {
	const r = rng(5);
	const w = ["the", "gate", "had", "dropped", "Yanis", "salt", "it’s", "no"];
	for (let k = 0; k < 20000; k++) {
		const runs: Run[] = [];
		for (let i = 0; i < 6; i++) runs.push({ text: w[Math.floor(r() * w.length)] + (r() < 0.2 ? "," : ""), f: r() < 0.5 ? 0 : [I, B, B | I, U, I | U, S][Math.floor(r() * 6)] }, { text: " ", f: 0 });
		assert.deepEqual(toRuns(toMarkdown(runs)), tidy(runs), toMarkdown(runs));
	}
});

test("places in a line are found again", () => {
	const s = "a *bc* d";
	assert.equal(readInline(s).hidden.join(""), "00100100");
	assert.equal(shownAt(s, 5), 4);
	assert.equal(sourceAt(s, 4), 5);
	assert.equal(sourceAt(s, 2), 2);
	assert.equal(sourceAt(s, 0), 0);
});
