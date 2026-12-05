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
    if (!await page.locator("[data-plot-sidebar]").isVisible()) await page.locator('[data-tool-view="nbook.plot.sidebar"]').click();
    await page.locator("[data-plot-sidebar]").getByRole("button", {name: "内容导图", exact: true}).click();
    await expect(page.locator('[data-plot-page="map"]')).toBeVisible();
}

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
