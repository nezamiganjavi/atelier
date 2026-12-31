// A story to and from Word. Reading takes the letters, their formatting and the headings; what a Loom can't hold
// (pictures, comments, page setup) is counted, so that the writer is told what stayed behind in the Word file.
import { B, H, I, Run, S, U, escapeText, plainText, toMarkdown, toRuns } from "./loominline";
import { isOrnament, readLines, writeMark } from "./loommodel";
import { Zip, writeZip } from "./zip";

/** One paragraph as it comes out of Word or off the clipboard. */
export interface Para {
	/** 0 for writing, 1 for the title of the whole, 2 and up for headings. */
	level: number;
	runs: Run[];
	/** "- " or "3. " of a list, which Word doesn't keep in the text. */
	bullet?: string;
}
export interface Source {
	paras: Para[];
	/** Things left behind, in words, for the writer to know. */
	left: string[];
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
type Flags = { on: number; off: number };

const kids = (el: Element | null | undefined, name?: string): Element[] => (el ? Array.from(el.children).filter((c) => !name || (c.localName === name && c.namespaceURI?.includes("wordprocessingml") !== false)) : []);
const kid = (el: Element | null | undefined, name: string): Element | null => kids(el, name)[0] ?? null;
const val = (el: Element | null | undefined, name = "val"): string | null => (el ? el.getAttributeNS(W, name) ?? el.getAttribute("w:" + name) ?? el.getAttribute(name) : null);
const on = (el: Element | null) => !!el && !/^(0|false|off|none)$/.test(val(el) ?? "1");

function flagsOf(rPr: Element | null): Flags {
	const f: Flags = { on: 0, off: 0 };
	const set = (el: Element | null, bit: number) => {
		if (el) f[on(el) ? "on" : "off"] |= bit;
	};
	set(kid(rPr, "b"), B);
	set(kid(rPr, "i"), I);
	set(kid(rPr, "u"), U);
	set(kid(rPr, "strike") ?? kid(rPr, "dstrike"), S);
	set(kid(rPr, "highlight"), H);
	return f;
}
const over = (base: number, f: Flags | undefined) => (f ? (base & ~f.off) | f.on : base);
const parseXml = (s: string | null): Document | null => {
	if (!s) return null;
	const d = new DOMParser().parseFromString(s, "application/xml");
	return d.getElementsByTagName("parsererror").length ? null : d;
};

export async function readDocx(buffer: ArrayBuffer): Promise<Source> {
	const zip = Zip.open(buffer);
	// the main part is nearly always word/document.xml, but the file says for itself
	const rels = parseXml(await zip.text("_rels/.rels"));
	const main = Array.from(rels?.getElementsByTagName("Relationship") ?? []).find((r) => /\/officeDocument$/.test(r.getAttribute("Type") ?? ""))?.getAttribute("Target")?.replace(/^\//, "") ?? "word/document.xml";
	const doc = parseXml(await zip.text(main));
	const body = doc?.documentElement && kid(doc.documentElement, "body");
	if (!body) throw new Error("no text in it");
	const dir = main.replace(/[^/]*$/, "");
	const styles = readStyles(parseXml(await zip.text(dir + "styles.xml")));
	const lists = readLists(parseXml(await zip.text(dir + "numbering.xml")));
	const notes = new Map<string, Element>();
	for (const kind of ["footnote", "endnote"]) {
		const d = parseXml(await zip.text(`${dir}${kind}s.xml`));
		for (const n of kids(d?.documentElement, kind)) if (!val(n, "type") || val(n, "type") === "normal") notes.set(kind + val(n, "id"), n);
	}

	const paras: Para[] = [];
	const count = { pictures: 0, tables: 0, footnotes: 0, changes: 0, comments: 0, symbols: 0, boxes: 0 };
	const cited: Element[] = [];

	const readPara = (p: Element) => {
		const pPr = kid(p, "pPr"), styleId = val(kid(pPr, "pStyle")) ?? styles.normal, style = styles.of(styleId);
		const outline = val(kid(pPr, "outlineLvl"));
		const level = style.title ? 1 : outline !== null && +outline < 9 ? +outline + 2 : style.level;
		let runs: Run[] = [], page = false;
		const extra: Element[] = [];
		const flush = () => {
			paras.push({ level, runs });
			runs = [];
		};
		const base = level ? 0 : style.f;
		const walk = (el: Element) => {
			for (const c of kids(el)) {
				switch (c.localName) {
					case "r": readRun(c); break;
					case "del": case "moveFrom": count.changes++; break;
					case "ins": case "moveTo": count.changes++; walk(c); break;
					case "commentRangeStart": count.comments++; break;
					case "pPr": case "rPr": case "sdtPr": case "sdtEndPr": case "bookmarkStart": case "bookmarkEnd": case "proofErr": break;
					case "AlternateContent": walk(kid(c, "Choice") ?? kid(c, "Fallback") ?? c); break;
					default: walk(c);
				}
			}
		};
		const readRun = (r: Element) => {
			const rPr = kid(r, "rPr");
			const f = level ? 0 : over(over(base, styles.runs.get(val(kid(rPr, "rStyle")) ?? "")), flagsOf(rPr));
			const add = (text: string | null) => {
				if (!text) return;
				if (page && runs.length) flush();
				page = false;
				runs.push({ text, f });
			};
			const inside = (el: Element) => {
				for (const c of kids(el)) {
					switch (c.localName) {
						case "t": add((c.textContent ?? "").replace(/[\r\n]+/g, " ")); break;
						case "tab": case "ptab": add("\t"); break;
						case "br": case "cr": if (!val(c, "type") || val(c, "type") === "textWrapping") flush(); else page = true; break;
						case "noBreakHyphen": add("\u2011"); break;
						case "softHyphen": add("\u00ad"); break;
						case "sym": {
							const code = parseInt(val(c, "char") ?? "", 16);
							// a symbol font's own signs have no letter to stand for them
							if (code >= 0xf000 && code <= 0xf0ff) { count.symbols++; add(String.fromCharCode(code - 0xf000)); }
							else if (code) add(String.fromCodePoint(code));
							break;
						}
						case "footnoteReference": case "endnoteReference": {
							const n = notes.get(c.localName.replace("Reference", "") + val(c, "id"));
							if (!n) break;
							cited.push(n);
							count.footnotes++;
							runs.push({ text: `[${count.footnotes}]`, f: 0 });
							break;
						}
						case "drawing": case "pict": case "object": {
							const boxes = Array.from(c.getElementsByTagNameNS(W, "txbxContent"));
							if (boxes.length) { extra.push(boxes[0]); count.boxes++; }
							else count.pictures++;
							break;
						}
						case "AlternateContent": inside(kid(c, "Choice") ?? kid(c, "Fallback") ?? c); break;
						case "ruby": for (const x of Array.from(c.getElementsByTagNameNS(W, "rubyBase"))) kids(x, "r").forEach(readRun); break;
						case "rPr": case "instrText": case "delText": case "delInstrText": case "fldChar": case "lastRenderedPageBreak": case "footnoteRef": case "endnoteRef": case "separator": case "annotationRef": case "commentReference": break;
						default: inside(c);
					}
				}
			};
			inside(r);
		};
		walk(p);
		const num = kid(pPr, "numPr"), numId = val(kid(num, "numId")) ?? style.numId;
		const bullet = !level && numId && numId !== "0" && runs.some((r) => r.text.trim()) ? lists(numId, +(val(kid(num, "ilvl")) ?? 0)) : undefined;
		paras.push({ level, runs, bullet });
		for (const b of extra) blocks(b);
	};
	const blocks = (el: Element) => {
		for (const c of kids(el)) {
			switch (c.localName) {
				case "p": readPara(c); break;
				case "tbl":
					count.tables++;
					for (const row of Array.from(c.getElementsByTagNameNS(W, "tr"))) for (const cell of kids(row)) if (cell.localName === "tc" || cell.localName === "sdt") blocks(cell);
					break;
				case "sectPr": case "tcPr": case "sdtPr": case "sdtEndPr": case "del": case "moveFrom": break;
				case "AlternateContent": blocks(kid(c, "Choice") ?? kid(c, "Fallback") ?? c); break;
				default: blocks(c);
			}
		}
	};
	blocks(body);
	if (cited.length) {
		paras.push({ level: 2, runs: [{ text: "Notes", f: 0 }] });
		cited.forEach((n, i) => {
			const from = paras.length;
			blocks(n);
			const first = paras[from];
			if (first) first.runs = [{ text: `[${i + 1}] `, f: 0 }, ...first.runs.map((r, j) => (j ? r : { ...r, text: r.text.replace(/^\s+/, "") }))];
		});
	}

	const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
	const left: string[] = [];
	if (count.pictures) left.push(`${many(count.pictures, "picture", "pictures")} stayed in the Word file.`);
	if (count.tables) left.push(`${many(count.tables, "table was", "tables were")} written out, one paragraph for each box.`);
	if (count.boxes) left.push(`${many(count.boxes, "text box was", "text boxes were")} put in the text where it stood.`);
	if (count.footnotes) left.push(`${many(count.footnotes, "footnote is", "footnotes are")} at the end, under “Notes”.`);
	if (count.changes) left.push("Tracked changes were taken as accepted.");
	if (count.comments) left.push(`${many(count.comments, "comment", "comments")} stayed in the Word file.`);
	if (count.symbols) left.push(`${many(count.symbols, "sign", "signs")} from a symbol font may look different.`);

	// count the letters another way, straight from the file, and compare
	const want = lettersOfXml(doc!), got = tally(paras.flatMap((p) => p.runs.map((r) => r.text)).join(""));
	let missing = 0;
	want.forEach((n, c) => (missing += Math.max(0, n - (got.get(c) ?? 0))));
	if (missing) left.unshift(`${missing} letters of the Word file didn’t come over. Please check the text against it.`);
	return { paras, left };
}

function tally(s: string, into = new Map<string, number>()): Map<string, number> {
	for (const c of s) if (!/\s/.test(c)) into.set(c, (into.get(c) ?? 0) + 1);
	return into;
}
/** Every letter of the document as Word would show it with all changes accepted. */
function lettersOfXml(doc: Document): Map<string, number> {
	const out = new Map<string, number>();
	for (const t of Array.from(doc.getElementsByTagNameNS(W, "t"))) if (!t.closest("moveFrom, del, Fallback") && !inside(t, ["moveFrom", "del", "Fallback", "rt"])) tally(t.textContent ?? "", out);
	return out;
}
function inside(el: Element, names: string[]): boolean {
	for (let e = el.parentElement; e; e = e.parentElement) if (names.includes(e.localName)) return true;
	return false;
}

interface Style { title: boolean; level: number; f: number; numId: string | null }
function readStyles(doc: Document | null) {
	const raw = new Map<string, Element>(), done = new Map<string, Style>(), runs = new Map<string, Flags>();
	let normal = "";
	for (const s of kids(doc?.documentElement, "style")) {
		const id = val(s, "styleId") ?? "", type = val(s, "type");
		if (type === "paragraph") {
			raw.set(id, s);
			if (/^(1|true|on)$/.test(val(s, "default") ?? "")) normal = id;
		} else if (type === "character") runs.set(id, flagsOf(kid(s, "rPr")));
	}
	const of = (id: string, depth = 0): Style => {
		const known = done.get(id);
		if (known) return known;
		const s = raw.get(id), parent = s && depth < 20 ? val(kid(s, "basedOn")) : null;
		const up: Style = parent ? of(parent, depth + 1) : { title: false, level: 0, f: 0, numId: null };
		if (!s) return up;
		// Word keeps these names in English whatever language it speaks
		const name = (val(kid(s, "name")) ?? "").toLowerCase(), pPr = kid(s, "pPr"), h = /^heading (\d)$/.exec(name);
		const outline = val(kid(pPr, "outlineLvl"));
		const level = h ? +h[1] + 1 : outline !== null ? (+outline < 9 ? +outline + 2 : 0) : up.level;
		const style = { title: name === "title" || (up.title && !h), level, f: over(up.f, flagsOf(kid(s, "rPr"))), numId: val(kid(kid(pPr, "numPr"), "numId")) ?? up.numId };
		done.set(id, style);
		return style;
	};
	return { normal, runs, of };
}

/** Gives the sign or number before a list's next item. */
function readLists(doc: Document | null): (numId: string, level: number) => string {
	const kinds = new Map<string, Map<number, string>>(), nums = new Map<string, string>(), counts = new Map<string, number[]>();
	for (const a of kids(doc?.documentElement, "abstractNum")) kinds.set(val(a, "abstractNumId") ?? "", new Map(kids(a, "lvl").map((l) => [+(val(l, "ilvl") ?? 0), val(kid(l, "numFmt")) ?? "bullet"])));
	for (const n of kids(doc?.documentElement, "num")) nums.set(val(n, "numId") ?? "", val(kid(n, "abstractNumId")) ?? "");
	return (numId, level) => {
		if ((kinds.get(nums.get(numId) ?? "")?.get(level) ?? "bullet") === "bullet") return "- ";
		const c = counts.get(numId) ?? [];
		c.length = level + 1;
		c[level] = (c[level] ?? 0) + 1;
		counts.set(numId, c);
		return c[level] + ". ";
	};
}

/** Paragraphs of a page copied from Word, a browser or anywhere else. */
export function readHtml(html: string): Source {
	const doc = new DOMParser().parseFromString(html, "text/html");
	const paras: Para[] = [];
	let runs: Run[] = [], level = 0, bullet: string | undefined;
	const BLOCK = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|TR|TD|TH|UL|OL|TABLE|SECTION|ARTICLE|PRE|HR)$/;
	const flush = (keep: boolean) => {
		if (keep || runs.some((r) => r.text.trim())) paras.push({ level, runs, bullet });
		runs = [];
		bullet = undefined;
	};
	const walk = (el: Node, f: number) => {
		for (const n of Array.from(el.childNodes)) {
			if (n.nodeType === 3) {
				const text = (n.nodeValue ?? "").replace(/[ \t\r\n]+/g, " ").replace(/\u00a0/g, " ");
				if (text.trim() || runs.length) runs.push({ text, f });
				continue;
			}
			if (n.nodeType !== 1) continue;
			const e = n as HTMLElement, tag = e.tagName, st = e.getAttribute("style") ?? "";
			if (/^(STYLE|SCRIPT|HEAD|TITLE|META|LINK)$/.test(tag) || /display:\s*none|mso-hide:\s*all/i.test(st)) continue;
			if (tag === "BR") { flush(true); continue; }
			// Word writes the sign of a list as text of its own
			if (/mso-list:\s*ignore/i.test(st)) {
				const sign = (e.textContent ?? "").trim();
				if (/^\w+[.)]$/.test(sign)) runs.push({ text: sign + " ", f: 0 });
				else bullet = "- ";
				continue;
			}
			let g = f;
			if (/^(B|STRONG)$/.test(tag) || /font-weight:\s*(bold|[6-9]00)/i.test(st)) g |= B;
			if (/font-weight:\s*(normal|400)/i.test(st)) g &= ~B;
			if (/^(I|EM|CITE)$/.test(tag) || /font-style:\s*italic/i.test(st)) g |= I;
			if (/font-style:\s*normal/i.test(st)) g &= ~I;
			if (/^(S|DEL|STRIKE)$/.test(tag) || /text-decoration[^;]*line-through/i.test(st)) g |= S;
			if (/^(U|INS)$/.test(tag) || (tag !== "A" && /text-decoration[^;]*underline/i.test(st))) g |= U;
			if (tag === "MARK") g |= H;
			if (!BLOCK.test(tag)) { walk(e, g); continue; }
			flush(false);
			const was = level, h = /^H([1-6])$/.exec(tag);
			if (h) level = +h[1] + 1;
			else if (/\bMsoTitle\b/.test(e.className)) level = 1;
			if (tag === "LI") bullet = "- ";
			const from = paras.length;
			walk(e, level ? 0 : g);
			if (/\bMsoList/.test(e.className) && !bullet && runs[0]) {
				// the same sign where the clipboard has lost what told it apart
				const all = runs.map((r) => r.text).join(""), m = /^\s*[·•▪◦§o]\s{2,}/.exec(all);
				if (m) {
					let cut = m[0].length;
					for (const r of runs) {
						const n = Math.min(cut, r.text.length);
						r.text = r.text.slice(n);
						cut -= n;
					}
					bullet = "- ";
				}
			}
			// an empty paragraph is an empty line; an empty box is nothing
			flush(tag === "P" && paras.length === from);
			level = was;
		}
	};
	walk(doc.body, 0);
	flush(false);
	return { paras, left: [] };
}
export function readPlain(text: string): Source {
	return { paras: text.replace(/\r\n?/g, "\n").split("\n").map((l) => ({ level: 0, runs: l ? [{ text: l, f: 0 }] : [] })), left: [] };
}

