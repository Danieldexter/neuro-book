/** Cloudflare Access：临时 RSA 密钥生成真实 JWT；HTTP、引导与 RPC 经真实宿主接入同一个验证器，不访问外网。 */
import {beforeAll, describe, expect, it} from "bun:test";
import {EventEmitter} from "node:events";
import {mkdir, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";

import {startHostServer} from "@notnotype/nb-host/server";
import type {HostServer} from "@notnotype/nb-host/server";
import {helloFrame, openRawRpcSocket, requestHttp, upgradeStatus} from "@notnotype/nb-host/testing";
import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";
import {createLocalJWKSet, exportJWK, generateKeyPair, SignJWT} from "jose";
import type {JWTPayload, JWTVerifyGetKey} from "jose";

import {NEUROBOOK_PLATFORM} from "nbook/plugin-platform-profile";
import {BROWSER_BOOTSTRAP_PATH, BrowserBootstrapSchema} from "nbook/shared/browser-bootstrap";
import {Value} from "typebox/value";

import {createBrowserBootstrapRoute} from "./browser-bootstrap";
import {createCloudflareAccess} from "./cloudflare-access";
import type {CloudflareConfig} from "./cloudflare-access";
import {claimNeuroBook} from "./instance";

const CONFIG: CloudflareConfig = {origin: "https://desk.example.com", team: "acme", audience: "a".repeat(64), email: "writer@example.com", port: 0};
let pair: Awaited<ReturnType<typeof generateKeyPair>>;
let otherPair: Awaited<ReturnType<typeof generateKeyPair>>;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
    [pair, otherPair] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
    keys = createLocalJWKSet({keys: [{...await exportJWK(pair.publicKey), kid: "test-key", alg: "RS256"}]});
});

async function assertion(overrides: JWTPayload = {}, otherKey = false): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({iss: "https://acme.cloudflareaccess.com", aud: [CONFIG.audience], email: CONFIG.email, type: "app", exp: now + 3600, nbf: now - 1, ...overrides})
        .setProtectedHeader({alg: "RS256", kid: "test-key"}).sign((otherKey ? otherPair : pair).privateKey);
}

