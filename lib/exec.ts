/**
 * Low-level zsh process runner.
 *
 * Why: the tool needs a direct spawn (no bash -c), a clean env, bounded output,
 * a hard timeout, and process-group cleanup. This module owns only process
 * mechanics; schema and user-facing formatting live in tools/zsh.ts.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

function isExecutableFile(path: string): boolean {
  try {
    return (
      (statSync(path, { throwIfNoEntry: false })?.isFile() ?? false) &&
      (accessSync(path, constants.X_OK), true)
    );
  } catch {
    return false;
  }
}

function isZshBinary(path: string): boolean {
  const name = basename(path);
  return (name === "zsh" || name.startsWith("zsh-")) && isExecutableFile(path);
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

// Fallback when Pi settings do not provide a zsh path. Discovery is host-side;
// the child zsh still gets a clean env.
const AUTO_ZSH_CANDIDATES = [
  process.env.SHELL,
  "/usr/bin/zsh",
  "/bin/zsh",
  "/usr/local/bin/zsh",
  "/opt/homebrew/bin/zsh",
  "/home/linuxbrew/.linuxbrew/bin/zsh",
  join(homedir(), ".local/bin/zsh"),
].filter((path): path is string => Boolean(path));

/**
 * Resolve the zsh binary.
 *
 * An explicitly configured `zshPath` is strict: if it is not an executable
 * zsh, fail instead of silently falling back. Auto-detection happens only
 * when the setting is absent or empty.
 */
export function resolveZshPath(configuredPath?: string): string {
  const configured = configuredPath?.trim();
  
  if (configured) {
    const expanded = expandHome(configured);
    if (!isZshBinary(expanded)) {
      throw new Error(`[zshPath] not an executable zsh: ${expanded}`);
    }
    return expanded;
  }

  const detected = [...new Set(AUTO_ZSH_CANDIDATES)].find(isZshBinary);
  
  if (!detected) {
    throw new Error(
      "[zsh] zsh not found (tried $SHELL and common system paths)",
    );
  }
  return detected;
}

/** Inputs for a single zsh child process. */
export interface RunOptions {
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  zshPath?: string;
  maxBytes?: number;
  signal?: AbortSignal;
}

/** Normalized process result; `signal` is set when zsh died from a signal. */
export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  killed: boolean;
  truncated: boolean;
  durationMs: number;
  signal: NodeJS.Signals | null;
}

class BoundedBuffer {
  // Keep both ends: help output needs the head, errors and summaries need the
  // tail. The middle is dropped with a byte-count marker.
  private head: Buffer[] = [];
  private tail: Buffer[] = [];
  private headBytes = 0;
  private tailBytes = 0;
  private received = 0;
  private headLimit: number;
  private tailLimit: number;

  constructor(headLimit: number, tailLimit: number) {
    this.headLimit = Math.max(1, headLimit);
    this.tailLimit = Math.max(1, tailLimit);
  }

  push(chunk: Buffer): void {
    this.received += chunk.length;

    let offset = 0;
    if (this.headBytes < this.headLimit) {
      const take = Math.min(chunk.length, this.headLimit - this.headBytes);
      this.head.push(chunk.subarray(0, take));
      this.headBytes += take;
      offset = take;
    }

    if (offset < chunk.length) {
      const rest = chunk.subarray(offset);
      this.tail.push(rest);
      this.tailBytes += rest.length;

      while (this.tailBytes > this.tailLimit && this.tail.length > 0) {
        const excess = this.tailBytes - this.tailLimit;
        const first = this.tail[0];
        if (!first) break;
        if (first.length <= excess) {
          this.tail.shift();
          this.tailBytes -= first.length;
        } else {
          this.tail[0] = first.subarray(excess);
          this.tailBytes -= excess;
        }
      }
    }
  }

  get truncated(): boolean {
    return this.received > this.headBytes + this.tailBytes;
  }

  toString(): string {
    const head = Buffer.concat(this.head);
    const tail = Buffer.concat(this.tail);
    const dropped = this.received - this.headBytes - this.tailBytes;
    const parts: Buffer[] = [head];

    if (dropped > 0) {
      parts.push(Buffer.from(`\n… [truncated ${dropped} bytes] …\n`));
    }

    parts.push(tail);
    return Buffer.concat(parts).toString("utf8");
  }
}

function killGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;

  // Negative pid targets the process group created by detached: true. Fall back
  // to the direct child on platforms without POSIX process groups.
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // Fall through to killing the direct child.
    }
  }

  try {
    process.kill(pid, signal);
  } catch {
    // The process is already gone.
  }
}

/**
 * Run zsh with an explicit argv and env. No shell interpolation is involved.
 *
 * The child gets at most `maxBytes` per stream, a hard timeout, and abort
 * support. On timeout/abort the whole process group is terminated.
 */
export async function runZsh(
  argv: string[],
  options: RunOptions,
): Promise<RunResult> {
  const zshPath = resolveZshPath(options.zshPath);

  const cwdInfo = statSync(options.cwd, { throwIfNoEntry: false });
  if (!cwdInfo?.isDirectory()) {
    throw new Error(`cwd is not a directory: ${options.cwd}`);
  }

  // Per-stream cap: the model gets at most ~128 KiB, split between head/tail.
  const maxBytes = options.maxBytes ?? 128 * 1024;
  const half = Math.floor(maxBytes / 2);
  const stdout = new BoundedBuffer(half, half);
  const stderr = new BoundedBuffer(half, half);
  const startedAt = Date.now();

  return await new Promise<RunResult>((resolvePromise, rejectPromise) => {
    let killed = false;
    let settled = false;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const child = spawn(zshPath, argv, {
      cwd: options.cwd,
      env: options.env,
      // Close stdin so `read`/`cat` cannot hang the tool.
      stdio: ["ignore", "pipe", "pipe"],
      // Process group makes timeout/abort kill descendants, not just zsh.
      detached: process.platform !== "win32",
    });

    const terminate = (): void => {
      killed = true;
      killGroup(child.pid, "SIGTERM");
      // Give zsh a chance to clean up, then force-kill its process group.
      forceKillTimer = setTimeout(() => {
        killGroup(child.pid, "SIGKILL");
      }, 5000);
      forceKillTimer.unref();
    };

    const timeout = setTimeout(terminate, options.timeoutMs);
    timeout.unref();

    if (options.signal?.aborted) {
      terminate();
    }

    const onAbort = (): void => terminate();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      options.signal?.removeEventListener("abort", onAbort);
      rejectPromise(error);
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      options.signal?.removeEventListener("abort", onAbort);

      resolvePromise({
        // Signal termination has no exit code; 128 is the shell convention.
        exitCode: code ?? (signal ? 128 : -1),
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        killed,
        truncated: stdout.truncated || stderr.truncated,
        durationMs: Date.now() - startedAt,
        signal: signal ?? null,
      });
    });
  });
}
