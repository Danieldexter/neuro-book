/**
 * 场景 11：冬夜极光玻璃外部皮肤插件（`plugins/winter-glass`）。
 *
 * 要说明的事：
 * - 主题声明（`workbench.themes`）带上 `Look.glass`（单层冰透毛玻璃 + `inputFrost` 冰裂输入框）与 `stageProvider`（`workbench.theme-stages`），
 *   亮暗两套 33 色全部满足 WCAG AA >= 4.5:1 对比度。
 * - 动态舞台提供者由浏览器入口交付（`onStartup`），入口停止时内核撤回实现；未选本主题时不执行组件加载回调也不挂载舞台。
 * - 设置项 `snowMode` 默认 `snow-ledge`（缓慢积雪 + 边沿滑落 + 鼠标扫雪），提供 `off` / `snow` / `snow-ledge` 三档，
 *   命令 `toggle-snow` 循环切换三档，`shake-snow` 抖落积雪。
 * - 1D 高度场物理核无 DOM 依赖：验证圆角收薄、持续积累、超载边沿滑落、鼠标扫雪扣减与扬粉、`off` 零推进与窄屏减半。
 *
 * 行为合同：docs/specs/theme/skins.md（输出 20、21）、docs/specs/runtime/plugins.md（贡献发布与撤回）。
 */

import {afterAll, afterEach, beforeAll, describe, expect, it} from "bun:test";
import {rm} from "node:fs/promises";
import {join} from "node:path";

import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";

import {definitionAt} from "nbook/manifest";
import {commandServiceKey} from "nbook/plugins/commands/shared/contracts";
import {settingsKey} from "nbook/plugins/settings/shared/contracts";
import {WORKBENCH_THEME_STAGES_POINT, WORKBENCH_THEMES_POINT} from "nbook/plugins/workbench/shared/theme-points";
import {clipLedgeAgainstOccluders} from "nbook/plugins/workbench/web/theme-stage-host";
import {composite, contrast, parseColor} from "nbook/ui/theme/color";
import {checkContrast, CONTRAST_KEYS} from "nbook/ui/theme/contrast-checks";

import {descriptor, WINTER_GLASS_THEME} from "../plugins/winter-glass/plugin";
import {SHAKE_SNOW_COMMAND, snowModeSetting, TOGGLE_SNOW_COMMAND, WINTER_STAGE_PROVIDER, WINTER_THEME_ID} from "../plugins/winter-glass/shared/contracts";
import {winterGlassBrowserPlugin} from "../plugins/winter-glass/web/plugin";
import {cornerFactor, glassEdgeOffsetY, MAX_SNOW_HEIGHT, SnowWorld} from "../plugins/winter-glass/web/snow-physics";
import {serviceProbe} from "../testing/probes";
import {Stage} from "../testing/stage";
import {workbenchStandIn} from "../testing/workbench";

let tmp = "";
let cases = 0;
const stages: Stage[] = [];

beforeAll(async () => {
    tmp = await createTestTmpRoot("neuro-book-examples", "示例场景 11：冬夜极光玻璃外部皮肤");
});

afterEach(async () => {
    for (const stage of stages.splice(0)) {
        for (const result of await stage.close()) expect(result).toEqual({status: "closed"});
    }
});

afterAll(async () => {
    if (tmp !== "") await rm(tmp, {recursive: true, force: true});
});

async function world() {
    cases += 1;
    const stage = new Stage(join(tmp, `case-${String(cases)}`));
    stages.push(stage);
    const {router} = await stage.server({plugins: [definitionAt("server", descriptor, undefined)]});
    const workbench = workbenchStandIn();
    const probe = serviceProbe("example.winter-probe", "browser", [commandServiceKey, settingsKey]);
    const window = await stage.window(router, "w1", {
        plugins: [
            workbench.definition,
            probe.definition,
            definitionAt("browser", descriptor, winterGlassBrowserPlugin),
        ],
    });
    return {stage, window, workbench, probe};
}

