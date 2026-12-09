<script setup lang="ts">
/**
 * 工作台页面对文档根的设置（docs/specs/theme/system.md 的“运行时流程”）：`<html lang>` 跟着界面语言，产品主题与明暗
 * 跟着配置；`system` 读系统明暗的当前值并监听变化，只改文档的明暗与配色，不改写配置。只在工作台的页面挂载期间生效：
 * 不放在一直存活的插件激活作用域里，页面卸载（例如去 Lab）时停止监听并去掉自己写下的主题，Lab 自己管文档根。
 * 不渲染任何内容。
 */
import {computed, onBeforeUnmount, ref, watchEffect} from "vue";
import type {Ref} from "vue";

import type {DisplayLocale} from "nbook/shared/localized-text";
import {createDocumentThemeWriter} from "nbook/ui/theme/document-theme";
import type {ProductTheme} from "nbook/ui/theme/product-theme-shape";
import {productTheme} from "nbook/ui/theme/product-themes";

const props = defineProps<{
    locale: Readonly<Ref<DisplayLocale>>;
    /** 一个明暗下要写的主题：选哪一套、退回到哪一套都在调用方算，它会读响应式的配置。 */
    resolveTheme: (appearance: "light" | "dark") => ProductTheme;
    appearance: Readonly<Ref<"light" | "dark" | "system">>;
}>();

const writer = createDocumentThemeWriter();
const media = window.matchMedia("(prefers-color-scheme: dark)");
const systemDark = ref(media.matches);
const onSystemChange = (event: MediaQueryListEvent): void => {
    systemDark.value = event.matches;
};
media.addEventListener("change", onSystemChange);

const appearance = computed(() => (props.appearance.value === "system" ? (systemDark.value ? "dark" : "light") : props.appearance.value));

const stopLang = watchEffect(() => {
    document.documentElement.lang = props.locale.value;
});
const stopTheme = watchEffect(() => {
    writer.apply(productTheme(props.resolveTheme(appearance.value), appearance.value));
});

onBeforeUnmount(() => {
    media.removeEventListener("change", onSystemChange);
    stopLang();
    stopTheme();
    writer.clear();
});
</script>

<template>
    <span hidden data-workbench-document="" />
</template>

<!--
    浮层的画框（docs/specs/theme/skins.md 输出 13）：浮层都挂在 body 上，不在这个组件里，所以写在文档根的属性上。
    加在 nb-ui 的浮层基座与对话框面上：小提示不用这两个类，所以没有。线画在描边里面，不改布局；对比度偏好下不画。
    用 `!important`：这些浮层本来就带 `outline: none`（Reka 的菜单栏把它写进行内样式，Tailwind 的 `outline-none` 也一样），
    是为了去掉容器自己的焦点环，不是不让画线；不压过它，标题栏菜单没有线而右键菜单有线，同一套皮肤里不一致。
-->
<style>
:root[data-nb-skin-frame] :is(.nb-ui-popover-surface, .nb-ui-dialog-surface) {
    outline: 1px solid var(--skin-frame-line) !important;
    outline-offset: -4px;
}

@media (prefers-contrast: more), (forced-colors: active) {
    :root[data-nb-skin-frame] :is(.nb-ui-popover-surface, .nb-ui-dialog-surface) {
        outline: none !important;
    }
}

/*
 * 单层毛玻璃材质槽（docs/specs/theme/skins.md 输出 20）：仅在激活主题声明了 `Look.glass`（文档根带 `data-nb-skin-glass`）时生效。
 * 规则放在文档根组件里，消费由 `document-theme.ts` 写到 `<html>` 行内的 `--skin-glass-*` 变量，避免外部插件 `@layer components`
 * 样式压不过未分层的组件样式。严格遵守单层材质纪律：只在最外层卡片与浮层开一次模糊，卡片内部不再嵌套第二层 `backdrop-filter`。
 * 桌面原生磨砂窗口（`[data-window-backdrop]`）优先保留系统底纹，不叠第二层页面底纹。
 *
 * 层叠约束：不在 `.nb-workbench-page` 上建 `isolation: isolate`，否则页面内的全局 `NotificationStack`（9050）会被困在页面层叠上下文内、
 * 无法压过传送到 `body` 的模态对话框与遮罩（9000）。改为在无 `z-index` 的主内容根（`.workbench-shell-host` / `.bookshelf-page`）上设
 * `position: relative`，使其按文档顺序落在舞台背景（`z-index: 0`）之上且不创建新的层叠上下文。
 */
.nb-workbench-page > .workbench-shell-host,
.nb-workbench-page > .bookshelf-page {
    position: relative;
}

