---
schema: nbook.task/v2
taskId: t01-comment-drafts
status: active
updated: 2026-12-06
---

# 选区批注与对话草稿

开发者确认，选中正文点加号，输入并确定后，对话输入框显示批注数。可以继续添加或补充要求，只有点发送才启动 Agent。

实现分支 `codex/w00059-mobile-author-review`，起点 `7f671aedc`。主工作区已有会话、作品和剧情三个 Spec 的未提交改动。

见[实施计划](plan.md)、[Markdown 编辑合同](../../../../../docs/specs/workbench/markdown-editing.md)和[Agent 对话合同](../../../../../docs/specs/agent/conversation.md)。

批注实现提交 `a087699b9`，已移植到日用个人版 `7c183451e`。个人版类型检查、生产构建通过，Agent 会话、草稿和编辑器语言目录的 171 项测试通过。真实 Chrome 在桌面和 390px 宽度验证了保存正文批注、多条草稿、刷新恢复、移除，以及点击发送后才启动运行。手机宽度的伏笔账本命令和筛选也已验证。进程运行中已切换网页资源。真机从公网进入章节与活动栏选择其它章节仍待验收。
