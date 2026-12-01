/**
 * Path validation with stable error sections.
 *
 * The zsh tool validates cwd/file/home/zdotdir before spawning. Sync stats keep
 * the execute path simple, and labels become error prefixes such as [cwd] or
 * [file] so the model can tell which input failed.
 */
import { statSync } from "node:fs";
import { resolve } from "node:path";

/** Normalize an unknown thrown value for tool-facing error messages. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statOrFail(absolute: string, label: string) {
  try {
    return statSync(absolute, { throwIfNoEntry: false });
  } catch (error) {
    throw new Error(`[${label}] cannot access ${absolute}: ${errorMessage(error)}`);
  }
}

/** Resolve against `base` and require an existing directory. */
export function resolveExistingDirectory(
  base: string,
  path: string,
  label: string,
): string {
  const absolute = resolve(base, path);
  if (!statOrFail(absolute, label)?.isDirectory()) {
    throw new Error(`[${label}] not a directory: ${absolute}`);
  }
  return absolute;
}

/** Resolve against `base` and require an existing regular file. */
export function resolveExistingFile(
  base: string,
  path: string,
  label: string,
): string {
  const absolute = resolve(base, path);
  if (!statOrFail(absolute, label)?.isFile()) {
    throw new Error(`[${label}] not a file: ${absolute}`);
  }
  return absolute;
}