// --- from paragraphs to a Loom ---

export type Cut = "paragraphs" | "headings" | "gaps";
const isEmpty = (p: Para) => !p.runs.some((r) => r.text.trim());
const wordsIn = (p: Para) => p.runs.map((r) => r.text).join("");

/** Whether nearly every paragraph is followed by an empty one, so that empty ones only make room. */
export function spacedOut(paras: Para[]): boolean {
	let gaps = 0, spaced = 0;
	for (let i = 0; i < paras.length; i++) {
		if (paras[i].level || isEmpty(paras[i])) continue;
		let j = i + 1;
		while (j < paras.length && isEmpty(paras[j])) j++;
		if (j < paras.length && !paras[j].level) {
			gaps++;
			if (j > i + 1) spaced++;
		}
	}
	return gaps > 2 && spaced / gaps > 0.7;
}
export function hasGaps(paras: Para[]): boolean {
	return paras.some((p, i) => i > 0 && i < paras.length - 1 && !p.level && (isEmpty(p) || isOrnament(wordsIn(p))));
}

export function lineOf(p: Para): string {
	if (p.level) return "#".repeat(Math.min(6, p.level)) + " " + escapeText(wordsIn(p).replace(/\s+/g, " ").trim(), false);
	// the page indents by itself, and a tab at the start of a line would be code to Obsidian
	const runs = p.runs.map((r) => ({ ...r }));
	while (runs.length && !runs[0].text.replace(/^\s+/, "")) runs.shift();
	if (!runs.length) return "";
	runs[0].text = runs[0].text.replace(/^\s+/, "");
	// "* * *" is a line across the page to Obsidian too
	if (/^[*\s]+$/.test(wordsIn({ level: 0, runs }))) return wordsIn({ level: 0, runs });
	const text = toMarkdown(runs, !p.bullet);
	return (p.bullet ?? "") + text;
}

