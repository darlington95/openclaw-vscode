import * as vscode from "vscode";
import { log } from "../logger";
import { resolveWorkspacePath } from "../security";

export async function editorActive(): Promise<{
  path: string | null;
  language: string | null;
  selections: Array<{ line: number; character: number }>;
}> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return { path: null, language: null, selections: [] };
  }

  const path = vscode.workspace.asRelativePath(editor.document.uri);
  const language = editor.document.languageId;
  const selections = editor.selections.map((s) => ({
    line: s.active.line + 1,
    character: s.active.character,
  }));

  log(`editor.active: ${path} (${language})`);
  return { path, language, selections };
}

interface DiagnosticsParams {
  path?: string;
}

interface DiagnosticEntry {
  path: string;
  line: number;
  character: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string;
}

const severityMap: Record<number, DiagnosticEntry["severity"]> = {
  [vscode.DiagnosticSeverity.Error]: "error",
  [vscode.DiagnosticSeverity.Warning]: "warning",
  [vscode.DiagnosticSeverity.Information]: "info",
  [vscode.DiagnosticSeverity.Hint]: "hint",
};

export async function diagnosticsGet(
  params: DiagnosticsParams
): Promise<{ diagnostics: DiagnosticEntry[] }> {
  const all = vscode.languages.getDiagnostics();
  const entries: DiagnosticEntry[] = [];

  for (const [uri, diagnostics] of all) {
    const relativePath = vscode.workspace.asRelativePath(uri);

    // Filter by path if specified
    if (params.path && relativePath !== params.path) {
      continue;
    }

    for (const d of diagnostics) {
      entries.push({
        path: relativePath,
        line: d.range.start.line + 1,
        character: d.range.start.character,
        severity: severityMap[d.severity] ?? "info",
        message: d.message,
        source: d.source,
      });
    }
  }

  log(`diagnostics.get: ${params.path ?? "all"} (${entries.length} items)`);
  return { diagnostics: entries };
}

export async function workspaceInfo(): Promise<{
  name: string | null;
  rootPath: string | null;
  folders: string[];
}> {
  const folders = vscode.workspace.workspaceFolders;
  return {
    name: vscode.workspace.name ?? null,
    rootPath: folders?.[0]?.uri.fsPath ?? null,
    folders: folders?.map((f) => f.uri.fsPath) ?? [],
  };
}

// ─── editor.reveal ───

interface EditorRevealParams {
  /** Workspace-relative path (required). */
  path: string;
  /** 1-based line number. Defaults to 1. */
  line?: number;
  /** 1-based column. Defaults to 1. */
  column?: number;
  /** 1-based end line; selects a range from `line`..`endLine` when given. */
  endLine?: number;
  /** Open in a preview tab (replaced by the next reveal). Defaults to false. */
  preview?: boolean;
}

/**
 * Open a workspace file in the editor and reveal a specific line/range.
 * This is the "show me exactly here" primitive: agents call it to surface
 * design/implementation results at a precise location instead of pasting
 * code into chat.
 */
export async function editorReveal(
  params: EditorRevealParams
): Promise<{ ok: true; path: string; line: number; endLine: number }> {
  const uri = resolveWorkspacePath(params.path);
  const doc = await vscode.workspace.openTextDocument(uri);
  const maxLine = Math.max(doc.lineCount - 1, 0);
  const startLine = Math.min(Math.max((params.line ?? 1) - 1, 0), maxLine);
  const endLine = params.endLine
    ? Math.min(Math.max(params.endLine - 1, startLine), maxLine)
    : startLine;
  const startChar = Math.min(
    Math.max((params.column ?? 1) - 1, 0),
    doc.lineAt(startLine).text.length
  );
  const endChar = doc.lineAt(endLine).text.length;
  const range = new vscode.Range(startLine, startChar, endLine, endChar);

  const editor = await vscode.window.showTextDocument(doc, {
    selection: new vscode.Selection(range.start, range.end),
    preview: params.preview ?? false,
  });
  editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);

  log(`editor.reveal: ${params.path}:${startLine + 1}${params.endLine ? `-${endLine + 1}` : ""}`);
  return { ok: true, path: params.path, line: startLine + 1, endLine: endLine + 1 };
}
