---
标签: [state:local, state:inject, io:read]
别名: ["内容导图", "Content Map"]
---

# ContentMapPage

剧情侧栏打开的只读内容导图页。接收 `reads: CanonReads`、`client: PlotAuthorClient`、`files: Pick<FilesService, "read" | "list" | "watch"> | null` 和可替换的导航入口 `open: (target: ContentMapTarget) => Promise<boolean>`。编辑器可传入空 `state`，页面不使用或保存它，不写书稿或世界数据。

## 布局与交互

标题下用分段控件切换“卷章／剧情线”，默认卷章。卷章来自 binder.xml 的分组与章序；只将文件服务真实列出的章节文件连到编辑器。清单缺失或未收录的真实章节放在“未编排”，不推断卷；非法清单显示失败并隐藏失效树。剧情线来自已有 plotLines，每条线按需展开与分页。树使用 ContentMapTree，深层内容在导图区域内横向滚动，页面本身不横向滚动。每层先显示 100 项。

## 状态

未绑定作品、读取中、无章节／无剧情线、读取失败（含重试）、导航失败均有对应文案。空态提供切换到另一种视图的按钮。文件订阅变化后重读目录，销毁时解除订阅；世界读取刷新沿用 CanonReads。模式切换立即生效，不做位移动效，避免节点跳转时等待。
