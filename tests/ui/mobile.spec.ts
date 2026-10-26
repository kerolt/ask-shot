import { expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFixture } from "../fixture.ts";
import type { Fixture, MessagePart } from "../fixture.ts";

let fixture: Fixture;
let directory: string;

test.beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "snap-ui-"));
  fixture = await createFixture(directory);
});
test.afterEach(async () => {
  // 每个用例都是独立浏览器上下文（= 一台新设备），配对有 8 台上限；
  // 用例间清理设备，避免后面的用例配对被拒。
  for (const device of fixture?.gateway.pairing.list() ?? [])
    fixture.gateway.revoke(device.id);
});
test.afterAll(async () => {
  await fixture?.stop();
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

function lastRequest(): {
  model?: string;
  messages?: Array<{ role: string; content: string | MessagePart[] }>;
} {
  return fixture.requests.at(-1) || {};
}

async function waitForReply(page: import("@playwright/test").Page, before: number): Promise<void> {
  await expect(page.locator(".markdown")).toHaveCount(before + 1, {
    timeout: 20000,
  });
}

function imageUrlsOf(message: {
  content: string | MessagePart[];
}): string[] {
  if (typeof message.content === "string") return [];
  return message.content
    .filter((part) => part.type === "image_url")
    .map((part) => part.image_url?.url || "")
    .map((url) => url.replace(/^data:image\/svg\+xml;base64,/, ""));
}

test("配对进入聊天页，发送问题收到流式 Markdown 回答", async ({ page }, testInfo) => {
  await page.goto(fixture.url + "/snap/pair");
  await expect(page.locator("h1")).toContainText("连接你的电脑");
  await page.screenshot({
    path: "test-results/pair-" + testInfo.project.name + ".png",
    fullPage: true,
  });

  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("拍下问题，开始提问")).toBeVisible();
  await page.screenshot({
    path: "test-results/chat-empty-" + testInfo.project.name + ".png",
    fullPage: true,
  });

  await page.locator("#chat-input").fill("请解释勾股定理");
  await page.locator("#snap-send").click();
  await expect(page.getByText("c = 5")).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".markdown .katex").first()).toBeVisible();
  await expect(page.locator(".markdown pre")).toBeVisible();
  await page.screenshot({
    path: "test-results/chat-answer-" + testInfo.project.name + ".png",
    fullPage: true,
  });

  const request = lastRequest();
  expect(request.model).toContain("mock-chat");
  const userMessage = request.messages?.at(-1);
  expect(userMessage?.role).toBe("user");
  expect(userMessage?.content).toBe("请解释勾股定理");

  await page.locator("#snap-history").click();
  await expect(page.locator("#snap-drawer")).toContainText("请解释勾股定理");
});

test("连续截屏多张编号有序，发送时图片顺序与编号一致", async ({ page }, testInfo) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });

  // 基座有两块屏幕，点击截屏会先弹屏幕选择。
  await page.locator("#snap-capture").click();
  await page.getByRole("button", { name: /第二块屏幕/ }).click();
  await expect(page.getByLabel("附件 1")).toBeVisible();
  await page.locator("#snap-capture").click();
  await page.getByRole("button", { name: /测试屏幕/ }).click();
  await expect(page.getByLabel("附件 2")).toBeVisible();
  await page.screenshot({
    path: "test-results/chat-attachments-" + testInfo.project.name + ".png",
    fullPage: true,
  });

  await page.locator("#chat-input").fill("两道题分别怎么解");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);

  const images = imageUrlsOf(lastRequest().messages?.at(-1) || { content: "" });
  expect(images.length).toBe(2);
  const decoded = images.map((image) =>
    Buffer.from(image, "base64").toString("utf8"),
  );
  expect(decoded[0]).toContain("Screen 2 / Capture 1");
  expect(decoded[1]).toContain("Screen 1 / Capture 2");
});

test("框选截图生成裁剪附件并发送", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.locator("#snap-crop").click();
  await expect(page.locator("#snap-crop-confirm")).toBeVisible();
  await page.locator("#snap-crop-confirm").click();
  await expect(page.getByLabel("附件 1")).toBeVisible();
  // 裁剪产物是 JPEG data URL。
  const src = await page.getByAltText("附件 1").getAttribute("src");
  expect(src?.startsWith("data:image/")).toBe(true);

  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  const images = imageUrlsOf(lastRequest().messages?.at(-1) || { content: "" });
  expect(images.length).toBe(1);
});

