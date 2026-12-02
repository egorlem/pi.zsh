import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { StartupMode } from "./env.ts";

const STARTUP_MODES: readonly StartupMode[] = ["isolated", "interactive"];

/**
 * Read the extension-specific `zshPath` setting.
 *
 * Settings schema allows additional properties, but the typed Settings
 * interface is Pi's. A present non-string value is a configuration error.
 */
export function readZshPathSetting(pi: ExtensionAPI): string | undefined {
  const settings = pi.getSettings() as { zshPath?: unknown };
  const value = settings.zshPath;

  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new Error("[zshPath] must be a string");
  }

  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * Read the extension-specific `zshStartup` setting.
 *
 * Missing or empty means `interactive`, the full-access default. An unknown
 * value is a configuration error: silently falling back would hide a typo.
 */
export function readZshStartupSetting(pi: ExtensionAPI): StartupMode {
  const settings = pi.getSettings() as { zshStartup?: unknown };
  const value = settings.zshStartup;

  if (value === undefined || value === null) return "interactive";
  if (typeof value !== "string") {
    throw new Error("[zshStartup] must be a string");
  }

  const trimmed = value.trim();
  if (trimmed === "") return "interactive";
  if (!STARTUP_MODES.includes(trimmed as StartupMode)) {
    throw new Error(
      `[zshStartup] must be one of ${STARTUP_MODES.join(", ")}, got ${trimmed}`,
    );
  }
  return trimmed as StartupMode;
}
