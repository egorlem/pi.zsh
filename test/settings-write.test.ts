import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { patchSettingsFile, readSettingsFile } from "../lib/settings-write.ts";

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "settings-write-test-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a missing file reads as empty and is created by a patch", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "settings.json");

    assert.deepEqual(await readSettingsFile(path), {});
    await patchSettingsFile(path, { zshPermissionGate: false });
    assert.deepEqual(await readSettingsFile(path), { zshPermissionGate: false });
  });
});

test("patching keeps every other key and the file shape", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "settings.json");
    const original = {
      theme: "gwz",
      defaultTools: ["+zsh"],
      terminal: { showTerminalProgress: true },
    };
    await writeFile(path, `${JSON.stringify(original, null, 2)}\n`, "utf8");

    await patchSettingsFile(path, { zshPermissionGate: true });

    const raw = await readFile(path, "utf8");
    assert.equal(
      raw,
      `${JSON.stringify({ ...original, zshPermissionGate: true }, null, 2)}\n`,
    );
  });
});

test("an empty file is treated as an empty object", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "settings.json");
    await writeFile(path, "\n  \n", "utf8");

    await patchSettingsFile(path, { zshPermissionGate: false });
    assert.deepEqual(await readSettingsFile(path), { zshPermissionGate: false });
  });
});

test("invalid JSON is reported instead of being overwritten", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "settings.json");
    await writeFile(path, "{ theme: gwz", "utf8");

    await assert.rejects(
      () => patchSettingsFile(path, { zshPermissionGate: false }),
      /is not valid JSON/,
    );
    assert.equal(await readFile(path, "utf8"), "{ theme: gwz");
  });
});

test("a JSON array is rejected", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "settings.json");
    await writeFile(path, "[]", "utf8");

    await assert.rejects(
      () => patchSettingsFile(path, { zshPermissionGate: false }),
      /does not contain a JSON object/,
    );
  });
});

test("no temp file is left behind", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "settings.json");
    await patchSettingsFile(path, { zshPermissionGate: false });

    const { readdir } = await import("node:fs/promises");
    assert.deepEqual(await readdir(dir), ["settings.json"]);
  });
});
