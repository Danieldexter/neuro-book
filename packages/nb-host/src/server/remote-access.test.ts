/** 个人远程入口：真实回环 HTTP、WebSocket 与内核路由；身份验证器按入口合同交回期限，过期由手动时钟推进。 */
import {afterEach, describe, expect, it} from "bun:test";

import {ManualClock} from "@notnotype/nb-runtime/lifecycle/testing";
import {createRemoteNode, createRemoteRouter} from "@notnotype/nb-runtime/remote";
import type {RemoteRouter} from "@notnotype/nb-runtime/remote";

import {requestHttp} from "../testing/http-client";
import {helloFrame, openRawRpcSocket, upgradeStatus} from "../testing/rpc-client";
import {PUBLIC_RPC_PATH, startRemoteListener} from "./remote-access";
import type {RemoteAccess} from "./remote-access";
import type {RpcGateResult, SocketData} from "./rpc-listener";

const ORIGIN = "https://desk.example.com";
const HOST = "desk.example.com";
const AUTH = {"cf-access-jwt-assertion": "valid"};
const browser = {id: "browser", kind: "browser", role: "client" as const, project: null, client: "profile"};
const servers = new Set<Bun.Server<SocketData>>();
const routers = new Set<RemoteRouter>();

afterEach(async () => {
    for (const router of routers) router.close();
    routers.clear();
    await Promise.all([...servers].map((server) => server.stop(true)));
    servers.clear();
});

function serve(options: {readonly clock?: ManualClock; readonly expiresAt?: number; readonly authenticate?: RemoteAccess["authenticate"]; readonly admit?: () => Promise<RpcGateResult>} = {}) {
    const clock = options.clock ?? new ManualClock();
    const expiresAt = options.expiresAt ?? clock.now() + 60_000;
    const router = createRemoteRouter(createRemoteNode({instance: {id: "server", kind: "server", role: "hub", project: null, client: null}}));
    routers.add(router);
    const server = startRemoteListener({
        origin: ORIGIN,
        port: 0,
        authenticate: options.authenticate ?? (async (request) => request.headers.get("cf-access-jwt-assertion") === "valid" ? expiresAt : null),
    }, async (request) => Response.json({url: request.url, method: request.method, headers: Object.fromEntries(request.headers), body: await request.text()}), router, options.admit ?? (async () => ({ok: true})), clock);
    servers.add(server);
    const url = `http://127.0.0.1:${String(server.port)}`;
    const get = (path: string, headers: Readonly<Record<string, string>> = AUTH) => requestHttp(`${url}${path}`, {headers: {host: HOST, ...headers}});
    const upgrade = (headers: Readonly<Record<string, string>> = AUTH, origin: string | undefined = ORIGIN, path = PUBLIC_RPC_PATH) => upgradeStatus(server.port!, {host: HOST, path, origin, headers});
    const connect = () => openRawRpcSocket(`${url.replace("http:", "ws:")}${PUBLIC_RPC_PATH}`, ORIGIN, {Host: HOST, ...AUTH});
    return {server, clock, url, get, upgrade, connect};
}

function lookupFrame(id: string): unknown {
    return {type: "request", id, target: "server", contract: "runtime/catalog", version: 1, method: "lookup", effect: "read", input: {contract: "acme.missing", version: 1},
        $nbConsumer: {instanceId: browser.id, location: browser.kind, client: browser.client, plugin: null, entry: null, generation: null, via: null}, $nbChain: []};
}

