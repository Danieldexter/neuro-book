/** 内容导图在隔离 Chrome 与源码开发服务上的真实导航、刷新、窄屏和两书隔离；只使用系统 Temp 中的合成作品。 */
import {execFile} from "node:child_process";
import {mkdir, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {promisify} from "node:util";

import {expect, test} from "@playwright/test";
import type {Page} from "@playwright/test";
import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";

import {PACKAGE_ROOT, startDevSession} from "./fixtures";
import type {DevSession} from "./fixtures";

test.use({viewport: {width: 1440, height: 900}, contextOptions: {reducedMotion: "no-preference"}});
let root = "";
let dev: DevSession | undefined;
const snapshots = new Map<string, string>();

test.beforeAll(async () => {
    root = await createTestTmpRoot("neuro-book-e2e", "content-map");
    const projects: Array<{id: string; name: string; path: string}> = [];
    for (const name of ["map-a", "map-b"]) {
        const path = join(root, name);
        const {stdout} = await promisify(execFile)("bun", ["scripts/canon-sample.ts", "--plot", path], {cwd: PACKAGE_ROOT});
        projects.push({id: (JSON.parse(stdout) as {projectId: string}).projectId, name, path});
        const binder = join(path, "manuscripts.binder", "binder.xml");
        const source = await readFile(binder, "utf8");
        const chapters = source.match(/<chapter[^>]*\/>/gu) ?? [];
        await writeFile(binder, `<binder nextId="99"><group title="${name} 第一卷">${chapters[0]}<group title="卷中卷">${chapters.slice(1).join("")}</group></group></binder>`);
        await writeFile(join(path, "manuscripts.binder", "00098-未编排验收.md"), `${name} 的合成验收正文。\n`);
        for (const file of await readdir(join(path, "manuscripts.binder"))) snapshots.set(join(path, "manuscripts.binder", file), await readFile(join(path, "manuscripts.binder", file), "utf8"));
    }
    await mkdir(join(root, "state", "user"), {recursive: true});
    await writeFile(join(root, "state", "projects.json"), JSON.stringify({schema: 1, projects}));
    dev = await startDevSession(join(root, "state"));
});

test.afterAll(async () => {
    if (dev !== undefined) {
        dev.child.kill("SIGTERM");
        expect(await dev.exit).toBe(0);
    }
    for (const [path, text] of snapshots) expect(await readFile(path, "utf8")).toBe(text);
    if (root !== "") await rm(root, {recursive: true, force: true});
});

async function openMap(page: Page, project: string): Promise<void> {
    await page.goto(new URL(`/?project=${project}`, dev!.pageUrl).href);
    await expect(page.locator("[data-workbench-root]")).toHaveAttribute("data-rpc-state", "online");
    const entry = page.locator('[data-tool-view="nbook.plot.sidebar"]');
    await expect(async () => {
        if (await entry.getAttribute("aria-pressed") !== "true") await entry.click({timeout: 2000});
        await page.locator("[data-plot-sidebar]").getByRole("button", {name: "内容导图", exact: true}).click({timeout: 2000});
    }).toPass({timeout: 15_000});
    await expect(page.locator('[data-plot-page="map"]')).toBeVisible();
}

test("从章节与空白处创作、多因一果、编辑关系与多章引用、刷新与跨窗口冲突", async ({page, browser}, info) => {
    test.setTimeout(120_000);
    await openMap(page, "map-a");
    const map = page.locator('[data-plot-page="map"]');
    const chapter = map.locator('[data-map-node="1"]');
    await map.getByRole("button", {name: "map-a 第一卷", exact: true}).click();
    await chapter.getByRole("button", {name: "＋灵感"}).click();
    const board = page.locator("[data-idea-state]");
    const card = board.locator("[data-idea-card]");
    const inspector = board.locator("[data-idea-inspector]");
    await expect(card.first().getByRole("textbox")).toBeFocused();
    await card.first().getByRole("textbox").fill("暴雨冲毁桥墩");
    await inspector.getByRole("combobox").click();
    await page.getByRole("option", {name: /^第 2 章/u}).click();
    await expect(card.first().getByRole("button", {name: /^第 2 章/u})).toBeVisible();
    await board.getByRole("button", {name: "查看全图"}).click();
    const stage = board.locator("[data-idea-stage]");
    await stage.dblclick({position: {x: 34, y: 45}});
    await card.nth(1).getByRole("textbox").fill("封锁旧路");
    await board.getByRole("button", {name: "新增灵感"}).click();
    await card.nth(2).getByRole("textbox").fill("驿站断粮");
    await board.getByRole("button", {name: "查看全图"}).click();
    const grip = card.nth(2).getByRole("button", {name: /拖动卡片/u});
    const rect = (await grip.boundingBox())!;
    const previous = await card.nth(2).evaluate(el => (el as HTMLElement).style.top);
    await page.mouse.move(rect.x + 6, rect.y + 6);
    await page.mouse.down();
    await page.mouse.move(rect.x + 40, rect.y + 68, {steps: 6});
    await page.mouse.up();
    const top = await card.nth(2).evaluate(el => (el as HTMLElement).style.top);
    expect(top).not.toEqual(previous);
    const port = (index: number) => card.nth(index).getByRole("button", {name: "连接到另一张卡片"});
    await port(0).dragTo(card.nth(2));
    await expect(board.locator('[data-idea-link="related"]')).toHaveCount(1);
    await inspector.getByRole("radio", {name: "导致", exact: true, checked: false}).click();
    await port(1).focus();
    await page.keyboard.press("Enter");
    await port(2).focus();
    await page.keyboard.press("Enter");
    await inspector.getByRole("radio", {name: "导致", exact: true, checked: false}).click();
    await expect(board.locator('[data-idea-link="causes"]')).toHaveCount(2);
    const zoom = board.locator(".scale");
    const oldZoom = await zoom.innerText();
    await board.getByRole("button", {name: "放大画布"}).click();
    await expect(zoom).not.toHaveText(oldZoom);
    const stageBox = (await stage.boundingBox())!;
    const beforePan = (await card.first().boundingBox())!;
    await page.mouse.move(stageBox.x + 8, stageBox.y + 8);
    await page.mouse.down();
    await page.mouse.move(stageBox.x + 32, stageBox.y + 36);
    await page.mouse.up();
    expect((await card.first().boundingBox())!.x - beforePan.x).toBeCloseTo(24, 0);
    await board.getByRole("button", {name: "查看全图"}).click();
    await expect(board).toHaveAttribute("data-idea-state", "ready");
    await page.screenshot({path: info.outputPath("ideas-desktop.png")});
    await openMap(page, "map-a");
    await map.getByRole("button", {name: "map-a 第一卷", exact: true}).click();
    await chapter.getByRole("button", {name: "1 条灵感"}).click();
    await expect(card).toHaveCount(1);
    await expect(card.first().getByRole("textbox")).toHaveValue("暴雨冲毁桥墩");
    await board.getByRole("button", {name: "查看全图"}).click();
    await expect(card).toHaveCount(3);
    expect(await card.nth(2).evaluate(el => (el as HTMLElement).style.top)).toBe(top);
    await expect(board.locator('[data-idea-link="causes"]')).toHaveCount(2);
    await card.first().getByRole("button", {name: /^第 1 章/u}).click();
    await expect(page.locator("[data-editor-group-active] [data-editor-prose]")).toContainText("哥哥真难当");
    await page.locator("[data-plot-sidebar]").getByRole("button", {name: "内容导图", exact: true}).click();
    await map.getByRole("radio", {name: "灵感画布"}).click();
    const peer = await browser.newPage({viewport: {width: 1440, height: 900}});
    await openMap(peer, "map-a");
    await peer.getByRole("radio", {name: "灵感画布"}).click();
    await expect(peer.locator("[data-idea-state]")).toHaveAttribute("data-idea-state", "ready");
    await card.first().getByRole("textbox").fill("已落盘的构思");
    await expect(board).toHaveAttribute("data-idea-state", "ready");
    await peer.locator("[data-idea-card] textarea").first().fill("另一窗口的草稿");
    await expect(peer.getByRole("alert")).toContainText("conflict");
    await expect(peer.locator("[data-idea-card] textarea").first()).toHaveValue("另一窗口的草稿");
    await peer.getByRole("button", {name: "放弃本地更改并重读"}).click();
    await expect(peer.locator("[data-idea-card] textarea").first()).toHaveValue("已落盘的构思");
    await peer.close();
    await card.first().getByRole("textbox").focus();
    await inspector.getByRole("button", {name: /^移除关联：第 2 章/u}).click();
    await inspector.getByRole("button", {name: "移除连线"}).click();
    await expect(board.locator("[data-idea-link]")).toHaveCount(1);
    await card.nth(2).getByRole("textbox").focus();
    await inspector.getByRole("button", {name: "删除卡片", exact: true}).click();
    await inspector.getByRole("button", {name: "删除卡片及其连线"}).click();
    await expect(card).toHaveCount(2);
    await expect(board.locator("[data-idea-link]")).toHaveCount(0);
    await page.setViewportSize({width: 390, height: 844});
    await board.getByRole("button", {name: "查看全图"}).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path: info.outputPath("ideas-phone.png")});
    await expect(board).toHaveAttribute("data-idea-state", "ready");
    await page.setViewportSize({width: 1440, height: 900});
    await openMap(page, "map-b");
    await map.getByRole("radio", {name: "灵感画布"}).click();
    await expect(board).toHaveAttribute("data-idea-state", "ready");
    await expect(card).toHaveCount(0);
});

