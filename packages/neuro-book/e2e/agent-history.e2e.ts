/** 合成的 400 回合，经真实宿主、RPC 与 Chrome 验证首屏、分批历史和滚动锚点。 */
import {spawn, spawnSync} from "node:child_process";
import {rm} from "node:fs/promises";
import {join} from "node:path";

import {expect, test} from "@playwright/test";
import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";

import {chatInput, openConversationAt} from "./agent-chat";
import {PACKAGE_ROOT, startProductServer, track} from "./fixtures";
import type {ProductServer} from "./fixtures";

let root = "";
let server: ProductServer | null = null;
/** 仅本性能夹具使用；指向另一个未修改的检出产物，不在当前树里切换源码。 */
const baselineRoot = process.env.NB_CHAT_PERF_BASELINE_ROOT;

test.beforeAll(async () => {
    root = await createTestTmpRoot("neuro-book-e2e", "agent-history");
    const state = join(root, "state");
    const seed = spawnSync("bun", ["scripts/perf/chat-history.ts", "seed", state, "400"], {cwd: PACKAGE_ROOT, encoding: "utf8"});
    if (seed.status !== 0) throw new Error(seed.stderr || seed.stdout);
    console.log(`history-sample ${seed.stdout.trim()}`);
    if (baselineRoot === undefined) server = await startProductServer(state);
    else {
        const packageRoot = join(baselineRoot, "packages/neuro-book");
        const child = spawn("bun", ["dist/server/main.js", "--stop-stdin"], {cwd: packageRoot, env: {...process.env, NBOOK_STATE_ROOT: state, NBOOK_PORT: "0", NBOOK_RPC_PORT: "0", NBOOK_WEB_ROOT: "dist/web", NBOOK_MODELS_CATALOG_URL: "", NBOOK_TELEMETRY: "off"}});
        const processHandle = track(child);
        const url = (await processHandle.waitFor(/Listening on (\S+)/u))[1]!;
        server = {...processHandle, url, stop: async () => {child.stdin.end("stop\n"); return processHandle.exit;}};
    }
});

test.afterAll(async () => {
    if (server !== null) expect(await server.stop()).toBe(0);
    if (root !== "") await rm(root, {recursive: true, force: true});
});

test("最近回合可读、完整加载、上滚补历史并保持锚点", async ({page}, testInfo) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    await openConversationAt(page, server!.url);
    const sample = page.getByRole("button", {name: /长对话性能样本/u}).first();
    await expect(sample).toBeVisible();
    await page.evaluate(() => {
        const state = {started: performance.now(), readable: null as number | null};
        (window as typeof window & {chatHistoryMetric?: typeof state}).chatHistoryMetric = state;
        const measure = () => {
                const messages = document.querySelectorAll<HTMLElement>("[data-agent-stream] [data-role='assistant']");
                const last = messages.item(messages.length - 1);
                if (last?.textContent?.includes("合成回复 399") === true) {
                    const box = last.getBoundingClientRect();
                    const stream = last.closest<HTMLElement>("[data-agent-stream]")!.getBoundingClientRect();
                    if (box.bottom > stream.top && box.top < stream.bottom) {
                        state.readable = performance.now() - state.started;
                        return;
                    }
                }
                if (performance.now() - state.started < 15_000) requestAnimationFrame(measure);
        };
        requestAnimationFrame(measure);
    });
    await sample.click();
    await expect(chatInput(page)).toHaveAttribute("aria-readonly", "false");
    const loadedMs = await page.evaluate(() => performance.now() - (window as typeof window & {chatHistoryMetric: {started: number}}).chatHistoryMetric.started);
    await expect.poll(() => page.evaluate(() => (window as typeof window & {chatHistoryMetric: {readable: number | null}}).chatHistoryMetric.readable)).not.toBeNull();
    const loaded = await page.evaluate((loadedMs) => {
        const state = (window as typeof window & {chatHistoryMetric?: {started: number; readable: number | null}}).chatHistoryMetric!;
        return {readableMs: state.readable, loadedMs, messages: document.querySelectorAll("[data-agent-stream] [data-role]").length, markdown: document.querySelectorAll("[data-markdown-display]").length};
    }, loadedMs);
    await expect(page.getByText("合成回复 399", {exact: false}).first()).toBeVisible();
    console.log(`history-browser ${JSON.stringify(loaded)}`);
    expect(loaded.readableMs).not.toBeNull();
    await page.screenshot({path: testInfo.outputPath("recent-history.png")});

    // 同一用例可对着基线构建测量，基线没有分批显示历史。
    if (baselineRoot !== undefined) return;
    expect(loaded.messages).toBeLessThanOrEqual(40);
    const before = await page.locator("[data-agent-stream]").evaluate((stream: HTMLElement) => {
        stream.scrollTop = 120;
        const top = stream.getBoundingClientRect().top;
        const anchor = Array.from(stream.querySelectorAll<HTMLElement>("[data-role] p")).find((item) => {
            const rect = item.getBoundingClientRect();
            return rect.bottom > top && rect.top < top + stream.clientHeight;
        })!;
        (window as typeof window & {historyAnchor?: HTMLElement}).historyAnchor = anchor;
        return {top: anchor.getBoundingClientRect().top - top, text: anchor.textContent};
    });
    await expect.poll(() => page.locator("[data-agent-stream] [data-role]").count()).toBeGreaterThan(40);
    await expect.poll(() => page.evaluate((before) => {
        const anchor = (window as typeof window & {historyAnchor?: HTMLElement}).historyAnchor!;
        const stream = document.querySelector<HTMLElement>("[data-agent-stream]")!;
        return anchor.isConnected ? Math.abs(anchor.getBoundingClientRect().top - stream.getBoundingClientRect().top - before.top) : Infinity;
    }, before)).toBeLessThanOrEqual(2);
    await page.screenshot({path: testInfo.outputPath("older-history.png")});
});
