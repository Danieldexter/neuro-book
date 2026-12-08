/**
 * 皮肤动态舞台宿主（docs/specs/theme/skins.md 输出 21）：仅当激活皮肤声明了已发布的 stageProvider 时挂载、
 * 透传响应式上下文与只读承接面查询、切换/撤回即卸载并丢弃迟到加载、加载与渲染错误独立隔离。
 */
import {mount} from "@vue/test-utils";
import {defineComponent, h, nextTick, onUnmounted, ref} from "vue";
import type {Component, PropType} from "vue";
import {describe, expect, it, vi} from "vitest";

import type {ThemeStageContext} from "../shared/theme-points";
import type {ThemeStageProvider} from "./stage-providers";
import {clipLedgeAgainstOccluders, createThemeStageHost} from "./theme-stage-host";

describe("createThemeStageHost", () => {
    it("按激活皮肤挂载与卸载舞台组件，并透传响应式 appearance、working、zIndex 与 readLedges", async () => {
        const activeSkin = ref("acme.winter.skin");
        const appearance = ref<"light" | "dark">("dark");
        const working = ref(false);
        let unmounted = 0;

        const StageView = defineComponent({
            name: "FakeWinterStage",
            props: {context: {type: Object as PropType<ThemeStageContext>, required: true}},
            setup(props) {
                onUnmounted(() => {
                    unmounted += 1;
                });
                return () => h("div", {
                    "data-fake-stage": props.context.skinId,
                    "data-appearance": props.context.appearance.value,
                    "data-working": String(props.context.working.value),
                    "data-z": String(props.context.zIndex.foreground),
                    "data-ledges": String(props.context.readLedges().length),
                });
            },
        });

        const provider: ThemeStageProvider = {id: "acme.winter.stage", load: async () => StageView};
        const reports: string[] = [];
        const Host = createThemeStageHost({
            resolve: () => (activeSkin.value === "acme.winter.skin" ? {skinId: activeSkin.value, provider} : null),
            appearance,
            working,
            foregroundZIndex: 9250,
            readLedges: () => [{id: "sidebar", kind: "shell-card", left: 0, top: 40, width: 240, height: 500, radius: 12}],
            report: (message) => reports.push(message),
        });

        const wrapper = mount(Host);
        await vi.waitFor(() => {
            expect(wrapper.find("[data-fake-stage]").exists()).toBe(true);
        });
        expect(wrapper.find("[data-fake-stage]").attributes()).toMatchObject({
            "data-fake-stage": "acme.winter.skin",
            "data-appearance": "dark",
            "data-working": "false",
            "data-z": "9250",
            "data-ledges": "1",
        });

        appearance.value = "light";
        working.value = true;
        await nextTick();
        expect(wrapper.find("[data-fake-stage]").attributes("data-appearance")).toBe("light");
        expect(wrapper.find("[data-fake-stage]").attributes("data-working")).toBe("true");

        activeSkin.value = "nbook";
        await nextTick();
        expect(wrapper.find("[data-fake-stage]").exists()).toBe(false);
        expect(unmounted).toBe(1);
        expect(reports).toEqual([]);
        wrapper.unmount();
    });

    it("舞台组件加载失败或渲染抛错时记诊断、只卸下舞台，不影响兄弟内容", async () => {
        const reports: string[] = [];
        const CrashingStage = defineComponent({
            name: "CrashingStage",
            setup() {
                return () => {
                    throw new Error("stage boom");
                };
            },
        });

        const provider = ref<ThemeStageProvider | null>({id: "acme.bad.load", load: async () => Promise.reject(new Error("network failed"))});
        const Host = createThemeStageHost({
            resolve: () => (provider.value === null ? null : {skinId: "acme.bad.skin", provider: provider.value}),
            appearance: ref("dark"),
            working: ref(false),
            foregroundZIndex: 9250,
            report: (message) => reports.push(message),
        });

        const Shell = defineComponent({
            setup: () => () => h("div", [h(Host), h("span", {"data-shell-alive": ""}, "ok")]),
        });
        const wrapper = mount(Shell);

        await vi.waitFor(() => {
            expect(reports).toHaveLength(1);
        });
        expect(reports[0]).toContain("加载失败");
        expect(wrapper.find("[data-shell-alive]").text()).toBe("ok");

        provider.value = {id: "acme.bad.render", load: async () => CrashingStage};
        await vi.waitFor(() => {
            expect(reports).toHaveLength(2);
        });
        expect(reports[1]).toContain("出错，已卸下");
        expect(wrapper.find("[data-shell-alive]").text()).toBe("ok");
        wrapper.unmount();
    });

    it("切换皮肤后，迟到的异步加载结果会被丢弃而不挂上", async () => {
        let resolveLoad: ((component: Component) => void) | null = null;
        const active = ref(true);
        const LateStage = defineComponent({name: "LateStage", setup: () => () => h("div", {"data-late": ""})});
        const provider: ThemeStageProvider = {
            id: "acme.late.stage",
            load: () => new Promise<Component>((resolve) => {
                resolveLoad = resolve;
            }),
        };
        const Host = createThemeStageHost({
            resolve: () => (active.value ? {skinId: "acme.late.skin", provider} : null),
            appearance: ref("dark"),
            working: ref(false),
            foregroundZIndex: 9250,
            report: () => undefined,
        });

        const wrapper = mount(Host);
        active.value = false;
        await nextTick();
        resolveLoad!(LateStage);
        await nextTick();
        expect(wrapper.find("[data-late]").exists()).toBe(false);
        wrapper.unmount();
    });

    it("clipLedgeAgainstOccluders 裁掉被对话框遮挡的底层卡片上沿，保留两侧未遮挡部分", () => {
        const card = {id: "editor", kind: "shell-card" as const, left: 100, top: 50, width: 800, height: 600, radius: 12, radiusRight: 12};
        const dialog = {left: 300, top: 30, right: 700, bottom: 500};
        const clipped = clipLedgeAgainstOccluders(card, [dialog]);
        expect(clipped).toEqual([
            {...card, id: "editor#0", left: 100, width: 200, radius: 12, radiusRight: 0},
            {...card, id: "editor#1", left: 700, width: 200, radius: 0, radiusRight: 12},
        ]);
        // 对话框自己不被裁切
        const ownDialog = {id: "dlg", kind: "dialog" as const, left: 300, top: 30, width: 400, height: 470, radius: 12, radiusRight: 12};
        expect(clipLedgeAgainstOccluders(ownDialog, [dialog])).toEqual([ownDialog]);
    });
});
