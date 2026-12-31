// The card board itself. Plain DOM only, so it can be mounted both inside Obsidian
// and in a browser test harness with a mock vault.

import { buildPreview, foldSearch, isPlaceholderTitle, Preview } from "./preview";
import { SearchIndex } from "./searchindex";
import type { SyncStatus } from "./syncstatus";
import { COLORS, WALLPAPERS, contrastInk, resolveColor, wallpaperById, wallpaperImageLink } from "./palette";

export interface NoteRef {
	id: string; // vault path
	title: string; // basename
	mtime: number;
	/** The date the list is sorted by (edited or created), for the scrubber. */
	date?: number;
}

export interface BoardState {
	scroll?: number;
	query?: string;
	/** The note at the top of the screen and how far it was scrolled, so deep positions survive. */
	anchor?: string;
	offset?: number;
	/** The notes in view, the topmost first: id, offset, and place in the list. Any of them can hold the place when others are deleted or move. */
	near?: Array<[string, number, number]>;
}
/** A place on the board to come back to. */
type Spot = Array<{ id: string; offset: number; idx: number }>;
const spotOf = (s: BoardState): Spot | null =>
	s.near?.length ? s.near.map(([id, offset, idx]) => ({ id, offset, idx })) : s.anchor ? [{ id: s.anchor, offset: s.offset ?? 0, idx: 0 }] : null;

export interface NoteStyle {
	color?: string;
	wallpaper?: string;
	pinned?: boolean;
	/** Overrides the board's own choice of which notes are big, in looks that have big notes. */
	big?: boolean;
}

export interface BoardHost {
	listNotes(): NoteRef[];
	read(id: string): Promise<string>;
	getStyle(id: string): NoteStyle;
	/** Resolves to false if it could not be saved. */
	setStyle(id: string, patch: NoteStyle): Promise<boolean | void>;
	/** Resolve an image link found in a note (or a wallpaper link) to a URL the webview can load. */
	resolveImage(link: string, sourceId: string): string | null;
	open(id: string, newTab?: boolean): void;
	create(): void;
	remove(id: string): Promise<void>;
	/** Optional: the note's tags, without "#" (from properties and inline #tags). */
	getTags?(id: string): string[];
	/** Optional: how to display a tag (custom label names); defaults to the tag itself. */
	tagLabel?(tag: string): string;
	/** The colour sheet was opened or closed. */
	sheet?(open: boolean): void;
	/** Optional: let the user pick a vault image; returns a wallpaper value like "[[pic.jpg]]". */
	pickImage?(): Promise<string | null>;
	isDark(): boolean;
	icon(el: HTMLElement, name: string): void;
	previewLines: number;
	/** "date" sorts (edited/created) scrub by month; "name" sort scrubs by letter. */
	sortKind?: "date" | "name";
	/** Show the drag-to-date scrubber on the right edge. */
	scrubber?: boolean;
	/** How a card shows that its note continues: "…", a fade, or nothing. */
	overflow: "ellipsis" | "fade" | "none";
	/** How a label chip that is too long for its card ends: faded out, or with "…". */
	chipOverflow?: "fade" | "ellipsis";
	/** Hex colour for the + button; empty uses the theme accent. */
	fabColor: string;
	/** Optional: hide/show the surrounding app UI (Obsidian's header and bottom bar). */
	chromeHidden?: boolean;
	setChromeHidden?(hidden: boolean): void;
	/** Optional: pixels at the bottom of the screen covered by floating app UI. */
	bottomInset?(): number;
	/** Optional: what Obsidian Sync is doing, shown as a dot in the search bar; null shows nothing. */
	syncStatus?(): SyncStatus | null;
	/** Optional: show what Sync has been doing, for a tap on that dot. */
	openSync?(): void;
	/** Optional: a picture for the pinned notes' panel when none of them has one; null leaves the panel out. */
	panelPicture?(): string | null;
	/** Optional: how much of that picture stands clear above the pinned notes, 1 being the usual; and a new choice, dragged on the board. */
	panelRise?(): number;
	setPanelRise?(rise: number): void;
	/** Optional: how the look in use lays the board out, where it differs from the usual. */
	look?: BoardLook | null;
	/** Optional: a search index that outlives this board (the plugin's); otherwise the board keeps its own. */
	index?: SearchIndex;
}

/** What a look changes in the board's layout. Colours and type are left to its styles. */
export interface BoardLook {
	/** On a wide view: the narrowest and widest a card gets, and the space between cards (px). */
	card: number;
	maxCard: number;
	gap: number;
	/** Every tag with its number of notes, in a row beside the search bar (under it on a phone). */
	tagRow: boolean;
	/** Pinned notes share one panel at the top left. */
	panel: boolean;
	/** Now and then a note is big: long writing two columns wide, one with a picture tall. */
	big: boolean;
}

/** How long one search took, for the timing report. */
export interface SearchTiming {
	query: string;
	notes: number;
	matched: number;
	/** Notes that still had to be read from disk when the search started, and how long that took. */
	unread: number;
	readMs: number;
	/** Matching the notes against the query (once everything was read). */
	filterMs: number;
	/** From the search starting to the first cards being on screen. */
	firstCardsMs: number;
	/** From the search starting to the final cards being on screen. */
	totalMs: number;
	cards: number;
}

interface CachedPreview {
	mtime: number;
	preview: Preview;
}

const SYNC_LABELS: Record<SyncStatus, string> = {
	synced: "Synced",
	syncing: "Syncing",
	paused: "Sync paused",
	error: "Sync error",
	disconnected: "Sync not connected",
};

const BATCH = 24;
/** Search words that mean "notes without any tags". */
const UNTAGGED = new Set(["#unlabelled", "#unlabeled", "#untagged", "#notags"]);
const MIN_CARD = 150;
/** Above this width (desktop, tablets) cards get a fixed, roomier width and the grid centres. */
const WIDE = 600;
const WIDE_CARD = 240;
const GAP = 10;
/** A note this long (characters) has enough to say to be a big one. */
const BIG_TEXT = 280;
/** To end level above a big note, a card may show this many lines more, or fewer, and take this much more room at its foot (px). */
const MORE_LINES = 6;
const FEWER_LINES = 4;
const EASE = 22;
/** The least and the most of the panel's picture that can show above the pinned notes, 1 being the usual. */
export const RISE = { min: 0.4, max: 3 };
/** On the panel of pinned notes, a column's last card takes up to this much more room at its foot (px). */
const PANEL_ROOM = 60;

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	cls?: string,
	parent?: HTMLElement,
	text?: string,
): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	if (parent) parent.appendChild(e);
	return e;
}

/** Read a picture's tone. The app serves pictures from an address of their own, so that takes a copy asked for with leave to read it. */
function pictureTone(img: HTMLImageElement, card: HTMLElement): void {
	if (takeTone(img, card)) return;
	const copy = new Image();
	copy.crossOrigin = "anonymous";
	copy.onload = () => takeTone(copy, card);
	copy.src = img.src;
}

/** Take the colour a picture ends in at its foot, for the ground its note stands on. */
function takeTone(img: HTMLImageElement, card: HTMLElement): boolean {
	try {
		const c = document.createElement("canvas");
		c.width = c.height = 12;
		const g = c.getContext("2d", { willReadFrequently: true });
		if (!g) return false;
		g.drawImage(img, 0, 0, 12, 12);
		const d = g.getImageData(0, 8, 12, 4).data;
		const sum = [0, 0, 0];
		for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
		card.style.setProperty("--yarn-tone", `rgb(${sum.map((x) => Math.round((x * 4) / d.length)).join(" ")})`);
		const [red, green, blue] = sum;
		card.classList.toggle("is-sunny", red > blue * 1.35 && green > blue * 1.2 && green > red * 0.68);
		card.classList.add("has-tone");
		return true;
	} catch {
		return false; // a picture the page may not read keeps the usual ground
	}
}

/** Share sizes out over columns with this much room each, so that what is left over is as even as it gets: the longest first, then moves and swaps while they help. */
function shareOut(sizes: number[], room: number[]): number[] {
	const left = room.slice(), to = sizes.map(() => 0);
	for (const i of sizes.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a])) {
		to[i] = left.indexOf(Math.max(...left));
		left[to[i]] -= sizes[i];
	}
	/** Take `d` from column a to column b, if that evens them out. */
	const shift = (a: number, b: number, d: number): boolean => {
		if (a === b || (left[a] + d) ** 2 + (left[b] - d) ** 2 >= left[a] ** 2 + left[b] ** 2 - 1) return false;
		left[a] += d;
		left[b] -= d;
		return true;
	};
	for (let better = true, n = 0; better && n < 50; n++) {
		better = false;
		for (let i = 0; i < sizes.length; i++) {
			for (let b = 0; b < left.length; b++) if (shift(to[i], b, sizes[i])) (to[i] = b), (better = true);
			for (let k = 0; k < i; k++) if (shift(to[i], to[k], sizes[i] - sizes[k])) ([to[i], to[k]] = [to[k], to[i]]), (better = true);
		}
	}
	return to;
}

/** Two neighbouring columns for a note over both (see bestPair). */
interface Pair {
	at: number;
	hole: number;
	rest: number;
	crowd: number;
}

/** Where a big note went: its first column, how many it covers, and from where to where (px, upwards in renderAbove). */
interface Big {
	col: number;
	over: number;
	top: number;
	end: number;
}

export class Board {
	private host: BoardHost;
	private root: HTMLElement;
	private header!: HTMLElement;
	private scroller!: HTMLElement;
	private columnsEl!: HTMLElement;
	private columns: HTMLElement[] = [];
	private pinnedColumns: HTMLElement[] = [];
	private pinnedCount = 0;
	/** The panel holding the pinned notes, over the first columns, in looks that have one. */
	private panel: HTMLElement | null = null;
	private panelImg: HTMLImageElement | null = null;
	/** The big notes, worked out for what is on the board: two columns wide, or tall. */
	private shapes = new Map<string, "wide" | "tall">();
	/** Where the last few big notes went, to spread the next ones. */
	private bigAt: Big[] = [];
	/** The same for notes added above, counted upwards as renderAbove does. */
	private bigUp: Big[] = [];
	/** Cards of the batch being laid out: nobody has seen them yet, so they may still change height. */
	private unseen = new Set<HTMLElement>();
	/** What fitContent found: the height of a line, how many are shown, and how many more there are. */
	private fits = new WeakMap<HTMLElement, { lh: number; shown: number; more: number }>();
	private panelObs: ResizeObserver | null = null;
	/** Pinned notes on the whole board, whatever the search leaves of them: the panel's place depends on it. */
	private pinnedAll = 0;
	/** How far the search bar covers the top of the notes beside the panel (0 when it stands above them all). */
	private headroom = 0;
	private pinnedIds = new Set<string>();
	private chromeBtn: HTMLElement | null = null;
	private sentinel!: HTMLElement;
	private statusEl!: HTMLElement;
	private input!: HTMLInputElement;
	private clearBtn!: HTMLElement;
	private syncDot!: HTMLElement;
	private sheet: HTMLElement | null = null;
	private fab!: HTMLElement;
	private suggest!: HTMLElement;
	private tagRow!: HTMLElement;
	private tagRowKey = "";
	/** Pending end of the label list's exit motion (Resonance only). */
	private suggestLeave = 0;

	private cache = new Map<string, CachedPreview>();
	private index: SearchIndex;
	/** The most recent searches, newest last. */
	readonly timings: SearchTiming[] = [];
	/** Built card elements, reused across re-layouts so nothing flashes or re-animates. */
	private cards = new Map<string, { mtime: number; el: HTMLElement; /** Its picture, if the vault doesn't have that yet. */ lacks?: string }>();
	/** Signature of the list currently on screen; unchanged list = no rebuild. */
	private shownSig = "";
	private all: NoteRef[] = [];
	private shown: NoteRef[] = [];
	/** Others are rendered as a window [start, rendered) of `shown`; pinned are always all rendered. */
	private start = 0;
	private rendered = 0;
	/** One spacer at the top of each Others column, used to keep columns level when loading upward. */
	private spacers: HTMLElement[] = [];
	private topSentinel: HTMLElement | null = null;
	private scrub: HTMLElement | null = null;
	private thumb!: HTMLElement;
	private bubble!: HTMLElement;
	private marks!: HTMLElement;
	private dragging = false;
	private scrubHide: number | undefined;
	private scrubJump: number | undefined;
	private query = "";
	private loading = false;
	/** The batch of cards being added while `loading`. */
	private batch: Promise<void> = Promise.resolve();
	/** Bumped only when the columns are rebuilt; in-flight renders from an older layout stop. */
	private generation = 0;
	/** Bumped per filter/search run, so a slow search can tell it has been superseded. */
	private filterRun = 0;
	/** Width the cards were last laid out at (0 = the board was hidden, nothing measurable). */
	private lastWidth = -1;
	/** The place to go to once the board is shown: it was built, or its notes changed, while its tab was hidden. */
	private deferred: BoardState | null = null;
	/** Where the board was when last seen. A hidden one can't tell. */
	private seen: BoardState = {};
	private lookTimer: number | undefined;
	/** The place a rebuild is on its way to. One that starts before it is there goes to the same place. */
	private heading: Spot | null = null;
	private observer: IntersectionObserver | null = null;
	private resizeObs: ResizeObserver | null = null;
	private colCount = 0;
	private searchTimer: number | undefined;
	private suppressClick = false;
	/** Styles just chosen in the sheet, shown until Obsidian's metadata cache catches up. */
	private pendingStyle = new Map<string, NoteStyle>();
	/** Notes whose style is being saved, and how many times over. */
	private saving = new Map<string, number>();
	private sheetRepaint: (() => void) | null = null;