/** The whole note for a story: its title, its headings, and marks where it is cut. */
export function toLoom(paras: Para[], name: string, cut: Cut, keepEmpty: boolean): string {
	const list = paras.slice();
	const loose = spacedOut(list);
	while (list.length && isEmpty(list[0])) list.shift();
	while (list.length && isEmpty(list[list.length - 1])) list.pop();
	const out: string[] = [];
	// only a title at the very top is the story's; a second one is a heading like others
	if (list[0]?.level === 1) out.push(lineOf(list.shift()!));
	else out.push("# " + escapeText(name.replace(/\s+/g, " ").trim() || "Untitled", false));
	let begun = false, gap = false, empties = 0;
	for (const p of list) {
		if (p.level) {
			if (isEmpty(p)) continue;
			out.push(lineOf({ ...p, level: Math.max(2, p.level) }));
			begun = gap = false;
			empties = 0;
			continue;
		}
		if (isEmpty(p)) {
			empties++;
			// where every paragraph has an empty line after it, two in a row are the real gap
			if (!loose || empties > 1) gap = true;
			if (keepEmpty && begun) out.push("");
			continue;
		}
		// "* * *" ends what is above it, and isn't a note of its own
		const ornament = isOrnament(wordsIn(p));
		if (begun && !ornament && (cut === "paragraphs" || (cut === "gaps" && gap))) {
			// the empty lines before a note are the space it had above it, not part of the one before
			while (out[out.length - 1] === "") out.pop();
			out.push(writeMark("", ""));
		}
		out.push(lineOf(p));
		begun = true;
		gap = ornament;
		empties = 0;
	}
	return out.join("\n");
}