:root[data-nb-skin-glass] {
    /* 悬浮卡片之间留出 7px 呼吸间距与统一 12px 圆角，让冬夜极光底纹在缝隙间透出，并给卡片顶沿积雪留足安全区。 */
    --shell-gap: 7px;
    --shell-card-radius: 12px;
    --editor-tabs-surface: color-mix(in srgb, var(--skin-glass-editor-surface, var(--panel-surface)) 58%, transparent);
    --divider: color-mix(in srgb, var(--text-main) 7%, transparent);
}

:root[data-nb-skin-glass]:not([data-window-backdrop]) .nb-workbench-page {
    position: relative;
    background: var(--skin-glass-backdrop, var(--bg-main));
}

:root[data-nb-skin-glass] .workbench-shell,
:root[data-nb-skin-glass] .bookshelf-page {
    background: transparent;
}

:root[data-nb-skin-glass] .workbench-shell__titlebar-slot,
:root[data-nb-skin-glass] [data-shell-card="statusbar"] {
    background: var(--skin-glass-chrome-surface, transparent);
    -webkit-backdrop-filter: var(--skin-glass-blur, none);
    backdrop-filter: var(--skin-glass-blur, none);
}

/* 最外侧窄工具轨保持轻盈半透明，视觉退后，突出中间三栏主毛玻璃面板。 */
:root[data-nb-skin-glass] .workbench-surface__card[data-shell-card="activitybar"],
:root[data-nb-skin-glass] .workbench-surface__card[data-shell-card^="rail:"] {
    background-color: color-mix(in srgb, var(--skin-glass-chrome-surface, var(--bg-sidebar)) 72%, transparent);
    -webkit-backdrop-filter: var(--skin-glass-blur, none);
    backdrop-filter: var(--skin-glass-blur, none);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.14);
}

:root[data-nb-skin-glass] .workbench-surface__card[data-panel-role],
:root[data-nb-skin-glass] .book-card {
    background-color: var(--skin-glass-card-surface, var(--panel-surface));
    background-image: var(--skin-glass-sheen, none);
    -webkit-backdrop-filter: var(--skin-glass-blur, none);
    backdrop-filter: var(--skin-glass-blur, none);
    box-shadow: var(--skin-glass-card-shadow, var(--shell-card-shadow, none));
}

/* 保留书架键盘导航选中书卡的焦点环（BookCard.vue 的 `.book-card--active`），不被玻璃卡片阴影覆写。 */
:root[data-nb-skin-glass] .book-card.book-card--active {
    box-shadow: var(--skin-glass-card-shadow, var(--shell-card-shadow, none)), var(--focus-ring);
}

:root[data-nb-skin-glass] .workbench-surface__card[data-panel-role="editor"] {
    background-color: var(--skin-glass-editor-surface, var(--skin-glass-card-surface, var(--panel-surface)));
}

/* 方向性受光渐变外框（上亮下暗）：借未占用的 ::before 贴合卡片圆角，不与 ::after 的场景角/拼接线冲突。 */
:root[data-nb-skin-glass] .workbench-surface__card[data-panel-role]::before,
:root[data-nb-skin-glass] .workbench-surface__card[data-shell-card="activitybar"]::before,
:root[data-nb-skin-glass] .book-card::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    padding: 1px;
    background: var(--skin-glass-rim, none);
    -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
    mask-composite: exclude;
    pointer-events: none;
    z-index: 2;
}

/* 编辑器工具区弱化多余横向分割线；正文写作区垫高可读哑光护眼底板，放宽行高。 */
:root[data-nb-skin-glass] .editor-group-head,
:root[data-nb-skin-glass] [data-editor-breadcrumbs],
:root[data-nb-skin-glass] [data-editor-toolbar-slot] {
    border-color: rgba(255, 255, 255, 0.06);
}

:root[data-nb-skin-glass] .markdown-control-root {
    --markdown-line-height: 1.82;
}

:root[data-nb-skin-glass] .markdown-control {
    margin-block: 12px;
    background-color: var(--skin-glass-paper-surface, transparent);
    border-radius: 12px;
    box-shadow: inset 0 1px 3px color-mix(in srgb, var(--shadow-color) 42%, transparent), inset 0 0 0 1px color-mix(in srgb, var(--text-main) 6%, transparent);
}

/* 文件树选中项：清晰冰蓝胶囊底（显著拉开相邻行对比）+ 左侧 2px 低饱和香槟金/冰蓝竖条 + 高对比冰白文字。 */
:root[data-nb-skin-glass] .explorer-row[aria-selected="true"] {
    position: relative;
    background: rgba(140, 190, 215, 0.14);
    color: var(--text-main);
    box-shadow: inset 0 1px 0 rgba(210, 236, 252, 0.14), inset 0 0 0 1px rgba(140, 190, 215, 0.12);
}

