/** 个人远程入口。鉴权、公开地址和请求来源的判断在 HTTP 分发与 WebSocket 握手之前完成。 */
import type {RemoteRouter} from "@notnotype/nb-runtime/remote";
import {systemClock} from "@notnotype/nb-runtime/lifecycle";
import type {RuntimeClock} from "@notnotype/nb-runtime/lifecycle";
import {rpcWebSocket} from "./rpc-listener";
import type {RpcGateResult} from "./rpc-listener";

export const PUBLIC_RPC_PATH = "/_runtime/rpc";

export interface RemoteAccess {
    /** 精确的 HTTPS 来源，不带路径；请求交给业务路由时使用这个来源。 */
    readonly origin: string;
    /** 独立入口的回环端口，0 表示由系统分配。 */
    readonly port: number;
    /** 成功时返回有效期截止的 Unix 毫秒。无法取得或验证凭据时拒绝。 */
    readonly authenticate: (request: Request) => Promise<number | null>;
}

// 插件能读到转交的头。只传资源加载和应用上传需要的字段，登录 Cookie、身份断言和代理元数据留在入口。
const FORWARD_HEADERS = ["accept", "accept-language", "content-type", "content-length", "if-none-match", "if-modified-since", "range", "origin", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "x-attachment-name"];

function reject(status: number): Response {
    return new Response(null, {status, headers: {"cache-control": "no-store"}});
}

export function startRemoteListener(access: RemoteAccess, dispatch: (request: Request) => Promise<Response>, router: RemoteRouter, admit: () => Promise<RpcGateResult>, clock: RuntimeClock = systemClock) {
    const external = new URL(access.origin);
    if (external.protocol !== "https:" || external.origin !== access.origin) throw new Error("Remote access requires an exact HTTPS origin");
    return Bun.serve({
        hostname: "127.0.0.1",
        port: access.port,
        idleTimeout: 0,
        websocket: rpcWebSocket(router, clock),
        async fetch(request, server) {
            if (request.headers.get("host") !== external.host || !URL.canParse(request.url)) return reject(421);
            const target = new URL(request.url);
            const websocket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
            const origin = request.headers.get("origin");
            if ((websocket || !["GET", "HEAD"].includes(request.method)) && origin !== external.origin) return reject(403);
            const expiresAt = await access.authenticate(request);
            if (expiresAt === null || !Number.isFinite(expiresAt) || expiresAt <= clock.now()) return reject(401);
            if (websocket || target.pathname === PUBLIC_RPC_PATH) {
                if (target.pathname !== PUBLIC_RPC_PATH) return reject(404);
                if (!websocket || request.method !== "GET") return reject(426);
                const gate = await admit();
                if (!gate.ok) return reject(503);
                if (expiresAt <= clock.now()) return reject(401);
                if (server.upgrade(request, {data: {link: null, expiresAt}})) return;
                return reject(400);
            }
            // 使用配置里的来源生成重定向、文件地址和预览 CSP；路径单独赋值，双斜线开头也不能改变主机名。
            const url = new URL(external);
            url.pathname = target.pathname;
            url.search = target.search;
            const headers = new Headers();
            for (const name of FORWARD_HEADERS) {
                const value = request.headers.get(name);
                if (value !== null) headers.set(name, value);
            }
            headers.set("host", external.host);
            const response = await dispatch(new Request(url.href, {method: request.method, body: request.body, headers, signal: request.signal, duplex: "half"} as RequestInit));
            // Access 后面的作品和工具结果不能被共享代理缓存。
            const outgoing = new Headers(response.headers);
            outgoing.set("cache-control", "private, no-store");
            return new Response(response.body, {status: response.status, statusText: response.statusText, headers: outgoing});
        },
        error: () => reject(503),
    });
}
