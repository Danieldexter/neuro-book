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

    const rightRail = page.locator("[data-rail=\"auxiliarybar\"]");
    await expect(rightRail).toHaveAttribute("data-rail-state", "collapsed");
    await expect(fgCanvas).not.toHaveAttribute("data-active-ledges", "0");
    const collapsedLedges = Number(await fgCanvas.getAttribute("data-active-ledges"));
    await rightRail.locator("[data-messages-open=\"sessions\"]").click();
    await expect(rightRail).toHaveAttribute("data-rail-state", "expanded");
    await expect(fgCanvas).toHaveAttribute("data-active-ledges", String(collapsedLedges + 1), {timeout: 3000});
    await rightRail.locator("[data-rail-toggle]").click();
    await expect(rightRail).toHaveAttribute("data-rail-state", "collapsed");
    await expect(fgCanvas).toHaveAttribute("data-active-ledges", String(collapsedLedges));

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

    // 2. 点击打开章节、真实扫雪验证积雪变化并真实输入文字验证点击与正文编辑完全零遮挡
    const folder = page.locator("[data-explorer-row=\"project://notes\"]");
    await expect(folder).toBeVisible();
    if (await folder.getAttribute("aria-expanded") !== "true") await folder.click();
    const chapter = page.locator("[data-explorer-row=\"project://notes/01-first-snow.md\"]");
    await expect(chapter).toBeVisible();
    await chapter.dblclick();
    const prose = page.locator("[data-editor-group-active] [data-editor-prose]");
    await expect(prose).toBeVisible();

    const sidebarBox = await page.locator(".workbench-surface__card[data-panel-role]").first().boundingBox();
    expect(sidebarBox).not.toBeNull();
    const brushedBefore = Number(await fgCanvas.getAttribute("data-brushed-count") ?? "0");
    await page.mouse.move(sidebarBox!.x + 20, sidebarBox!.y + 2);
    await page.mouse.move(sidebarBox!.x + 160, sidebarBox!.y + 2, {steps: 8});
    await nextFrames(page);
    await expect.poll(async () => Number(await fgCanvas.getAttribute("data-brushed-count") ?? "0")).toBeGreaterThan(brushedBefore);

    // 真实点击并输入文字，验证前景画布零阻挡且正文正常落字
    await prose.click();
    await page.keyboard.type("雪落无声。");
    await expect(prose).toContainText("雪落无声。");

    // 2a. 验证玻璃页不隔离 .nb-workbench-page，且在真实坐标上 NotificationStack（9050）命中顺序高于 body 上的模态遮罩（9000）
    const stackOrder = await page.evaluate(() => {
        const pageEl = document.querySelector<HTMLElement>(".nb-workbench-page");
        const stack = document.querySelector<HTMLElement>("[data-notification-stack]");
        if (pageEl === null || stack === null) return {isolation: null, hitNotification: false};
        const isolation = getComputedStyle(pageEl).isolation;
        const noticeProbe = document.createElement("button");
        noticeProbe.type = "button";
        noticeProbe.style.cssText = "pointer-events:auto;width:120px;height:40px;";
        stack.appendChild(noticeProbe);
        const modalBackdropProbe = document.createElement("div");
        modalBackdropProbe.style.cssText = "position:fixed;inset:0;z-index:9000;pointer-events:auto;";
        document.body.appendChild(modalBackdropProbe);
        const rect = noticeProbe.getBoundingClientRect();
        const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const hitNotification = top === noticeProbe || (top !== null && stack.contains(top));
        noticeProbe.remove();
        modalBackdropProbe.remove();
        return {isolation, hitNotification};
    });
    expect(stackOrder).toEqual({isolation: "auto", hitNotification: true});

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
    // 2c. 核对设置窗口内：关闭态开关不被主按钮酒红底误伤、非法态输入框保留红色错误边框
    const appearanceNav = page.locator("[data-settings-nav=\"nbook.appearance\"]");
    await appearanceNav.click();
    const controlCheck = await page.evaluate(() => {
        const dialog = document.querySelector(".nb-ui-dialog-surface");
        const offSwitch = dialog?.querySelector<HTMLElement>("[role=\"switch\"][data-state=\"unchecked\"]");
        const offBg = offSwitch ? getComputedStyle(offSwitch).backgroundColor : null;
        const accentHex = getComputedStyle(document.documentElement).getPropertyValue("--accent-main").trim();
        // 核对 .nb-ui-control-invalid 的错误边框色不被 inputFrost 规则覆写
        const probeInput = document.createElement("input");
        probeInput.className = "nb-ui-control nb-ui-control-invalid border";
        document.body.appendChild(probeInput);
        const invalidBorder = getComputedStyle(probeInput).borderColor;
        probeInput.remove();
        const dangerProbe = document.createElement("div");
        dangerProbe.style.color = "var(--status-danger)";
        document.body.appendChild(dangerProbe);
        const dangerColor = getComputedStyle(dangerProbe).color;
        dangerProbe.remove();
        return {offBg, accentHex, invalidBorder, dangerColor};
    });
    if (controlCheck.offBg !== null) {
        expect(controlCheck.offBg).not.toBe("rgb(176, 46, 58)");
    }
    expect(controlCheck.invalidBorder).toBe(controlCheck.dangerColor);

    await winterNav.click();
    await expect(page.locator("[data-settings-row=\"example.winter-glass/snowMode\"]")).toBeVisible();
    await expect(page.locator("[data-settings-row=\"example.winter-glass/snowRate\"]")).toBeVisible();
    if (shotDir !== undefined && shotDir !== "") {
        await nextFrames(page);
        await page.screenshot({path: join(shotDir, "settings-dark.png")});
    }
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-settings-window]")).toHaveCount(0);

    // 3. 高对比度偏好：强制关闭毛玻璃模糊（含卡片与主按钮）并回退至保证不透明的实底
    await page.emulateMedia({contrast: "more"});
    await nextFrames(page);
    const fallbackState = await page.evaluate(() => {
        const card = document.querySelector<HTMLElement>(".workbench-surface__card[data-panel-role]");
        const primary = document.querySelector<HTMLElement>("[data-nb-button-variant=\"primary\"]");
        return {
            cardBlur: card ? getComputedStyle(card).backdropFilter : null,
            cardBg: card ? getComputedStyle(card).backgroundColor : null,
            primaryBlur: primary ? getComputedStyle(primary).backdropFilter : "none",
        };
    });
    expect(fallbackState.cardBlur).toBe("none");
    expect(fallbackState.cardBg).toMatch(/^rgb\(/u);
    expect(fallbackState.primaryBlur).toBe("none");
    await page.emulateMedia({contrast: "no-preference"});

    // 3b. 同文档热切回默认 NeuroBook 主题（不经整页导航）：确认 document 未换、玻璃标记/变量/舞台画布全部清理且旧舞台不再响应输入
    await page.evaluate(() => {
        (window as unknown as {__wgSameDocument?: boolean}).__wgSameDocument = true;
    });
    await page.locator("[data-activity-item=\"nbook.settings\"]").click();
    await expect(page.locator("[data-settings-window]")).toBeVisible();
    await page.locator("[data-settings-nav=\"nbook.appearance\"]").click();
    const themeRow = page.locator("[data-settings-row=\"nbook.workbench/theme\"]");
    await themeRow.getByRole("combobox").click();
    await page.getByRole("option", {name: /^NeuroBook/u}).first().click();
    await expect(page.locator("html")).toHaveAttribute("data-nb-skin", "nbook");
    await expect(page.locator("html")).not.toHaveAttribute("data-nb-skin-glass");
    await expect(page.locator("html")).not.toHaveAttribute("data-nb-skin-input-frost");
    await expect(page.locator("[data-winter-glass-stage=\"active\"]")).toHaveCount(0);
    await expect(page.locator("[data-winter-glass-bg]")).toHaveCount(0);
    const afterSwitch = await page.evaluate(() => ({
        sameDoc: (window as unknown as {__wgSameDocument?: boolean}).__wgSameDocument === true,
        glassBlurVar: document.documentElement.style.getPropertyValue("--skin-glass-blur"),
        solidPanelVar: document.documentElement.style.getPropertyValue("--skin-glass-solid-panel"),
    }));
    expect(afterSwitch).toEqual({sameDoc: true, glassBlurVar: "", solidPanelVar: ""});
    // 关闭设置窗口后再次操作正文输入，确认旧舞台卸载彻底且不产生任何异常
    await page.locator("[data-activity-item=\"nbook.settings\"]").click();
    await expect(page.locator("[data-settings-window]")).toHaveCount(0);
    await prose.click();
    await page.keyboard.type("天晴。");
    await expect(prose).toContainText("天晴。");

    // 4. 书架页（亮色与 390px 窄屏）无横向溢出、玻璃书卡与键盘焦点环生效
    await writeFile(join(stateRoot, "settings.json"), JSON.stringify({[THEME_KEY]: WINTER_THEME, [APPEARANCE_KEY]: "light"}));
    await page.goto(new URL("/", server.url).href);
    await expect(page.locator("[data-bookshelf-page]")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-nb-appearance", "light");
    const firstCard = page.locator("[data-book-card]").first();
    await expect(firstCard).toHaveAttribute("data-nb-snow-ledge", "book-card");
    // 书架键盘导航聚焦第一张书卡：等待过渡收尾后确认 `.book-card--active` 保留 `--focus-ring`（2px 实环 + 3.5px 外环），不被玻璃阴影覆盖
    await page.locator("[data-shelf-cards][role=\"listbox\"]").focus();
    await expect(firstCard).toHaveClass(/book-card--active/u);
    await expect.poll(async () => firstCard.evaluate((el) => getComputedStyle(el).boxShadow)).toContain("0px 0px 0px 2px");
    const activeCardShadow = await firstCard.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(activeCardShadow).toContain("3.5px");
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
    expect(errors).toEqual([]);
});