:root[data-nb-skin-glass][data-nb-appearance="light"] .explorer-row[aria-selected="true"] {
    background: rgba(38, 102, 152, 0.12);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), inset 0 0 0 1px rgba(38, 102, 152, 0.14);
}

:root[data-nb-skin-glass] .explorer-row[aria-selected="true"]::before {
    content: "";
    position: absolute;
    left: 2px;
    top: 4px;
    bottom: 4px;
    width: 2px;
    border-radius: 999px;
    background: linear-gradient(180deg, rgba(240, 207, 114, 0.85) 0%, rgba(140, 196, 232, 0.88) 100%);
    box-shadow: 0 0 6px rgba(140, 196, 232, 0.42);
    pointer-events: none;
}

/* 右侧模型提示卡：淡淡暖金描边 + 深色稳重磨砂底。 */
:root[data-nb-skin-glass] .acv-notice-card {
    background-color: color-mix(in srgb, var(--bg-panel) 78%, transparent);
    border-color: color-mix(in srgb, var(--status-warning) 30%, transparent);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.14), 0 10px 26px -10px color-mix(in srgb, var(--shadow-color) 64%, transparent);
}

/* 右侧「试试这些」建议条：半透明玻璃卡片底 + 悬停微亮边框。 */
:root[data-nb-skin-glass] .acv-welcome__starter,
:root[data-nb-skin-glass] .acv-welcome__card {
    background-color: color-mix(in srgb, var(--text-main) 4.5%, transparent);
    border: 1px solid color-mix(in srgb, var(--text-main) 9%, transparent);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.08);
    transition: background-color var(--motion-fast) var(--ease-layout), border-color var(--motion-fast) var(--ease-layout);
}

:root[data-nb-skin-glass] .acv-welcome__starter:hover,
:root[data-nb-skin-glass] .acv-welcome__card:hover {
    background-color: color-mix(in srgb, var(--text-main) 9%, transparent);
    border-color: color-mix(in srgb, var(--text-main) 22%, transparent);
}

/*
 * 克制圣诞酒红主操作按钮：通过语义属性 `data-nb-button-variant="primary"` 与 `.acv-composer__primary` 精确匹配，
 * 绝不用类子串匹配（避免误伤 Switch / RadioGroup 的关闭态）；不叠第二层 `backdrop-filter`，严格遵守单层材质纪律。
 */
:root[data-nb-skin-glass] :is([data-nb-button-variant="primary"], .acv-composer__primary:not(.is-stop)):not(:disabled) {
    background-color: var(--accent-main);
    background-image: linear-gradient(180deg, rgb(255 232 236 / 0.14) 0%, transparent 55%, rgb(0 0 0 / 0.12) 100%);
    border-color: color-mix(in srgb, var(--text-inverse) 24%, var(--accent-main));
    box-shadow: inset 0 1px 0 rgb(255 224 228 / 0.24), 0 4px 12px -3px color-mix(in srgb, var(--accent-main) 40%, transparent);
}

:root[data-nb-skin-glass] :is([data-nb-button-variant="primary"], .acv-composer__primary:not(.is-stop)):hover:not(:disabled) {
    background-color: color-mix(in srgb, var(--accent-main) 90%, var(--text-inverse) 10%);
    box-shadow: inset 0 1px 0 rgb(255 234 238 / 0.34), 0 6px 16px -3px color-mix(in srgb, var(--accent-main) 50%, transparent);
}

/* 无模型或不可发送时的禁用发送箭头：退回与输入框相近的沉静蓝灰底并去掉红色外发光，把视觉主次让给「添加服务商」。 */
:root[data-nb-skin-glass] .acv-composer__primary:disabled {
    background-color: color-mix(in srgb, var(--bg-input) 88%, var(--text-main) 6%);
    background-image: none;
    border-color: color-mix(in srgb, var(--text-main) 14%, transparent);
    color: var(--text-muted);
    box-shadow: none;
    opacity: 0.72;
}

/* 分段控件的选中指示块保留酒红填充，去掉外发光，避免与真正的主操作按钮争抢视觉层级。 */
:root[data-nb-skin-glass] [data-nb-segmented-indicator] {
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.14) !important;
}

/* 390px 窄屏书架的页首猫徽章收深一档红底，让视觉焦点优先落在写作统计与操作上。 */
:root[data-nb-skin-glass] .bookshelf-page--narrow .shelf-desk__mood {
    filter: brightness(0.84) saturate(0.78);
}

/*
 * 冰晶裂纹输入框（`Look.glass.inputFrost`）：只叠加右下外角 16×14px 极淡冰裂纹理，不改写边框色、阴影与焦点样式，
 * 让错误态（`.nb-ui-control-invalid`）、只读、禁用和键盘焦点环始终由 nb-ui 原生状态基座控制。
 */
