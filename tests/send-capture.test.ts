import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFixture } from "./fixture.ts";

// 模拟模型服务不校验图片内容，任意 data:image/ 前缀即可。
const IMAGE = "data:image/png;base64,iVBORw0KGgo=";

test("快捷键截图追加到手机当前打开的对话，未上报时新建", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-capture-"));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  t.after(async () => {
    await fixture?.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  fixture = await createFixture(directory);
  const model = fixture.chat.models().find((item) => item.configured)!;
  fixture.chat.setDefaultModel(model.id);

  const conversation = fixture.chat.create("当前对话");
  fixture.chat.setCurrentConversation(conversation.id);
  const appended = await fixture.chat.sendCapture("pattern_reasoning", IMAGE);
  assert.equal(appended.appended, true);
  assert.equal(appended.conversationId, conversation.id);
  assert.equal(fixture.chat.list().length, 1); // 没有新建对话
  assert.equal(fixture.chat.history(conversation.id).length, 2);
  // 绑定的提示词作为系统消息带给模型。
  assert.equal(fixture.requests.at(-1)?.messages?.[0]?.role, "system");

  // 手机没有打开任何对话时，快捷键退回“新建对话”。
  fixture.chat.setCurrentConversation(null);
  const created = await fixture.chat.sendCapture("pattern_reasoning", IMAGE);
  assert.equal(created.appended, false);
  assert.equal(fixture.chat.list().length, 2);
  assert.notEqual(created.conversationId, conversation.id);

  // 上报不存在的对话会被拒绝。
  assert.throws(() => fixture.chat.setCurrentConversation("missing"), /对话不存在/);
});

test("自定义提示词内容作为系统提示词随快捷键截图发送", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-prompt-svc-"));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  t.after(async () => {
    await fixture?.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  fixture = await createFixture(directory);
  const model = fixture.chat.models().find((item) => item.configured)!;
  fixture.chat.setDefaultModel(model.id);
  const prompts = fixture.chat.savePrompt(undefined, {
    name: "自定义提示",
    description: "测试用",
    content: "请只输出最终答案，不要解释。",
  });
  const custom = prompts.at(-1)!;
  assert.equal(custom.custom, true);

  await fixture.chat.sendCapture(custom.id, IMAGE);
  const request = fixture.requests.at(-1)!;
  assert.equal(request.messages?.[0]?.role, "system");
  assert.match(String(request.messages?.[0]?.content), /只输出最终答案/);
});
