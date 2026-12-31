import { App, EventRef, TFile } from "obsidian";

/**
 * A note the plugin has just made, and what it held to begin with: nothing, or its template. It can be moved to the
 * trash again as long as it is provably still that. In every other case, and whenever in doubt, the note stays.
 */
export class FreshNote {
	private readonly path: string;
	private refs: EventRef[] = [];

	private constructor(private app: App, private file: TFile, private start: string[]) {
		this.path = file.path;
		// Templater fills a new note a moment later, and says with what. Text from anywhere else (Sync, say) is not a start.
		const filled = (e: { file?: unknown; content?: unknown } | undefined) => {
			if (e?.file !== file || typeof e.content !== "string") return;
			this.start = [e.content, e.content.replace(/<%\s*tp\.file\.cursor\(\d*\)\s*%>/g, "")]; // it then takes out its cursor marks
		};
		const on = app.workspace.on.bind(app.workspace) as unknown as (name: string, fn: typeof filled) => EventRef;
		this.refs = ["templater:new-note-from-template", "templater:overwrite-file"].map((name) => on(name, filled));
	}
	static async of(app: App, file: TFile): Promise<FreshNote> {
		return new FreshNote(app, file, [await app.vault.read(file)]);
	}

	/** No longer watched; `restore` still works. */
	forget(): void {
		this.refs.forEach((r) => this.app.workspace.offref(r));
		this.refs = [];
	}

	/** Whether the note is just as it was made, by its name and every character on disk, and `home` is all that links to it. */
	async canGo(home: TFile): Promise<boolean> {
		const { app, file, path } = this;
		try {
			if (file.path !== path || app.vault.getAbstractFileByPath(path) !== file) return false;
			let open = false;
			app.workspace.iterateAllLeaves((leaf) => void (open ||= leaf.getViewState().state?.file === path));
			if (open) return false;
			const links = app.metadataCache.resolvedLinks;
			for (const from in links) if (from !== home.path && links[from][path]) return false;
			const stat = await app.vault.adapter.stat(path);
			if (!stat || stat.mtime !== file.stat.mtime || stat.size !== file.stat.size) return false; // changed, and Obsidian hasn't caught up
			return this.start.includes(await app.vault.adapter.read(path));
		} catch {
			return false;
		}
	}

	/** Move it to the trash: the system's, or the vault's .trash folder. `vault.trash` never deletes for good. */
	async trash(home: TFile): Promise<boolean> {
		if (!(await this.canGo(home))) return false;
		const { vault } = this.app;
		const local = (vault as unknown as { getConfig?(k: string): unknown }).getConfig?.("trashOption") === "local";
		try {
			await vault.trash(this.file, !local);
			return true;
		} catch (e) {
			console.error("Atelier: could not move an empty note to the trash", e);
			return false;
		}
	}

	/** Make it again as it was. */
	async restore(): Promise<void> {
		const { vault } = this.app;
		if (!vault.getAbstractFileByPath(this.path)) await vault.create(this.path, this.start[this.start.length - 1]);
	}
}
