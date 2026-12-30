import * as vscode from "vscode";

/**
 * Tracks editor tabs opened by this extension (reveal / showDiff) so that
 * `vscode.editor.close` can close exactly those tabs — never tabs the user
 * opened on their own.
 *
 * Callers must pre-check `isUriOpen()` BEFORE opening a tab: a tab whose
 * URIs were already open belongs to the user and must not be adopted.
 * Only URIs unique to the opened tab should be recorded (for diffs that is
 * the temp-file side(s), not the workspace file the user may have open).
 *
 * Entries are pruned automatically when their tabs close (manual close
 * included) via `onDidChangeTabs`.
 */

interface TrackedEntry {
  /** The path string as presented to the agent (reveal/showDiff `path`). */
  path: string;
  /** Serialized URIs unique to the opened tab. */
  uris: string[];
}

const tracked: TrackedEntry[] = [];

/** All URIs (serialized) carried by a tab input, across known input kinds. */
function inputUris(input: unknown): string[] {
  if (!input || typeof input !== "object") return [];
  const inp = input as Record<string, unknown>;
  const uris: string[] = [];
  const push = (u: unknown) => {
    if (
      u &&
      typeof u === "object" &&
      typeof (u as { toString: unknown }).toString === "function"
    ) {
      uris.push((u as vscode.Uri).toString());
    }
  };
  push(inp.uri); // TabInputText / TabInputCustom
  push(inp.original); // TabInputTextDiff / TabInputNotebookDiff
  push(inp.modified); // TabInputTextDiff / TabInputNotebookDiff
  return uris;
}

function openTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs);
}

/** Whether a tab carrying this URI is currently open. */
export function isUriOpen(uriStr: string): boolean {
  return openTabs().some((t) => inputUris(t.input).includes(uriStr));
}

/**
 * Record a tab that reveal/showDiff just opened (caller pre-checked that it
 * was not open before). Replaces any earlier entry for the same path.
 */
export function trackOpened(path: string, uris: vscode.Uri[]): void {
  const strings = uris.map((u) => u.toString());
  const idx = tracked.findIndex((e) => e.path === path);
  const entry: TrackedEntry = { path, uris: strings };
  if (idx >= 0) tracked[idx] = entry;
  else tracked.push(entry);
}

/** Drop entries whose tabs are gone (keeps state in sync with the UI). */
export function syncTracking(): void {
  for (let i = tracked.length - 1; i >= 0; i--) {
    if (!tracked[i].uris.some(isUriOpen)) tracked.splice(i, 1);
  }
}

/** Open tabs matching one tracked entry (may be several across groups). */
export function tabsForEntry(entry: {
  path: string;
  uris: readonly string[];
}): vscode.Tab[] {
  return openTabs().filter((t) =>
    inputUris(t.input).some((u) => entry.uris.includes(u))
  );
}

/** All tracked entries (synced snapshot). */
export function entries(): Array<{ path: string; uris: string[] }> {
  syncTracking();
  return tracked.map((e) => ({ path: e.path, uris: [...e.uris] }));
}

/** Find entries matching a presented path and/or a resolved URI. */
export function entriesForPath(path: string, uriStr?: string): TrackedEntry[] {
  syncTracking();
  return tracked.filter(
    (e) => e.path === path || (uriStr !== undefined && e.uris.includes(uriStr))
  );
}

// Keep tracking in sync when tabs close by other means (user ×, ⌘W, ...).
vscode.window.tabGroups.onDidChangeTabs(() => syncTracking());