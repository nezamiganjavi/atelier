// The state of Obsidian Sync, for the dot in the board's search bar.
//
// Obsidian has no public API for this. The core Sync plugin's own object is read instead: getStatus() is the
// answer behind Obsidian's own status icon, and "status-change" fires on every progress line of a sync. Neither is
// documented, so everything here is checked before use, and anything unexpected means "unknown" (no dot).

import { App, EventRef } from "obsidian";

export type SyncStatus = "synced" | "syncing" | "paused" | "error" | "disconnected";

const KNOWN: readonly string[] = ["synced", "syncing", "paused", "error", "disconnected"];

interface SyncPlugin {
	enabled?: boolean;
	instance?: {
		getStatus?(): string;
		on?(name: "status-change", cb: () => void): EventRef;
	};
}

interface InternalPlugins {
	getPluginById?(id: string): SyncPlugin | null;
	on?(name: "change", cb: () => void): EventRef;
}

const internals = (app: App) => (app as unknown as { internalPlugins?: InternalPlugins }).internalPlugins;

/** What Sync is doing, or null when it is switched off, still loading, or can't be read. */
export function readSyncStatus(app: App): SyncStatus | null {
	try {
		const sync = internals(app)?.getPluginById?.("sync");
		const status = sync?.enabled ? sync.instance?.getStatus?.() : undefined;
		return status && KNOWN.includes(status) ? (status as SyncStatus) : null;
	} catch {
		return null;
	}
}

/** Open Obsidian's own view of what Sync is doing (the Sync log, where each file synced is listed as it happens). Does nothing when Obsidian doesn't offer it. */
export function openSyncLog(app: App): void {
	try {
		(app as unknown as { commands?: { executeCommandById?(id: string): boolean } }).commands?.executeCommandById?.("sync:open-sync-log");
	} catch (e) {
		console.error("Atelier: couldn't open the Sync log", e);
	}
}

/** Call back whenever the status may have changed. Returns the listeners for the plugin to register. */
export function watchSyncStatus(app: App, cb: () => void): EventRef[] {
	try {
		const all = internals(app);
		// The second one is for Sync being switched on or off, which Sync itself doesn't announce.
		return [all?.getPluginById?.("sync")?.instance?.on?.("status-change", cb), all?.on?.("change", cb)].filter((r): r is EventRef => !!r);
	} catch {
		return [];
	}
}
