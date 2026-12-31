// The weave board: scenes, each with a thread of beats, side lanes and a loose strip.
// Plain DOM only (like Board), so it mounts both inside Obsidian and in the browser harness.

import { WBeat, WItem, WScene, WeaveModel, allItems, cleanId, laneName, newItem, newLane, newScene, removeItem, serializeWeave, triagedKey } from "./weavemodel";
import { contrastInk } from "./palette";

export interface WeaveUi {
	skin: string;
	/** How much of each note shows: its title, a few lines too, or, on the thread and beside it, all of it. */
	density: "titles" | "peek" | "full";
	loosePos: "top" | "bottom";
	looseDefaultMin: boolean;
	/** Where the basket is: above the scenes in the page ("off"), or kept in view while they scroll, as a bar across
	 * the top or bottom or as a column on the right. A view too narrow for the column gets a button beside the
	 * weave's name instead, which opens the basket in the lower part of the view. */
	basketPin: "off" | "top" | "bottom" | "right";
	/** The bar along the bottom with every scene in it, to see where you are and jump about. On unless false. */
	timeline?: boolean;
	/** What an open basket or loose strip shows: all its notes, or one row that scrolls sideways. */
	trayRows: "full" | "one";
	/** Number the beats along the thread (1, 2, 3...). Off hides the numbers. */
	showNumbers: boolean;
	/** How wide the scenes may grow on a wide window: about 900px ("narrow", the original), 1240px, or the
	 * whole view. A phone-sized view is narrower than all of these, so it always uses the whole screen. */
	width?: "narrow" | "medium" | "wide";
	/** Keep the thread in the middle of the window when there are more lanes on one side than the other: the board moves sideways into its free margin, and no lane gets narrower. */
	centerThread?: boolean;
	/** Defaults for new weaves: comma-separated lane names. */
	defLeft: string;
	defThread: string;
	defRight: string;
	/** Resonance only: lay the notes out fused together, as the Snap look does. */
	form?: "snap";
	/** How a carried note shows where it will land: a line of light at the place while everything holds
	 * still ("seam"), or the notes rearranging under it as it moves ("live", the default). */
	carry?: "seam" | "live";
	/** Where the + button links its new notes in the weave's note: under this heading (made if missing), or at the very end when empty. */
	addHeading?: string;
}

/**
 * The user is back from writing a new note, which has this link and name by now. If nothing was written, `discard`
 * moves the note to the trash and saves the weave without it, as given. It resolves to how to bring the note back,
 * with the weave to save, or to null if the note stays after all.
 */
export type Written = (link: string, name: string, discard?: (model: WeaveModel) => Promise<((model: WeaveModel) => Promise<void>) | null>) => Promise<void>;

export interface WeaveHost {
	/** Name shown in the header (the note the weave lives in). */
	title: string;
	/** `color` is the colour the note has on the board, if it has one from the palette. */
	info(link: string): { title: string; missing: boolean; color?: string };
	/** The linked note as plain text: its beginning, or all of it. */
	read(link: string, whole: boolean): Promise<string>;
	/** Optional: the linked note's text in lowercase, for finding notes by what they say. In Obsidian this is the
	 * board's own search index, so notes it has already read cost nothing (the preview is searched otherwise). */
	searchText?(link: string): Promise<string>;
	/** Optional: the linked note's whole text as written, for the line shown under a search result. */
	noteText?(link: string): Promise<string>;
	open(link: string): void;
	openSource?(): void;
	/** Called after every change the user makes. */
	save(model: WeaveModel): void;
	/** Optional (desktop): show a right-click menu for a note at the pointer. Without it, right-click does nothing. */
	menu?(e: MouseEvent, items: WeaveMenuItem[]): void;
	/**
	 * Optional: snip a note out of the weave. Remove its [[links]] from the weave's note and save the
	 * weave as `model` (already without it), in one write. Resolves to a function that puts the links
	 * back and saves the weave as the model it is given (for Undo), or null if nothing could be done.
	 */
	snip?(link: string, model: WeaveModel): Promise<((model: WeaveModel) => Promise<void>) | null>;
	/**
	 * Optional: make a new note the way the app makes one, link it in the weave's note, and save the weave as
	 * `place` returns it for that link, in one write. Resolves to that weave, or null if no note was made.
	 * The note opens to be written in; `written` is called when the user is
	 * back from it in this weave.
	 */
	addNote?(place: (link: string) => WeaveModel, written: Written): Promise<WeaveModel | null>;
	/**
	 * Optional: let the user pick a note of the vault. Resolves to its link, and to the link the weave already
	 * has for it (one of `have`) when it is in the weave, or to null if nothing was picked.
	 */
	pickNote?(have: string[]): Promise<{ link: string; here?: string } | null>;
	/**
	 * Optional: link notes of the vault in the weave's note and save the weave as `model`, in one write.
	 * Resolves to a function that takes the links out again and saves the weave as given (for Undo), or null.
	 */
	linkNotes?(links: string[], model: WeaveModel): Promise<((model: WeaveModel) => Promise<void>) | null>;
	/**
	 * Optional: the weave's ID, a short code (notes sorted into it get the property `<id>_triaged`), and the tag
	 * notes were last added from. Kept in the properties of the weave's note, out of the weave block, which
	 * versions of Yarn up to 1.2.1 rewrite without lines they don't know.
	 */
	own?: { id?: string; tag?: string };
	setOwn?(own: { id?: string; tag?: string }): Promise<void>;
	/**
	 * Optional: let the user pick, from the notes with a tag, those that are not in this weave and that it has not
	 * dealt with before (see `stamp`). `have` are the links in the weave. Resolves to the tag and weave ID settled
	 * on and the links to add, or to null if nothing was picked.
	 */
	pickTagged?(from: { id?: string; tag?: string }, have: string[]): Promise<{ id: string; tag: string; links: string[] } | null>;
	/**
	 * Optional: mark notes as triaged for the weave with this ID: it is decided where they go in it, or that they
	 * don't belong. A dated property on each note that has none yet.
	 * Resolves to how many could not be written, and a function that takes the new marks off again.
	 */
	stamp?(links: string[], id: string): Promise<{ failed: number; undo: () => Promise<void> }>;
	/** Optional: open the app's settings for weaves. */
	openSettings?(): void;
	/** Optional: the colour chosen for the board's + button ("" for the look's own). */
	fabColor?: string;
	ui: WeaveUi;
	/** Remembered per weave: which scenes are folded and which loose strips are minimized. */
	flags: Record<string, boolean>;
	saveUi(): void;
	isDark(): boolean;
	/** Optional: keep the thread in a small window on top of other apps (desktop). */
	float?(): void;
	/** Optional: hide/show the surrounding app UI (Obsidian's header and bottom bar), shared with the board. */
	chromeHidden?: boolean;
	setChromeHidden?(hidden: boolean): void;
}

/** One entry of a note's right-click menu. */
export interface WeaveMenuItem {
	title: string;
	/** Lucide icon name, as Obsidian's menus take it. */
	icon?: string;
	/** Drawn as a destructive action. */
	warning?: boolean;
	run(): void;
}

/** The weave looks. An archived look is kept (its styles too) but no longer offered; a weave still set to one
 * is drawn in Snap. */
export const WEAVE_SKINS: Array<{ id: string; name: string; sw: string[]; archived?: true }> = [
	{ id: "yarn", name: "Yarn", sw: ["#f3f2f6", "#fbf0d4", "#d9567f", "#d9f1ec", "#7c5bed"], archived: true },
	{ id: "indigo", name: "Indigo", sw: ["#e6eaf3", "#dfe7fa", "#2f47a8", "#f3eedf", "#1c2340"], archived: true },
	{ id: "margin", name: "Margin", sw: ["#fbfbfa", "#b3362b", "#1d1d1f", "#2c4f9e", "#cfcfcc"] },
	{ id: "snap", name: "Snap", sw: ["#ebe8e0", "#f6e3c8", "#fffdf9", "#dde7d3", "#c2623a"] },
	{ id: "quiet", name: "Quiet", sw: ["#f5f5f6", "#ffffff", "#74747e", "#dedee2", "#7c5bed"], archived: true },
	{ id: "resonance", name: "Resonance", sw: ["#f9f8fb", "#ffffff", "var(--yg-g1, #f4a9cf)", "var(--yg-g2, #b9a2f5)", "var(--yg-accent, #8a3fd6)"] }, // follows the chosen Resonance palette
	{ id: "default", name: "Default", sw: ["#dfddee", "#fbe3a8", "#ffffff", "#f6d3cb", "#7763e6"] },
];

type Target =
	| { type: "basket"; index: number }
	| { type: "loose"; scene: number; index: number }
	| { type: "chain"; scene: number; index: number }
	| { type: "side"; scene: number; beat: number; lane: string; index: number };

interface Press {
	id: string;
	pid?: number;
	x: number;
	y: number;
	touch: boolean;
	card: HTMLElement;
	timer: number;
}

interface Drag {
	id: string;
	ids: Set<string>;
	base: WeaveModel;
	key: string | null;
	t: Target | null;
	ghost: HTMLElement;
	ox: number;
	oy: number;
	x: number;
	y: number;
	sx: number;
	sy: number;
	armed: boolean;
	cool: number;
	moved: boolean;
	/** Seam carry: the line of light that marks the landing place, whether the place is where the note
	 * came from, and whether the pointer or the page has moved since the place was last worked out. */
	seam: HTMLElement | null;
	home: boolean;
	dirty: boolean;
	baseKey: string;
}

/** A scene picked up by its grip: all scenes fold to their headers while it is carried. */
interface SceneDrag {
	id: string;
	base: WeaveModel;
	ghost: HTMLElement;
	left: number;
	oy: number;
	x: number;
	y: number;
	sx: number;
	sy: number;
	armed: boolean;
	key: number;
	cool: number;
	touch: boolean;
}

/** Class names are written bare in this file and prefixed here, to stay clear of Obsidian's and themes' own. */
const K = (s: string) => s.split(/\s+/).filter(Boolean).map((n) => "yw-" + n).join(" ");
const Q = (sel: string) => sel.replace(/\.(?=[a-zA-Z])/g, ".yw-");
const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));

/** A folded scene's name field is only as wide as the name, where CSS can't do that itself. */
/** Past this many characters a note without a title is set as writing in Full, and not as one large line. */
const LONG = 160;
const peekSize = (name: string) => Math.max(4, Math.min(40, name.length));
const stripLabel = (lane: string) => `${lane}: no notes in this scene. Drag one here, or click to rename the lane`;
const removeLane = (lane: string) => `Remove lane ${lane}. Its notes move to each scene's loose strip`;
/** Where the k-th of the shown entries of `arr` sits (just before it), or the end when there are not that many. */
function at<T>(arr: T[], k: number, shown: (x: T) => boolean): number {
	let n = 0;
	for (let i = 0; i < arr.length; i++) if (shown(arr[i]) && n++ === k) return i;
	return arr.length;
}

const SIDES = "sides:hidden";
const VIEW = "view:";
/** Per weave: the basket is closed. (The older "basket:min" meant folded to one row, which is now a setting.) */
const BASKET_MIN = "basket:closed";
/** Below this width (px) the weave has no room for a basket column, and its timeline shows one scene at a time. */
const NARROW = 700;
const STRIP = 24;
/** How wide a side lane without notes is drawn, against one that has some. In between is one that opened for a
 * carried note: wide enough to hit, without pushing the thread about. The same kind of track, so one can glide into the other. */
const THIN = `minmax(${STRIP}px, 0fr)`, AJAR = "minmax(112px, 0fr)", LANE = "minmax(84px, 1fr)", THREAD = "minmax(118px, var(--thread-fr, 1.4fr))";
const SVG = "http://www.w3.org/2000/svg";

