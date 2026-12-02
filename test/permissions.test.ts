import assert from "node:assert/strict";
import { test } from "node:test";
import { describeDanger, type Segment } from "../lib/permissions.ts";

function numbered(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}`).join("\n");
}

test("points at the matched line, not at the head of the file", () => {
  const text = `${numbered("# comment", 300)}\nrm -rf -- "$tmp"\ntail`;
  const hit = describeDanger([{ label: "file: /tmp/long.zsh", text }]);

  assert.ok(hit);
  assert.equal(hit.lineNumber, 301);
  assert.match(hit.preview, /^file: \/tmp\/long\.zsh · line 301\n/);
  assert.match(hit.preview, /\n> 301 │ rm -rf -- "\$tmp"\n/);
  assert.doesNotMatch(hit.preview, /# comment 1\n/);
});

test("keeps two lines of context and the pattern", () => {
  const text = `a\nb\nsudo rm /x\nc\nd`;
  const hit = describeDanger([{ label: "script", text }]);

  assert.ok(hit);
  assert.equal(hit.lineNumber, 3);
  assert.equal(
    hit.preview,
    'script · line 3\n  1 │ a\n  2 │ b\n> 3 │ sudo rm /x\n  4 │ c\n  5 │ d\n\nPattern: /\\bsudo\\b/i',
  );
});

test("clips very long lines", () => {
  const text = `echo ${"x".repeat(500)} rm -rf /tmp/y`;
  const hit = describeDanger([{ label: "script", text }]);

  assert.ok(hit);
  assert.match(hit.preview, /…\n/);
  assert.ok(hit.preview.split("\n")[1].length < 220);
});

test("returns nothing when the inputs are clean", () => {
  assert.equal(describeDanger([{ label: "script", text: "print -r -- ok" }]), undefined);
  assert.equal(describeDanger([]), undefined);
});

test("reports the segment that matched", () => {
  const segments: Segment[] = [
    { label: "script", text: "print -r -- ok" },
    { label: "args", text: "rm -rf /tmp/x" },
    { label: "file: /tmp/x.zsh", text: "mkfs.ext4 /dev/sdz" },
  ];
  const hit = describeDanger(segments);

  assert.ok(hit);
  assert.equal(hit.label, "args");
});
