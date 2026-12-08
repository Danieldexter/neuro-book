/**
 * 皮肤动态舞台宿主（docs/specs/theme/skins.md 输出 21）：仅当当前激活（或预览）皮肤声明了 `stageProvider` 且该提供者
 * 已发布时，异步加载并挂载舞台组件；切走皮肤、提供者撤回或渲染出错时立即卸载，工作台与编辑器不受影响。
 *
 * 用渲染函数而不是 `.vue`：窗口的合同测试在 bun test 中导入真实工作台插件，bun 不能加载 `.vue`。
 */

import {defineComponent, h, markRaw, onErrorCaptured, onUnmounted, shallowRef} from "vue";
import type {Component, PropType, Ref} from "vue";

import type {ThemeStageContext, ThemeStageLedge, ThemeStageRect} from "../shared/theme-points";
import type {ThemeStageProvider} from "./stage-providers";

export interface ActiveThemeStage {
    readonly skinId: string;
    readonly provider: ThemeStageProvider;
}

export interface ThemeStageHostOptions {
    readonly resolve: () => ActiveThemeStage | null;
    readonly appearance: Readonly<Ref<"light" | "dark">>;
    readonly working: Readonly<Ref<boolean>>;
    readonly foregroundZIndex: number;
    readonly readLedges?: () => ReadonlyArray<ThemeStageLedge>;
    readonly readReadingZones?: () => ReadonlyArray<ThemeStageRect>;
    readonly report: (message: string) => void;
}

const LEDGE_SELECTOR = "[data-nb-snow-ledge], .acv-notice-card, .nb-ui-dialog-surface, .nb-ui-popover-surface:not(.nb-ui-tooltip-surface):not(.acv-notice-card)";
const READING_ZONE_SELECTOR = ".markdown-control, [data-editor-prose]";

/** 最小浏览器结构接口：本模块由工作台入口导入、进入后端 tsc（无 DOM 库），不直接写全局 DOM 类型名。 */
interface LedgeElementLike {
    readonly id: string;
    readonly classList: {contains(name: string): boolean};
    getAttribute(name: string): string | null;
    getBoundingClientRect(): {readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number};
}
interface LedgeDocumentLike {
    querySelectorAll(selector: string): Iterable<LedgeElementLike>;
}
interface LedgeWindowLike {
    readonly innerWidth: number;
    readonly innerHeight: number;
    getComputedStyle(el: LedgeElementLike): {
        readonly display: string;
        readonly visibility: string;
        readonly opacity: string;
        readonly borderTopLeftRadius: string;
        readonly borderTopRightRadius: string;
    };
}

interface OccluderRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** 从一条横向承接段里裁掉被上层对话框/浮层遮住的区间，避免底层卡片的积雪穿画到弹窗上面。 */
export function clipLedgeAgainstOccluders(ledge: ThemeStageLedge, occluders: ReadonlyArray<OccluderRect>): ReadonlyArray<ThemeStageLedge> {
    if (ledge.kind === "dialog" || ledge.kind === "popover" || occluders.length === 0) return [ledge];
    let spans: Array<{left: number; right: number; radiusLeft: number; radiusRight: number}> = [
        {left: ledge.left, right: ledge.left + ledge.width, radiusLeft: ledge.radius, radiusRight: ledge.radiusRight ?? ledge.radius},
    ];
    for (const occ of occluders) {
        // 遮挡物覆盖了这条上沿的竖向带（上沿上下 12px 积雪区）才裁切。
        if (ledge.top + 8 < occ.top || ledge.top - 12 > occ.bottom) continue;
        const next: typeof spans = [];
        for (const span of spans) {
            if (occ.right <= span.left || occ.left >= span.right) {
                next.push(span);
                continue;
            }
            if (occ.left > span.left + 24) {
                next.push({left: span.left, right: occ.left, radiusLeft: span.radiusLeft, radiusRight: 0});
            }
            if (occ.right < span.right - 24) {
                next.push({left: occ.right, right: span.right, radiusLeft: 0, radiusRight: span.radiusRight});
            }
        }
        spans = next;
        if (spans.length === 0) break;
    }
    return spans.map((span, idx) => ({
        ...ledge,
        id: spans.length === 1 ? ledge.id : `${ledge.id}#${String(idx)}`,
        left: span.left,
        width: span.right - span.left,
        radius: span.radiusLeft,
        radiusRight: span.radiusRight,
    }));
}

