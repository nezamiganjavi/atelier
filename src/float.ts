import { App, FileView, ItemView, MarkdownView, Notice, TFile, ViewStateResult, WorkspaceLeaf, WorkspaceWindow, debounce, setIcon } from "obsidian";
import type YarnPlugin from "./main";
import { Bounds, NativeWindow, onScreen, remote, windowOf } from "./nativewindow";
import { buildPreview } from "./preview";
import { findBlock, parseWeave } from "./weavemodel";

const WEAVE_VIEW = "yarn-weave";
export const FLOAT_ICON = "picture-in-picture-2";
interface Data {
	bounds: Bounds | null;
	pinned: boolean;
	/** What the window showed last, so it can be put back after Obsidian restarts. */
	leaf: string | null;
	thread: string | null;
}
const STORE = "yarn-float";
const DEFAULTS: Data = { bounds: null, pinned: true, leaf: null, thread: null };

// The shortcut is taken from every app, so it must hold Ctrl or Alt (or be a function key): never a plain letter.
const HOTKEY = /^(?:(?:(?:Ctrl|Alt|Shift|Super)\+)*(?:Ctrl|Alt)\+(?:(?:Ctrl|Alt|Shift|Super)\+)*(?:[A-Z0-9]|Space|F\d{1,2})|F\d{1,2})$/i;

interface Float { box: WorkspaceWindow; leaf: WorkspaceLeaf; doc: Document; win: Window; native: NativeWindow | null; bar: Bar; off: () => void }
interface Bar { root: HTMLElement; back: HTMLElement; title: HTMLElement; prev: HTMLElement; next: HTMLElement; pin: HTMLElement }

/**
 * One small window that stays on top of other apps (Word, say), with a note or the thread of a weave in it.
 * Desktop only: it is never made on a phone or tablet.
 */
export class FloatWindow {
	/** This device's own state. It is not in the plugin's settings because those sync, and screens differ. */
	private data: Data;
	/** How far down each thread was read, by path of the note that holds it. */
	scrolls = new Map<string, number>();
	lastRead: string | null = null;
	private float: Float | null = null;
	/** The notes of the thread in the window, in order, for the previous and next arrows. */
	private order: TFile[] = [];
	private boundKey: string | null = null;
	private app: App;

	constructor(readonly plugin: YarnPlugin) {
		const app = (this.app = plugin.app);
		this.data = Object.assign({}, DEFAULTS, app.loadLocalStorage(STORE));
		plugin.registerView(THREAD_VIEW, (leaf) => new ThreadView(leaf, this));
		plugin.addRibbonIcon(FLOAT_ICON, "Float this note or thread", () => {
			const at = this.here();
			if (at) void this.open(at.file, at.weave);
			else new Notice("Open a note or a weave first.");
		});
		plugin.addCommand({ id: "float", name: "Float this note or thread", checkCallback: (c) => this.offer(c, this.here()?.weave ?? false) });
		plugin.addCommand({ id: "float-note", name: "Float this note", checkCallback: (c) => this.offer(c, false) });
		plugin.addCommand({ id: "float-thread", name: "Float the thread of this note's weave", checkCallback: (c) => this.offer(c, true) });
		plugin.registerEvent(
			app.workspace.on("file-menu", (menu, f) => {
				if (!(f instanceof TFile) || f.extension !== "md") return;
				menu.addItem((i) => i.setTitle("Float note").setIcon(FLOAT_ICON).onClick(() => void this.open(f, false)));
				if (app.metadataCache.getFileCache(f)?.sections?.some((s) => s.type === "code"))
					menu.addItem((i) => i.setTitle("Float thread").setIcon("list-tree").onClick(() => void this.open(f, true)));
			}),
		);
		app.workspace.onLayoutReady(() => {
			this.adoptAfterRestart();
			const redraw = debounce(() => void this.refresh(), 400, true);
			plugin.registerEvent(app.vault.on("modify", redraw));
			plugin.registerEvent(app.vault.on("delete", redraw));
			plugin.registerEvent(app.vault.on("rename", (f, old) => {
				if (this.data.thread === old) this.data.thread = f.path;
				redraw();
			}));
			plugin.registerEvent(app.workspace.on("layout-change", () => this.syncBar()));
			plugin.registerEvent(app.workspace.on("file-open", () => this.syncBar()));
			plugin.registerEvent(app.workspace.on("window-close", (w) => {
				if (w === this.float?.box) this.closed();
			}));
		});
	}
	/** The plugin is being turned off or updated. */
	destroy(): void {
		const f = this.float;
		if (!f) return;
		this.undress(f);
		f.win.close();
	}
	private save(): void {
		this.app.saveLocalStorage(STORE, this.data);
	}
	// ---------- opening ----------

