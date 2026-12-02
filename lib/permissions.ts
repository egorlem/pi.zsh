/**
 * Permission gate for the `zsh` tool.
 *
 * Tool annotations are only a hint for permission extensions. Checking bash
 * alone leaves zsh able to bypass that gate, so this hook inspects script,
 * args, and the target file, and asks for confirmation on dangerous
 * constructs.
 *
 * The dialog shows the matched line with a little context, not the head of the
 * file: for a 500-line script the first 1200 characters say nothing about why
 * the call was flagged.
 *
 * This is not a sandbox: the filesystem, the network, and privileges remain
 * those of Pi.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

const LIMIT_BYTES = 128 * 1024;

/** Lines of context kept on each side of the match. */
const CONTEXT_LINES = 2;
/** Longest line shown; zsh one-liners can be thousands of characters. */
const MAX_LINE_CHARS = 200;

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

/** One inspected input: the tool's `script`, its `args`, or a `file`. */
export interface Segment {
  /** What to show in the dialog: `script`, `args`, or `file: /abs/path`. */
  label: string;
  text: string;
}

export interface DangerHit {
  pattern: RegExp;
  label: string;
  /** 1-based line number of the match inside the segment. */
  lineNumber: number;
  /** Dialog body: label, numbered context, and the pattern that fired. */
  preview: string;
}

/**
 * The gate is opt-in: Pi's philosophy is full access by default, so the hook
 * stays out of the way unless settings.json turns it on.
 */
function isEnabled(pi: ExtensionAPI): boolean {
  const settings = pi.getSettings() as { zshPermissionGate?: unknown };
  return settings.zshPermissionGate === true;
}

/** Collect every input the gate inspects, keeping the source label. */
export async function collectSegments(
  input: Record<string, unknown>,
  cwd: string,
): Promise<Segment[]> {
  const segments: Segment[] = [];

  if (typeof input.script === "string") {
    segments.push({ label: "script", text: input.script });
  }

  if (Array.isArray(input.args)) {
    const args = input.args.filter((arg): arg is string => typeof arg === "string");
    if (args.length > 0) segments.push({ label: "args", text: args.join("\n") });
  }

  if (typeof input.file === "string") {
    const path = resolve(cwd, input.file);
    try {
      const info = await stat(path);
      if (info.isFile() && info.size <= LIMIT_BYTES) {
        segments.push({ label: `file: ${path}`, text: await readFile(path, "utf8") });
      }
    } catch {
      // A missing or unreadable file is not this hook's problem: execute
      // reports it with its own [file] label.
    }
  }

  return segments;
}

function clip(line: string): string {
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
}

/** Convert a character offset to a 0-based line index. */
function lineIndexAt(text: string, offset: number): number {
  let line = 0;
  for (let index = 0; index < offset; index++) {
    if (text[index] === "\n") line++;
  }
  return line;
}

function buildPreview(segment: Segment, pattern: RegExp, offset: number): DangerHit {
  const lines = segment.text.split("\n");
  const hit = lineIndexAt(segment.text, offset);
  const from = Math.max(0, hit - CONTEXT_LINES);
  const to = Math.min(lines.length - 1, hit + CONTEXT_LINES);
  const width = String(to + 1).length;

  const numbered: string[] = [];
  for (let index = from; index <= to; index++) {
    const number = String(index + 1).padStart(width, " ");
    const marker = index === hit ? ">" : " ";
    numbered.push(`${marker} ${number} │ ${clip(lines[index])}`);
  }

  return {
    pattern,
    label: segment.label,
    lineNumber: hit + 1,
    preview: `${segment.label} · line ${hit + 1}\n${numbered.join("\n")}\n\nPattern: ${pattern}`,
  };
}

/** First dangerous construct across all segments, as a readable preview. */
export function describeDanger(segments: Segment[]): DangerHit | undefined {
  for (const segment of segments) {
    for (const pattern of DANGEROUS) {
      const match = pattern.exec(segment.text);
      if (match) return buildPreview(segment, pattern, match.index);
    }
  }
  return undefined;
}

export function registerZshPermissionGate(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "zsh") return undefined;
    if (!isEnabled(pi)) return undefined;

    const input = (event.input ?? {}) as Record<string, unknown>;
    const hit = describeDanger(await collectSegments(input, ctx.cwd));
    if (!hit) return undefined;

    if (!ctx.hasUI) {
      return {
        block: true,
        reason: `[permission] dangerous zsh command blocked: no UI for confirmation (${hit.label} line ${hit.lineNumber})`,
      };
    }

    const allowed = await ctx.ui.confirm("Allow dangerous zsh command?", hit.preview);

    if (!allowed) {
      return { block: true, reason: "[permission] blocked by user" };
    }

    return undefined;
  });
}
