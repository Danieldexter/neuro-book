/**
 * 主题相关贡献点的 id 与场景/舞台提供者的合同类型（docs/specs/theme/skins.md）。单独一个叶子文件：插件 SDK 的 `/workbench` 要导出这些，
 * 不能因此把内置主题的数据与界面文字一起公开。
 */

import type {Ref} from "@vue/reactivity";

export const WORKBENCH_THEMES_POINT = "workbench.themes";
/** 由代码提供的场景图（输出 18）：浏览器入口的贡献，主题经 `sceneProvider` 引用。 */
export const WORKBENCH_THEME_SCENES_POINT = "workbench.theme-scenes";
/** 随激活皮肤自动挂卸的动态舞台（输出 21）：浏览器入口的贡献，主题经 `stageProvider` 引用。 */
export const WORKBENCH_THEME_STAGES_POINT = "workbench.theme-stages";

export interface SceneRequest {
    readonly appearance: "light" | "dark";
    /** Agent 工作中（与 `Look.workingScene` 同一个状态）。 */
    readonly working: boolean;
}

export interface SceneResult {
    /** 图片；类型要是 `image/*`，不超过 `MAX_SCENE_BYTES`。 */
    readonly image: Blob;
    /** 到这个时刻（毫秒时间戳）重新请求一次；没有则只画一次。新图解码成功后才替换旧图。 */
    readonly expiresAt?: number;
}

export interface SceneProviderImplementation {
    scene(request: SceneRequest, signal: AbortSignal): Promise<SceneResult>;
}

/** 承接面顶沿被上方弹窗/浮层裁切后仍可见的局部横向区间（相对 `left` 的 `[start, end]`，单位 CSS px）。 */
export interface ThemeStageSpan {
    readonly start: number;
    readonly end: number;
}

/** 视口内一块可承接积雪或动态装饰的玻璃卡片几何快照（相对视口坐标，单位 CSS px）。 */
export interface ThemeStageLedge {
    readonly id: string;
    readonly kind: "shell-card" | "book-card" | "notice-card" | "dialog" | "popover";
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    /** 左上圆角半径（CSS px）；拼接的直边为 0。 */
    readonly radius: number;
    /** 右上圆角半径（CSS px）；缺省与 `radius` 相同，拼接的直边为 0。 */
    readonly radiusRight?: number;
    /** 实际叠放次序（综合 z-index 与文档顺序，越大越靠上）；用于重叠弹窗/浮层之间逐层裁切。 */
    readonly zOrder?: number;
    /** 被更高叠放次序的弹窗/浮层遮挡后仍可见的局部区间；未写表示整段 `[0, width]` 可见，空数组表示整段被遮挡。 */
    readonly visibleSpans?: ReadonlyArray<ThemeStageSpan>;
}

/** 视口内的只读矩形（用于正文阅读区飘雪避让等）。 */
export interface ThemeStageRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** 工作台交给皮肤动态舞台组件的只读上下文（docs/specs/theme/skins.md 输出 21）。 */
export interface ThemeStageContext {
    /** 当前激活（或预览中）的皮肤 id。 */
    readonly skinId: string;
    readonly appearance: Readonly<Ref<"light" | "dark">>;
    /** Agent 工作中（与 `Look.workingScene` 同一个信号）。 */
    readonly working: Readonly<Ref<boolean>>;
    /** 经 nb-ui 登记表给出的前景舞台层级（低于桌面窗口外框与检查框）；前景根元素必须 `pointer-events: none`。 */
    readonly zIndex: {readonly foreground: number};
    /** 读取此刻视口内可见的玻璃承接面只读矩形，不暴露宿主 DOM 节点。 */
    readLedges(): ReadonlyArray<ThemeStageLedge>;
    /** 读取此刻视口内可见的正文阅读区只读矩形，供舞台压低阅读区上方的动效干扰。 */
    readReadingZones?(): ReadonlyArray<ThemeStageRect>;
}

export const MAX_SCENE_BYTES = 4 * 1024 * 1024;
