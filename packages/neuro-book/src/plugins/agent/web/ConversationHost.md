---
标签: [state:local, state:inject, env:portal, env:global, env:timer]
验证入口: WorkbenchSurface
---

# ConversationHost

把一个对话位置的 `SessionHost` 接到 `AgentConversationView`。右栏、编辑区与书房各借用自己的宿主；窗口里的批注加入当前宿主。正文批注加入后，输入框若被工作台收起，原对话会出现在全高面板里。

## 布局

对话填满宿主，消息流与输入框沿用 `AgentConversationView` 的布局。工作台提供标题区时，头送到标题区；全高面板中，头回到对话内部，面板顶部提供“返回章节”。面板复用 `SidePanel`，宽度不超过视口的 90%，在 `390×844` 下可审阅批注、补写与发送。消息流管理滚动，顶部出口保持可见。

## 交互

调用 `addCommentDraft` 只保存草稿。输入框不可接收时返回 false；成功后，工作台没有安排显示当前视图、输入框也不在可见区域时打开全高面板，焦点进入原输入框。同一个视图实例来回移动，当前会话、补写文字与批注不切换。

“返回章节”和 Escape 关闭面板。面板完成退场后，调用 `returnToEditor` 把焦点交回当前编辑器。全高面板中的焦点与指针动作发出 `activate`，供插件维持当前对话位置。

## 数据

```ts
interface ConversationHostProps {
    host: SessionHost;
    list: SessionListStore;
    recent: RecentSessions;
    welcome: AgentWelcomeView;
    draftProfile: {readonly name: string; readonly icon: string} | null;
    registry: AgentViewRegistry;
    renderers: AgentViewRenderers;
    services: AgentConversationServices;
    pickProfile: () => Promise<string | null | undefined>;
    labels: {readonly renameTitle: string; readonly rename: string; readonly cancel: string};
    skillInit: SkillInit;
    subagents: {readonly profiles: readonly ProfileEntry[]; readonly seen: SeenErrors; readonly results: RunResults};
    head?: ViewHead | null;
    statusLine: {readonly setting: StatusLineSetting; toggle(id: string): void; openSettings(): void};
    titleAction?: (() => void) | null;
    close?: (() => void) | null;
    noSessionList?: boolean;
    noNewSession?: boolean;
    paint?: {readonly position: PaintPosition; readonly now: () => number; readonly record: (level: "info" | "warning", record: PaintRecord) => void} | null;
    referenceLabel?: string | null;
    visible?: boolean;
    returnToEditor: () => void;
}

interface ConversationHostEmits {
    (event: "activate"): void;
}

interface ConversationHostExpose {
    focusComposer(): void;
    insertIntoComposer(text: string): boolean;
    addCommentDraft(comment: AgentCommentDraft): Promise<boolean>;
}
```

属性均为受控数据。未传的布尔属性为 false，回调与可空属性缺省不启用对应能力。没有插槽；多根模板不透传 attrs。组件响应插件经公开句柄传来的插入与聚焦动作，不直接执行命令。

## 状态

加载、只读、空会话与错误由 `host.ctx` 投影，沿用对话视图的状态。加入批注前等最近会话恢复，批注落盘后才关闭调用方的卡片。面板的入退场消费 `SidePanel` 的位移与动效令牌；减少动态效果时直接切换。原视图在退场结束、目标卸载后回到宿主，不重复播放消息或输入框的入场。

## 不支持

不新建发送通道，不复制会话，不把不同位置的未建会话草稿合并。

## 隐藏通道理由

- `state:inject`：提供子代理卡片的数据与动作，使用工作台拖入能力与界面翻译端口。
- `env:portal`：标题传送到工作台给定的位置；输入框不可见时，对话传送到 `SidePanel` 的正文目标。目标卸载后原位渲染，默认浮层目标为 body。
- `env:global`：监听页面隐藏以记录首屏指标，卸载时撤回。
- `env:timer`：首屏指标等浏览器绘制完成；不会定时改变草稿内容。
