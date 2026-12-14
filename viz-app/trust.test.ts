import { expect, test } from "bun:test";
import * as fields from "./okf-fields";

const generated = { by: "agent/1", at: "2026-06-26" };
const human = { by: "human:k", at: "2026-06-25T23:59:59.999Z" };
const equal = { by: "team:ops", at: "2026-06-25T20:00:00-04:00" };

test("only current checks count, including equality across UTC offsets", () => {
  expect(fields.trustTier({ generated, verified: human })).toBe("unverified");
  expect(fields.trustTier({ generated, verified: [human, equal] })).toBe("machine-confirmed");
  expect(fields.trustTier({ generated, verified: [equal, { ...human, at: new Date(generated.at) }] })).toBe(
    "human-reviewed",
  );
  expect(fields.trustTier({ timestamp: generated.at, verified: human })).toBe("human-reviewed");
});

test("sub-millisecond changes cannot be rounded into current reviews or overdue deadlines", () => {
  const at = "2026-06-26T00:00:00.0002Z";
  const fm = { generated: { ...generated, at } };
  expect(fields.trustTier({ ...fm, verified: { ...human, at: "2026-06-26T00:00:00.0001Z" } })).toBe("unverified");
  expect(fields.trustTier({ ...fm, verified: { ...human, at: "2026-06-26T00:00:00.00020Z" } })).toBe("human-reviewed");
  expect(fields.isStale({ stale_after: at }, new Date(generated.at))).toBe(false);
});

test("invalid and incomplete verification events never elevate trust", () => {
  for (const verified of [{}, { by: human.by }, { at: human.at }, { ...human, at: "soon" }, { ...human, by: "human:" }])
    expect(fields.trustTier({ verified })).toBe("unverified");
  expect(fields.trustTier({ generated: { ...generated, at: "bad" }, verified: human })).toBe("unverified");
});

test("actor schemes accept opaque ids but only human: gives human trust", () => {
  for (const by of ["team:x", "process:job", "org.unit+qa:dept/42:x", "agent/v1", "Human:x"]) {
    expect(fields.isActor(by)).toBe(true);
    expect(fields.trustTier({ verified: { by, at: generated.at } })).toBe("machine-confirmed");
  }
  for (const bad of [null, "human:", "human:  ", "a b/c", "/1", "agent/", ":id", "bare"])
    expect(fields.isActor(bad)).toBe(false);
});

test("timestamps accept native dates and RFC 3339 calendar dates and instants only", () => {
  expect(fields.okfTimestamp("1970-01-01")).toBe(0);
  expect(fields.okfTimestamp("1970-01-01t02:00:00.123456+02:00")).toBe(123);
  expect(fields.okfTimestamp("2000-02-29T00:00:00z")).toBe(Date.UTC(2000, 1, 29));
  expect(fields.okfTimestamp(new Date(0))).toBe(0);
  for (const v of [
    null,
    0,
    new Date(NaN),
    "2025-02-29",
    "1900-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-1-1",
    "2026-01-01 00:00:00Z",
    "2026-01-01T00:00Z",
    "2026-01-01T00:00:00",
    "2026-01-01T24:00:00Z",
    "2026-01-01T00:00:00+0000",
    "2026-01-01T00:00:00+24:00",
    "June 30",
  ])
    expect(fields.okfTimestamp(v)).toBeNull();
});

test("native generated and stale dates compare at the instant; malformed deadlines are not fresh", () => {
  const at = new Date(generated.at);
  expect(fields.generatedAt({ generated: { ...generated, at } })).toBe(at.toISOString());
  expect(fields.trustTier({ generated: { ...generated, at }, verified: human })).toBe("unverified");
  expect(fields.isStale({ stale_after: at }, at)).toBe(true);
  for (const stale_after of [false, {}, "2099-02-29"]) expect(fields.isStale({ stale_after }, at)).toBe(true);
  expect(fields.statusOf({ status: false })).toBe("unknown");
});

test("empty values are absent; singleton normalization is limited to four list keys", () => {
  for (const v of [null, "", []]) {
    expect(fields.str({ key: v }, "key")).toBeUndefined();
    expect(fields.list({ tags: v }, "tags")).toBeUndefined();
    expect(fields.statusOf({ status: v })).toBe("stable");
    expect(fields.isStale({ stale_after: v })).toBe(false);
    expect(fields.trustTier({ generated: v, verified: human })).toBe("human-reviewed");
  }
  for (const [k, v] of Object.entries({
    tags: "one,two",
    sources: { resource: "a" },
    verified: human,
    parameters: { name: "n" },
  }))
    expect(fields.list({ [k]: v }, k)).toEqual([v]);
  expect(fields.list({ custom: "a" }, "custom")).toBeUndefined();
  expect(fields.list({ custom: ["a"] }, "custom")).toEqual(["a"]);
});

test("path fields include singleton sources and only deprecated replacements", () => {
  const fm = { sources: { resource: "a.md" }, superseded_by: "/b.md" };
  for (const status of [undefined, "draft", "stable", "other"])
    expect(fields.pathFieldValues({ ...fm, status })).toEqual(["a.md"]);
  expect(fields.pathFieldValues({ ...fm, status: "deprecated" })).toEqual(["a.md", "/b.md"]);
});
