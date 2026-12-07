<img src="https://raw.githubusercontent.com/notnotype/neuro-book/master/docs/images/readme/neurobook-lockup-horizontal-badge.svg" width="360" alt="NeuroBook" />

# NeuroBook

面向长篇小说的创意写作 IDE：作品保存在你自己的文件夹中，章节以 Markdown 文件存放，随时可以带走。这个包是 NeuroBook 应用本身，带命令 `nbook`。

当前处于 canary 阶段：工作台、Markdown 编辑器、世界引擎、剧情追踪、Agent 协助与插件平台均已可用，并在持续演进，见[仓库首页的路线图](https://github.com/notnotype/neuro-book#路线图)。不想先装 Bun 的话，也可以直接从 [Releases](https://github.com/notnotype/neuro-book/releases) 下载 Windows 或 macOS（Apple Silicon）桌面版，与 `nbook` 共用数据目录。

## 安装

需要 [Bun](https://bun.sh) {{bun}}。NeuroBook 只在 Bun 上运行，不能用 Node 运行。

```sh
bun add -g @notnotype/neuro-book
```

装完之后命令是 `nbook`。不要运行 `bunx nbook`：npm 上叫 `nbook` 的是别人的包。

## 启动

```sh
nbook
```

在前台启动本地服务、打开浏览器；按 Ctrl-C 停止。再运行一次 `nbook` 会打开已经在运行的那个。

- `--no-open`：不打开浏览器，只打印地址。
- `--port <端口>`：换 HTTP 端口。不给时用 4217，被占用会自动顺延到下一组；给了的端口被占用时启动失败。
- `--safe-mode`：不加载第三方插件，插件拖垮启动时用它进来再禁用或卸载。
- `--json`：结果以一个 JSON 对象写到标准输出，给脚本与 Agent 用。

服务只监听本机回环地址。通过 SSH 使用工作台时，需要同时转发 HTTP 与 RPC 端口；采用默认端口时，用 `ssh -L 4217:127.0.0.1:4217 -L 4218:127.0.0.1:4218 <机器>`，再打开 `http://127.0.0.1:4217`。端口顺延时相应调整。

## 从手机访问

可用 [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/) 与 [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) 为本机工作台提供一个受保护的 HTTPS 域名。手机直接用浏览器登录这个域名，作品和 Agent 仍由原来的电脑处理。远程入口具有本机工作台的操作权限，允许登录的邮箱应当是你本人。

先在 Cloudflare 配置覆盖整个域名的 Access 应用，只允许你的邮箱登录，并取得该应用的 AUD。停掉正在运行的 `nbook`，替换下面的示例值后重新启动；这些配置只在启动时读取。

```sh
NBOOK_REMOTE_ORIGIN="https://book.example.com" \
NBOOK_REMOTE_TEAM="your-team" \
NBOOK_REMOTE_AUD="替换为这个应用的64位AUD" \
NBOOK_REMOTE_EMAIL="you@example.com" \
nbook --no-open
```

- `NBOOK_REMOTE_ORIGIN`：精确的 HTTPS 来源，不带末尾斜线、路径或自定义端口。
- `NBOOK_REMOTE_TEAM`：Zero Trust 团队名，例如登录页 `your-team.cloudflareaccess.com` 中的 `your-team`。
- `NBOOK_REMOTE_AUD`：上述 Access 应用的 Application Audience（AUD）Tag。
- `NBOOK_REMOTE_EMAIL`：唯一允许进入工作台的邮箱。
- `NBOOK_REMOTE_PORT`：可选，专用回环端口，默认 `4220`。

让命名 Tunnel 的这个域名指向 `http://127.0.0.1:4220`。下面是可并入 Tunnel 配置的规则示例；应用本身和 `cloudflared` 都验证同一份 Access 身份。

```yaml
ingress:
  - hostname: book.example.com
    service: http://127.0.0.1:4220
    originRequest:
      httpHostHeader: book.example.com
      access:
        required: true
        teamName: your-team
        audTag:
          - 替换为这个应用的64位AUD
  - service: http_status:404
```

启动已配置的 Tunnel 后，用手机 Safari 打开 `https://book.example.com` 并登录。网页、API 与实时连接共用这个域名；Tunnel 只接入专用端口，不指向本机的 HTTP 或 RPC 端口。登录到期会断开实时连接，刷新网页后重新登录。

远程配置缺省关闭；未通过指定应用与邮箱身份验证的请求无法读取页面、资源或建立实时连接。本机原来的访问地址仍可使用。

## 数据放在哪里

状态（设置、日志、插件、作品登记）放在平台的数据目录：Linux 是 `~/.local/share/neuro-book`（遵守 `XDG_DATA_HOME`），macOS 是 `~/Library/Application Support/NeuroBook`，Windows 是 `%LOCALAPPDATA%\NeuroBook`。用 `--state-root <目录>` 或环境变量 `NBOOK_STATE_ROOT` 换一个；一个状态根同一时间只跑一个 NeuroBook。作品目录缺省在你的文档目录下的 `NeuroBook`（系统没有文档目录时在主目录下，即 `~/NeuroBook`），设置窗口的“作品”分区里可以改。

## 插件

```sh
nbook plugin list
nbook plugin install <插件的 dist 目录>
nbook plugin disable <id>
nbook plugin uninstall <id>
```

插件完全受信任：装上之后它能访问全部作品、服务器与本机资源，只装你信任的来源。安装、启停与卸载都写进登记表，重启 NeuroBook 后生效。写插件用 SDK 包 `@notnotype/nb-plugin-sdk`：`bunx -p @notnotype/nb-plugin-sdk nbooke create my-plugin` 生成一个能直接构建的插件，作者文档随 SDK 包分发。

## 升级

先停掉运行中的 NeuroBook（在它的终端按 Ctrl-C），再 `bun add -g @notnotype/neuro-book@latest`。运行中升级会在它脚下换掉文件：已经在运行的那个打不开新的作品，`nbook` 也会提示版本不同。

## 许可

AGPL-3.0-only，见 `LICENSE`。这个包里是构建产物；对应的源码在 <https://github.com/notnotype/neuro-book>，构建所用的提交是 `{{commit}}`（目录 `packages/neuro-book`）。随包分发的第三方代码与字体的许可见 `THIRD-PARTY-NOTICES.md`。