	/** The note in the active tab, and whether that tab is a weave. */
	private here(): { file: TFile; weave: boolean } | null {
		const v = this.app.workspace.getMostRecentLeaf()?.view as (FileView & { source?: TFile }) | undefined;
		const file = v?.file ?? v?.source;
		return file instanceof TFile && file.extension === "md" ? { file, weave: v!.getViewType() === WEAVE_VIEW } : null;
	}
	private offer(checking: boolean, thread: boolean): boolean {
		const at = this.here();
		if (!at) return false;
		if (!checking) void this.open(at.file, thread);
		return true;
	}

	async open(file: TFile, thread: boolean): Promise<void> {
		if (thread && !findBlock(await this.app.vault.cachedRead(file))) return void new Notice("This note has no weave yet. Open it as a weave first.");
		this.data.thread = thread ? file.path : null;
		this.lastRead = null;
		if (this.float?.win.closed) this.undress(this.float);
		if (!this.float) {
			const leaf = this.app.workspace.openPopoutLeaf(this.data.bounds ? { size: this.data.bounds, x: this.data.bounds.x, y: this.data.bounds.y } : { size: { width: 380, height: 580 } });
			this.dress(leaf);
		}
		if (thread) await this.showThread();
		else await this.showNote(file);
		this.focus();
	}
	async showNote(file: TFile): Promise<void> {
		if (this.data.thread) this.lastRead = file.path;
		await this.float?.leaf.openFile(file, { active: true });
		await this.refresh();
	}
	async showThread(): Promise<void> {
		await this.float?.leaf.setViewState({ type: THREAD_VIEW, active: true, state: { file: this.data.thread } });
		await this.refresh();
	}

	/** Obsidian reopens its windows after a restart. Take ours back, so it is small and on top again. */
	private adoptAfterRestart(): void {
		const leaf = this.data.leaf ? this.app.workspace.getLeafById(this.data.leaf) : null;
		if (leaf?.getContainer() instanceof WorkspaceWindow) {
			this.dress(leaf);
			void this.refresh();
		}
	}

	// ---------- the window ----------

	private dress(leaf: WorkspaceLeaf): void {
		const c = leaf.getContainer() as WorkspaceWindow;
		const native = windowOf(c.doc);
		c.doc.body.setAttr("data-yarn-window", "");
		const f: Float = { box: c, leaf, doc: c.doc, win: c.win, native, bar: this.buildBar(c.doc), off: () => {} };
		this.float = f;
		this.data.leaf = (leaf as unknown as { id: string }).id;
		if (!native) new Notice("Atelier could not reach the window itself, so it will not stay on top.");
		else {
			native.setMinimumSize(260, 180);
			const b = native.getBounds();
			native.setBounds(onScreen(this.data.bounds ?? { ...b, width: 380, height: 580 }));
			this.pin(this.data.pinned);
			// moving a window tells the page nothing, so its place is noted now and then
			const note = () => {
				if (native.isDestroyed() || native.isMinimized()) return;
				const now = native.getBounds(), was = this.data.bounds;
				if (was && now.x === was.x && now.y === was.y && now.width === was.width && now.height === was.height) return;
				this.data.bounds = now;
				this.save();
			};
			const timer = window.setInterval(note, 2000);
			// With Word over it, Obsidian's main window counts as hidden and its timers (saving among them)
			// slow to a crawl. While the float is open, the main window is kept awake.
			const main = windowOf(document);
			const throttled = main?.webContents.getBackgroundThrottling() ?? false;
			if (throttled) main!.webContents.setBackgroundThrottling(false);
			f.off = () => {
				window.clearInterval(timer);
				if (throttled && !main!.isDestroyed()) main!.webContents.setBackgroundThrottling(true);
			};
		}
		this.bindKey();
		this.save();
	}
	private undress(f: Float): void {
		this.float = null;
		this.unbindKey();
		f.off();
	}
	private closed(): void {
		if (this.float) this.undress(this.float);
		// Quitting Obsidian closes the window too, and then it should come back next time: only a window
		// closed while Obsidian carries on is forgotten.
		window.setTimeout(() => {
			if (this.float) return;
			this.data.leaf = null;
			this.save();
		}, 1500);
	}