	constructor(root: HTMLElement, host: BoardHost) {
		this.root = root;
		this.host = host;
		this.index = host.index ?? new SearchIndex((id) => host.read(id));
		this.build();
	}

	// ---------- public API ----------

	get scrollTop(): number {
		return this.scroller.scrollTop;
	}

	get searchQuery(): string {
		return this.query;
	}

	/** Where the board is, for saving (Back navigation, restarts). */
	get state(): BoardState {
		if (this.deferred) return { ...this.deferred, query: this.query };
		if (!this.hidden()) this.look();
		return { ...this.seen, query: this.query };
	}
	private look(): void {
		const near = this.heading ?? this.spot();
		this.seen = {
			scroll: this.scroller.scrollTop,
			anchor: near?.[0].id,
			offset: near?.[0].offset,
			near: near?.map((n) => [n.id, Math.round(n.offset * 100) / 100, n.idx]),
		};
	}

	/** Restore scroll/query, e.g. after coming back from a note. */
	async restore(state: BoardState): Promise<void> {
		if (typeof state.query === "string" && state.query !== this.query) {
			this.input.value = state.query;
			this.query = state.query;
			this.updateClear();
		}
		if (this.hidden()) {
			this.deferred = state;
			return;
		}
		const spot = spotOf(state);
		const rebuilt = await this.refresh(spot);
		if (this.find(spot)) {
			if (!rebuilt) await this.goTo(spot);
			return;
		}
		if (typeof state.scroll === "number" && state.scroll > 0) {
			// Make sure enough cards exist to reach the old position.
			let guard = 0;
			while (this.scroller.scrollHeight - this.scroller.clientHeight < state.scroll && this.rendered < this.shown.length && guard++ < 50) {
				await this.renderUpTo(this.rendered + BATCH);
			}
			this.scroller.scrollTop = state.scroll;
		}
	}

	/** True while the board has no size (its tab is hidden): cards can't be measured or balanced. */
	private hidden(): boolean {
		return this.scroller.clientWidth === 0;
	}

	/** Re-read the note list (after vault changes) while keeping the scroll position. Resolves to true if the board was rebuilt. */
	async refresh(to: Spot | null = null): Promise<boolean> {
		if (this.hidden()) {
			this.deferred ??= this.state; // done when it is shown again
			return false;
		}
		this.root.style.setProperty("--yarn-lines", String(this.host.previewLines));
		const keepScroll = this.scroller.scrollTop;
		const spot = to ?? this.heading ?? this.spot();
		this.all = this.host.listNotes();
		this.renderTagRow();
		this.dropLatePictures();
		const rebuilt = await this.applyFilter(BATCH, spot);
		if (rebuilt && !spot) this.scroller.scrollTop = keepScroll;
		return rebuilt;
	}

	/** A picture can come after its note, by Sync say: the card made without it is made again. */
	private dropLatePictures(): void {
		for (const [id, c] of this.cards) {
			if (!c.lacks || !this.host.resolveImage(c.lacks, id)) continue;
			this.cards.delete(id);
			this.shownSig = "";
		}
	}

	/** Call when a note's metadata changed on disk: drops the optimistic style and repaints. */
	styleChanged(id: string): void {
		if (!this.saving.has(id)) this.pendingStyle.delete(id);
		if (!!this.styleOf(id).pinned !== this.pinnedIds.has(id)) void this.refresh();
		else this.restyle(id);
		this.columnsEl.querySelectorAll<HTMLElement>(".yarn-card").forEach((c) => {
			if (c.dataset.id === id) this.renderTags(c, id);
		});
		this.renderTagRow();
		this.sheetRepaint?.();
	}

	private styleOf(id: string): NoteStyle {
		const pending = this.pendingStyle.get(id);
		return pending ? { ...this.host.getStyle(id), ...pending } : this.host.getStyle(id);
	}

	/** Re-apply colours/wallpapers (theme change or frontmatter change). */
	restyle(id?: string): void {
		const cards = this.columnsEl.querySelectorAll<HTMLElement>(".yarn-card");
		cards.forEach((c) => {
			if (!id || c.dataset.id === id) this.styleCard(c, c.dataset.id!);
		});
	}

	/** Lift the + button (and the end of the list) above floating app UI such as Obsidian's bottom bar on phones and status bar on desktop. */
	updateInsets(): void {
		const lift = Math.max(0, Math.round(this.host.bottomInset?.() ?? 0));
		this.root.style.setProperty("--yarn-bottom-lift", lift + "px");
	}

	/** Show what Sync is doing now. Called for every step of a sync, so it only touches the page on a change. */
	updateSync(): void {
		const status = this.host.syncStatus?.() ?? null;
		const dot = this.syncDot;
		if ((dot.dataset.status ?? null) === status) return;
		if (status) {
			dot.dataset.status = status;
			dot.setAttribute("aria-label", SYNC_LABELS[status]);
		} else {
			delete dot.dataset.status;
			dot.removeAttribute("aria-label");
		}
	}

	/** Re-read the + button colour from settings. */
	applyFabColor(): void {
		const c = (this.host.fabColor || "").trim();
		this.fab.style.backgroundColor = c;
		this.fab.style.color = c ? contrastInk(c) : "";
	}

	/** Forget cached previews (e.g. after the preview-length setting changes). */
	clearCache(): void {
		this.cache.clear();
		this.cards.clear();
		this.shownSig = "";
	}

	focusSearch(): void {
		this.input.focus();
	}

	destroy(): void {
		this.observer?.disconnect();
		this.resizeObs?.disconnect();
		this.closeSheet();
		this.root.replaceChildren();
		this.root.classList.remove("yarn-root");
	}

	// ---------- construction ----------

