import assert from "node:assert/strict";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import { chance, themeEdit, themeIn } from "../src/loomthemes";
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
