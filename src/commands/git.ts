import * as vscode from "vscode";
import { log } from "../logger";
import { spawn } from "child_process";
import * as path from "path";
import * as os from "os";
import { writeFile } from "fs/promises";
import { resolveWorkspacePath } from "../security";
import { trackOpened } from "../tracked-tabs";

// ─── Helpers ───

const MAX_OUTPUT = 200_000;

function getCwd(): string {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) throw new Error("No workspace folder open");
  return folders[0].uri.fsPath;
}

function runGit(args: string[], cwd: string, timeoutMs = 30_000): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString("utf8").slice(0, MAX_OUTPUT - stdout.length);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk.toString("utf8").slice(0, MAX_OUTPUT - stderr.length);
    });

    const timer = setTimeout(() => {
      if (!settled) { settled = true; try { child.kill("SIGKILL"); } catch {} resolve({ exitCode: null, stdout, stderr: stderr + "\n[TIMEOUT]" }); }
    }, timeoutMs);

    child.on("close", (code) => {
      if (!settled) { settled = true; clearTimeout(timer); resolve({ exitCode: code, stdout, stderr }); }
    });
    child.on("error", (err) => {
      if (!settled) { settled = true; clearTimeout(timer); resolve({ exitCode: null, stdout, stderr: err.message }); }
    });
  });
}

// ─── git.status ───

export async function gitStatus(): Promise<{
  branch: string;
  staged: string[];
  modified: string[];
  untracked: string[];
  ahead: number;
  behind: number;
}> {
  const cwd = getCwd();

  const [branchResult, statusResult] = await Promise.all([
    runGit(["rev-parse", "--abbrev-ref", "HEAD"], cwd),
    runGit(["status", "--porcelain=v1", "-b"], cwd),
  ]);

  const branch = branchResult.stdout.trim();
  const lines = statusResult.stdout.split("\n").filter(Boolean);

  let ahead = 0, behind = 0;
  const staged: string[] = [];
  const modified: string[] = [];
  const untracked: string[] = [];

  for (const line of lines) {
    if (line.startsWith("##")) {
      const m = line.match(/\[ahead (\d+)(?:, behind (\d+))?\]/);
      if (m) { ahead = parseInt(m[1]); behind = parseInt(m[2] ?? "0"); }
      const m2 = line.match(/\[behind (\d+)\]/);
      if (!m && m2) { behind = parseInt(m2[1]); }
      continue;
    }
    const x = line[0], y = line[1];
    const file = line.slice(3);
    if (x === "?" && y === "?") { untracked.push(file); }
    else if (x !== " " && x !== "?") { staged.push(file); }
    if (y !== " " && y !== "?") { modified.push(file); }
  }

  log(`git.status: ${branch} (+${ahead}/-${behind}), ${staged.length} staged, ${modified.length} modified, ${untracked.length} untracked`);
  return { branch, staged, modified, untracked, ahead, behind };
}

// ─── git.diff ───

interface GitDiffParams {
  path?: string;
  staged?: boolean;
  ref?: string; // e.g. "HEAD~1", "main"
}

export async function gitDiff(params: GitDiffParams): Promise<{ diff: string }> {
  const cwd = getCwd();
  const args = ["diff"];
  if (params.staged) args.push("--staged");
  if (params.ref) args.push(params.ref);
  args.push("--");
  if (params.path) args.push(params.path);

  const result = await runGit(args, cwd);
  log(`git.diff: ${params.path ?? "all"} (staged=${params.staged ?? false}) → ${result.stdout.length} chars`);
  return { diff: result.stdout };
}

// ─── git.showDiff ───

interface GitShowDiffParams {
  /** Workspace-relative path (required). */
  path: string;
  /** Left-side git revision. Defaults to "HEAD". */
  ref?: string;
  /**
   * true: compare <ref> vs. the index (what is staged).
   * false (default): compare <ref> vs. the working tree (all current changes).
   */
  staged?: boolean;
}

/**
 * Open the built-in VS Code diff editor for a file: left side = content at
 * <ref> (default HEAD), right side = working tree (or index when staged).
 * Companion to `git.diff` (which returns diff text for chat); this one is the
 * "show me exactly what changed, spatially" primitive.
 *
 * Limitations (v1): the left side is materialized as a temp file in the OS
 * temp dir (language detection keeps the original extension); binary files
 * and content beyond the 200 KB runGit cap are not handled specially.
 */