/** A plain line eye (open, or struck through when the lanes are hidden), drawn in currentColor. */
function eyeIcon(off: boolean): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	const paths = ["M2.1 12.3a1 1 0 0 1 0-.6C3.6 7.9 7.5 5 12 5s8.4 2.9 9.9 6.7a1 1 0 0 1 0 .6C20.4 16.1 16.5 19 12 19s-8.4-2.9-9.9-6.7Z", "M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z"];
	if (off) paths.push("M4 4l16 16");
	for (const d of paths) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** A magnifying glass (Lucide's search), drawn like the eye. */
function findIcon(): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	for (const d of ["M11 3a8 8 0 1 0 0 16a8 8 0 1 0 0-16Z", "M21 21l-4.3-4.3"]) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** Lowercase, without accents, with a map from each folded character back to the original, so a match can be shown in the original text. */
function fold(s: string): { f: string; map: number[] } {
	let f = "";
	const map: number[] = [];
	for (let i = 0; i < s.length; i++) {
		const c = s[i].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
		for (let j = 0; j < c.length; j++) {
			f += c[j];
			map.push(i);
		}
	}
	return { f, map };
}
const foldText = (s: string): string => fold(s).f;

/** Note text as it reads, for searching and for the line shown under a result: no front matter, link brackets or markup. */
function plain(md: string): string {
	return md
		.replace(/^---\n[\s\S]*?\n---\n?/, "")
		.replace(/%%[\s\S]*?%%/g, " ")
		.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^\s*(#+|>|[-*+] \[.\]|[-*+]|\d+\.)\s+/gm, "")
		.replace(/[*_`~=]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Where a note sits in the weave, for the search results. */
interface Place {
	id: string;
	link: string;
	title: string;
	where: string;
	/** Hidden, or a side note of a hidden thread note: not on the board unless hidden notes are shown. */
	hidden: boolean;
}

/** A plus (Lucide's plus), drawn like the eye. */
function plusIcon(): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	for (const d of ["M12 5v14", "M5 12h14"]) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** Any Lucide icon, given its paths, drawn like the eye. */
function lineIcon(paths: string[]): SVGSVGElement {
	const svg = plusIcon();
	svg.replaceChildren(
		...paths.map((d) => {
			const p = document.createElementNS(SVG, "path");
			p.setAttribute("d", d);
			return p;
		}),
	);
	return svg;
}
/** undo-2 */
const UNDO = ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"];
/** sliders-horizontal, with round knobs */
const SLIDERS = ["M4 7.5h9", "M18.5 7.5H20", "M4 16.5h1.5", "M11 16.5h9", "M15.75 5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z", "M8.25 14a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z"];
/** picture-in-picture-2 */
const OPEN = ["M8 16L17 7", "M9 7h8v8"];
const FLOAT = ["M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4", "M14 13h6a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z"];
/** square-pen */
const PEN = ["M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7", "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"];
/** tag */
const TAG = ["M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z", "M7.5 7.5h.01"];
/** file-search */
const FILE_FIND = ["M14 2v4a2 2 0 0 0 2 2h4", "M4.268 21a2 2 0 0 0 1.727 1H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v3", "M9 18l-1.5-1.5", "M5 11.5a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z"];

/** Lucide's maximize-2 / minimize-2 (the board's fullscreen icons), drawn like the eye. */
function fullIcon(on: boolean): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	const paths = on
		? ["M4 14h6v6", "M20 10h-6V4", "M14 10l7-7", "M3 21l7-7"]
		: ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"];
	for (const d of paths) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** The look a weave is drawn in: the one asked for, or Snap when that one is archived or unknown. */
export function liveSkin(id: string | undefined): string {
	return WEAVE_SKINS.some((k) => k.id === id && !k.archived) ? (id as string) : "snap";
}

function el<T extends keyof HTMLElementTagNameMap>(tag: T, cls?: string, parent?: HTMLElement | null, text?: string): HTMLElementTagNameMap[T] {
	const e = document.createElement(tag);
	if (cls) e.className = K(cls);
	if (text !== undefined) e.textContent = text;
	if (parent) parent.appendChild(e);
	return e;
}

/** What the view can hold on to while the notes change size: see `place`. */
interface Spot {
	seen: Array<{ at: string; y: number }>;
	scroll: number;
	/** What it was held by, and where that ended up (the page can be too short to put it back at its height). */
	on?: { at: string; y: number };
}
/** Where the reader is in a weave: the notes in view, and which ones are open. Told by links and scene names, as ids are new every time a weave is read. */
export interface WeaveSpot {
	place: Spot;
	open: string[];
}
const PLACES = `[data-beat], ${Q(".scene")} > ${Q(".zone-head")}, ${Q(".tray")}[data-tray]`;
const placeKey = (e: HTMLElement): string => (e.dataset.beat ? "note:" + e.dataset.beat : e.dataset.tray ? "tray:" + e.dataset.tray : "scene:" + e.parentElement!.dataset.key);

export class Weave {
	private host: WeaveHost;
	private root: HTMLElement;
	private board!: HTMLElement;
	/** The full-width bar across the top or bottom of the weave that holds a pinned basket. */
	private shelf!: HTMLElement;
	private wrap!: HTMLElement;
	private scroller!: HTMLElement;
	private panel!: HTMLElement;
	private laneList!: HTMLElement;
	private undoBtn!: HTMLButtonElement;
	private eyeBtn!: HTMLButtonElement;
	private fullBtn: HTMLButtonElement | null = null;
	private fab: HTMLButtonElement | null = null;
	/** What the + unfolds into, just above it. */
	private plusMenu: HTMLElement | null = null;
	private findBtn!: HTMLButtonElement;
	/** The search field that opens over the top bar, and its list of results. */
	private findBox: HTMLElement | null = null;
	private findOpen = false;
	private findMove: Animation | null = null;
	private findInput!: HTMLInputElement;
	private findCount!: HTMLElement;
	private findList!: HTMLElement;
	private findHits: Place[] = [];
	private findSel = 0;
	/** Each linked note's text for searching, lowercase and without accents (cleared with refreshTexts). */
	private hay = new Map<string, string>();
	/** Notes' text as written, for the line under a result; read only for results that show one. */
	private raws = new Map<string, { raw: string; f: string; map: number[] } | null>();
	private hayRun = 0;
	/** The note just found: it is lit up for a moment where it sits. */
	private found: { id: string; timer: number } | null = null;
	private state: WeaveModel;
	private drag: Drag | null = null;
	private press: Press | null = null;
	private sdrag: SceneDrag | null = null;
	private spress: { id: string; x: number; y: number; grip: HTMLElement } | null = null;
	private openSet = new Set<string>();
	/** Hidden notes are drawn (faded, with an Unhide button) while this is on. Not saved: a weave always
	 * opens with them out of the way. */
	private showHidden = false;
	/** The Options panel's "Hidden notes" part, shown only while the weave has some. */
	private hiddenOpt!: HTMLElement;
	private hiddenBtn!: HTMLButtonElement;
	private undo: WeaveModel[] = [];
	/** Undo steps that also changed the note's text (a snip): how to put that text back. */
	private restores = new WeakMap<WeaveModel, (model: WeaveModel) => Promise<void>>();
	private texts = new Map<string, string>();
	private loading = new Set<string>();
	private ac = new AbortController();
	private raf = 0;
	/** Watches notes that their row can stretch taller (see fillStretched). */
	private fill: ResizeObserver | null = null;
	/** The cards it watches. */
	private filling = new Set<Element>();
	private centreRo: ResizeObserver | null = null;
	private sortedEl!: HTMLElement;
	private narrow = false;
	private nativeFoot: { left: number; right: number; mid: number } | null = null;
	private sizeRo: ResizeObserver | null = null;
	/** Narrow view, basket on the right: the button that stands in for it, and whether the basket is open. Always closed at first. */
	private basketBtn!: HTMLButtonElement;
	private sheetOpen = false;
	/** The timeline, what it was last drawn from, and what lights the notes on screen in it. */
	private line!: HTMLElement;
	private lineKey = "";
	private lineIo: IntersectionObserver | null = null;
	private lineList: HTMLElement | null = null;
	private marks = new Map<string, HTMLElement>();
	private lineRaf = 0;
	private sliding = 0;
	/** What `place` last held on to, and where the view was scrolled to for it. */
	private held: Spot | null = null;
	/** The scene last gone to: the one "in view" until the reader scrolls on, also when it is too near the end to reach the top. */
	private wentTo: string | null = null;
	/** While a note is carried: the scene in the timeline it is over and since when, and the empty lane that has opened for it. */
	private dwell: { si: number; since: number; done: boolean } | null = null;
	private wide: { si: number; lane: string } | null = null;
	private marking: Promise<unknown> = Promise.resolve();
	private midCol = 0;
	/** For each column as drawn: is it the thread, or a lane that holds a note somewhere in the weave. */
	private filled: boolean[] = [];
	private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

	constructor(parent: HTMLElement, host: WeaveHost, model: WeaveModel) {
		this.host = host;
		this.state = model;
		this.adoptOldCollapsed();
		this.root = el("div", "root", parent);
		this.narrow = this.isNarrow();
		this.build();
		this.restyle();
	}

	/** Collapsed scenes used to be kept in the plugin's settings; move them into the weave itself. */
	private adoptOldCollapsed(): void {
		const flags = this.host.flags;
		const old = Object.keys(flags).filter((k) => k.startsWith("col:"));
		if (!old.length) return;
		let moved = false;
		for (const sc of this.state.scenes)
			if (flags["col:" + sc.name] && !sc.collapsed) {
				sc.collapsed = true;
				moved = true;
			}
		for (const k of old) delete flags[k];
		this.host.saveUi();
		if (moved) this.host.save(this.state);
	}

	/** True while a note is in the air; the host should not swap the model then. */
	get busy(): boolean {
		return !!this.drag || !!this.sdrag;
	}

	get model(): WeaveModel {
		return this.state;
	}

	/** The note changed outside the board (links added or removed, or the block edited by hand). `same` tells whether two links mean one note. */
	setModel(model: WeaveModel, same?: (a: string, b: string) => boolean): void {
		this.endDrag(true);
		this.endSceneDrag(true);
		if (same && this.takeLinks(model, same)) return;
		this.state = model;
		this.undo = [];
		this.render(false);
		this.renderLanes();
		this.syncEye();
	}

	/** Whether this is the same arrangement with other links to some of its notes, as after a rename. Then only the links
	 * are taken over: the board stays as it is, and what was done before can still be undone. */
	private takeLinks(model: WeaveModel, same: (a: string, b: string) => boolean): boolean {
		const shape = (m: WeaveModel) => {
			const bare = clone(m);
			for (const it of allItems(bare)) it.link = "";
			return serializeWeave(bare);
		};
		if (shape(model) !== shape(this.state)) return false;
		const was = allItems(this.state), now = allItems(model);
		if (!was.every((it, i) => it.link === now[i].link || same(it.link, now[i].link))) return false;
		const to = new Map(was.map((it, i) => [it.link, now[i].link]));
		// what also wrote to notes goes by the links it wrote then, so undoing ends there
		this.undo = this.undo.slice(this.undo.map((m) => this.restores.has(m)).lastIndexOf(true) + 1);
		for (const m of [this.state, ...this.undo]) for (const it of allItems(m)) it.link = to.get(it.link) ?? it.link;
		for (const [from, link] of to) if (from !== link && this.texts.has(from) && !this.texts.has(link)) this.texts.set(link, this.texts.get(from)!);
		this.render(false);
		return true;
	}

	/**
	 * Notes were edited: read those again, and show what changed on the cards where they stand. The board is not drawn
	 * again for it, since that shows, and notes are saved every few seconds while one is being written.
	 */
	async refreshTexts(edited: (link: string) => boolean): Promise<void> {
		const links = [...new Set([...this.texts.keys(), ...this.hay.keys(), ...this.raws.keys()])].filter(edited);
		for (const l of links) {
			this.hay.delete(l);
			this.raws.delete(l);
		}
		if (links.length && this.findOpen) void this.loadHay();
		if (this.busy) return links.forEach((l) => this.texts.delete(l)); // drawn again when the note is dropped
		this.syncMissing();
		for (const c of Array.from(this.root.querySelectorAll<HTMLElement>(Q(".card[data-link]")))) {
			if (!edited(c.dataset.link as string)) continue;
			const { color } = this.host.info(c.dataset.link as string);
			if (color) c.dataset.color = color;
			else delete c.dataset.color;
		}
		const run = ++this.textRun;
		const read = await Promise.all(links.filter((l) => this.texts.has(l)).map(async (l) => [l, await this.host.read(l, this.whole).catch(() => null)] as const));
		const fresh = read.filter((x): x is readonly [string, string] => x[1] !== null && x[1] !== this.texts.get(x[0]));
		if (!fresh.length) return;
		// a note was picked up meanwhile, or these were edited again: whoever draws them next reads them
		if (run !== this.textRun || this.busy) return fresh.forEach(([l]) => this.texts.delete(l));
		const place = this.place();
		for (const [l, body] of fresh) this.fillText(l, body);
		if (place) this.keepPlace(place);
		if (fresh.some(([l]) => !this.host.info(l).title)) this.syncLine();
	}
	private textRun = 0;

	/** Apply look and theme again after a setting changed. */
	restyle(): void {
		const ui = this.host.ui;
		const place = this.place(); // before anything changes size
		this.root.dataset.mode = this.host.isDark() ? "dark" : "light";
		this.root.dataset.skin = liveSkin(ui.skin);
		if (ui.showNumbers === false) this.root.dataset.nums = "off";
		else delete this.root.dataset.nums;
		if (ui.width === "medium" || ui.width === "wide") this.root.dataset.width = ui.width;
		else delete this.root.dataset.width;
		this.centre();
		if (ui.trayRows === "one") this.root.dataset.rows = "one";
		else delete this.root.dataset.rows;
		if (ui.form === "snap" && ui.skin === "resonance") this.root.dataset.form = ui.form;
		else delete this.root.dataset.form;
		this.syncControls();
		this.render(false, place);
	}

	/** Side lanes can be folded away for this weave (handy on a phone); their notes stay where they are. */
	private get sidesHidden(): boolean {
		return !!this.host.flags[SIDES];
	}
	private syncEye(): void {
		const b = this.eyeBtn, hidden = this.sidesHidden;
		b.hidden = !this.state.lanes.length;
		b.replaceChildren(eyeIcon(hidden));
		const label = hidden ? "Show side lanes" : "Hide side lanes";
		b.setAttribute("aria-label", label);
		b.setAttribute("aria-pressed", String(hidden));
	}

	/** The + takes the board's "+ button colour" when one is set, and the look's accent otherwise. */
	applyFabColor(): void {
		const b = this.fab;
		if (!b) return;
		const c = (this.host.fabColor || "").trim();
		b.style.backgroundColor = c;
		b.style.color = c ? contrastInk(c) : "";
		if (c) this.wrap.style.setProperty("--fab", c); // the unfolded options are tinted to match
		else this.wrap.style.removeProperty("--fab");
	}

	/** Show the fullscreen button in step with the shared setting (it may be changed from the board). */
	syncFull(): void {
		const b = this.fullBtn;
		if (!b) return;
		const on = !!this.host.chromeHidden;
		b.replaceChildren(fullIcon(on));
		const label = on ? "Show Obsidian toolbars" : "Hide Obsidian toolbars";
		b.setAttribute("aria-label", label);
	}

	setBottomInset(px: number): void {
		this.root.style.setProperty("--yw-inset", px + "px");
	}

	/** Raise the + (and the end of the scenes) above Obsidian's status bar on desktop. */
	setFabLift(px: number): void {
		this.root.style.setProperty("--yw-fab-lift", px + "px");
	}

	/**
	 * The phone app's own buttons stand over the foot of the view, and its + holds this weave's options (see
	 * `plusOptions`): how far they reach in from the left and the right, and how high their middle is. null: no such
	 * buttons, and the weave shows its own +.
	 */
	setNativeFoot(foot: { left: number; right: number; mid: number } | null): void {
		if (JSON.stringify(foot) === JSON.stringify(this.nativeFoot)) return;
		this.nativeFoot = foot;
		if (foot) this.showPlus(false);
		this.syncFoot();
		this.syncLine();
	}
	/** The timeline goes between the app's buttons if there is room, and above them otherwise. */
	private syncFoot(): void {
		const { root, nativeFoot: f } = this;
		if (!f) return void delete root.dataset.foot;
		root.dataset.foot = (root.clientWidth || window.innerWidth) - f.left - f.right >= 150 ? "between" : "above";
		for (const k of ["left", "right", "mid"] as const) root.style.setProperty("--foot-" + k, f[k] + "px");
	}

	private isNarrow(): boolean {
		// a view in a background tab has no size yet: go by the window, and by the view once it shows
		return (this.root.clientWidth || window.innerWidth) < NARROW;
	}
	private onSize(): void {
		if (!this.root.clientWidth || this.busy) return;
		if (this.waiting) this.goBack(this.waiting);
		this.syncFoot();
		const narrow = this.isNarrow();
		if (narrow === this.narrow) return;
		this.narrow = narrow;
		this.render(false);
	}

	destroy(): void {
		this.ac.abort();
		if (this.found) clearTimeout(this.found.timer);
		this.fill?.disconnect();
		this.centreRo?.disconnect();
		this.sizeRo?.disconnect();
		this.lineIo?.disconnect();
		cancelAnimationFrame(this.raf);
		cancelAnimationFrame(this.lineRaf);
		cancelAnimationFrame(this.backRaf);
		if (this.press) clearTimeout(this.press.timer);
		this.root.remove();
	}

	// ---------- shell ----------

	// Obsidian shows an element's aria-label (or that of the nearest element around it) as its tooltip, and the browser
	// shows its title: with both there are two. So a title only goes where nothing around it has an aria-label.
	private build(): void {
		const sig = { signal: this.ac.signal };
		const bar = el("header", "bar", this.root);
		const bt = el("div", "bar-title", bar);
		const eyeline = el("div", "eyeline", bt);
		const eyebrow = el("div", "eyebrow", eyeline, "Weave");
		this.sortedEl = el("span", "sorted", eyeline);
		if (this.host.openSource) {
			eyebrow.replaceChildren(el("span", "eyebrow-kind", null, "Weave · "), "open note");
			eyebrow.addEventListener("click", () => this.host.openSource?.());
		}
		el("h1", "", bt, this.host.title);
		// beside the title, so on a phone it takes the room next to the name, not a place in the full row of tools
		const fb0 = (this.findBtn = el("button", "btn eye find-btn", bar));
		fb0.append(findIcon(), el("span", "btn-word", null, "Search"));
		fb0.setAttribute("aria-label", "Find a note in this weave");
		fb0.addEventListener("click", () => this.openFind());
		const bb = (this.basketBtn = el("button", "btn basket-btn", bar));
		bb.hidden = true;
		bb.addEventListener("click", () => this.toggleBasket());
		const tools = el("div", "tools", bar);
		const seg = el("div", "seg", tools);
		for (const [d, word] of [["titles", "Titles"], ["peek", "Peek"], ["full", "Full"]] as const) {
			const b = el("button", "", seg, word);
			b.dataset.density = d;
			b.addEventListener("click", () => void this.setDensity(d));
		}
		this.undoBtn = el("button", "btn iconic", tools);
		this.undoBtn.append(lineIcon(UNDO), el("span", "", null, "Undo"));
		this.undoBtn.setAttribute("aria-label", "Undo");
		this.undoBtn.addEventListener("click", () => {
			const prev = this.undo.pop();
			if (!prev) return;
			// undo puts notes back, not folding: scenes stay open or collapsed as they are now
			const now = new Map(this.state.scenes.map((sc) => [sc.id, !!sc.collapsed]));
			for (const sc of prev.scenes) if (now.has(sc.id)) sc.collapsed = now.get(sc.id) || undefined;
			this.state = prev;
			const restore = this.restores.get(prev);
			if (!restore) return this.changed();
			// a snip or an added note: the host puts the note's links back as they were and saves this arrangement in the same write
			this.restores.delete(prev);
			this.redraw();
			void restore(prev).catch(() => this.toast("Couldn't undo that in the note"));
		});
		this.eyeBtn = el("button", "btn eye", tools);
		this.eyeBtn.addEventListener("click", () => {
			const hide = !this.sidesHidden;
			this.host.flags[SIDES] = hide;
			this.host.saveUi();
			this.syncEye();
			this.render(true, this.place());
			if (hide) this.toast("Side lanes hidden. Their notes are kept");
		});
		const optsBtn = el("button", "btn iconic", tools);
		optsBtn.append(lineIcon(SLIDERS), el("span", "", null, "Options"));
		optsBtn.setAttribute("aria-label", "Options");
		optsBtn.dataset.role = "opts";
		optsBtn.addEventListener("click", () => this.showPanel(this.panel.hasAttribute("hidden")));
		if (this.host.float) {
			const b = el("button", "btn eye", tools);
			b.append(lineIcon(FLOAT));
			const label = "Float this thread on top of other apps";
			b.setAttribute("aria-label", label);
			b.addEventListener("click", () => this.host.float?.());
		}
		if (this.host.setChromeHidden) {
			const fb = (this.fullBtn = el("button", "btn eye full", tools));
			fb.addEventListener("click", () => {
				this.host.setChromeHidden!(!this.host.chromeHidden);
				this.syncFull();
			});
			this.syncFull();
		}

		const wrap = (this.wrap = el("div", "wrap", this.root));
		this.scroller = el("div", "scroller", wrap);
		this.board = el("div", "board", this.scroller);
		this.shelf = el("div", "shelf");
		if (this.host.addNote) {
			// the board's big floating +, in the corner of the scenes
			const fab = (this.fab = el("button", "fab", wrap));
			fab.classList.add("yarn-fab");
			fab.append(plusIcon());
			this.buildPlus(wrap, fab);
			this.applyFabColor();
		}
		this.line = el("nav", "line", wrap);
		this.line.setAttribute("aria-label", "Scenes");
		this.line.addEventListener("click", (e) => this.onLineClick(e));
		this.line.addEventListener("scroll", () => this.lineEdges(), { passive: true });
		this.buildPanel(wrap);
		this.syncEye();
		this.sizeRo = new ResizeObserver(() => {
			this.onSize();
			this.lineEdges();
		});
		this.sizeRo.observe(this.root);
		for (const type of ["pointerdown", "touchstart", "wheel", "keydown"])
			this.root.addEventListener(type, () => (this.returning = false), { capture: true, passive: true, signal: this.ac.signal });

		for (const b of [this.board, this.shelf]) {
			b.addEventListener("pointerdown", (e) => this.onPointerDown(e), sig);
			b.addEventListener("touchstart", (e) => this.onTouchStart(e), { passive: true, signal: this.ac.signal });
			b.addEventListener("contextmenu", (e) => this.onContextMenu(e), sig);
			b.addEventListener("click", (e) => this.onClick(e), sig);
		}
		const b = this.board;
		window.addEventListener("pointermove", (e) => this.onPointerMove(e), sig);
		window.addEventListener("pointerup", (e) => this.onPointerUp(e), sig);
		window.addEventListener("pointercancel", (e) => { if (e.pointerType !== "touch") { this.clearPress(); this.spress = null; this.endDrag(false); this.endSceneDrag(false); } }, sig);
		// a tap or click anywhere else puts the search away (what was typed is kept for next time)
		window.addEventListener("pointerdown", (e) => {
			const t = e.target as Node;
			if (this.findOpen && !this.findBox!.contains(t) && !this.findBtn.contains(t)) this.closeFind(false);
			// (a tap on the board itself is taken by the scrim, so it only puts the options away)
			if (this.plusOpen && !this.wrap.contains(t)) this.showPlus(false);
			if (this.lineList && !this.lineList.contains(t) && !this.line.contains(t)) this.closeLineList();
		}, sig);
		window.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			if (this.plusOpen) this.showPlus(false, true);
			this.closeLineList();
			if (this.drag) this.endDrag(true);
			if (this.sdrag) this.endSceneDrag(true);
		}, sig);
		b.addEventListener("keydown", (e) => this.onGripKey(e), sig);
		// Once a note is lifted, the finger moves the note, not the page.
		document.addEventListener("touchmove", (e) => { if ((this.drag || this.sdrag) && e.cancelable) e.preventDefault(); }, { passive: false, signal: this.ac.signal });
		b.addEventListener("change", (e) => this.onChange(e), sig);
		this.scroller.addEventListener("scroll", () => {
			if (this.drag) this.drag.dirty = true;
			this.holdHeads();
			this.markSoon();
		}, { passive: true, signal: this.ac.signal });
		this.scroller.addEventListener("scrollend", () => {
			// thrown somewhere else after all, by a change of the page
			const e = this.wentTo && this.sceneEl(this.wentTo), v = this.scroller.getBoundingClientRect(), r = e ? e.getBoundingClientRect() : null;
			if (this.wentTo && (!r || r.bottom < v.top || r.top > v.bottom)) {
				this.wentTo = null;
				this.markScene();
			}
		}, sig);
		// the reader moves on from the scene they had gone to
		for (const type of ["wheel", "touchmove", "pointerdown", "keydown"])
			this.scroller.addEventListener(type, () => {
				this.wentTo = null;
			}, { passive: true, signal: this.ac.signal });
	}

	private buildPanel(wrap: HTMLElement): void {
		const ui = this.host.ui;
		const p = (this.panel = el("aside", "panel", wrap));
		p.hidden = true;
		const head = el("div", "panel-head", p);
		el("h2", "", head, "Options");
		el("button", "btn small", head, "Close").addEventListener("click", () => this.showPanel(false));
		const o = el("div", "opts", p);

		const row = (label: string, tag: "div" | "label" = "div") => {
			const r = el(tag, "opt", o);
			el("span", "", r, label);
			return r;
		};
		const pick = <T extends string>(r: HTMLElement, key: string, all: readonly (readonly [T, string])[], set: (v: T) => void) => {
			const seg = el("div", "seg", r);
			for (const [v, name] of all) {
				const b = el("button", "", seg, name);
				b.dataset[key] = v;
				b.addEventListener("click", () => {
					set(v);
					this.host.saveUi();
					this.restyle();
				});
			}
		};
		const toggle = (label: string, role: string, set: (on: boolean) => void) => {
			const c = el("input", "switch", row(label, "label"));
			c.type = "checkbox";
			c.dataset.role = role;
			c.addEventListener("change", () => {
				set(c.checked);
				this.host.saveUi();
				this.restyle();
			});
		};

		el("h3", "", o, "This weave");
		this.laneList = el("div", "lane-list", o);
		const add = el("div", "opt-row", o);
		el("button", "btn small", add, "+ Left lane").addEventListener("click", () => this.commit(() => this.state.lanes.unshift(newLane(laneName("New lane", this.state.lanes), "L"))));
		el("button", "btn small", add, "+ Right lane").addEventListener("click", () => this.commit(() => this.state.lanes.push(newLane(laneName("New lane", this.state.lanes), "R"))));
		if (this.host.stamp) {
			const r = row("Weave ID");
			const i = el("input", "field", r);
			i.type = "text";
			i.placeholder = "Not set";
			i.dataset.role = "weave-id";
			i.setAttribute("aria-label", "Weave ID");
			i.autocapitalize = "off";
			i.spellcheck = false;
			i.addEventListener("change", () => {
				const id = cleanId(i.value) || undefined;
				if (id === this.host.own?.id) return this.syncId();
				void this.setOwn({ ...this.host.own, id }).then(() => this.syncId());
			});
		}
		const hs = (this.hiddenOpt = row(""));
		hs.hidden = true;
		hs.title = "A hidden note keeps its place and its link in the note. Hide a note from its right-click menu";
		this.hiddenBtn = el("button", "btn small", hs);
		this.hiddenBtn.addEventListener("click", () => this.toggleShowHidden());

		el("h3", "", o, "All weaves");
		const skins = el("div", "skins", o);
		for (const s of WEAVE_SKINS.filter((k) => !k.archived)) {
			const b = el("button", "skin", skins);
			b.dataset.skin = s.id;
			const sw = el("span", "swatches", b);
			for (const c of s.sw) el("i", "", sw).style.background = c;
			el("span", "", b, s.name);
			b.addEventListener("click", () => {
				ui.skin = s.id;
				this.host.saveUi();
				this.restyle();
			});
		}
		pick(row("Width"), "width", [["narrow", "Narrow"], ["medium", "Medium"], ["wide", "Wide"]], (v) => (ui.width = v));
		pick(row("Basket"), "basketPin", [["off", "Page"], ["top", "Top"], ["bottom", "Bottom"], ["right", "Right"]], (v) => (ui.basketPin = v));
		toggle("Keep the thread centred", "center", (on) => (ui.centerThread = on));
		toggle("Scene timeline", "timeline", (on) => (ui.timeline = on));
		toggle("Number the notes", "nums", (on) => (ui.showNumbers = on));
		if (this.host.openSettings) {
			// what is set once and left alone lives in the app's settings only
			const more = el("button", "opt-more", o);
			el("span", "", more, "Loose strips, new weaves");
			el("b", "", more, "More settings ›");
			more.addEventListener("click", () => this.host.openSettings?.());
		}
		this.renderLanes();
	}

	private showPanel(show: boolean): void {
		this.panel.hidden = !show;
		this.root.querySelector('[data-role="opts"]')?.setAttribute("aria-pressed", String(show));
	}

	private syncControls(): void {
		const ui = this.host.ui;
		const press = (sel: string, on: (e: HTMLElement) => boolean) => this.root.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute("aria-pressed", String(on(b))));
		press("[data-density]", (b) => b.dataset.density === this.density);
		press("[data-skin]:not(." + K("root") + ")", (b) => b.dataset.skin === liveSkin(ui.skin));
		press("[data-basket-pin]", (b) => b.dataset.basketPin === (ui.basketPin || "off"));
		press("[data-width]:not(." + K("root") + ")", (b) => b.dataset.width === (ui.width || "narrow"));
		const nums = this.root.querySelector<HTMLInputElement>('[data-role="nums"]');
		if (nums) nums.checked = ui.showNumbers !== false;
		const cen = this.root.querySelector<HTMLInputElement>('[data-role="center"]');
		if (cen) cen.checked = !!ui.centerThread;
		const tl = this.root.querySelector<HTMLInputElement>('[data-role="timeline"]');
		if (tl) tl.checked = ui.timeline !== false;
	}

	private async setOwn(own: { id?: string; tag?: string }): Promise<boolean> {
		try {
			await this.host.setOwn?.(own);
			return true;
		} catch {
			this.toast("Couldn't write to this note's properties");
			return false;
		}
	}
	/** Show the weave's ID in Options (it may have been set while adding from a tag, or in the note). */
	syncId(): void {
		const i = this.root.querySelector<HTMLInputElement>('[data-role="weave-id"]');
		if (!i) return;
		const id = this.host.own?.id;
		if (document.activeElement !== i || cleanId(i.value) === (id ?? "")) i.value = id ?? "";
		i.setAttribute("aria-label", "Weave ID. " + (id
			? `A note you put in a scene or snip gets the property ${triagedKey(id)}`
			: "A short code, such as lom. The + suggests one the first time you add notes from a tag"));
	}

	private renderLanes(): void {
		this.syncId();
		const list = this.laneList;
		list.replaceChildren();
		const row = (id: string, name: string, label: string) => {
			const r = el("div", "lane-row", list);
			el("span", "", r, label);
			const i = el("input", "field", r);
			i.type = "text";
			i.value = name;
			i.dataset.lane = id;
			i.setAttribute("aria-label", label + " lane name");
			i.addEventListener("change", () => this.renamed(() => this.renameLane(id, i.value)));
			const x = el("button", "icon-btn", r, "×");
			x.dataset.remove = id;
			x.setAttribute("aria-label", removeLane(name));
			x.disabled = id === "thread";
			x.addEventListener("click", () =>
				this.commit(() => {
					for (const sc of this.state.scenes)
						for (const b of sc.beats) {
							sc.loose.push(...(b.sides[id] ?? []));
							delete b.sides[id];
						}
					this.state.lanes = this.state.lanes.filter((l) => l.id !== id);
				}),
			);
		};
		this.state.lanes.filter((l) => l.side === "L").forEach((l) => row(l.id, l.name, "Left"));
		row("thread", this.state.thread, "Middle");
		this.state.lanes.filter((l) => l.side === "R").forEach((l) => row(l.id, l.name, "Right"));
	}

	private renameLane(id: string, value: string): void {
		if (id === "thread") this.state.thread = value.trim() || "Thread";
		else {
			const l = this.state.lanes.find((x) => x.id === id);
			if (l) l.name = laneName(value, this.state.lanes.filter((x) => x !== l));
		}
	}
	/**
	 * A new name for a scene or a lane, put where the old one stands. The board isn't drawn again for it: a name is
	 * mostly finished by pressing something else, and that must still be there when the button is let go.
	 */
	private renamed(fn: () => void): void {
		this.undo.push(clone(this.state));
		if (this.undo.length > 50) this.undo.shift();
		this.undoBtn.disabled = false;
		fn();
		const { state } = this;
		const put = (i: HTMLInputElement | null, name: string) => {
			if (i && i.value !== name) i.value = name;
			if (i?.hasAttribute("size")) i.size = peekSize(name);
		};
		for (const s of Array.from(this.board.querySelectorAll<HTMLElement>(`${Q(".scene")}[data-si]`))) {
			const sc = state.scenes[Number(s.dataset.si)];
			if (!sc) continue;
			put(s.querySelector<HTMLInputElement>(Q(".scene-name")), sc.name);
			s.querySelector('[data-act="remove-scene"]')?.setAttribute("aria-label", "Remove scene " + sc.name);
		}
		for (const { id, name } of [{ id: "thread", name: state.thread }, ...state.lanes]) {
			for (const i of Array.from(this.root.querySelectorAll<HTMLInputElement>(`input[data-lane="${id}"]`))) {
				put(i, name);
				const strip = i.parentElement?.querySelector<HTMLElement>(Q(".strip"));
				strip?.setAttribute("aria-label", stripLabel(name));
				strip?.firstElementChild?.replaceChildren(name);
			}
			this.laneList.querySelector(`[data-remove="${id}"]`)?.setAttribute("aria-label", removeLane(name));
		}
		this.nameLine();
		this.host.save(state);
	}

	// ---------- model helpers ----------

	private sideItems(s: WeaveModel, b: WBeat): WItem[] {
		return s.lanes.flatMap((l) => b.sides[l.id] ?? []);
	}
	/** Whether a note is drawn on the board: a hidden one only while hidden notes are shown. */
	private shown(it: WItem): boolean {
		return (this.showHidden || !it.hidden) && !this.gone.has(it.id);
	}
	private hiddenCount(): number {
		return allItems(this.state).filter((x) => x.hidden && !this.gone.has(x.id)).length;
	}
	/** Items whose note was deleted (or was never made): not on the board. They keep their place in the block, so a note that
	 * is restored, or that Sync has yet to bring, stands where it was. Nothing is written for it. */
	private gone = new Set<string>();
	private missing = "";
	private missingLinks(): Set<string> {
		return new Set(allItems(this.state).map((x) => x.link).filter((l) => this.host.info(l).missing));
	}
	private findGone(): void {
		const no = this.missingLinks();
		this.missing = [...no].sort().join("\n");
		this.gone.clear();
		if (!no.size) return;
		const beats = new Map(this.state.scenes.flatMap((sc) => sc.beats).map((b) => [b.item.id, b]));
		for (const it of allItems(this.state)) {
			if (!no.has(it.link)) continue;
			// a thread note that still has side notes stays, greyed, or they would be out of sight with it
			const b = beats.get(it.id);
			if (!b || !this.sideItems(this.state, b).some((x) => !no.has(x.link))) this.gone.add(it.id);
		}
	}
	/** Notes were made or deleted: draw the board again if that concerns any in it. */
	syncMissing(): void {
		if (this.busy) return; // looked at again when the note is dropped
		if ([...this.missingLinks()].sort().join("\n") !== this.missing) this.render(true, this.place());
	}
	private nameOf(link: string): string {
		return this.host.info(link).title || link.split("/").pop() || link;
	}
	private flag(kind: "min", sc: WScene): boolean {
		const k = kind + ":" + sc.name;
		return k in this.host.flags ? this.host.flags[k] : this.host.ui.looseDefaultMin;
	}
	/** A change made through a control: remember the old state, apply, redraw, save. */
	private commit(fn: () => void): void {
		this.undo.push(clone(this.state));
		if (this.undo.length > 50) this.undo.shift();
		fn();
		this.changed();
	}
	private changed(): void {
		this.redraw();
		this.host.save(this.state);
	}
	private redraw(): void {
		this.render(true);
		this.renderLanes();
		this.syncEye();
	}

	// ---------- right-click menu ----------

	private onContextMenu(e: MouseEvent): void {
		const card = (e.target as HTMLElement).closest<HTMLElement>(Q(".card"));
		if (!card) return;
		e.preventDefault(); // no browser or long-press menu on a note
		if (!this.host.menu || this.drag || this.sdrag || (e.target as HTMLElement).closest("input")) return;
		const id = card.dataset.id || "";
		const it = allItems(this.state).find((x) => x.id === id);
		if (!it) return;
		this.clearPress();
		const items: WeaveMenuItem[] = [];
		if (it.hidden) items.push({ title: "Unhide", icon: "eye", run: () => this.setHidden(it.id, false) });
		else items.push({ title: "Hide", icon: "eye-off", run: () => this.setHidden(it.id, true) });
		if (this.host.snip) items.push({ title: "Snip", icon: "scissors", warning: true, run: () => void this.snip(it) });
		const n = this.hiddenCount();
		if (n) items.push({ title: this.showHidden ? "Stop showing hidden notes" : `Show hidden notes (${n})`, icon: this.showHidden ? "eye-off" : "eye", run: () => this.toggleShowHidden() });
		this.host.menu(e, items);
	}

	/** Hide a note from the board (it keeps its place, and its link stays in the note), or bring it back. Undo-able.
	 * A hidden thread note takes its row with it, side notes included. */
	private setHidden(id: string, hide: boolean): void {
		if (this.busy) return;
		const it = allItems(this.state).find((x) => x.id === id);
		if (!it || !!it.hidden === hide) return;
		const beat = this.state.scenes.flatMap((sc) => sc.beats).find((b) => b.item.id === id);
		const sides = beat ? this.sideItems(this.state, beat).length : 0;
		if (hide) this.openSet.delete(id);
		this.commit(() => {
			if (hide) it.hidden = true;
			else delete it.hidden;
		});
		const name = this.nameOf(it.link);
		if (!hide) return this.toast(`“${name}” is back in the weave`);
		const also = sides ? ` with its ${sides === 1 ? "side note" : sides + " side notes"}` : "";
		this.toast(this.showHidden ? `“${name}” is hidden${also}. It shows while hidden notes are shown` : `Hid “${name}”${also}. Its link stays in the note`);
	}

	/** Show the hidden notes (faded, each with an Unhide button), or put them away again. For this visit only. */
	private toggleShowHidden(on = !this.showHidden): void {
		const n = this.hiddenCount();
		this.showHidden = on && n > 0;
		this.render(true, this.place());
		if (this.showHidden) this.toast(n === 1 ? "Showing 1 hidden note" : `Showing ${n} hidden notes`);
	}

	private syncHiddenOpt(): void {
		const n = this.hiddenCount();
		if (!n) this.showHidden = false;
		this.hiddenOpt.hidden = !n;
		(this.hiddenOpt.firstElementChild as HTMLElement).textContent = n === 1 ? "1 hidden note" : `${n} hidden notes`;
		this.hiddenBtn.textContent = this.showHidden ? "Hide" : "Show";
		this.hiddenBtn.setAttribute("aria-pressed", String(this.showHidden));
	}

	/** Take a note out of the weave and its link out of the weave's note (the note itself stays). Undo puts both back. */
	private async snip(it: WItem): Promise<void> {
		if (!this.host.snip || this.busy) return;
		const base = clone(this.state);
		const next = clone(this.state);
		if (!removeItem(next, it.id)) return;
		this.state = next;
		this.openSet.delete(it.id);
		this.redraw();
		const restore = await this.host.snip(it.link, next).catch(() => null);
		if (!restore) {
			if (this.state === next) {
				this.state = base;
				this.redraw();
			}
			return this.toast("Couldn't snip that note");
		}
		// it is decided that it doesn't belong here, so adding from its tag doesn't bring it back
		const marked = this.mark(it.link);
		this.undoWith(base, async (m) => {
			await restore(m);
			await (await marked)?.undo();
		});
		const name = this.nameOf(it.link);
		this.toast(`Snipped “${name}”. The note itself is kept`);
		if (marked && (await marked)?.failed !== 0) this.toast(`Snipped “${name}”, but couldn't write ${triagedKey(this.host.own?.id ?? "")} on it`);
	}

	/** Triaged means that it is decided where a note goes: put in a scene by hand (on its thread, in a side lane or
	 * loose), or snipped. Adding a note to the weave doesn't mark it. A mark stays, wherever the note is moved to later.
	 * One write at a time, so that quick moves of one note end up in the right order. Null without a weave ID. */
	private mark(link: string): Promise<{ failed: number; undo: () => Promise<void> } | null> | null {
		const id = this.host.own?.id;
		if (!id || !this.host.stamp) return null;
		const done = this.marking.then(() => this.host.stamp!([link], id)).catch(() => null);
		this.marking = done;
		return done;
	}
	/** Remember the state before a change that also wrote to notes, and how to take those writes back. */
	private undoWith(base: WeaveModel, restore: (model: WeaveModel) => Promise<void>): void {
		this.undo.push(base);
		if (this.undo.length > 50) this.undo.shift();
		this.restores.set(base, restore);
		this.undoBtn.disabled = false;
	}

	private inUndo(fn: (m: WeaveModel) => void): void {
		for (const m of this.undo) fn(m);
	}
	/** A note was just written for this weave: Undo takes back what was done before it, and leaves the note in Loose. */
	private keepInUndo(item: WItem, sceneId: string | undefined): void {
		this.inUndo((m) => {
			if (!allItems(m).some((x) => x.link === item.link)) (m.scenes.find((x) => x.id === sceneId)?.loose ?? m.basket).unshift({ ...item });
		});
	}

	// ---------- new note ----------

	/** The scene the reader is on: the one last gone to, else the one across a line a third of the way down the
	 * view. Near the top and the end of the page that line moves to the view's own edge, so that the first and last
	 * scenes get their turn too. A folded scene is passed over for an open one. Null when no scene shows. The timeline marks this scene, and the + adds to it. */
	private sceneInView(): WScene | null {
		const went = this.wentTo && this.state.scenes.find((x) => x.id === this.wentTo);
		if (went) return went;
		const sc = this.scroller, v = sc.getBoundingClientRect(), h = v.height;
		const max = Math.max(0, sc.scrollHeight - sc.clientHeight), y = sc.scrollTop;
		const mark = v.top + (max <= h ? (max ? (h * y) / max : 0) : Math.max(Math.min(h / 3, y), h - (max - y)));
		let open: WScene | null = null, folded: WScene | null = null;
		for (const e of Array.from(this.board.querySelectorAll<HTMLElement>(`${Q(".scene")}[data-si]`))) {
			const scene = this.state.scenes[Number(e.dataset.si)];
			if (!scene) continue;
			const r = e.getBoundingClientRect();
			if (r.bottom <= v.top) continue;
			if (r.top >= v.bottom) break;
			if (scene.collapsed) {
				if (!folded || r.top <= mark) folded = scene;
				continue;
			}
			open = scene;
			if (r.bottom > mark) break;
		}
		return open ?? folded;
	}

	/** What the + offers, the most used last. `icon` is the Lucide name of the picture in `path`. */
	plusOptions(): Array<{ title: string; hint: string; icon: string; path: string[]; run(): void }> {
		const { addNote, pickTagged, pickNote, linkNotes, stamp, setOwn } = this.host;
		const all = [];
		if (pickTagged && linkNotes && stamp && setOwn) all.push({ title: "From a tag", hint: "Add notes with a tag that this weave has not had yet", icon: "lucide-tag", path: TAG, run: () => void this.addTagged() });
		if (pickNote && linkNotes) all.push({ title: "Existing note", hint: "Add a note from your vault; it goes in Loose", icon: "lucide-file-search", path: FILE_FIND, run: () => void this.addExisting() });
		if (addNote) all.push({ title: "New note", hint: "Write a note; it goes in Loose", icon: "lucide-square-pen", path: PEN, run: () => void this.addNote() });
		return all;
	}
	/** The + unfolds into its options. */
	private buildPlus(wrap: HTMLElement, fab: HTMLButtonElement): void {
		const scrim = el("div", "plus-scrim", wrap);
		const menu = (this.plusMenu = el("div", "plus-menu", wrap));
		menu.setAttribute("role", "menu");
		menu.setAttribute("aria-label", "Add to the weave");
		for (const { title, hint, path, run } of this.plusOptions()) {
			const b = el("button", "plus-item", menu);
			b.setAttribute("role", "menuitem");
			b.setAttribute("aria-label", `${title}. ${hint}`);
			b.append(lineIcon(path));
			el("span", "", b, title);
			b.addEventListener("click", () => {
				this.showPlus(false);
				run();
			});
		}
		// unfold from the button up
		Array.from(menu.children).reverse().forEach((b, i) => (b as HTMLElement).style.setProperty("--i", String(i)));
		menu.addEventListener("keydown", (e) => {
			const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
			if (!step) return;
			e.preventDefault();
			const all = Array.from(menu.children) as HTMLElement[];
			all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length].focus();
		});
		fab.setAttribute("aria-haspopup", "menu");
		fab.addEventListener("click", (e) => {
			const open = !this.plusOpen;
			this.showPlus(open);
			if (open && e.detail === 0) (menu.lastElementChild as HTMLElement).focus(); // opened from the keyboard
		});
		scrim.addEventListener("click", () => this.showPlus(false));
		for (const type of ["wheel", "touchmove"]) scrim.addEventListener(type, () => this.showPlus(false), { passive: true });
		this.showPlus(false);
	}
	private get plusOpen(): boolean {
		return this.wrap.classList.contains(K("is-plus"));
	}
	private showPlus(open: boolean, refocus = false): void {
		const fab = this.fab, menu = this.plusMenu;
		if (!fab || !menu) return;
		if (refocus) fab.focus();
		this.wrap.classList.toggle(K("is-plus"), open);
		menu.inert = !open;
		fab.setAttribute("aria-expanded", String(open));
		fab.setAttribute("aria-label", open ? "Close" : "Add a note");
	}

	/** The weave with a note put first in a scene's Loose (in the basket when there is no such scene). */
	private withNote(item: WItem, sceneId: string | undefined): WeaveModel {
		const model = clone(this.state);
		(model.scenes.find((x) => x.id === sceneId)?.loose ?? model.basket).unshift(item);
		return model;
	}
	private addedTo(sc: WScene | undefined, item: WItem): void {
		this.toast(sc ? `Added to Loose in “${sc.name}”` : `“${this.nameOf(item.link)}” added to the weave`, {
			label: "Show",
			run: () => this.goTo((allItems(this.state).find((x) => x.link === item.link) ?? item).id),
		});
	}

	/** A new note, made as the app makes new notes, linked in the weave's note and put first in Loose of the scene in view (in the basket when there is none). The view stays where it is. */
	private async addNote(): Promise<void> {
		if (!this.host.addNote || this.busy) return;
		const scene = this.sceneInView()?.id;
		const item = newItem("");
		const made = await this.host
			.addNote(
				(link) => {
					item.link = link;
					return this.withNote(item, scene);
				},
				async (link, name, discard) => {
					// by then it may have its own title, and may have been moved or taken out
					const all = allItems(this.state), now = all.find((x) => x.id === item.id) ?? all.find((x) => x.link === link);
					if (!now) return;
					const sc = this.state.scenes.find((x) => x.loose.includes(now));
					if (discard && !this.busy && (sc ? sc.loose : this.state.basket)[0] === now && all.filter((x) => x.link === link).length === 1) {
						const kept = this.state, without = clone(kept);
						(sc ? without.scenes[kept.scenes.indexOf(sc)].loose : without.basket).shift();
						const back = await discard(without).catch(() => null);
						if (back) {
							this.state = without;
							this.inUndo((m) => allItems(m).filter((x) => x.link === link).forEach((x) => removeItem(m, x.id)));
							this.redraw();
							return this.toast(`Nothing written: “${name}” is in the trash`, {
								label: "Keep it",
								run: async () => {
									if (this.busy) return;
									const model = this.withNote(now, sc?.id);
									await back(model).then(
										() => {
											this.state = model;
											this.keepInUndo(now, sc?.id);
											this.redraw();
										},
										() => this.toast("Couldn't bring that note back. It is still in the trash"),
									);
								},
							});
						}
					}
					this.addedTo(sc, now);
				},
			)
			.catch(() => null);
		if (!made) return this.toast("Couldn't make a new note");
		this.state = made;
		this.keepInUndo(item, scene);
		this.redraw();
	}

	/** A note the vault already has, picked by the user, put in the same place; the view stays here too. One that is in the weave already is shown instead. */
	private async addExisting(): Promise<void> {
		if (!this.host.pickNote || !this.host.linkNotes || this.busy) return;
		const scene = this.sceneInView()?.id; // before the picker, whose keyboard shrinks the view on a phone
		const pick = await this.host.pickNote(allItems(this.state).map((x) => x.link)).catch(() => null);
		if (!pick || this.busy) return;
		const there = allItems(this.state).find((x) => x.link === (pick.here ?? pick.link));
		if (there) {
			this.goTo(there.id);
			return this.toast(`“${this.nameOf(there.link)}” is already in this weave`);
		}
		const base = this.state;
		const item = newItem(pick.link), model = this.withNote(item, scene);
		this.state = model;
		this.redraw();
		const restore = await this.host.linkNotes([pick.link], model).catch(() => null);
		if (!restore) {
			if (this.state === model) {
				this.state = base;
				this.redraw();
			}
			return this.toast("Couldn't add that note");
		}
		this.undoWith(base, restore);
		this.addedTo(model.scenes.find((x) => x.loose.includes(item)), item);
	}

	/** Notes with a tag that this weave has not taken in before, ticked off a list by the user. They go in the basket, and are marked once they are sorted from there. */
	private async addTagged(): Promise<void> {
		const { pickTagged, linkNotes } = this.host;
		if (!pickTagged || !linkNotes || this.busy) return;
		const pick = await pickTagged({ ...this.host.own }, allItems(this.state).map((x) => x.link)).catch(() => null);
		if (!pick || this.busy) return;
		if (!(await this.setOwn({ id: pick.id, tag: pick.tag }))) return;
		this.syncId();
		const base = this.state;
		const model = clone(base);
		const items = pick.links.map(newItem);
		model.basket.push(...items);
		this.state = model;
		this.redraw();
		const unlink = await linkNotes(pick.links, model).catch(() => null);
		if (!unlink) {
			if (this.state === model) {
				this.state = base;
				this.redraw();
			}
			return this.toast("Couldn't add those notes");
		}
		this.undoWith(base, unlink);
		if (items.length) this.goTo(items[0].id);
		const n = items.length === 1 ? "1 note" : `${items.length} notes`;
		this.toast(`${n} added to the basket`);
	}

	// ---------- render ----------

	/** Whether `texts` holds whole notes (Full) or their beginnings. */
	private whole = false;

	/** Each weave keeps its own view. One that was never set starts from the choice they all once shared. */
	private get density(): WeaveUi["density"] {
		const { flags, ui } = this.host;
		return (["titles", "peek", "full"] as const).find((d) => flags[VIEW + d]) ?? (ui.density === "titles" ? "titles" : "peek");
	}
	private async setDensity(d: WeaveUi["density"]): Promise<void> {
		for (const v of ["titles", "peek", "full"]) delete this.host.flags[VIEW + v];
		this.host.flags[VIEW + d] = true;
		this.host.saveUi();
		this.syncControls();
		const whole = d === "full";
		if (whole !== this.whole) {
			// read first, so the notes go straight to their new heights
			const read = await Promise.all([...new Set(allItems(this.state).map((x) => x.link))].map(async (l) => [l, await this.host.read(l, whole).catch(() => "")] as const));
			if (this.density !== d) return; // another was pressed meanwhile
			this.takeTexts(whole);
			for (const [l, body] of read) this.texts.set(l, body);
		}
		if (this.busy) return; // drawn when the note in the air lands
		this.render(true, this.place());
	}
	private takeTexts(whole: boolean): void {
		this.whole = whole;
		this.textRun++;
		this.texts.clear();
	}

	private text(it: Pick<WItem, "link">): string {
		const t = this.texts.get(it.link);
		if (t === undefined && !this.loading.has(it.link)) {
			this.loading.add(it.link);
			const { whole } = this;
			void this.host.read(it.link, whole).then(
				(body) => {
					this.loading.delete(it.link);
					if (whole !== this.whole) return void (this.texts.has(it.link) || this.text(it));
					this.fillText(it.link, body);
					if (!this.returning) return;
					cancelAnimationFrame(this.backRaf);
					this.backRaf = requestAnimationFrame(() => {
						if (this.returning && this.held) this.keepPlace(this.held);
						if (!this.loading.size) this.returning = false;
					});
				},
				() => this.loading.delete(it.link),
			);
		}
		return t ?? "";
	}

	/** Show a note's text where its cards already stand, without redrawing the board. */
	private fillText(link: string, body: string): void {
		this.texts.set(link, body);
		this.root.querySelectorAll<HTMLElement>(Q(".card")).forEach((c) => {
			if (c.dataset.link !== link) return;
			const b = c.querySelector<HTMLElement>(Q(".b"));
			if (b) b.textContent = body;
			c.classList.toggle(K("no-body"), !body);
			c.classList.toggle(K("is-long"), body.length > LONG);
			// in a stretched row the card may keep its height, and still have room for more lines now
			if (this.filling.has(c)) {
				this.fill?.unobserve(c);
				this.fill?.observe(c);
			}
		});
		this.root.querySelectorAll<HTMLElement>(Q(".peek-t[data-untitled]")).forEach((c) => {
			if (c.dataset.untitled === link) c.textContent = this.shortName({ link });
		});
	}

	/** A note in a few words, for places with room for no more: its title, or how it begins when it has none. */
	private shortName(it: Pick<WItem, "link">): string {
		const t = this.host.info(it.link).title;
		if (t) return t;
		const body = this.text(it).replace(/\s+/g, " ").trim();
		return body.length > 48 ? body.slice(0, 46).trim() + "…" : body || "Untitled";
	}

	private card(it: WItem, num?: number): HTMLElement {
		const d = this.drag;
		const info = this.host.info(it.link);
		const c = el("div", "card");
		c.dataset.id = it.id;
		c.dataset.link = it.link;
		if (info.color) c.dataset.color = info.color;
		if (d && d.ids.has(it.id)) c.classList.add(K("is-carried"));
		if (d && d.id === it.id) c.classList.add(K("is-slot"));
		if (this.openSet.has(it.id)) {
			c.classList.add(K("is-open"));
		}
		if (info.missing) c.classList.add(K("is-missing"));
		if (it.hidden) c.classList.add(K("is-hidden"));
		if (this.found?.id === it.id && this.found.timer) c.classList.add(K("is-found"));
		const body = this.text(it);
		if (!body) c.classList.add(K("no-body"));
		if (body.length > LONG) c.classList.add(K("is-long"));
		el("div", "grip", c);
		if (num) el("span", "num", c, String(num));
		if (info.title) el("div", "t", c, info.title);
		el("div", "b", c, body);
		el("button", "open", c, info.missing ? "Create note" : "Open note").dataset.act = "open";
		if (it.hidden) {
			const u = el("button", "unhide", c, "Unhide");
			u.dataset.act = "unhide";
			u.title = "Show this note in the weave again";
		}
		return c;
	}

	/** Where each scrolling tray (basket, a scene's loose strip) was scrolled to before a redraw, so
	 * opening or closing a note in it doesn't send it back to the start. */
	private trayScroll = new Map<string, [number, number]>();
	private trayBack: HTMLElement[] = [];

	private tray(parent: HTMLElement, items: WItem[], emptyText: string, key: string): HTMLElement {
		const t = el("div", "tray", parent);
		t.dataset.tray = key;
		items.forEach((it) => t.appendChild(this.card(it)));
		if (!items.length) el("span", "tray-empty", t, emptyText);
		// put back once the whole board is built (see render): setting it here would lay the page out half built
		if (this.trayScroll.has(key)) this.trayBack.push(t);
		return t;
	}

	private looseStrip(parent: HTMLElement, sc: WScene, si: number): void {
		const min = this.flag("min", sc);
		const t = this.drag?.t;
		const targeted = !!t && t.type === "loose" && t.scene === si;
		const w = el("div", "loose" + (min ? " is-min" : "") + (targeted ? " is-target" : ""), parent);
		const h = el("button", "loose-head", w);
		h.dataset.act = "loose-toggle";
		h.setAttribute("aria-expanded", String(!min));
		el("span", "chev", h, "▼");
		const items = sc.loose.filter((x) => this.shown(x));
		el("span", "zone-label", h, "Loose · " + items.length);
		if (!min) this.fadeEdges(this.tray(w, items, "Drop notes here.", "loose:" + sc.id));
	}

	/** Notes cut off at an edge of a scrolling tray fade out there, while there is more to scroll that way. */
	private fadeEdges(t: HTMLElement): void {
		const row = this.host.ui.trayRows === "one" && !t.closest(Q(".shelf.right, .shelf.sheet"));
		const edge = () => {
			const pos = row ? t.scrollLeft : t.scrollTop;
			const end = row ? t.scrollLeft + t.clientWidth >= t.scrollWidth - 2 : t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
			t.classList.toggle(K("more-start"), pos > 2);
			t.classList.toggle(K("more"), !end);
		};
		t.addEventListener("scroll", edge, { passive: true });
		requestAnimationFrame(edge);
	}

	/** Where the basket is drawn: "sheet" is the right-hand one in a view too narrow for a column. */
	private get basketAt(): WeaveUi["basketPin"] | "sheet" {
		const pin = this.host.ui.basketPin || "off";
		return pin === "right" && this.narrow ? "sheet" : pin;
	}
	private toggleBasket(): void {
		if (this.basketAt === "sheet") this.sheetOpen = !this.sheetOpen;
		else {
			this.host.flags[BASKET_MIN] = !this.host.flags[BASKET_MIN];
			this.host.saveUi();
		}
		this.render(true, this.place());
	}
	/** Put the shelf where the pinned basket goes and fill it; without one, the basket goes in the page. */
	private placeBasket(): void {
		const at = this.basketAt, { shelf, root, wrap, basketBtn } = this;
		shelf.replaceChildren();
		basketBtn.hidden = at !== "sheet";
		if (at === "sheet") {
			const n = this.state.basket.filter((x) => this.shown(x)).length;
			basketBtn.replaceChildren("Basket ", el("b", "", null, String(n)));
			basketBtn.setAttribute("aria-expanded", String(this.sheetOpen));
			basketBtn.title = this.sheetOpen ? "Close the basket" : "Open the basket";
		}
		if (at === "off" || (at === "sheet" && !this.sheetOpen)) {
			shelf.remove();
			if (at === "off") this.basket(this.board);
			return;
		}
		shelf.className = K("shelf " + (at === "sheet" ? "bottom sheet" : at));
		// (moved only when it has to be: moving it again would lose a note in it that is being pressed)
		if (at === "right" ? this.scroller.nextSibling !== shelf : at === "top" ? shelf.nextSibling !== wrap : wrap.nextSibling !== shelf) {
			if (at === "right") wrap.insertBefore(shelf, this.scroller.nextSibling);
			else root.insertBefore(shelf, at === "top" ? wrap : wrap.nextSibling);
		}
		this.basket(shelf);
	}

	/** The notes not placed yet: on the board above the scenes, or pinned in a bar across the top or bottom
	 * of the weave or a column on its right. Closed, it shows only its name. */
	private basket(parent: HTMLElement): void {
		const { state } = this;
		const at = this.basketAt, min = at !== "sheet" && !!this.host.flags[BASKET_MIN];
		const bk = el("section", "basket" + (min ? " is-min" : ""), parent);
		bk.dataset.key = "basket";
		const bh = el("button", "zone-head basket-head", bk);
		bh.dataset.act = "basket-toggle";
		bh.setAttribute("aria-expanded", String(!min));
		bh.title = min ? "Open the basket" : "Close the basket";
		el("span", "chev", bh, "▼");
		el("span", "zone-label", bh, at === "right" ? "Basket" : "Basket · not placed yet");
		const items = state.basket.filter((x) => this.shown(x));
		el("span", "count", bh, String(items.length));
		if (!min) this.fadeEdges(this.tray(bk, items, state.scenes.length ? "Everything is placed." : "Add a scene below, then drag notes into it.", "basket"));
	}

	/**
	 * Where the reader is: what is in view from the top down (a thread note with its side notes, a scene's name, a
	 * tray of loose notes) and how far from the top of the view each starts. Handed to `render`, the first of them
	 * that is still there stays at that height, whatever its and the other notes' new heights.
	 */
	private place(): Spot | null {
		const sc = this.scroller, h = sc.clientHeight;
		// not scrolled since the last time: the same note again, so that switching back and forth ends where it began
		if (this.held && this.isAt(this.held)) return this.held;
		const seen: Spot["seen"] = [];
		let cut: Spot["seen"][number] | null = null; // begins above the view
		for (const e of Array.from(this.board.querySelectorAll<HTMLElement>(PLACES))) {
			const y = this.topOf(e) - sc.scrollTop;
			if (y >= h) break;
			if (y + e.offsetHeight <= 0) continue;
			if (y >= -4) seen.push({ at: placeKey(e), y });
			else if (e.dataset.beat) cut = { at: placeKey(e), y };
		}
		// loose notes only when there is nothing of the thread to go by: their tray changes height itself
		seen.sort((a, b) => Number(a.at.startsWith("tray:")) - Number(b.at.startsWith("tray:")) || a.y - b.y);
		// a note that fills most of the view is the one being read, though its beginning is out of sight
		if (cut) seen.splice(!seen.length || seen[0].y > h / 2 ? 0 : seen.length, 0, cut);
		return seen.length ? { seen, scroll: sc.scrollTop } : null;
	}
	/** The view hasn't been scrolled, nor the page changed above it, since this place was held. */
	private isAt(p: Spot): boolean {
		const sc = this.scroller;
		if (!p.on || Math.abs(p.scroll - sc.scrollTop) >= 2) return false;
		const e = Array.from(this.board.querySelectorAll<HTMLElement>(PLACES)).find((x) => placeKey(x) === p.on!.at);
		return !!e && Math.abs(this.topOf(e) - sc.scrollTop - p.on.y) < 2;
	}
	/** How far down the page an element starts (its place in the layout, also while it slides). */
	private topOf(e: HTMLElement): number {
		let y = 0;
		for (let n: HTMLElement | null = e; n && n !== this.scroller; n = n.offsetParent as HTMLElement | null) {
			if (!this.scroller.contains(n)) return y - this.scroller.offsetTop;
			y += n.offsetTop;
		}
		return y;
	}
	/** Where the reader is now, for `goBack` on a later weave of the same note. null while the view isn't on screen. */
	get spot(): WeaveSpot | null {
		if (this.waiting) return this.waiting;
		const place = this.scroller.clientHeight ? this.place() : null;
		if (!place) return null;
		const names = this.names();
		const seen = place.seen.flatMap((p) => (names.has(p.at) ? [{ at: names.get(p.at)!, y: p.y }] : []));
		return { place: { seen, scroll: place.scroll }, open: [...this.openSet].flatMap((id) => names.get("note:" + id) ?? []) };
	}
	/** For each note and scene that `place` can hold on to, a name that is the same the next time this weave is read. */
	private names(): Map<string, string> {
		const m = new Map<string, string>(), used = new Map<string, number>();
		const add = (key: string, name: string) => {
			const n = (used.get(name) ?? 0) + 1;
			used.set(name, n);
			m.set(key, name + "#" + n);
		};
		for (const it of this.state.basket) add("note:" + it.id, "note:" + it.link);
		this.state.scenes.forEach((sc) => {
			add("scene:" + sc.id, "scene:" + sc.name);
			for (const b of sc.beats) for (const it of [b.item, ...this.sideItems(this.state, b)]) add("note:" + it.id, "note:" + it.link);
			for (const it of sc.loose) add("note:" + it.id, "note:" + it.link);
		});
		return m;
	}
	private waiting: WeaveSpot | null = null;
	private backRaf = 0;
	/** Going back to a spot: held on to while the notes' texts come in, until the reader moves. */
	private returning = false;
	goBack(spot: WeaveSpot): void {
		this.waiting = null;
		if (!this.scroller.clientHeight) return void (this.waiting = spot);
		const keys = new Map(Array.from(this.names(), ([key, name]) => [name, key]));
		const open = spot.open.flatMap((name) => keys.get(name)?.slice("note:".length) ?? []);
		for (const id of open) this.openSet.add(id);
		if (open.length) this.render(false);
		const seen = spot.place.seen.flatMap((p) => (keys.has(p.at) ? [{ at: keys.get(p.at)!, y: p.y }] : []));
		this.returning = true;
		if (seen.length) this.keepPlace({ seen, scroll: spot.place.scroll });
		else this.scroller.scrollTop = spot.place.scroll;
		this.syncLine();
	}
	private keepPlace(place: Spot): void {
		const now = new Map(Array.from(this.board.querySelectorAll<HTMLElement>(PLACES), (e) => [placeKey(e), e]));
		const same = place.seen.find((p) => now.has(p.at));
		if (!same) return;
		const e = now.get(same.at)!;
		// of a note that began above the view, at least its last lines stay in it
		const y = same.y < -4 ? Math.max(same.y, Math.min(0, 60 - e.offsetHeight)) : same.y;
		this.scroller.scrollTop = this.topOf(e) - y;
		const scroll = this.scroller.scrollTop;
		this.held = { ...place, scroll, on: { at: same.at, y: this.topOf(e) - scroll } };
	}

	private render(animate: boolean, place: Spot | null = null): void {
		const { state, board, drag } = this;
		const ui = this.host.ui;
		if (!this.busy) this.findGone(); // rows don't come or go while a note is carried
		const before = animate && !this.reduced ? this.rects() : null;
		const hide = this.sidesHidden;
		const lanes = hide ? [] : state.lanes;
		const cols = [...lanes.filter((l) => l.side === "L"), { id: "thread", name: state.thread, side: "M" }, ...lanes.filter((l) => l.side === "R")];
		const mid = cols.findIndex((c) => c.side === "M");
		if (this.whole !== (this.density === "full")) this.takeTexts(!this.whole); // set elsewhere: another weave, or another device
		board.className = K("board " + this.density);
		this.midCol = mid;
		this.filled = cols.map((c) => c.side === "M" || state.scenes.some((sc) => sc.beats.some((b) => this.shown(b.item) && (b.sides[c.id] ?? []).some((x) => this.shown(x)))));
		this.trayScroll.clear();
		this.trayBack = [];
		for (const t of this.root.querySelectorAll<HTMLElement>(Q(".tray")))
			if (t.dataset.tray && (t.scrollLeft || t.scrollTop)) this.trayScroll.set(t.dataset.tray, [t.scrollLeft, t.scrollTop]);
		// Where the page is scrolled to. The board is emptied and built again below; if anything makes the
		// browser lay the page out while it is half built, the view is thrown to the top, so it is put back after.
		const scrollAt = this.scroller.scrollTop;
		// The columns are new here, and get their widths in two steps (see centre): not a change to slide through.
		this.root.classList.add(K("is-drawing"));
		board.replaceChildren();

		const total = state.basket.length + state.scenes.reduce((n, sc) => n + sc.loose.length + sc.beats.length, 0);
		if (!total && !state.scenes.length) el("p", "empty", board, "This note doesn't link to any notes yet. Add [[links]] to it and they will show up here, ready to arrange.");

		this.placeBasket();

		const stretchy: HTMLElement[] = [];
		state.scenes.forEach((sc, si) => {
			const collapsed = !!sc.collapsed;
			const s = el("section", "scene" + (collapsed ? " is-collapsed" : ""), board);
			s.dataset.si = String(si);
			s.dataset.key = sc.id;
			if (this.sdrag) s.classList.add(K("is-collapsed"), ...(this.sdrag.id === sc.id ? [K("is-slot")] : []));
			const h = el("div", "zone-head", s);
			const grip = el("button", "scene-grip", h);
			grip.setAttribute("aria-label", "Move this scene: drag, or use the arrow keys");
			const chev = el("button", "chev", h, "▼");
			chev.dataset.act = "collapse";
			chev.setAttribute("aria-label", collapsed ? "Expand scene" : "Collapse scene");
			const name = el("input", "scene-name", h);
			name.type = "text";
			name.value = sc.name;
			name.setAttribute("aria-label", "Scene name");
			const beats = sc.beats.filter((b) => this.shown(b.item));
			if (collapsed || this.sdrag) this.foldedTitles(h, name, beats);
			const notes = beats.reduce((n, b) => n + 1 + this.sideItems(state, b).filter((x) => this.shown(x)).length, sc.loose.filter((x) => this.shown(x)).length);
			const hiddenOne = (x: WItem) => !!x.hidden && !this.gone.has(x.id);
			const hid = this.showHidden ? 0 : sc.beats.reduce((n, b) => n + (hiddenOne(b.item) ? 1 : 0) + this.sideItems(state, b).filter(hiddenOne).length, sc.loose.filter(hiddenOne).length);
			el("span", "count", h, beats.length + " beats · " + notes + " notes" + (hid ? " · " + hid + " hidden" : ""));
			const zap = el("button", "zap", h, "×");
			zap.dataset.act = "remove-scene";
			zap.setAttribute("aria-label", "Remove scene " + sc.name);
			if (collapsed || this.sdrag) return;
			if (ui.loosePos === "top") this.looseStrip(s, sc, si);
			const loom = el("div", "loom", s);
			// a lane with no notes in this scene is only a thin strip with its name, until a note is carried to it
			const thin = cols.map((c) => c.side !== "M" && !beats.some((b) => (b.sides[c.id] ?? []).some((x) => this.shown(x))));
			this.setCols(loom, cols.map((c, i) => (c.side === "M" ? THREAD : thin[i] ? THIN : LANE)));
			const lanes = el("div", "lanes", loom);
			cols.forEach((c, ci) => {
				const head = el("div", "lane-head " + c.side + (thin[ci] ? " thin" : ""), lanes);
				if (thin[ci]) {
					head.dataset.empty = "1";
					this.laneStrip(head, loom, ci, c.name);
				}
				const i = el("input", "lane-name", head);
				i.type = "text";
				i.value = c.name;
				i.dataset.lane = c.id;
				i.setAttribute("aria-label", "Lane name");
			});
			const rows = el("div", "rows", loom);
			if (!beats.length) el("span", "rows-empty", rows, "Drop a note here to start the thread");
			beats.forEach((b, bi) => {
				const r = el("div", "row" + (drag && drag.id === b.item.id ? " is-drag" : "") + (b.item.hidden ? " is-hidden" : ""), rows);
				r.dataset.beat = b.item.id;
				const side = (id: string) => (b.sides[id] ?? []).filter((x) => this.shown(x));
				const has = cols.map((c) => c.side !== "M" && side(c.id).length > 0);
				if (has.some(Boolean)) stretchy.push(r);
				cols.forEach((c, ci) => {
					if (c.side === "M") {
						const m = el("div", "cell mid", r);
						m.dataset.lane = "thread";
						const card = m.appendChild(this.card(b.item, bi + 1));
						// with the side lanes hidden, a small mark on the edge says notes wait on that side
						if (hide)
							for (const s of ["L", "R"] as const) {
								const n = state.lanes.filter((l) => l.side === s).reduce((k, l) => k + side(l.id).length, 0);
								if (n) el("span", "hid " + s, card).title = n + (n === 1 ? " hidden note" : " hidden notes");
							}
						return;
					}
					// an empty lane between a note and the thread carries the stitch across
					const outer = ci < mid ? has.slice(0, ci).some(Boolean) : has.slice(ci + 1).some(Boolean);
					const cell = el("div", "cell side " + c.side + (thin[ci] ? " thin" : "") + (has[ci] ? " has" : outer ? " bridge" : ""), r);
					cell.dataset.lane = c.id;
					side(c.id).forEach((it) => cell.appendChild(this.card(it)));
				});
			});
			if (ui.loosePos === "bottom") this.looseStrip(s, sc, si);
		});
		el("button", "add-scene", board, "+ Add scene").dataset.act = "add-scene";
		this.fillStretched(stretchy);
		for (const t of this.trayBack) {
			const at = this.trayScroll.get(t.dataset.tray || "");
			if (at) [t.scrollLeft, t.scrollTop] = at;
		}
		this.centre(); // first, as it changes how long the page is
		if (this.whole) board.querySelectorAll<HTMLElement>(`${Q(".cell")} ${Q(".card.is-open")}`).forEach((c) => this.headOpen(c));
		if (this.scroller.scrollTop !== scrollAt) this.scroller.scrollTop = scrollAt;
		board.getBoundingClientRect(); // settle the columns while nothing slides
		this.root.classList.remove(K("is-drawing"));
		if (place) {
			this.keepPlace(place);
			// the layout may still settle a frame later
			const { held } = this;
			requestAnimationFrame(() => held && held === this.held && Math.abs(this.scroller.scrollTop - held.scroll) < 2 && this.keepPlace(held));
		}
		this.syncLine();

		if (before) this.flip(before);
		this.undoBtn.disabled = !this.undo.length;
		this.syncHiddenOpt();
		this.syncSorted();
	}

	/** The columns of a scene. A note carried to an empty lane widens it (see openLane) without a redraw. */
	private setCols(loom: HTMLElement, cols: string[]): void {
		loom.style.setProperty("--cols", cols.join(" "));
	}
	private colsOf(loom: HTMLElement, open: number): string[] {
		const heads = Array.from(loom.querySelectorAll<HTMLElement>(Q(".lane-head")));
		return heads.map((h, i) => (h.querySelector<HTMLElement>(Q(".lane-name"))?.dataset.lane === "thread" ? THREAD : !h.dataset.empty ? LANE : i === open && !(Number(h.dataset.room) > 112) ? AJAR : h.dataset.room ? `minmax(${h.dataset.room}px, 0fr)` : THIN));
	}
	/** An empty lane's name, written down its strip. A tap opens the lane to rename it, until the name is left. */
	private laneStrip(head: HTMLElement, loom: HTMLElement, ci: number, name: string): void {
		const b = el("button", "strip", head);
		el("span", "", b, name);
		b.setAttribute("aria-label", stripLabel(name));
		b.addEventListener("click", () => {
			head.classList.add(K("naming"));
			this.setCols(loom, this.colsOf(loom, ci));
			const i = head.querySelector<HTMLInputElement>("input");
			i?.focus({ preventScroll: true });
			i?.addEventListener("blur", () => {
				head.classList.remove(K("naming"));
				this.setCols(loom, this.colsOf(loom, -1));
			}, { once: true });
		});
	}
	/** While a note is carried: open the empty lane it is over, and let the one it left go thin again. */
	private openLane(t: Target | null): void {
		const want = t?.type === "side" ? { si: t.scene, lane: t.lane } : null, was = this.wide;
		if (want?.si === was?.si && want?.lane === was?.lane) return;
		const loomOf = (si: number) => this.board.querySelector<HTMLElement>(`${Q(".scene")}[data-si="${si}"] ${Q(".loom")}`);
		this.wide = want;
		if (was && was.si !== want?.si) {
			const l = loomOf(was.si);
			if (l) this.setCols(l, this.colsOf(l, -1));
		}
		const loom = loomOf((want ?? was)?.si ?? -1);
		if (!loom) return;
		const names = Array.from(loom.querySelectorAll<HTMLElement>(Q(".lane-name")));
		this.setCols(loom, this.colsOf(loom, want ? names.findIndex((n) => n.dataset.lane === want.lane) : -1));
	}

	/** On a folded scene, what is inside: the titles of its thread, in grey. A title opens the scene at that note. */
	private foldedTitles(head: HTMLElement, name: HTMLInputElement, beats: WBeat[]): void {
		if (!beats.length) return;
		name.size = peekSize(name.value);
		const row = el("div", "peeks", head);
		// far more than fits on a line; the rest would only slow the page down
		for (const b of beats.slice(0, 40)) {
			const t = el("span", "peek-t", row, this.shortName(b.item));
			t.dataset.act = "peek";
			t.dataset.id = b.item.id;
			if (!this.host.info(b.item.link).title) t.dataset.untitled = b.item.link;
		}
	}

	// ---------- the timeline ----------
	// Every scene, in order, along the bottom of the view, with a dash for each note on its thread. The dashes of the
	// notes on screen are lit. A click goes to the scene, or to the note of the dash. A narrow view shows only the
	// scene it is on; a tap there lists them all.

	private shownBeats(sc: WScene): WBeat[] {
		return sc.beats.filter((b) => this.shown(b.item));
	}

	/** Bring the timeline in step with the weave. It is built again only when what it shows has changed. */
	private syncLine(): void {
		const { line, state, narrow } = this;
		const on = this.host.ui.timeline !== false && state.scenes.length > 0;
		if (on) this.root.dataset.line = narrow ? "one" : "all";
		else delete this.root.dataset.line;
		line.hidden = !on;
		this.lineIo?.disconnect();
		if (!on) {
			this.lineKey = "";
			this.marks.clear();
			return this.closeLineList();
		}
		if (!narrow) {
			this.closeLineList();
			const key = this.keyOfLine();
			if (key !== this.lineKey) {
				this.lineKey = key;
				this.marks.clear();
				const left = line.scrollLeft;
				line.replaceChildren();
				state.scenes.forEach((sc) => {
					const b = el("button", "stop" + (sc.collapsed ? " folded" : ""), line);
					b.dataset.scene = sc.id;
					b.setAttribute("aria-label", sc.name);
					el("span", "stop-name", b, sc.name);
					this.dashes(b, sc);
				});
				const add = el("button", "stop-add", line);
				add.append(plusIcon(), "New scene");
				add.dataset.scene = "+";
				line.scrollLeft = left;
			}
		}
		// lit by the browser as rows come and go, so scrolling measures nothing
		const inset = parseFloat(this.root.style.getPropertyValue("--yw-inset")) || 0;
		const covered = !narrow ? 16 : this.root.dataset.foot === "between" ? inset : 76 + inset;
		this.lineIo = new IntersectionObserver((entries) => {
			for (const e of entries) {
				const row = e.target as HTMLElement;
				row.classList.toggle(K("seen"), e.isIntersecting);
				this.marks.get(row.dataset.beat || "")?.classList.toggle(K("lit"), e.isIntersecting);
			}
		}, { root: this.scroller, rootMargin: `-16px 0px -${covered}px 0px` });
		const drawn = new Set<string>();
		for (const row of Array.from(this.board.querySelectorAll<HTMLElement>(Q(".row")))) {
			drawn.add(row.dataset.beat || "");
			this.lineIo.observe(row);
		}
		this.marks.forEach((m, id) => { if (!drawn.has(id)) m.classList.remove(K("lit")); });
		this.markScene();
	}
	/** What the timeline shows: all scenes, or in a narrow view the one the reader is on. */
	private keyOfLine(now?: WScene): string {
		const { scenes } = this.state;
		if (now) return JSON.stringify([now.id, now.name, scenes.indexOf(now), scenes.length, this.shownBeats(now).map((b) => b.item.id)]);
		return JSON.stringify(scenes.map((sc) => [sc.id, sc.name, !!sc.collapsed, this.shownBeats(sc).map((b) => [b.item.id, this.shortName(b.item)])]));
	}
	/** Put the scenes' names on the timeline as it stands. */
	private nameLine(): void {
		const { line, state, narrow } = this;
		const stops = Array.from(line.querySelectorAll<HTMLElement>(Q(".stop")));
		if (line.hidden || !stops.length) return;
		const now = narrow ? this.sceneInView() ?? state.scenes[0] : undefined;
		for (const b of stops) {
			const sc = now ?? state.scenes.find((x) => x.id === b.dataset.scene);
			if (!sc) continue;
			b.setAttribute("aria-label", now ? this.nowLabel(now) : sc.name);
			b.querySelector(Q(".stop-name"))?.replaceChildren(sc.name);
		}
		this.lineKey = this.keyOfLine(now);
	}
	private nowLabel(now: WScene): string {
		const { scenes } = this.state;
		return `${now.name}, scene ${scenes.indexOf(now) + 1} of ${scenes.length}. Show all scenes`;
	}
	private dashes(parent: HTMLElement, sc: WScene): void {
		const d = el("span", "dashes", parent), beats = this.shownBeats(sc);
		parent.style.setProperty("--n", String(beats.length));
		for (const b of beats) {
			const m = el("i", "", d);
			m.dataset.id = b.item.id;
			m.setAttribute("aria-label", this.shortName(b.item));
			this.marks.set(b.item.id, m);
		}
	}
	private markSoon(): void {
		this.lineRaf ||= requestAnimationFrame(() => {
			this.lineRaf = 0;
			this.markScene();
		});
	}
	/** Show which scene the reader is on. */
	private markScene(): void {
		const { line, state } = this;
		if (line.hidden) return;
		const sc = this.sceneInView();
		if (this.narrow) {
			const now = sc ?? state.scenes[0], at = state.scenes.indexOf(now);
			const key = this.keyOfLine(now);
			if (key === this.lineKey) return;
			this.lineKey = key;
			this.marks.clear();
			line.replaceChildren();
			const b = el("button", "stop", line);
			b.dataset.scene = "";
			b.setAttribute("aria-label", this.nowLabel(now));
			b.setAttribute("aria-haspopup", "menu");
			const top = el("span", "stop-top", b);
			el("span", "stop-name", top, now.name);
			const n = el("span", "stop-n", top, String(at + 1));
			el("span", "stop-of", n);
			n.append(String(state.scenes.length));
			this.dashes(b, now);
			// what is on screen of it already (the observer only reports changes)
			this.board.querySelectorAll<HTMLElement>(Q(".row.seen")).forEach((r) => this.marks.get(r.dataset.beat || "")?.classList.add(K("lit")));
			return;
		}
		for (const b of Array.from(line.querySelectorAll<HTMLElement>(Q(".stop")))) {
			const on = b.dataset.scene === sc?.id;
			if (on === (b.getAttribute("aria-current") === "true")) continue;
			if (!on) b.removeAttribute("aria-current");
			else {
				b.setAttribute("aria-current", "true");
				if (line.scrollWidth <= line.clientWidth) continue;
				const r = b.getBoundingClientRect(), l = line.getBoundingClientRect();
				if (r.left < l.left + 40 || r.right > l.right - 40) line.scrollTo({ left: line.scrollLeft + r.left + r.width / 2 - l.left - l.width / 2, behavior: this.reduced ? "auto" : "smooth" });
			}
		}
		this.lineEdges();
	}
	/** A timeline longer than the view fades at the ends it goes on past. */
	private lineEdges(): void {
		const l = this.line;
		l.classList.toggle(K("more-start"), !this.narrow && l.scrollLeft > 2);
		l.classList.toggle(K("more"), !this.narrow && l.scrollLeft + l.clientWidth < l.scrollWidth - 2);
	}
	private onLineClick(e: MouseEvent): void {
		const t = e.target as HTMLElement, id = t.closest<HTMLElement>(Q(".stop, .stop-add"))?.dataset.scene;
		if (id === undefined || this.busy) return;
		if (id === "+") return this.addScene();
		if (id === "") return this.lineList ? this.closeLineList() : this.openLineList();
		const note = t.closest<HTMLElement>("i")?.dataset.id;
		if (note) this.goTo(note);
		else this.goToScene(id);
	}
	/** Narrow view: every scene in a list above the timeline. */
	private openLineList(): void {
		const box = (this.lineList = el("div", "line-list", this.wrap));
		box.setAttribute("role", "menu");
		const now = this.sceneInView();
		for (const sc of this.state.scenes) {
			const b = el("button", "line-row", box);
			b.setAttribute("role", "menuitem");
			el("span", "stop-name", b, sc.name);
			el("span", "stop-n", b, String(this.shownBeats(sc).length));
			b.addEventListener("click", () => {
				this.closeLineList();
				this.goToScene(sc.id);
			});
			if (sc === now) {
				b.setAttribute("aria-current", "true");
				requestAnimationFrame(() => (box.scrollTop = b.offsetTop - box.clientHeight / 2));
			}
		}
		const add = el("button", "line-row line-new", box, "New scene");
		add.setAttribute("role", "menuitem");
		add.prepend(plusIcon());
		add.addEventListener("click", () => {
			this.closeLineList();
			this.addScene();
		});
	}
	private closeLineList(): void {
		this.lineList?.remove();
		this.lineList = null;
	}
	/** Take the view to a scene, opening it if it is folded. */
	private goToScene(id: string, open = true): void {
		const sc = this.state.scenes.find((x) => x.id === id);
		if (!sc) return;
		if (open && sc.collapsed) {
			sc.collapsed = undefined;
			this.render(false);
			this.host.save(this.state);
		}
		const e = this.sceneEl(id);
		if (!e) return;
		if (open) this.wentTo = id;
		const top = this.scroller.scrollTop + e.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top - 10;
		this.scroller.scrollTo({ top, behavior: this.reduced ? "auto" : "smooth" });
		this.markScene();
	}
	private addScene(): void {
		let n = this.state.scenes.length + 1;
		while (this.state.scenes.some((s) => s.name === "Scene " + n)) n++;
		const sc = newScene("Scene " + n);
		this.commit(() => this.state.scenes.push(sc));
		this.goToScene(sc.id);
	}
	/** The scene in the timeline at this point of the view, if any. */
	private lineAt(x: number, y: number): number | null {
		if (this.narrow || this.line.hidden) return null;
		const r = this.line.getBoundingClientRect();
		if (y < r.top || y > r.bottom || x < r.left || x > r.right) return null;
		let best: number | null = null, bd = Infinity;
		this.line.querySelectorAll<HTMLElement>(Q(".stop")).forEach((b, i) => {
			const c = b.getBoundingClientRect(), d = x < c.left ? c.left - x : x > c.right ? x - c.right : 0;
			if (d < bd) (bd = d), (best = i);
		});
		return best;
	}

	/** "Sorted 34/52" beside the weave's name: how many of its notes have a place on a thread or in a lane.
	 * Notes still in the basket or a loose strip are not sorted yet; a hidden note is done with, so it counts as sorted. */
	private syncSorted(): void {
		let all = 0, done = 0;
		const tally = (items: WItem[], placed: boolean) => {
			for (const it of items) {
				if (this.gone.has(it.id)) continue;
				all++;
				if (placed || it.hidden) done++;
			}
		};
		tally(this.state.basket, false);
		for (const sc of this.state.scenes) {
			tally(sc.loose, false);
			for (const b of sc.beats) {
				tally([b.item], true);
				for (const side of Object.values(b.sides)) tally(side, true);
			}
		}
		const s = this.sortedEl;
		s.hidden = !all;
		s.textContent = `Sorted ${done}/${all}`;
		s.classList.toggle(K("all"), all > 0 && done === all);
		s.title = `${done} of ${all} notes are on a thread or in a lane. Notes in the basket or a loose strip are not sorted yet; hidden notes count as sorted.`;
	}

	/** "Keep the thread centred": with more lanes on one side, the thread sits off to the other. The board moves
	 * sideways, as far as its free margin allows, until the thread is in the middle of the view. Nothing gets
	 * narrower, and on a full-width board (a phone) nothing moves.
	 * An empty lane is only a strip, so the thread of its scene is wider and sits elsewhere than in the scenes
	 * where the lane is full. There the strip gets back as much room as it takes to bring the thread to the middle.
	 * Everything is worked out from the width of the scenes: the columns themselves may still be moving. */
	private centre(): void {
		const { board, scroller, midCol: mid, filled } = this;
		const looms = Array.from(board.querySelectorAll<HTMLElement>(Q(".loom")));
		if (!this.host.ui.centerThread) {
			board.style.left = "";
			for (const l of looms) this.airLanes(l, 0, 0);
			return;
		}
		this.centreRo ??= new ResizeObserver(() => {
			if (!scroller.clientWidth) return;
			// the view got another size, or its tab was opened: nothing to slide through
			this.root.classList.add(K("is-drawing"));
			this.centre();
			board.getBoundingClientRect();
			this.root.classList.remove(K("is-drawing"));
		});
		this.centreRo.observe(scroller);
		if (!scroller.clientWidth) return; // in a background tab: keep everything as it was, the observer looks again when it shows
		const grid = looms[0]?.querySelector<HTMLElement>(Q(".lanes"));
		if (!grid) return; // every scene folded: keep the place it had
		const cur = parseFloat(board.style.left) || 0;
		const s = scroller.getBoundingClientRect(), g = grid.getBoundingClientRect(), cs = getComputedStyle(scroller);
		const gs = getComputedStyle(grid), gap = parseFloat(gs.columnGap) || 0;
		const fr = parseFloat(gs.getPropertyValue("--thread-fr")) || 1.4; // the thread's share of the width, to 1 for a side lane
		const inner = scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		const room = Math.max(0, (inner - board.offsetWidth) / 2);
		// the middle of the thread in a scene with these lanes open, from the scene's left, and how much of it is left of that
		const at = (open: boolean[]) => {
			const n = (from: number, to: number) => open.slice(from, to).filter(Boolean).length;
			const l = n(0, mid), r = n(mid + 1, open.length), all = l + r + fr, share = (l + fr / 2) / all;
			const free = g.width - gap * (open.length - 1) - STRIP * (open.length - 1 - l - r);
			return { x: free * share + STRIP * (mid - l) + gap * mid, share };
		};
		const middle = s.left + scroller.clientLeft + scroller.clientWidth / 2 - (g.left - cur);
		const to = Math.round(Math.max(-room, Math.min(room, middle - at(filled).x)));
		if (to !== cur) board.style.left = to ? to + "px" : "";
		for (const loom of looms) {
			const heads = Array.from(loom.querySelectorAll<HTMLElement>(Q(".lane-head")));
			const { x, share } = at(heads.map((h) => !h.dataset.empty));
			const off = middle - to - x;
			// (a phone's thread needs the width more than the middle)
			if (this.narrow || Math.abs(off) <= STRIP) this.airLanes(loom, 0, 0);
			else if (off > 0) this.airLanes(loom, off / (1 - share), 0);
			else this.airLanes(loom, 0, -off / share);
		}
	}
	/** Give a scene's empty lanes this much more room, left and right of the thread. With enough of it a lane is drawn like a full one. */
	private airLanes(loom: HTMLElement, left: number, right: number): void {
		const heads = Array.from(loom.querySelectorAll<HTMLElement>(Q(".lane-head")));
		const { midCol: mid, filled } = this;
		let moved = false;
		for (const [from, to, more] of [[0, mid, left], [mid + 1, heads.length, right]]) {
			const side = heads.map((_, i) => i).slice(from, to).filter((i) => heads[i].dataset.empty);
			// a lane that is empty in every scene stays a strip where another can take the room
			const used = side.filter((i) => filled[i]), take = used.length ? used : side;
			for (const i of side) {
				const h = heads[i], w = more && take.includes(i) ? String(Math.round(STRIP + more / take.length)) : "";
				if ((h.dataset.room ?? "") === w) continue;
				moved = true;
				if (w) h.dataset.room = w;
				else delete h.dataset.room;
				const thin = Number(w) < 84;
				h.classList.toggle(K("thin"), thin);
				loom.querySelectorAll(Q(".row")).forEach((r) => r.children[i]?.classList.toggle(K("thin"), thin));
			}
		}
		if (moved) this.setCols(loom, this.colsOf(loom, -1));
	}

	/** In skins where a note stretches to the height of its row (Snap), a thread note beside taller side
	 * notes, or a side note beside a taller thread note, shows as many lines of its text as the extra
	 * height holds, instead of three lines and a blank. Only rows with side notes are watched, and a
	 * ResizeObserver reads card sizes after layout, so nothing is measured while the board is being built. */
	private fillStretched(rows: HTMLElement[]): void {
		this.fill?.disconnect();
		this.filling.clear();
		if ((!["snap", "default"].includes(this.root.dataset.skin ?? "") && this.root.dataset.form !== "snap") || this.density !== "peek" || !rows.length) return;
		this.fill ??= new ResizeObserver((entries) => {
			let lh = 0;
			for (const e of entries) {
				const c = e.target as HTMLElement, b = c.querySelector<HTMLElement>(Q(".b"));
				if (!b || !c.isConnected || c.classList.contains(K("is-open"))) continue;
				if (!c.classList.contains(K("fills"))) {
					// all of it already shows: nothing more to give
					if (b.scrollHeight <= b.clientHeight + 1) continue;
					c.classList.add(K("fills"));
				}
				lh ||= parseFloat(getComputedStyle(b).lineHeight) || 17.75;
				// the room under the title, down to the card's bottom padding
				const room = e.contentRect.height + e.contentRect.top - b.offsetTop;
				const n = String(Math.max(3, Math.floor((room + 1) / lh)));
				if (b.style.getPropertyValue("--yw-lines") !== n) b.style.setProperty("--yw-lines", n);
			}
		});
		for (const r of rows) {
			for (const cell of Array.from(r.children)) {
				const card = cell.classList.contains(K("mid")) ? cell.firstElementChild : cell.lastElementChild;
				if (!card) continue;
				this.fill.observe(card);
				this.filling.add(card);
			}
		}
	}

	private keyed(): HTMLElement[] {
		const sel = Q(".card[data-id], [data-key]");
		return [...Array.from(this.board.querySelectorAll<HTMLElement>(sel)), ...Array.from(this.shelf.querySelectorAll<HTMLElement>(sel))];
	}
	private rects(): Map<string, DOMRect> {
		const m = new Map<string, DOMRect>();
		this.keyed().forEach((e) => m.set(e.dataset.id || e.dataset.key || "", e.getBoundingClientRect()));
		return m;
	}
	/** Slide everything that moved from where it was to where it is now. All the places are read first and
	 * the slides set after, so the page is laid out once however many notes there are. */
	private flip(before: Map<string, DOMRect>, ms = 190): void {
		const els = this.keyed();
		const view = this.root.getBoundingClientRect();
		const delta = new Map<HTMLElement, [number, number]>();
		for (const e of els) {
			const a = before.get(e.dataset.id || e.dataset.key || "");
			if (!a) continue;
			const b = e.getBoundingClientRect();
			// nothing to see: it starts and ends outside the weave
			if ((a.bottom < view.top - 80 || a.top > view.bottom + 80) && (b.bottom < view.top - 80 || b.top > view.bottom + 80)) continue;
			delta.set(e, [a.left - b.left, a.top - b.top]);
		}
		const moved: HTMLElement[] = [];
		// notes on the way reach past the edge of their scene: no scrollbar for that, it would change every height
		this.root.classList.add(K("is-sliding"));
		window.clearTimeout(this.sliding);
		this.sliding = window.setTimeout(() => this.root.classList.remove(K("is-sliding")), ms + 70);
		delta.forEach(([dx, dy], e) => {
			// a note inside a scene or basket that slides is carried along by it
			const zone = e.dataset.key ? null : e.closest<HTMLElement>("[data-key]");
			const z = zone ? delta.get(zone) : null;
			if (z) { dx -= z[0]; dy -= z[1]; }
			if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
			e.style.transition = "none";
			e.style.transform = `translate(${dx}px,${dy}px)`;
			moved.push(e);
		});
		if (!moved.length) return;
		this.board.getBoundingClientRect(); // commit the start positions
		requestAnimationFrame(() =>
			moved.forEach((e) => {
				e.style.transition = `transform ${ms}ms cubic-bezier(.2,.9,.25,1)`;
				e.style.transform = "";
			}),
		);
		// Don't leave the slide switched on: a note picked up with it would fly in from the corner of the view.
		window.setTimeout(() => moved.forEach((e) => e.style.transform || (e.style.transition = "")), ms + 70);
	}

	// ---------- moves ----------

	private payloadIds(s: WeaveModel, id: string): string[] {
		for (const sc of s.scenes) for (const b of sc.beats) if (b.item.id === id) return [id, ...this.sideItems(s, b).map((i) => i.id)];
		return [id];
	}
	private take(s: WeaveModel, id: string): WBeat | null {
		const pull = (arr: WItem[]) => {
			const i = arr.findIndex((x) => x.id === id);
			return i < 0 ? null : arr.splice(i, 1)[0];
		};
		let it = pull(s.basket);
		if (it) return { item: it, sides: {} };
		for (const sc of s.scenes) {
			if ((it = pull(sc.loose))) return { item: it, sides: {} };
			for (let i = 0; i < sc.beats.length; i++) {
				const b = sc.beats[i];
				if (b.item.id === id) return sc.beats.splice(i, 1)[0];
				for (const k of Object.keys(b.sides)) if ((it = pull(b.sides[k]))) return { item: it, sides: {} };
			}
		}
		return null;
	}
	private applyMove(base: WeaveModel, id: string, t: Target): WeaveModel {
		const s = clone(base);
		const p = this.take(s, id);
		if (!p) return s;
		const flat = [p.item, ...this.sideItems(s, p)];
		// the target counts only the notes on the board; hidden ones in between keep their places
		const v = (x: WItem) => this.shown(x), vb = (b: WBeat) => this.shown(b.item);
		if (t.type === "basket") s.basket.splice(at(s.basket, t.index, v), 0, ...flat);
		else if (t.type === "loose") s.scenes[t.scene].loose.splice(at(s.scenes[t.scene].loose, t.index, v), 0, ...flat);
		else if (t.type === "chain") s.scenes[t.scene].beats.splice(at(s.scenes[t.scene].beats, t.index, vb), 0, p);
		else {
			const sc = s.scenes[t.scene];
			const b = sc.beats[at(sc.beats, t.beat, vb)];
			if (b) {
				const arr = (b.sides[t.lane] = b.sides[t.lane] ?? []);
				arr.splice(at(arr, t.index, v), 0, ...flat);
			} else sc.beats.push(p);
		}
		return s;
	}

	// ---------- hit testing: where would this note snap? ----------

	private flowIndex(trayEl: Element, x: number, y: number): number {
		let i = 0;
		const column = !!trayEl.closest(Q(".shelf.right")); // one note to a line
		trayEl.querySelectorAll(Q(".card:not(.is-carried)")).forEach((c) => {
			const r = c.getBoundingClientRect();
			if (column) return void (y > r.top + r.height / 2 && i++);
			if (y > r.bottom || (y >= r.top && x > r.left + r.width / 2)) i++;
		});
		return i;
	}
	/** Whether this point counts as the basket, wherever that is drawn. */
	private overBasket(x: number, y: number): boolean {
		const at = this.basketAt;
		const e = this.shelf.isConnected ? this.shelf : at === "sheet" ? this.basketBtn : this.board.querySelector(Q(".basket"));
		if (!e) return false;
		const r = e.getBoundingClientRect();
		if (e === this.basketBtn) return x > r.left - 10 && x < r.right + 10 && y > r.top - 10 && y < r.bottom + 10;
		if (at === "right") return x > r.left - 4;
		return at === "bottom" || at === "sheet" ? y > r.top - 4 : y < r.bottom + 4;
	}
	private hit(x: number, y: number): Target {
		const drag = this.drag as Drag;
		const FREE = Q(".card:not(.is-carried)");
		// a scene in the timeline: the end of its thread
		const stop = this.lineAt(x, y);
		if (stop !== null) return { type: "chain", scene: stop, index: this.shownBeats(drag.base.scenes[stop]).filter((b) => b.item.id !== drag.id).length };
		if (this.overBasket(x, y)) {
			const tr = (this.shelf.isConnected ? this.shelf : this.board).querySelector(Q(".basket .tray"));
			return { type: "basket", index: tr ? this.flowIndex(tr, x, y) : drag.base.basket.filter((i) => !drag.ids.has(i.id)).length };
		}
		let best: HTMLElement | null = null, bd = Infinity;
		this.board.querySelectorAll<HTMLElement>(Q(".scene")).forEach((s) => {
			const r = s.getBoundingClientRect();
			const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
			if (d < bd) { bd = d; best = s; }
		});
		if (!best) return { type: "basket", index: 0 };
		const sceneEl = best as HTMLElement;
		const si = Number(sceneEl.dataset.si), base = drag.base.scenes[si];
		const rowsEl = sceneEl.querySelector(Q(".rows"));
		if (!rowsEl) return { type: "chain", scene: si, index: base.beats.filter((b) => b.item.id !== drag.id).length };
		const loose = sceneEl.querySelector(Q(".loose")) as HTMLElement;
		const lr = loose.getBoundingClientRect();
		if (y >= lr.top - 4 && y <= lr.bottom + 4) {
			const tr = loose.querySelector(Q(".tray"));
			return { type: "loose", scene: si, index: tr ? this.flowIndex(tr, x, y) : base.loose.filter((i) => !drag.ids.has(i.id)).length };
		}
		const rows = Array.from(rowsEl.querySelectorAll<HTMLElement>(Q(".row:not(.is-drag)")));
		if (!rows.length) return { type: "chain", scene: si, index: 0 };
		// which lane is the pointer over?
		let lane = "thread", ld = Infinity;
		for (const c of Array.from(rows[0].children) as HTMLElement[]) {
			const r = c.getBoundingClientRect();
			const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
			if (d < ld) { ld = d; lane = c.dataset.lane || "thread"; }
		}
		if (lane === "thread") {
			let i = 0;
			rows.forEach((r) => { const b = r.getBoundingClientRect(); if (y > b.top + b.height / 2) i++; });
			return { type: "chain", scene: si, index: i };
		}
		let bi = 0, d0 = Infinity;
		rows.forEach((r, i) => {
			const b = r.getBoundingClientRect();
			const d = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
			if (d < d0) { d0 = d; bi = i; }
		});
		let i = 0;
		rows[bi].querySelector(`[data-lane="${lane}"]`)?.querySelectorAll(FREE).forEach((c) => { const b = c.getBoundingClientRect(); if (y > b.top + b.height / 2) i++; });
		return { type: "side", scene: si, beat: bi, lane, index: i };
	}

	// ---------- dragging ----------
	// The picked-up card itself becomes the floating one and stays in the page for the whole drag,
	// so the finger that pressed it keeps sending its moves to us.

	private startDrag(p: Press): void {
		const g = p.card;
		if (!g.isConnected || this.drag) return;
		this.unlight();
		const r = g.getBoundingClientRect(), cs = getComputedStyle(g);
		const ids = this.payloadIds(this.state, p.id);
		for (const k of ["backgroundColor", "backgroundImage", "borderColor", "padding", "color"] as const) g.style[k] = cs[k];
		g.style.width = r.width + "px";
		g.style.transition = "none"; // it may still carry the slide from a re-layout (see flip)
		g.classList.remove(K("is-pressing"), K("is-open"));
		g.classList.add(K("ghost"));
		if (ids.length > 1) el("span", "more", g, "+" + (ids.length - 1));
		this.root.appendChild(g);
		const oy = Math.min(p.y - r.top, Math.max(12, g.offsetHeight - 14)); // held far down a long note, which is short while carried
		if (!p.touch && p.pid !== undefined) try { g.setPointerCapture(p.pid); } catch { /* pointer already gone */ }
		this.drag = { id: p.id, ids: new Set(ids), base: clone(this.state), key: null, t: null, ghost: g, ox: p.x - r.left, oy, x: p.x, y: p.y, sx: p.x, sy: p.y, armed: false, cool: 0, moved: false, seam: null, home: true, dirty: true, baseKey: "" };
		this.root.classList.add(K("is-dragging"));
		if (this.host.ui.carry === "seam") {
			this.drag.baseKey = JSON.stringify(this.state);
			this.drag.seam = el("div", "seam", this.root);
			this.root.classList.add(K("is-seam"));
		}
		if (p.touch && navigator.vibrate) navigator.vibrate(10);
		this.placeGhost();
		this.render(false);
		this.autoScroll();
	}
	/** The ghost is positioned inside the weave's own box: Obsidian's panes clip and offset "fixed" children. */
	private placeGhost(): void {
		const d = this.drag as Drag, o = this.root.getBoundingClientRect();
		d.ghost.style.transform = `translate(${d.x - d.ox - o.left}px,${d.y - d.oy - o.top}px) scale(1.03)`;
	}
	private moveTo(x: number, y: number): void {
		const d = this.drag as Drag;
		d.x = x;
		d.y = y;
		this.placeGhost();
		// with a seam, the landing place is worked out once per frame (in autoScroll's loop), not per event
		if (d.seam) d.dirty = true;
		else this.retarget();
	}
	private retarget(): void {
		const d = this.drag;
		if (d?.seam) return this.reseam();
		if (!d || performance.now() < d.cool) return;
		const t = this.hit(d.x, d.y);
		const key = JSON.stringify(t);
		if (key === d.key) return;
		d.key = key;
		d.t = t;
		d.moved = true;
		d.cool = performance.now() + 140;
		this.state = this.applyMove(d.base, d.id, t);
		this.render(true);
	}
	// ---------- seam carry ----------
	// Nothing on the board moves while a note is in the air. The place it came from stays open as a hollow, and
	// a line of light glides to wherever it would land; the notes rearrange once, when it is let go.

	private reseam(): void {
		const d = this.drag as Drag;
		d.dirty = false;
		const t = this.hit(d.x, d.y);
		const key = JSON.stringify(t);
		if (key !== d.key) {
			d.key = key;
			d.t = t;
			d.moved = true;
			d.home = JSON.stringify(this.applyMove(d.base, d.id, t)) === d.baseKey;
			this.root.classList.toggle(K("is-home"), d.home);
			this.root.querySelectorAll(Q(".loose.is-target")).forEach((x) => x.classList.remove(K("is-target")));
			this.openLane(t);
		}
		this.overLine();
		this.placeSeam();
	}
	/** A note held over a scene in the timeline: that scene is marked, and after a moment the view goes to it, so
	 * the note can be put at an exact place in it. */
	private overLine(): void {
		const d = this.drag as Drag, si = this.lineAt(d.x, d.y);
		if (si === (this.dwell?.si ?? null)) return;
		this.dwell = si === null ? null : { si, since: performance.now(), done: false };
		this.line.querySelectorAll(Q(".stop")).forEach((b, i) => b.classList.toggle(K("is-target"), i === si));
	}

	/** Where the line of light goes for a landing place: across a seam of the thread or a side lane, upright
	 * between two loose notes, or as a soft outline around an empty place. Null when the place is not on the page. */
	private seamBox(t: Target): { x: number; y: number; w: number; h: number; kind: "h" | "v" | "box"; edge?: "start" | "end"; ra?: string[] } | null {
		const d = this.drag as Drag;
		const FREE = Q(".card:not(.is-carried)");
		const box = (e: Element | null | undefined) => {
			if (!e) return null;
			const r = e.getBoundingClientRect();
			return { x: r.left, y: r.top, w: r.width, h: r.height, kind: "box" as const };
		};
		// the outer edge of a note, with its corners, so the line can follow them
		const edge = (e: HTMLElement, at: "start" | "end") => {
			const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
			const ra = at === "start" ? [cs.borderTopLeftRadius, cs.borderTopRightRadius] : [cs.borderBottomLeftRadius, cs.borderBottomRightRadius];
			return { x: r.left, y: at === "start" ? r.top : r.bottom - 3, w: r.width, h: 3, kind: "h" as const, edge: at, ra };
		};
		if (t.type === "basket" || t.type === "loose") {
			const zone = t.type === "basket"
				? this.basketAt === "sheet" && !this.shelf.isConnected
					? this.basketBtn
					: (this.shelf.isConnected ? this.shelf : this.board).querySelector(Q(".basket"))
				: this.board.querySelector(`${Q(".scene")}[data-si="${t.scene}"] ${Q(".loose")}`);
			const tr = zone?.querySelector(Q(".tray"));
			if (!tr) return box(zone?.querySelector(Q(".basket-head, .loose-head")) ?? zone);
			const cards = Array.from(tr.querySelectorAll(FREE)).map((c) => c.getBoundingClientRect());
			if (!cards.length) return box(tr);
			const gap = 8, tb = tr.getBoundingClientRect();
			const i = Math.min(t.index, cards.length);
			if (tr.closest(Q(".shelf.right"))) {
				const y = i < cards.length ? cards[i].top - gap / 2 : cards[cards.length - 1].bottom + gap / 2;
				return { x: cards[0].left, y: Math.max(tb.top, Math.min(tb.bottom - 3, y - 1.5)), w: cards[0].width, h: 3, kind: "h" };
			}
			let c = cards[Math.min(i, cards.length - 1)], after = i >= cards.length;
			// the first note of a line: when the pointer is still on the line above, the place is at that line's end
			if (!after && i > 0 && cards[i - 1].top < c.top - 4 && d.y < c.top) { c = cards[i - 1]; after = true; }
			const x = Math.max(tb.left + 1, Math.min(tb.right - 4, after ? c.right + gap / 2 - 1.5 : c.left - gap / 2 - 1.5));
			return { x, y: c.top + 3, w: 3, h: c.height - 6, kind: "v" };
		}
		const scene = this.board.querySelector(`${Q(".scene")}[data-si="${t.scene}"]`);
		const rowsEl = scene?.querySelector(Q(".rows"));
		if (!rowsEl) return box(scene?.querySelector(Q(".zone-head")));
		const rows = Array.from(rowsEl.querySelectorAll<HTMLElement>(Q(".row:not(.is-drag)")));
		if (!rows.length) return box(rowsEl);
		if (t.type === "side" && rows[t.beat]) {
			const cell = rows[t.beat].querySelector(`[data-lane="${CSS.escape(t.lane)}"]`);
			if (!cell) return null;
			const cards = Array.from(cell.querySelectorAll(FREE)).map((c) => c.getBoundingClientRect());
			if (!cards.length) return box(cell);
			const r = cell.getBoundingClientRect();
			const els = Array.from(cell.querySelectorAll<HTMLElement>(FREE));
			// a lane's first or last place is an outer edge unless the row beyond carries a note in the same lane
			const filled = (row?: HTMLElement) => !!row?.querySelector(`[data-lane="${CSS.escape(t.lane)}"] ${FREE}`);
			if (t.index <= 0 && !filled(rows[t.beat - 1])) return edge(els[0], "start");
			if (t.index >= cards.length && !filled(rows[t.beat + 1])) return edge(els[els.length - 1], "end");
			return { x: r.left, y: (t.index < cards.length ? cards[t.index].top : cards[cards.length - 1].bottom) - 1.5, w: r.width, h: 3, kind: "h" };
		}
		const i = t.type === "chain" ? Math.min(t.index, rows.length) : rows.length;
		const cell = rows[Math.min(i, rows.length - 1)].querySelector(Q(".cell.mid")) as HTMLElement;
		const m = cell.getBoundingClientRect();
		// before the first note and after the last there is no seam between two notes: the line runs along the note's own edge
		const own = Array.from(cell.querySelectorAll<HTMLElement>(FREE));
		if (i <= 0 && own.length) return edge(own[0], "start");
		if (i >= rows.length && own.length) return edge(own[own.length - 1], "end");
		return { x: m.left, y: (i < rows.length ? m.top : m.bottom) - 1.5, w: m.width, h: 3, kind: "h" };
	}
	private placeSeam(): void {
		const d = this.drag as Drag, s = d.seam as HTMLElement;
		let b = d.t && !d.home ? this.seamBox(d.t) : null;
		if (b && d.t?.type !== "basket") {
			// not over the edge of what can be seen
			const v = this.scroller.getBoundingClientRect();
			if (b.y + b.h < v.top + 2 || b.y > v.bottom - 2) b = null;
		}
		if (d.t?.type === "loose" && !d.home) this.board.querySelector(`${Q(".scene")}[data-si="${d.t.scene}"] ${Q(".loose")}`)?.classList.add(K("is-target"));
		if (!b) return void s.classList.remove(K("on"));
		const o = this.root.getBoundingClientRect();
		const was = s.classList.contains(K("on")) && s.dataset.kind === b.kind;
		// it glides from one place to the next, but appears where it is needed rather than flying in
		s.style.transition = was && !this.reduced ? "" : "none";
		s.dataset.kind = b.kind;
		s.dataset.edge = b.edge ?? "";
		s.style.setProperty("--ea", b.ra?.[0] ?? "0px");
		s.style.setProperty("--eb", b.ra?.[1] ?? "0px");
		s.style.width = b.w + "px";
		s.style.height = b.h + "px";
		s.style.transform = `translate(${b.x - o.left}px,${b.y - o.top}px)`;
		s.classList.add(K("on"));
	}

	private autoScroll(): void {
		const d = this.drag ?? this.sdrag;
		if (!d) return;
		this.raf = requestAnimationFrame(() => this.autoScroll());
		// (an empty lane that is opening moves the place under the note for a few frames)
		if (this.drag?.seam && (this.drag.dirty || this.wide)) this.reseam();
		// a note picked up near the edge shouldn't start the page moving until it has travelled a bit
		if (!d.armed) return void (d.armed = Math.hypot(d.x - d.sx, d.y - d.sy) > 28);
		const r = this.scroller.getBoundingClientRect(), edge = 56;
		if (this.drag) {
			// over the timeline the page holds still, then goes to the scene the note is held over
			if (this.dwell) {
				if (!this.dwell.done && performance.now() - this.dwell.since > 550) {
					this.dwell.done = true;
					this.goToScene(this.state.scenes[this.dwell.si].id, false);
				}
				return;
			}
			// over a pinned basket too, but a basket column moves itself
			if (this.basketAt !== "off" && this.overBasket(d.x, d.y)) {
				const tr = this.basketAt === "right" ? this.shelf.querySelector<HTMLElement>(Q(".tray")) : null;
				if (!tr) return;
				const b = tr.getBoundingClientRect(), was = tr.scrollTop;
				if (d.y < b.top + 40) tr.scrollTop -= 8;
				else if (d.y > b.bottom - 40) tr.scrollTop += 8;
				if (tr.scrollTop !== was) this.retarget();
				return;
			}
		}
		let v = 0;
		// gentle at the rim of the edge zone, quick only deep inside it
		const ramp = (k: number) => Math.min(1, k) ** 2 * 18 + 1;
		if (d.y < r.top + edge) v = -ramp((r.top + edge - d.y) / edge);
		else if (d.y > r.bottom - edge) v = ramp((d.y - (r.bottom - edge)) / edge);
		if (v) {
			this.scroller.scrollTop += v;
			if (this.drag) this.retarget();
			else this.retargetScene();
		}
	}
	private endDrag(cancel: boolean): void {
		const d = this.drag;
		if (!d) return;
		cancelAnimationFrame(this.raf);
		const seam = !!d.seam;
		if (seam) {
			d.seam?.remove();
			this.root.classList.remove(K("is-seam"), K("is-home"));
			if (!cancel && d.t && !d.home) this.state = this.applyMove(d.base, d.id, d.t);
		}
		const did = !cancel && d.moved && JSON.stringify(this.state) !== JSON.stringify(d.base);
		if (cancel) this.state = d.base;
		else if (did) {
			const link = allItems(this.state).find((x) => x.id === d.id)?.link;
			const marked = link && !this.state.basket.some((x) => x.id === d.id) ? this.mark(link) : null;
			if (marked) {
				this.undoWith(d.base, async (m) => {
					this.host.save(m);
					await (await marked)?.undo();
				});
				void marked.then((r) => r?.failed === 0 || this.toast(`Moved “${this.nameOf(link!)}”, but couldn't write ${triagedKey(this.host.own?.id ?? "")} on it`));
			} else {
				this.undo.push(d.base);
				if (this.undo.length > 50) this.undo.shift();
			}
		}
		this.drag = null;
		this.wide = null;
		this.dwell = null;
		this.line.querySelectorAll(Q(".is-target")).forEach((b) => b.classList.remove(K("is-target")));
		this.root.classList.remove(K("is-dragging"));
		const sel = Q(".card") + `[data-id="${d.id}"]`;
		const find = () => this.board.querySelector<HTMLElement>(sel) ?? this.shelf.querySelector<HTMLElement>(sel);
		let dest: HTMLElement | null, r: DOMRect | null = null;
		if (seam && !this.reduced) {
			// the one rearrangement of the whole carry: the notes part for the one coming in, and the place it left closes
			const before = this.rects();
			before.delete(d.id);
			this.render(false);
			dest = find();
			r = dest?.getBoundingClientRect() ?? null; // its true place, read before the slides are set
			this.flip(before, 240);
		} else {
			this.render(cancel);
			dest = find();
		}
		if (did) this.host.save(this.state);
		if (!dest || this.reduced) return void d.ghost.remove();
		r ??= dest.getBoundingClientRect();
		const o = this.root.getBoundingClientRect();
		dest.style.visibility = "hidden";
		d.ghost.style.transition = "transform 170ms cubic-bezier(.2,.9,.25,1), width 170ms";
		d.ghost.style.width = r.width + "px";
		d.ghost.style.transform = `translate(${r.left - o.left}px,${r.top - o.top}px)`;
		window.setTimeout(() => {
			d.ghost.remove();
			dest.style.visibility = "";
		}, 180);
	}

	private clearPress(): void {
		if (!this.press) return;
		clearTimeout(this.press.timer);
		this.press.card.classList.remove(K("is-pressing"));
		this.press = null;
	}
	/** Open or close a note where it stands: only its own class changes, and the notes around it slide to
	 * their new places. (Building the whole board again for this is what could make the view jump.) */
	private toggleOpen(id: string): void {
		const open = !this.openSet.has(id);
		if (open) this.openSet.add(id);
		else this.openSet.delete(id);
		const c = this.cardEl(id);
		if (!c) return this.render(true);
		const before = this.reduced ? null : this.rects();
		c.classList.toggle(K("is-open"), open);
		if (open) this.headOpen(c);
		if (!open && this.scroller.contains(c) && !(this.whole && c.closest(Q(".cell")))) {
			// closed from somewhere down a long note: bring its top back into view rather than leave the reader lost
			const top = c.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
			if (top < 8) this.scroller.scrollTop += top - 12;
		}
		if (before) this.flip(before);
	}
	/** In Full an opened note has its Open note button at the right end of its first line, whose words make room
	 * for it. Down a long note, the button stays at the top of the view, in a strip with the note's name. */
	private headOpen(c: HTMLElement): void {
		if (!this.whole || !c.closest(Q(".cell")) || c.querySelector(Q(".head"))) return;
		const b = c.querySelector<HTMLElement>(Q(".open"));
		if (!b) return;
		const h = el("div", "head");
		const band = el("div", "band", h);
		el("span", "", band, c.querySelector(Q(".t"))?.textContent || (c.querySelector(Q(".b"))?.textContent ?? "").slice(0, 80));
		h.appendChild(b);
		c.prepend(h);
		const { paddingLeft, paddingRight } = getComputedStyle(c);
		h.style.setProperty("--pl", paddingLeft);
		h.style.setProperty("--pr", paddingRight);
		if (c.offsetWidth < 300) {
			// too narrow for words beside the title
			c.classList.add(K("is-slim"));
			b.setAttribute("aria-label", b.textContent || "");
			b.replaceChildren(lineIcon(OPEN));
		}
		c.closest(Q(".loom"))?.classList.toggle(K("fits"), !this.tooWide(c)); // the strip can only hold on to the view if the lanes don't scroll sideways
		this.holdHeads();
	}
	private tooWide(c: HTMLElement): boolean {
		const l = c.closest<HTMLElement>(Q(".loom"));
		return !!l && l.scrollWidth > l.clientWidth + 1;
	}
	/** Notes whose first line has gone past the top of the view show the strip. */
	private holdHeads(): void {
		if (!this.whole || !this.openSet.size) return;
		const top = this.scroller.getBoundingClientRect().top;
		this.board.querySelectorAll<HTMLElement>(Q(".head")).forEach((h) => {
			const c = h.parentElement as HTMLElement;
			const held = c.getBoundingClientRect().top < top - 6;
			if (held === c.classList.contains(K("is-held"))) return;
			if (held) {
				const clear = (v: string) => v === "transparent" || /[,/] ?0\)$/.test(v);
				let bg = getComputedStyle(c).backgroundColor;
				if (clear(bg)) bg = getComputedStyle(c.closest(Q(".cell")) as HTMLElement, "::before").backgroundColor;
				h.style.setProperty("--band", bg);
			}
			c.classList.toggle(K("is-held"), held);
		});
	}
	private pressable(e: Event): HTMLElement | null {
		const t = e.target as HTMLElement;
		const c = t.closest<HTMLElement>(Q(".card"));
		return c && !t.closest("button, input") ? c : null;
	}

	// Mouse and pen.
	private onPointerDown(e: PointerEvent): void {
		if (e.pointerType === "touch" || e.button !== 0 || this.drag || this.sdrag) return;
		const g = (e.target as HTMLElement).closest<HTMLElement>(Q(".scene-grip"));
		if (g) {
			const id = g.closest<HTMLElement>(Q(".scene"))?.dataset.key;
			if (id) this.spress = { id, x: e.clientX, y: e.clientY, grip: g };
			e.preventDefault(); // no text selection while dragging
			return;
		}
		const c = this.pressable(e);
		if (c) this.press = { id: c.dataset.id || "", pid: e.pointerId, x: e.clientX, y: e.clientY, touch: false, card: c, timer: 0 };
	}
	private onPointerMove(e: PointerEvent): void {
		if (e.pointerType === "touch") return;
		if (this.sdrag) return this.moveScene(e.clientX, e.clientY);
		if (this.spress) {
			const p = this.spress;
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) {
				this.spress = null;
				e.preventDefault();
				this.startSceneDrag(p.id, p.grip, p.x, p.y, false);
				this.moveScene(e.clientX, e.clientY);
			}
			return;
		}
		if (this.drag) this.moveTo(e.clientX, e.clientY);
		else if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 5) {
			const p = this.press;
			this.clearPress();
			this.startDrag(p);
		}
	}
	private onPointerUp(e: PointerEvent): void {
		if (e.pointerType === "touch") return;
		if (this.sdrag) return this.endSceneDrag(false);
		if (this.spress) return void (this.spress = null);
		if (this.drag) return this.endDrag(false);
		if (!this.press) return;
		const { id } = this.press;
		this.clearPress();
		this.toggleOpen(id);
	}

	// Fingers. The listeners sit on the pressed card itself: a touch keeps reporting to the element
	// it started on wherever that element goes, so the drag can't lose the finger mid-way.
	private onTouchStart(e: TouchEvent): void {
		if (this.drag || this.press || this.sdrag || e.touches.length > 1) return;
		const g = (e.target as HTMLElement).closest<HTMLElement>(Q(".scene-grip"));
		if (g) return this.onGripTouch(e, g);
		const c = this.pressable(e);
		if (!c) return;
		const t0 = e.changedTouches[0];
		const p: Press = { id: c.dataset.id || "", x: t0.clientX, y: t0.clientY, touch: true, card: c, timer: 0 };
		const mine = (ev: TouchEvent) => Array.from(ev.changedTouches).find((t) => t.identifier === t0.identifier);
		const move = (ev: TouchEvent) => {
			const t = mine(ev);
			if (!t) return;
			if (this.drag) {
				if (ev.cancelable) ev.preventDefault();
				this.moveTo(t.clientX, t.clientY);
			} else if (this.press === p && Math.hypot(t.clientX - p.x, t.clientY - p.y) > 8) this.clearPress(); // it's a scroll
		};
		const end = (ev: TouchEvent) => {
			if (!mine(ev)) return;
			c.removeEventListener("touchmove", move);
			c.removeEventListener("touchend", end);
			c.removeEventListener("touchcancel", end);
			if (this.drag) {
				if (ev.cancelable) ev.preventDefault();
				this.endDrag(false);
			} else if (this.press === p) {
				this.clearPress();
				if (ev.type === "touchend") {
					if (ev.cancelable) ev.preventDefault();
					this.toggleOpen(p.id);
				}
			}
		};
		c.addEventListener("touchmove", move, { passive: false });
		c.addEventListener("touchend", end);
		c.addEventListener("touchcancel", end);
		if ((e.target as HTMLElement).closest(Q(".grip"))) return void this.startDrag(p);
		this.press = p;
		c.classList.add(K("is-pressing"));
		p.timer = window.setTimeout(() => {
			if (this.press !== p) return;
			this.clearPress();
			this.startDrag(p);
		}, 230);
	}

	// ---------- moving scenes ----------
	// A scene is carried by the grip in its header. While it is in the air every scene folds to its
	// header, so a whole weave fits on screen and the order is easy to see; they open again on drop.

	/** A finger on a scene's grip: the scene lifts as soon as the finger moves (the grip never scrolls). */
	private onGripTouch(e: TouchEvent, g: HTMLElement): void {
		const id = g.closest<HTMLElement>(Q(".scene"))?.dataset.key;
		if (!id) return;
		const t0 = e.changedTouches[0];
		const mine = (ev: TouchEvent) => Array.from(ev.changedTouches).find((t) => t.identifier === t0.identifier);
		const move = (ev: TouchEvent) => {
			const t = mine(ev);
			if (!t) return;
			if (ev.cancelable) ev.preventDefault();
			if (this.sdrag) this.moveScene(t.clientX, t.clientY);
			else if (Math.hypot(t.clientX - t0.clientX, t.clientY - t0.clientY) > 4 && !this.drag) {
				this.startSceneDrag(id, g, t0.clientX, t0.clientY, true);
				this.moveScene(t.clientX, t.clientY);
			}
		};
		const end = (ev: TouchEvent) => {
			if (!mine(ev)) return;
			g.removeEventListener("touchmove", move);
			g.removeEventListener("touchend", end);
			g.removeEventListener("touchcancel", end);
			if (this.sdrag) {
				if (ev.cancelable) ev.preventDefault();
				this.endSceneDrag(false);
			}
		};
		g.addEventListener("touchmove", move, { passive: false });
		g.addEventListener("touchend", end);
		g.addEventListener("touchcancel", end);
	}

	private sceneEl(id: string): HTMLElement | null {
		return this.board.querySelector<HTMLElement>(Q(".scene") + `[data-key="${id}"]`);
	}

	private startSceneDrag(id: string, grip: HTMLElement, x: number, y: number, touch: boolean): void {
		const head = grip.closest<HTMLElement>(Q(".zone-head"));
		const sec = grip.closest<HTMLElement>(Q(".scene"));
		const si = this.state.scenes.findIndex((s) => s.id === id);
		if (!head || !sec || si < 0 || this.sdrag || this.drag) return;
		(document.activeElement as HTMLElement | null)?.blur?.();
		const r = head.getBoundingClientRect();
		// The header itself becomes the floating piece, so the finger on its grip keeps reporting to us.
		head.style.width = r.width + "px";
		head.style.backgroundColor = getComputedStyle(sec).backgroundColor;
		head.classList.add(K("ghost"), K("scene-ghost"));
		this.root.appendChild(head);
		this.sdrag = { id, base: clone(this.state), ghost: head, left: r.left, oy: y - r.top, x, y, sx: x, sy: y, armed: false, key: si, cool: 0, touch };
		this.root.classList.add(K("is-dragging"), K("is-scene-drag"));
		if (touch && navigator.vibrate) navigator.vibrate(10);
		this.render(false);
		// everything folded: bring the scene's slot back under the finger
		const slot = this.sceneEl(id);
		if (slot) this.scroller.scrollTop += slot.getBoundingClientRect().top - r.top;
		this.placeSceneGhost();
		this.autoScroll();
	}
	private placeSceneGhost(): void {
		const d = this.sdrag as SceneDrag, o = this.root.getBoundingClientRect();
		d.ghost.style.transform = `translate(${d.left - o.left}px,${d.y - d.oy - o.top}px)`;
	}
	private moveScene(x: number, y: number): void {
		const d = this.sdrag;
		if (!d) return;
		d.x = x;
		d.y = y;
		this.placeSceneGhost();
		this.retargetScene();
	}
	/** Scene order with the carried scene put at index i among the others. */
	private orderWith(base: WeaveModel, id: string, i: number): WeaveModel {
		const s = clone(base);
		const at = s.scenes.findIndex((x) => x.id === id);
		const [sc] = s.scenes.splice(at, 1);
		s.scenes.splice(i, 0, sc);
		return s;
	}
	private retargetScene(): void {
		const d = this.sdrag;
		if (!d || performance.now() < d.cool) return;
		let i = 0;
		this.board.querySelectorAll<HTMLElement>(Q(".scene:not(.is-slot)")).forEach((s) => {
			const r = s.getBoundingClientRect();
			if (d.y > r.top + r.height / 2) i++;
		});
		if (i === d.key) return;
		d.key = i;
		d.cool = performance.now() + 120;
		this.state = this.orderWith(d.base, d.id, i);
		this.render(true);
	}
	private endSceneDrag(cancel: boolean): void {
		const d = this.sdrag;
		if (!d) return;
		cancelAnimationFrame(this.raf);
		const order = (m: WeaveModel) => m.scenes.map((s) => s.id).join();
		const did = !cancel && order(this.state) !== order(d.base);
		if (cancel || !did) this.state = d.base;
		else {
			this.undo.push(d.base);
			if (this.undo.length > 50) this.undo.shift();
		}
		this.sdrag = null;
		this.root.classList.remove(K("is-dragging"), K("is-scene-drag"));
		const o = this.root.getBoundingClientRect();
		const top = d.y - d.oy;
		this.render(false);
		if (did) this.host.save(this.state);
		const dest = this.sceneEl(d.id)?.querySelector<HTMLElement>(Q(".zone-head"));
		if (!dest) return void d.ghost.remove();
		// scenes open again: keep the dropped one where it was let go
		this.scroller.scrollTop += dest.getBoundingClientRect().top - top;
		if (this.reduced) return void d.ghost.remove();
		const r = dest.getBoundingClientRect();
		dest.style.visibility = "hidden";
		d.ghost.style.transition = "transform 170ms cubic-bezier(.2,.9,.25,1)";
		d.ghost.style.transform = `translate(${r.left - o.left}px,${r.top - o.top}px)`;
		window.setTimeout(() => {
			d.ghost.remove();
			dest.style.visibility = "";
		}, 180);
	}
	/** Keyboard: arrow up or down on a focused grip moves its scene one place. */
	private onGripKey(e: KeyboardEvent): void {
		const g = (e.target as HTMLElement).closest?.(Q(".scene-grip"));
		if (!g || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
		const id = g.closest<HTMLElement>(Q(".scene"))?.dataset.key;
		const at = this.state.scenes.findIndex((s) => s.id === id);
		const to = at + (e.key === "ArrowUp" ? -1 : 1);
		if (!id || at < 0 || to < 0 || to >= this.state.scenes.length) return;
		e.preventDefault();
		this.commit(() => (this.state = this.orderWith(this.state, id, to)));
		this.sceneEl(id)?.querySelector<HTMLElement>(Q(".scene-grip"))?.focus();
	}

	// ---------- finding a note ----------
	// A field opens over the top bar. Titles match at once; what notes say is read in the background on
	// first use. Picking a result opens whatever hides the note (a folded scene, a closed loose strip or
	// basket, hidden side lanes), scrolls it into the middle of the view and lights it up, ready to move.

	/** Open the search field (also from Obsidian's command or Ctrl/Cmd+F). */
	openFind(): void {
		if (!this.findBox) this.buildFind();
		const box = this.findBox as HTMLElement;
		const was = this.findOpen;
		this.findOpen = true;
		box.hidden = false;
		box.classList.remove(K("is-closing"));
		if (!was) this.slideFind(true);
		this.findBtn.setAttribute("aria-expanded", "true");
		this.findInput.focus();
		this.findInput.select();
		this.runFind();
		void this.loadHay();
	}

	private closeFind(refocus: boolean): void {
		const box = this.findBox;
		if (!box || !this.findOpen) return;
		this.findOpen = false;
		box.classList.add(K("is-closing"));
		this.slideFind(false);
		this.findBtn.setAttribute("aria-expanded", "false");
		if (refocus) this.findBtn.focus();
	}

	/** The search button grows into the field, from its own place to the middle of the bar, and goes back the same way. */
	private slideFind(open: boolean): void {
		const box = this.findBox as HTMLElement, field = box.firstElementChild as HTMLElement;
		// where it is now, if it is still on its way
		const now = this.findMove ? field.getBoundingClientRect() : null;
		this.findMove?.cancel();
		this.findMove = null;
		const end = () => void (box.hidden = !this.findOpen);
		if (this.reduced) return end();
		const f = field.getBoundingClientRect(), b = this.findBtn.getBoundingClientRect();
		const at = (r: DOMRect) => ({ maxWidth: r.width + "px", transform: `translateX(${r.left + r.width / 2 - f.left - f.width / 2}px)` });
		const from = now ?? (open ? b : f), to = open ? f : b;
		const move = (this.findMove = field.animate([at(from), at(to)], { duration: open ? 300 : 200, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "both" }));
		move.onfinish = () => {
			if (this.findMove !== move) return;
			end(); // before the field is let go, so that it isn't seen in the middle again
			this.findMove = null;
			move.cancel();
		};
	}

	private buildFind(): void {
		const bar = this.root.querySelector<HTMLElement>(Q(".bar")) as HTMLElement;
		const box = (this.findBox = el("div", "find", bar));
		box.hidden = true;
		const field = el("div", "find-field", box);
		el("span", "find-icon", field).append(findIcon());
		const input = (this.findInput = el("input", "find-input", field));
		input.type = "search";
		input.placeholder = "Find a note in this weave";
		input.setAttribute("aria-label", "Find a note in this weave");
		input.setAttribute("role", "combobox");
		input.setAttribute("aria-autocomplete", "list");
		input.enterKeyHint = "go";
		this.findCount = el("span", "find-count", field);
		const x = el("button", "find-close", field, "Done");
		x.addEventListener("click", () => this.closeFind(true));
		const list = (this.findList = el("div", "find-list", box));
		list.id = "yw-find-list-" + Math.random().toString(36).slice(2, 8);
		list.setAttribute("role", "listbox");
		input.setAttribute("aria-controls", list.id);
		input.addEventListener("input", () => {
			this.findSel = 0;
			this.runFind();
		});
		input.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				this.closeFind(true);
			} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				if (!this.findHits.length) return;
				const n = Math.min(this.findHits.length, 60);
				this.findSel = (this.findSel + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
				this.markSel();
			} else if (e.key === "Enter") {
				e.preventDefault();
				const hit = this.findHits[this.findSel];
				if (hit) this.goTo(hit.id);
			}
		});
		// keep the field focused while a result is pressed
		list.addEventListener("pointerdown", (e) => e.preventDefault());
		list.addEventListener("click", (e) => {
			const row = (e.target as HTMLElement).closest<HTMLElement>(Q(".find-hit"));
			if (row?.dataset.id) this.goTo(row.dataset.id);
		});
	}

	/** Every note in the weave, in the order it reads from top to bottom. */
	private places(): Place[] {
		const s = this.state, ui = this.host.ui, out: Place[] = [];
		const add = (it: WItem, where: string, under = false) => {
			if (!this.gone.has(it.id)) out.push({ id: it.id, link: it.link, title: this.nameOf(it.link), where, hidden: !!it.hidden || under });
		};
		const basket = () => s.basket.forEach((it) => add(it, "Basket"));
		if (ui.basketPin !== "bottom") basket();
		s.scenes.forEach((sc) => {
			const loose = () => sc.loose.forEach((it) => add(it, sc.name + " · Loose"));
			if (ui.loosePos === "top") loose();
			let n = 0; // numbered as on the board, where a hidden note may not be drawn
			sc.beats.forEach((b) => {
				const num = this.shown(b.item) ? " " + ++n : "";
				const side = (l: { id: string; name: string }) => (b.sides[l.id] ?? []).forEach((it) => add(it, `${sc.name} · ${l.name}${num ? ", by" + num : ""}`, !!b.item.hidden));
				s.lanes.filter((l) => l.side === "L").forEach(side);
				add(b.item, `${sc.name} · ${s.thread}${num}`);
				s.lanes.filter((l) => l.side === "R").forEach(side);
			});
			if (ui.loosePos !== "top") loose();
		});
		if (ui.basketPin === "bottom") basket();
		return out;
	}

	/** Read every linked note's text once, a few at a time, refreshing the results as it comes in. */
	private async loadHay(): Promise<void> {
		const run = ++this.hayRun;
		const links = [...new Set(this.places().map((p) => p.link))].filter((l) => !this.hay.has(l));
		const host = this.host;
		for (let i = 0; i < links.length; i += 24) {
			await Promise.all(
				links.slice(i, i + 24).map(async (l) => {
					try {
						if (host.searchText) this.hay.set(l, (await host.searchText(l)).normalize("NFD").replace(/\p{M}/gu, ""));
						else {
							const raw = plain(await host.read(l, true));
							const fr = fold(raw);
							this.raws.set(l, { raw, ...fr });
							this.hay.set(l, fr.f);
						}
					} catch {
						this.hay.set(l, "");
					}
				}),
			);
			if (run !== this.hayRun) return;
			if (this.findOpen && this.findInput.value.trim()) this.runFind();
		}
	}

	private runFind(): void {
		const q = this.findInput.value;
		const terms = foldText(q).split(/\s+/).filter(Boolean);
		const list = this.findList;
		list.replaceChildren();
		this.findHits = [];
		const all = this.places();
		if (!terms.length) {
			this.findCount.textContent = "";
			el("div", "find-note", list, all.length ? `Type part of a title or of what a note says. ${all.length} notes in this weave.` : "This weave has no notes yet.");
			this.findInput.removeAttribute("aria-activedescendant");
			return;
		}
		const whole = terms.join(" ");
		const scored: Array<{ p: Place; score: number; n: number }> = [];
		all.forEach((p, n) => {
			const t = foldText(p.title), h = this.hay.get(p.link) ?? "";
			if (!terms.every((w) => t.includes(w) || h.includes(w))) return;
			scored.push({ p, n, score: t === whole ? -1 : t.startsWith(whole) ? 0 : terms.every((w) => t.includes(w)) ? 1 : 2 });
		});
		scored.sort((a, b) => a.score - b.score || a.n - b.n);
		this.findHits = scored.map((x) => x.p);
		const n = this.findHits.length;
		this.findCount.textContent = n === 1 ? "1 note" : n + " notes";
		if (!n) {
			const reading = this.hay.size < new Set(all.map((p) => p.link)).size;
			el("div", "find-note", list, reading ? "Nothing yet. Still reading the notes…" : "No note here matches that.");
		}
		this.findSel = Math.min(this.findSel, Math.max(0, n - 1));
		scored.slice(0, 60).forEach(({ p, score }, i) => {
			const row = el("div", "find-hit", list);
			row.id = list.id + "-" + i;
			row.dataset.id = p.id;
			row.setAttribute("role", "option");
			this.marked(el("div", "find-title", row), p.title, terms);
			el("div", "find-where", row, p.where + (p.hidden ? " · hidden" : ""));
			if (score === 2) this.snippet(row, p, terms);
		});
		if (n > 60) el("div", "find-note", list, `${n - 60} more. Type a bit more to narrow it down.`);
		this.markSel();
	}

	/** Under a result that matched only by its text: the words that matched, with a little around them. */
	private snippet(row: HTMLElement, p: Place, terms: string[]): void {
		const box = el("div", "find-snip", row);
		const fill = (h: { raw: string; f: string; map: number[] } | null | undefined) => {
			if (!h) return void box.remove();
			const ft = foldText(p.title);
			const w = terms.find((x) => !ft.includes(x)) ?? terms[0];
			const at = h.f.indexOf(w);
			if (at < 0) return void box.remove();
			let a = Math.max(0, h.map[at] - 36);
			if (a > 0) a = h.raw.indexOf(" ", a) + 1 || a;
			const snip = (a > 0 ? "…" : "") + h.raw.slice(a, a + 110).trim() + (a + 110 < h.raw.length ? "…" : "");
			this.marked(box, snip, terms);
		};
		if (this.raws.has(p.link)) return fill(this.raws.get(p.link));
		const read = this.host.noteText;
		if (!read) return void box.remove();
		// read just this note as written (the search index keeps it in lowercase), then fill the line in
		void read.call(this.host, p.link).then(
			(md) => {
				const raw = plain(md);
				const h = { raw, ...fold(raw) };
				this.raws.set(p.link, h);
				if (box.isConnected) fill(h);
			},
			() => this.raws.set(p.link, null),
		);
	}

	private markSel(): void {
		const rows = this.findList.querySelectorAll<HTMLElement>(Q(".find-hit"));
		rows.forEach((r, i) => r.setAttribute("aria-selected", String(i === this.findSel)));
		const cur = rows[this.findSel];
		if (cur) {
			this.findInput.setAttribute("aria-activedescendant", cur.id);
			const lr = this.findList.getBoundingClientRect(), r = cur.getBoundingClientRect();
			if (r.top < lr.top) this.findList.scrollTop -= lr.top - r.top + 6;
			else if (r.bottom > lr.bottom) this.findList.scrollTop += r.bottom - lr.bottom + 6;
		} else this.findInput.removeAttribute("aria-activedescendant");
	}

	/** Write text into an element with the searched words marked. */
	private marked(parent: HTMLElement, text: string, terms: string[]): void {
		const { f, map } = fold(text);
		const spans: Array<[number, number]> = [];
		for (const w of terms) for (let i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + w.length)) spans.push([map[i], map[i + w.length - 1] + 1]);
		spans.sort((a, b) => a[0] - b[0]);
		let at = 0;
		for (const [a0, b] of spans) {
			const a = Math.max(a0, at);
			if (b <= a) continue;
			if (a > at) parent.append(text.slice(at, a));
			el("mark", "", parent, text.slice(a, b));
			at = b;
		}
		if (at < text.length) parent.append(text.slice(at));
	}

	private cardEl(id: string): HTMLElement | null {
		const sel = Q(".card") + `[data-id="${CSS.escape(id)}"]:not(${Q(".ghost")})`;
		return this.board.querySelector<HTMLElement>(sel) ?? (this.shelf.isConnected ? this.shelf.querySelector<HTMLElement>(sel) : null);
	}

	/** Take the view to a note: open whatever hides it, bring it to the middle of the screen and light it up. */
	private goTo(id: string): void {
		if (this.drag || this.sdrag) return;
		this.closeFind(false);
		const s = this.state;
		let si = -1, kind: "basket" | "loose" | "chain" | "side" | "" = s.basket.some((x) => x.id === id) ? "basket" : "";
		for (let i = 0; i < s.scenes.length; i++) {
			const sc = s.scenes[i];
			if (sc.loose.some((x) => x.id === id)) (si = i), (kind = "loose");
			for (const b of sc.beats)
				if (b.item.id === id) (si = i), (kind = "chain");
				else if (Object.values(b.sides).some((a) => a.some((x) => x.id === id))) (si = i), (kind = "side");
		}
		if (!kind) return;
		let saveModel = false, saveUi = false;
		const sc = s.scenes[si];
		if (sc?.collapsed) {
			sc.collapsed = undefined;
			saveModel = true;
		}
		if (sc && kind === "loose" && this.flag("min", sc)) {
			this.host.flags["min:" + sc.name] = false;
			saveUi = true;
		}
		if (!this.showHidden && this.places().find((p) => p.id === id)?.hidden) {
			// a hidden note: show the hidden ones, so it can be seen (and unhidden)
			this.showHidden = true;
			this.toast("Showing hidden notes");
		}
		if (kind === "side" && this.sidesHidden) {
			this.host.flags[SIDES] = false;
			saveUi = true;
			this.syncEye();
			this.toast("Side lanes shown again");
		}
		this.unlight();
		this.render(false);
		let card = this.cardEl(id);
		if (!card && kind === "basket") {
			// a closed basket: open it
			if (this.basketAt === "sheet") this.sheetOpen = true;
			else {
				this.host.flags[BASKET_MIN] = false;
				saveUi = true;
			}
			this.render(false);
			card = this.cardEl(id);
		}
		if (saveModel) this.host.save(this.state);
		if (saveUi) this.host.saveUi();
		if (!card) return;
		this.wentTo = sc?.id ?? null;
		const wait = this.bringIntoView(card);
		this.markScene();
		const light = () => {
			const c = this.cardEl(id);
			if (!c) return;
			this.unlight();
			this.found = { id, timer: window.setTimeout(() => this.unlight(), 2600) };
			c.classList.add(K("is-found"));
		};
		if (!wait) return light();
		// light it once the scrolling has brought it into view
		let done = false;
		const go = () => {
			if (done) return;
			done = true;
			this.scroller.removeEventListener("scrollend", go);
			light();
		};
		this.scroller.addEventListener("scrollend", go, { once: true });
		window.setTimeout(go, Math.min(900, 250 + wait * 0.4));
	}

	private unlight(): void {
		const f = this.found;
		if (!f) return;
		clearTimeout(f.timer);
		this.found = null;
		this.root.querySelectorAll(Q(".is-found")).forEach((c) => c.classList.remove(K("is-found")));
	}

	/**
	 * Scroll every box around the card so it is in the middle: sideways strips and lanes at once, then the
	 * page itself, smoothly. Returns how far the page has to travel (0 when it is already there).
	 */
	private bringIntoView(card: HTMLElement): number {
		for (let a = card.parentElement; a && a !== this.scroller && a !== this.root; a = a.parentElement) {
			const cs = getComputedStyle(a);
			const sx = /auto|scroll/.test(cs.overflowX) && a.scrollWidth > a.clientWidth + 1;
			const sy = /auto|scroll/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 1;
			if (!sx && !sy) continue;
			const r = card.getBoundingClientRect(), ar = a.getBoundingClientRect();
			if (sx) a.scrollLeft += r.left + r.width / 2 - (ar.left + ar.width / 2);
			if (sy) a.scrollTop += r.top + r.height / 2 - (ar.top + ar.height / 2);
		}
		if (!this.scroller.contains(card)) return 0;
		const sc = this.scroller, r = card.getBoundingClientRect(), sr = sc.getBoundingClientRect();
		// centred; a note taller than most of the view shows its top instead
		const dy = r.height > sr.height * 0.7 ? r.top - sr.top - 24 : r.top + r.height / 2 - (sr.top + sr.height / 2);
		const to = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, sc.scrollTop + dy));
		const dist = Math.abs(to - sc.scrollTop);
		if (dist < 2) return 0;
		sc.scrollTo({ top: to, behavior: this.reduced ? "auto" : "smooth" });
		return this.reduced ? 0 : dist;
	}

	// ---------- other controls ----------

	private toast(msg: string, action?: { label: string; run: () => unknown }): void {
		this.root.querySelectorAll(Q(".toast")).forEach((t) => t.remove());
		const t = el("div", "toast", this.root);
		el("span", "", t, msg);
		if (action) {
			t.classList.add(K("has-act"));
			el("button", "toast-act", t, action.label).addEventListener("click", () => {
				t.remove();
				action.run();
			});
		}
		window.setTimeout(() => t.remove(), action ? 5000 : 2200);
	}

	private onClick(e: MouseEvent): void {
		const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
		if (!b) return;
		const sceneEl = b.closest<HTMLElement>(Q(".scene"));
		const sc = sceneEl ? this.state.scenes[Number(sceneEl.dataset.si)] : null;
		const act = b.dataset.act;
		if (act === "add-scene") {
			this.addScene();
		} else if (act === "peek") {
			if (b.dataset.id) this.goTo(b.dataset.id);
		} else if (act === "basket-toggle") {
			this.toggleBasket();
		} else if (act === "open") {
			const link = b.closest<HTMLElement>(Q(".card"))?.dataset.link;
			if (link) this.host.open(link);
		} else if (act === "unhide") {
			const id = b.closest<HTMLElement>(Q(".card"))?.dataset.id;
			if (id) this.setHidden(id, false);
		} else if (!sc) return;
		else if (act === "collapse") {
			// saved with the weave, outside undo: folding a scene is not an edit to the arrangement
			sc.collapsed = !sc.collapsed || undefined;
			this.keepInPlace(sc.id, () => this.render(false));
			this.host.save(this.state);
		} else if (act === "loose-toggle") {
			this.host.flags["min:" + sc.name] = !this.flag("min", sc);
			this.keepInPlace(sc.id, () => this.render(false));
			this.host.saveUi();
		} else if (act === "remove-scene") {
			this.commit(() => {
				for (const x of sc.beats) this.state.basket.push(x.item, ...this.sideItems(this.state, x));
				this.state.basket.push(...sc.loose);
				this.state.scenes = this.state.scenes.filter((x) => x !== sc);
			});
			this.toast("Scene removed. Its notes are in the basket");
		}
	}

	/**
	 * Redraw without the view jumping: the scene's header stays where it was on screen, also if
	 * the redraw briefly empties the board and the scroll position gets clamped to the top.
	 */
	private keepInPlace(key: string, redraw: () => void): void {
		const head = () => this.board.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"] > ${Q(".zone-head")}`);
		const sc = this.scroller, h = head();
		if (!h) return redraw();
		const top = sc.scrollTop, y = h.getBoundingClientRect().top;
		redraw();
		const fix = () => {
			const n = head();
			sc.scrollTop = n ? sc.scrollTop + n.getBoundingClientRect().top - y : top;
		};
		fix();
		// Obsidian may still settle the layout a frame later
		requestAnimationFrame(fix);
	}

	private onChange(e: Event): void {
		const t = e.target as HTMLInputElement;
		if (t.classList.contains(K("scene-name"))) {
			const sc = this.state.scenes[Number(t.closest<HTMLElement>(Q(".scene"))?.dataset.si)];
			if (!sc) return;
			let name = t.value.replace(/\s+/g, " ").trim() || "Untitled scene";
			// scene names are how the file tells scenes apart
			while (this.state.scenes.some((s) => s !== sc && s.name === name)) name += " 2";
			const flags = this.host.flags;
			if (name !== sc.name && "min:" + sc.name in flags) {
				flags["min:" + name] = flags["min:" + sc.name];
				delete flags["min:" + sc.name];
				this.host.saveUi();
			}
			this.renamed(() => (sc.name = name));
		} else if (t.classList.contains(K("lane-name"))) this.renamed(() => this.renameLane(t.dataset.lane || "", t.value));
	}
}