:root[data-nb-skin-input-frost] :is(.acv-composer__frame, .nb-ui-control:not([role="combobox"]):not([aria-haspopup]):not(button)) {
    background-image:
        url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='14' viewBox='0 0 16 14'%3E%3Cpath d='M16,14 L10,11 L5,12 M10,11 L12,7 L9,5 M12,7 L15,4' fill='none' stroke='%23d2e8f5' stroke-opacity='0.16' stroke-width='0.85' stroke-linecap='round'/%3E%3C/svg%3E");
    background-position: right 2px bottom 1px;
    background-repeat: no-repeat;
}

:root[data-nb-skin-input-frost][data-nb-appearance="light"] :is(.acv-composer__frame, .nb-ui-control:not([role="combobox"]):not([aria-haspopup]):not(button)) {
    background-image:
        url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='14' viewBox='0 0 16 14'%3E%3Cpath d='M16,14 L10,11 L5,12 M10,11 L12,7 L9,5 M12,7 L15,4' fill='none' stroke='%233b7cb8' stroke-opacity='0.18' stroke-width='0.85' stroke-linecap='round'/%3E%3C/svg%3E");
}

/* 无障碍强制实底回退（优先于主题声明）：减少透明、高对比度与强制颜色下关闭所有模糊、装饰纹理与半透明底，改用保证不透明的宿主实底。 */
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active) {
    :root[data-nb-skin-glass]:not([data-window-backdrop]) .nb-workbench-page {
        background: var(--skin-glass-solid-main, var(--bg-main)) !important;
    }

    :root[data-nb-skin-glass] .workbench-shell__titlebar-slot,
    :root[data-nb-skin-glass] [data-shell-card="statusbar"],
    :root[data-nb-skin-glass] .workbench-surface__card[data-panel-role],
    :root[data-nb-skin-glass] .workbench-surface__card[data-shell-card="activitybar"],
    :root[data-nb-skin-glass] .workbench-surface__card[data-shell-card^="rail:"],
    :root[data-nb-skin-glass] .workbench-surface__card[data-panel-role="editor"],
    :root[data-nb-skin-glass] .book-card,
    :root[data-nb-skin-glass] .acv-notice-card,
    :root[data-nb-skin-glass] .acv-welcome__starter,
    :root[data-nb-skin-glass] .acv-welcome__card,
    :root[data-nb-skin-glass] .nb-ui-popover-surface,
    :root[data-nb-skin-glass] .nb-ui-dialog-surface {
        -webkit-backdrop-filter: none !important;
        backdrop-filter: none !important;
        background-image: none !important;
        background-color: var(--skin-glass-solid-panel, var(--bg-panel)) !important;
    }

    :root[data-nb-skin-glass] .book-card.book-card--active {
        box-shadow: var(--focus-ring) !important;
    }

    :root[data-nb-skin-glass] :is([data-nb-button-variant="primary"], .acv-composer__primary:not(.is-stop)):not(:disabled) {
        background-image: none !important;
        box-shadow: none !important;
    }

    :root[data-nb-skin-glass] .acv-composer__primary:disabled {
        background-color: var(--skin-glass-solid-panel, var(--bg-panel)) !important;
        opacity: 0.6 !important;
    }

    :root[data-nb-skin-glass] .workbench-surface__card[data-panel-role]::before,
    :root[data-nb-skin-glass] .workbench-surface__card[data-shell-card="activitybar"]::before,
    :root[data-nb-skin-glass] .book-card::before {
        display: none !important;
    }

    :root[data-nb-skin-glass] .markdown-control {
        background-color: var(--skin-glass-solid-panel, var(--bg-panel)) !important;
        box-shadow: none !important;
    }

    :root[data-nb-skin-input-frost] :is(.nb-ui-control, .acv-composer__frame) {
        background-image: none !important;
    }
}

@media (forced-colors: active) {
    :root[data-nb-skin-glass]:not([data-window-backdrop]) .nb-workbench-page,
    :root[data-nb-skin-glass] .workbench-shell__titlebar-slot,
    :root[data-nb-skin-glass] [data-shell-card="statusbar"],
    :root[data-nb-skin-glass] .workbench-surface__card[data-panel-role],
    :root[data-nb-skin-glass] .workbench-surface__card[data-shell-card="activitybar"],
    :root[data-nb-skin-glass] .workbench-surface__card[data-shell-card^="rail:"],
    :root[data-nb-skin-glass] .workbench-surface__card[data-panel-role="editor"],
    :root[data-nb-skin-glass] .book-card,
    :root[data-nb-skin-glass] .acv-notice-card,
    :root[data-nb-skin-glass] .nb-ui-popover-surface,
    :root[data-nb-skin-glass] .nb-ui-dialog-surface,
    :root[data-nb-skin-glass] .markdown-control {
        background-color: Canvas !important;
    }
}
</style>