	private buildBar(doc: Document): Bar {
		doc.querySelector(".yf-bar")?.remove();
		const root = doc.body.createDiv({ cls: "yf-bar" });
		const btn = (icon: string, label: string, run: () => void) => {
			const b = root.createEl("button", { cls: "yf-btn", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
			return b;
		};
		const back = btn("arrow-left", "Back to the thread", () => void this.showThread());
		const title = root.createDiv({ cls: "yf-name" });
		const prev = btn("chevron-up", "Previous note on the thread", () => this.step(-1));
		const next = btn("chevron-down", "Next note on the thread", () => this.step(1));
		const pin = btn("pin", "Keep on top", () => {
			this.data.pinned = !this.data.pinned;
			this.pin(this.data.pinned);
			this.save();
		});
		btn("x", "Close", () => this.float?.win.close());
		doc.body.prepend(root);
		return { root, back, title, prev, next, pin };
	}
	private pin(on: boolean): void {
		const f = this.float;
		if (!f?.native) return;
		const native = f.native;
		native.setAlwaysOnTop(on);
		const show = (is: boolean) => {
			f.bar.pin.toggleClass("is-on", is);
			f.bar.pin.setAttr("aria-pressed", String(is));
			f.bar.pin.setAttr("aria-label", is ? "On top of other apps. Click to let them cover it" : "Keep on top of other apps");
		};
		show(on);
		// some systems take a moment to say whether they did it
		window.setTimeout(() => !native.isDestroyed() && show(native.isAlwaysOnTop()), 400);
	}

	// ---------- what is in it ----------

	private async refresh(): Promise<void> {
		const f = this.float;
		if (!f) return;
		const src = this.data.thread ? this.app.vault.getAbstractFileByPath(this.data.thread) : null;
		const scenes = src instanceof TFile ? readThread(this.plugin, src, await this.app.vault.cachedRead(src)) : null;
		this.order = (scenes ?? []).flatMap((s) => s.steps).flatMap((s) => s.file ?? []);
		if (f.leaf.view instanceof ThreadView) await f.leaf.view.draw();
		this.syncBar();
	}
	private syncBar(): void {
		const f = this.float;
		if (!f) return;
		const v = f.leaf.view, file = v instanceof FileView ? v.file : null;
		const at = file ? this.order.indexOf(file) : -1;
		f.bar.title.setText(v.getDisplayText());
		f.bar.back.toggle(!!this.data.thread && !(v instanceof ThreadView));
		for (const [b, to] of [[f.bar.prev, at - 1], [f.bar.next, at + 1]] as const) {
			b.toggle(at >= 0);
			(b as HTMLButtonElement).disabled = !this.order[to];
		}
	}
	private step(by: number): void {
		const v = this.float?.leaf.view;
		const to = v instanceof FileView && v.file ? this.order[this.order.indexOf(v.file) + by] : null;
		if (to) void this.showNote(to);
	}

	// ---------- going between Word and the window ----------

	bindKey(): boolean {
		this.unbindKey();
		const key = this.plugin.settings.floatKey.trim();
		if (!key || !this.float) return true;
		try {
			if (HOTKEY.test(key) && remote()?.globalShortcut.register(key, () => this.swap())) {
				this.boundKey = key;
				return true;
			}
		} catch {
			/* not a key Electron knows */
		}
		new Notice(`Atelier could not use ${key}: another app has it, or it is not a shortcut with Ctrl or Alt in it.`);
		return false;
	}
	private unbindKey(): void {
		if (this.boundKey) remote()?.globalShortcut.unregister(this.boundKey);
		this.boundKey = null;
	}
	private focus(): void {
		const f = this.float;
		if (!f?.native || f.native.isDestroyed()) return;
		if (f.native.isMinimized()) f.native.restore();
		f.native.focus();
		this.app.workspace.setActiveLeaf(f.leaf, { focus: true });
		this.land(f);
		// The system hands the window over a moment after it is asked to, and a page that did not have the
		// keyboard yet can miss the cursor. So look again, and only act if it is not there.
		for (const ms of [60, 200, 450]) window.setTimeout(() => this.float === f && this.land(f), ms);
	}
	/** Put the keyboard to use in the window: the typing cursor in a note, or the last note read in the list. */
	private land(f: Float): void {
		const n = f.native;
		if (!n || n.isDestroyed() || !n.isFocused()) return; // gone, or already back in the other app
		// on Windows a window can be in front while its page is still without the keyboard
		if (!f.doc.hasFocus()) n.webContents.focus();
		const v = f.leaf.view;
		if (v instanceof ThreadView) v.takeFocus();
		else if (v instanceof MarkdownView && v.getMode() === "source" && !v.editor.hasFocus()) v.editor.focus();
	}
	/** From any app: to the window, and from the window back to the app that was in use before it. */
	private swap(): void {
		const n = this.float?.native;
		if (!n || n.isDestroyed()) return;
		if (!n.isFocused()) return this.focus();
		// Focus goes to the next window down. The taskbar is "on top" too and would be next, so the
		// float steps down among the ordinary windows for that moment.
		n.setAlwaysOnTop(false);
		n.blur();
		this.pin(this.data.pinned);
		window.setTimeout(() => {
			if (n.isDestroyed() || !n.isFocused()) return;
			n.hide(); // the system then picks the window before it
			n.showInactive();
		}, 120);
	}
}

// ---------- the thread, as a list ----------

export const THREAD_VIEW = "yarn-thread";

interface Step { link: string; file: TFile | null; lane: string; n: number }
interface Scene { name: string; collapsed: boolean; steps: Step[] }

/** The thread of a weave, top to bottom: scenes, their notes in order, and side notes set in under theirs. */
export function readThread(plugin: YarnPlugin, source: TFile, text: string): Scene[] | null {
	const block = findBlock(text);
	if (!block) return null;
	const m = parseWeave(block.body, { left: "", thread: "", right: "" });
	const dest = (link: string) => plugin.linkDest(link, source.path);
	return m.scenes.map((sc) => {
		const steps: Step[] = [];
		let n = 0;
		for (const b of sc.beats) {
			// a deleted note is left out, as in the weave, unless side notes hang on it
			const file = dest(b.item.link);
			const sides = m.lanes.flatMap((l) => (b.sides[l.id] ?? []).map((it) => ({ hidden: it.hidden, link: it.link, file: dest(it.link), lane: l.name, n: 0 }))).filter((s) => s.file);
			if (!b.item.hidden && (file || sides.length)) steps.push({ link: b.item.link, file, lane: "", n: ++n });
			steps.push(...sides.filter((s) => !s.hidden));
		}
		return { name: sc.name, collapsed: !!sc.collapsed, steps };
	});
}

export class ThreadView extends ItemView {
	navigation = true;
	source: TFile | null = null;
	private folded = new Map<string, boolean>();
	private run = 0;

	constructor(leaf: WorkspaceLeaf, private float: FloatWindow) {
		super(leaf);
	}
	getViewType(): string {
		return THREAD_VIEW;
	}
	getDisplayText(): string {
		return this.source?.basename ?? "Thread";
	}
	getIcon(): string {
		return "list-tree";
	}
	getState(): Record<string, unknown> {
		return { ...super.getState(), file: this.source?.path };
	}
	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const path = (state as { file?: string } | null)?.file;
		const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
		this.source = f instanceof TFile ? f : null;
		await super.setState(state, result);
		await this.draw();
	}
	async onOpen(): Promise<void> {
		this.contentEl.addClass("yf-thread");
		this.registerDomEvent(this.contentEl, "scroll", () => {
			if (this.source) this.float.scrolls.set(this.source.path, this.contentEl.scrollTop);
		});
		// up and down walk the list; Enter opens, as on any button
		this.registerDomEvent(this.contentEl, "keydown", (e) => {
			const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
			if (!by || e.ctrlKey || e.altKey || e.metaKey) return;
			const all = this.stops();
			const at = all.indexOf(this.contentEl.doc.activeElement as HTMLElement);
			e.preventDefault();
			all[at < 0 ? 0 : at + by]?.focus();
		});
	}
	/** What the arrow keys stop at: scene names and the notes that are showing. */
	private stops(): HTMLElement[] {
		return this.contentEl.findAll(".yf-scene-head, .yf-scene:not(.is-folded) .yf-row:not(:disabled)");
	}
	/** Give the list the keyboard, on the note read last (or the first one), without scrolling the list away. */
	takeFocus(): void {
		if (this.contentEl.contains(this.contentEl.doc.activeElement)) return;
		const all = this.stops();
		(all.find((e) => e.hasClass("is-last")) ?? all.find((e) => e.hasClass("yf-row")) ?? all[0])?.focus({ preventScroll: true });
	}

	async draw(): Promise<void> {
		const run = ++this.run, source = this.source;
		if (!source) return void this.contentEl.setText("This note is no longer in the vault.");
		const scenes = readThread(this.float.plugin, source, await this.app.vault.cachedRead(source));
		const texts = new Map<TFile, string>();
		for (const s of scenes?.flatMap((x) => x.steps) ?? []) if (s.file && !texts.has(s.file)) texts.set(s.file, await this.previewOf(s.file));
		if (run !== this.run) return; // a newer draw has started since

		const body = createFragment();
		if (!scenes?.some((s) => s.steps.length))
			body.createDiv({ cls: "yf-empty", text: scenes ? "No notes are on this thread yet." : "This note has no weave yet. Open it as a weave first." });
		else for (const [i, sc] of scenes.entries()) {
			if (!sc.steps.length) continue;
			const key = i + sc.name;
			const folded = this.folded.get(key) ?? sc.collapsed;
			const sec = body.createEl("section", { cls: "yf-scene" });
			sec.toggleClass("is-folded", folded);
			const head = sec.createEl("button", { cls: "yf-scene-head", attr: { "aria-expanded": String(!folded) } });
			setIcon(head.createSpan({ cls: "yf-fold" }), "chevron-down");
			head.createSpan({ cls: "yf-scene-name", text: sc.name });
			head.addEventListener("click", () => {
				const now = !sec.hasClass("is-folded");
				this.folded.set(key, now);
				sec.toggleClass("is-folded", now);
				head.setAttr("aria-expanded", String(!now));
			});
			for (const s of sc.steps) {
				const row = sec.createEl("button", { cls: "yf-row" + (s.lane ? " yf-side" : "") });
				if (s.n) row.createSpan({ cls: "yf-n", text: String(s.n) });
				if (s.lane) row.createSpan({ cls: "yf-lane", text: s.lane });
				row.createSpan({ cls: "yf-title", text: s.file?.basename ?? s.link });
				const text = s.file ? texts.get(s.file) : "This note is missing.";
				if (text) row.createSpan({ cls: "yf-text", text });
				if (s.file) {
					const file = s.file;
					row.toggleClass("is-last", this.float.lastRead === file.path);
					row.addEventListener("click", () => void this.float.showNote(file));
				} else row.disabled = true;
			}
		}
		this.contentEl.empty();
		this.contentEl.append(body);
		this.contentEl.scrollTop = this.float.scrolls.get(source.path) ?? 0;
	}

	private async previewOf(f: TFile): Promise<string> {
		return buildPreview(await this.app.vault.cachedRead(f), f.basename, 6).lines.map((l) => l.text).join("\n");
	}
}
