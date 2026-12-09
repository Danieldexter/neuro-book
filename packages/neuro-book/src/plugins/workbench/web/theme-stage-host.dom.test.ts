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
import {clipLedgeAgainstOccluders, createThemeStageHost, createViewportLedgeTracker} from "./theme-stage-host";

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

    it("clipLedgeAgainstOccluders 保留原卡片 id 并以 visibleSpans 裁切，重叠弹窗之间按叠放次序逐层裁切", () => {
        const card = {id: "editor", kind: "shell-card" as const, left: 100, top: 50, width: 800, height: 600, radius: 12, radiusRight: 12, zOrder: 1};
        const dialog = {id: "dlg-low", zOrder: 89000001, left: 300, top: 30, right: 700, bottom: 500};
        const clipped = clipLedgeAgainstOccluders(card, [dialog]);
        expect(clipped.id).toBe("editor");
        expect(clipped.width).toBe(800);
        expect(clipped.visibleSpans).toEqual([
            {start: 0, end: 200},
            {start: 600, end: 800},
        ]);

        // 弹窗自身不被自己裁切，但会被严格位于其上方的菜单/更高弹窗裁切。
        const lowDialog = {id: "dlg-low", kind: "dialog" as const, left: 300, top: 30, width: 400, height: 470, radius: 12, radiusRight: 12, zOrder: 89000001};
        const upperMenu = {id: "menu-high", zOrder: 89990002, left: 420, top: 20, right: 620, bottom: 260};
        expect(clipLedgeAgainstOccluders(lowDialog, [dialog])).toEqual(lowDialog);
        const clippedDialog = clipLedgeAgainstOccluders(lowDialog, [dialog, upperMenu]);
        expect(clippedDialog.id).toBe("dlg-low");
        expect(clippedDialog.visibleSpans).toEqual([
            {start: 0, end: 120},
            {start: 320, end: 400},
        ]);

        // 位于上方的菜单不被下层弹窗裁切。
        const highMenuLedge = {id: "menu-high", kind: "popover" as const, left: 420, top: 20, width: 200, height: 240, radius: 8, radiusRight: 8, zOrder: 89990002};
        expect(clipLedgeAgainstOccluders(highMenuLedge, [dialog, upperMenu])).toEqual(highMenuLedge);
    });

    it("createViewportLedgeTracker 在大书架下只测量 IntersectionObserver 报告的可见书卡，屏外卡片零布局读取", () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        let rectReads = 0;
        const cards: HTMLElement[] = [];
        for (let i = 0; i < 60; i += 1) {
            const card = document.createElement("article");
            card.setAttribute("data-nb-snow-ledge", "book-card");
            card.setAttribute("data-book-card", `book-${String(i)}`);
            card.getBoundingClientRect = () => {
                rectReads += 1;
                const top = i < 4 ? 100 + i * 160 : 5000 + i * 160;
                return {left: 40, top, right: 340, bottom: top + 140, width: 300, height: 140, x: 40, y: top, toJSON: () => ({})};
            };
            container.appendChild(card);
            cards.push(card);
        }

        const ioHook: {cb: ((entries: ReadonlyArray<{readonly target: Element; readonly isIntersecting: boolean}>) => void) | null} = {cb: null};
        const originalIO = (globalThis as {IntersectionObserver?: unknown}).IntersectionObserver;
        class FakeIO {
            constructor(cb: (entries: ReadonlyArray<{readonly target: Element; readonly isIntersecting: boolean}>) => void) {
                ioHook.cb = cb;
            }
            observe(): void {}
            unobserve(): void {}
            disconnect(): void {}
        }
        (globalThis as {IntersectionObserver?: unknown}).IntersectionObserver = FakeIO;

        try {
            const tracker = createViewportLedgeTracker();
            // 大书架初始化不预先测量全部 60 张卡片。
            expect(tracker.read()).toEqual([]);
            expect(rectReads).toBe(0);

            // 模拟仅前 4 张卡片进入视口。
            ioHook.cb?.(cards.slice(0, 4).map((target) => ({target, isIntersecting: true})));
            const ledges = tracker.read();
            expect(ledges).toHaveLength(4);
            expect(rectReads).toBe(4);
            tracker.dispose();
        } finally {
            (globalThis as {IntersectionObserver?: unknown}).IntersectionObserver = originalIO;
            container.remove();
        }
    });
});
