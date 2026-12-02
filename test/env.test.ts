import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { createEnvContext } from "../lib/env.ts";

const TEMP_PREFIX = "pi-zsh-";

/** Run a callback with temporary host env values and always restore them. */
async function withHostEnv<T>(
  values: Record<string, string | undefined>,
  callback: () => Promise<T>,
): Promise<T> {
  const previous = new Map<string, string | undefined>();

  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  try {
    return await callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function listPiTempRoots(): Promise<string[]> {
  return (await readdir(tmpdir()))
    .filter((name) => name.startsWith(TEMP_PREFIX))
    .sort();
}

test("plain profile applies deterministic terminal settings", async (t) => {
  const context = await createEnvContext({ profile: "plain", startup: "isolated" });
  t.after(context.cleanup);

  const { env } = context;
  assert.equal(env.TERM, "dumb");
  assert.equal(env.NO_COLOR, "1");
  assert.equal(env.LC_ALL, "C");
  assert.equal(env.COLUMNS, "200");
  assert.equal(env.LINES, "50");
  assert.equal(env.HISTFILE, "/dev/null");
  assert.equal(env.HOME, process.env.HOME ?? homedir());

  assert.ok(env.ZDOTDIR.startsWith(join(tmpdir(), TEMP_PREFIX)));
  assert.equal(dirname(env.ZDOTDIR), dirname(env.TMPDIR));
  assert.ok((await stat(env.ZDOTDIR)).isDirectory());
  assert.ok((await stat(env.TMPDIR)).isDirectory());
});

test("host environment is inherited and extra values win", async (t) => {
  await withHostEnv({ PI_ZSH_TEST_HOST: "host-value" }, async () => {
    const context = await createEnvContext({
      profile: "plain",
      shellPath: "/test/bin/zsh",
      path: "/test/bin",
      extra: {
        PI_ZSH_TEST_HOST: "extra-value",
        COLUMNS: "123",
      },
    });
    t.after(context.cleanup);

    assert.equal(context.env.PI_ZSH_TEST_HOST, "extra-value");
    assert.equal(context.env.COLUMNS, "123");
    assert.equal(context.env.PATH, "/test/bin");
    assert.equal(context.env.SHELL, "/test/bin/zsh");
  });
});

test("HOME, PATH, and SHELL fall back when host values are absent", async (t) => {
  await withHostEnv(
    { HOME: undefined, PATH: undefined, SHELL: undefined },
    async () => {
      const context = await createEnvContext({ profile: "plain" });
      t.after(context.cleanup);

      assert.equal(context.env.HOME, homedir());
      assert.equal(context.env.PATH, "/usr/local/bin:/usr/bin:/bin");
      assert.equal(context.env.SHELL, "zsh");
    },
  );
});

test("isolated startup removes host FPATH", async (t) => {
  await withHostEnv({ FPATH: "/host/functions" }, async () => {
    const context = await createEnvContext({ profile: "plain", startup: "isolated" });
    t.after(context.cleanup);

    assert.equal(context.env.FPATH, undefined);
  });
});

test("interactive startup is the default and keeps the user shell", async (t) => {
  await withHostEnv(
    { ZDOTDIR: "/host/zdotdir", FPATH: "/host/functions" },
    async () => {
      const context = await createEnvContext({ profile: "plain" });
      t.after(context.cleanup);

      assert.equal(context.env.ZDOTDIR, "/host/zdotdir");
      assert.equal(context.env.FPATH, "/host/functions");
    },
  );
});

test("tty profile removes host NO_COLOR and allows an explicit override", async (t) => {
  await withHostEnv({ NO_COLOR: "1" }, async () => {
    const context = await createEnvContext({ profile: "tty" });
    t.after(context.cleanup);

    assert.equal(context.env.NO_COLOR, undefined);
    assert.equal(context.env.TERM, "xterm-256color");
    assert.equal(context.env.COLORTERM, "truecolor");
    assert.equal(context.env.COLUMNS, "80");
    assert.equal(context.env.LINES, "24");

    const overridden = await createEnvContext({
      profile: "tty",
      extra: { NO_COLOR: "0" },
    });
    t.after(overridden.cleanup);

    assert.equal(overridden.env.NO_COLOR, "0");
  });
});

test("custom home and zdotdir are resolved and preserved by cleanup", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "env-test-"));
  const home = join(fixture, "home");
  const zdotdir = join(fixture, "zdotdir");
  await Promise.all([mkdir(home), mkdir(zdotdir)]);

  try {
    const context = await createEnvContext({
      profile: "plain",
      home,
      zdotdir: relative(process.cwd(), zdotdir),
    });

    assert.equal(context.env.HOME, home);
    assert.equal(context.env.ZDOTDIR, zdotdir);

    await context.cleanup();

    assert.ok((await stat(home)).isDirectory());
    assert.ok((await stat(zdotdir)).isDirectory());
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test("cleanup removes the generated temp root", async () => {
  const context = await createEnvContext({ profile: "plain", startup: "isolated" });
  const root = dirname(context.env.ZDOTDIR);

  await context.cleanup();

  await assert.rejects(access(root));
});

test("cleanup removes the temp root in interactive mode too", async () => {
  const context = await createEnvContext({ profile: "plain", startup: "interactive" });
  const root = dirname(context.env.TMPDIR);

  await context.cleanup();

  await assert.rejects(access(root));
});

test("invalid home and zdotdir are labeled and do not leak temp roots", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "env-test-"));
  const before = await listPiTempRoots();

  try {
    await assert.rejects(
      createEnvContext({ profile: "plain", home: join(fixture, "missing-home") }),
      /\[home\] not a directory/,
    );
    assert.deepEqual(await listPiTempRoots(), before);

    await assert.rejects(
      createEnvContext({
        profile: "plain",
        zdotdir: join(fixture, "missing-zdotdir"),
      }),
      /\[zdotdir\] not a directory/,
    );
    assert.deepEqual(await listPiTempRoots(), before);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test("isolated startup drops host ZDOTDIR and FPATH", async () => {
  await withHostEnv({ ZDOTDIR: "/tmp/host-zdotdir", FPATH: "/tmp/host-fpath" }, async () => {
    const context = await createEnvContext({ profile: "plain", startup: "isolated" });

    try {
      assert.equal(context.env.FPATH, undefined);
      assert.notEqual(context.env.ZDOTDIR, "/tmp/host-zdotdir");
      assert.match(context.env.ZDOTDIR ?? "", /pi-zsh-.+[\\/]zdotdir$/);
    } finally {
      await context.cleanup();
    }
  });
});

test("interactive startup keeps host ZDOTDIR and FPATH", async () => {
  await withHostEnv({ ZDOTDIR: "/tmp/host-zdotdir", FPATH: "/tmp/host-fpath" }, async () => {
    const context = await createEnvContext({ profile: "plain", startup: "interactive" });

    try {
      assert.equal(context.env.ZDOTDIR, "/tmp/host-zdotdir");
      assert.equal(context.env.FPATH, "/tmp/host-fpath");
    } finally {
      await context.cleanup();
    }
  });
});

test("interactive startup without host ZDOTDIR lets zsh fall back to HOME", async () => {
  await withHostEnv({ ZDOTDIR: undefined }, async () => {
    const context = await createEnvContext({ profile: "plain", startup: "interactive" });

    try {
      assert.equal(context.env.ZDOTDIR, undefined);
      assert.equal(context.env.HOME, process.env.HOME ?? homedir());
    } finally {
      await context.cleanup();
    }
  });
});
