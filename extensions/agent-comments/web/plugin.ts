import {computed, defineComponent, h, shallowRef, watch} from "vue";
import {defineServiceKey, provideService} from "@notnotype/nb-plugin-sdk";
import {command, commandServiceKey} from "@notnotype/nb-plugin-sdk/commands";
import {storageKey} from "@notnotype/nb-plugin-sdk/storage";
import {view} from "@notnotype/nb-plugin-sdk/workbench";
import {Type} from "typebox";
import {plugin, reviewKey, sessions, stateKey, windowKey} from "../shared/contracts";
import {createReviewStorage} from "../shared/storage";
import {addComments, formatComment} from "../shared/review";
import type {Comment, Delivery} from "../shared/review";

const quickPick = defineServiceKey<{
    pick(options: {title: string; placeholder: string; items: []; text: {label: (s: string) => string}}): Promise<{kind: "text"; text: string} | {kind: "cancelled" | "unavailable" | "item"}>;
}>("nbook.workbench/quick-pick");
const documentsKey = defineServiceKey<{save(addresses: string[]): Promise<{ok: boolean}[]>}>("nbook.editor/documents");
const add = command(plugin, {name: "add", args: Type.Object({address: Type.String()}), description: "Review the selected passage.", effect: "write", expose: {human: false, agent: "never"}});
const panel = view(plugin, {name: "review", icon: "i-lucide-message-square-text", load: () => import("./Review.vue")});
const open = command(plugin, {name: "open", description: "Review pending comments in this conversation.", effect: "read", expose: {agent: "never"}});
const selection = {capability: "editor.selection", id: add.id, declaration: {command: add.id, context: "resource", section: "review", icon: "i-lucide-message-square-plus"}} as const;
const mobilePage = {capability: "editor.pages", id: panel.id, declaration: {icon: "i-lucide-message-square-text", title: "批注审阅"}} as const;
const unbound = "new.view";
const done = {ok: true, value: null} as const;
const failed = (reason: string) => ({ok: false, code: "execution-error", reason} as const);
function unwrap<T>(result: {ok: true; value: T} | {ok: false; code: string; detail?: unknown}): T {
    if (result.ok) return result.value;
    const detail = result.detail;
    throw new Error(detail && typeof detail === "object" && "reason" in detail ? String(detail.reason) : result.code);
}

export const browserPlugin = plugin.definition([plugin.entry({
    location: "browser", activationEvents: ["onStartup"],
    dependencies: [{key: storageKey}, {key: windowKey}, {key: stateKey}, {key: quickPick}, {key: documentsKey}, {key: commandServiceKey}],
    provides: [reviewKey], contributions: {add, open, panel}, rawContributions: [selection, mobilePage],
    activate(context) {
        const project = context.services.require(windowKey).project?.id;
        const storage = createReviewStorage(context.services.require(storageKey), project ? "project" : "user");
        const state = context.services.require(stateKey);
        const commands = context.services.require(commandServiceKey);
        const picker = context.services.require(quickPick);
        const documents = context.services.require(documentsKey);
        const remote = context.remote.use(sessions);
        const target = shallowRef(unbound);
        const stop = watch(() => state.read("nbook.agent/focusedSession").value, value => {
            if (typeof value === "string") target.value = value || unbound;
        }, {immediate: true});
        context.onStop(stop);
        const show = () => window.matchMedia("(max-width: 700px)").matches
            ? commands.execute("nbook.editor.open-page", {id: panel.id})
            : commands.execute("nbook.view.open", {viewId: panel.id});
        const pickTarget = (id: string) => { target.value = id; };
        async function deliver(key: string, batch: Delivery) {
            if (batch.source === "move") {
                await storage.importLocal(batch.target, batch.comments);
                await storage.finish(key, batch.id, false);
                pickTarget(batch.target);
                return batch.target;
            }
            if (!project || batch.source !== "review") throw new Error("请从原对话核对这批批注。");
            const sent = await remote.send({project, session: batch.target, commandId: batch.id, text: batch.text});
            if (!sent.ok) {
                if (sent.code === "rejected") await storage.finish(key, batch.id, true);
                unwrap(sent);
            }
            await storage.finish(key, batch.id, false);
            pickTarget(batch.target);
            return batch.target;
        }
        const client = {
            deliver,
            target: computed(() => target.value), pickTarget, storage, project,
            hasNativeComposer: () => commands.get("nbook.agent.add-comment-draft").ok,
            list: async () => project ? unwrap(await remote.list({project})) : [],
            async send(session: string, comments: readonly Comment[], instruction: string) {
                if (!project || !comments.length) throw new Error("请先在作品中加入批注。");
                const destination = session.startsWith("new.") ? unwrap(await remote.create({project})) : session;
                const text = [...comments.map(formatComment), instruction.trim()].filter(Boolean).join("\n\n");
                const batch: Delivery = {id: crypto.randomUUID(), target: destination, source: "review", comments: [...comments], text};
                await storage.claim(session, batch);
                return deliver(session, batch);
            },
            focus: (sessionId: string) => commands.execute("nbook.agent.focus-session", {sessionId}),
        };
        const page = {load: async () => {
            const {default: Review} = await import("./Review.vue");
            return defineComponent({inheritAttrs: false, setup: () => () => h("div", {class: "comment-review-page"}, [h(Review, {client})])});
        }};
        return {services: [provideService(reviewKey, storage)], rawContributions: {"editor.selection": {[add.id]: {}}, "editor.pages": {[panel.id]: page}}, contributions: {
            open: open.implement(async () => show()),
            panel: panel.implement(() => ({client})),
            add: add.implement(async ({address}) => {
                const selected = window.getSelection();
                const prose = document.querySelector("[data-editor-group-active] [data-editor-prose]");
                if (!project || !selected?.rangeCount || !prose?.contains(selected.anchorNode) || !prose.contains(selected.focusNode)) return failed("请在作品的 Markdown 正文里选择一段文字。");
                const range = selected.getRangeAt(0).cloneRange();
                const quote = range.toString();
                if (!quote.trim()) return failed("请先选择原文。");
                const session = target.value;
                const note = await picker.pick({title: "为选区添加批注", placeholder: "写下修改意见", items: [], text: {label: text => "加入批注：" + text}});
                if (note.kind !== "text" || !note.text.trim()) return done;
                if (state.read("nbook.editor/activeDocument").value !== address || !prose.isConnected || range.toString() !== quote) return failed("正文选区已变化，请重新选择。");
                (prose as HTMLElement).focus();
                selected.removeAllRanges();
                selected.addRange(range);
                const body = note.text.trim();
                const annotated = await commands.execute("nbook.edit.comment", {text: body});
                if (!annotated.ok) return annotated;
                if ((await documents.save([address])).some(item => !item.ok)) return failed("正文批注保存失败，请检查文件状态。");
                const item = {id: crypto.randomUUID(), address, quote, body};
                await storage.update(session, current => addComments(current, [item]));
                return await show();
            }),
        }};
    },
})]);