test("附件可删除与清空，10 秒内可撤销", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.locator("#snap-capture").click();
  await page.getByRole("button", { name: /测试屏幕/ }).click();
  await page.locator("#snap-capture").click();
  await page.getByRole("button", { name: /第二块屏幕/ }).click();
  await expect(page.getByLabel("附件 2")).toBeVisible();

  await page.getByLabel("删除附件 1").click();
  // 剩余附件按位置重新编号，原来的 2 号变为 1 号。
  await expect(page.getByLabel("附件 1")).toHaveCount(1);
  await expect(page.getByLabel("附件 2")).toHaveCount(0);
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(page.getByLabel("附件 1")).toBeVisible();
  await expect(page.getByLabel("附件 2")).toBeVisible();

  await page.getByRole("button", { name: "清空" }).click();
  await expect(page.getByLabel("附件 1")).toHaveCount(0);
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(page.getByLabel("附件 1")).toBeVisible();
  await expect(page.getByLabel("附件 2")).toBeVisible();
});

test("停止生成保留已输出的部分回答", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.locator("#chat-input").fill("慢速测试");
  await page.locator("#snap-send").click();
  await page.getByRole("button", { name: "停止" }).click({ timeout: 15000 });
  await expect(page.locator("#chat-input")).toBeEnabled({ timeout: 20000 });
  const aborted = fixture.closed.find((entry) => entry.slow);
  expect(aborted?.completed).toBe(false);

  // 重新打开该对话，部分回答已保存。
  await page.reload();
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".markdown").first()).toBeVisible();
  await page.locator("#snap-history").click();
  await expect(page.locator("#snap-drawer")).toContainText("慢速测试");
});

test("模型选择与历史对话切换、删除", async ({ page }, testInfo) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });

  await page.locator("#snap-model").click();
  await expect(page.locator("#snap-model-sheet")).toBeVisible();
  // 本地自定义服务已配置可选用；DeepSeek 未配置密钥，禁用并提示。
  await expect(
    page.locator("#snap-model-sheet").getByText("mock-chat"),
  ).toBeEnabled();
  const disabled = page
    .locator("#snap-model-sheet button[disabled]")
    .filter({ hasText: "DeepSeek Chat" });
  await expect(disabled).toBeVisible();
  await expect(page.locator("#snap-model-sheet")).toContainText("未配置密钥");
  await page.locator("#snap-model-sheet").getByText("mock-pro").click();
  await expect(page.locator("#snap-model")).toContainText("mock-pro");
  await page.screenshot({
    path: "test-results/chat-models-" + testInfo.project.name + ".png",
    fullPage: true,
  });

  await page.locator("#chat-input").fill("追问一轮");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  expect(lastRequest().model).toContain("mock-pro");

  await page.locator("#snap-history").click();
  await page.locator("#snap-new-chat").click();
  await expect(page.getByText("拍下问题，开始提问")).toBeVisible();
  await page.locator("#snap-history").click();
  const items = page.locator("#snap-drawer button", { hasText: "追问一轮" });
  await items.first().click();
  await expect(page.getByText("追问一轮").first()).toBeVisible();

  await page.locator("#snap-history").click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByLabel(/删除对话 追问一轮/).first().click();
  // 删除的是当前对话：删除后抽屉关闭回到空状态，再打开核对列表。
  await expect(page.locator("#snap-drawer")).toBeHidden({ timeout: 10000 });
  await page.locator("#snap-history").click();
  await expect(page.locator("#snap-drawer")).not.toContainText("追问一轮");
});

test("快捷键新对话会提醒手机并可直接打开", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.locator("#chat-input").fill("先读这一条");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  // 模拟电脑快捷键产生的新对话（另一台设备视角创建）。
  const created = await page.request.post(fixture.url + "/api/conversations", {
    headers: { "X-Snap-Client": "mobile" },
    data: { title: "快捷键测试" },
  });
  expect(created.ok()).toBe(true);
  await expect(page.getByText("电脑发来新对话：快捷键测试")).toBeVisible({
    timeout: 10000,
  });
  await page.getByRole("button", { name: "查看" }).click();
  await expect(page.getByText("拍下问题，开始提问")).toBeVisible();
});

test("提示词选择器把系统提示词带给模型", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.getByLabel("选择提示词").click();
  // 内置提示词种子已包含参考项目的全部条目（含行测题、代码题）。
  await expect(page.getByRole("button", { name: /行测题/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /代码题/ })).toBeVisible();
  await page.getByRole("button", { name: /行测题/ }).click();
  await expect(page.getByText("行测题", { exact: true })).toBeVisible();

  await page.locator("#chat-input").fill("看图选答案");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  const messages = lastRequest().messages || [];
  expect(messages[0]?.role).toBe("system");
  expect(messages[0]?.content).toContain("直接给出正确答案");
  // 手机最近使用的模型会同步到电脑，作为快捷键截图的默认模型。
  const settings = await page.request.get(fixture.url + "/api/settings");
  expect(((await settings.json()) as { model: string }).model).toContain(
    "mock-chat",
  );
});

