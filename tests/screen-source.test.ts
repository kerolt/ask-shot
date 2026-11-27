import assert from "node:assert/strict";
import test from "node:test";
import { pickSource } from "../src/main/screen-source.ts";

function source(id: string, name: string, displayId: string) {
  return {
    id,
    name,
    display_id: displayId,
    thumbnail: { isEmpty: () => false },
  };
}

test("display_id 可用时按显示器精确匹配", () => {
  const sources = [
    source("screen:0:0", "Screen 1", "111"),
    source("screen:1:0", "Screen 2", "222"),
  ];
  assert.equal(pickSource(sources, "222", 1)?.id, "screen:1:0");
  assert.equal(pickSource(sources, "111", 0)?.id, "screen:0:0");
});

test("Windows 上 display_id 为空时按 Screen 序号回退", () => {
  const sources = [
    source("screen:0:0", "Screen 1", ""),
    source("screen:1:0", "Screen 2", ""),
  ];
  assert.equal(pickSource(sources, "222", 1)?.id, "screen:1:0");
  assert.equal(pickSource(sources, "111", 0)?.id, "screen:0:0");
});

test("名称没有序号时按返回顺序回退，最后兜底第一块屏", () => {
  const sources = [
    source("screen:0:0", "Entire screen", ""),
    source("screen:1:0", "AskShot", ""),
  ];
  assert.equal(pickSource(sources, "222", 1)?.id, "screen:1:0");
  assert.equal(pickSource(sources, "999", 5)?.id, "screen:0:0");
  assert.equal(pickSource([], "999", 0), undefined);
});
