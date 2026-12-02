/**
 * `zsh` tool: native zsh execution for zsh-specific work.
 *
 * This file owns the public schema and orchestration only:
 * validate input -> resolve cwd/env -> build argv -> run -> format result.
 * Process mechanics live in lib/exec.ts; environment setup in lib/env.ts.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import type { Profile, StartupMode } from "../lib/env.ts";
import { resolveZshPath, runZsh, type RunResult } from "../lib/exec.ts";
import { errorMessage, resolveExistingFile } from "../lib/paths.ts";
import { readZshPathSetting, readZshStartupSetting } from "../lib/settings.ts";
import { resolveToolCwd, resolveToolEnv } from "../lib/tool-env.ts";

const DEFAULT_PROFILE: Profile = "plain";
const DEFAULT_TIMEOUT_MS = 30_000;

// The schema is the public contract: validation and tool docs come from here.
const profileSchema = Type.Union([
  Type.Literal("plain"),
  Type.Literal("tty"),
]);

const parameters = Type.Object({
  script: Type.Optional(
    Type.String({
      description:
        "zsh code to execute. Provide exactly one of `script` or `file`.",
    }),
  ),
  file: Type.Optional(
    Type.String({
      description:
        "Path to a zsh script file. Provide exactly one of `script` or `file`.",
    }),
  ),
  args: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Positional arguments for the script: $1, $2, ... ($0 is `zsh` in script mode, or the file path in file mode).",
    }),
  ),
  cwd: Type.Optional(
    Type.String({ description: "Working directory. Defaults to the session cwd." }),
  ),
  timeoutMs: Type.Optional(
    Type.Integer({
      minimum: 1000,
      maximum: 300000,
      description: "Timeout in milliseconds. Default: 30000.",
    }),
  ),
  profile: Type.Optional(
    Type.Union([Type.Literal("plain"), Type.Literal("tty")], {
      description:
        "Environment profile. `plain` sets TERM=dumb and NO_COLOR=1 for parsing; `tty` sets a color terminal profile for themes and prompts. Default: plain.",
    }),
  ),
  env: Type.Optional(
    Type.Record(Type.String(), Type.String(), {
      description:
        "Explicit additions or overrides on top of the inherited host environment.",
    }),
  ),
  home: Type.Optional(
    Type.String({
      description:
        "Use this HOME instead of the host HOME. Useful for project fixtures and themes.",
    }),
  ),
  zdotdir: Type.Optional(
    Type.String({
      description:
        "Use this ZDOTDIR instead of the temporary one. Useful for startup fixtures.",
    }),
  ),
  path: Type.Optional(
    Type.String({
      description:
        "PATH for the zsh process. Default: inherited host PATH, or a minimal fallback.",
    }),
  ),
});

type ZshParameters = Static<typeof parameters>;

/** `script` and `file` are mutually exclusive; exactly one is required. */
function validateInput(input: ZshParameters): void {
  const hasScript = input.script !== undefined;
  const hasFile = input.file !== undefined;

  if (hasScript === hasFile) {
    throw new Error("[input] provide exactly one of `script` or `file`");
  }
}

/**
 * file mode: `zsh file args`; script mode: `zsh -c script zsh args`.
 * Interactive startup adds `-i`, which is what makes zsh read `.zshrc`.
 */
function buildArgv(
  input: ZshParameters,
  cwd: string,
  startup: StartupMode,
): string[] {
  const args = input.args ?? [];
  const leading = startup === "interactive" ? ["-i"] : [];

  if (input.file !== undefined) {
    const file = resolveExistingFile(cwd, input.file, "file");
    return [...leading, file, ...args];
  }

  return [...leading, "-c", input.script ?? "", "zsh", ...args];
}

/** Add the tool-level section to low-level zsh failures. */
async function runCommand(
  argv: string[],
  cwd: string,
  env: Record<string, string>,
  timeoutMs: number,
  zshPath: string | undefined,
  signal: AbortSignal | undefined,
): Promise<RunResult> {
  try {
    return await runZsh(argv, { cwd, env, timeoutMs, zshPath, signal });
  } catch (error) {
    throw new Error(`[zsh] ${errorMessage(error)}`);
  }
}

function trimTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value.slice(0, -1) : value;
}

/** Status line plus labeled stdout/stderr so the model can tell sections apart. */
function formatText(result: RunResult): string {
  const status = [
    `exit ${result.exitCode}`,
    result.killed ? "killed" : "",
    result.truncated ? "truncated" : "",
    `${result.durationMs}ms`,
  ]
    .filter(Boolean)
    .join(" · ");

  const sections = [status];
  if (result.stdout) {
    sections.push(`--- stdout ---\n${trimTrailingNewline(result.stdout)}`);
  }
  if (result.stderr) {
    sections.push(`--- stderr ---\n${trimTrailingNewline(result.stderr)}`);
  }

  return sections.join("\n\n");
}

/** `details` is for rendering/inspection; `isError` follows shell semantics. */
function buildToolResult(
  result: RunResult,
  cwd: string,
  profile: Profile,
  startup: StartupMode,
  zshPath: string | undefined,
) {
  return {
    content: [{ type: "text" as const, text: formatText(result) }],
    details: {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      killed: result.killed,
      truncated: result.truncated,
      durationMs: result.durationMs,
      signal: result.signal,
      cwd,
      profile,
      startup,
      zshPath,
    },
    isError: result.exitCode !== 0 || result.killed,
  };
}

export function registerZshTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "zsh",
    label: "Zsh",
    description:
      "Execute zsh code natively, without bash parsing. Each call is a fresh zsh process. By default the shell is interactive (`zsh -i -c`): it reads the user's `.zshenv` and `.zshrc`, so their fpath, aliases, and functions are available. The extension setting `zshStartup: \"isolated\"` switches to a clean shell with a temporary ZDOTDIR and no user startup files; that is the user's choice, not a tool parameter. Use for zsh-only syntax, .zsh scripts, themes, prompt expansion, hooks, and completion tests.",
    promptSnippet:
      "Run zsh natively for zsh-only syntax, .zsh scripts, themes, prompt, hooks, and completion tests",
    promptGuidelines: [
      "Use zsh instead of bash when the code contains zsh-only syntax: ${(f)...}, ${(q-)...}, typeset -A, setopt, zmodload, zstyle, glob qualifiers, or $match.",
      "Use zsh to run .zsh files and zsh-heavy scripts such as veil modules, themes, prompt code, hooks, and completion harnesses.",
      "Use bash for ordinary shell commands, pipelines, file operations, git, docker, and external programs that do not need zsh semantics.",
      "Do not run zsh through bash -c; call the zsh tool directly.",
      "Each zsh call is stateless: variables, functions, aliases, and cwd do not persist between calls. Pass cwd explicitly.",
      "The zsh tool runs the user's own interactive shell by default, so fpath, aliases, and functions from their .zshrc apply.",
      "If fpath comes back with only system directories and the task depends on the user's completions or aliases, the user has switched `zshStartup` to \"isolated\"; say so instead of trying to work around it.",
    ],
    parameters,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true,
    },

    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const input = params as ZshParameters;

      // Validate before creating temp dirs or spawning anything.
      validateInput(input);

      const cwd = resolveToolCwd(ctx.cwd, input.cwd);
      const profile = input.profile ?? DEFAULT_PROFILE;
      // Extension setting wins; otherwise auto-detect. Do not reuse shellPath:
      // that key belongs to Pi's shell tool and may point to bash.
      const zshPath = resolveZshPath(readZshPathSetting(pi));
      // User-level choice, not a per-call parameter: the model should not pick
      // a startup mode on its own.
      const startup = readZshStartupSetting(pi);
      const envContext = await resolveToolEnv(ctx.cwd, {
        profile,
        startup,
        shellPath: zshPath,
        home: input.home,
        zdotdir: input.zdotdir,
        path: input.path,
        extra: input.env,
      });

      try {
        const argv = buildArgv(input, cwd, startup);
        const result = await runCommand(
          argv,
          cwd,
          envContext.env,
          input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          zshPath,
          signal,
        );

        return buildToolResult(result, cwd, profile, startup, zshPath);
      } finally {
        // Do not let a cleanup failure mask the command result.
        await envContext.cleanup().catch(() => undefined);
      }
    },
  });
}
