---
验证入口: AgentConversationView
标签: [state:local, state:inject]
---

# AgentComposerContext

输入框里待发上下文的摘要。宿主给数量标签与每项的内容；点标签展开审阅，点每项的移除按钮只发出 id，不改上下文，也不发送消息。

```ts
type Props = {context: NonNullable<ComposerView["context"]>};
type Emits = {(event: "remove", id: string): void};
```

自上而下是数量按钮和展开的条目。内容保留换行、自动折行，展开区最高 200px，内部滚动；390px 下同样，文件名可以折行。移除按钮有可访问名称，空列表由父组件卸载。删除一项后由父组件的输入框接回焦点。

展开是本地状态。按钮的颜色沿用基础按钮的过渡，展开区直接变化，避免输入框随高度动画追着正文移动。没有独立加载、失败状态：这些状态由输入框宿主处理。翻译端口由对话根注入，用于移除按钮。没有 slots、expose；attrs 透传根节点。不持久化、不解释内容的领域格式。
