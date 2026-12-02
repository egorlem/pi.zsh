/**
 * `/zsh` — settings for the zsh tool.
 *
 * One switch for now: the permission gate. The TUI uses the same `SettingsList`
 * widget Pi's own `/settings` is built on, so Enter and Space cycle the value
 * in place and the theme matches.
 *
 * Pi has no setter for extension keys, so the command writes
 * `<agent-dir>/settings.json` itself and reads it back. A running session keeps
 * settings in memory (`pi.getSettings()` returns a copy) and `/reload` re-reads
 * them, so every message says that.
 *
 * Arguments: `on`, `off`, `show`. Without arguments and with a UI it opens the
 * list.
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { DynamicBorder, getAgentDir, getSettingsListTheme } from "@earendil-works/pi-coding-agent";
import { Container, SettingsList, type SettingItem } from "@earendil-works/pi-tui";
import { join } from "node:path";
import type { StartupMode } from "../lib/env.ts";
import { readZshStartupSetting } from "../lib/settings.ts";
import { patchSettingsFile, readSettingsFile } from "../lib/settings-write.ts";

const COMMAND = "zsh";
const GATE = "gate";
const GATE_LABEL = "Permission gate";
const GATE_HINT = "Ask before dangerous zsh commands (off by default)";
const STARTUP = "startup";
const STARTUP_LABEL = "Startup";
const STARTUP_HINT = "interactive: your .zshrc, fpath, aliases; isolated: clean shell, temp ZDOTDIR, system fpath";

type Gate = boolean;

function gateEnabled(pi: ExtensionAPI): Gate {
  const settings = pi.getSettings() as { zshPermissionGate?: unknown };
  return settings.zshPermissionGate === true;
}

function onOff(value: Gate): string {
  return value ? "on" : "off";
}

function settingsFile(): string {
  return join(getAgentDir(), "settings.json");
}

type Patch = { zshPermissionGate?: Gate; zshStartup?: StartupMode };

/** Write the patch and read it back; returns an error message when the file disagrees. */
async function persist(patch: Patch): Promise<string | undefined> {
  const file = settingsFile();

  try {
    await patchSettingsFile(file, patch);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `[settings] cannot write ${file}: ${message}`;
  }

  const saved = await readSettingsFile(file);
  const mismatched = Object.entries(patch).filter(
    ([key, value]) => saved[key] !== value,
  );
  if (mismatched.length === 0) return undefined;

  const details = mismatched
    .map(([key, value]) => `${key}: expected ${String(value)}, found ${String(saved[key])}`)
    .join("; ");
  return `[settings] ${file} did not keep the value — ${details}`;
}

/** `ctx.ui.notify` is a no-op without a UI, so print mode gets stderr instead. */
function notify(ctx: ExtensionCommandContext, message: string): void {
  if (ctx.hasUI) {
    ctx.ui.notify(message, "info");
    return;
  }
  process.stderr.write(`${message}\n`);
}

function report(
  ctx: ExtensionCommandContext,
  current: Gate,
  startup: StartupMode,
): void {
  notify(
    ctx,
    `Permission gate: ${onOff(current)}\nStartup: ${startup}\nSettings: ${settingsFile()}`,
  );
}

/** Parse `on`/`off`/`show`; `undefined` is "no argument", `"unknown"` is a typo. */
function parseTarget(args: string): Gate | "show" | "unknown" | undefined {
  switch (args.trim().toLowerCase()) {
    case "":
      return undefined;
    case "on":
    case "enable":
    case "true":
      return true;
    case "off":
    case "disable":
    case "false":
      return false;
    case "show":
    case "status":
      return "show";
    default:
      return "unknown";
  }
}

function savedMessage(patch: Patch): string {
  const parts = Object.entries(patch).map(([key, value]) => `${key}: ${String(value)}`);
  return `${parts.join(", ")} — saved to ${settingsFile()}. Run /reload to apply.`;
}

function menuItems(current: Gate, startup: StartupMode): SettingItem[] {
  return [
    {
      id: GATE,
      label: GATE_LABEL,
      description: `${GATE_HINT} (applies after /reload)`,
      currentValue: onOff(current),
      values: ["on", "off"],
    },
    {
      id: STARTUP,
      label: STARTUP_LABEL,
      description: `${STARTUP_HINT} (applies after /reload)`,
      currentValue: startup,
      values: ["isolated", "interactive"],
    },
  ];
}

/**
 * Open the list. Every change is written immediately, like Pi's own settings;
 * the writes are serialized so the last toggle wins even when they overlap.
 */
async function openMenu(
  ctx: ExtensionCommandContext,
  current: Gate,
  startup: StartupMode,
): Promise<{ saved?: Patch; error?: string }> {
  let saved: Patch | undefined;
  let error: string | undefined;
  let pending = Promise.resolve();

  await ctx.ui.custom<void>((_tui, theme, _keybindings, done) => {
    const list = new SettingsList(
      menuItems(current, startup),
      10,
      getSettingsListTheme(),
      (id, value) => {
        const patch: Patch =
          id === GATE
            ? { zshPermissionGate: value === "on" }
            : id === STARTUP
              ? { zshStartup: value as StartupMode }
              : {};
        if (Object.keys(patch).length === 0) return;
        pending = pending.then(async () => {
          const failure = await persist(patch);
          if (failure) error = failure;
          else {
            saved = { ...saved, ...patch };
            error = undefined;
          }
        });
      },
      () => done(undefined),
    );

    // Same frame as Pi's own /settings: a border above and below the list.
    // The colour is passed explicitly because jiti gives this module its own
    // copy of the theme module, where the global theme is undefined.
    const border = () => new DynamicBorder((text) => theme.fg("border", text));
    const frame = new Container();
    frame.addChild(border());
    frame.addChild(list);
    frame.addChild(border());

    return {
      render: (width: number) => frame.render(width),
      handleInput: (data: string) => list.handleInput(data),
      invalidate: () => frame.invalidate(),
    };
  });

  await pending;
  return { saved, error };
}

export function registerZshSettingsCommand(pi: ExtensionAPI): void {
  pi.registerCommand(COMMAND, {
    description: "Settings for the zsh tool",
    handler: async (args, ctx) => {
      const current = gateEnabled(pi);
      let startup: StartupMode;
      try {
        startup = readZshStartupSetting(pi);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return notify(ctx, message);
      }

      const target = parseTarget(args);

      if (target === "unknown") {
        return notify(ctx, "usage: /zsh [on|off|show] — without arguments it opens the settings list");
      }
      if (target === "show") return report(ctx, current, startup);

      if (target === undefined) {
        if (!ctx.hasUI) return report(ctx, current, startup);
        const { saved, error } = await openMenu(ctx, current, startup);
        if (error) return notify(ctx, error);
        if (saved === undefined) return;
        return notify(ctx, savedMessage(saved));
      }

      const error = await persist({ zshPermissionGate: target });
      if (error) return notify(ctx, error);
      return notify(ctx, savedMessage({ zshPermissionGate: target }));
    },
  });
}
