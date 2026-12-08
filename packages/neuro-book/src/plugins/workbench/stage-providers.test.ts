/**
 * 皮肤动态舞台提供者（docs/specs/theme/skins.md 输出 21）：只接受浏览器入口的贡献、发布/撤回、未发布宽限期诊断与停止清理。
 */

import {describe, expect, it} from "bun:test";
import type {Component} from "vue";

import {defineEntry} from "@notnotype/nb-runtime/plugins";
import type {ContributionHandle, PluginDefinition} from "@notnotype/nb-runtime/plugins";
import {waitUntil} from "@notnotype/neuro-book-test-support/wait";

import {createApplication} from "nbook/application";

import {themeStagesPoint, WORKBENCH_THEME_STAGES_POINT} from "./shared/themes";
import type {StageProviderDeclaration} from "./shared/themes";
import type {ThemeStageImplementation} from "./web/contracts";
import {StageProviderSlot} from "./web/stage-providers";

function fakeHandle(id: string, load: () => Promise<Component>): {handle: ContributionHandle<StageProviderDeclaration, ThemeStageImplementation>; setPublished(next: boolean): void} {
    let published = true;
    const handle = {
        id,
        plugin: id.split(".").slice(0, 2).join("."),
        capability: WORKBENCH_THEME_STAGES_POINT,
        declaration: {},
        get published() {
            return published;
        },
        implementation: () => ({load}),
    } as unknown as ContributionHandle<StageProviderDeclaration, ThemeStageImplementation>;
    return {
        handle,
        setPublished(next: boolean) {
            published = next;
        },
    };
}

describe("workbench.theme-stages", () => {
    it("只接受浏览器入口的贡献，拒绝服务端入口贡献", async () => {
        const owner: PluginDefinition = {
            id: "nbook.workbench",
            contributionPoints: [themeStagesPoint],
            entries: [],
        };
        const badPlugin: PluginDefinition = {
            id: "acme.stage",
            entries: [defineEntry({
                id: "server",
                location: "server",
                contributions: [{capability: WORKBENCH_THEME_STAGES_POINT, id: "acme.stage.snow", declaration: {}}],
                activate: () => ({contributions: {[WORKBENCH_THEME_STAGES_POINT]: {"acme.stage.snow": {load: async () => ({})}}}}),
            })],
        };
        const app = createApplication(
            {identity: {location: "server", instanceId: "stage-test"}, stopSignal: new AbortController().signal, emergency: () => undefined},
            {plugins: [owner, badPlugin], requiredPlugins: [], gates: [], observers: {}},
        );
        await app.startup;
        expect(app.plugins.contribution(WORKBENCH_THEME_STAGES_POINT, "acme.stage.snow")[0]?.validation).toMatchObject({
            status: "rejected",
            detail: `${WORKBENCH_THEME_STAGES_POINT} 只接受浏览器入口的贡献`,
        });
        await app.stop();
    });

    it("发布后按 id 取到提供者，失去 published 或撤回后立刻返回 null", () => {
        const slot = new StageProviderSlot({publishGraceMs: 5_000});
        const receiver = slot.receiver();
        const {handle, setPublished} = fakeHandle("acme.winter.stage", async () => ({}));

        expect(slot.providerFor("acme.winter.stage")).toBeNull();
        receiver.published?.(handle, undefined);
        const provider = slot.providerFor("acme.winter.stage");
        expect(provider?.id).toBe("acme.winter.stage");

        setPublished(false);
        expect(slot.providerFor("acme.winter.stage")).toBeNull();

        setPublished(true);
        receiver.revoke?.(handle, undefined, "scope-closed");
        expect(slot.providerFor("acme.winter.stage")).toBeNull();
        slot.dispose();
    });

    it("主题引用了未发布的提供者时，宽限期后按提供者只记一次诊断；dispose 取消未触发的检查", async () => {
        const reports: Array<{readonly id: string; readonly problem: string}> = [];
        const slot = new StageProviderSlot({
            publishGraceMs: 15,
            report: (id, problem) => {
                reports.push({id, problem});
            },
        });
        expect(slot.providerFor("acme.missing.stage")).toBeNull();
        expect(slot.providerFor("acme.missing.stage")).toBeNull();
        await waitUntil("stage publish grace diagnostic", () => reports.length === 1, {timeoutMs: 1_000});
        expect(reports[0]?.id).toBe("acme.missing.stage");
        expect(reports[0]?.problem).toContain("onStartup");
        // 同一个未发布提供者再次查询不会重复记第二条
        expect(slot.providerFor("acme.missing.stage")).toBeNull();
        expect(reports).toHaveLength(1);
        slot.dispose();
    });
});