describe("个人远程入口的 Access 身份", () => {
    it("真实签名、团队、应用与邮箱均相符时交回有效期；邮箱大小写一致归一化", async () => {
        const access = createCloudflareAccess(CONFIG, keys);
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const token = await assertion({exp, email: "Writer@Example.com"});
        expect(await access.authenticate(new Request(CONFIG.origin, {headers: {"cf-access-jwt-assertion": token}}))).toBe(exp * 1000);
        expect(await access.authenticate(new Request(CONFIG.origin, {headers: {cookie: `CF_Authorization=${token}`, "cf-access-authenticated-user-email": CONFIG.email}}))).toBeNull();
    });

    it("缺少或伪造的签名、其它团队或应用、过期与未来生效、缺少声明或其它邮箱均不能登录", async () => {
        const access = createCloudflareAccess(CONFIG, keys);
        const now = Math.floor(Date.now() / 1000);
        const invalid: ReadonlyArray<readonly [string, JWTPayload]> = [
            ["其它团队", {iss: "https://other.cloudflareaccess.com"}],
            ["其它应用", {aud: "b".repeat(64)}],
            ["过期", {exp: now - 1}],
            ["未来生效", {nbf: now + 60}],
            ["缺少有效期", {exp: undefined}],
            ["缺少应用", {aud: undefined}],
            ["缺少团队", {iss: undefined}],
            ["其它邮箱", {email: "other@example.com"}],
            ["缺少邮箱", {email: undefined}],
            ["组织令牌", {type: "org"}],
        ];
        for (const [name, claims] of invalid) {
            expect(await access.authenticate(new Request(CONFIG.origin, {headers: {"cf-access-jwt-assertion": await assertion(claims)}})), name).toBeNull();
        }
        expect(await access.authenticate(new Request(CONFIG.origin, {headers: {"cf-access-jwt-assertion": await assertion({}, true)}}))).toBeNull();
        const symmetric = await new SignJWT({exp: now + 60, email: CONFIG.email, type: "app"}).setProtectedHeader({alg: "HS256"}).sign(new Uint8Array(32));
        for (const token of ["invalid", symmetric]) expect(await access.authenticate(new Request(CONFIG.origin, {headers: {"cf-access-jwt-assertion": token}}))).toBeNull();
        const unavailable = createCloudflareAccess(CONFIG, async () => { throw new Error("keys unavailable"); });
        expect(await unavailable.authenticate(new Request(CONFIG.origin, {headers: {"cf-access-jwt-assertion": await assertion()}}))).toBeNull();
    });

    it("网页与同源引导、RPC 升级都验证真实 JWT，本机入口仍只认回环 Host", async () => {
        const root = await createTestTmpRoot("neuro-book-remote", "authenticated-host");
        const reserve = Bun.serve({hostname: "127.0.0.1", port: 0, fetch: () => new Response(null)});
        const port = reserve.port!;
        await reserve.stop(true);
        let host: HostServer | undefined;
        try {
            const web = join(root, "web");
            await mkdir(join(web, "assets"), {recursive: true});
            await writeFile(join(web, "index.html"), "<!doctype html><title>远程工作台</title>");
            await writeFile(join(web, "assets", "app.js"), "window.workbench = true;");
            const claimed = await claimNeuroBook({stateRoot: join(root, "state"), kind: "fixture", report: () => undefined});
            if (!claimed.ok) throw new Error(claimed.reason);
            host = startHostServer({
                product: {name: "NeuroBook"}, platform: NEUROBOOK_PLATFORM,
                listen: {host: "127.0.0.1", port: 0, rpcPort: 0, shiftPorts: false, allowedOrigins: []},
                remoteAccess: createCloudflareAccess({...CONFIG, port}, keys),
                claim: claimed.claim, logDirectory: join(root, "state", "logs"),
                http: {id: "nbook.http", staticRoot: web, hostRoutes: ({rpc}) => [createBrowserBootstrapRoute([], [], rpc, async (reference) => reference === "mist" ? "雾港" : null, CONFIG.origin)]},
                plugins: (context) => [context.hostPlugins.diagnostics, context.hostPlugins.http],
                readyInfo: () => ({plugins: {safeMode: false, items: []}}),
                process: new EventEmitter(), signals: [], stopInput: null, writeFatal: () => undefined,
            });
            await host.ready;
            const remoteUrl = `http://127.0.0.1:${String(port)}`;
            const headers = {host: "desk.example.com", "cf-access-jwt-assertion": await assertion()};
            for (const path of ["/", "/assets/app.js", BROWSER_BOOTSTRAP_PATH]) {
                expect((await requestHttp(`${remoteUrl}${path}`, {headers: {host: "desk.example.com"}})).status).toBe(401);
                const response = await requestHttp(`${remoteUrl}${path}`, {headers});
                expect(response.status).toBe(200);
                expect(response.headers["cache-control"]).toBe("private, no-store");
            }
            const response = await requestHttp(`${remoteUrl}${BROWSER_BOOTSTRAP_PATH}?project=mist`, {headers});
            const bootstrap: unknown = JSON.parse(response.text);
            expect(Value.Check(BrowserBootstrapSchema, bootstrap)).toBe(true);
            expect(bootstrap).toMatchObject({rpc: {port: 443, path: "/_runtime/rpc"}, project: {title: "雾港"}});
            const local = await fetch(new URL(BROWSER_BOOTSTRAP_PATH, host.url!));
            expect(await local.json()).toMatchObject({rpc: {port: Number(new URL(host.rpcUrl).port), path: "/"}});
            expect((await requestHttp(`${host.url!}api/runtime/health`, {headers})).status).toBe(421);
            const otherEmail = {host: "desk.example.com", "cf-access-jwt-assertion": await assertion({email: "other@example.com"})};
            expect((await requestHttp(`${remoteUrl}${BROWSER_BOOTSTRAP_PATH}`, {headers: otherEmail})).status).toBe(401);
            expect(await upgradeStatus(port, {host: "desk.example.com", path: "/_runtime/rpc", origin: CONFIG.origin, headers: {"cf-access-jwt-assertion": otherEmail["cf-access-jwt-assertion"]}})).toBe(401);
            const client = openRawRpcSocket(`ws://127.0.0.1:${String(port)}/_runtime/rpc`, CONFIG.origin, headers);
            await client.opened;
            client.send(helloFrame({id: "mobile", kind: "browser", role: "client", project: null, client: "safari-profile"}));
            const welcome = await client.next((frame) => frame.type === "welcome");
            expect(typeof welcome.boot).toBe("string");
            client.socket.close();
            await client.closed;
        } finally {
            host?.requestStop("test-cleanup");
            await host?.stopped;
            await rm(root, {recursive: true, force: true});
        }
    });
});