test("卷章与剧情线可展开并回到正文／变更，文件变化刷新，坏清单失败，窄屏与两本书互不串用", async ({page}, info) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openMap(page, "map-a");
    const map = page.locator('[data-plot-page="map"]');
    await map.getByRole("button", {name: "map-a 第一卷", exact: true}).click();
    await map.getByRole("button", {name: "卷中卷", exact: true}).click();
    await expect(map.locator('[data-map-node="2"]')).toBeVisible();
    await page.screenshot({path: info.outputPath("map-desktop.png")});
    await map.locator('[data-map-node="1"]').getByRole("button", {name: /^第 1 章/u}).click();
    await expect(page.locator("[data-editor-group-active] [data-editor-prose]")).toContainText("哥哥真难当");
    await page.locator("[data-plot-sidebar]").getByRole("button", {name: "内容导图", exact: true}).click();
    await map.getByRole("button", {name: "未编排", exact: true}).click();
    await map.getByRole("button", {name: "第 98 章 未编排验收", exact: true}).click();
    await expect(page.locator("[data-editor-group-active] [data-editor-prose]")).toContainText("map-a 的合成验收正文");
    await page.locator("[data-plot-sidebar]").getByRole("button", {name: "内容导图", exact: true}).click();
    await map.getByRole("radio", {name: "剧情线", exact: true}).click();
    await map.getByRole("button", {name: "做个好哥哥", exact: true}).click();
    const line = map.locator("[data-map-line]", {has: page.getByRole("button", {name: "做个好哥哥", exact: true})});
    await expect(line.locator("[data-map-node]").first()).toBeVisible();
    await line.getByRole("button", {name: /^展开第/u}).first().click();
    const event = line.locator('[data-map-kind="written"], [data-map-kind="plan"]').first().getByRole("button");
    const eventText = await event.innerText();
    await page.screenshot({path: info.outputPath("map-plot-lines.png")});
    await event.click();
    await expect(page.locator("[data-change-page] h1")).toHaveText(eventText);
    await page.locator("[data-plot-sidebar]").getByRole("button", {name: "内容导图", exact: true}).click();
    await map.getByRole("radio", {name: "卷章", exact: true}).click();
    const binder = join(root, "map-a", "manuscripts.binder", "binder.xml");
    const original = snapshots.get(binder)!;
    try {
        await writeFile(binder, '<broken/>');
        await expect(map.getByRole("alert")).toContainText("卷章目录读不出来");
        await expect(map.locator("[data-map-canvas]")).toHaveCount(0);
    } finally {
        await writeFile(binder, original);
    }
    await expect(map.getByRole("button", {name: "map-a 第一卷", exact: true})).toBeVisible();
    await page.setViewportSize({width: 390, height: 844});
    await expect(map.getByRole("radio", {name: "剧情线", exact: true})).toBeVisible();
    await map.getByRole("button", {name: "map-a 第一卷", exact: true}).focus();
    await page.keyboard.press("Enter");
    await map.getByRole("button", {name: "卷中卷", exact: true}).click();
    await expect(map.locator('[data-map-node="2"]')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path: info.outputPath("map-phone.png")});
    await map.locator('[data-map-node="1"]').getByRole("button", {name: /^第 1 章/u}).click();
    await expect(page.locator("[data-editor-group-active] [data-editor-prose]")).toContainText("哥哥真难当");
    await page.setViewportSize({width: 1440, height: 900});
    await openMap(page, "map-b");
    await expect(map.getByRole("button", {name: "map-b 第一卷", exact: true})).toBeVisible();
    await expect(map).not.toContainText("map-a 第一卷");
    await map.getByRole("button", {name: "未编排", exact: true}).click();
    await map.getByRole("button", {name: "第 98 章 未编排验收", exact: true}).click();
    await expect(page.locator("[data-editor-group-active] [data-editor-prose]")).toContainText("map-b 的合成验收正文");
    expect(errors).toEqual([]);
});
