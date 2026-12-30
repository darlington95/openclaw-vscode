# Changelog

## [0.6.0] - 2026-12-30 (darlington95 fork)

### Added
- **`vscode.editor.close`**: close editor tabs opened by `editor.reveal` /
  `git.showDiff` (`path` or `all: true`, optional `force`). Only tabs the
  extension itself opened are tracked (a tab already open when reveal/diff
  ran belongs to the user and is never closed; for diffs only the unique
  temp-file side is matched). Dirty tabs are **skipped by default** and
  reported in the result, so unsaved edits are never lost silently;
  `force: true` closes them through the native flow. Tracking prunes
  automatically when tabs close by other means.

## [0.5.1] - 2026-12-30 (darlington95 fork)

### Fixed
- **`vscode.git.showDiff` now pins the diff tab** (`preview: false` + explicit
  view column): consecutive showDiff calls no longer replace each other, so
  multiple diff editors can stay open side by side. Previously the command
  followed preview-tab semantics and only the last diff remained.

## [0.5.0] - 2026-12-30 (darlington95 fork)

### Changed
- **Gateway token moved to VS Code SecretStorage** (OS keychain: macOS
  Keychain / Windows DPAPI / Linux Secret Service) instead of plaintext
  `settings.json`. A legacy `openclaw.gatewayToken` setting is migrated
  automatically on first activation and then removed from settings.
  Secrets are machine-local and not covered by Settings Sync; headless Linux
  without a secret service falls back to plaintext (no regression).
  Setup wizard and Settings panel now read/write the token via SecretStorage.
  Token resolution never blocks activation: on SecretStorage failure it falls
  back to the legacy setting and logs a warning (Murphy-proofing).

## [0.4.0] - 2026-12-30 (darlington95 fork)

### Added
- **`vscode.editor.reveal`**: open a workspace file and reveal a specific
  1-based line/range (`path`, `line`, `column`, `endLine`, `preview`).
  The "show me exactly here" primitive for agent-driven workflows: instead
  of pasting code into chat, the agent surfaces results at a precise editor
  location (tab + line), leveraging the human's spatial cognition.
- **`vscode.git.showDiff`**: open the built-in VS Code diff editor for a
  file (`path`, `staged?`, `ref?`). Left side = content at `ref` (default
  HEAD, materialized as an OS-temp file; new files diff against empty),
  right side = working tree, or the index when `staged: true`.
  Companion to `git.diff` (text for chat) — this is the spatial variant.

## [0.3.0] - 2026-05-29

First release of the `utrumsit/openclaw-vscode` fork, picking up upstream
(`xiaoyaner-home/openclaw-vscode`) where 0.2.x left it.

### Fixed
- **Gateway protocol v4 support (refs #2)**: `gateway-client` now advertises
  a `minProtocol: 3, maxProtocol: 4` range, so the extension connects to
  gateways on either protocol. The flapping reconnect loop against current
  OpenClaw gateways (`server.version >= 2026.5.12`) is resolved.
- **Richer connect-error diagnostics**: rejected `connect` requests now log
  `err.code` and the full `err.details` payload (e.g. `expectedProtocol: 4`),
  instead of the bare `err.message`. Diagnosing future schema bumps takes
  seconds, not hours.
- **`terminal.run` array crash (refs #1)**: clients sending `command` as an
  argv-style array (`["echo", "hello"]`) no longer crash `spawn()` with
  `file argument must be of type string`. The command is coerced to a
  shell string once at the entry point and used uniformly thereafter.
- **`agent.run` undefined-prompt crash (refs #1)**: a missing
  `params.prompt` no longer throws on `.slice()`. The CLI argv always
  receives a string.
- **Two pre-existing typecheck errors in `commands/lang.ts`**: workspace
  symbol search now compiles cleanly under `tsc --noEmit`.

### Internal
- `package.json` gains a `repository` field so `vsce package` resolves
  relative README links when building VSIX artifacts.

## [0.2.0] - 2026-02-14

### Added
- **Activity Panel**: Bottom panel showing all AI operations with intent descriptions
- **Setup Wizard**: Guided 4-step configuration (Gateway, Security, Terminal, Agent)
- **Cursor Agent CLI integration**: `vscode.agent.run` with plan/agent/ask modes
- **Model dropdown**: Load available models from Cursor CLI in Settings
- Settings Panel with full configuration UI

### Fixed
- Shell escaping for prompts with special characters (parentheses, quotes)
- Auto-connect 3-second delay for Cursor's async settings loading

## [0.1.0] - 2026-02-14

### Added
- Initial release
- 37 IDE commands: file ops, editor, language intelligence, git, testing, debug
- WebSocket Gateway connection with auto-reconnect
- Ed25519 device identity for secure pairing
- Path traversal prevention and workspace sandboxing
- Terminal command whitelist
- Status bar indicator
