/**
 * 合成会话性能样本，不读取用户会话。
 * bun scripts/perf/chat-history.ts measure
 * bun scripts/perf/chat-history.ts seed <测试状态根> [回合数，默认 400]
 */
import {lstat, mkdir, rm, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {randomUUID} from "node:crypto";

import {createJsonlStore, defineProfile} from "@notnotype/nb-harness/kernel";
import type {JsonValue, LogEvent} from "@notnotype/nb-harness/kernel/contracts";
import {createTestSession} from "@notnotype/nb-harness/kernel/testing";
import {systemClock} from "@notnotype/nb-runtime/lifecycle";
import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";

import {EVENT_INLINE_BYTES, logItem, PAGE_BYTES, pageOf, pageOfItems} from "nbook/plugins/agent/backend/frames";
import {SkillCatalog, sourceRoot} from "nbook/plugins/agent/backend/skills/catalog";
import {sweepTemps} from "nbook/plugins/agent/backend/temps";
import {MAIN_PROFILE} from "nbook/plugins/agent/shared/contracts";
import {localModelSettings} from "nbook/plugins/agent/testing/endpoint";

const paragraph = (index: number): string => `第 ${String(index)} 项合成审计记录：**核对金额与凭证**，保留每次更改的来由。\n\n`;

async function seed(stateRoot: string, turns: number): Promise<void> {
    const profile = defineProfile({id: MAIN_PROFILE, version: "1", name: "性能样本", description: "合成样本", system: "测试", tools: {required: []}});
    await using session = await createTestSession({profile});
    session.model.script("样本回复");
    await session.say("样本问题");
    const all = (await session.raw.log({afterSeq: 0})).events;
    const template = (await session.raw.path()).filter((event) => event.type !== "sessionCreated");
    const events: LogEvent[] = [];
    let parent: string | null = null;
    const at = Date.now() - turns * 1000;
    for (const event of all.filter((item) => ["sessionCreated", "profileChanged", "wakeGate"].includes(item.type))) {
        events.push({...event, seq: events.length + 1, at});
        if (event.scope === "path") parent = event.id;
    }
    for (let turn = 0; turn < turns; turn += 1) {
        for (let index = 0; index < template.length; index += 1) {
            const original = template[index]!;
            const data = {...original.data as Record<string, JsonValue>};
            if ("runId" in data) data.runId = `run-${String(turn)}`;
            if ("turnId" in data) data.turnId = `turn-${String(turn)}`;
            if ("request" in data) data.request = turn + 1;
            if (original.type === "input") data.text = `合成问题 ${String(turn)}`;
            if (original.type === "assistant") data.content = [{kind: "text", text: `合成回复 ${String(turn)}\n\n${Array.from({length: 100}, (_, part) => paragraph(part)).join("")}`}];
            const event = {...original, id: `t${String(turn)}-${String(index)}`, seq: events.length + 1, parent, at: at + turn * 1000, data} as LogEvent;
            events.push(event);
            parent = event.id;
        }
    }
    const last = events.at(-1)!;
    events.push({...last, id: "sample-title", seq: last.seq + 1, scope: "session", parent: null, type: "titleChanged", data: {title: "长对话性能样本"}} as LogEvent);
    const project = randomUUID();
    const projectRoot = resolve(stateRoot, "..", "book");
    const header = {...(await session.raw.snapshot()).header, id: "perf-chat-history", createdAt: at, project};
    await mkdir(stateRoot, {recursive: true});
    await mkdir(join(projectRoot, ".nbook"), {recursive: true});
    await mkdir(join(projectRoot, "notes"), {recursive: true});
    await writeFile(join(projectRoot, ".nbook", "project.json"), JSON.stringify({schema: 1, id: project}));
    await writeFile(join(projectRoot, "notes", "sample.md"), "# 合成性能样本\n");
    await writeFile(join(stateRoot, "projects.json"), JSON.stringify({schema: 1, projects: [{id: project, name: "book", path: projectRoot}]}));
    await writeFile(join(stateRoot, "settings.json"), JSON.stringify({...localModelSettings("http://127.0.0.1:9"), "nbook.network/catalogAutoUpdate": false}));
    const store = createJsonlStore({root: join(stateRoot, "agent", "sessions")});
    const created = await store.create(header, events);
    if (!created.ok) throw new Error(`sample create failed: ${created.code}`);
    await store.close(created.value);
    console.log(JSON.stringify({schema: 1, sessionId: header.id, turns, events: events.length, bytes: Buffer.byteLength(JSON.stringify(events)), stateRoot}));
}

async function measure(): Promise<void> {
    const events = Array.from({length: 2000}, (_, n) => ({id: `e${String(n)}`, seq: n + 1, at: 0, parent: n === 0 ? null : `e${String(n - 1)}`, scope: "path", kind: "conv", type: "assistant", version: 1, source: "kernel", data: {text: "中".repeat(2730)}}) as LogEvent);
    // 8d669001 的分页算法：先投影完整后缀，再按字节取页。只用于对照，不进入产品代码。
    const baselinePage = (suffix: readonly LogEvent[]) => pageOf(suffix.map(logItem));
    const timing = (read: typeof baselinePage) => {
        const samples: number[] = [];
        for (let iteration = 0; iteration < 6; iteration += 1) {
            let from = 0;
            const started = performance.now();
            while (from < events.length) from += read(events.slice(from)).items.length;
            if (iteration > 0) samples.push(performance.now() - started);
        }
        return samples;
    };
    const pagination = {events: events.length, eventBytes: Buffer.byteLength(JSON.stringify(events[0])), pageBytes: PAGE_BYTES, inlineBytes: EVENT_INLINE_BYTES, baselineMs: timing(baselinePage), boundedMs: timing(pageOfItems)};
    const root = await createTestTmpRoot("neuro-book-perf", "chat-startup");
    try {
        const skills = join(root, "skills");
        const temps = join(root, "temps");
        const sessions = join(root, "sessions");
        await mkdir(sessions, {recursive: true});
        for (let index = 0; index < 300; index += 1) {
            const name = `sample-${String(index)}`;
            await mkdir(join(skills, name), {recursive: true});
            await writeFile(join(skills, name, "SKILL.md"), `---\nname: ${name}\ndescription: 合成技能\n---\n${paragraph(index).repeat(10)}`);
            await mkdir(join(temps, name), {recursive: true});
            await writeFile(join(temps, name, "artifact.txt"), "synthetic");
            if (index % 2 === 0) await mkdir(join(sessions, name));
        }
        const started = performance.now();
        const catalog = await SkillCatalog.open({roots: [sourceRoot("user", skills, true)], clock: systemClock, report: () => undefined, which: () => null});
        const scanMs = performance.now() - started;
        const found = catalog.list().length;
        await catalog.close();
        const cleanupStarted = performance.now();
        await sweepTemps(temps, async (id) => lstat(join(sessions, id)).then(() => true, () => false), (message) => {throw new Error(message);});
        console.log(JSON.stringify({schema: 1, pagination, startup: {skills: found, scanMs, tempDirectories: 300, removed: 150, cleanupMs: performance.now() - cleanupStarted}}));
    } finally {
        await rm(root, {recursive: true, force: true});
    }
}

const [mode, directory, count] = process.argv.slice(2);
if (mode === "measure") await measure();
else if (mode === "seed" && directory !== undefined && /^\d+$/u.test(count ?? "400") && Number(count ?? 400) > 0) await seed(resolve(directory), Number(count ?? 400));
else throw new Error("usage: chat-history.ts measure | seed <test-state-root> [turns]");
