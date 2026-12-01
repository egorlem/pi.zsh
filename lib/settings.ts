import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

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
