/**
 * `zsh_completion` — oracle for zsh completion files.
 *
 * Actions:
 * - list: run compinit for an fpath directory and list registered commands.
 * - register: check that a `_cmd` file is registered for a command.
 * - tab: type a line into an interactive zsh, send TAB, and capture the menu.
 *
 * list/register are non-interactive. tab uses the zpty tool because completion
 * is a ZLE feature; the result keeps raw output and a normalized `lines` view,
 * but does not pretend to extract an exact candidate array.
 */
import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import type { Profile } from "../lib/env.ts";
import { resolveZshPath, runZsh } from "../lib/exec.ts";
import { errorMessage, resolveExistingDirectory } from "../lib/paths.ts";
import { readZshPathSetting } from "../lib/settings.ts";
import { resolveToolCwd, resolveToolEnv } from "../lib/tool-env.ts";

const DEFAULT_PROFILE: Profile = "plain";
const DEFAULT_TIMEOUT_MS = 60_000;

const actions = Type.Union([
  Type.Literal("list"),
  Type.Literal("register"),
  Type.Literal("tab"),
]);

const parameters = Type.Object({
  action: actions,
  fpathDir: Type.Optional(
    Type.String({
      description:
        "Directory containing completion files such as _rpm-ostree. Required for all actions.",
    }),
  ),
  command: Type.Optional(
    Type.String({
      description:
        "Command name for register/list filtering, for example rpm-ostree.",
    }),
  ),
  line: Type.Optional(
    Type.String({
      description:
        "Line to type before TAB, for example `rpm-ostree -`. Required for tab.",
    }),
  ),
  expect: Type.Optional(
    Type.String({ description: "Output must contain this substring." }),
  ),
  reject: Type.Optional(
    Type.String({ description: "Output must not contain this substring." }),
  ),
  matcher: Type.Optional(
    Type.String({
      description:
        "Optional zstyle matcher-list value for the tab action, for example `m:{a-z}={A-Z}`.",
    }),
  ),
  cwd: Type.Optional(
    Type.String({ description: "Working directory. Defaults to the session cwd." }),
  ),
  timeoutMs: Type.Optional(
    Type.Integer({
      minimum: 1000,
      maximum: 300000,
      description: "Timeout in milliseconds. Default: 60000.",
    }),
  ),
});

type CompletionParameters = Static<typeof parameters>;
type CompletionAction = "list" | "register" | "tab";

// Non-interactive compinit query. Values come through argv/env, never through
// string interpolation, so spaces and quotes in paths are safe.
const QUERY = [
  "action=$1",
  "dir=$2",
  "cmd=$3",
  'fpath=("$dir" $fpath)',
  "autoload -Uz compinit",
  'compinit -u -d "$ZDOTDIR/.zcompdump" 2>/dev/null',
  'case $action in',
  "  list)",
  '    print -r -- "COMP=$_comps[$cmd]"',
  '    print -r -- "---COMPS---"',
  "    for name in ${(k)_comps}; do",
  "      fn=$_comps[$name]",
  '      src=$(whence -v "$fn" 2>/dev/null)',
  '      [[ $src == *"$dir"* ]] && print -r -- "$name"',
  "    done",
  "    ;;",
  "  register)",
  "    if [[ -z $_comps[$cmd] ]]; then",
  '      compdef "_$cmd" "$cmd" 2>/dev/null',
  "    fi",
  '    print -r -- "COMP=$_comps[$cmd]"',
  '    print -r -- "WHENCE=$(whence -v "_$cmd" 2>/dev/null)"',
  "    ;;",
  "esac",
  "exit 0",
].join("\n");

// Interactive completion setup. `PI_COMPLETION_*` are passed through zpty env.
const SETUP = [
  'fpath=("$PI_COMPLETION_FPATH" $fpath)',
  "autoload -Uz compinit",
  'compinit -u -d "$ZDOTDIR/.zcompdump" 2>/dev/null',
  "LISTMAX=0",
  "unsetopt menu_complete",
  "unsetopt automenu",
  "zstyle ':completion:*' menu no",
  "zstyle ':completion:*' list-prompt ''",
  "zstyle ':completion:*' verbose no",
  'if [[ -n $PI_COMPLETION_MATCHER ]]; then',
  '  zstyle \':completion:*\' matcher-list "$PI_COMPLETION_MATCHER"',
  "fi",
].join("\n");

function valueOf(text: string, prefix: string): string | undefined {
  const match = new RegExp(`^${prefix}(.*)$`, "m").exec(text);
  return match?.[1]?.trim();
}

function normalizeOutput(output: string): string {
  return output
    .replace(/\r/g, "")
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");
}

