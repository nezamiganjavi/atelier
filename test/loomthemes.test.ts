import assert from "node:assert/strict";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import { Smear, chance, lay, layRows, paintOf, themeEdit, themeIn, tooNear, touches } from "../src/loomthemes";
import { toChanges } from "../src/loommodel";
import { ChangeSet } from "@codemirror/state";

const doc = (s: string) => Text.of(s.split("\n"));
const put = (s: string, id: string) => {
	const d = doc(s);
	return ChangeSet.of(toChanges(d, themeEdit(d, id)), d.length).apply(d).toString();
};

test("a Loom's theme is one line of its properties", () => {
	const plain = "---\nloom: true\ntags:\n  - story\n---\n# T\nloom-theme: not this\n";
	assert.equal(themeIn(doc(plain)), "");
	const lalka = put(plain, "lalka");
	assert.equal(lalka, "---\nloom: true\ntags:\n  - story\nloom-theme: lalka\n---\n# T\nloom-theme: not this\n");
	assert.equal(themeIn(doc(lalka)), "lalka");
	assert.equal(put(lalka, "lalka"), lalka);
	assert.equal(put(lalka, "other"), lalka.replace(": lalka", ": other"));
	assert.equal(put(lalka, ""), plain);
	assert.equal(put(plain, ""), plain);
});
test("a note without properties gets them, and one with odd ones is read right", () => {
	assert.equal(put("# T\nwords", "lalka"), "---\nloom-theme: lalka\n---\n# T\nwords");
	assert.equal(put("", "lalka"), "---\nloom-theme: lalka\n---\n");
	assert.equal(themeIn(doc('---\nloom-theme: "lalka" # mine\n---')), "lalka");
	assert.equal(themeIn(doc("---\nloom-theme: lalka")), ""); // never closed: that is text
	assert.equal(put("---\nnever closed", "lalka"), "---\nloom-theme: lalka\n---\n---\nnever closed");
});
test("paint falls the same way each time, and evenly", () => {
	assert.equal(chance(3, 1, 2), chance(3, 1, 2));
	const all = Array.from({ length: 4000 }, (_, i) => chance(i % 50, Math.floor(i / 50), 1));
	assert.ok(all.every((x) => x >= 0 && x < 1));
	assert.ok(Math.abs(all.reduce((a, b) => a + b, 0) / 4000 - 0.5) < 0.03);
});

const bit = (width: number, side: Smear["side"], edge = false): Smear => ({ src: "", width, height: 100, paint: [10, 20, width - 10, 80], side, edge });
test("paint in the margins lies on nothing", () => {
	const all = [bit(200, "left"), bit(260, "left", true), bit(150, "right"), bit(300, "right", true)];
	let laid = 0;
	for (let i = 0; i < 600; i++) {
		const width = 1200 + 40 * (i % 30), room = (width - 1038) / 2, right = i % 2 === 1;
		const taken = Array.from({ length: 5 }, (_, k) => ({ left: right ? width - room : room - 180, right: right ? width : room, top: 700 * chance(i, k), bottom: 700 * chance(i, k) + 34 }));
		const got = lay(all, right, room, width, 100, 900, taken, [], i);
		if (!got) continue;
		laid++;
		const p = paintOf(got);
		assert.ok(!taken.some((t) => touches(p, t)));
		assert.ok(p.bottom < 900 && (right ? p.left >= width - room + 21 : p.right <= room - 21), JSON.stringify([p, room, width]));
		if (got.smear.edge) assert.ok(right ? p.right >= width - 1 : p.left <= 1);
	}
	assert.ok(laid > 250);
});
test("paint in Titles stays right of the last cards, in half of the rows", () => {
	const loose = [bit(150, "any"), bit(220, "any", true), bit(400, "any", true)], foot = { ...bit(430, "any", true), height: 300, paint: [0, 40, 430, 250] as Smear["paint"] };
	for (let i = 0; i < 300; i++) {
		const rows = Array.from({ length: 3 + (i % 9) }, (_, k) => { const end = 400 + 1300 * chance(i, k); return { top: 90 + k * 140, bottom: 200 + k * 140, end, widest: chance(i, k, 1) < 0.3 ? 1700 : end }; });
		const got = layRows({ loose, foot }, 1750, rows, rows[rows.length - 1].bottom + 30);
		got.forEach((l, n) => got.forEach((m, k) => k > n && l.smear === m.smear && assert.ok(Math.abs(l.top - m.top) > 2900))); // no piece twice near each other
		const big = got.filter((l) => l.smear === foot);
		assert.ok(big.length <= 1 && got.length - big.length <= Math.ceil((rows.length + 2) / 2));
		for (const l of got) for (const r of rows) assert.ok(!touches(paintOf(l), { left: 0, right: r.end, top: r.top, bottom: r.bottom }, 0));
		for (const l of big) for (const r of rows) if (r.widest > r.end) assert.ok(paintOf(l).top >= r.top || r.top > paintOf(l).bottom);
	}
});

test("the margins never show the same piece twice within three screens", () => {
	const all = [bit(200, "any"), bit(180, "any"), bit(150, "right"), bit(260, "left", true)], lain: { smear: Smear; y: number }[] = [];
	for (let i = 0; i < 200; i++) {
		const y = i * 300 + 200 * chance(i, 5), near = tooNear(lain, y), got = near && lay(all, chance(i) < 0.5, 500, 1900, y, 1e6, [], near, i);
		if (got) lain.push({ smear: got.smear, y: got.top });
	}
	assert.ok(lain.length > 50);
	lain.forEach((a, i) => lain.forEach((b, j) => j > i && a.smear === b.smear && assert.ok(Math.abs(a.y - b.y) > 2900)));
});
