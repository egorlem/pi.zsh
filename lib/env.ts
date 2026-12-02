/**
 * Environment for zsh child processes.
 *
 * Two startup modes. `interactive` (default) reproduces the user's shell, the
 * way Pi itself gives full access by default. `isolated` inherits the host
 * environment like the built-in bash tool but keeps zsh startup out: ZDOTDIR and TMPDIR are
 * temporary and host FPATH is removed, so the user's .zshenv, .zshrc, and
 * completion path cannot leak into the child. `interactive` keeps the user's
 * ZDOTDIR and FPATH and runs the shell with -i, which is what `fpath`,
 * aliases, and completions need. HOME stays the real user home in both, and
 * the system /etc/zshenv is always read because we do not pass -f/-d.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { resolveExistingDirectory } from "./paths.ts";

/** `plain` is for parsing and deterministic output; `tty` is for themes and prompt colors. */
export type Profile = "plain" | "tty";

/**
 * `isolated` starts a clean shell: temporary ZDOTDIR, host FPATH removed, no
 * user startup files. `interactive` reproduces the user's own shell: their
 * ZDOTDIR and FPATH, `.zshenv` and `.zshrc` read, so `fpath`, aliases, and
 * functions look the way the user sees them.
 */
export type StartupMode = "isolated" | "interactive";

export interface EnvOptions {
  profile: Profile;
  startup?: StartupMode;
  shellPath?: string;
  home?: string;
  zdotdir?: string;
  path?: string;
  extra?: Record<string, string>;
}

export interface EnvContext {
  env: Record<string, string>;
  cleanup: () => Promise<void>;
}

function hostEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  return env;
}

/**
 * Build the zsh child environment and its temp directories.
 *
 * The host env is inherited, then HOME/ZDOTDIR/TMPDIR and the profile are
 * applied. `cleanup()` removes only the generated temp root; user-provided
 * HOME/ZDOTDIR are validated but never deleted.
 */
export async function createEnvContext(options: EnvOptions): Promise<EnvContext> {
  const root = await mkdtemp(join(tmpdir(), "pi-zsh-"));

  try {
    const tempZdotdir = join(root, "zdotdir");
    const tempTmpdir = join(root, "tmpdir");
    await Promise.all([
      mkdir(tempZdotdir, { recursive: true }),
      mkdir(tempTmpdir, { recursive: true }),
    ]);

    const hostEnv = hostEnvironment();
    const hostHome = hostEnv.HOME ?? homedir();
    const startup: StartupMode = options.startup ?? "interactive";

    // Isolated mode must not leak the host completion path; interactive mode
    // keeps it, because the user's own shell sees exactly this value.
    if (startup === "isolated") delete hostEnv.FPATH;

    const home = options.home
      ? resolveExistingDirectory(process.cwd(), options.home, "home")
      : hostHome;
    // A temporary ZDOTDIR hides user .zshenv/.zshrc while system startup still
    // works. Interactive mode keeps the user's own value instead, so their
    // startup files are read; an empty value falls back to HOME, zsh's default.
    const zdotdir = options.zdotdir
      ? resolveExistingDirectory(process.cwd(), options.zdotdir, "zdotdir")
      : startup === "isolated"
        ? tempZdotdir
        : hostEnv.ZDOTDIR?.trim() || undefined;

    // plain: deterministic parsing/Dumb terminal. tty: themes and prompt colors.
    const profileEnv: Record<string, string> =
      options.profile === "plain"
        ? {
            TERM: "dumb",
            NO_COLOR: "1",
            LC_ALL: "C",
            COLUMNS: "200",
            LINES: "50",
          }
        : {
            TERM: "xterm-256color",
            COLORTERM: "truecolor",
            COLUMNS: "80",
            LINES: "24",
          };

    // Host env first, then isolation overrides, profile, and explicit extras.
    const baseEnv = { ...hostEnv };
    if (options.profile === "tty") {
      // A host NO_COLOR would disable the colors this profile exists for.
      // Delete it before extras so an explicit env override can restore it.
      delete baseEnv.NO_COLOR;
    }

    const env: Record<string, string> = {
      ...baseEnv,
      HOME: home,
      ...(zdotdir ? { ZDOTDIR: zdotdir } : {}),
      TMPDIR: tempTmpdir,
      HISTFILE: "/dev/null",
      PATH: options.path ?? hostEnv.PATH ?? "/usr/local/bin:/usr/bin:/bin",
      SHELL: options.shellPath ?? hostEnv.SHELL ?? "zsh",
      ...profileEnv,
      ...options.extra,
    };

    return {
      env,
      cleanup: () => rm(root, { recursive: true, force: true }),
    };
  } catch (error) {
    // Do not leak the temp root when setup fails halfway through.
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
