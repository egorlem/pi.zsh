/**
 * Minimal settings.json writing for extension keys Pi has no setter for.
 *
 * Pi exposes `pi.getSettings()` (a read-only copy of the effective settings)
 * and per-field setters only for its own keys, so `zshPath` and
 * `zshPermissionGate` have to be written as plain JSON. This module keeps that
 * write small and predictable: read, merge the given keys, write a sibling
 * temp file, rename it into place.
 *
 * It deliberately does not resolve paths and does not know about Pi: callers
 * pass the settings file path, which keeps this testable without the host.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Read a settings file; a missing or empty file is an empty object. */
export async function readSettingsFile(path: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }

  if (raw.trim() === "") return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${path} is not valid JSON: ${message}`);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path} does not contain a JSON object`);
  }

  return parsed as Record<string, unknown>;
}

/**
 * Merge `patch` into the settings file, keeping every other key.
 *
 * The write goes through a temp file in the same directory, so a crash cannot
 * leave a half-written settings.json behind. Formatting is two-space JSON with
 * a trailing newline, the same shape Pi writes.
 */
export async function patchSettingsFile(
  path: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const settings = await readSettingsFile(path);
  const next = { ...settings, ...patch };

  const temp = `${path}.${process.pid}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  await rename(temp, path);
}
