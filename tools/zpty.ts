/**
 * `zpty` tool: interactive zsh harness backed by zsh/zpty.
 *
 * This is for work that needs a real TTY: ZLE widgets, prompt rendering,
 * precmd/preexec hooks, and TAB-driven completion tests. The zpty session is
 * driven by a generated zsh script; user input is passed through files, not
 * interpolated into shell code.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Profile } from "../lib/env.ts";
import { resolveZshPath, runZsh, type RunResult } from "../lib/exec.ts";
import { errorMessage } from "../lib/paths.ts";
import { readZshPathSetting } from "../lib/settings.ts";
import { resolveToolCwd, resolveToolEnv } from "../lib/tool-env.ts";

const DEFAULT_PROFILE: Profile = "tty";
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_WAIT_MS = 200;

const stepSchema = Type.Object({
  send: Type.Optional(
    Type.String({
      description: "Text to send to the interactive shell, followed by Enter.",
    }),
  ),
  waitMs: Type.Optional(
    Type.Integer({
      minimum: 0,
      maximum: 10_000,
      description: "How long to collect output after sending. Default: 200.",
    }),
  ),
  expect: Type.Optional(
    Type.String({ description: "Output must contain this substring." }),
  ),
  reject: Type.Optional(
    Type.String({ description: "Output must not contain this substring." }),
  ),
});

const parameters = Type.Object({
  setup: Type.Optional(
    Type.String({
      description:
        "zsh code sent to the interactive shell before steps, for example a `source theme.zsh`.",
    }),
  ),
  steps: Type.Optional(
    Type.Array(stepSchema, {
      description:
        "Interactive steps: send input, collect output, optionally assert expect/reject.",
    }),
  ),
  cwd: Type.Optional(
    Type.String({ description: "Working directory. Defaults to the session cwd." }),
  ),
  timeoutMs: Type.Optional(
    Type.Integer({
      minimum: 1000,
      maximum: 300000,
      description: "Overall timeout in milliseconds. Default: 60000.",
    }),
  ),
  profile: Type.Optional(
    Type.Union([Type.Literal("plain"), Type.Literal("tty")], {
      description:
        "Environment profile. Default: tty, because this tool is for interactive shell work.",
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

type ZptyParameters = Static<typeof parameters>;
type PtyStep = Static<typeof stepSchema>;

interface StepResult {
  index: number;
  ok: boolean;
  output: string;
  send?: string;
  error?: string;
}

const HARNESS = String.raw`
zmodload zsh/zpty 2>/dev/null || { print -r -- "__PI_"$PI_PTY_TOKEN"_UNAVAILABLE__"; exit 77; }
zmodload zsh/zselect 2>/dev/null

dir=$PI_PTY_DIR
token=$PI_PTY_TOKEN
count=$1
prefix="__PI_"$token

zpty z 'zsh -f -i' 2>/dev/null || { print -r -- $prefix"_UNAVAILABLE__"; exit 77; }

drain() {
  local chunk
  while zpty -r -t z chunk 2>/dev/null; do :; done
}

read_for() {
  local ms=$1
  local i=0
  local loops=$(( ms / 10 ))
  local out='' chunk
  if (( loops < 1 )); then loops=1; fi
  while (( i < loops )); do
    if zpty -r -t z chunk 2>/dev/null; then
      out+=$chunk
    else
      zselect -t 1
      (( i++ ))
    fi
  done
  print -r -- "$out"
}

zpty -w -n z 'PROMPT=""; RPROMPT=""; PS1=""; PS2=""; unsetopt zle_bracketed_paste'
zpty -w -n z $'\n'
read_for 300 >/dev/null
drain

zpty -w -n z "print -r -- '__PI_"$token"_READY__'"
zpty -w -n z $'\n'
probe=$(read_for 2000)
if [[ $probe != *$prefix"_READY__"* ]]; then
  print -r -- $prefix"_PROBE_FAILED__"
  zpty -d z
  exit 78
fi
print -r -- $prefix"_READY__"

if [[ -f $dir/setup ]]; then
  setup=$(<"$dir/setup")
  if [[ -n $setup ]]; then
    zpty -w -n z "$setup"
    zpty -w -n z $'\n'
    print -r -- $prefix"_SETUP_BEGIN__"
    read_for 1500
    print -r -- $prefix"_SETUP_END__"
  fi
fi

integer i
for (( i = 0; i < count; i++ )); do
  print -r -- $prefix"_STEP_"$i"_BEGIN__"
  waitms=200
  if [[ -f $dir/step$i.wait ]]; then
    waitms=$(<"$dir/step$i.wait")
  fi
  if [[ -f $dir/step$i.send ]]; then
    send=$(<"$dir/step$i.send")
    zpty -w -n z "$send"
    zpty -w -n z $'\n'
  fi
  read_for "$waitms"
  print -r -- $prefix"_STEP_"$i"_END__"
done

zpty -d z
`;

function section(text: string, begin: string, end: string): string | undefined {
  const start = text.indexOf(begin);
  if (start < 0) return undefined;

  const bodyStart = start + begin.length;
  const bodyEnd = text.indexOf(end, bodyStart);
  if (bodyEnd < 0) return undefined;

  return text.slice(bodyStart, bodyEnd);
}

function buildText(
  backend: "zpty" | "none",
  probe: "ok" | "failed",
  exitCode: number,
  killed: boolean,
  truncated: boolean,
  durationMs: number,
  setupOutput: string | undefined,
  steps: StepResult[],
  error: string | undefined,
): string {
  const sections = [
    `pty: ${backend} · probe ${probe} · exit ${exitCode}${killed ? " · killed" : ""}${truncated ? " · truncated" : ""} · ${durationMs}ms`,
  ];

  if (error) sections.push(error);
  if (setupOutput) sections.push(`--- setup ---\n${setupOutput.replace(/\n$/, "")}`);

  for (const step of steps) {
    const header = `--- step ${step.index} ${step.ok ? "ok" : "failed"} ---`;
    const parts = [header];
    if (step.error) parts.push(step.error);
    if (step.output) parts.push(step.output.replace(/\n$/, ""));
    sections.push(parts.join("\n"));
  }

  return sections.join("\n\n");
}

async function writeStepFiles(
  dir: string,
  steps: PtyStep[],
): Promise<void> {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step) continue;

    if (step.send !== undefined) {
      await writeFile(join(dir, `step${index}.send`), step.send, "utf8");
    }
    await writeFile(
      join(dir, `step${index}.wait`),
      String(step.waitMs ?? DEFAULT_WAIT_MS),
      "utf8",
    );
  }
}

export function registerZptyTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "zpty",
    label: "Zsh PTY",
    description:
      "Run an interactive zsh under a PTY for ZLE widgets, prompt rendering, precmd/preexec hooks, and TAB-driven completion tests. Uses zsh/zpty; if it is unavailable, returns ptyBackend none instead of pretending to pass.",
    promptSnippet:
      "Run interactive zsh in a PTY for ZLE, prompt, hooks, and TAB tests",
    promptGuidelines: [
      "Use zpty only when a real TTY is required: ZLE, bindkey, zle widgets, prompt rendering, precmd/preexec hooks, or TAB-driven completion tests.",
      "Use zsh for non-interactive zsh scripts, source, zstyle, autoload, zmodload, and syntax checks; do not use a PTY for those.",
      "Use zpty steps to send input and assert output; setup runs before the steps in the same interactive shell.",
      "zpty uses zsh/zpty. If the backend is unavailable, report it as ptyBackend none instead of claiming the interactive check passed.",
    ],
    parameters,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true,
    },

    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const input = params as ZptyParameters;
      const steps = input.steps ?? [];
      const profile = input.profile ?? DEFAULT_PROFILE;
      const token = randomBytes(8).toString("hex");
      const prefix = `__PI_${token}`;
      const cwd = resolveToolCwd(ctx.cwd, input.cwd);
      const zshPath = resolveZshPath(readZshPathSetting(pi));

      const envContext = await resolveToolEnv(ctx.cwd, {
        profile,
        shellPath: zshPath,
        home: input.home,
        zdotdir: input.zdotdir,
        path: input.path,
        extra: input.env,
      });

      const controlDir = await mkdtemp(join(tmpdir(), "pi-zpty-"));

      try {
        if (input.setup) {
          await writeFile(join(controlDir, "setup"), input.setup, "utf8");
        }
        await writeStepFiles(controlDir, steps);

        let result: RunResult;
        try {
          result = await runZsh(
            ["-c", HARNESS, "zsh", String(steps.length)],
            {
              cwd,
              env: {
                ...envContext.env,
                PI_PTY_DIR: controlDir,
                PI_PTY_TOKEN: token,
              },
              timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
              zshPath,
              signal,
            },
          );
        } catch (error) {
          const message = `[zpty] ${errorMessage(error)}`;
          return {
            content: [{ type: "text" as const, text: message }],
            details: {
              ptyBackend: "none" as const,
              ptyProbe: "failed" as const,
              degraded: true,
              error: message,
              steps: [] as StepResult[],
            },
            isError: true,
          };
        }

        const unavailable = result.stdout.includes(`${prefix}_UNAVAILABLE__`);
        const probeFailed = result.stdout.includes(`${prefix}_PROBE_FAILED__`);
        const probeOk = !unavailable && !probeFailed && result.stdout.includes(`${prefix}_READY__`);

        const setupOutput = section(
          result.stdout,
          `${prefix}_SETUP_BEGIN__`,
          `${prefix}_SETUP_END__`,
        );

        const stepResults: StepResult[] = steps.map((step, index) => {
          const raw = section(
            result.stdout,
            `${prefix}_STEP_${index}_BEGIN__`,
            `${prefix}_STEP_${index}_END__`,
          );
          const output = raw ?? "";
          const missing = raw === undefined;
          const expectOk =
            step.expect === undefined || output.includes(step.expect);
          const rejectOk =
            step.reject === undefined || !output.includes(step.reject);

          let error: string | undefined;
          if (missing) error = "[output] step markers missing";
          else if (!expectOk) error = `[expect] ${JSON.stringify(step.expect)} not found`;
          else if (!rejectOk) error = `[reject] ${JSON.stringify(step.reject)} found`;

          return {
            index,
            ok: !missing && expectOk && rejectOk,
            output,
            send: step.send,
            ...(error ? { error } : {}),
          };
        });

        const backend: "zpty" | "none" = unavailable ? "none" : "zpty";
        const probe: "ok" | "failed" = probeOk ? "ok" : "failed";
        const ok =
          backend === "zpty" &&
          probeOk &&
          !result.killed &&
          !result.truncated &&
          result.exitCode === 0 &&
          stepResults.every((step) => step.ok);

        const failedSteps = stepResults.filter((step) => !step.ok);
        const error = unavailable
          ? "[zpty] zpty unavailable"
          : probeFailed
            ? "[zpty] zpty probe failed"
            : result.killed
              ? "[zpty] killed before completion"
              : result.truncated
                ? "[zpty] output truncated"
                : result.exitCode !== 0
                  ? `[zpty] harness exited ${result.exitCode}`
                  : failedSteps.length > 0
                    ? `[zpty] step assertions failed: ${failedSteps.map((step) => step.index).join(", ")}`
                    : undefined;

        return {
          content: [{
            type: "text" as const,
            text: buildText(
              backend,
              probe,
              result.exitCode,
              result.killed,
              result.truncated,
              result.durationMs,
              setupOutput,
              stepResults,
              error,
            ),
          }],
          details: {
            ptyBackend: backend,
            ptyProbe: probe,
            degraded: backend === "none",
            exitCode: result.exitCode,
            killed: result.killed,
            truncated: result.truncated,
            durationMs: result.durationMs,
            setupOutput,
            steps: stepResults,
            ...(error ? { error } : {}),
          },
          isError: !ok,
        };
      } finally {
        await rm(controlDir, { recursive: true, force: true }).catch(
          () => undefined,
        );
        await envContext.cleanup().catch(() => undefined);
      }
    },
  });
}