// --- from a Loom to Word ---

export interface Look { font: string; size: number; leading: number; indent: number }
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const DOC = `xmlns:w="${W}"`;
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export interface Written { style: string; runs: Run[]; ornament?: boolean }
/** The story's paragraphs with their Word styles: no marks, no properties, nothing that is set aside. */
export function paragraphsOf(text: string, name: string): Written[] {
	const all = text.split(/\r\n?|\n/), story = readLines(all), out: Written[] = [];
	const title = story.title >= 0 ? story.name : escapeText(name, false);
	if (title) out.push({ style: "Title", runs: [{ text: plainText(title), f: 0 }] });
	const parts = story.scenes.some((s) => s.level === 1);
	for (const s of story.scenes) {
		if (s.aside) continue;
		if (s.head >= 0 && s.name) out.push({ style: "Heading" + Math.min(6, parts ? s.level : Math.max(1, s.level - 1)), runs: [{ text: plainText(s.name), f: 0 }] });
		let first = true;
		const start = s.head >= 0 ? s.head + 1 : s.from;
		// every line but the marks: also the empty ones before the first note
		const marks = new Set(s.notes.map((n) => n.mark));
		for (let i = start; i < s.to; i++) {
			if (marks.has(i)) continue;
			const ornament = isOrnament(plainText(all[i]));
			out.push({ style: ornament ? "SceneBreak" : first ? "FirstParagraph" : "BodyText", runs: toRuns(all[i]), ornament });
			first = ornament || (first && !all[i].trim());
		}
	}
	while (out.length > 1 && !out[out.length - 1].runs.length) out.pop();
	return out;
}

