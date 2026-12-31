// A Loom: a story in one note, written on a page and rearranged as cards. The page is loompage.ts, the way the story is
// kept is loommodel.ts; this is what stands around them: the bar, the cards of Titles and Peek, the timeline, the options.
import { At, CommentsShown, LoomPage, Spot, nameOf } from "./loompage";
import { LOOM_COLORS, LineEdit, LoomNote, Move, addNote, addScene, countWords, cutAtHeadings, cutAtParagraphs, joinNote, joinScene, linesOf, moveNote, moveScene, removeNote, renameScene, setAside, setTitle } from "./loommodel";
import { escapeText, plainText } from "./loominline";

export type LoomMode = "titles" | "peek" | "full";
export interface LoomLook {
	/** A font family of this computer, or "" for Yarn's own. */
	font: string;
	/** Letters, in pixels. */
	size: number;
	/** The width of the text, in letters' sizes. */
	width: number;
	leading: number;
	/** The first line's indent, in letters' sizes. */
	indent: number;
	length: "line" | "words" | "off";
	comments: CommentsShown;
}
// a Word page (Letter, 12 pt, one inch margins) is 39 letters' sizes wide
export const LOOM_LOOK: LoomLook = { font: "EB Garamond", size: 22, width: 39, leading: 1.4, indent: 0.75, length: "line", comments: "open" };

export interface MenuItem { title: string; icon?: string; section?: string; warning?: boolean; run(): void }
export interface LoomHost {
	name: string;
	picture: string | null;
	look: LoomLook;
	saveLook(): void;
	mode: LoomMode;
	line: number;
	remember(mode: LoomMode, line: number): void;
	edited(): void;
	icon(el: HTMLElement, name: string): void;
	menu(e: MouseEvent, items: MenuItem[], text: boolean): void;
	say(text: string, undo?: () => void): void;
	exportWord(): void;
	/** Whether to offer to make comments of the "[AS1]" in the text; and that it has been answered. */
	readonly asks: boolean;
	asked(): void;
	spellcheck: boolean;
	readonly chromeHidden: boolean;
	setChromeHidden(on: boolean): void;
	/** How far something of Obsidian's reaches over the foot of the page. */
	lift(): number;
}

const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const MODES: [LoomMode, string][] = [["full", "Full"], ["peek", "Peek"], ["titles", "Titles"]];
const many = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

export class Loom {
	readonly root: HTMLElement;
	readonly page: LoomPage;
	private mode: LoomMode = "full";
	private bar: HTMLElement;
	private pageEl: HTMLElement;
	private cards: HTMLElement;
	private line: HTMLElement;
	private hero: HTMLElement;
	private findBar: HTMLElement;
	private count!: HTMLElement;
	private title!: HTMLElement;
	private undoBtn!: HTMLButtonElement;
	private fullBtn!: HTMLButtonElement;
	private segs = new Map<LoomMode, HTMLElement>();
	private pop: { el: HTMLElement; close(): void } | null = null;
	private stop = new AbortController();
	private later = 0;
	private drawn = "";
	private drawnDoc: unknown = null;
	private counted: { doc: unknown; words: number[][] } | null = null;
	private lined: { doc: unknown; width: number } | null = null;
	private seen: ResizeObserver;
	private name: string;

	constructor(parent: HTMLElement, private host: LoomHost) {
		this.name = host.name;
		this.root = parent.createDiv({ cls: "lm-root yd-scope" });
		const pageEl = (this.pageEl = this.root.createDiv({ cls: "lm-page" }));
		this.cards = this.root.createDiv({ cls: "lm-cards" });
		this.bar = this.root.createDiv({ cls: "lm-bar" });
		this.line = this.root.createDiv({ cls: "lm-line-of-scenes" });
		this.findBar = this.root.createDiv({ cls: "lm-find" });
		this.drawBar();
		this.drawFind();
		this.page = new LoomPage(
			pageEl,
			{
				edited: () => host.edited(),
				moved: () => this.changed(),
				icon: (el, n) => host.icon(el, n),
				say: (t, undo) => host.say(t, undo ? () => this.undo() : undefined),
				comments: () => host.look.comments,
				menu: (e, at, where) => this.noteMenu(e, at, where === "text"),
			},
			host.spellcheck,
		);
		const scroller = this.page.view.scrollDOM;
		this.hero = createDiv({ cls: "lm-hero" });
		scroller.prepend(this.hero);
		this.setPicture(host.picture);
		const sig = { signal: this.stop.signal };
		scroller.addEventListener("scroll", () => this.scrolled(), { ...sig, passive: true });
		this.root.addEventListener("keydown", (e) => this.key(e), sig);
		this.seen = new ResizeObserver(() => {
			this.restyle();
			this.thumb(true);
			this.lift();
		});
		this.seen.observe(this.root);
		this.seen.observe(this.segs.get("full")!); // its letters may come later
		this.applyLook();
	}
	destroy(): void {
		this.stop.abort();
		this.arrive?.();
		this.seen.disconnect();
		window.clearTimeout(this.later);
		this.pop?.close();
		this.page.destroy();
		this.root.remove();
	}

