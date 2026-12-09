/**
 * 皮肤动态舞台宿主（docs/specs/theme/skins.md 输出 21）：仅当当前激活（或预览）皮肤声明了 `stageProvider` 且该提供者
 * 已发布时，异步加载并挂载舞台组件；切走皮肤、提供者撤回或渲染出错时立即卸载，工作台与编辑器不受影响。
 *
 * 用渲染函数而不是 `.vue`：窗口的合同测试在 bun test 中导入真实工作台插件，bun 不能加载 `.vue`。
 */

import {defineComponent, h, markRaw, onErrorCaptured, onUnmounted, shallowRef} from "vue";
import type {Component, PropType, Ref} from "vue";

import type {ThemeStageContext, ThemeStageLedge, ThemeStageRect, ThemeStageSpan} from "../shared/theme-points";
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
    readonly nodeType?: number;
    readonly isConnected?: boolean;
    readonly parentElement?: LedgeElementLike | null;
    readonly classList: {contains(name: string): boolean};
    matches?(selector: string): boolean;
    querySelectorAll?(selector: string): Iterable<LedgeElementLike>;
    compareDocumentPosition?(other: LedgeElementLike): number;
    getAttribute(name: string): string | null;
    getBoundingClientRect(): {readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number};
}
interface LedgeDocumentLike {
    readonly body?: LedgeElementLike | null;
    querySelectorAll(selector: string): Iterable<LedgeElementLike>;
}
interface LedgeWindowLike {
    readonly innerWidth: number;
    readonly innerHeight: number;
    getComputedStyle(el: LedgeElementLike): {
        readonly display: string;
        readonly visibility: string;
        readonly opacity: string;
        readonly zIndex?: string;
        readonly borderTopLeftRadius: string;
        readonly borderTopRightRadius: string;
    };
}
interface IntersectionObserverEntryLike {
    readonly target: LedgeElementLike;
    readonly isIntersecting: boolean;
}
interface IntersectionObserverLike {
    observe(target: LedgeElementLike): void;
    unobserve(target: LedgeElementLike): void;
    disconnect(): void;
}
type IntersectionObserverCtor = new (callback: (entries: ReadonlyArray<IntersectionObserverEntryLike>) => void, options?: {readonly rootMargin?: string; readonly threshold?: number}) => IntersectionObserverLike;
interface MutationRecordLike {
    readonly addedNodes: Iterable<LedgeElementLike>;
    readonly removedNodes: Iterable<LedgeElementLike>;
}
interface MutationObserverLike {
    observe(target: LedgeElementLike, options: {readonly childList: boolean; readonly subtree: boolean}): void;
    disconnect(): void;
}
type MutationObserverCtor = new (callback: (records: ReadonlyArray<MutationRecordLike>) => void) => MutationObserverLike;

