/**
 * Permission gate для тула `zsh`.
 *
 * Аннотации тула — только подсказка для permission-расширений. Если сам zsh
 * не проверять, он обходит gate, написанный только для bash. Этот hook
 * смотрит script/args/file и просит подтверждение на опасные конструкции.
 *
 * Это не sandbox: файловая система, сеть и права остаются правами Pi.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

const LIMIT_BYTES = 128 * 1024;

const DANGEROUS = [
  /\brm\s+(-[a-zA-Z]*[rf]|--recursive|--force)/i,
  /\bsudo\b/i,
  /\bdoas\b/i,
  /\bmkfs(\.|\s|$)/i,
  /\bdd\b[^\n]*\bof=/i,
  /\b(chmod|chown)\b[^\n]*\b777\b/i,
  /\b(shutdown|reboot|poweroff|halt)\b/i,
  /\bsystemctl\s+(start|stop|restart|disable|enable|mask)\b/i,
  />\s*\/dev\/sd[a-z]/i,
];

function isEnabled(pi: ExtensionAPI): boolean {
  const settings = pi.getSettings() as { zshPermissionGate?: unknown };
  return settings.zshPermissionGate !== false;
}

async function collectText(
  input: Record<string, unknown>,
  cwd: string,
): Promise<string> {
  const parts: string[] = [];

  if (typeof input.script === "string") parts.push(input.script);
  if (Array.isArray(input.args)) {
    parts.push(input.args.filter((arg): arg is string => typeof arg === "string").join("\n"));
  }

  if (typeof input.file === "string") {
    const path = resolve(cwd, input.file);
    try {
      const info = await stat(path);
      if (info.isFile() && info.size <= LIMIT_BYTES) {
        parts.push(await readFile(path, "utf8"));
      }
    } catch {
      // Файл может отсутствовать или быть нечитаемым. Это не задача
      // permission gate — пусть execute вернёт свою ошибку [file].
    }
  }

  return parts.join("\n");
}

export function registerZshPermissionGate(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "zsh") return undefined;
    if (!isEnabled(pi)) return undefined;

    const input = (event.input ?? {}) as Record<string, unknown>;
    const text = await collectText(input, ctx.cwd);
    const match = DANGEROUS.find((pattern) => pattern.test(text));
    if (!match) return undefined;

    const preview = text.trim().slice(0, 1200);

    if (!ctx.hasUI) {
      return {
        block: true,
        reason:
          "[permission] dangerous zsh command blocked: no UI for confirmation",
      };
    }

    const allowed = await ctx.ui.confirm(
      "Allow dangerous zsh command?",
      `${preview}\n\nPattern: ${match}`,
    );

    if (!allowed) {
      return { block: true, reason: "[permission] blocked by user" };
    }

    return undefined;
  });
}