test("暂停手机访问时显示横幅并禁止截屏，恢复后自动清除", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  fixture.gateway.pause(true);
  await expect(page.locator("#snap-connection")).toHaveText(
    "手机访问已暂停，请在电脑 App 恢复后继续",
    { timeout: 15000 },
  );
  await expect(page.locator("#snap-capture")).toBeDisabled();
  fixture.gateway.pause(false);
  await expect(page.locator("#snap-connection")).toHaveCount(0, {
    timeout: 15000,
  });
});

test("截屏未授权时显示提示并禁用截屏按钮", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  fixture.setPermission("denied");
  await expect(page.locator("#snap-connection")).toContainText("截屏未授权", {
    timeout: 15000,
  });
  await expect(page.locator("#snap-capture")).toBeDisabled();
  await expect(page.locator("#snap-crop")).toBeDisabled();
  fixture.setPermission("granted");
  await expect(page.locator("#snap-connection")).toHaveCount(0, {
    timeout: 15000,
  });
});

test("暂停时刷新显示等待页，恢复后回到原页面", async ({ page }, testInfo) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.goto(fixture.url + "/snap/models");
  await expect(page.locator(".provider-button")).toHaveCount(2);
  try {
    fixture.gateway.pause(true);
    const paused = await page.reload();
    expect(paused?.status()).toBe(423);
    await expect(page.locator("#connection-state")).toHaveText("手机访问已暂停");
    await page.screenshot({
      path: "test-results/paused-page-" + testInfo.project.name + ".png",
      fullPage: true,
    });
    fixture.gateway.pause(false);
    await page.getByRole("button", { name: "重新检查" }).click();
    await expect(page.locator(".provider-button")).toHaveCount(2);
    await expect(page).toHaveURL(fixture.url + "/snap/models");
  } finally {
    fixture.gateway.pause(false);
  }
});

test("模型设置页可添加自定义服务，模型名每行一个", async ({ page }, testInfo) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.goto(fixture.url + "/snap/models");
  await expect(page.locator(".provider-button")).toHaveCount(2);
  await page.screenshot({
    path: "test-results/models-page-" + testInfo.project.name + ".png",
    fullPage: true,
  });
  await page.locator("#add-custom").click();
  await page.locator("#custom-name").fill("中转服务");
  await page.locator("#custom-base-url").fill(fixture.providerUrl);
  await page.locator("#custom-models").fill("extra-a\nextra-b");
  await page.screenshot({
    path: "test-results/models-custom-form-" + testInfo.project.name + ".png",
    fullPage: true,
  });
  await page.locator("#custom-save").click();
  // 保存成功后回到对话页，新模型立即出现在选择器里。
  await expect(page).toHaveURL(fixture.url + "/", { timeout: 15000 });
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.locator("#snap-model").click();
  await page.locator("#snap-model-sheet").getByText("extra-a").click();
  await page.locator("#chat-input").fill("自定义模型可用");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  expect(lastRequest().model).toContain("extra-a");
});

test("快捷键截图追加到手机当前打开的对话", async ({ page }) => {
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  // 基座会话在用例间累积：以“本次只新增一个对话”为基准。
  const conversationsBefore = fixture.chat.list().length;
  await page.locator("#chat-input").fill("手机上的问题");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  const afterReply = await page.locator(".markdown").count();
  // 模拟电脑快捷键：与快捷键回调同一条 sendCapture 路径。
  const sent = await fixture.chat.sendCapture(
    "pattern_reasoning",
    "data:image/png;base64,iVBORw0KGgo=",
  );
  expect(sent.appended).toBe(true);
  // 只有手机自己这一条新建了对话；快捷键问答追加进同一对话。
  expect(fixture.chat.list()).toHaveLength(conversationsBefore + 1);
  // 轮询（≤5s）会把追加的回答刷进当前对话视图。
  await expect(page.locator(".markdown")).toHaveCount(afterReply + 1, {
    timeout: 15000,
  });
  // 追加而不是新建：不应弹出“电脑发来新对话”提示。
  await expect(page.getByText(/电脑发来新对话/)).toHaveCount(0);
});

test("电脑端自定义的提示词在手机端可选并作为系统提示词发送", async ({ page }) => {
  const prompts = fixture.chat.savePrompt(undefined, {
    name: "自定义测试提示",
    description: "手机端可见",
    content: "只输出最终答案，不要解释过程。",
  });
  expect(prompts.at(-1)?.custom).toBe(true);
  await page.goto(fixture.pairingUrl);
  await expect(page.locator("#chat-input")).toBeVisible({ timeout: 15000 });
  await page.getByLabel("选择提示词").click();
  await page.getByRole("button", { name: /自定义测试提示/ }).click();
  await page.locator("#chat-input").fill("自定义提示词问题");
  const before = await page.locator(".markdown").count();
  await page.locator("#snap-send").click();
  await waitForReply(page, before);
  const messages = lastRequest().messages || [];
  expect(messages[0]?.role).toBe("system");
  expect(String(messages[0]?.content)).toContain("只输出最终答案");
});
