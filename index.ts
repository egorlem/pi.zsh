/**
 * zsh extension entry point.
 *
 * Registers the non-interactive `zsh` tool, its permission gate, and the
 * `/zsh` command that turns the gate on or off. PTY and completion tools were
 * removed from the active extension; their code remains in git history
 * (commit 08276f1) for a later, smaller reintroduction.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerZshSettingsCommand } from "./commands/zsh-settings.ts";
import { registerZshPermissionGate } from "./lib/permissions.ts";
import { registerZshTool } from "./tools/zsh.ts";

export default function zshExtension(pi: ExtensionAPI): void {
  registerZshTool(pi);
  registerZshPermissionGate(pi);
  registerZshSettingsCommand(pi);
}
