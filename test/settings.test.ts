import assert from "node:assert/strict";
import test from "node:test";
import {
  readZshPathSetting,
  readZshStartupSetting,
} from "../lib/settings.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Minimal host stub: the readers only need `getSettings()`. */
function hostWith(settings: Record<string, unknown>): ExtensionAPI {
  return { getSettings: () => settings } as unknown as ExtensionAPI;
}

test("zshStartup defaults to interactive", () => {
  assert.equal(readZshStartupSetting(hostWith({})), "interactive");
  assert.equal(readZshStartupSetting(hostWith({ zshStartup: "" })), "interactive");
  assert.equal(readZshStartupSetting(hostWith({ zshStartup: null })), "interactive");
});

test("zshStartup accepts the two documented modes", () => {
  assert.equal(readZshStartupSetting(hostWith({ zshStartup: "isolated" })), "isolated");
  assert.equal(readZshStartupSetting(hostWith({ zshStartup: " interactive " })), "interactive");
});

test("zshStartup rejects an unknown mode instead of falling back", () => {
  assert.throws(
    () => readZshStartupSetting(hostWith({ zshStartup: "user" })),
    /\[zshStartup\] must be one of isolated, interactive, got user/,
  );
  assert.throws(
    () => readZshStartupSetting(hostWith({ zshStartup: true })),
    /\[zshStartup\] must be a string/,
  );
});

test("zshPath stays optional and trimmed", () => {
  assert.equal(readZshPathSetting(hostWith({})), undefined);
  assert.equal(readZshPathSetting(hostWith({ zshPath: "  " })), undefined);
  assert.equal(readZshPathSetting(hostWith({ zshPath: " /usr/bin/zsh " })), "/usr/bin/zsh");
  assert.throws(
    () => readZshPathSetting(hostWith({ zshPath: 1 })),
    /\[zshPath\] must be a string/,
  );
});
