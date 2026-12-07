---
schema: nbook.task/v2
taskId: t02-remote-access
status: active
updated: 2026-12-06
---

# 受 Cloudflare Access 保护的手机入口

电脑运行 nbook，手机用浏览器阅读、打开伏笔账本并操作同一服务端的 Agent 会话。远程网页、API 和 WebSocket 都必须经过指定应用的 Cloudflare Access 身份验证，独立配置后启用。

验收包含接入来源、身份失效、网页和实时连接共用公网域名、重新连接。生产域名、允许登录的邮箱及手机实测由开发者配合确定。