/** 读取当前视口内可见的玻璃承接面只读矩形快照；不暴露宿主 DOM 元素，测试或非浏览器环境返回空数组。 */
export function readViewportLedges(): ReadonlyArray<ThemeStageLedge> {
    const doc = (globalThis as {document?: LedgeDocumentLike}).document;
    const win = (globalThis as {window?: LedgeWindowLike}).window;
    if (doc === undefined || win === undefined) return [];
    const viewW = win.innerWidth;
    const viewH = win.innerHeight;
    const elements = doc.querySelectorAll(LEDGE_SELECTOR);
    const raw: ThemeStageLedge[] = [];
    const occluders: OccluderRect[] = [];
    let index = 0;
    for (const el of elements) {
        const rect = el.getBoundingClientRect();
        // 排除窄条与过小元素，避免在窄工具条或狭缝里挂出残缺积雪；同时避开顶部菜单栏区域。
        if (rect.width < 120 || rect.height < 28) continue;
        if (rect.bottom <= 0 || rect.top >= viewH || rect.right <= 0 || rect.left >= viewW) continue;
        const style = win.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity) === 0) continue;
        const attr = el.getAttribute("data-nb-snow-ledge");
        const kind: ThemeStageLedge["kind"] = attr === "shell-card"
            ? "shell-card"
            : attr === "book-card"
                ? "book-card"
                : el.classList.contains("acv-notice-card")
                    ? "notice-card"
                    : el.classList.contains("nb-ui-dialog-surface")
                        ? "dialog"
                        : "popover";
        if (kind === "shell-card" && rect.top < 28) continue;
        if (kind === "dialog" || kind === "popover") {
            occluders.push({left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom});
        }
        const id = el.getAttribute("data-shell-card")
            ?? el.getAttribute("data-book-card")
            ?? (el.id !== "" ? el.id : `${kind}:${String(index)}`);
        index += 1;
        const parsedLeft = Number.parseFloat(style.borderTopLeftRadius);
        const parsedRight = Number.parseFloat(style.borderTopRightRadius);
        const radius = Number.isFinite(parsedLeft) && parsedLeft >= 0 ? parsedLeft : 0;
        const radiusRight = Number.isFinite(parsedRight) && parsedRight >= 0 ? parsedRight : radius;
        raw.push({id, kind, left: rect.left, top: rect.top, width: rect.width, height: rect.height, radius, radiusRight});
    }
    if (occluders.length === 0) return raw;
    return raw.flatMap((ledge) => clipLedgeAgainstOccluders(ledge, occluders));
}

/** 读取当前视口内可见的正文阅读区矩形（Markdown 稿纸），供舞台压低正文上方雪花不透明度。 */
export function readViewportReadingZones(): ReadonlyArray<ThemeStageRect> {
    const doc = (globalThis as {document?: LedgeDocumentLike}).document;
    const win = (globalThis as {window?: LedgeWindowLike}).window;
    if (doc === undefined || win === undefined) return [];
    const viewW = win.innerWidth;
    const viewH = win.innerHeight;
    const result: ThemeStageRect[] = [];
    for (const el of doc.querySelectorAll(READING_ZONE_SELECTOR)) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 80) continue;
        if (rect.bottom <= 0 || rect.top >= viewH || rect.right <= 0 || rect.left >= viewW) continue;
        const style = win.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        result.push({left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom});
    }
    return result;
}

const StageFrame = defineComponent({
    name: "WorkbenchThemeStageFrame",
    props: {
        provider: {type: Object as PropType<ThemeStageProvider>, required: true},
        context: {type: Object as PropType<ThemeStageContext>, required: true},
        report: {type: Function as PropType<(message: string) => void>, required: true},
    },
    setup(props) {
        const component = shallowRef<Component | null>(null);
        const failed = shallowRef(false);
        let mounted = true;
        onUnmounted(() => {
            mounted = false;
        });
        const provider = props.provider;
        provider.load().then(
            (loaded) => {
                if (mounted) component.value = markRaw(loaded);
            },
            (error: unknown) => {
                if (!mounted) return;
                failed.value = true;
                props.report(`皮肤舞台 ${provider.id} 加载失败：${error instanceof Error ? error.message : String(error)}`);
            },
        );
        onErrorCaptured((error) => {
            failed.value = true;
            props.report(`皮肤舞台 ${provider.id} 出错，已卸下：${error instanceof Error ? error.message : String(error)}`);
            // 不再往上传：页面、工作台与编辑器照常运行。
            return false;
        });
        return () => (failed.value || component.value === null ? null : h(component.value, {context: props.context}));
    },
});

export function createThemeStageHost(options: ThemeStageHostOptions): Component {
    const keys = new WeakMap<ThemeStageProvider, number>();
    let next = 0;
    const keyOf = (provider: ThemeStageProvider): number => {
        let key = keys.get(provider);
        if (key === undefined) {
            next += 1;
            key = next;
            keys.set(provider, key);
        }
        return key;
    };
    const readLedges = options.readLedges ?? readViewportLedges;
    const readReadingZones = options.readReadingZones ?? readViewportReadingZones;
    return defineComponent({
        name: "WorkbenchThemeStageHost",
        setup() {
            return () => {
                const active = options.resolve();
                if (active === null) return null;
                const context: ThemeStageContext = {
                    skinId: active.skinId,
                    appearance: options.appearance,
                    working: options.working,
                    zIndex: {foreground: options.foregroundZIndex},
                    readLedges,
                    readReadingZones,
                };
                return h(StageFrame, {
                    key: `${active.skinId}:${String(keyOf(active.provider))}`,
                    provider: active.provider,
                    context,
                    report: options.report,
                });
            };
        },
    });
}
