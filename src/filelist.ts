import { App, Plugin, TFile, debounce, setIcon } from "obsidian";
import { findBlock } from "./weavemodel";

const MARK = "yarn-weave-mark";

// Obsidian's file list keeps its rows here. It is not in the plugin API, so it is checked before use.
interface FileRows { fileItems?: Record<string, { selfEl?: HTMLElement } | undefined> }

/**
 * A button at the end of the row of every note that holds a weave, in Obsidian's own file list, that opens the
 * weave. The rest of the row still opens the note.
 */
export class FileListWeaves {
	private weaves = new Set<TFile>();
	private app: App;

	/** `kind.known` tells from what Obsidian has already read of a note; without it, the note's text is asked. */
	constructor(private plugin: Plugin, private icon: string, private open: (file: TFile) => void, private kind: { name: string; label: string; known?: (f: TFile) => boolean } = { name: "weave", label: "Open weave" }) {
		this.app = plugin.app;
	}

	/** Call once the layout is ready. */
	attach(): void {
		const { plugin, app } = this;
		const mark = debounce(() => this.mark(), 50);
		plugin.registerEvent(app.metadataCache.on("changed", (f, text) => this.note(f, this.kind.known ? this.kind.known(f) : !!findBlock(text)) && mark()));
		plugin.registerEvent(app.vault.on("delete", (f) => f instanceof TFile && this.note(f, false)));
		plugin.registerEvent(app.vault.on("rename", mark));
		plugin.registerEvent(app.workspace.on("layout-change", mark)); // the file list may have been opened again
		plugin.register(() => {
			mark.cancel();
			this.weaves.clear();
			this.mark();
		});
		void this.scan().then(mark);
	}

	/** Remember whether a note holds a weave. True if that is news. */
	private note(f: TFile, weave: boolean): boolean {
		if (weave === this.weaves.has(f)) return false;
		if (weave) this.weaves.add(f);
		else this.weaves.delete(f);
		return true;
	}

	/** Find the vault's weaves. Only notes that Obsidian knows to have a code block are read. */
	private async scan(): Promise<void> {
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (this.kind.known) {
				if (this.kind.known(f)) this.weaves.add(f);
				continue;
			}
			if (!this.app.metadataCache.getFileCache(f)?.sections?.some((s) => s.type === "code")) continue;
			try {
				if (findBlock(await this.app.vault.cachedRead(f))) this.weaves.add(f);
			} catch {
				// gone or unreadable: no button
			}
		}
	}

	private mark(): void {
		const paths = new Set([...this.weaves].map((f) => f.path));
		for (const leaf of this.app.workspace.getLeavesOfType("file-explorer")) {
			const rows = (leaf.view as unknown as FileRows).fileItems;
			if (!rows) continue;
			for (const path in rows) {
				const row = rows[path]?.selfEl;
				if (!row) continue;
				const there = row.querySelector(`:scope > .${MARK}[data-kind="${this.kind.name}"]`);
				if (!paths.has(path)) there?.remove();
				else if (!there) this.addButton(row);
			}
		}
	}

	private addButton(row: HTMLElement): void {
		const btn = row.createDiv({ cls: MARK, attr: { role: "button", "aria-label": this.kind.label, "data-kind": this.kind.name } });
		setIcon(btn, this.icon);
		const open = (e: MouseEvent) => {
			if (e.button > 1) return; // the right button opens the note's menu
			e.preventDefault();
			e.stopPropagation(); // or the row would open the note
			// asked now, as the note may have been renamed since the button was made
			const f = this.app.vault.getAbstractFileByPath(row.dataset.path ?? "");
			if (f instanceof TFile) this.open(f);
		};
		btn.addEventListener("click", open);
		btn.addEventListener("auxclick", open);
	}
}