function listFromOutput(output: string): string[] {
  const marker = output.indexOf("---COMPS---");
  if (marker < 0) return [];
  return normalizeOutput(output.slice(marker + "---COMPS---".length))
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function requireFpathDir(input: CompletionParameters, cwd: string): string {
  if (!input.fpathDir) {
    throw new Error("[fpathDir] required");
  }
  return resolveExistingDirectory(cwd, input.fpathDir, "fpathDir");
}

function resultText(action: CompletionAction, data: Record<string, unknown>): string {
  return [`action: ${action}`, JSON.stringify(data, null, 2)].join("\n");
}

async function runQuery(
  pi: ExtensionAPI,
  input: CompletionParameters,
  action: "list" | "register",
  cwd: string,
) {
  const fpathDir = requireFpathDir(input, cwd);
  const zshPath = resolveZshPath(readZshPathSetting(pi));
  const envContext = await resolveToolEnv(cwd, {
    profile: DEFAULT_PROFILE,
    shellPath: zshPath,
    path: undefined,
    extra: undefined,
  });

  try {
    const result = await runZsh(
      ["-c", QUERY, "zsh", action, fpathDir, input.command ?? ""],
      {
        cwd,
        env: envContext.env,
        timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        zshPath,
      },
    );

    const comp = valueOf(result.stdout, "COMP=") ?? "";
    const whence = valueOf(result.stdout, "WHENCE=") ?? "";
    const commands = listFromOutput(result.stdout);

    if (action === "list") {
      const data = {
        fpathDir,
        command: input.command,
        comp: comp || undefined,
        commands,
        exitCode: result.exitCode,
        stderr: result.stderr || undefined,
      };
      return {
        content: [{ type: "text" as const, text: resultText(action, data) }],
        details: data,
        isError: result.exitCode !== 0,
      };
    }

    const data = {
      fpathDir,
      command: input.command,
      registered: comp !== "",
      comp: comp || undefined,
      whence: whence || undefined,
      exitCode: result.exitCode,
      stderr: result.stderr || undefined,
    };
    return {
      content: [{ type: "text" as const, text: resultText(action, data) }],
      details: data,
      isError: result.exitCode !== 0 || comp === "",
    };
  } catch (error) {
    throw new Error(`[zsh_completion] ${errorMessage(error)}`);
  } finally {
    await envContext.cleanup().catch(() => undefined);
  }
}

async function runTab(
  pi: ExtensionAPI,
  input: CompletionParameters,
  cwd: string,
  signal: AbortSignal | undefined,
  ctx: ExtensionToolContext,
) {
  if (!input.line) {
    throw new Error("[line] required for action=tab");
  }

  const fpathDir = requireFpathDir(input, cwd);
  const zshPath = resolveZshPath(readZshPathSetting(pi));
  const env: Record<string, string> = {
    PI_COMPLETION_FPATH: fpathDir,
  };
  if (input.matcher) env.PI_COMPLETION_MATCHER = input.matcher;

  // zpty owns the PTY and the raw keys. We send the line, then TAB twice:
  // the first TAB may insert a common prefix, the second lists candidates.
  const outcome = await ctx.executeTool(
    "zpty",
    {
      startup: "clean",
      profile: "plain",
      setup: SETUP,
      steps: [
        { keys: input.line, waitMs: 100 },
        { keys: "\t", waitMs: 800 },
        { keys: "\t", waitMs: 1200 },
      ],
      cwd,
      env,
      timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    },
    { signal },
  );

  const details = (outcome.result.details ?? {}) as {
    ptyBackend?: string;
    ptyProbe?: string;
    steps?: Array<{ output?: string; ok?: boolean }>;
    error?: string;
  };

  const steps = details.steps ?? [];
  const output = steps.map((step) => step.output ?? "").join("");
  const lines = normalizeOutput(output)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);

  const expectOk = input.expect === undefined || output.includes(input.expect);
  const rejectOk = input.reject === undefined || !output.includes(input.reject);
  const ok =
    !outcome.isError &&
    details.ptyBackend === "zpty" &&
    details.ptyProbe === "ok" &&
    expectOk &&
    rejectOk;

  const data = {
    ptyBackend: details.ptyBackend ?? "none",
    ptyProbe: details.ptyProbe ?? "failed",
    ok,
    output,
    lines,
    steps,
    ...(details.error ? { error: details.error } : {}),
    ...(expectOk ? {} : { expectError: `[expect] ${JSON.stringify(input.expect)} not found` }),
    ...(rejectOk ? {} : { rejectError: `[reject] ${JSON.stringify(input.reject)} found` }),
  };

  return {
    content: [{ type: "text" as const, text: resultText("tab", data) }],
    details: data,
    isError: !ok,
  };
}

export function registerZshCompletionTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "zsh_completion",
    label: "Zsh Completion",
    description:
      "Inspect and exercise zsh completion files. list shows compinit registrations, register checks a _cmd mapping, and tab types a line, sends TAB, and captures the interactive menu. Uses zpty for tab; no PTY fallback.",
    promptSnippet:
      "List, register, and TAB-test zsh completion files",
    promptGuidelines: [
      "Use zsh_completion before claiming a completion file works: register checks _comps and tab exercises a real TAB.",
      "Use list to inspect which commands are registered from an fpath directory; use register to verify one command.",
      "Use tab with a line such as `rpm-ostree -` and assert output with expect/reject; raw output is returned for inspection.",
      "zsh_completion tab uses zpty and has no fallback. If ptyBackend is none, report the interactive check as unavailable.",
    ],
    parameters,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true,
    },

    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const input = params as CompletionParameters;
      const action = input.action as CompletionAction;
      const cwd = resolveToolCwd(ctx.cwd, input.cwd);

      switch (action) {
        case "list":
        case "register":
          return await runQuery(pi, input, action, cwd);
        case "tab":
          return await runTab(pi, input, cwd, signal, ctx);
      }
    },
  });
}
