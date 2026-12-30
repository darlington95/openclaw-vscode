import * as vscode from "vscode";
import { log, logWarn } from "./logger";

/** SecretStorage key for the gateway token (OS keychain-backed). */
export const GATEWAY_TOKEN_SECRET_KEY = "***";

let resolvedToken = "";

export function setResolvedToken(token: string): void {
  resolvedToken = token;
}

export function getResolvedToken(): string {
  return resolvedToken;
}

/**
 * Resolve the gateway token from VS Code SecretStorage (macOS Keychain /
 * Windows DPAPI / Linux Secret Service). Migrates a legacy plaintext
 * `openclaw.gatewayToken` setting on first run: copies it into SecretStorage
 * and removes the settings.json entry.
 */
export async function resolveGatewayToken(
  context: vscode.ExtensionContext
): Promise<string> {
  const cfg = vscode.workspace.getConfiguration("openclaw");
  const legacy = cfg.get<string>("gatewayToken", "");
  try {
    const secret = await context.secrets.get(GATEWAY_TOKEN_SECRET_KEY);
    if (secret) {
      resolvedToken = secret;
      return secret;
    }
    if (legacy) {
      await context.secrets.store(GATEWAY_TOKEN_SECRET_KEY, legacy);
      resolvedToken = legacy;
      log("Migrated gatewayToken from settings.json to secure storage");
      try {
        await cfg.update(
          "gatewayToken",
          undefined,
          vscode.ConfigurationTarget.Global
        );
      } catch (cleanupErr) {
        // Migration succeeded; a leftover legacy entry is harmless
        // (the secret wins) and will be retried on next activation.
        logWarn(
          `Kept legacy gatewayToken setting after migration cleanup failed: ${cleanupErr}`
        );
      }
      return legacy;
    }
  } catch (err) {
    // SecretStorage unavailable (e.g. corrupted store): never block
    // activation — fall back to the legacy setting when present.
    logWarn(`SecretStorage unavailable, using settings fallback: ${err}`);
    resolvedToken = legacy;
    return legacy;
  }
  resolvedToken = "";
  return "";
}

export interface OpenClawConfig {
  gatewayHost: string;
  gatewayPort: number;
  gatewayTls: boolean;
  autoConnect: boolean;
  displayName: string;
  readOnly: boolean;
  confirmWrites: boolean;
  terminalEnabled: boolean;
  terminalAllowlist: string[];
  commandTimeout: number;
  // Agent
  agentEnabled: boolean;
  agentCliPath: string;
  agentDefaultMode: string;
  agentDefaultModel: string;
  agentTimeoutMs: number;
}

export function getConfig(): OpenClawConfig {
  const cfg = vscode.workspace.getConfiguration("openclaw");
  return {
    gatewayHost: cfg.get<string>("gatewayHost", "127.0.0.1"),
    gatewayPort: cfg.get<number>("gatewayPort", 18789),
    gatewayTls: cfg.get<boolean>("gatewayTls", false),
    autoConnect: cfg.get<boolean>("autoConnect", false),
    displayName: cfg.get<string>("displayName", "VS Code"),
    readOnly: cfg.get<boolean>("readOnly", false),
    confirmWrites: cfg.get<boolean>("confirmWrites", false),
    terminalEnabled: cfg.get<boolean>("terminal.enabled", false),
    terminalAllowlist: cfg.get<string[]>("terminal.allowlist", [
      "git", "npm", "pnpm", "npx", "node", "tsc",
    ]),
    commandTimeout: cfg.get<number>("commandTimeout", 90),
    agentEnabled: cfg.get<boolean>("agent.enabled", false),
    agentCliPath: cfg.get<string>("agent.cliPath", "agent"),
    agentDefaultMode: cfg.get<string>("agent.defaultMode", "agent"),
    agentDefaultModel: cfg.get<string>("agent.defaultModel", ""),
    agentTimeoutMs: cfg.get<number>("agent.timeoutMs", 300000),
  };
}