describe("个人远程入口", () => {
    it("页面、资源、API 与升级都要求身份；Host 与写请求来源在分发前核对", async () => {
        const remote = serve();
        for (const path of ["/", "/assets/app.js", "/api/runtime/health", "/api/runtime/browser-bootstrap", "/api/acme.files/raw/x"]) {
            expect((await remote.get(path, {})).status, path).toBe(401);
            expect((await remote.get(path)).status, path).toBe(200);
        }
        expect(await remote.upgrade({})).toBe(401);
        expect((await requestHttp(`${remote.url}/`, {headers: {host: "evil.example", ...AUTH}})).status).toBe(421);
        for (const origin of [undefined, "null", "https://evil.example"]) {
            expect((await requestHttp(`${remote.url}/api/acme.files/x`, {method: "PUT", headers: {host: HOST, ...AUTH, ...(origin === undefined ? {} : {origin})}, body: "text"})).status).toBe(403);
        }
        expect(await upgradeStatus(remote.server.port!, {host: HOST, path: PUBLIC_RPC_PATH, headers: AUTH})).toBe(403);
        expect(await remote.upgrade(AUTH, "null")).toBe(403);
        expect(await remote.upgrade(AUTH, "https://evil.example")).toBe(403);
    });

    it("身份通过后保留正文、资源头和规范外部地址，业务处理器拿不到登录凭据与代理身份", async () => {
        const remote = serve();
        const body = "章节正文".repeat(4000);
        const response = await requestHttp(`${remote.url}/api/acme.files/upload?exists=rename`, {method: "PUT", body, headers: {
            host: HOST, ...AUTH, origin: ORIGIN, "content-type": "text/plain; charset=utf-8", "content-length": String(Buffer.byteLength(body)),
            "sec-fetch-site": "same-origin", "x-attachment-name": "chapter.md", range: "bytes=0-10", "if-none-match": "file-version",
            cookie: "CF_Authorization=secret", authorization: "Bearer secret", "cf-access-authenticated-user-email": "writer@example.com", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http",
        }});
        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("private, no-store");
        const echoed = JSON.parse(response.text) as {url: string; method: string; headers: Record<string, string>; body: string};
        expect(echoed.url).toBe(`${ORIGIN}/api/acme.files/upload?exists=rename`);
        expect(echoed.method).toBe("PUT");
        expect(echoed.body).toBe(body);
        expect(echoed.headers).toMatchObject({origin: ORIGIN, "sec-fetch-site": "same-origin", "x-attachment-name": "chapter.md", range: "bytes=0-10", "if-none-match": "file-version"});
        for (const name of ["cookie", "authorization", "cf-access-jwt-assertion", "cf-access-authenticated-user-email", "x-forwarded-host", "x-forwarded-proto"]) expect(echoed.headers[name], name).toBeUndefined();
        const opaque = await remote.get("/api/acme.files/preview/token/style.css", {...AUTH, origin: "null"});
        expect(opaque.status).toBe(200);
        expect(JSON.parse(opaque.text).headers.origin).toBe("null");
        expect(JSON.parse((await remote.get("//evil.example/file")).text).url).toBe(`${ORIGIN}//evil.example/file`);
    });

    it("实时路径只接受升级，获准后完成真实 RPC 握手并能重连同一服务端", async () => {
        const remote = serve();
        expect((await remote.get(PUBLIC_RPC_PATH)).status).toBe(426);
        expect(await remote.upgrade(AUTH, ORIGIN, "/")).toBe(404);
        const first = remote.connect();
        await first.opened;
        first.send(helloFrame(browser));
        const welcome = await first.next((frame) => frame.type === "welcome");
        expect(typeof welcome.boot).toBe("string");
        expect(welcome.binding).toBeNull();
        const second = remote.connect();
        await second.opened;
        second.send(helloFrame(browser, {boot: welcome.boot as string}));
        expect(await second.next((frame) => frame.type === "welcome")).toMatchObject({boot: welcome.boot});
        await first.closed;
        second.socket.close();
        await second.closed;
    });

    it("凭据到期时关闭已连接的实时链路，后续升级拒绝过期身份", async () => {
        const remote = serve({expiresAt: 1000});
        const client = remote.connect();
        await client.opened;
        client.send(helloFrame(browser));
        await client.next((frame) => frame.type === "welcome");
        remote.clock.advance(999);
        expect(client.socket.readyState).toBe(WebSocket.OPEN);
        remote.clock.advance(1);
        expect(await client.closed).toBe(1008);
        expect(await remote.upgrade()).toBe(401);
    });

    it("有效期超过单个计时器范围时保持在线，直到真实到期才关闭", async () => {
        const maximumTimer = 2 ** 31 - 1;
        const remote = serve({expiresAt: maximumTimer + 1000});
        const client = remote.connect();
        await client.opened;
        client.send(helloFrame(browser));
        await client.next((frame) => frame.type === "welcome");
        remote.clock.advance(maximumTimer);
        client.send(lookupFrame("still-authorized"));
        expect((await client.next((frame) => frame.type === "result" && frame.id === "still-authorized")).outcome).toMatchObject({ok: false, code: "unavailable"});
        remote.clock.advance(1000);
        expect(await client.closed).toBe(1008);
    });

    it("在等就绪期间过期的身份不能升级；停止期间完成的认证仍须通过准入", async () => {
        const gate = Promise.withResolvers<RpcGateResult>();
        const arrived = Promise.withResolvers<void>();
        const remote = serve({expiresAt: 1000, admit: () => { arrived.resolve(); return gate.promise; }});
        const waiting = remote.upgrade();
        await arrived.promise;
        remote.clock.advance(1000);
        gate.resolve({ok: true});
        expect(await waiting).toBe(401);

        const auth = Promise.withResolvers<number | null>();
        const authenticating = Promise.withResolvers<void>();
        const stopping = serve({authenticate: () => { authenticating.resolve(); return auth.promise; }, admit: async () => ({ok: false, code: "stopping"})});
        const rejected = stopping.upgrade();
        await authenticating.promise;
        auth.resolve(60_000);
        expect(await rejected).toBe(503);
    });
});
