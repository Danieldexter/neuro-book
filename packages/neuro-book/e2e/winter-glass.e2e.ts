/**
 * 外部皮肤插件 `example.winter-glass` 的真实浏览器端到端验收（docs/specs/theme/skins.md 输出 20、21）：
 * 构建外置插件 → 安装到隔离状态根 → 启动真实产品服务 → 在本机 Chrome 核对单层毛玻璃、冰裂输入框标记、
 * 双层飘雪与积雪舞台挂卸、鼠标扫雪与点击穿透、无障碍强制实底回退、390px 无横向溢出与切回默认主题无残留。
 */

import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {mkdir, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";

import {expect, test} from "@playwright/test";
import type {Page} from "@playwright/test";
import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";

import {productPlugins} from "nbook/manifest";
import {createPluginInventory} from "nbook/plugin-platform/backend/inventory";
import {NO_INSTALLED_PLUGINS} from "nbook/plugin-platform/backend/startup";
import {NEUROBOOK_PROFILE} from "nbook/plugin-platform-profile";

import {PACKAGE_ROOT, startProductServer} from "./fixtures";
import type {ProductServer} from "./fixtures";

const WINTER_THEME = "example.winter-glass.winter";
const THEME_KEY = "nbook.workbench/theme";
const APPEARANCE_KEY = "nbook.workbench/appearance";

let tmp = "";
let stateRoot = "";
let builtPlugin = "";
let server: ProductServer;

async function run(command: string, args: ReadonlyArray<string>): Promise<void> {
    const child = spawn(command, args, {cwd: PACKAGE_ROOT, stdio: ["ignore", "pipe", "pipe"]});
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
    });
    const code = await new Promise<number>((resolve) => child.on("exit", (exit) => resolve(exit ?? 1)));
    if (code !== 0) throw new Error(`${command} ${args.join(" ")} 失败：\n${output}`);
}

const nextFrames = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

test.beforeAll(async () => {
    tmp = await createTestTmpRoot("neuro-book-e2e", "winter-glass");
    builtPlugin = join(tmp, "winter-glass-dist");
    await run("bun", ["-e", `import {buildExample} from "./plugin-sdk/build-examples"; await buildExample("winter-glass", ${JSON.stringify(builtPlugin)});`]);

    stateRoot = join(tmp, "state");
    const bookDir = join(tmp, "Book");
    const projectId = randomUUID();
    await mkdir(join(bookDir, ".nbook"), {recursive: true});
    await mkdir(join(bookDir, "notes"), {recursive: true});
    await mkdir(stateRoot, {recursive: true});
    await writeFile(join(bookDir, ".nbook", "project.json"), JSON.stringify({schema: 1, id: projectId}));
    await writeFile(join(bookDir, "notes", "01-first-snow.md"), "# 第一章 · 初雪落进钟楼\n\n窗外的街灯刚亮起来，冷蓝色的雾气顺着老城石板路漫到廊檐下。\n\n她把那封没有寄出的信压回铜镇纸底下，指尖触到微凉的木桌边缘。\n");
    await writeFile(join(stateRoot, "projects.json"), JSON.stringify({schema: 1, projects: [{id: projectId, name: "book", title: "星瑕 · 冬夜卷", path: bookDir}]}));
    await writeFile(join(stateRoot, "settings.json"), JSON.stringify({[THEME_KEY]: WINTER_THEME, [APPEARANCE_KEY]: "dark"}));

    const inventory = createPluginInventory({root: join(stateRoot, "plugins"), profile: NEUROBOOK_PROFILE, builtin: productPlugins, startup: NO_INSTALLED_PLUGINS, record: () => undefined});
    const installed = await inventory.install(builtPlugin);
    if (!installed.ok) throw new Error(`安装 winter-glass 失败：${JSON.stringify(installed)}`);

    server = await startProductServer(stateRoot);
});

test.afterAll(async () => {
    if (server !== undefined) expect(await server.stop()).toBe(0);
    if (tmp !== "") await rm(tmp, {recursive: true, force: true});
});