export async function writeDocx(text: string, name: string, look: Look): Promise<ArrayBuffer> {
	const run = (r: Run) => {
		const p = `${r.f & B ? "<w:b/><w:bCs/>" : ""}${r.f & I ? "<w:i/><w:iCs/>" : ""}${r.f & S ? "<w:strike/>" : ""}${r.f & H ? '<w:highlight w:val="yellow"/>' : ""}${r.f & U ? '<w:u w:val="single"/>' : ""}`;
		const t = r.text.split("\t").map((x) => (x ? `<w:t xml:space="preserve">${esc(x)}</w:t>` : "")).join("<w:tab/>");
		return `<w:r>${p ? `<w:rPr>${p}</w:rPr>` : ""}${t}</w:r>`;
	};
	const paras = paragraphsOf(text, name);
	const body = paras.map((p) => `<w:p><w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>${p.runs.map(run).join("")}</w:p>`).join("");
	const title = paras[0]?.style === "Title" ? paras[0].runs[0].text : name;
	const half = Math.round(look.size * 2), font = esc(look.font);
	const fonts = `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`;
	const line = Math.round(look.leading * 240);
	const style = (id: string, label: string, based: string, next: string, pPr: string, rPr = "", more = "") =>
		`<w:style w:type="paragraph" w:styleId="${id}"${id === "Normal" ? ' w:default="1"' : ""}><w:name w:val="${label}"/>${based ? `<w:basedOn w:val="${based}"/>` : ""}${next ? `<w:next w:val="${next}"/>` : ""}${more}<w:qFormat/>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}</w:style>`;
	const heads = [1, 2, 3, 4, 5, 6].map((n) => style("Heading" + n, "heading " + n, "Normal", "FirstParagraph", `<w:keepNext/><w:keepLines/><w:spacing w:before="${n < 3 ? 480 : 320}" w:after="120" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="${n - 1}"/>`, `<w:sz w:val="${[40, 32, 28, 26, 24, 24][n - 1]}"/><w:szCs w:val="${[40, 32, 28, 26, 24, 24][n - 1]}"/>`, '<w:uiPriority w:val="9"/>')).join("");
	const indent = Math.round(look.indent * look.size * 20);
	const styles = `${XML}<w:styles ${DOC}><w:docDefaults><w:rPrDefault><w:rPr>${fonts}<w:sz w:val="${half}"/><w:szCs w:val="${half}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="${line}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${style("Normal", "Normal", "", "", "<w:widowControl/>")}${style("Title", "Title", "Normal", "FirstParagraph", '<w:keepNext/><w:spacing w:before="0" w:after="480" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="64"/><w:szCs w:val="64"/>', '<w:uiPriority w:val="10"/>')}${heads}${style("BodyText", "Body Text", "Normal", "", `<w:ind w:firstLine="${indent}"/>`)}${style("FirstParagraph", "First Paragraph", "BodyText", "BodyText", '<w:ind w:firstLine="0"/>')}${style("SceneBreak", "Scene Break", "Normal", "FirstParagraph", '<w:spacing w:before="240" w:after="240"/><w:jc w:val="center"/>')}</w:styles>`;
	const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
	return writeZip([
		["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
		["_rels/.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
		["docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
		["word/_rels/document.xml.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
		["word/styles.xml", styles],
		["word/document.xml", `${XML}<w:document ${DOC}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
	]);
}
