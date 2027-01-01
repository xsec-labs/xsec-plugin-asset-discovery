import { test } from "node:test";
import assert from "node:assert/strict";
import { loadFrontendModule } from "./frontend-module.mjs";

const utils = await loadFrontendModule("utils.ts");
const { createAssetDiscoveryApi } = await loadFrontendModule("host.ts");
const consoleModule = await loadFrontendModule("collection-console.tsx");
const { collectionBucket, statusLabel } = utils;
const { mergeLogPage, stabilizeLiveLegacyPage } = consoleModule;

const line = (text, extra = {}) => ({ timestamp: "2026-12-07T10:00:00Z", direction: "out", text, ...extra });

test("run statuses fold into the four filter buckets, case and spacing ignored", () => {
  assert.equal(collectionBucket("running"), "running");
  assert.equal(collectionBucket("starting"), "running");
  assert.equal(collectionBucket(" Done "), "completed");
  assert.equal(collectionBucket("error"), "failed");
  assert.equal(collectionBucket("canceled"), "cancelled");
  assert.equal(collectionBucket("queued"), "other");
});

test("status labels are Chinese for known buckets and pass unknown values through", () => {
  assert.equal(statusLabel("running"), "进行中");
  assert.equal(statusLabel("completed"), "已完成");
  assert.equal(statusLabel("failed"), "失败");
  assert.equal(statusLabel("stopped"), "已停止");
  assert.equal(statusLabel("queued"), "queued");
  assert.equal(statusLabel(""), "未知");
});

test("appending a log page keeps lines already shown and adds only the new ones", () => {
  const current = { lines: [line("a"), line("b")], next_cursor: "c2" };
  const next = { lines: [line("b"), line("c")], next_cursor: "c3" };
  const merged = mergeLogPage(current, next, "c2", true, false);
  assert.deepEqual(merged.lines.map(item => item.text), ["a", "b", "c"]);
  assert.equal(merged.next_cursor, "c3");
  assert.equal(merged.truncated, false);
});

test("merging the latest page puts its lines first and keeps the cursor it was asked with", () => {
  const current = { lines: [line("b"), line("c")], truncated: true };
  const next = { lines: [line("a"), line("b")], next_cursor: "n1" };
  const merged = mergeLogPage(current, next, "c0", false, true);
  assert.deepEqual(merged.lines.map(item => item.text), ["a", "b", "c"]);
  assert.equal(merged.next_cursor, "c0");
  assert.equal(merged.truncated, true);
});

test("without a current page the next page is returned unchanged", () => {
  const next = { lines: [line("x")], next_cursor: "n" };
  assert.equal(mergeLogPage(undefined, next, "c", true, true), next);
});

test("live legacy lines keep the identity they had on the previous poll", () => {
  const current = { lines: [line("a", { legacy: true, identity: "id-a" }), line("b", { legacy: true, identity: "id-b" })] };
  const next = { lines: [line("a", { legacy: true }), line("b", { legacy: true }), line("c", { legacy: true })] };
  const counter = { current: 0 };
  const stabilized = stabilizeLiveLegacyPage(current, next, counter);
  assert.deepEqual(stabilized.lines.map(item => item.identity), ["id-a", "id-b", "legacy-live-1"]);
  assert.equal(counter.current, 1);
});

test("a page without legacy lines is passed through untouched", () => {
  const next = { lines: [line("a", { identity: "id-a" })] };
  assert.equal(stabilizeLiveLegacyPage(undefined, next, { current: 0 }), next);
});

test("the log of a running task longer than one page is shown from its first line", async () => {
  // Desktop answers the two log methods differently while a task runs: host.discovery.runs.get keeps
  // only the last logLines lines and gives no cursor, host.subagents.get returns everything.
  const all = Array.from({ length: 120 }, (_, index) => `line-${index}`);
  const host = { request: async (method, params) => {
    if (method === "host.subagents.get") return { lines: all, next_cursor: null, truncated: false };
    if (method === "host.discovery.runs.get") return { log: { lines: all.slice(-params.logLines), next_cursor: null, truncated: true } };
    throw new Error(`unexpected ${method}`);
  } };
  const page = await createAssetDiscoveryApi(host).logs("run-1");
  assert.deepEqual(page.lines.map(item => item.text), all);
  assert.equal(page.truncated, false);
});
