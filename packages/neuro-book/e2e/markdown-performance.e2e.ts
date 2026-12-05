/** Markdown 的合成性能测量：真实 Chrome、公开组件和默认语言，结果不设硬件相关阈值。 */
import {join} from "node:path";

import {expect, test} from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import {build} from "vite";

import {PACKAGE_ROOT} from "./fixtures";

test("长回复流式 Markdown 与屏外消息的解析和渲染", async ({page}) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const result = await build({configFile: false, root: PACKAGE_ROOT, plugins: [vue()], define: {"process.env.NODE_ENV": JSON.stringify("production")}, logLevel: "error", build: {write: false, cssCodeSplit: false, lib: {entry: join(PACKAGE_ROOT, "e2e/support/markdown-perf-fixture.ts"), formats: ["iife"], name: "MarkdownPerformance"}, minify: true}});
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((output) => "output" in output ? output.output : []);
    const code = outputs.filter((output) => output.type === "chunk").map((output) => output.code).join("\n");
    const css = outputs.flatMap((output) => output.type === "asset" && output.fileName.endsWith(".css") ? [String(output.source)] : []).join("\n");
    await page.setContent(`<html><head><style>${css}</style></head><body></body></html>`);
    await page.addScriptTag({content: code});
    expect(errors).toEqual([]);
    const samples = await page.evaluate(async () => ({single: await window.markdownPerformance.mountMany(1), many: await window.markdownPerformance.mountMany(60), stream: await window.markdownPerformance.stream()}));
    console.log(`markdown-browser ${JSON.stringify(samples)}`);
    expect(samples.single.paragraphs).toBe(80);
    expect(samples.many.paragraphs).toBe(60 * 80);
    expect(samples.many.offscreen).toBeGreaterThan(0);
    expect(samples.many.contentVisibility).toBe("auto");
    expect(samples.stream.finalVisible).toBe(true);
});