describe("场景 11：冬夜极光玻璃外部皮肤插件", () => {
    it("主题与舞台提供者都被接受；亮暗两套配色全部达到 WCAG AA >= 4.5:1", async () => {
        const {window, workbench} = await world();

        const theme = window.plugins.contribution(WORKBENCH_THEMES_POINT, WINTER_THEME_ID)[0];
        expect(theme?.validation).toEqual({status: "accepted"});
        expect((theme?.declaration as {readonly stageProvider?: string}).stageProvider).toBe(WINTER_STAGE_PROVIDER);

        const stageProvider = window.plugins.contribution(WORKBENCH_THEME_STAGES_POINT, WINTER_STAGE_PROVIDER)[0];
        expect(stageProvider?.validation).toEqual({status: "accepted"});
        expect(stageProvider).toMatchObject({status: "available", delivery: {status: "delivered", receiver: {plugin: "nbook.workbench"}}});
        expect(typeof workbench.stageProvider(WINTER_STAGE_PROVIDER)?.load).toBe("function");

        for (const look of [WINTER_GLASS_THEME.dark, WINTER_GLASS_THEME.light]) {
            const checks = checkContrast(look.colors ?? {});
            // 要求全部预期文字项均可解析且逐项通过（ok === true），绝不把无法计算的 ok: null 当作通过。
            expect(checks.map((item) => item.key)).toEqual([...CONTRAST_KEYS]);
            for (const item of checks) {
                expect(item.ok).toBe(true);
            }
            // 另行核对真实玻璃合成底色（卡片面叠页面底、护眼版心叠编辑框、主按钮底配反色文字）均达到 WCAG AA >= 4.5:1。
            const bgMain = parseColor(look.colors!["--bg-main"]!)!;
            const cardOverMain = composite(parseColor(look.glass!.cardSurface!)!, bgMain);
            const editorOverMain = composite(parseColor(look.glass!.editorSurface!)!, bgMain);
            const paperOverEditor = composite(parseColor(look.glass!.paperSurface!)!, editorOverMain);
            const textMain = parseColor(look.colors!["--text-main"]!)!;
            const textSecondary = parseColor(look.colors!["--text-secondary"]!)!;
            const textMuted = parseColor(look.colors!["--text-muted"]!)!;
            const accentMain = parseColor(look.colors!["--accent-main"]!)!;
            const textInverse = parseColor(look.colors!["--text-inverse"]!)!;
            expect(contrast(textMain, cardOverMain)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(textSecondary, cardOverMain)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(textMuted, cardOverMain)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(textMain, paperOverEditor)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(textInverse, accentMain)).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("默认 snowMode 为 snow-ledge；toggle-snow 顺序与并发执行均正确推进三档，shake-snow 返回成功", async () => {
        const {probe} = await world();
        const settings = probe.get(settingsKey);
        const commands = probe.get(commandServiceKey);
        expect(settings.get(snowModeSetting)).toBe("snow-ledge");

        // 并发触发两次 toggle-snow：应按序推进 snow-ledge → snow → off，绝不丢失第二次操作。
        const [first, second] = await Promise.all([
            commands.execute(TOGGLE_SNOW_COMMAND, {}),
            commands.execute(TOGGLE_SNOW_COMMAND, {}),
        ]);
        expect(first).toEqual({ok: true, value: "snow"});
        expect(second).toEqual({ok: true, value: "off"});
        expect(settings.get(snowModeSetting)).toBe("off");

        expect(await commands.execute(TOGGLE_SNOW_COMMAND, {})).toEqual({ok: true, value: "snow-ledge"});
        expect(settings.get(snowModeSetting)).toBe("snow-ledge");
        expect(await commands.execute(SHAKE_SNOW_COMMAND, {})).toEqual({ok: true, value: null});
    });

    it("入口停止后舞台提供者实现被内核撤回", async () => {
        cases += 1;
        const stage = new Stage(join(tmp, `case-${String(cases)}`));
        stages.push(stage);
        const {router} = await stage.server({plugins: [definitionAt("server", descriptor, undefined)]});
        const workbench = workbenchStandIn();
        const window = await stage.window(router, "w1", {plugins: [workbench.definition]});

        const attached = await stage.attach(window, definitionAt("browser", descriptor, winterGlassBrowserPlugin), "browser");
        expect(workbench.stageProvider(WINTER_STAGE_PROVIDER)).not.toBeNull();

        expect((await attached.stop()).status).toBe("closed");
        expect(workbench.stageProvider(WINTER_STAGE_PROVIDER)).toBeNull();
        expect(window.plugins.contribution(WORKBENCH_THEME_STAGES_POINT, WINTER_STAGE_PROVIDER)[0]).toMatchObject({status: "revoked", reason: "scope-closed"});
    });
});

describe("冬夜极光玻璃 1D 积雪与扫雪物理核", () => {
    it("窄屏自动减半粒子数；关闭模式下 step 不推进任何状态", () => {
        const sim = new SnowWorld(() => 0.4);
        sim.resize(1440, 900);
        const desktopCount = sim.bgFlakes.length + sim.fgFlakes.length;
        sim.resize(390, 844);
        const mobileCount = sim.bgFlakes.length + sim.fgFlakes.length;
        expect(mobileCount).toBeLessThan(desktopCount);

        const beforeY = sim.bgFlakes[0]!.y;
        sim.step(0.016, 1, "off", "slow");
        expect(sim.bgFlakes[0]!.y).toBe(beforeY);
    });

    it("积雪在圆角处自然收薄、随时间积累并超过临界厚度后沿边沿滑落", () => {
        let seed = 1;
        const rand = (): number => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };
        const sim = new SnowWorld(rand);
        sim.syncLedges([{id: "sidebar", kind: "shell-card", left: 40, top: 100, width: 240, height: 400, radius: 14, radiusRight: 0}], true);
        const ledge = sim.ledges.get("sidebar")!;
        expect(cornerFactor(0, ledge.bins.length, ledge.radiusLeft, ledge.radiusRight)).toBeLessThan(cornerFactor(Math.floor(ledge.bins.length / 2), ledge.bins.length, ledge.radiusLeft, ledge.radiusRight));
        // 拼接直边（radiusRight = 0）右端不收薄、与相邻卡片无缝相接；圆角端沿真实圆弧向下弯曲。
        expect(cornerFactor(ledge.bins.length - 1, ledge.bins.length, ledge.radiusLeft, ledge.radiusRight)).toBe(1);
        expect(glassEdgeOffsetY(120, 240, 14, 0)).toBe(0);
        expect(glassEdgeOffsetY(2, 240, 14, 0)).toBeGreaterThan(5);
        expect(glassEdgeOffsetY(238, 240, 14, 0)).toBe(0);

        // 强制堆厚超过临界高度，推进若干帧验证自然滑落与雪团产生。
        ledge.bins.fill(MAX_SNOW_HEIGHT + 1.5);
        for (let frame = 0; frame < 8; frame += 1) {
            sim.step(0.016, frame * 0.016, "snow-ledge", "brisk");
        }
        expect(sim.edgeDropCount).toBeGreaterThan(0);
        expect(sim.looseParticles.length).toBeGreaterThan(0);
    });

    it("鼠标划过卡片顶沿会扣减积雪并扬起雪粉；抖落清空全部高度场", () => {
        const sim = new SnowWorld(() => 0.5);
        sim.syncLedges([{id: "card-1", kind: "book-card", left: 100, top: 200, width: 200, height: 180, radius: 14}], true);
        const ledge = sim.ledges.get("card-1")!;
        ledge.bins.fill(6);
        const sumBefore = ledge.bins.reduce((acc, value) => acc + value, 0);

        const brushed = sim.brushAt(200, 200, 18, 2);
        const sumAfter = ledge.bins.reduce((acc, value) => acc + value, 0);
        expect(brushed).toBe(true);
        expect(sim.brushedCount).toBe(1);
        expect(sumAfter).toBeLessThan(sumBefore);
        expect(sim.looseParticles.some((p) => p.kind === "powder")).toBe(true);

        sim.shakeAll();
        expect(ledge.bins.reduce((acc, value) => acc + value, 0)).toBe(0);
    });

    it("弹窗遮住卡片中段再关闭后，卡片原高度场积雪完整保留且不穿透弹窗扫雪", () => {
        const sim = new SnowWorld(() => 0.5);
        const card = {id: "editor", kind: "shell-card" as const, left: 100, top: 60, width: 600, height: 500, radius: 12, radiusRight: 12, zOrder: 1};
        sim.syncLedges([card], true);
        const ledge = sim.ledges.get("editor")!;
        ledge.bins.fill(2.0);
        const totalBefore = ledge.bins.reduce((acc, value) => acc + value, 0);

        // 打开弹窗遮住卡片中段 [260, 540]
        const dialog = {id: "settings", zOrder: 90000001, left: 260, top: 40, right: 540, bottom: 480};
        const clipped = clipLedgeAgainstOccluders(card, [dialog]);
        sim.syncLedges([clipped], false);
        expect(sim.ledges.get("editor")?.bins.reduce((acc, value) => acc + value, 0)).toBeCloseTo(totalBefore, 4);

        // 在被弹窗遮住的中心处划过指针不应穿透扫雪
        expect(sim.brushAt(400, 60, 24, 0)).toBe(false);
        expect(sim.ledges.get("editor")?.bins.reduce((acc, value) => acc + value, 0)).toBeCloseTo(totalBefore, 4);

        // 关闭弹窗后，原卡片整段积雪依然保留
        sim.syncLedges([card], false);
        expect(sim.ledges.get("editor")?.bins.reduce((acc, value) => acc + value, 0)).toBeCloseTo(totalBefore, 4);
    });
});
