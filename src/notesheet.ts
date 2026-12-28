import { MarkdownView, TFile, Workspace, WorkspaceLeaf, WorkspaceSplit, setIcon } from "obsidian";

/** Obsidian's phone app draws its own buttons over the page; asking it to look again is not in the plugin API. */
function redrawNativeButtons(workspace: Workspace): void {
	(workspace as unknown as { app?: { nativeChrome?: { requestPost?(): unknown } | null } }).app?.nativeChrome?.requestPost?.();
}

/**
 * A note open in Obsidian's own editor on a sheet over a view, which stays as it is underneath. The editor is a normal
 * leaf, so properties, templates, commands and the phone's toolbar work in it; it only isn't part of the layout.
 */
export class NoteSheet {
	private el: HTMLElement;
	private split: WorkspaceSplit;
	private leaf: WorkspaceLeaf;
	private detach: (() => void) | null = null;
	private closed = false;
	private off: Array<() => void> = [];

	/** Opens the note, or resolves to null where a sheet can't be shown. `under` is what the sheet covers, in `home`. */
	static async open(workspace: Workspace, home: WorkspaceLeaf, under: HTMLElement, file: TFile, onClose: () => void): Promise<NoteSheet | null> {
		if (under.ownerDocument !== document) return null; // a window of its own
		let sheet: NoteSheet | null = null;
		try {
			sheet = new NoteSheet(workspace, home, under, onClose);
			await sheet.leaf.openFile(file, { active: true, state: { mode: "source" } });
			sheet.listen();
			return sheet;
		} catch (e) {
			console.error("Yarn: could not open a note over the weave", e);
			sheet?.remove();
			return null;
		}
	}

	private constructor(private workspace: Workspace, readonly home: WorkspaceLeaf, private under: HTMLElement, private onClose: () => void) {
		const el = (this.el = document.createElement("div"));
		el.className = "yarn-sheet-over";
		const scrim = el.createDiv("yarn-sheet-over-scrim");
		scrim.addEventListener("click", () => this.close());
		const card = el.createDiv("yarn-sheet-over-card");
		card.setAttribute("role", "dialog");
		card.setAttribute("aria-label", "New note");
		// the paper of the weave's own notes
		const paper = getComputedStyle(under).getPropertyValue("--card").trim();
		if (paper) card.style.setProperty("--background-primary", paper);
		const head = card.createDiv("yarn-sheet-over-head");
		const full = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Open as a full note" } });
		setIcon(full, "lucide-maximize-2");
		full.addEventListener("click", () => this.openFull());
		head.createEl("button", { cls: "yarn-sheet-over-done", text: "Done" }).addEventListener("click", () => this.close());

		// A split that hangs from the covered view's tab group without being one of its tabs. That makes its leaf one of
		// the main area, as only those can be active, and keeps the group on screen on phones.
		const split = new (WorkspaceSplit as unknown as new (w: Workspace, dir: string) => WorkspaceSplit)(workspace, "vertical");
		card.appendChild((split as unknown as { containerEl: HTMLElement }).containerEl);
		document.body.appendChild(el);
		this.place();
		under.inert = true;
		split.parent = home.parent;
		this.split = split;
		this.leaf = workspace.createLeafInParent(split, 0);
		// closing it as a tab, by a command say, closes the sheet
		const detach = (this.detach = this.leaf.detach.bind(this.leaf));
		this.leaf.detach = () => (this.closed ? detach() : this.close());
	}

	/** Lie exactly over what is covered; that shrinks while the phone's keyboard is up. */
	private place(): void {
		const r = this.under.getBoundingClientRect();
		if (!r.width || !r.height) return;
		Object.assign(this.el.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
	}

	private listen(): void {
		const on = (target: EventTarget, type: string, fn: (e: Event) => void, capture = false) => {
			target.addEventListener(type, fn, capture);
			this.off.push(() => target.removeEventListener(type, fn, capture));
		};
		const size = new ResizeObserver(() => this.place());
		size.observe(this.under);
		this.off.push(() => size.disconnect());
		on(window, "resize", () => this.place());

		// While the keyboard is down Obsidian's native bar and + would lie on the sheet; with it up, its editing toolbar is wanted.
		const cover = (yes: boolean) => {
			if (yes) this.el.dataset.coversNativeChrome = "true";
			else delete this.el.dataset.coversNativeChrome;
			redrawNativeButtons(this.workspace);
		};
		cover(true);
		on(window, "keyboardWillShow", () => cover(false));
		on(window, "keyboardWillHide", () => cover(true));

		// Escape closes it, unless something in the editor takes it: a suggestion list, the find bar, Vim keys.
		const vim = (this.workspace as unknown as { app: { vault: { getConfig?(k: string): unknown } } }).app.vault.getConfig?.("vimMode");
		on(window, "keydown", (e) => {
			if ((e as KeyboardEvent).key !== "Escape" || vim || (e as KeyboardEvent).isComposing) return;
			if (document.querySelector(".suggestion-container, .modal-container, .menu, .yarn-sheet-over .document-search-container")) return;
			e.preventDefault();
			e.stopImmediatePropagation();
			this.close();
		}, true);

		// The phone's back button goes back in the open leaf: from the first note, that is back to the weave.
		const history = (this.leaf as unknown as { history?: { back?(): Promise<void>; backHistory?: unknown[] } }).history;
		if (history?.back && Array.isArray(history.backHistory)) {
			const back = history.back.bind(history);
			history.backHistory = [{ title: "Weave", state: { type: "empty" }, eState: null }];
			history.back = async () => ((history.backHistory?.length ?? 0) > 1 ? back() : void window.setTimeout(() => this.close())); // not at once: Obsidian still has its hands on the leaf
		}

		// Another tab was opened or picked, or the note was closed or deleted.
		const check = (leaf: WorkspaceLeaf | null) => {
			if (this.leaf.view.getViewType() === "empty" || !this.el.contains(this.leaf.view.containerEl)) this.close();
			else if (leaf && leaf !== this.leaf && leaf.getRoot() === this.workspace.rootSplit) this.close(leaf);
		};
		const refs = [this.workspace.on("active-leaf-change", check), this.workspace.on("layout-change", () => check(null))];
		this.off.push(() => refs.forEach((r) => this.workspace.offref(r)));
		if (this.leaf.view instanceof MarkdownView) this.leaf.view.editor.focus();
	}

	private openFull(): void {
		const file = this.leaf.view instanceof MarkdownView ? this.leaf.view.file : null;
		this.close();
		if (file) void this.workspace.getLeaf("tab").openFile(file, { active: true, state: { mode: "source" } });
	}

	/** Close the sheet; Obsidian saves the note. The view underneath is active again, unless `next` is. */
	close(next: WorkspaceLeaf = this.home): void {
		if (this.closed) return;
		this.remove();
		if (this.workspace.getMostRecentLeaf() && next.parent) this.workspace.setActiveLeaf(next, { focus: false });
		this.onClose();
	}

	private remove(): void {
		this.closed = true;
		this.off.forEach((f) => f());
		(document.activeElement as HTMLElement | null)?.blur?.(); // the phone's keyboard goes with it
		this.under.inert = false;
		if (this.split) (this.split as { parent: unknown }).parent = null; // the group never had it, so has nothing to take out
		if (this.leaf?.parent) this.detach?.();
		this.el.remove();
		redrawNativeButtons(this.workspace);
	}
}