	private build(): void {
		const r = this.root;
		r.classList.add("yarn-root");

		const header = (this.header = el("div", "yarn-header", r));
		const bar = el("div", "yarn-search", header);
		const sIcon = el("span", "yarn-search-icon", bar);
		this.host.icon(sIcon, "search");
		this.input = el("input", "yarn-search-input", bar);
		this.input.type = "search";
		this.input.placeholder = "Search your notes";
		this.input.setAttribute("enterkeyhint", "search");
		this.input.addEventListener("focus", () => this.showSuggestions());
		this.input.addEventListener("blur", () => window.setTimeout(() => this.hideSuggestions(), 150));
		this.input.addEventListener("input", () => {
			if (this.input.value) this.hideSuggestions();
			else this.showSuggestions();
			this.updateClear();
			window.clearTimeout(this.searchTimer);
			// Once every note is in the index a search is cheap, so the pause can be short.
			const wait = this.all.every((n) => this.index.has(n)) ? 80 : 160;
			this.searchTimer = window.setTimeout(() => {
				this.query = this.input.value;
				this.scroller.scrollTop = 0;
				void this.applyFilter(BATCH);
			}, wait);
		});
		this.input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") this.input.blur();
		});
		this.suggest = el("div", "yarn-suggest", header);
		this.suggest.style.display = "none";
		this.tagRow = el("div", "yarn-tagrow", header);
		this.tagRow.hidden = true;
		this.clearBtn = el("button", "yarn-icon-btn yarn-search-clear", bar);
		this.clearBtn.setAttribute("aria-label", "Clear search");
		this.host.icon(this.clearBtn, "x");
		this.clearBtn.addEventListener("click", () => {
			this.input.value = "";
			this.query = "";
			this.updateClear();
			void this.applyFilter(BATCH);
		});
		this.syncDot = el("span", "yarn-sync-dot", bar);
		if (this.host.openSync) {
			this.syncDot.classList.add("is-tappable");
			this.syncDot.setAttribute("role", "button");
			this.syncDot.addEventListener("click", () => this.host.openSync?.());
		} else this.syncDot.setAttribute("role", "img");
		this.updateSync();
		if (this.host.setChromeHidden) {
			const btn = (this.chromeBtn = el("button", "yarn-icon-btn yarn-chrome-btn", bar));
			btn.addEventListener("click", () => {
				this.host.setChromeHidden!(!this.host.chromeHidden);
				this.updateChromeBtn();
				window.setTimeout(() => this.updateInsets(), 60);
			});
			this.updateChromeBtn();
		}
		this.updateClear();
		this.root.style.setProperty("--yarn-lines", String(this.host.previewLines));

		this.scroller = el("div", "yarn-scroller", r);
		this.statusEl = el("div", "yarn-status", this.scroller);
		this.columnsEl = el("div", "yarn-columns", this.scroller);
		this.sentinel = el("div", "yarn-sentinel", this.scroller);

		const fab = (this.fab = el("button", "yarn-fab", r));
		fab.setAttribute("aria-label", "New note");
		this.host.icon(fab, "plus");
		fab.addEventListener("click", () => this.host.create());
		this.applyFabColor();
		this.updateInsets();

		this.observer = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (!e.isIntersecting) continue;
					if (e.target === this.sentinel) void this.renderMore();
					else void this.renderAbove();
				}
			},
			{ root: this.scroller, rootMargin: "600px 0px" },
		);
		this.observer.observe(this.sentinel);

		this.root.classList.toggle("yarn-chips-fade", this.host.chipOverflow !== "ellipsis");
		this.buildScrubber();
		this.scroller.addEventListener("scroll", () => this.onScroll(), { passive: true });

		this.resizeObs = new ResizeObserver(() => {
			const w = this.scroller.clientWidth;
			if (w === 0) return; // hidden: wait until there is something to measure
			if (this.deferred) {
				// Built, or its notes changed, while hidden (e.g. during Obsidian's startup): lay out for real now.
				const st = this.deferred;
				this.deferred = null;
				if (w !== this.lastWidth) this.shownSig = "";
				void this.restore(st);
			} else if (w !== this.lastWidth) {
				// Width changed: text wraps differently, so cut-offs and columns are re-measured.
				this.relayout(true);
			}
			this.updateInsets();
			this.tagRow.firstElementChild?.dispatchEvent(new Event("scroll")); // its ends fade by what it cuts off
		});
		this.resizeObs.observe(this.scroller);
	}

	// ---------- date scrubber ----------

	private buildScrubber(): void {
		const s = (this.scrub = el("div", "yarn-scrub", this.root));
		this.marks = el("div", "yarn-scrub-marks", s);
		this.thumb = el("div", "yarn-scrub-thumb", s);
		this.thumb.setAttribute("role", "slider");
		this.thumb.setAttribute("aria-label", "Scroll by date");
		el("div", "yarn-scrub-grip", this.thumb);
		this.bubble = el("div", "yarn-scrub-bubble", s);

		let grabY = 0;
		const fractionAt = (clientY: number) => {
			const r = s.getBoundingClientRect();
			const h = this.thumb.offsetHeight;
			return Math.max(0, Math.min(1, (clientY - grabY - r.top) / Math.max(1, r.height - h)));
		};
		this.thumb.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.thumb.setPointerCapture(e.pointerId);
			grabY = e.clientY - this.thumb.getBoundingClientRect().top;
			this.dragging = true;
			this.root.classList.add("is-scrubbing");
			window.clearTimeout(this.scrubHide);
			s.classList.add("is-visible");
			this.drawTrackMarks();
			this.markMonths();
			this.dragTo(fractionAt(e.clientY));
		});
		this.thumb.addEventListener("pointermove", (e) => {
			if (this.dragging) this.dragTo(fractionAt(e.clientY));
		});
		const end = () => {
			if (!this.dragging) return;
			this.dragging = false;
			window.clearTimeout(this.scrubJump);
			void this.leap(this.dragIndex).then(() => {
				this.root.classList.remove("is-scrubbing");
				this.updateScrubber();
				this.scheduleScrubHide();
			});
		};
		this.thumb.addEventListener("pointerup", end);
		this.thumb.addEventListener("pointercancel", end);
		this.thumb.addEventListener("lostpointercapture", end);
	}

	private dragIndex = 0;
	/** A jump of the reader's own: a rebuild that was on its way elsewhere no longer counts. */
	private leap(index: number): Promise<boolean> {
		this.heading = null;
		return this.jumpTo(index);
	}

	/** While dragging: move the thumb and bubble at once; jump the board after a short pause. */
	private dragTo(f: number): void {
		const span = this.shown.length - this.pinnedCount;
		if (span <= 0) return;
		this.dragIndex = this.pinnedCount + Math.round(f * (span - 1));
		this.placeThumb(f);
		this.bubble.textContent = this.labelFor(this.dragIndex);
		window.clearTimeout(this.scrubJump);
		this.scrubJump = window.setTimeout(() => {
			void this.leap(this.dragIndex).then(() => {
				if (this.dragging) this.markMonths();
			});
		}, 140);
	}

	private placeThumb(f: number): void {
		if (!this.scrub) return;
		const travel = this.scrub.clientHeight - this.thumb.offsetHeight;
		const y = Math.round(f * Math.max(0, travel));
		this.thumb.style.transform = `translateY(${y}px)`;
		this.bubble.style.transform = `translateY(${y + this.thumb.offsetHeight / 2}px) translateY(-50%)`;
	}

	/** Month and year (date sorts) or first letter (name sort) of the note at `index`. */
	private labelFor(index: number): string {
		const n = this.shown[index];
		if (!n) return "";
		if (this.host.sortKind === "name") {
			const ch = n.title.trim().charAt(0).toUpperCase();
			return /[\p{L}\p{N}]/u.test(ch) ? ch : "#";
		}
		return new Date(n.date ?? n.mtime).toLocaleDateString(undefined, { month: "long", year: "numeric" });
	}

	private shortLabel(index: number): string {
		const n = this.shown[index];
		if (!n) return "";
		if (this.host.sortKind === "name") return this.labelFor(index);
		return new Date(n.date ?? n.mtime).toLocaleDateString(undefined, { month: "short", year: "numeric" });
	}

	/** Years (or letters) along the track while you hold the thumb, like a ruler. */
	private drawTrackMarks(): void {
		this.marks.replaceChildren();
		const span = this.shown.length - this.pinnedCount;
		if (span <= 1 || !this.scrub) return;
		const h = this.scrub.clientHeight - this.thumb.offsetHeight;
		const seen = new Set<string>();
		let lastY = -Infinity;
		for (let i = this.pinnedCount; i < this.shown.length; i++) {
			const n = this.shown[i];
			const key = this.host.sortKind === "name" ? this.labelFor(i) : String(new Date(n.date ?? n.mtime).getFullYear());
			if (seen.has(key)) continue;
			seen.add(key);
			const y = ((i - this.pinnedCount) / (span - 1)) * h + this.thumb.offsetHeight / 2;
			if (y - lastY < 22) continue;
			lastY = y;
			const m = el("div", "yarn-scrub-mark", this.marks, key);
			m.style.top = y + "px";
		}
	}

	/** While scrubbing, label the first card of each month (an overlay; the grid doesn't move). */
	private markMonths(): void {
		const cards = Array.from(this.columnsEl.querySelectorAll<HTMLElement>(".yarn-column .yarn-card"));
		const first = new Map<string, HTMLElement>();
		for (const c of cards) {
			delete c.dataset.month;
			const idx = Number(c.dataset.idx);
			if (idx < this.pinnedCount) continue;
			const key = this.shortLabel(idx);
			const cur = first.get(key);
			if (!cur || Number(cur.dataset.idx) > idx) first.set(key, c);
		}
		for (const [key, c] of first) c.dataset.month = key;
	}

	private onScroll(): void {
		window.clearTimeout(this.lookTimer);
		this.lookTimer = window.setTimeout(() => this.hidden() || this.look(), 100);
		if (this.headroom) this.root.classList.toggle("is-under", this.scroller.scrollTop > 4);
		if (this.dragging || !this.scrub) return;
		this.updateScrubber();
		if (this.root.classList.contains("has-scrubber")) {
			this.scrub.classList.add("is-visible");
			this.scheduleScrubHide();
		}
	}

	private scheduleScrubHide(): void {
		window.clearTimeout(this.scrubHide);
		this.scrubHide = window.setTimeout(() => this.scrub?.classList.remove("is-visible"), 1600);
	}

	/** Put the thumb where the top of the screen is in the list. */
	updateScrubber(): void {
		if (!this.scrub || this.dragging) return;
		const span = this.shown.length - this.pinnedCount;
		const on = this.host.scrubber !== false && span > 30;
		this.root.classList.toggle("has-scrubber", on);
		if (!on) return;
		const a = this.anchor();
		let f = 0;
		if (a) f = span > 1 ? (a.idx - this.pinnedCount) / (span - 1) : 0;
		if (this.scroller.scrollTop + this.scroller.clientHeight >= this.scroller.scrollHeight - 2 && this.rendered >= this.shown.length) f = 1;
		this.placeThumb(f);
	}

	private updateClear(): void {
		this.clearBtn.style.display = this.input.value ? "" : "none";
	}

	updateChromeBtn(): void {
		if (!this.chromeBtn) return;
		const hidden = !!this.host.chromeHidden;
		this.chromeBtn.replaceChildren();
		this.host.icon(this.chromeBtn, hidden ? "minimize-2" : "maximize-2");
		this.chromeBtn.setAttribute("aria-label", hidden ? "Show Obsidian toolbars" : "Hide Obsidian toolbars");
	}

	private get wide(): boolean {
		return this.scroller.clientWidth - 2 * 12 >= WIDE;
	}

	private get gap(): number {
		return (this.wide && this.host.look?.gap) || GAP;
	}

	private wantedColumns(): number {
		const w = this.scroller.clientWidth - 2 * 12;
		const card = this.wide ? (this.host.look?.card ?? WIDE_CARD) : MIN_CARD;
		return Math.max(2, Math.floor((w + this.gap) / (card + this.gap)));
	}

	/** The look was changed: lay everything out again with its sizes. */
	relook(): void {
		this.tagRowKey = "";
		this.renderTagRow();
		if (!this.host.look) this.root.classList.remove("is-beside");
		if (this.hidden()) {
			this.shownSig = "";
			this.deferred ??= this.state; // done when it is shown again
		} else if (this.shown.length) this.relayout(true);
	}

	private relayout(force: boolean): void {
		const n = this.wantedColumns();
		if (!force && n === this.colCount) return;
		const spot = this.heading ?? this.spot();
		const keepScroll = this.scroller.scrollTop;
		this.shownSig = "";
		void this.rebuild(BATCH, spot).then((done) => {
			if (done && !this.find(spot)) this.scroller.scrollTop = keepScroll;
		});
	}

	/** Lay the list out from scratch and go to a place in it. False if a newer rebuild took over. */
	private async rebuild(count: number, spot: Spot | null): Promise<boolean> {
		this.heading = spot;
		this.resetColumns();
		const layout = this.generation;
		await this.renderPinned();
		if (layout !== this.generation) return false;
		if (!(await this.goTo(spot))) await this.renderUpTo(count);
		return true;
	}
	/** False if none of the spot's notes are on the board. */
	private async goTo(spot: Spot | null): Promise<boolean> {
		this.heading = spot;
		const at = this.find(spot);
		const there = !at || (await this.jumpTo(at.idx, at.offset));
		if (there && this.heading === spot) this.heading = null;
		return !!at;
	}
	/**
	 * The note that holds a spot now, and where it goes. Mostly that is the topmost one. If that is gone, was pinned, or
	 * went elsewhere in the list by an edit, it is the next one that kept its place among the others.
	 */
	private find(spot: Spot | null): { idx: number; offset: number } | null {
		if (!spot) return null;
		const at = new Map(this.shown.map((n, i) => [n.id, i]));
		const here = spot.map((s) => ({ offset: s.offset, idx: at.get(s.id) ?? -1, by: (at.get(s.id) ?? 0) - s.idx })).filter((s) => s.idx >= this.pinnedCount);
		if (!here.length) return null;
		const moved = here.map((s) => s.by).sort((a, b) => a - b)[here.length >> 1];
		return here.reduce((a, b) => (Math.abs(b.by - moved) < Math.abs(a.by - moved) ? b : a));
	}

	private resetColumns(): void {
		this.generation++;
		this.loading = false;
		this.bigAt = [];
		this.bigUp = [];
		this.lastWidth = this.scroller.clientWidth;
		this.start = this.rendered = this.pinnedCount;
		this.colCount = this.wantedColumns();
		this.columnsEl.replaceChildren();
		const { wide, gap } = this;
		this.root.classList.toggle("is-wide", wide);
		const max = wide ? this.colCount * (this.host.look?.maxCard ?? WIDE_CARD) + (this.colCount - 1) * gap + "px" : "";
		this.columnsEl.style.maxWidth = max;
		if (max) this.root.style.setProperty("--yarn-board-w", max);
		else this.root.style.removeProperty("--yarn-board-w");
		if (gap !== GAP) this.root.style.setProperty("--yarn-gap", gap + "px");
		else this.root.style.removeProperty("--yarn-gap");
		const section = (label: string | null, others: boolean) => {
			const sec = el("div", "yarn-section", this.columnsEl);
			if (label) el("div", "yarn-section-label", sec, label);
			if (others) this.topSentinel = el("div", "yarn-top-sentinel", sec);
			const row = el("div", "yarn-columns-row", sec);
			const cols: HTMLElement[] = [];
			for (let i = 0; i < this.colCount; i++) cols.push(el("div", "yarn-column", row));
			return cols;
		};
		const hasPinned = this.pinnedCount > 0;
		this.panelObs?.disconnect();
		this.panel = null;
		if (this.host.look?.panel) {
			this.columns = section(null, true);
			this.placeHeader();
			this.pinnedColumns = hasPinned ? this.addPanel() : [];
		} else {
			this.placeHeader();
			this.pinnedColumns = hasPinned ? section("Pinned", false) : [];
			this.columns = section(hasPinned ? "Others" : null, true);
		}
		this.spacers = this.columns.map((c) => el("div", "yarn-spacer", c));
		if (this.topSentinel) this.observer?.observe(this.topSentinel);
	}

	/** How many columns the panel covers. */
	private get panelSpan(): number {
		const n = this.colCount;
		return n < 4 ? n : n >= 7 && this.pinnedAll >= 4 ? 3 : 2;
	}

	/**
	 * With room, the panel starts at the very top and the search bar stands to its right, over the other columns,
	 * which begin below it. A search that leaves no pinned note keeps the bar where it is.
	 */
	private placeHeader(): void {
		const beside = !!this.host.look?.panel && this.wide && this.pinnedAll > 0 && this.panelSpan < this.colCount;
		this.root.classList.toggle("is-beside", beside);
		this.headroom = 0;
		if (!beside) return;
		const all = this.root.getBoundingClientRect();
		const from = this.columns[this.panelSpan].getBoundingClientRect().left;
		this.root.style.setProperty("--yarn-beside-l", from - all.left + "px");
		this.root.style.setProperty("--yarn-beside-r", all.right - this.columns[this.colCount - 1].getBoundingClientRect().right + "px");
		const pad = parseFloat(getComputedStyle(this.scroller).paddingTop) || 0;
		this.headroom = this.header.offsetHeight;
		for (const c of this.columns.slice(this.panelSpan)) c.style.marginTop = this.headroom - pad + "px";
	}

	/** The pinned notes' panel. The columns under it start below it, so the other notes flow on beside it. */
	private addPanel(): HTMLElement[] {
		const row = this.columns[0].parentElement!;
		const n = this.colCount;
		const span = this.panelSpan;
		const panel = (this.panel = el("div", "yarn-panel", row));
		panel.style.width = `calc((100% - ${(n - 1) * this.gap}px) / ${n} * ${span} + ${(span - 1) * this.gap}px)`;
		panel.style.setProperty("--yarn-rise", String(this.host.panelRise?.() ?? 1));
		if (this.host.setPanelRise) this.bindRise(el("div", "yarn-panel-grip", panel), panel);
		const under = this.columns.slice(0, span);
		const fit = () => {
			if (panel.offsetHeight) for (const c of under) c.style.marginTop = panel.offsetHeight + this.gap + "px";
		};
		this.panelObs = new ResizeObserver(fit);
		this.panelObs.observe(panel);
		const cols = el("div", "yarn-panel-cols", panel);
		return Array.from({ length: Math.min(span, this.pinnedCount) }, () => el("div", "yarn-column", cols));
	}

	/** Dragging the foot of the panel's picture shows more or less of it; the notes below move along. A double click brings back the usual. */
	private bindRise(grip: HTMLElement, panel: HTMLElement): void {
		const now = () => Number(panel.style.getPropertyValue("--yarn-rise")) || 1;
		let from: { y: number; rise: number; per: number } | null = null;
		const set = (rise: number) => {
			panel.style.setProperty("--yarn-rise", String(Math.round(Math.min(RISE.max, Math.max(RISE.min, rise)) * 100) / 100));
			for (const c of this.columns.slice(0, this.panelSpan)) c.style.marginTop = panel.offsetHeight + this.gap + "px";
			return this.alignWide();
		};
		const done = (hole: number) => {
			this.host.setPanelRise!(now());
			if (hole > EASE) this.relayout(true); // the notes share the new room out among them
		};
		grip.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			grip.setPointerCapture(e.pointerId);
			// the grip stands at the picture's foot, so its place says how far one step of the height goes
			from = { y: e.clientY, rise: now(), per: (grip.offsetTop + grip.offsetHeight) / now() };
			panel.classList.add("is-sizing");
		});
		let hole = 0;
		grip.addEventListener("pointermove", (e) => {
			if (from) hole = set(from.rise + (e.clientY - from.y) / from.per);
		});
		const end = () => {
			if (!from) return;
			const moved = now() !== from.rise;
			from = null;
			panel.classList.remove("is-sizing");
			if (moved) done(hole);
		};
		grip.addEventListener("pointerup", end);
		grip.addEventListener("pointercancel", end);
		grip.addEventListener("dblclick", () => {
			if (now() !== 1) done(set(1));
		});
	}

	/** After columns moved: put each note that lies over two of them below what is above it in both. Returns the largest hole that leaves. */
	private alignWide(): number {
		let most = 0;
		const wide = this.columns.flatMap((c, col) => (Array.from(c.children) as HTMLElement[]).filter((e) => e.classList.contains("is-big")).map((card) => ({ card, col, top: card.offsetTop })));
		const holds = this.columns.map((c) => Array.from(c.querySelectorAll<HTMLElement>(":scope > .yarn-hold")));
		for (const { card, col } of wide.sort((a, b) => a.top - b.top)) {
			const hold = holds[col + 1]?.shift();
			if (!hold) continue;
			const a = card.offsetTop - (parseFloat(card.style.marginTop) || 0), b = hold.offsetTop;
			card.style.marginTop = a < b ? b - a + "px" : "";
			hold.style.height = card.offsetHeight + Math.max(0, a - b) + "px";
			most = Math.max(most, Math.abs(a - b));
		}
		return most;
	}

	/** Share the panel's notes out so its columns end as level as they can, each still in the usual order. */
	private levelPanel(cols: HTMLElement[]): void {
		const cards = cols.flatMap((c) => Array.from(c.children) as HTMLElement[]).map((el) => ({ el, h: el.offsetHeight, to: 0 }));
		const sums = cols.map(() => 0);
		for (const c of cards.slice().sort((a, b) => b.h - a.h)) {
			c.to = sums.indexOf(Math.min(...sums));
			sums[c.to] += c.h + this.gap;
		}
		// the column with the first note comes first
		const by = (a: { el: HTMLElement }, b: { el: HTMLElement }) => Number(a.el.dataset.idx) - Number(b.el.dataset.idx);
		cards.sort(by);
		const seen = [...new Set(cards.map((c) => c.to))];
		for (const c of cards) cols[seen.indexOf(c.to)].appendChild(c.el);
		// a shorter column first shows more of its notes. What is left is room in its last one, or if that is much, the picture under it
		const tall = cols.map((c) => c.offsetHeight), most = Math.max(...tall);
		cols.forEach((col, i) => {
			let room = most - tall[i];
			for (const c of (Array.from(col.children) as HTMLElement[]).reverse()) {
				const f = this.fits.get(c), lines = f ? Math.min(f.more, Math.floor(room / f.lh)) : 0;
				if (lines < 1) continue;
				const was = c.offsetHeight;
				c.dataset.lines = String(lines);
				this.fitContent(c);
				room -= c.offsetHeight - was;
			}
			col.classList.toggle("is-short", room > PANEL_ROOM);
		});
		cols[0].parentElement!.classList.add("is-level");
	}

	/** The panel's picture fills it, behind the notes: the leading note's own, else one of the board's. With neither, the panel is left out. */
	private dressPanel(panel: HTMLElement, own: string | null = null): void {
		const url = own ?? this.host.panelPicture?.() ?? null;
		panel.classList.toggle("has-picture", !!url);
		panel.classList.toggle("is-bare", !url);
		if (!url) return;
		// the same picture is kept when the board is laid out again, so it doesn't blink
		let img = this.panelImg;
		if (!img || img.getAttribute("src") !== url) {
			img = this.panelImg = el("img", "yarn-panel-picture");
			img.alt = "";
			img.src = url;
		}
		const pic = img;
		pic.onload = () => pictureTone(pic, panel);
		pic.onerror = () => {
			pic.remove();
			this.panelImg = null;
			if (own) this.dressPanel(panel);
			else {
				panel.classList.remove("has-picture");
				panel.classList.add("is-bare");
			}
		};
		if (pic.complete && pic.naturalWidth) pictureTone(pic, panel);
		panel.prepend(pic);
	}

	/** The pinned note the panel belongs to: one marked big, else one with a picture. Its text lies on the panel itself. */
	private panelLead(slice: NoteRef[], previews: Preview[]): number {
		const big = slice.findIndex((n) => this.styleOf(n.id).big);
		return big >= 0 ? big : slice.findIndex((n, i) => !!previews[i].image && !!this.host.resolveImage(previews[i].image!, n.id));
	}

	/**
	 * Choose the big notes among shown[from, to): long writing goes wide, over two columns, and a note with a
	 * picture goes tall. Where there is no picture about, the next longest writing goes tall instead. They are
	 * chosen from what is shown, so anew for every search, and at a steady distance in the list, so that every
	 * screen has some. New notes at the top change little further down.
	 */
	private async markBig(from: number, to: number): Promise<void> {
		if (!this.host.look?.big || this.colCount < 2) return this.shapes.clear();
		const cols = this.colCount;
		/** The least steps in the list between two wide notes, two tall ones, and any two. Most big notes are wide. */
		const [wideBy, tallBy, apart] = cols >= 7 ? [6, 14, 4] : [7, 16, 3];
		const reach = Math.max(wideBy, tallBy);
		const first = Math.max(this.pinnedCount, from - 5 * reach);
		const near = this.shown.slice(first, to + 5 * reach);
		const picture: boolean[] = [];
		const writing = await Promise.all(near.map(async (n, i) => {
			const p = await this.previewFor(n);
			const off = this.styleOf(n.id).big === false;
			picture[i] = !off && !!p.image && !!this.host.resolveImage(p.image, n.id);
			const list = p.lines.filter((l) => l.kind === "task" || l.kind === "bullet").length;
			return !off && !picture[i] && p.length >= BIG_TEXT && list * 2 < p.lines.length && !isPlaceholderTitle(n.title) ? p.length : 0;
		}));
		const wide = near.map((n, i) => !picture[i] && !!this.styleOf(n.id).big), tall = near.map(() => false);
		const taken = (big: boolean[], at: number, by: number) => big.slice(Math.max(0, at - by + 1), at + by).some(Boolean);
		// the most first, then the next that is far enough from those, until no stretch of the list is without
		const choose = (big: boolean[], much: number[], by: number) =>
			much
				.map((w, i) => ({ w, i, id: near[i].id }))
				.filter((x) => x.w > 0)
				.sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1))
				.forEach(({ i }) => !taken(big, i, by) && !taken(wide, i, apart) && !taken(tall, i, apart) && (big[i] = true));
		choose(wide, writing, wideBy);
		choose(tall, writing.map((w, i) => (picture[i] ? 1e6 : w)), tallBy);
		for (let i = from; i < to && i < this.shown.length; i++) {
			const { id } = this.shown[i];
			const at = i - first;
			if (wide[at]) this.shapes.set(id, "wide");
			else if (tall[at]) this.shapes.set(id, "tall");
			else if (this.styleOf(id).big) this.shapes.set(id, picture[at] ? "tall" : "wide");
			else this.shapes.delete(id);
		}
	}

	/** Give a card its shape, before it is measured. */
	private shape(card: HTMLElement, id: string): boolean {
		const s = this.shapes.get(id);
		card.classList.toggle("is-big", s === "wide");
		card.classList.toggle("is-tall", s === "tall");
		card.style.marginTop = card.style.marginBottom = "";
		this.unlevel(card);
		return s === "wide";
	}

	/** Back to its own height. */
	private unlevel(card: HTMLElement): void {
		delete card.dataset.lines;
		card.classList.remove("is-eased");
		card.style.removeProperty("--yarn-ease");
	}

	/**
	 * How much a big note over these columns from this height on would crowd the big ones already there (px it may
	 * go lower instead): much where they would touch, less the further apart they are.
	 */
	private crowding(col: number, over: number, top: number, at = this.bigAt): number {
		if (this.colCount < 3) return 0;
		return at.reduce((sum, b) => {
			const between = Math.max(col - b.col - b.over, b.col - col - over); // columns; below 0: one above the other
			const below = Math.max(top - b.end, b.top - top - 450);
			if (between <= 0 && below < (between < 0 ? 120 : 0)) return sum + 900;
			return sum + (below < 450 ? Math.max(0, 3 - Math.max(0, between)) * 110 : 0);
		}, 0);
	}
	private noteBig(at: Big[], b: Big): void {
		at.push(b);
		if (at.length > 8) at.shift();
	}

	/**
	 * The cards at the open end of a column (its foot, or its top while notes are added above) that can still
	 * change height without anyone seeing it: just made or off the screen, and not beyond a big note.
	 */
	private loose(col: HTMLElement, above = false): HTMLElement[] {
		const view = this.scroller.getBoundingClientRect();
		const all = Array.from(col.children) as HTMLElement[];
		if (!above) all.reverse();
		const out: HTMLElement[] = [];
		for (const c of all) {
			if (c.classList.contains("yarn-spacer")) continue;
			if (!c.classList.contains("yarn-card") || c.classList.contains("is-big") || out.length >= 5) break;
			if (!this.unseen.has(c)) {
				const r = c.getBoundingClientRect();
				if (above ? r.bottom > view.top : r.top < view.bottom) break;
			}
			out.push(c);
		}
		return out;
	}

	/** About how much closer the ends of two columns can be brought (px): `short` made longer, `long` shorter. */
	private give(short: HTMLElement[], long: HTMLElement[]): number {
		const lines = (c: HTMLElement, more: boolean) => {
			const f = this.fits.get(c);
			return f ? f.lh * (more ? Math.min(MORE_LINES, f.more) : Math.max(0, Math.min(FEWER_LINES, f.shown - 5))) : 0;
		};
		return short.reduce((n, c) => n + lines(c, true) + EASE, 0) + long.reduce((n, c) => n + lines(c, false), 0);
	}

	/** Bring the ends of two columns level by a line here and there, and what is left as room above the tags. */
	private level(short: HTMLElement[], long: HTMLElement[], d: number): void {
		// one step: the fewest lines more (or fewer) that change this card's height, if that is no more than `most`
		const step = (c: HTMLElement, by: number, most: number): number => {
			const f = this.fits.get(c);
			if (!f) return 0;
			const lines = Number(c.dataset.lines ?? 0), was = c.offsetHeight;
			const can = by > 0 ? Math.min(MORE_LINES - lines, f.more) : Math.min(FEWER_LINES + lines, Math.floor(f.shown) - 4);
			for (let n = 1; n <= Math.min(3, can); n++) {
				c.dataset.lines = String(lines + n * by);
				this.fitContent(c);
				const got = (c.offsetHeight - was) * by;
				if (got > 0 && got <= most) return got;
				if (got > most) break;
			}
			if (can > 0) {
				c.dataset.lines = String(lines);
				this.fitContent(c);
			}
			return 0;
		};
		for (const [cards, by] of [[short, 1], [long, -1]] as Array<[HTMLElement[], number]>) {
			const open = cards.slice();
			for (let i = 0; open.length && d > 6; ) {
				const got = step(open[i % open.length], by, d);
				d -= got;
				if (got) i++;
				else open.splice(i % open.length, 1);
			}
		}
		// too much for a little room alone: one more line off the longer side, which then takes the room
		if (d > EASE * short.length) for (const c of long) {
			const got = step(c, -1, d + EASE * long.length);
			if (!got) continue;
			d -= got;
			break;
		}
		const ease = d > 0 ? short : long;
		const most = Math.abs(d) > EASE * ease.length ? 2 * EASE : EASE;
		d = Math.abs(d);
		ease.forEach((c, i) => {
			const was = c.offsetHeight;
			const room = Math.min(most, Math.ceil(d / (ease.length - i)));
			if (room < 1) return;
			c.classList.add("is-eased");
			c.style.setProperty("--yarn-ease", (parseFloat(c.style.getPropertyValue("--yarn-ease")) || 0) + room + "px");
			d -= c.offsetHeight - was;
		});
		for (const c of [...short, ...long]) if (c.dataset.h) c.dataset.h = String(c.offsetHeight);
	}

	/**
	 * The two neighbouring columns best for a note over both: they end early, and level, or nearly enough for
	 * the cards at their ends to make up the difference. `rest` is what those can't. `lean`: how much later (px) each column should count as ending; `also`: any other cost of a pair.
	 */
	private bestPair(ends: number[], above = false, lean: number[] = [], also: (at: number) => number = () => 0): Pair {
		const loose = this.columns.map((c) => this.loose(c, above));
		const pairs = ends.slice(1).map((end, at) => {
			const d = ends[at] - end;
			const [short, long] = d < 0 ? [at, at + 1] : [at + 1, at];
			const hole = Math.abs(d);
			const rest = hole < 2 ? 0 : Math.max(0, hole - this.give(loose[short], loose[long]));
			const top = Math.max(ends[at], end);
			const crowd = this.crowding(at, 2, top, above ? this.bigUp : this.bigAt);
			return { at, hole, rest, crowd, cost: top + Math.max(lean[at] ?? 0, lean[at + 1] ?? 0) + hole / 2 + rest * 6 + also(at) + crowd };
		});
		return pairs.reduce((a, b) => (b.cost < a.cost ? b : a));
	}

	/** How many of these notes to lay out in one go: a big one near the end is left to the next batch, where others can go before it. */
	private roomy(notes: NoteRef[]): number {
		let end = notes.length;
		for (let i = end - 1; i > 0 && i >= end - 6; i--) if (this.shapes.get(notes[i].id) === "wide") end = i;
		return end;
	}

	private columnEnds(): number[] {
		return this.columns.map((c) => c.offsetTop + c.offsetHeight);
	}

	/**
	 * Go through cards in order, letting a big one wait while a few others go first, until two neighbouring
	 * columns are about level for it.
	 */
	private inTurn<T>(cards: T[], isWide: (c: T) => boolean, put: (c: T) => void, pair: () => Pair): void {
		const waiting: T[] = [];
		let held = 0;
		for (const c of cards) {
			if (isWide(c)) waiting.push(c);
			else put(c);
			if (!waiting.length) continue;
			const { hole, rest, crowd } = pair();
			if ((rest === 0 && crowd < 900 && (hole <= 60 || held >= 2)) || held >= 8) {
				put(waiting.shift()!);
				held = 0;
			} else held++;
		}
		waiting.forEach(put);
	}

	/** Add a note at the end of the columns: in the shortest, or over the two neighbours that leave the smallest hole. */
	private place(card: HTMLElement, id: string): void {
		if (!this.shape(card, id)) {
			let col = this.shortestColumn(this.columns);
			if (this.shapes.get(id) === "tall") {
				const end = (c: HTMLElement) => c.offsetTop + c.offsetHeight;
				const cost = this.columns.map((c, i) => end(c) + this.crowding(i, 1, end(c)));
				col = this.columns[cost.indexOf(Math.min(...cost))];
				const top = end(col);
				col.appendChild(card);
				this.fitContent(card);
				this.noteBig(this.bigAt, { col: this.columns.indexOf(col), over: 1, top, end: top + card.offsetHeight });
				return;
			}
			col.appendChild(card);
			this.fitContent(card);
			return;
		}
		let ends = this.columnEnds();
		const { at, hole } = this.bestPair(ends);
		const [a, b] = [this.columns[at], this.columns[at + 1]];
		if (hole > 1) {
			const [short, long] = ends[at] < ends[at + 1] ? [a, b] : [b, a];
			this.level(this.loose(short), this.loose(long), hole);
			ends = this.columnEnds();
		}
		const d = ends[at] - ends[at + 1];
		a.appendChild(card);
		if (d < 0) card.style.marginTop = -d + "px";
		this.fitContent(card);
		const top = Math.max(ends[at], ends[at + 1]);
		this.noteBig(this.bigAt, { col: at, over: 2, top, end: top + card.offsetHeight });
		// the neighbour keeps the room the note takes over it
		const hold = el("div", "yarn-hold", b);
		hold.style.height = card.offsetHeight + Math.max(0, d) + "px";
	}

	// ---------- data ----------

	private async previewFor(note: NoteRef): Promise<Preview> {
		const hit = this.cache.get(note.id);
		if (hit && hit.mtime === note.mtime) return hit.preview;
		let md = "";
		try {
			md = await this.host.read(note.id);
		} catch {
			md = "";
		}
		const preview = buildPreview(md, note.title, this.host.previewLines + (this.host.look?.panel ? MORE_LINES : 0));
		this.index.put(note, md);
		this.cache.set(note.id, { mtime: note.mtime, preview });
		return preview;
	}

	/** The notes matching the query, using whatever text the index has (titles for the rest). */
	private matches(q: string): NoteRef[] {
		const terms = q.split(/\s+/).filter(Boolean);
		const found = this.all.filter((n) => {
			const text = this.index.text(n) ?? foldSearch(n.title);
			return terms.every((term) => {
				// "-word" / "-#tag" excludes notes that match.
				const negate = term.length > 1 && term.startsWith("-");
				const t = negate ? term.slice(1) : term;
				let hit: boolean;
				if (UNTAGGED.has(t) && this.host.getTags) {
					// "#unlabelled": notes with no tags (Keep's colour/pin tags don't count).
					hit = this.host.getTags(n.id).length === 0;
				} else if (t.startsWith("#") && t.length > 1 && this.host.getTags) {
					// "#tag" matches the note's tags (and nested ones like #tag/sub), not just text.
					const want = t.slice(1);
					hit = this.host.getTags(n.id).some((g) => {
						const tag = g.toLowerCase();
						return tag === want || tag.startsWith(want + "/");
					});
				} else hit = text.includes(foldSearch(t));
				return negate ? !hit : hit;
			});
		});
		return this.rank(found, terms);
	}

	/**
	 * Notes whose title is what was typed come first, then titles that start with it, contain it, or hold
	 * every word of it; notes that match only in their text follow. Within each group the board's order stays.
	 */
	private rank(found: NoteRef[], terms: string[]): NoteRef[] {
		const words = terms.filter((t) => !t.startsWith("-") && !t.startsWith("#") && !UNTAGGED.has(t)).map(foldSearch);
		if (!words.length) return found;
		const phrase = words.join(" ");
		const tier = (n: NoteRef) => {
			const t = foldSearch(n.title).replace(/\s+/g, " ").trim();
			if (t === phrase) return 0;
			if (t.startsWith(phrase)) return 1;
			if (t.includes(phrase)) return 2;
			return words.every((w) => t.includes(w)) ? 3 : 4;
		};
		const tiers = new Map(found.map((n) => [n, tier(n)]));
		return found.slice().sort((a, b) => (tiers.get(a) as number) - (tiers.get(b) as number));
	}

	/** Returns true if the board was rebuilt. With an anchor, it re-centres on that note. */
	private async applyFilter(renderCount: number, anchor: Spot | null = null): Promise<boolean> {
		const run = ++this.filterRun;
		this.markTagRow();
		const q = this.query.trim().toLowerCase();
		if (!q) return this.show(this.all, q, run, renderCount, anchor);
		const t0 = performance.now();
		const timing: SearchTiming = { query: q, notes: this.all.length, matched: 0, unread: 0, readMs: 0, filterMs: 0, firstCardsMs: 0, totalMs: 0, cards: 0 };
		let rebuilt = false;
		const unread = this.index.missing(this.all);
		timing.unread = unread.length;
		if (unread.length) {
			// Some notes have not been read yet. Show what already matches (read notes in full,
			// the rest by title and tags) right away, then finish reading and complete the list.
			rebuilt = await this.show(this.matches(q), q, run, renderCount, anchor, unread.length);
			if (run !== this.filterRun) return rebuilt;
			timing.firstCardsMs = performance.now() - t0;
			const tRead = performance.now();
			const done = await this.index.fill(unread, () => run !== this.filterRun);
			if (!done || run !== this.filterRun) return rebuilt; // a newer search started
			timing.readMs = performance.now() - tRead;
		}
		const tFilter = performance.now();
		const found = this.matches(q);
		timing.filterMs = performance.now() - tFilter;
		timing.matched = found.length;
		rebuilt = (await this.show(found, q, run, renderCount, anchor)) || rebuilt;
		if (run !== this.filterRun) return rebuilt;
		timing.totalMs = performance.now() - t0;
		if (!timing.firstCardsMs) timing.firstCardsMs = timing.totalMs;
		timing.cards = this.columnsEl.querySelectorAll(".yarn-card").length;
		this.timings.push(timing);
		if (this.timings.length > 12) this.timings.shift();
		return rebuilt;
	}

	/**
	 * Put a list of notes on the board. `unread` > 0 means the list is not final yet
	 * (that many notes are still being read). Returns true if the board was rebuilt.
	 */
	private async show(list: NoteRef[], q: string, run: number, renderCount: number, anchor: Spot | null, unread = 0): Promise<boolean> {
		this.shown = list;
		const searching = unread ? `Searching ${unread} more notes…` : "";
		// Pinned notes first, in their usual order.
		const pinned = this.shown.filter((n) => this.styleOf(n.id).pinned);
		this.pinnedIds = new Set(pinned.map((n) => n.id));
		this.pinnedCount = pinned.length;
		this.pinnedAll = q && this.host.look?.panel ? this.all.filter((n) => this.styleOf(n.id).pinned).length : pinned.length;
		if (pinned.length) this.shown = pinned.concat(this.shown.filter((n) => !this.pinnedIds.has(n.id)));
		// Nothing moved (e.g. only a colour or property changed): repaint in place instead of rebuilding.
		const sig = `${this.wantedColumns()}|${pinned.length}|` + this.shown.map((n) => n.id + ":" + n.mtime).join("|");
		// (This must not cancel a batch that is still loading, or the board would stay empty.)
		if (sig === this.shownSig && this.columnsEl.querySelector(".yarn-card")) {
			this.restyle();
			this.setStatus(searching);
			return false;
		}
		this.shownSig = sig;
		// Forget cards for notes that no longer exist.
		if (!q) {
			const ids = new Set(this.all.map((n) => n.id));
			for (const id of this.cards.keys()) if (!ids.has(id)) this.cards.delete(id);
		}
		if (unread || this.shown.length) this.setStatus(searching); // before the cards, as it stands above them
		if (!(await this.rebuild(renderCount, anchor))) return true;
		if (run !== this.filterRun) return true;
		if (unread) this.setStatus(searching);
		else if (!this.shown.length) this.setStatus(q ? "No matching notes" : "", !q);
		else this.setStatus("");
		this.updateScrubber();
		return true;
	}

	private setStatus(text: string, emptyVault = false): void {
		this.statusEl.replaceChildren();
		this.statusEl.style.display = text || emptyVault ? "" : "none";
		if (emptyVault) {
			const ic = el("div", "yarn-empty-icon", this.statusEl);
			this.host.icon(ic, "lightbulb");
			el("div", "yarn-empty-text", this.statusEl, "Notes you add appear here");
		} else if (text) el("div", "yarn-status-text", this.statusEl, text);
	}

	private async renderUpTo(count: number): Promise<void> {
		const layout = this.generation;
		let guard = 0;
		while (layout === this.generation && this.rendered < Math.min(count, this.shown.length) && guard++ < 100) {
			if (this.loading) {
				await this.batch; // one that scrolling asked for
				continue;
			}
			const before = this.rendered;
			await this.renderMore(count - this.rendered);
			if (this.rendered === before) break;
		}
	}

	private renderMore(max = BATCH): Promise<void> {
		if (this.loading || this.rendered >= this.shown.length || this.hidden()) return Promise.resolve();
		this.loading = true;
		return (this.batch = this.addBelow(max));
	}
	private async addBelow(max: number): Promise<void> {
		const gen = this.generation;
		try {
			const start = this.rendered;
			let slice = this.shown.slice(start, start + Math.min(max, BATCH));
			await this.markBig(start, start + slice.length);
			if (start + slice.length < this.shown.length) slice = slice.slice(0, this.roomy(slice));
			const previews = await Promise.all(slice.map((n) => this.previewFor(n)));
			if (gen !== this.generation) return; // layout was reset meanwhile
			const cards: HTMLElement[] = [];
			slice.forEach((note, i) => {
				try {
					const card = this.renderCard(note, previews[i]);
					card.dataset.idx = String(start + i);
					cards.push(card);
				} catch (e) {
					console.error("Atelier: failed to render", note.id, e);
				}
			});
			this.unseen = new Set(cards);
			const put = (card: HTMLElement) => {
				this.place(card, card.dataset.id!);
				card.dataset.h = String(card.offsetHeight);
			};
			this.inTurn(cards, (c) => this.shapes.get(c.dataset.id!) === "wide", put, () => this.bestPair(this.columnEnds()));
			this.unseen.clear();
			this.rendered += slice.length;
		} finally {
			if (gen === this.generation) {
				this.loading = false;
				this.placeSentinel();
			}
		}
		// If the new cards didn't push the sentinel off-screen, the observer won't fire again: keep going.
		requestAnimationFrame(() => {
			if (gen === this.generation && this.sentinelNear()) void this.renderMore();
		});
	}

	/** Pinned notes are few, so they are always rendered in full. */
	private async renderPinned(): Promise<void> {
		if (!this.pinnedCount || this.hidden()) return;
		const gen = this.generation;
		const slice = this.shown.slice(0, this.pinnedCount);
		const previews = await Promise.all(slice.map((n) => this.previewFor(n)));
		if (gen !== this.generation) return;
		const lead = this.panel ? this.panelLead(slice, previews) : -1;
		if (this.panel) {
			const image = lead < 0 ? undefined : previews[lead].image;
			this.dressPanel(this.panel, image ? this.host.resolveImage(image, slice[lead].id) : null);
		}
		const order = slice.map((_, i) => i);
		if (lead > 0) order.unshift(order.splice(lead, 1)[0]);
		order.forEach((i) => {
			const note = slice[i];
			try {
				const card = this.renderCard(note, previews[i]);
				card.dataset.idx = String(i);
				card.classList.remove("is-big", "is-tall");
				this.unlevel(card);
				card.style.marginTop = "";
				card.classList.toggle("is-lead", i === lead);
				if (i === lead && this.panel) {
					this.panel!.prepend(card);
					this.panel!.style.setProperty("--yarn-tone", card.style.getPropertyValue("--yarn-tone"));
				}
				else this.shortestColumn(this.pinnedColumns).appendChild(card);
				this.fitContent(card);
				card.dataset.h = String(card.offsetHeight);
			} catch (e) {
				console.error("Atelier: failed to render", note.id, e);
			}
		});
		if (this.panel) {
			// a panel with nothing but its own note needs no columns
			if (order.length === 1 && lead === 0) this.pinnedColumns[0].parentElement!.remove();
			else this.levelPanel(this.pinnedColumns);
			for (const c of this.columns) if (c.offsetLeft < this.panel.offsetWidth) c.style.marginTop = this.panel.offsetHeight + this.gap + "px";
		}
	}

	/**
	 * Load newer notes above the window (after a jump). New cards are measured first, shared
	 * out so every column grows by the same amount (spacers absorb the remainder), and the
	 * scroll position moves by exactly that amount, so nothing on screen shifts.
	 */
	renderAbove(): Promise<void> {
		if (this.loading || this.start <= this.pinnedCount || !this.columns.length || this.hidden()) return Promise.resolve();
		this.loading = true;
		return (this.batch = this.addAbove());
	}
	private async addAbove(): Promise<void> {
		const gen = this.generation;
		try {
			let from = Math.max(this.pinnedCount, this.start - BATCH);
			await this.markBig(from, this.start);
			if (from > this.pinnedCount) from = this.start - this.roomy(this.shown.slice(from, this.start).reverse());
			const slice = this.shown.slice(from, this.start);
			const previews = await Promise.all(slice.map((n) => this.previewFor(n)));
			if (gen !== this.generation) return;
			const row = this.columns[0].parentElement!;
			const measure = el("div", "yarn-column yarn-measure", row);
			const one = this.columns[0].getBoundingClientRect().width;
			const built: HTMLElement[] = [];
			const heights = new Map<HTMLElement, number>();
			slice.forEach((note, i) => {
				try {
					const card = this.renderCard(note, previews[i]);
					card.dataset.idx = String(from + i);
					card.classList.add("is-settled");
					const wide = this.shape(card, note.id);
					measure.style.width = (wide ? 2 * one + this.gap : one) + "px";
					measure.appendChild(card);
					this.fitContent(card);
					heights.set(card, card.getBoundingClientRect().height);
					built.push(card);
				} catch (e) {
					console.error("Atelier: failed to render", note.id, e);
				}
			});
			measure.remove();
			// How far each column reaches up; those under the pinned panel start lower.
			const down = this.columns.map((c) => parseFloat(c.style.marginTop) || 0);
			const v = this.spacers.map((sp, i) => -(parseFloat(sp.style.height) || 0) - down[i]);
			// Far from the top the columns go up level. Nearing it, those beside the pinned panel have further to go.
			const nearing = from - this.pinnedCount <= 3 * BATCH;
			this.unseen = new Set(built);
			// Nearest-to-window first, each inserted at the top, so columns read newest → oldest.
			const put = (card: HTMLElement, col?: number, also?: (at: number) => number) => {
				const h = heights.get(card)!;
				card.dataset.h = String(Math.round(h));
				if (card.classList.contains("is-big")) {
					// over two columns: level them, then the note in one and its room in the other
					const { at, hole } = this.bestPair(v, true, nearing ? down : [], also);
					if (hole > 1) {
						const [short, long] = v[at] < v[at + 1] ? [at, at + 1] : [at + 1, at];
						const cards = [short, long].map((c) => this.loose(this.columns[c], true));
						const tall = () => cards.map((cs) => cs.reduce((n, c) => n + c.offsetHeight, 0));
						const was = tall();
						this.level(cards[0], cards[1], hole);
						const now = tall();
						v[short] += now[0] - was[0];
						v[long] += now[1] - was[1];
					}
					const top = Math.max(v[at], v[at + 1]);
					this.noteBig(this.bigUp, { col: at, over: 2, top, end: top + h });
					for (const j of [at, at + 1]) {
						const it = j === at ? card : el("div", "yarn-hold");
						if (j > at) it.style.height = h + "px";
						it.style.marginBottom = top - v[j] ? top - v[j] + "px" : "";
						this.spacers[j].after(it);
						v[j] = top + h + this.gap;
					}
					return;
				}
				let c = col ?? 0;
				if (col === undefined) {
					const isTall = card.classList.contains("is-tall");
					const cost = v.map((x, j) => (isTall ? this.crowding(j, 1, x, this.bigUp) : 0) - room(j));
					c = cost.indexOf(Math.min(...cost));
					if (isTall) this.noteBig(this.bigUp, { col: c, over: 1, top: v[c], end: v[c] + h });
				}
				this.spacers[c].after(card);
				v[c] += h + this.gap;
			};
			const room = (j: number) => -v[j] - (nearing ? down[j] : 0);
			const isBig = (c: HTMLElement) => c.classList.contains("is-big");
			const order = built.reverse();
			// The very first notes end the columns, shared out so that these come out about even.
			const last = from === this.pinnedCount ? order.splice(-Math.min(order.length, 2 * this.colCount + 2)) : [];
			this.inTurn(order, isBig, (c) => put(c), () => this.bestPair(v, true, nearing ? down : []));
			const ends = last.filter((c) => !isBig(c));
			for (const big of last.filter(isBig)) {
				// where no two columns are level for it, the note that makes them so goes first
				if (this.bestPair(v, true, down).rest > 0) {
					let best = { cost: Infinity, i: -1, col: 0 };
					ends.forEach((c, i) => v.forEach((_, col) => {
						const end = v[col] + heights.get(c)! + this.gap;
						for (const by of [col - 1, col + 1]) {
							if (by < 0 || by >= v.length) continue;
							const cost = Math.abs(end - v[by]) * 4 + Math.max(end, v[by]) + Math.max(down[col], down[by]);
							if (cost < best.cost) best = { cost, i, col };
						}
					}));
					if (best.i >= 0) put(ends.splice(best.i, 1)[0], best.col);
				}
				// and over the pair that lets the others come out the most even after it
				put(big, undefined, (at) => {
					const after = v.slice();
					after[at] = after[at + 1] = Math.max(v[at], v[at + 1]) + heights.get(big)! + this.gap;
					const left = after.map((x, j) => -x - down[j]);
					const size = ends.map((c) => heights.get(c)! + this.gap);
					shareOut(size, left).forEach((j, i) => (left[j] -= size[i]));
					return (Math.max(...left) - Math.min(...left)) * 6;
				});
			}
			if (ends.length) {
				const size = ends.map((c) => heights.get(c)! + this.gap);
				const to = shareOut(size, v.map((_, j) => room(j)));
				ends.forEach((c, i) => {
					// in order, so that the newest is on top
					this.spacers[to[i]].after(c);
					c.dataset.h = String(Math.round(size[i] - this.gap));
					v[to[i]] += size[i];
				});
				/** Make a column this much longer (or shorter, below 0), as far as its cards allow. */
				const stretch = (j: number, by: number) => {
					const cards = this.loose(this.columns[j], true);
					const tall = () => cards.reduce((n, c) => n + c.offsetHeight, 0);
					const was = tall();
					if (by > 1) this.level(cards, [], by);
					else if (by < -1) this.level([], cards, -by);
					v[j] += tall() - was;
				};
				// a column that comes out too long gives way before the others follow it
				const even = v.reduce((n, _, j) => n + room(j), 0) / v.length;
				v.forEach((_, j) => room(j) < even && stretch(j, room(j) - even));
				const top = Math.min(...v.map((_, j) => room(j)));
				v.forEach((_, j) => stretch(j, room(j) - top));
			}
			this.unseen.clear();
			const shift = Math.max(...v.map((x, i) => x + down[i]));
			this.spacers.forEach((sp, i) => (sp.style.height = Math.max(0, shift - v[i] - down[i]) + "px"));
			for (const b of this.bigUp) (b.top -= shift), (b.end -= shift);
			this.scroller.scrollTop += shift;
			this.start = from;
		} finally {
			if (gen === this.generation) this.loading = false;
		}
		requestAnimationFrame(() => {
			if (gen === this.generation && this.topNear()) void this.renderAbove();
		});
	}

	private topNear(): boolean {
		if (!this.topSentinel) return false;
		return this.topSentinel.getBoundingClientRect().bottom > this.scroller.getBoundingClientRect().top - 600;
	}

	/** A card grew after it was placed (an image loaded). If it's above the screen, keep the view still. */
	private cardGrew(card: HTMLElement): void {
		const before = Number(card.dataset.h || 0);
		const now = card.offsetHeight; // not its size on screen, which moves while it fades in
		card.dataset.h = String(now);
		const delta = now - before;
		if (!delta || !before) return;
		const col = this.columns.indexOf(card.parentElement as HTMLElement);
		if (col < 0) return;
		if (card.getBoundingClientRect().top >= this.scroller.getBoundingClientRect().top) return;
		// Grow the other columns' spacers by the same amount so all columns move together.
		this.spacers.forEach((sp, i) => {
			if (i !== col) sp.style.height = (parseFloat(sp.style.height) || 0) + delta + "px";
		});
		this.scroller.scrollTop += delta;
	}

	/** The topmost visible Others card and its offset from the top of the screen. */
	anchor(): Spot[number] | null {
		return this.spot(1)?.[0] ?? null;
	}

	/** The Others cards in view, the topmost in the list first, and their offsets from the top of the screen. Null at the top of the board. */
	private spot(most = 8): Spot | null {
		if (!this.columns.length) return null;
		const top = this.scroller.getBoundingClientRect().top;
		const row = this.columns[0].parentElement;
		if (!row || row.getBoundingClientRect().top >= top) return null; // still at the top of the board
		const bottom = top + this.scroller.clientHeight;
		const found: Array<{ c: HTMLElement; idx: number }> = [];
		for (const col of this.columns) {
			for (const c of Array.from(col.children) as HTMLElement[]) {
				if (!c.classList.contains("yarn-card")) continue;
				const r = c.getBoundingClientRect();
				if (r.bottom <= top + this.headroom) continue;
				if (r.top >= bottom && found.length) break;
				found.push({ c, idx: Number(c.dataset.idx) });
				if (most === 1) break;
			}
		}
		if (!found.length) return null;
		return found
			.sort((a, b) => a.idx - b.idx)
			.slice(0, most)
			.map(({ c, idx }) => ({ id: c.dataset.id!, offset: c.getBoundingClientRect().top - top - this.headroom, idx }));
	}

	private cardAt(index: number): HTMLElement | null {
		return this.columnsEl.querySelector<HTMLElement>(`.yarn-card[data-idx="${index}"]`);
	}

	/** Show the board from note `index` (in the current order/filter), `offset` px below the top. False if the board was laid out anew meanwhile. */
	async jumpTo(index: number, offset = 0): Promise<boolean> {
		if (this.shown.length <= this.pinnedCount) return true;
		let layout = this.generation;
		index = Math.max(this.pinnedCount, Math.min(this.shown.length - 1, index));
		if (!this.cardAt(index)) {
			if (this.start === this.pinnedCount && index < this.rendered + 2 * BATCH) {
				await this.renderUpTo(index + BATCH);
			} else {
				// Start a fresh window at the target; newer notes load above as you scroll up.
				layout = ++this.generation;
				this.loading = false;
				this.bigAt = [];
				this.bigUp = [];
				this.start = this.rendered = index;
				this.columns.forEach((c, i) => {
					this.spacers[i].style.height = "0px";
					c.replaceChildren(this.spacers[i]);
				});
				await this.renderUpTo(index + BATCH);
				// what stands above it on the screen
				if (offset > 0 && layout === this.generation) {
					if (this.loading) await this.batch;
					await this.renderAbove();
				}
			}
		}
		if (layout !== this.generation) return false;
		// A jump lands instantly: skip the fade-in (its 4px slide would throw off the measurement).
		this.columnsEl.querySelectorAll(".yarn-card:not(.is-settled)").forEach((c) => c.classList.add("is-settled"));
		const card = this.cardAt(index);
		if (card) this.scroller.scrollTop += card.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top - this.headroom - offset;
		requestAnimationFrame(() => {
			if (this.sentinelNear()) void this.renderMore();
			else if (this.topNear()) void this.renderAbove();
		});
		return true;
	}

	/** The sentinel stands where the shortest column ends, so that more notes load before that comes into view. */
	private placeSentinel(): void {
		const ends = this.columns.length && this.rendered < this.shown.length ? this.columnEnds() : [0];
		this.sentinel.style.transform = `translateY(${Math.min(...ends) - Math.max(...ends)}px)`;
	}

	private sentinelNear(): boolean {
		this.placeSentinel();
		return this.sentinel.getBoundingClientRect().top < this.scroller.getBoundingClientRect().bottom + 600;
	}

	/**
	 * Cut the preview at a whole line (never mid-line), then mark the cut with
	 * an ellipsis, a fade, or nothing, per the user's setting. Runs after the card
	 * is in the page so lines can be measured.
	 */
	private fitContent(card: HTMLElement): void {
		const content = card.querySelector<HTMLElement>(".yarn-card-content");
		if (!content) return;
		const mode = this.host.overflow;
		const items = Array.from(content.children) as HTMLElement[];
		// Reset any previous fit (cards are reused across re-layouts).
		content.classList.remove("is-truncated", "mode-fade");
		content.querySelectorAll(".yarn-more").forEach((m) => m.remove());
		for (const it of items) {
			it.style.display = "";
			for (const t of [it, it.querySelector<HTMLElement>(".yarn-task-text")]) {
				if (!t) continue;
				t.classList.remove("is-clamped");
				t.style.removeProperty("-webkit-line-clamp");
				t.style.maxHeight = "";
			}
		}
		const lh = parseFloat(getComputedStyle(content).lineHeight) || 20;
		const limit = (this.host.previewLines * (card.classList.contains("is-tall") ? 2 : 1) + Number(card.dataset.lines ?? 0)) * lh;
		const top0 = content.getBoundingClientRect().top;
		const full = content.offsetHeight / lh;
		this.fits.set(card, { lh, shown: Math.min(full, limit / lh), more: Math.max(0, Math.round(full - limit / lh)) });
		let cut = content.dataset.more === "1";
		let last: HTMLElement | null = null;
		let clamped = false;
		for (const it of items) {
			if (clamped) {
				it.style.display = "none";
				continue;
			}
			const r = it.getBoundingClientRect();
			if (r.bottom - top0 <= limit + 1) {
				last = it;
				continue;
			}
			cut = true;
			clamped = true;
			const lines = Math.floor((limit - (r.top - top0)) / lh + 0.05);
			if (lines < 1) {
				it.style.display = "none";
				continue;
			}
			const target = it.querySelector<HTMLElement>(".yarn-task-text") ?? it;
			if (mode === "ellipsis") {
				target.classList.add("is-clamped");
				target.style.setProperty("-webkit-line-clamp", String(lines));
			} else {
				target.style.maxHeight = lines * lh + "px";
				target.style.overflow = "hidden";
				target.style.display = target === it ? "block" : "inline-block";
			}
			last = it;
		}
		if (!cut || !last) return;
		if (mode === "fade") {
			content.classList.add("is-truncated", "mode-fade");
			content.style.setProperty("--yarn-fade", Math.round(lh * 1.8) + "px");
		} else if (mode === "ellipsis" && !last.querySelector(".is-clamped") && !last.classList.contains("is-clamped")) {
			// Cut fell between paragraphs: end the last visible line with "…".
			const target = last.querySelector<HTMLElement>(".yarn-task-text") ?? last;
			const more = document.createElement("span");
			more.className = "yarn-more";
			more.textContent = " …";
			target.appendChild(more);
		}
	}

	private shortestColumn(cols: HTMLElement[]): HTMLElement {
		let best = cols[0];
		for (const c of cols) if (c.offsetTop + c.offsetHeight < best.offsetTop + best.offsetHeight) best = c;
		return best;
	}

	// ---------- cards ----------

	private renderCard(note: NoteRef, p: Preview): HTMLElement {
		const reuse = this.cards.get(note.id);
		if (reuse && reuse.mtime === note.mtime) {
			this.styleCard(reuse.el, note.id);
			// its tags may have been read since it was made
			const shown = Array.from(reuse.el.querySelectorAll<HTMLElement>(".yarn-tag"), (t) => t.title).join();
			if (shown !== (this.host.getTags?.(note.id) ?? []).map((t) => "#" + t).join()) this.renderTags(reuse.el, note.id);
			const img = reuse.el.querySelector<HTMLImageElement>(":scope > .yarn-card-image");
			if (this.host.look?.panel && img?.complete && img.naturalWidth && !reuse.el.classList.contains("has-tone")) pictureTone(img, reuse.el);
			return reuse.el;
		}
		const card = el("div", "yarn-card");
		card.addEventListener("animationend", () => card.classList.add("is-settled"), { once: true });
		const made: { mtime: number; el: HTMLElement; lacks?: string } = { mtime: note.mtime, el: card };
		this.cards.set(note.id, made);
		card.dataset.id = note.id;
		card.tabIndex = 0;

		if (p.image) {
			const url = this.host.resolveImage(p.image, note.id);
			if (!url) made.lacks = p.image;
			else {
				const img = el("img", "yarn-card-image", card);
				img.loading = "lazy";
				img.decoding = "async";
				img.alt = "";
				img.src = url;
				img.addEventListener("error", () => {
					img.remove();
					// a wide note holds room beside it for the picture that isn't there
					// and so do the notes above one
					if (card.matches(".is-big, .is-lead, :has(~ .is-big, ~ .yarn-hold)")) this.relayout(true);
				});
				img.addEventListener("load", () => {
					if (this.host.look?.panel) pictureTone(img, card);
					this.cardGrew(card);
				});
			}
		}
		const body = el("div", "yarn-card-body", card);

		// Mouse/trackpad only (hidden by CSS on touch screens): colour + pin buttons. They float
		// in the top-right corner so the title (or first line) wraps around them, never under them.
		const tools = el("div", "yarn-card-tools", body);
		const palette = el("button", "yarn-card-tool yarn-card-palette", tools);
		palette.setAttribute("aria-label", "Colour and wallpaper");
		this.host.icon(palette, "palette");
		palette.addEventListener("click", (e) => {
			e.stopPropagation();
			this.openSheet(note.id);
		});
		const pin = el("button", "yarn-card-tool yarn-card-pin", tools);
		pin.setAttribute("aria-label", "Pin / unpin");
		this.host.icon(pin, "pin");
		pin.addEventListener("click", (e) => {
			e.stopPropagation();
			void this.togglePin(note.id);
		});
		for (const b of [pin, palette]) b.addEventListener("pointerdown", (e) => e.stopPropagation());

		const hideTitle = isPlaceholderTitle(note.title);
		if (!hideTitle) el("div", "yarn-card-title", body, note.title);
		if (p.lines.length) {
			const content = el("div", "yarn-card-content", body);
			for (const line of p.lines) {
				if (line.kind === "task") {
					const row = el("div", "yarn-line yarn-task" + (line.done ? " is-done" : ""), content);
					const box = el("span", "yarn-checkbox", row);
					if (line.done) this.host.icon(box, "check");
					el("span", "yarn-task-text", row, line.text);
				} else if (line.kind === "bullet") {
					el("div", "yarn-line yarn-bullet", content, line.text);
				} else if (line.kind === "heading") {
					el("div", "yarn-line yarn-heading", content, line.text);
				} else {
					el("div", "yarn-line yarn-text", content, line.text);
				}
			}
			if (p.truncated) content.dataset.more = "1";
		} else if (hideTitle && !p.image) {
			el("div", "yarn-card-empty", body, "Empty note");
		}

		// A line or two without a title is the whole note: looks may set it large.
		if (hideTitle && !p.image && !p.truncated && p.lines.length > 0 && p.lines.length <= 2 && p.lines.every((l) => l.kind === "text") && p.lines.reduce((n, l) => n + l.text.length, 0) <= 90) card.classList.add("is-short");

		// A title alone, or with a few words under it, has room for large type too.
		const words = p.lines.reduce((n, l) => n + l.text.length, 0);
		if (!hideTitle && !p.image && !p.truncated && note.title.length <= 110 && p.lines.length <= 1 && words <= 48 && p.lines.every((l) => l.kind === "text")) card.classList.add(words ? "is-brief" : "is-title");

		this.renderTags(card, note.id);
		this.styleCard(card, note.id);
		this.bindCard(card, note.id);
		return card;
	}

	/** One line of tag chips at the bottom of the card; tapping one searches for it. */
	private renderTags(card: HTMLElement, id: string): void {
		card.querySelector(".yarn-card-tags")?.remove();
		const tags = this.host.getTags?.(id) ?? [];
		const title = card.querySelector(".yarn-card-title");
		// one short tag has room beside the title, for looks that put it there
		if (!tags.length) return;
		const body = card.querySelector<HTMLElement>(".yarn-card-body") ?? card;
		const row = el("div", "yarn-card-tags", body);
		for (const tag of tags) {
			const chip = el("button", "yarn-tag", row, this.host.tagLabel?.(tag) ?? tag);
			chip.title = "#" + tag;
			// Only long names give up space (and get "…"); short ones like "Stories" stay whole.
			if ((chip.textContent ?? "").length > 14) chip.classList.add("is-long");
			chip.addEventListener("pointerdown", (e) => e.stopPropagation());
			chip.addEventListener("click", (e) => {
				e.stopPropagation();
				this.search("#" + tag);
			});
		}
	}

	/** Every tag in use, with how many notes have it. */
	private tagCounts(): Array<{ name: string; n: number }> {
		const counts = new Map<string, { name: string; n: number }>();
		for (const note of this.all) {
			for (const t of this.host.getTags?.(note.id) ?? []) {
				const k = t.toLowerCase();
				const e = counts.get(k) ?? { name: t, n: 0 };
				e.n++;
				counts.set(k, e);
			}
		}
		return [...counts.values()];
	}

	/** The row of tags beside the search bar, most used first. Only some looks have it. */
	private renderTagRow(): void {
		const row = this.tagRow;
		const tags = this.host.look?.tagRow ? this.tagCounts().sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)) : [];
		row.hidden = !tags.length;
		const items = tags.length ? [{ label: "All", query: "", n: this.all.length }, ...tags.map((t) => ({ label: this.host.tagLabel?.(t.name) ?? t.name, query: "#" + t.name, n: t.n }))] : [];
		const key = JSON.stringify(items);
		if (key !== this.tagRowKey) {
			this.tagRowKey = key;
			const list = el("div", "yarn-tagrow-list");
			const at = row.firstElementChild?.scrollLeft ?? 0;
			for (const it of items) {
				const b = el("button", "yarn-tagrow-item", list);
				el("span", "yarn-tagrow-name", b, it.label);
				b.dataset.query = it.query;
				if (it.query) b.title = it.query;
				el("span", "yarn-tagrow-n", b, String(it.n));
				// the tag that is on goes off again, back to every note
				b.addEventListener("click", () => this.search(b.getAttribute("aria-pressed") === "true" ? "" : it.query));
			}
			const more = el("button", "yarn-tagrow-more");
			more.setAttribute("aria-label", "More tags");
			this.host.icon(more, "chevron-right");
			const edge = () => {
				row.classList.toggle("has-before", list.scrollLeft > 2);
				row.classList.toggle("has-after", list.scrollLeft + list.clientWidth < list.scrollWidth - 2);
			};
			more.addEventListener("click", () => list.scrollBy({ left: list.clientWidth * 0.7, behavior: "smooth" }));
			list.addEventListener("scroll", edge, { passive: true });
			// a mouse wheel turns the row, which has no scrollbar
			list.addEventListener("wheel", (e) => {
				if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || list.scrollWidth <= list.clientWidth) return;
				e.preventDefault();
				list.scrollLeft += e.deltaY;
			});
			row.replaceChildren(list, more);
			list.scrollLeft = at;
			requestAnimationFrame(edge);
		}
		this.markTagRow();
	}

	/** Mark the tag being searched for. */
	private markTagRow(): void {
		if (this.tagRow.hidden) return;
		const q = this.query.trim().toLowerCase();
		this.tagRow.querySelectorAll<HTMLElement>(".yarn-tagrow-item").forEach((b) => {
			const on = (b.dataset.query ?? "").toLowerCase() === q;
			if (on && b.getAttribute("aria-pressed") === "false") b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
			b.setAttribute("aria-pressed", String(on));
		});
	}

	/** Under an empty, focused search bar: "Unlabelled" plus every tag, Keep-style. */
	private showSuggestions(): void {
		if (!this.host.getTags || this.input.value) return;
		this.suggest.replaceChildren();
		el("div", "yarn-suggest-label", this.suggest, "Labels");
		const row = el("div", "yarn-suggest-chips", this.suggest);
		let i = 0;
		const chip = (label: string, query: string, icon: string, n?: number) => {
			const b = el("button", "yarn-suggest-chip", row);
			// Order for the themes that let the chips settle in one after another (capped, so a long list
			// still finishes in a blink).
			b.style.setProperty("--i", String(Math.min(i++, 14)));
			this.host.icon(el("span", "yarn-suggest-icon", b), icon);
			el("span", "yarn-suggest-name", b, label);
			b.title = query;
			if (n !== undefined) el("span", "yarn-suggest-count", b, String(n));
			// Keep focus in the input until the click lands.
			b.addEventListener("pointerdown", (e) => e.preventDefault());
			b.addEventListener("click", () => {
				this.hideSuggestions();
				this.search(query);
				this.input.blur();
			});
		};
		const untagged = this.all.filter((n) => this.host.getTags!(n.id).length === 0).length;
		chip("Unlabelled", "#unlabelled", "tag", untagged);
		this.tagCounts()
			.sort((a, b) => a.name.localeCompare(b.name))
			.forEach((t) => chip(this.host.tagLabel?.(t.name) ?? t.name, "#" + t.name, "tag", t.n));
		window.clearTimeout(this.suggestLeave);
		// Taking the leaving class off mid-exit swaps the animation back to the entrance, so it turns around.
		this.suggest.classList.remove("is-leaving");
		this.suggest.style.display = "";
	}

	private hideSuggestions(): void {
		const s = this.suggest;
		if (s.style.display === "none" || s.classList.contains("is-leaving")) return;
		s.classList.add("is-leaving");
		// Only a theme that gives the list an exit motion keeps it on screen for it; otherwise it goes at once.
		const name = getComputedStyle(s).animationName;
		if (!name || name === "none") {
			s.classList.remove("is-leaving");
			s.style.display = "none";
			return;
		}
		this.suggestLeave = window.setTimeout(() => {
			s.classList.remove("is-leaving");
			s.style.display = "none";
		}, 180);
	}

	/** Re-draw every card's tag chips (e.g. after label names change). */
	retag(): void {
		this.root.classList.toggle("yarn-chips-fade", this.host.chipOverflow !== "ellipsis");
		this.renderTagRow();
		this.columnsEl.querySelectorAll<HTMLElement>(".yarn-card").forEach((c) => this.renderTags(c, c.dataset.id!));
	}

	/** Put text in the search bar and run it. */
	search(query: string): void {
		this.input.value = query;
		this.query = query;
		this.updateClear();
		this.scroller.scrollTop = 0;
		void this.applyFilter(BATCH);
	}

	/** In the Default look a yellow note is light in dark mode too, so its wallpaper is drawn in dark ink. */
	private staysLight(color: string | undefined): boolean {
		return !!this.host.look?.panel && color === "sand";
	}

	private styleCard(card: HTMLElement, id: string): void {
		const style = this.styleOf(id);
		const dark = this.host.isDark();
		const color = resolveColor(style.color, dark);
		card.classList.toggle("has-color", !!color);
		card.classList.toggle("is-pinned", !!style.pinned);
		card.style.backgroundColor = color ?? "";
		// Themes that draw colour their own way (Resonance: as the note's glow) read it from here.
		if (color && style.color) card.dataset.color = style.color;
		else delete card.dataset.color;

		const wp = wallpaperById(style.wallpaper);
		const link = wallpaperImageLink(style.wallpaper);
		card.classList.remove("has-wallpaper", "has-photo");
		card.style.backgroundImage = "";
		card.style.backgroundSize = "";
		card.style.backgroundPosition = "";
		card.style.backgroundRepeat = "";
		if (wp) {
			const css = wp.css(dark && !this.staysLight(style.color));
			card.classList.add("has-wallpaper");
			card.style.backgroundImage = css.image;
			card.style.backgroundSize = css.size;
			card.style.backgroundPosition = css.position;
			card.style.backgroundRepeat = css.repeat;
		} else if (link) {
			const url = this.host.resolveImage(link, id);
			if (url) {
				card.classList.add("has-wallpaper", "has-photo");
				const shade = dark ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.6)";
				card.style.backgroundImage = `linear-gradient(${shade}, ${shade}), url("${url.replace(/"/g, '\\"')}")`;
				card.style.backgroundSize = "cover";
				card.style.backgroundPosition = "center";
				card.style.backgroundRepeat = "no-repeat";
			}
		}
	}

	private bindCard(card: HTMLElement, id: string): void {
		let timer: number | undefined;
		let startX = 0;
		let startY = 0;
		const cancel = () => {
			window.clearTimeout(timer);
			timer = undefined;
			card.classList.remove("is-pressing");
		};
		card.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			this.suppressClick = false; // a new gesture starts fresh
			if (e.pointerType === "mouse") return; // mouse users right-click instead of long-pressing
			startX = e.clientX;
			startY = e.clientY;
			card.classList.add("is-pressing");
			timer = window.setTimeout(() => {
				timer = undefined;
				card.classList.remove("is-pressing");
				this.suppressClick = true;
				if (navigator.vibrate) navigator.vibrate(12);
				this.openSheet(id);
			}, 450);
		});
		card.addEventListener("pointermove", (e) => {
			if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancel();
		});
		card.addEventListener("pointerup", cancel);
		card.addEventListener("pointercancel", cancel);
		card.addEventListener("pointerleave", cancel);
		// Android webviews fire contextmenu on long-press; desktop on right-click.
		card.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			if (this.sheet) return;
			cancel();
			this.suppressClick = true;
			this.openSheet(id);
		});
		card.addEventListener("click", (e) => {
			if (this.suppressClick) {
				this.suppressClick = false;
				e.preventDefault();
				return;
			}
			this.host.open(id, e.ctrlKey || e.metaKey);
		});
		// Middle-click opens in a new tab, like links.
		card.addEventListener("auxclick", (e) => {
			if (e.button === 1) {
				e.preventDefault();
				this.host.open(id, true);
			}
		});
		card.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && e.target === card) this.host.open(id); // on one of its buttons it is that button's
		});
	}

	// ---------- colour / wallpaper sheet ----------

	openSheet(id: string): void {
		this.closeSheet();
		const note = this.all.find((n) => n.id === id);
		const overlay = el("div", "yarn-sheet-overlay", this.root);
		const panel = el("div", "yarn-sheet", overlay);
		el("div", "yarn-sheet-handle", panel);
		if (note) el("div", "yarn-sheet-title", panel, isPlaceholderTitle(note.title) ? "Untitled note" : note.title);

		const dark = this.host.isDark();
		const current = () => this.styleOf(id);

		el("div", "yarn-sheet-label", panel, "Colour");
		const colorRow = el("div", "yarn-swatch-row", panel);
		el("div", "yarn-sheet-label", panel, "Wallpaper");
		const wpRow = el("div", "yarn-swatch-row", panel);

		const paint = () => {
			const s = current();
			colorRow.querySelectorAll<HTMLElement>(".yarn-swatch").forEach((sw) => sw.classList.toggle("is-selected", (sw.dataset.value || "") === (s.color || "")));
			wpRow.querySelectorAll<HTMLElement>(".yarn-swatch").forEach((sw) => {
				const v = sw.dataset.value || "";
				const sel = v === "__image" ? !!wallpaperImageLink(s.wallpaper) : v === (s.wallpaper || "");
				sw.classList.toggle("is-selected", sel);
			});
		};
		const apply = async (patch: NoteStyle) => {
			this.pendingStyle.set(id, { ...this.pendingStyle.get(id), ...patch });
			this.restyle(id);
			paint();
			await this.saveStyle(id, patch);
		};
		this.sheetRepaint = paint;

		const none = el("button", "yarn-swatch yarn-swatch-none", colorRow);
		none.dataset.value = "";
		none.setAttribute("aria-label", "Default");
		this.host.icon(none, "droplet-off");
		none.addEventListener("click", () => void apply({ color: undefined }));
		for (const c of COLORS) {
			const sw = el("button", "yarn-swatch", colorRow);
			sw.dataset.value = c.id;
			sw.setAttribute("aria-label", c.label);
			sw.style.backgroundColor = dark ? c.dark : c.light;
			el("span", "yarn-swatch-check", sw);
			sw.addEventListener("click", () => void apply({ color: c.id }));
		}

		const wpNone = el("button", "yarn-swatch yarn-swatch-wp yarn-swatch-none", wpRow);
		wpNone.dataset.value = "";
		wpNone.setAttribute("aria-label", "No wallpaper");
		this.host.icon(wpNone, "image-off");
		wpNone.addEventListener("click", () => void apply({ wallpaper: undefined }));
		const base = resolveColor(current().color, dark);
		for (const w of WALLPAPERS) {
			const sw = el("button", "yarn-swatch yarn-swatch-wp", wpRow);
			sw.dataset.value = w.id;
			sw.setAttribute("aria-label", w.label);
			const css = w.css(dark && !this.staysLight(current().color));
			sw.style.backgroundColor = base ?? "";
			if (base) sw.dataset.base = current().color;
			sw.style.backgroundImage = css.image;
			sw.style.backgroundSize = css.repeat === "repeat" ? css.size : "cover";
			sw.style.backgroundPosition = css.repeat === "repeat" ? css.position : "bottom center";
			sw.style.backgroundRepeat = css.repeat;
			el("span", "yarn-swatch-check", sw);
			sw.addEventListener("click", () => void apply({ wallpaper: w.id }));
		}
		if (this.host.pickImage) {
			const pick = el("button", "yarn-swatch yarn-swatch-wp yarn-swatch-image", wpRow);
			pick.dataset.value = "__image";
			pick.setAttribute("aria-label", "Image from vault");
			this.host.icon(pick, "image-plus");
			el("span", "yarn-swatch-check", pick);
			pick.addEventListener("click", async () => {
				const v = await this.host.pickImage!();
				if (v) await apply({ wallpaper: v });
			});
		}

		const actions = el("div", "yarn-sheet-actions", panel);
		const pinned = !!current().pinned;
		const pinBtn = el("button", "yarn-sheet-action", actions);
		this.host.icon(el("span", "yarn-sheet-action-icon", pinBtn), pinned ? "pin-off" : "pin");
		el("span", "", pinBtn, pinned ? "Unpin" : "Pin");
		pinBtn.addEventListener("click", () => {
			this.closeSheet();
			void this.togglePin(id);
		});
		if (this.host.look?.big) {
			const big = current().big ?? this.shapes.has(id);
			const bigBtn = el("button", "yarn-sheet-action", actions);
			this.host.icon(el("span", "yarn-sheet-action-icon", bigBtn), big ? "minimize-2" : "maximize-2");
			el("span", "", bigBtn, big ? "Normal size" : "Make big");
			bigBtn.addEventListener("click", () => {
				this.closeSheet();
				void apply({ big: !big }).then(() => this.relayout(true));
			});
		}
		const del = el("button", "yarn-sheet-action mod-warning", actions);
		this.host.icon(el("span", "yarn-sheet-action-icon", del), "trash-2");
		const delLabel = el("span", "", del, "Delete");
		let armed = false;
		del.addEventListener("click", async () => {
			if (!armed) {
				armed = true;
				delLabel.textContent = "Tap again to delete";
				return;
			}
			this.closeSheet();
			await this.host.remove(id);
		});

		paint();
		overlay.addEventListener("click", (e) => {
			if (e.target === overlay) this.closeSheet();
		});
		overlay.tabIndex = -1;
		overlay.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				this.closeSheet();
			}
		});
		requestAnimationFrame(() => {
			overlay.classList.add("is-open");
			overlay.focus({ preventScroll: true });
		});
		this.sheet = overlay;
		this.host.sheet?.(true);
	}

	private async togglePin(id: string): Promise<void> {
		const pinned = !this.styleOf(id).pinned;
		this.pendingStyle.set(id, { ...this.pendingStyle.get(id), pinned });
		await this.refresh();
		await this.saveStyle(id, { pinned });
	}

	/** Save what was picked for a note. If that fails, the card goes back to what the note has. */
	private async saveStyle(id: string, patch: NoteStyle): Promise<void> {
		this.saving.set(id, (this.saving.get(id) ?? 0) + 1);
		const saved = await this.host.setStyle(id, patch).catch(() => false);
		const left = (this.saving.get(id) ?? 1) - 1;
		if (left) this.saving.set(id, left);
		else this.saving.delete(id);
		if (saved !== false) {
			// done, if the note has it by now. Otherwise when it does (styleChanged)
			const now = this.host.getStyle(id), want = this.pendingStyle.get(id) ?? {};
			if (!left && (Object.keys(want) as Array<keyof NoteStyle>).every((k) => (now[k] || undefined) === (want[k] || undefined))) this.pendingStyle.delete(id);
			return;
		}
		this.pendingStyle.delete(id);
		this.sheetRepaint?.();
		if (!!this.styleOf(id).pinned !== this.pinnedIds.has(id)) await this.refresh();
		else this.restyle(id);
	}

	closeSheet(): void {
		if (!this.sheet) return;
		const s = this.sheet;
		this.sheet = null;
		this.sheetRepaint = null;
		this.host.sheet?.(false);
		s.classList.remove("is-open");
		window.setTimeout(() => s.remove(), 180);
	}

	get sheetOpen(): boolean {
		return !!this.sheet;
	}
}
