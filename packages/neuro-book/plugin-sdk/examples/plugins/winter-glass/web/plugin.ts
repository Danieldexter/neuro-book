/**
 * `example.winter-glass` 的浏览器入口：向 `workbench.theme-stages` 贡献动态舞台，向 `commands.definitions` 贡献
 * “抖落积雪”与“切换飘雪模式”两条命令。
 *
 * - 入口声明 `activationEvents: ["onStartup"]`：工作台不替提供者激活入口；未激活本皮肤时 `WinterGlassStage.vue` 不会下载也不会挂载，
 *   只有在用户选中“冬夜极光玻璃”时才按需动态导入组件。
 * - `settingsKey` 读取三档设置（`off` / `snow` / `snow-ledge`）与积累速度（`slow` / `normal` / `brisk`），实时传给舞台组件。
 */

import {ref} from "vue";

import {ok} from "@notnotype/nb-plugin-sdk";
import {settingsKey} from "@notnotype/nb-plugin-sdk/settings";
import {stageProvider} from "@notnotype/nb-plugin-sdk/workbench";

import {plugin, shakeSnowCommand, snowModeSetting, snowRateSetting, toggleSnowCommand, WINTER_STAGE_PROVIDER_NAME} from "../shared/contracts";
import type {SnowMode, SnowRate} from "../shared/contracts";

const snowStage = stageProvider(plugin, {
    name: WINTER_STAGE_PROVIDER_NAME,
    title: {"zh-CN": "冬夜飘雪与可扫积雪", "en-US": "Winter snowfall & snow ledges"},
    load: () => import("./WinterGlassStage.vue"),
});

const MODE_ORDER: ReadonlyArray<SnowMode> = ["snow-ledge", "snow", "off"];

export const winterGlassBrowserPlugin = plugin.definition([plugin.entry({
    location: "browser",
    activationEvents: ["onStartup"],
    dependencies: [{key: settingsKey}],
    contributions: {
        snowStage,
        shakeSnow: shakeSnowCommand,
        toggleSnow: toggleSnowCommand,
    },
    activate: (context) => {
        const settings = context.services.require(settingsKey);
        const snowMode = ref<SnowMode>(settings.get(snowModeSetting));
        const snowRate = ref<SnowRate>(settings.get(snowRateSetting));
        const shakeSeq = ref(0);

        // 随入口代次自动退订，无需手动在 onStop 里解绑。
        settings.onDidChange((keys) => {
            if (keys.includes(snowModeSetting.key)) snowMode.value = settings.get(snowModeSetting);
            if (keys.includes(snowRateSetting.key)) snowRate.value = settings.get(snowRateSetting);
        });

        return {
            contributions: {
                snowStage: snowStage.implement(() => ({
                    snowMode: snowMode.value,
                    snowRate: snowRate.value,
                    shakeSeq: shakeSeq.value,
                })),
                shakeSnow: shakeSnowCommand.implement(() => {
                    shakeSeq.value += 1;
                    return ok(null);
                }),
                toggleSnow: toggleSnowCommand.implement(async () => {
                    const current = settings.get(snowModeSetting);
                    const next = MODE_ORDER[(MODE_ORDER.indexOf(current) + 1) % MODE_ORDER.length] ?? "snow-ledge";
                    const result = await settings.update(snowModeSetting, next);
                    if (!result.ok) return {ok: false, code: "update-failed", reason: `更新设置失败：${result.code}`};
                    snowMode.value = next;
                    return ok(next);
                }),
            },
        };
    },
})]);