test("外置 winter-glass 皮肤：单层冰透毛玻璃、前景飘雪积雪穿透、无障碍回退、书架与 390px、切回默认清理", async ({page}) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({reducedMotion: "no-preference"});
    await page.setViewportSize({width: 1440, height: 900});

    // 1. 打开作品工作台：核对文档根标记、毛玻璃计算样式与舞台双层挂载
    await page.goto(new URL("/?project=book", server.url).href);
    await expect(page.locator("[data-workbench-root]")).toHaveAttribute("data-rpc-state", "online");
    await expect(page.locator("html")).toHaveAttribute("data-nb-skin", WINTER_THEME);
    await expect(page.locator("html")).toHaveAttribute("data-nb-skin-glass", "");
    await expect(page.locator("html")).toHaveAttribute("data-nb-skin-input-frost", "");

    const fgCanvas = page.locator("[data-winter-glass-stage=\"active\"]");
    await expect(fgCanvas).toBeVisible();
    await expect(fgCanvas).toHaveAttribute("aria-hidden", "true");
    await expect(fgCanvas).toHaveAttribute("data-snow-mode", "snow-ledge");
    const fgStyle = await fgCanvas.evaluate((el) => {
        const computed = getComputedStyle(el);
        return {pointerEvents: computed.pointerEvents, position: computed.position, zIndex: Number(computed.zIndex)};
    });
    expect(fgStyle.pointerEvents).toBe("none");
    expect(fgStyle.position).toBe("fixed");
    expect(fgStyle.zIndex).toBe(9250);

    const cardBlur = await page.locator(".workbench-surface__card[data-panel-role]").first().evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(cardBlur).toContain("blur(");
    const pageBg = await page.locator(".nb-workbench-page").evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(pageBg).toContain("radial-gradient(");
    const bokehBox = await page.locator("[data-winter-glass-bg] svg").boundingBox();
    expect(bokehBox).not.toBeNull();
    expect(bokehBox!.width).toBeGreaterThanOrEqual(1400);
    expect(bokehBox!.height).toBeGreaterThanOrEqual(800);

    // 1b. 无模型时发送区外层容器保持透明，禁用的发送按钮无红色外发光，把主次让给「添加服务商」
    const sendWrap = page.locator(".acv-composer__send").first();
    if (await sendWrap.count() > 0) {
        const sendWrapBg = await sendWrap.evaluate((el) => getComputedStyle(el).backgroundColor);
        expect(sendWrapBg).toBe("rgba(0, 0, 0, 0)");
    }
    const disabledSend = page.locator(".acv-composer__primary:disabled").first();
    if (await disabledSend.count() > 0) {
        const disabledShadow = await disabledSend.evaluate((el) => getComputedStyle(el).boxShadow);
        expect(disabledShadow).toBe("none");
    }

    // 2. 点击打开章节、滑过卡片顶沿扫雪并验证点击与正文编辑完全零遮挡
    const folder = page.locator("[data-explorer-row=\"project://notes\"]");
    await expect(folder).toBeVisible();
    if (await folder.getAttribute("aria-expanded") !== "true") await folder.click();
    const chapter = page.locator("[data-explorer-row=\"project://notes/01-first-snow.md\"]");
    await expect(chapter).toBeVisible();
    await chapter.dblclick();
    await expect(page.locator("[data-editor-group-active] [data-editor-prose]")).toBeVisible();

    const sidebarBox = await page.locator(".workbench-surface__card[data-panel-role]").first().boundingBox();
    expect(sidebarBox).not.toBeNull();
    await page.mouse.move(sidebarBox!.x + 20, sidebarBox!.y + 2);
    await page.mouse.move(sidebarBox!.x + 140, sidebarBox!.y + 2, {steps: 8});
    await nextFrames(page);

    const shotDir = process.env.WINTER_GLASS_SHOT_DIR;
    if (shotDir !== undefined && shotDir !== "") {
        await mkdir(shotDir, {recursive: true});
        await page.screenshot({path: join(shotDir, "workbench-dark.png")});
    }

    // 2b. 刚扫完资源管理器顶沿立即打开设置窗口：验证首帧与后续帧弹窗内容区像素零雪粒、零碎雪
    await page.mouse.move(sidebarBox!.x + 12, sidebarBox!.y + 2);
    await page.mouse.move(sidebarBox!.x + 180, sidebarBox!.y + 2, {steps: 6});
    await page.locator("[data-activity-item=\"nbook.settings\"]").click();
    await expect(page.locator("[data-settings-window]")).toBeVisible();
    await expect.poll(async () => Number(await fgCanvas.getAttribute("data-active-occluders") ?? "0")).toBeGreaterThanOrEqual(1);
    await nextFrames(page);
    const dialogSnowAlpha = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>("[data-winter-glass-stage=\"active\"]");
        const dialog = document.querySelector<HTMLElement>(".nb-ui-dialog-surface");
        if (canvas === null || dialog === null) return -1;
        const ctx = canvas.getContext("2d");
        if (ctx === null) return -1;
        const rect = dialog.getBoundingClientRect();
        const dpr = canvas.width / Math.max(1, window.innerWidth);
        const sx = Math.max(0, Math.round((rect.left + 8) * dpr));
        const sy = Math.max(0, Math.round((rect.top + 8) * dpr));
        const sw = Math.max(1, Math.round((rect.width - 16) * dpr));
        const sh = Math.max(1, Math.round((rect.height - 16) * dpr));
        const data = ctx.getImageData(sx, sy, sw, sh).data;
        let maxAlpha = 0;
        for (let i = 3; i < data.length; i += 4) {
            if ((data[i] ?? 0) > maxAlpha) maxAlpha = data[i] ?? 0;
        }
        return maxAlpha;
    });
    expect(dialogSnowAlpha).toBe(0);

    const winterNav = page.locator("[data-settings-nav=\"example.winter-glass.winter\"]");
    await expect(winterNav).toBeVisible();
    await winterNav.click();
    await expect(page.locator("[data-settings-row=\"example.winter-glass/snowMode\"]")).toBeVisible();
    await expect(page.locator("[data-settings-row=\"example.winter-glass/snowRate\"]")).toBeVisible();
    if (shotDir !== undefined && shotDir !== "") {
        await nextFrames(page);
        await page.screenshot({path: join(shotDir, "settings-dark.png")});
    }
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-settings-window]")).toHaveCount(0);

    // 3. 高对比度偏好：强制关闭毛玻璃模糊并回退实底
    await page.emulateMedia({contrast: "more"});
    await nextFrames(page);
    const fallbackBlur = await page.locator(".workbench-surface__card[data-panel-role]").first().evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(fallbackBlur).toBe("none");
    await page.emulateMedia({contrast: "no-preference"});

    // 4. 书架页（亮色与 390px 窄屏）无横向溢出且玻璃书卡生效
    await writeFile(join(stateRoot, "settings.json"), JSON.stringify({[THEME_KEY]: WINTER_THEME, [APPEARANCE_KEY]: "light"}));
    await page.goto(new URL("/", server.url).href);
    await expect(page.locator("[data-bookshelf-page]")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-nb-appearance", "light");
    await expect(page.locator("[data-book-card]").first()).toHaveAttribute("data-nb-snow-ledge", "book-card");
    if (shotDir !== undefined && shotDir !== "") {
        await nextFrames(page);
        await page.screenshot({path: join(shotDir, "bookshelf-light.png")});
    }

    // 4b. 从桌面缩到 390px 列表：当帧清掉旧书卡积雪（零悬空雪线），零横向溢出
    await page.setViewportSize({width: 390, height: 844});
    await expect(page.locator("[data-book-card]")).toHaveCount(0);
    await expect(fgCanvas).toHaveAttribute("data-active-ledges", "0");
    await nextFrames(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    if (shotDir !== undefined && shotDir !== "") {
        await page.screenshot({path: join(shotDir, "bookshelf-390.png")});
    }

    // 4c. 390px 直接打开书架页：同样零承接面悬空积雪、零横向溢出
    await page.goto(new URL("/", server.url).href);
    await expect(page.locator("[data-bookshelf-page]")).toBeVisible();
    await expect(page.locator("[data-book-card]")).toHaveCount(0);
    await expect(fgCanvas).toHaveAttribute("data-active-ledges", "0");
    await nextFrames(page);
    const directOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(directOverflow).toBeLessThanOrEqual(1);

    // 5. 切回默认 NeuroBook 主题：玻璃标记、舞台画布与行内变量全部清理
    await page.setViewportSize({width: 1440, height: 900});
    await writeFile(join(stateRoot, "settings.json"), JSON.stringify({[THEME_KEY]: "nbook", [APPEARANCE_KEY]: "light"}));
    await page.goto(new URL("/?project=book", server.url).href);
    await expect(page.locator("[data-workbench-root]")).toHaveAttribute("data-rpc-state", "online");
    await expect(page.locator("html")).toHaveAttribute("data-nb-skin", "nbook");
    await expect(page.locator("html")).not.toHaveAttribute("data-nb-skin-glass");
    await expect(page.locator("html")).not.toHaveAttribute("data-nb-skin-input-frost");
    await expect(page.locator("[data-winter-glass-stage=\"active\"]")).toHaveCount(0);
    expect(errors).toEqual([]);
});