	open(text: string): void {
		this.page.open(text, this.name);
		this.drawn = "";
		this.setMode(this.host.mode);
		const { line } = this.host;
		if (line > 0 && line < this.page.doc.lines) window.requestAnimationFrame(() => this.page.goTo(line, this.mode === "full"));
		this.draw();
		this.ask();
		window.setTimeout(() => this.root.addClass("is-ready"), 400);
	}
	/** Where Word could only copy its comments as text, offer to make them comments. Nothing changes unasked. */
	private ask(): void {
		this.root.querySelector(".lm-ask-marks")?.remove();
		const n = this.host.asks ? this.page.wordMarks : 0;
		if (!n) return;
		const el = this.root.createDiv({ cls: "lm-ask-marks" });
		el.createSpan({ text: n === 1 ? "A Word comment is written into this text, like [AS1]." : `${n} Word comments are written into this text, like [AS1].` });
		const answer = (cls: string, text: string, run: () => void) => el.createEl("button", { cls, text }).addEventListener("click", () => {
			el.remove();
			this.host.asked();
			run();
		});
		answer("is-main", n === 1 ? "Make it a comment" : "Make them comments", () => this.takeMarks());
		answer("", "Leave them", () => undefined);
	}
	private takeMarks(): void {
		this.page.finish();
		const n = this.page.takeWordMarks();
		this.changed();
		if (n) this.host.say(`${many(n, "comment")} now beside the text.`, () => this.undo());
	}
	/** Keep what is being written beside the page. */
	finish(): void {
		this.page.finish();
	}
	merge(text: string): void {
		this.page.merge(text);
		this.changed();
	}
	rename(name: string): void {
		this.name = name;
		this.page.rename(name);
		this.draw();
	}
	setPicture(url: string | null): void {
		this.root.toggleClass("has-picture", !!url);
		this.hero.style.backgroundImage = url ? `url(${JSON.stringify(url)})` : "";
		this.scrolled();
	}
	focus(): void {
		if (this.mode === "full") this.page.view.focus();
		else this.root.focus();
	}

	// --- the bar ---

	private button(into: HTMLElement, icon: string, label: string, run: (e: MouseEvent) => void, text = ""): HTMLButtonElement {
		const b = into.createEl("button", { cls: "lm-btn" + (text ? " has-text" : ""), attr: { "aria-label": label } });
		this.host.icon(b.createSpan({ cls: "lm-ic" }), icon);
		if (text) b.createSpan({ text });
		b.addEventListener("mousedown", (e) => e.preventDefault());
		b.addEventListener("click", run);
		return b;
	}
	private drawBar(): void {
		const left = this.bar.createDiv({ cls: "lm-name" });
		this.title = left.createEl("b");
		this.count = left.createEl("small");
		const right = this.bar.createDiv({ cls: "lm-tools" });
		const seg = right.createDiv({ cls: "lm-seg is-modes" });
		for (const [id, text] of MODES) {
			const b = seg.createEl("button", { text });
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", () => this.setMode(id));
			this.segs.set(id, b);
		}
		this.undoBtn = this.button(right, "undo-2", "Undo", () => this.undo());
		this.button(right, "search", "Find", () => this.toggleFind());
		this.button(right, "sliders-horizontal", "Options", (e) => this.options(e.currentTarget as HTMLElement));
		this.fullBtn = this.button(right, "maximize-2", "Fullscreen", () => {
			this.host.setChromeHidden(!this.host.chromeHidden);
			this.syncFull();
		});
		this.button(right, "share", "Export to Word", () => this.host.exportWord(), "Export to Word");
	}
	syncFull(): void {
		const on = this.host.chromeHidden, i = this.fullBtn.querySelector<HTMLElement>(".lm-ic");
		if (this.fullBtn.dataset.on === String(on) || !i) return;
		this.fullBtn.dataset.on = String(on);
		i.empty();
		this.host.icon(i, on ? "minimize-2" : "maximize-2");
		this.fullBtn.setAttribute("aria-label", on ? "Leave fullscreen" : "Fullscreen");
	}
	lift(): void {
		this.root.style.setProperty("--lm-lift", this.host.lift() + "px");
	}
	private restyle(): void {
		this.root.toggleClass("is-tight", this.root.clientWidth < 900);
		this.root.toggleClass("is-small", this.root.clientWidth < 620);
	}
	private scrolled(): void {
		const top = this.mode === "full" && this.page?.view.scrollDOM.scrollTop < 330 && this.root.hasClass("has-picture");
		this.bar.toggleClass("on-picture", !!top);
	}
	undo(): void {
		this.page.undo();
		this.changed();
	}
	private key(e: KeyboardEvent): void {
		const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
		if (e.key === "Escape" && this.pop) {
			e.preventDefault();
			this.pop.close();
			this.focus();
			return;
		}
		if ((e.target as HTMLElement).closest("input, [contenteditable=plaintext-only]")) return;
		if (mod && k === "f") {
			e.preventDefault();
			e.stopPropagation();
			this.toggleFind(true);
		} else if (this.mode !== "full" && mod && (k === "z" || k === "y")) {
			e.preventDefault();
			e.stopPropagation();
			if (k === "y" || e.shiftKey) this.page.redo();
			else this.page.undo();
			this.changed();
		}
	}

	// --- what is drawn when ---