export interface OccluderRect {
    readonly id?: string;
    readonly zOrder?: number;
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/**
 * 计算一条承接面被严格位于其上方的弹窗/浮层遮挡后仍可见的局部区间（相对 `ledge.left` 的 `[start, end]`）。
 * - 始终保留原卡片 `id` 与完整宽度，避免弹出窗口时拆成新 `id` 导致已有高度场积雪丢失；
 * - 对弹窗与浮层同样生效：排除自身（`occ.id !== ledge.id`），并按真实叠放次序 `occ.zOrder > ledge.zOrder` 裁切下层弹窗。
 */
export function clipLedgeAgainstOccluders(ledge: ThemeStageLedge, occluders: ReadonlyArray<OccluderRect>): ThemeStageLedge {
    if (occluders.length === 0) return ledge;
    const isOverlay = ledge.kind === "dialog" || ledge.kind === "popover";
    let spans: Array<{start: number; end: number}> = [{start: 0, end: ledge.width}];
    let clipped = false;
    for (const occ of occluders) {
        if (occ.id !== undefined && occ.id === ledge.id) continue;
        // 明确带有叠放次序时，只让严格在上方（zOrder 更大）的浮层裁切下层；旧调用未传 zOrder 时仅裁切非弹窗卡片。
        if (occ.zOrder !== undefined && ledge.zOrder !== undefined) {
            if (occ.zOrder <= ledge.zOrder) continue;
        } else if (isOverlay) {
            continue;
        }
        // 遮挡物覆盖了这条上沿的竖向带（上沿上下 12px 积雪区）才裁切。
        if (ledge.top + 8 < occ.top || ledge.top - 12 > occ.bottom) continue;
        const occStart = occ.left - ledge.left;
        const occEnd = occ.right - ledge.left;
        const next: typeof spans = [];
        for (const span of spans) {
            if (occEnd <= span.start || occStart >= span.end) {
                next.push(span);
                continue;
            }
            clipped = true;
            if (occStart > span.start + 8) next.push({start: span.start, end: occStart});
            if (occEnd < span.end - 8) next.push({start: occEnd, end: span.end});
        }
        spans = next;
        if (spans.length === 0) break;
    }
    if (!clipped) return ledge;
    const visibleSpans: ReadonlyArray<ThemeStageSpan> = spans.map((span) => ({start: span.start, end: span.end}));
    return {...ledge, visibleSpans};
}

/** 向上查找元素所在最近的有效数值 z-index（例如 Reka 弹窗/浮层外壳上的 NB_Z_INDEX），无则按 0 计。 */
function resolveElementZIndex(el: LedgeElementLike, win: LedgeWindowLike): number {
    let cursor: LedgeElementLike | null | undefined = el;
    let steps = 0;
    while (cursor !== null && cursor !== undefined && steps < 16) {
        const raw = win.getComputedStyle(cursor).zIndex;
        if (raw !== undefined && raw !== "" && raw !== "auto") {
            const parsed = Number.parseInt(raw, 10);
            if (Number.isFinite(parsed)) return parsed;
        }
        cursor = cursor.parentElement;
        steps += 1;
    }
    return 0;
}

/** 按文档树顺序排列元素集合（同 z-index 时后出现的压在先出现的上面）。 */
function sortByDocumentOrder(elements: ReadonlyArray<LedgeElementLike>): ReadonlyArray<LedgeElementLike> {
    if (elements.length <= 1) return elements;
    return [...elements].sort((a, b) => {
        if (a === b || typeof a.compareDocumentPosition !== "function") return 0;
        const pos = a.compareDocumentPosition(b);
        if ((pos & 4) !== 0) return -1;
        if ((pos & 2) !== 0) return 1;
        return 0;
    });
}

function measureLedgeElements(elements: ReadonlyArray<LedgeElementLike>, win: LedgeWindowLike): ReadonlyArray<ThemeStageLedge> {
    const ordered = sortByDocumentOrder(elements);
    const viewW = win.innerWidth;
    const viewH = win.innerHeight;
    const raw: ThemeStageLedge[] = [];
    const occluders: OccluderRect[] = [];
    const usedIds = new Map<string, number>();
    let domIndex = 0;
    for (const el of ordered) {
        if (el.isConnected === false) continue;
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
        const zIndex = resolveElementZIndex(el, win);
        const zOrder = zIndex * 10000 + domIndex;
        domIndex += 1;
        const baseId = el.getAttribute("data-shell-card")
            ?? el.getAttribute("data-book-card")
            ?? (el.id !== "" ? el.id : `${kind}:${String(domIndex)}`);
        const count = usedIds.get(baseId) ?? 0;
        usedIds.set(baseId, count + 1);
        const id = count === 0 ? baseId : `${baseId}#${String(count)}`;
        if (kind === "dialog" || kind === "popover") {
            occluders.push({id, zOrder, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom});
        }
        const parsedLeft = Number.parseFloat(style.borderTopLeftRadius);
        const parsedRight = Number.parseFloat(style.borderTopRightRadius);
        const radius = Number.isFinite(parsedLeft) && parsedLeft >= 0 ? parsedLeft : 0;
        const radiusRight = Number.isFinite(parsedRight) && parsedRight >= 0 ? parsedRight : radius;
        raw.push({id, kind, left: rect.left, top: rect.top, width: rect.width, height: rect.height, radius, radiusRight, zOrder});
    }
    if (occluders.length === 0) return raw;
    return raw.map((ledge) => clipLedgeAgainstOccluders(ledge, occluders));
}

const hostGlobals = globalThis as unknown as {
    readonly document?: LedgeDocumentLike;
    readonly window?: LedgeWindowLike;
    readonly IntersectionObserver?: IntersectionObserverCtor;
    readonly MutationObserver?: MutationObserverCtor;
};

/** 读取当前视口内可见的玻璃承接面只读矩形快照；不暴露宿主 DOM 元素，测试或非浏览器环境返回空数组。 */
export function readViewportLedges(): ReadonlyArray<ThemeStageLedge> {
    const doc = hostGlobals.document;
    const win = hostGlobals.window;
    if (doc === undefined || win === undefined) return [];
    return measureLedgeElements([...doc.querySelectorAll(LEDGE_SELECTOR)], win);
}

/**
 * 基于 `IntersectionObserver` + 增量 `MutationObserver` 的可见承接面追踪器：
 * 书架含数百/上千张书卡时，只对视口附近可见的候选元素调用 `getBoundingClientRect`，避免屏外卡片产生大批量同步布局读取。
 * 环境不支持 `IntersectionObserver` 时自动回退到 `readViewportLedges()`。
 */
export function createViewportLedgeTracker(): {readonly read: () => ReadonlyArray<ThemeStageLedge>; readonly dispose: () => void} {
    const doc = hostGlobals.document;
    const win = hostGlobals.window;
    const IO = hostGlobals.IntersectionObserver;
    const MO = hostGlobals.MutationObserver;
    if (doc === undefined || win === undefined || typeof IO !== "function") {
        return {read: readViewportLedges, dispose: () => undefined};
    }

    const observed = new Set<LedgeElementLike>();
    const visible = new Set<LedgeElementLike>();
    /** 刚插入 DOM、尚未等到首轮 IntersectionObserver 回调的节点（确保弹窗首帧立即可测）。 */
    const pending = new Set<LedgeElementLike>();

    const io = new IO((entries) => {
        for (const entry of entries) {
            const target = entry.target;
            pending.delete(target);
            if (!observed.has(target)) continue;
            if (entry.isIntersecting) visible.add(target);
            else visible.delete(target);
        }
    }, {rootMargin: "48px 0px", threshold: 0});

    const track = (el: LedgeElementLike, markPending: boolean): void => {
        if (observed.has(el)) return;
        observed.add(el);
        if (markPending) pending.add(el);
        io.observe(el);
    };

    const untrack = (el: LedgeElementLike): void => {
        if (!observed.delete(el)) return;
        visible.delete(el);
        pending.delete(el);
        io.unobserve(el);
    };

    const visitTree = (node: LedgeElementLike, onMatch: (el: LedgeElementLike) => void): void => {
        if (node.nodeType !== undefined && node.nodeType !== 1) return;
        if (typeof node.matches === "function" && node.matches(LEDGE_SELECTOR)) onMatch(node);
        if (typeof node.querySelectorAll === "function") {
            for (const child of node.querySelectorAll(LEDGE_SELECTOR)) onMatch(child);
        }
    };

    // 初始化登记现有节点：少量承接面（如工作台或小书架 <= 32）首帧立即可测；大书架（如 1,000 张书卡）交给 IntersectionObserver 筛选，避免首帧全量测量屏外卡片。
    const initialElements = [...doc.querySelectorAll(LEDGE_SELECTOR)];
    const markAllPending = initialElements.length <= 32;
    for (const el of initialElements) {
        const isImmediate = markAllPending
            || el.classList.contains("nb-ui-dialog-surface")
            || el.classList.contains("nb-ui-popover-surface")
            || el.getAttribute("data-nb-snow-ledge") === "shell-card"
            || el.classList.contains("acv-notice-card");
        track(el, isImmediate);
    }

    let mo: MutationObserverLike | null = null;
    if (typeof MO === "function" && doc.body !== null && doc.body !== undefined) {
        mo = new MO((records) => {
            for (const record of records) {
                for (const removed of record.removedNodes) visitTree(removed, untrack);
                for (const added of record.addedNodes) {
                    visitTree(added, (el) => {
                        // 仅弹窗/浮层/工作台壳卡新插入时标 pending 保证首帧即刻可见；大批量书卡交给 IntersectionObserver 异步筛选。
                        const isImmediate = el.classList.contains("nb-ui-dialog-surface")
                            || el.classList.contains("nb-ui-popover-surface")
                            || el.getAttribute("data-nb-snow-ledge") === "shell-card"
                            || el.classList.contains("acv-notice-card");
                        track(el, isImmediate);
                    });
                }
            }
        });
        mo.observe(doc.body, {childList: true, subtree: true});
    }

    return {
        read(): ReadonlyArray<ThemeStageLedge> {
            const candidates: LedgeElementLike[] = [];
            for (const el of visible) {
                if (el.isConnected === false) untrack(el);
                else candidates.push(el);
            }
            for (const el of pending) {
                if (el.isConnected === false) untrack(el);
                else if (!visible.has(el)) candidates.push(el);
            }
            return measureLedgeElements(candidates, win);
        },
        dispose(): void {
            mo?.disconnect();
            mo = null;
            io.disconnect();
            observed.clear();
            visible.clear();
            pending.clear();
        },
    };
}

/** 读取当前视口内可见的正文阅读区矩形（Markdown 稿纸），供舞台压低正文上方雪花不透明度。 */
export function readViewportReadingZones(): ReadonlyArray<ThemeStageRect> {
    const doc = hostGlobals.document;
    const win = hostGlobals.window;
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
        onDispose: {type: Function as PropType<() => void>, default: undefined},
    },
    setup(props) {
        const component = shallowRef<Component | null>(null);
        const failed = shallowRef(false);
        let mounted = true;
        onUnmounted(() => {
            mounted = false;
            props.onDispose?.();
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
    const readReadingZones = options.readReadingZones ?? readViewportReadingZones;
    return defineComponent({
        name: "WorkbenchThemeStageHost",
        setup() {
            let tracker: {readonly read: () => ReadonlyArray<ThemeStageLedge>; readonly dispose: () => void} | null = null;
            const disposeTracker = (): void => {
                tracker?.dispose();
                tracker = null;
            };
            onUnmounted(disposeTracker);
            return () => {
                const active = options.resolve();
                if (active === null) {
                    disposeTracker();
                    return null;
                }
                if (options.readLedges === undefined && tracker === null) {
                    tracker = createViewportLedgeTracker();
                }
                const readLedges = options.readLedges ?? (() => tracker?.read() ?? []);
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
