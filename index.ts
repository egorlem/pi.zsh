/**
 * zsh extension entry point.
 *
 * Only registers tools. Runtime logic lives in lib/ (environment, process
 * execution, path checks) and tools/ (tool schemas and orchestration).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerZshCompletionTool } from "./tools/zsh-completion.ts";
import { registerZptyTool } from "./tools/zpty.ts";
import { registerZshTool } from "./tools/zsh.ts";

export default function zshExtension(pi: ExtensionAPI): void {
  registerZshTool(pi);
  registerZptyTool(pi);
  registerZshCompletionTool(pi);
}