	/** Show the story another way: the note looked at stays where it is on the screen, or `to` comes there. */
	setMode(mode: LoomMode, to: At | null = null): void {
		const was = this.mode;
		this.page.finish();
		this.arrive?.();
		if (was === mode && this.root.dataset.mode === mode) return void (to && mode === "full" && this.page.show(to, 200));
		const from = this.root.dataset.mode ? this.spots() : new Map<string, Spot>(), r = this.root.getBoundingClientRect();
		const sheets = this.root.dataset.mode ? this.sheets() : from;
		const at = to ?? this.looked(from, r), spot = at && from.get(at.join("."));
		const y = Math.max(104, Math.min(r.height - 300, spot ? spot.y - r.top : r.height * 0.3));
		const old = was === "full" ? this.pageEl : this.cards;
		// (the cards shown now stay until the change is over; beside the page there are only empty ones)
		if (was === "full") this.cards.remove();
		this.cards = createDiv({ cls: "lm-cards" });
		this.root.insertBefore(this.cards, this.bar);
		old.addClass("is-leaving");
		this.mode = mode;
		this.root.dataset.mode = mode;
		this.segs.forEach((b, id) => b.toggleClass("is-on", id === mode));
		this.thumb();
		this.drawn = "";
		this.draw();
		this.scrolled();
		const now = mode === "full" ? this.pageEl : this.cards;
		if (mode === "full") {
			if (at) this.page.show(at, y);
			else this.page.view.requestMeasure();
		} else {
			this.root.tabIndex = -1;
			this.root.focus({ preventScroll: true });
			const card = at && this.cardAt(at);
			if (card) this.cards.scrollTop += card.getBoundingClientRect().top - r.top - y;
		}
		if (from.size) this.travel(from, sheets, old, now);
		else this.leave(old);
		this.remember();
	}
	/** Stands while one view turns into another: puts everything where it ends at once. */
	private arrive: (() => void) | null = null;
	private leave(old: HTMLElement): void {
		old.removeClass("is-leaving");
		if (old !== this.pageEl && old !== this.cards) old.remove();
	}
	/** Where the sheets of the scenes are, in the two views that have them. */
	private sheets(): Map<string, Spot> {
		const out = new Map<string, Spot>(), r = this.root.getBoundingClientRect();
		if (this.mode === "titles") return out;
		for (const el of Array.from(this.mode === "full" ? this.pageEl.querySelectorAll<HTMLElement>(".lm-sheet") : this.cards.querySelectorAll<HTMLElement>(".lm-peek"))) {
			const b = el.getBoundingClientRect();
			if (b.bottom > r.top && b.top < r.bottom) out.set(el.dataset.k?.slice(1) ?? el.dataset.scene!, { x: b.left, y: b.top, w: b.width, h: b.height });
		}
		return out;
	}
	/** Where the notes in sight are, whichever way they are shown. */
	private spots(): Map<string, Spot> {
		if (this.mode === "full") return this.page.places();
		const out = new Map<string, Spot>(), r = this.root.getBoundingClientRect();
		for (const el of Array.from(this.cards.querySelectorAll<HTMLElement>("[data-at]"))) {
			const b = el.getBoundingClientRect();
			if (b.bottom < r.top || !b.width) continue;
			if (b.top > r.bottom) break;
			out.set(el.dataset.at!, { x: b.left, y: b.top, w: b.width, h: b.height });
		}
		return out;
	}
	/** The note with the cursor, if it is in sight, or else the one in the middle. */
	private looked(spots: Map<string, Spot>, r: DOMRect): At | null {
		const { at } = this.page, mid = r.top + r.height * 0.45;
		const own = at && spots.get(at.join("."));
		if (!spots.size || (own && own.y + own.h > r.top + 90 && own.y < r.bottom - 130)) return at;
		let best: At | null = null, far = Infinity;
		spots.forEach((s, key) => {
			const d = Math.max(0, s.y - mid, mid - s.y - s.h);
			if (d < far) (far = d), (best = key.split(".").map(Number) as At);
		});
		return best;
	}
	/** The paper of each note in sight goes from where it was to where it is now, while one text gives way to the other. */
	private travel(notes: Map<string, Spot>, sheets: Map<string, Spot>, old: HTMLElement, now: HTMLElement): void {
		if (reduced?.matches) return this.leave(old);
		now.addClass("is-coming");
		const layer = createDiv({ cls: "lm-moving" }), running: Animation[] = [];
		this.root.prepend(layer);
		let frame = 0, over = false;
		const arrive = (this.arrive = () => {
			if (over) return;
			over = true;
			this.arrive = null;
			cancelAnimationFrame(frame);
			running.forEach((a) => a.cancel());
			layer.remove();
			now.removeClass("is-coming");
			this.leave(old);
		});
		const go = () => {
			// a page and its shorter self are the same sheets; cards are cut out of them, or put together again
			const whole = this.mode !== "titles" && sheets.size > 0, from = whole ? sheets : notes, to = whole ? this.sheets() : this.spots(), r = this.root.getBoundingClientRect(), ease = "cubic-bezier(.22,.8,.24,1)";
			// (of a note longer than the window, only what is in sight moves)
			const clip = (s: Spot) => {
				const y = Math.max(r.top - 60, s.y), foot = Math.min(r.bottom + 60, s.y + s.h);
				return { x: s.x - r.left, y: y - r.top, w: s.w, h: Math.max(1, foot - y) };
			};
			let n = 0;
			to.forEach((spot, key) => {
				const start = from.get(key);
				if (!start || n++ > 40) return;
				const a = clip(start), b = clip(spot), el = layer.createDiv(), color = whole ? "" : this.cardAt(key.split(".").map(Number) as At)?.dataset.color;
				if (color) el.dataset.color = color;
				el.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
				running.push(el.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${a.w / b.w},${a.h / b.h})` }, { transform: "none" }], { duration: 280, easing: ease, fill: "both" }));
			});
			running.push(old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: "ease-out", fill: "both" }));
			const last = now.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 190, delay: 80, easing: "ease-out", fill: "both" });
			running.push(last);
			now.removeClass("is-coming");
			last.finished.then(arrive, () => undefined);
		};
		// the page needs a moment to know where its lines are
		frame = requestAnimationFrame(() => (frame = requestAnimationFrame(go)));
	}
	/** The light part of the switch slides to the word chosen. */
	private thumb(measure = false): void {
		if (measure) this.segs.forEach((b, id) => this.at.set(id, [b.offsetLeft, b.offsetWidth]));
		const [x, w] = this.at.get(this.mode) ?? [0, 0], seg = this.segs.get(this.mode)?.parentElement;
		seg?.style.setProperty("--x", x + "px");
		seg?.style.setProperty("--w", w + "px");
	}
	private at = new Map<LoomMode, [number, number]>();
	private remember(): void {
		this.host.remember(this.mode, this.page.doc.lineAt(this.page.view.state.selection.main.head).number - 1);
	}
	private changed(): void {
		if (!this.page) return;
		this.undoBtn.toggleClass("is-off", !this.page.canUndo);
		this.mark();
		window.clearTimeout(this.later);
		this.later = window.setTimeout(() => {
			this.draw();
			this.remember();
		}, this.mode === "full" ? 350 : 0);
	}
	private textOf(n: LoomNote): string {
		const out: string[] = [];
		for (let i = n.from; i < n.to; i++) out.push(plainText(this.page.doc.line(i + 1).text));
		return out.join("\n");
	}
	private draw(): void {
		const { story, doc } = this.page;
		if (this.counted?.doc !== doc) this.counted = { doc, words: story.scenes.map((s) => s.notes.map((n) => countWords(this.textOf(n)))) };
		const { words } = this.counted;
		const total = story.scenes.reduce((t, s, i) => (s.aside ? t : t + words[i].reduce((a, b) => a + b, 0)), 0);
		this.title.setText(plainText(story.title >= 0 ? story.name : this.name) || "Untitled");
		this.count.setText(many(total, "word"));
		// (only what has changed is drawn anew: a long story has thousands of notes)
		const width = this.root.clientWidth;
		if (this.lined?.doc !== doc || this.lined.width !== width) {
			this.lined = { doc, width };
			this.drawLine(words);
		} else this.mark();
		if (this.mode === "full" || (this.drawn === this.mode && this.drawnDoc === doc)) return;
		this.drawn = this.mode;
		this.drawnDoc = doc;
		const top = this.cards.scrollTop;
		this.cards.empty();
		if (this.mode === "titles") this.drawTitles(words);
		else this.drawPeek();
		this.cards.scrollTop = top;
		this.dim();
	}

	// --- the timeline ---

	private drawLine(words: number[][]): void {
		const { story, doc } = this.page, total = words.flat().length || 1;
		const all = words.flat().reduce((a, b) => a + b, 0) || 1;
		const room = Math.max(300, this.root.clientWidth - 260), gap = total > 120 ? 1 : total > 60 ? 2 : 4, least = total > 120 ? 2 : total > 60 ? 3 : 5;
		const k = Math.min(0.4, Math.max(0.002, (room - total * gap) / all));
		const keep = this.line.scrollLeft;
		this.line.empty();
		const row = this.line.createDiv({ cls: "lm-scenes" });
		row.style.setProperty("--gap", gap + "px");
		story.scenes.forEach((s, si) => {
			const el = row.createDiv({ cls: "lm-scene" + (s.aside ? " is-aside" : "") });
			el.dataset.s = String(si);
			el.createSpan({ text: s.head < 0 ? "Opening" : plainText(s.name) || "Untitled scene" });
			const d = el.createDiv();
			if (s.aside) d.setText(many(s.notes.length, "note"));
			else
				s.notes.forEach((n, ni) => {
					const u = d.createEl("u");
					u.dataset.n = String(ni);
					u.style.width = Math.max(least, Math.round(words[si][ni] * k)) + "px";
					if (n.color) u.dataset.color = n.color;
					u.setAttribute("aria-label", nameOf(doc, n).text);
				});
			el.addEventListener("click", (e) => {
				const u = (e.target as HTMLElement).closest<HTMLElement>("u");
				const n = s.notes[u ? +u.dataset.n! : 0];
				if (this.mode === "full") this.page.goTo(u && n ? n.from : s.head >= 0 ? s.head : s.from);
				else (u ? this.cardAt([si, +u.dataset.n!]) : this.cards.querySelector(`[data-scene="${si}"]`))?.scrollIntoView({ block: "center", behavior: "smooth" });
			});
		});
		this.line.scrollLeft = keep;
		this.mark();
	}
	/** Show on the timeline where the cursor is. */
	private mark(): void {
		const at = this.page?.at;
		this.line.querySelectorAll(".is-here").forEach((e) => e.removeClass("is-here"));
		if (!at) return;
		const el = this.line.querySelector<HTMLElement>(`[data-s="${at[0]}"]`);
		el?.addClass("is-here");
		el?.querySelector(`[data-n="${at[1]}"]`)?.addClass("is-here");
		if (el && (el.offsetLeft < this.line.scrollLeft || el.offsetLeft + el.offsetWidth > this.line.scrollLeft + this.line.clientWidth)) this.line.scrollLeft = el.offsetLeft - 60;
	}

	// --- cards ---

	private cardAt(at: At): HTMLElement | null {
		return this.cards.querySelector<HTMLElement>(`[data-at="${at.join(".")}"]`);
	}
	private do(move: Move | null, say = ""): boolean {
		const done = this.page.do(move, false);
		this.changed();
		if (done && say) this.host.say(say, () => this.undo());
		return done;
	}
	private change(edits: LineEdit[]): void {
		this.page.change(edits);
		this.changed();
	}
	private open1(at: At): void {
		const n = this.page.story.scenes[at[0]]?.notes[at[1]];
		if (!n) return;
		this.setMode("full", at);
	}

	private drawTitles(words: number[][]): void {
		const { story, doc } = this.page, { length } = this.host.look;
		const longest = Math.max(1, ...words.flat());
		story.scenes.forEach((s, si) => {
			const row = this.cards.createDiv({ cls: "lm-row" + (s.aside ? " is-aside" : "") });
			row.dataset.scene = String(si);
			this.sceneHead(row, si, s.aside ? "Not in the story" : many(words[si].reduce((a, b) => a + b, 0), "word"));
			const grid = row.createDiv({ cls: "lm-grid" });
			s.notes.forEach((n, ni) => {
				const name = nameOf(doc, n), card = grid.createDiv({ cls: "lm-card" + (name.own ? "" : " is-untitled") });
				card.dataset.at = si + "." + ni;
				if (n.color) card.dataset.color = n.color;
				card.createEl("b", { text: name.text });
				// the longest leaves room for a count of comments, so that all of them stay true to each other
				if (length === "line") card.createEl("u").style.width = `max(5px, ${Math.min(words[si][ni] * 1.2, (100 * words[si][ni]) / longest).toFixed(1)}px)`;
				else if (length === "words") card.createEl("small", { text: String(words[si][ni]) });
				this.badge(card, n);
				this.wire(card, [si, ni]);
			});
			const add = grid.createEl("button", { cls: "lm-add", attr: { "aria-label": s.aside ? "Add a note set aside" : "Add a note to this scene" } });
			this.host.icon(add, "plus");
			add.addEventListener("click", () => {
				const st = this.page.story;
				if (this.do(addNote(st, linesOf(this.page.doc), [si, st.scenes[si].notes.length]))) {
					this.setMode("full", this.page.at);
				}
			});
		});
		this.newScene();
	}
	/** How many comments are open in a note. */
	private badge(card: HTMLElement, n: LoomNote): void {
		const open = this.host.look.comments === "off" ? 0 : this.page.openIn(n.from, n.to);
		if (!open) return;
		const b = card.createSpan({ cls: "lm-badge", attr: { "aria-label": many(open, "comment") } });
		this.host.icon(b, "message-square");
		if (open > 1) b.createSpan({ text: String(open) });
	}
	private newScene(): void {
		const at = this.page.story.scenes.findIndex((s) => s.aside), b = createEl("button", { cls: "lm-new" });
		this.host.icon(b.createSpan({ cls: "lm-ic" }), "plus");
		b.createSpan({ text: "New scene" });
		b.addEventListener("click", () => {
			const { story } = this.page, to = story.scenes.findIndex((s) => s.aside);
			const where = to < 0 ? story.scenes.length : to;
			if (this.do(addScene(story, where, ""))) window.setTimeout(() => this.editScene(where), 30);
		});
		if (at >= 0) this.cards.insertBefore(b, this.cards.querySelector(`[data-scene="${at}"]`));
		else this.cards.append(b);
	}
	private sceneHead(row: HTMLElement, si: number, small: string): void {
		const s = this.page.story.scenes[si], h = row.createDiv({ cls: "lm-head" });
		const name = h.createDiv({ cls: "lm-scene-name", text: plainText(s.name) || (s.head < 0 ? "Before the first scene" : "Untitled scene") });
		if (!s.name) name.addClass("is-none");
		if (small) h.createEl("small", { text: small });
		name.addEventListener("click", () => this.editScene(si));
		h.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.sceneMenu(e, si);
		});
		if (s.head >= 0) this.dragScene(h, row, si);
	}
	private editScene(si: number): void {
		const el = this.cards.querySelector<HTMLElement>(`[data-scene="${si}"] .lm-scene-name`), s = this.page.story.scenes[si];
		if (!el || !s) return;
		this.write(el, plainText(s.name), "Name of the scene", (text) => this.change(renameScene(this.page.story, linesOf(this.page.doc), si, escapeText(text.trim(), false))));
	}
	private editCard(at: At): void {
		const el = this.cardAt(at)?.querySelector<HTMLElement>("b"), n = this.page.story.scenes[at[0]]?.notes[at[1]];
		if (!el || !n) return;
		el.closest(".is-untitled")?.removeClass("is-untitled");
		this.write(el, n.title, "Title", (text) => this.change(setTitle(this.page.story, at, text)));
	}
	/** Write a name where it stands. */
	private write(el: HTMLElement, text: string, hint: string, done: (text: string) => void): void {
		if (el.isContentEditable) return;
		const doc = this.page.doc;
		el.setText(text);
		el.dataset.hint = hint;
		el.addClass("is-editing");
		el.contentEditable = "plaintext-only";
		el.focus();
		const r = document.createRange();
		r.selectNodeContents(el);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(r);
		const ac = new AbortController();
		const end = (keep: boolean) => {
			ac.abort();
			el.contentEditable = "false";
			const now = el.textContent ?? "";
			this.drawn = "";
			// (a change from another device in the meantime: the place may be another's now)
			if (keep && now !== text && this.page.doc.eq(doc)) done(now);
			this.changed();
		};
		el.addEventListener("blur", () => end(true), ac);
		el.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key !== "Enter" && e.key !== "Escape") return;
			e.preventDefault();
			end(e.key === "Enter");
			this.root.focus({ preventScroll: true });
		}, ac);
	}

	private drawPeek(): void {
		const { story, doc } = this.page;
		story.scenes.forEach((s, si) => {
			const sheet = this.cards.createDiv({ cls: "lm-peek" + (s.aside ? " is-aside" : "") });
			sheet.dataset.scene = String(si);
			this.sceneHead(sheet, si, s.aside ? "Not in the story" : "");
			s.notes.forEach((n, ni) => {
				const el = sheet.createDiv({ cls: "lm-peek-note" });
				el.dataset.at = si + "." + ni;
				if (n.title || n.color) {
					const t = el.createDiv({ cls: "lm-tab", text: n.title });
					if (n.color) t.dataset.color = n.color;
				}
				const text = this.textOf(n).split("\n").filter((l) => l.trim());
				el.createDiv({ cls: "lm-peek-text" + (text.length ? "" : " is-none"), text: text.length ? text.slice(0, 4).join("\n").slice(0, 700) : "Nothing written yet" });
				this.badge(el, n);
				this.wire(el, [si, ni]);
			});
			void doc;
		});
		this.newScene();
	}

	/** Click opens it on the page, dragging moves it. */
	private wire(card: HTMLElement, at: At): void {
		card.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.noteMenu(e, at, false);
		});
		card.addEventListener("pointerdown", (e) => {
			if (e.button || (e.target as HTMLElement).isContentEditable) return;
			const peek = this.mode === "peek";
			let slot: HTMLElement | null = null, to: At | null = null;
			this.hold(e, card, {
				start: () => {
					slot = createDiv({ cls: peek ? "lm-slot is-on" : "lm-hole" });
					card.addClass(peek ? "is-held" : "is-out");
				},
				move: (x, y) => {
					to = peek ? this.nearNote(x, y, slot!) : this.nearCell(x, y, at, slot!);
				},
				drop: () => to && this.do(moveNote(this.page.story, linesOf(this.page.doc), at, to)),
				end: () => {
					slot?.remove();
					card.removeClass("is-out", "is-held");
				},
				click: () => this.open1(at),
			});
		});
	}
	private nearCell(x: number, y: number, at: At, slot: HTMLElement): At | null {
		let best: HTMLElement | null = null, far = Infinity;
		this.cards.querySelectorAll<HTMLElement>(".lm-grid").forEach((g) => {
			const r = g.getBoundingClientRect(), d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
			if (d < far) (far = d), (best = g);
		});
		const grid = best as HTMLElement | null;
		if (!grid) return null;
		const s = +grid.parentElement!.dataset.scene!, r = grid.getBoundingClientRect(), cs = getComputedStyle(grid);
		const cols = cs.gridTemplateColumns.split(" ").length, gap = parseFloat(cs.columnGap) || 9, w = (r.width + gap) / cols, h = (parseFloat(cs.gridAutoRows) || 112) + gap;
		const col = Math.max(0, Math.min(cols - 1, Math.floor((x - r.left) / w))), row = Math.max(0, Math.floor((y - r.top) / h));
		const cards = Array.from(grid.querySelectorAll<HTMLElement>(".lm-card:not(.is-out)"));
		const i = Math.min(cards.length, row * cols + col), before = cards[i] ?? grid.querySelector(".lm-add");
		if (slot.nextElementSibling !== before || slot.parentElement !== grid) grid.insertBefore(slot, before);
		return [s, s === at[0] && i >= at[1] ? i + 1 : i];
	}
	private nearNote(_x: number, y: number, slot: HTMLElement): At | null {
		const spots: { y: number; at: At; el: HTMLElement; after: boolean }[] = [];
		this.cards.querySelectorAll<HTMLElement>(".lm-peek").forEach((sheet) => {
			const s = +sheet.dataset.scene!, notes = Array.from(sheet.querySelectorAll<HTMLElement>(".lm-peek-note"));
			notes.forEach((n, i) => {
				const r = n.getBoundingClientRect();
				spots.push({ y: r.top, at: [s, i], el: n, after: false });
				if (i === notes.length - 1) spots.push({ y: r.bottom, at: [s, i + 1], el: n, after: true });
			});
			if (!notes.length) spots.push({ y: sheet.getBoundingClientRect().bottom, at: [s, 0], el: sheet.lastElementChild as HTMLElement, after: true });
		});
		spots.sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y));
		const b = spots[0];
		if (!b) return null;
		b.el.append(slot);
		slot.toggleClass("is-below", b.after);
		return b.at;
	}
	private dragScene(h: HTMLElement, row: HTMLElement, si: number): void {
		h.addEventListener("pointerdown", (e) => {
			if (e.button || (e.target as HTMLElement).isContentEditable) return;
			let to = -1;
			const slot = createDiv({ cls: "lm-slot is-on is-wide" });
			this.hold(e, h, {
				start: () => row.addClass("is-held"),
				move: (_x, y) => {
					const rows = Array.from(this.cards.querySelectorAll<HTMLElement>("[data-scene]"));
					let far = Infinity;
					rows.forEach((r, i) => {
						const b = r.getBoundingClientRect();
						for (const [yy, t] of [[b.top - 10, i], [b.bottom + 10, i + 1]] as const) {
							if (Math.abs(yy - y) >= far || (this.page.story.scenes[t]?.head ?? 0) < 0) continue;
							far = Math.abs(yy - y);
							to = t;
							r.append(slot);
							slot.toggleClass("is-below", t > i);
						}
					});
				},
				drop: () => to >= 0 && this.do(moveScene(this.page.story, linesOf(this.page.doc), si, to)),
				end: () => {
					slot.remove();
					row.removeClass("is-held");
				},
			});
		});
	}
	private hold(e: PointerEvent, el: HTMLElement, on: { start(): void; move(x: number, y: number): void; drop(): void; end(): void; click?(): void }): void {
		const from = { x: e.clientX, y: e.clientY }, box = el.getBoundingClientRect(), doc = this.page.doc, ac = new AbortController();
		let ghost: HTMLElement | null = null, last = from, roll = 0;
		const place = () => {
			const r = this.root.getBoundingClientRect();
			ghost!.style.left = last.x - r.left - (from.x - box.left) + "px";
			ghost!.style.top = last.y - r.top - (from.y - box.top) + "px";
			on.move(last.x, last.y);
		};
		const step = () => {
			const r = this.cards.getBoundingClientRect(), up = r.top + 120 - last.y, down = last.y - (r.bottom - 140);
			const by = up > 0 ? -Math.min(24, up / 5) : down > 0 ? Math.min(24, down / 5) : 0;
			if (by) {
				this.cards.scrollTop += by;
				on.move(last.x, last.y);
			}
			roll = requestAnimationFrame(step);
		};
		window.addEventListener("pointermove", (m) => {
			last = { x: m.clientX, y: m.clientY };
			if (!ghost) {
				if (Math.hypot(last.x - from.x, last.y - from.y) < 5) return;
				ghost = el.cloneNode(true) as HTMLElement;
				ghost.addClass("is-lifted");
				ghost.style.width = box.width + "px";
				ghost.style.maxHeight = "220px";
				this.root.append(ghost);
				this.root.addClass("is-dragging");
				on.start();
				roll = requestAnimationFrame(step);
			}
			place();
		}, ac);
		const end = (drop: boolean) => {
			ac.abort();
			cancelAnimationFrame(roll);
			if (!ghost) return drop && on.click?.();
			ghost.remove();
			this.root.removeClass("is-dragging");
			on.end();
			if (drop && this.page.doc.eq(doc)) on.drop();
		};
		window.addEventListener("pointerup", () => end(true), ac);
		window.addEventListener("pointercancel", () => end(false), ac);
		window.addEventListener("keydown", (k) => {
			if (k.key !== "Escape" || !ghost) return;
			k.preventDefault();
			k.stopPropagation();
			end(false);
		}, { signal: ac.signal, capture: true });
	}

	// --- menus ---

	noteMenu(e: MouseEvent, at: At | null, text: boolean): void {
		const items: MenuItem[] = [], { page } = this, scene = at && page.story.scenes[at[0]], n = at && scene && scene.notes[at[1]];
		if (n && at && scene) {
			const add = (title: string, icon: string, run: () => void, warning = false) => items.push({ title, icon, run, warning, section: "loom" });
			if (text) {
				if (page.canComment) add("Comment", "message-square-plus", () => page.comment());
				add("Start a new scene here", "heading", () => page.sceneHere());
			}
			add(n.title ? "Change title" : "Add title", "pencil", () => (this.mode === "titles" ? this.editCard(at) : this.mode === "full" ? page.editTitle(at) : (this.setMode("full", at), page.editTitle(at))));
			add("Colour", "palette", () => this.colours(e, at));
			if (at[1] > 0) add("Join to the note above", "fold-vertical", () => this.do(joinNote(page.story, linesOf(page.doc), at)));
			if (!scene.aside) add("Set aside", "archive", () => this.do(setAside(page.story, linesOf(page.doc), at), "Set aside, at the end of the story."));
			add("Delete note", "trash-2", () => this.do(removeNote(page.story, at), "Note deleted."), true);
		}
		if (items.length || text) this.host.menu(e, items, text);
	}
	private sceneMenu(e: MouseEvent, si: number): void {
		const { page } = this, s = page.story.scenes[si], items: MenuItem[] = [];
		const add = (title: string, icon: string, run: () => void) => items.push({ title, icon, run, section: "loom" });
		add("Rename", "pencil", () => this.editScene(si));
		if (!s.aside) add("New scene above", "plus", () => this.do(addScene(page.story, si, "")) && window.setTimeout(() => this.editScene(si), 30));
		if (!s.aside && s.head >= 0 && si > 0) add("Join to the scene above", "fold-vertical", () => this.change(joinScene(page.story, si)));
		this.host.menu(e, items, false);
	}

	// --- things that float ---

	private float(cls: string, place: (el: HTMLElement) => void, fill: (el: HTMLElement) => void): void {
		this.pop?.close();
		const el = this.root.createDiv({ cls: "lm-pop " + cls }), ac = new AbortController();
		fill(el);
		place(el);
		const close = () => {
			ac.abort();
			el.remove();
			if (this.pop?.el === el) this.pop = null;
		};
		this.pop = { el, close };
		window.setTimeout(() => window.addEventListener("pointerdown", (e) => !el.contains(e.target as Node) && close(), { signal: ac.signal, capture: true }));
	}
	private colours(e: MouseEvent, at: At): void {
		const r = this.root.getBoundingClientRect();
		this.float("lm-colours", (el) => {
			el.style.left = Math.max(8, Math.min(r.width - el.offsetWidth - 8, e.clientX - r.left)) + "px";
			el.style.top = Math.max(8, Math.min(r.height - el.offsetHeight - 8, e.clientY - r.top)) + "px";
		}, (el) => {
			const n = this.page.story.scenes[at[0]]?.notes[at[1]];
			for (const c of ["", ...LOOM_COLORS]) {
				const b = el.createEl("button", { cls: "lm-dot" + ((n?.color ?? "") === c ? " is-on" : ""), attr: { "aria-label": c ? c[0].toUpperCase() + c.slice(1) : "No colour" } });
				if (c) b.dataset.color = c;
				b.addEventListener("click", () => {
					this.pop?.close();
					const now = this.page.story.scenes[at[0]]?.notes[at[1]];
					if (now) this.change(setTitle(this.page.story, at, now.title, c));
				});
			}
		});
	}

	applyLook(): void {
		const { font, size, width, leading, indent } = this.host.look, st = this.root.style;
		st.setProperty("--lm-font", font ? `${JSON.stringify(font)}, "Yarn Page", Georgia, serif` : `"Yarn Page", Georgia, serif`);
		st.setProperty("--lm-size", size + "px");
		st.setProperty("--lm-lh", Math.round(size * leading) + "px");
		st.setProperty("--lm-em", String(width));
		st.setProperty("--lm-indent", indent + "em");
		this.root.dataset.comments = this.host.look.comments;
		this.page?.redraw();
		this.page?.view.requestMeasure();
	}
	private options(from: HTMLElement): void {
		if (this.pop?.el.hasClass("lm-options")) return this.pop.close();
		from.addEventListener("pointerdown", (e) => this.pop && e.stopPropagation(), { once: true });
		const { look } = this.host;
		const set = (part: Partial<LoomLook>) => {
			Object.assign(look, part);
			this.host.saveLook();
			this.applyLook();
			if (part.length || part.comments) {
				this.drawn = "";
				this.draw();
			}
		};
		this.float("lm-options", () => undefined, (el) => {
			if (this.mode !== "titles") {
				el.createEl("h4", { text: "Typeface" });
				this.fonts(el, (font) => set({ font }));
				el.createEl("hr");
				const slide = (label: string, min: number, max: number, step: number, now: number, say: (n: number) => string, put: (n: number) => void) => {
					const row = el.createDiv({ cls: "lm-opt" });
					row.createEl("label", { text: label });
					const i = row.createEl("input", { type: "range", attr: { min, max, step, "aria-label": label } }), v = row.createSpan({ text: say(now) });
					i.value = String(now);
					const paint = () => i.style.setProperty("--at", (100 * (+i.value - min)) / (max - min) + "%");
					paint();
					i.addEventListener("input", () => {
						v.setText(say(+i.value));
						paint();
						put(+i.value);
					});
				};
				slide("Text size", 14, 34, 1, look.size, String, (size) => set({ size }));
				slide("Page width", 26, 64, 1, look.width, (n) => (n === 39 ? "As in Word" : n < 39 ? "Narrower" : "Wider"), (width) => set({ width }));
				slide("Line spacing", 1.1, 2.2, 0.05, look.leading, (n) => String(+n.toFixed(2)), (leading) => set({ leading }));
				slide("Indent", 0, 3, 0.25, look.indent, (n) => (n === 0 ? "None" : n === 0.75 ? "Half" : n === 1.5 ? "Full" : String(n)), (indent) => set({ indent }));
			}
			const pick = <T extends string>(label: string, list: readonly (readonly [T, string])[], now: T, put: (v: T) => void) => {
				const row = el.createDiv({ cls: "lm-opt" });
				row.createEl("label", { text: label });
				const seg = row.createDiv({ cls: "lm-seg is-small" });
				for (const [id, text] of list) {
					const b = seg.createEl("button", { text, cls: now === id ? "is-on" : "" });
					b.addEventListener("click", () => {
						seg.querySelectorAll(".is-on").forEach((x) => x.removeClass("is-on"));
						b.addClass("is-on");
						put(id);
					});
				}
			};
			if (this.mode === "titles") pick("Length on cards", [["line", "Line"], ["words", "Words"], ["off", "Off"]] as const, look.length, (length) => set({ length }));
			pick("Comments", [["open", "Open"], ["all", "All"], ["off", "Off"]] as const, look.comments, (comments) => set({ comments }));
			const marks = this.page.wordMarks;
			if (marks) {
				const b = el.createDiv({ cls: "lm-cuts" }).createEl("button", { text: marks === 1 ? "Make the [AS1] in the text a comment" : `Make the ${marks} marks like [AS1] comments` });
				b.addEventListener("click", () => {
					this.pop?.close();
					this.root.querySelector(".lm-ask-marks")?.remove();
					this.takeMarks();
				});
			}
		});
	}
	/** The whole story cut into notes anew: how many there are, how many there would be, and doing it. */
	recut(how: "paragraphs" | "headings"): { now: number; then: number; run(): void } {
		this.page.finish();
		const { story, doc } = this.page, now = story.scenes.reduce((n, s) => n + s.notes.length, 0);
		const edits = how === "paragraphs" ? cutAtParagraphs(story, linesOf(doc)) : cutAtHeadings(story);
		return {
			now,
			then: how === "paragraphs" ? now + edits.length : now - edits.length,
			run: () => {
				// (another device may have changed it in the meantime)
				if (!edits.length || !this.page.doc.eq(doc)) return this.host.say("The story has changed since. Please try again.");
				this.change(edits);
				this.host.say("Cut into notes again. The text is as it was.", () => this.undo());
			},
		};
	}
	private fonts(el: HTMLElement, pick: (font: string) => void): void {
		const find = el.createDiv({ cls: "lm-search" });
		this.host.icon(find.createSpan({ cls: "lm-ic" }), "search");
		const input = find.createEl("input", { type: "text", placeholder: "Search this computer’s fonts" });
		const list = el.createDiv({ cls: "lm-fonts" });
		let all: string[] = [];
		const { look } = this.host;
		const show = () => {
			const q = input.value.trim().toLowerCase(), names = all.filter((f) => f.toLowerCase().includes(q));
			if (look.font && !q && !names.includes(look.font)) names.unshift(look.font);
			list.empty();
			for (const f of [...("yarn’s own".includes(q) ? [""] : []), ...names].slice(0, 400)) {
				const b = list.createEl("button", { cls: "lm-font" + (f === look.font ? " is-on" : "") });
				const t = b.createSpan({ text: f || "Atelier’s own" });
				t.style.fontFamily = f ? `${JSON.stringify(f)}, "Yarn Page"` : `"Yarn Page"`;
				if (f === look.font) this.host.icon(b.createSpan({ cls: "lm-ic" }), "check");
				b.addEventListener("click", () => {
					pick(f);
					show();
				});
			}
			if (!names.length && q && list.childElementCount === 0) list.createDiv({ cls: "lm-none", text: "No font by that name on this computer." });
		};
		input.addEventListener("input", show);
		show();
		const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
		if (!query) return void list.createDiv({ cls: "lm-none", text: "This device doesn’t say which fonts it has." });
		query.call(window).then(
			(got) => {
				all = [...new Set(got.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
				if (!list.isConnected) return;
				show();
				list.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
			},
			() => list.createDiv({ cls: "lm-none", text: "This device doesn’t say which fonts it has." }),
		);
	}

	// --- finding ---

	private findInput!: HTMLInputElement;
	private findCount!: HTMLElement;
	private drawFind(): void {
		this.host.icon(this.findBar.createSpan({ cls: "lm-ic" }), "search");
		this.findInput = this.findBar.createEl("input", { type: "text", placeholder: "Find in the story" });
		this.findCount = this.findBar.createEl("small");
		this.button(this.findBar, "chevron-up", "The one before", () => this.jump(-1));
		this.button(this.findBar, "chevron-down", "The next one", () => this.jump(1));
		this.button(this.findBar, "x", "Close", () => this.toggleFind(false));
		this.findInput.addEventListener("input", () => {
			const n = this.page.find(this.findInput.value);
			if (n && this.mode === "full") this.findCount.setText(`${this.page.next(1, this.page.view.state.selection.main.from)} of ${n}`);
			else this.findCount.setText(this.findInput.value ? (n ? String(n) : "None") : "");
			this.dim();
		});
		this.findInput.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") this.jump(e.shiftKey ? -1 : 1);
			else if (e.key === "Escape") this.toggleFind(false);
			else return;
			e.preventDefault();
		});
	}
	private jump(d: 1 | -1): void {
		if (this.mode !== "full") return;
		const i = this.page.next(d);
		if (i) this.findCount.setText(`${i} of ${this.page.hits.length}`);
	}
	toggleFind(on = !this.findBar.hasClass("is-on")): void {
		this.findBar.toggleClass("is-on", on);
		if (on) {
			const sel = this.page.view.state.selection.main;
			if (!sel.empty && this.mode === "full" && this.page.doc.lineAt(sel.from).number === this.page.doc.lineAt(sel.to).number) {
				this.findInput.value = plainText(this.page.doc.sliceString(sel.from, sel.to));
				this.findInput.dispatchEvent(new Event("input"));
			}
			this.findInput.focus();
			this.findInput.select();
		} else {
			this.findInput.value = "";
			this.findCount.setText("");
			this.page.find("");
			this.dim();
			this.focus();
		}
	}
	/** Among cards, what is looked for stays bright. */
	private dim(): void {
		const q = this.findInput.value, { doc, story, hits } = this.page;
		if (this.mode === "full") return;
		const lines = new Set(q ? hits.map((h) => doc.lineAt(h.from).number - 1) : []);
		this.cards.querySelectorAll<HTMLElement>("[data-at]").forEach((c) => {
			const [s, n] = c.dataset.at!.split(".").map(Number), it = story.scenes[s]?.notes[n];
			let hit = !q || !!it?.title.toLowerCase().includes(q.toLowerCase());
			for (let i = it?.from ?? 0; !hit && it && i < it.to; i++) hit = lines.has(i);
			c.toggleClass("is-dim", !hit);
		});
	}
}