export async function gitShowDiff(
  params: GitShowDiffParams
): Promise<{ ok: true; title: string; left: string; right: string }> {
  const cwd = getCwd();
  const ref = params.ref ?? "HEAD";
  const base = path.basename(params.path);

  // Left side: content at <ref>:<path>. Missing (new/untracked file) → empty,
  // so the diff shows everything as added.
  const headRes = await runGit(["show", `${ref}:${params.path}`], cwd);
  const leftContent = headRes.exitCode === 0 ? headRes.stdout : "";
  if (headRes.exitCode !== 0) {
    log(`git.showDiff: "${ref}:${params.path}" not found → left side empty (new file?)`);
  }
  if (leftContent.length >= MAX_OUTPUT) {
    log(`git.showDiff: left content hit the ${MAX_OUTPUT}-char cap; diff may be truncated`);
  }

  let rightUri: vscode.Uri;
  let rightLabel: string;
  let rightTmpPath: string | null = null;

  if (params.staged) {
    // Right side = index version (:path).
    const idxRes = await runGit(["show", `:${params.path}`], cwd);
    if (idxRes.exitCode !== 0) {
      throw new Error(`No staged/index version for: ${params.path}`);
    }
    const ext = path.extname(base);
    rightTmpPath = path.join(os.tmpdir(), `openclaw-diff-${Date.now()}-R${ext}`);
    await writeFile(rightTmpPath, idxRes.stdout, "utf8");
    rightUri = vscode.Uri.file(rightTmpPath);
    rightLabel = "index";
  } else {
    rightUri = resolveWorkspacePath(params.path);
    try {
      await vscode.workspace.fs.stat(rightUri);
    } catch {
      throw new Error(`File not found in workspace: ${params.path}`);
    }
    rightLabel = "working tree";
  }

  const ext = path.extname(base);
  const leftTmpPath = path.join(os.tmpdir(), `openclaw-diff-${Date.now()}-L${ext}`);
  await writeFile(leftTmpPath, leftContent, "utf8");
  const leftUri = vscode.Uri.file(leftTmpPath);

  const title = `${base} (${ref} ↔ ${rightLabel})`;
  // Pin the tab: without options, `vscode.diff` follows preview-tab
  // semantics and a second showDiff replaces the first one. Note the 4th
  // command argument is `columnOrOptions` (a ViewColumn or an options
  // object) — passing ViewColumn.Active (-1) is rejected.
  await vscode.commands.executeCommand("vscode.diff", leftUri, rightUri, title, {
    preview: false,
  });

  // Track for vscode.editor.close. Only the temp-file side(s) are unique to
  // this diff tab; the workspace right side may belong to a user tab, so it
  // is deliberately not recorded.
  const trackedUris = [leftUri];
  if (rightTmpPath) trackedUris.push(rightUri);
  trackOpened(params.path, trackedUris);

  log(`git.showDiff: ${params.path} → ${title}${rightTmpPath ? " (staged)" : ""}`);
  return { ok: true, title, left: ref, right: params.staged ? "index" : "working tree" };
}

// ─── git.log ───

interface GitLogParams {
  limit?: number;
  path?: string;
  oneline?: boolean;
}

export async function gitLog(params: GitLogParams): Promise<{ log: string }> {
  const cwd = getCwd();
  const limit = params.limit ?? 20;
  const args = ["log", `-${limit}`];
  if (params.oneline) {
    args.push("--oneline");
  } else {
    args.push("--format=%H|%an|%ai|%s");
  }
  if (params.path) { args.push("--"); args.push(params.path); }

  const result = await runGit(args, cwd);
  log(`git.log: ${limit} entries`);
  return { log: result.stdout };
}

// ─── git.blame ───

interface GitBlameParams {
  path: string;
  startLine?: number;
  endLine?: number;
}

export async function gitBlame(params: GitBlameParams): Promise<{ blame: string }> {
  const cwd = getCwd();
  const args = ["blame", "--porcelain"];
  if (params.startLine && params.endLine) {
    args.push(`-L${params.startLine},${params.endLine}`);
  }
  args.push(params.path);

  const result = await runGit(args, cwd);
  log(`git.blame: ${params.path}`);
  return { blame: result.stdout };
}

// ─── git.stage ───

interface GitStageParams {
  paths: string[];
}

export async function gitStage(params: GitStageParams): Promise<{ ok: boolean }> {
  const cwd = getCwd();
  const result = await runGit(["add", ...params.paths], cwd);
  if (result.exitCode !== 0) throw new Error(result.stderr);
  log(`git.stage: ${params.paths.join(", ")}`);
  return { ok: true };
}

// ─── git.unstage ───

interface GitUnstageParams {
  paths: string[];
}

export async function gitUnstage(params: GitUnstageParams): Promise<{ ok: boolean }> {
  const cwd = getCwd();
  const result = await runGit(["reset", "HEAD", ...params.paths], cwd);
  if (result.exitCode !== 0) throw new Error(result.stderr);
  log(`git.unstage: ${params.paths.join(", ")}`);
  return { ok: true };
}

// ─── git.commit ───

interface GitCommitParams {
  message: string;
  amend?: boolean;
}

export async function gitCommit(params: GitCommitParams): Promise<{ ok: boolean; output: string }> {
  const cwd = getCwd();
  const args = ["commit", "-m", params.message];
  if (params.amend) args.push("--amend");

  const result = await runGit(args, cwd);
  if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout);
  log(`git.commit: "${params.message.slice(0, 50)}..."`);
  return { ok: true, output: result.stdout };
}

// ─── git.stash ───

interface GitStashParams {
  action: "push" | "pop" | "list";
  message?: string;
}

export async function gitStash(params: GitStashParams): Promise<{ ok: boolean; output: string }> {
  const cwd = getCwd();
  let args: string[];
  switch (params.action) {
    case "push":
      args = ["stash", "push"];
      if (params.message) args.push("-m", params.message);
      break;
    case "pop":
      args = ["stash", "pop"];
      break;
    case "list":
      args = ["stash", "list"];
      break;
  }

  const result = await runGit(args, cwd);
  if (result.exitCode !== 0 && params.action !== "list") throw new Error(result.stderr || result.stdout);
  log(`git.stash: ${params.action}`);
  return { ok: true, output: result.stdout };
}
