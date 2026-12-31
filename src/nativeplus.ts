import { App, Platform } from "obsidian";

/** One entry of the menu that Obsidian's own + opens. */
export interface PlusOption {
	title: string;
	/** Lucide icon name. */
	icon: string;
	run(): void;
}

/** What Yarn wants of Obsidian's +: its own entries, a new note at once, or nothing (Obsidian's own menu). */
export type PlusWish = PlusOption[] | "note" | null;

// The parts of Obsidian (1.16) used here. None of it is in the plugin API, so all of it is checked before use.
interface NativeButton { state?: { onPick?: (id: string) => void; onClick?: (e?: unknown) => void } }
interface NativeEntry { id: string; title: string; [icon: string]: unknown }
interface Toolbar { buttons: unknown[]; fab: NativeEntry & { options?: NativeEntry[] } }
interface NativeChrome {
	getAndroidToolbar(covered: boolean, safeArea: unknown): Toolbar | null;
	getNativeButton(id: string, button: unknown): NativeEntry;
	getSafeArea(): unknown;
	requestPost(): unknown;
	sources: Map<string, NativeButton>;
}

const PLUS = "navbar:new", NEW_NOTE = "file-explorer:new-file";

/**
 * The menu of Obsidian's + on Android. The button is drawn by the app, over the page, but what is in its menu is
 * put together in the page each time and sent to it: that is where Yarn steps in. If any of it is not as expected,
 * after an update of Obsidian say, the menu stays Obsidian's own and `buttons` is null.
 */
export class NativePlus {
	/** How many buttons stand in the bar beside the +, or null while Yarn has no hold on the +. */
	buttons: number | null = null;
	private native: NativeChrome | null = null;
	private original: NativeChrome["getAndroidToolbar"] | null = null;
	private patched: NativeChrome["getAndroidToolbar"] | null = null;

	/** `changed` is called when `buttons` has changed. */
	constructor(private app: App, private wish: () => PlusWish, private changed: () => void) {}

	attach(): void {
		const native = (this.app as unknown as { nativeChrome?: Partial<NativeChrome> | null }).nativeChrome;
		if (this.native || !Platform.isAndroidApp || !Platform.isPhone || !native) return;
		for (const f of ["getAndroidToolbar", "getNativeButton", "getSafeArea", "requestPost"] as const) if (typeof native[f] !== "function") return;
		if (!(native.sources instanceof Map)) return;
		const n = (this.native = native as NativeChrome), original = (this.original = n.getAndroidToolbar);
		this.patched = n.getAndroidToolbar = (covered, safeArea) => {
			const bar = original.call(n, covered, safeArea);
			if (!this.native) return bar; // detached, but another plugin still holds on to this
			let out = bar, buttons: number | null = null;
			try {
				if (bar) {
					out = this.dress(n, bar);
					buttons = bar.buttons.length;
				}
			} catch (e) {
				console.warn("Atelier: Obsidian's + menu is not as expected, leaving it alone", e);
				out = bar;
			}
			if (buttons !== this.buttons) {
				this.buttons = buttons;
				window.setTimeout(this.changed);
			}
			return out;
		};
		this.refresh();
	}

	detach(): void {
		const n = this.native;
		if (!n) return;
		this.native = null;
		this.buttons = null;
		if (n.getAndroidToolbar === this.patched) n.getAndroidToolbar = this.original!;
		n.requestPost();
	}

	/** Have Obsidian draw its bar again, after what Yarn wants of the + may have changed. */
	refresh(): void {
		this.native?.requestPost();
	}

	/** The bar with the + as Yarn wants it. Throws if Obsidian's is not as expected. */
	private dress(n: NativeChrome, bar: Toolbar): Toolbar {
		const { fab } = bar, state = n.sources.get(PLUS)?.state, pick = state?.onPick;
		if (!Array.isArray(bar.buttons) || fab?.id !== PLUS || !Array.isArray(fab.options) || !state || !pick) throw new Error("unknown toolbar");
		const wish = this.wish();
		if (!wish) return bar;
		if (wish === "note") {
			if (!fab.options.some((o) => o.id === NEW_NOTE)) return bar;
			// without options a tap is a plain press
			const { options: _, ...plain } = fab;
			state.onClick = () => pick(NEW_NOTE);
			return { ...bar, fab: plain };
		}
		const options = wish.map(({ title, icon }, i) => {
			const id = "yarn:" + i;
			// Obsidian makes the picture of an icon only as part of a button
			const { symbol, image, mirror } = n.getNativeButton(id, { title, icon, enabled: true });
			n.sources.delete(id);
			return { id, title, symbol, image, mirror };
		});
		state.onPick = (id) => wish[options.findIndex((o) => o.id === id)]?.run();
		return { ...bar, fab: { ...fab, options } };
	}
}
