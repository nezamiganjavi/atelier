// The parts of Electron that Obsidian does not document. Everything here can be missing in some
// future Obsidian, so callers get null or false back instead of an exception.

export interface Bounds { x: number; y: number; width: number; height: number }

export interface NativeWindow {
	getTitle(): string;
	isDestroyed(): boolean;
	isFocused(): boolean;
	isMinimized(): boolean;
	restore(): void;
	focus(): void;
	blur(): void;
	hide(): void;
	showInactive(): void;
	getBounds(): Bounds;
	setBounds(b: Bounds): void;
	setMinimumSize(w: number, h: number): void;
	isAlwaysOnTop(): boolean;
	setAlwaysOnTop(on: boolean): void;
	webContents: { focus(): void; getBackgroundThrottling(): boolean; setBackgroundThrottling(on: boolean): void };
}
interface Remote {
	BrowserWindow: { getAllWindows(): NativeWindow[] };
	globalShortcut: { register(key: string, run: () => void): boolean; unregister(key: string): void };
	screen: { getDisplayMatching(b: Bounds): { workArea: Bounds } };
}

export function remote(): Remote | null {
	const load = (window as unknown as { require?: (id: string) => unknown }).require;
	for (const get of [() => load?.("@electron/remote"), () => (load?.("electron") as { remote?: unknown })?.remote]) {
		try {
			const r = get() as Remote | undefined;
			if (r?.BrowserWindow) return r;
		} catch {
			/* try the next one */
		}
	}
	return null;
}

/** The native window that shows a document: found by giving it a title nothing else has, for an instant. */
export function windowOf(doc: Document): NativeWindow | null {
	const r = remote();
	if (!r) return null;
	const title = doc.title, mark = "yarn-window-" + Math.random().toString(36).slice(2);
	try {
		doc.title = mark;
		return r.BrowserWindow.getAllWindows().find((w) => w.getTitle() === mark) ?? null;
	} catch {
		return null;
	} finally {
		doc.title = title;
	}
}

/** Keep a window on a screen that is still there: the size is kept where it fits, the corner is moved in. */
export function onScreen(b: Bounds): Bounds {
	try {
		const a = remote()!.screen.getDisplayMatching(b).workArea;
		const width = Math.min(b.width, a.width), height = Math.min(b.height, a.height);
		return {
			width, height,
			x: Math.max(a.x, Math.min(b.x, a.x + a.width - width)),
			y: Math.max(a.y, Math.min(b.y, a.y + a.height - height)),
		};
	} catch {
		return b;
	}
}
