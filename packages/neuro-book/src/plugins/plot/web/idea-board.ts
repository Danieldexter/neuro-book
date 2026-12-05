import {shallowRef} from "vue";
import {Type} from "typebox";
import type {Static} from "typebox";
import {defineRecord} from "nbook/shared/storage";
import type {RecordHandle, StorageService} from "nbook/shared/storage";

const card = Type.Object({
    id: Type.String({minLength: 1}), text: Type.String(), x: Type.Number(), y: Type.Number(),
    chapters: Type.Array(Type.String(), {uniqueItems: true}),
}, {additionalProperties: false});
const link = Type.Object({
    from: Type.String(), to: Type.String(), kind: Type.Union([Type.Literal("related"), Type.Literal("causes")]),
}, {additionalProperties: false});
const schema = Type.Object({cards: Type.Array(card), links: Type.Array(link)});
const record = defineRecord({key: "idea-board", scope: "project", locality: "shared", version: 1, maxBytes: 1024 * 1024, schema});
export type IdeaCard = Static<typeof card>;
export type IdeaLink = Static<typeof link>;
export type Board = Static<typeof schema>;
const empty = (): Board => ({cards: [], links: []});

function validGraph(board: Board): boolean {
    const ids = new Set(board.cards.map(item => item.id));
    const pairs = new Set(board.links.map(edge => JSON.stringify([edge.from, edge.to])));
    return ids.size === board.cards.length && pairs.size === board.links.length &&
        board.links.every(edge => edge.from !== edge.to && ids.has(edge.from) && ids.has(edge.to));
}

/** 一个作品窗口共享一份队列。切换编辑页时，在途的保存继续；冲突保留本地草稿，等作者选择重新读取。 */
export function createIdeaBoard(storage: StorageService) {
    const board = shallowRef<Board>(empty());
    const status = shallowRef<"loading" | "ready" | "saving" | "error">("loading");
    const error = shallowRef("");
    const dirty = shallowRef(false);
    let handle: RecordHandle<Board> | undefined;
    let revision: string | null = null;
    async function load() {
        if (status.value === "saving") return;
        status.value = "loading";
        try {
            const opened = await storage.open(record);
            if (!opened.ok) throw new Error(opened.code);
            const snapshot = await opened.handle.read();
            if (snapshot.status !== "missing" && snapshot.status !== "ok") throw new Error(snapshot.status === "error" ? snapshot.code : snapshot.status);
            const value = snapshot.status === "ok" ? snapshot.value : empty();
            if (!validGraph(value)) throw new Error("corrupt");
            handle = opened.handle;
            revision = snapshot.revision;
            board.value = value;
            dirty.value = false;
            status.value = "ready";
        } catch (cause) { fail(cause); }
    }
    function fail(cause: unknown) {
        error.value = cause instanceof Error ? cause.message : "unavailable";
        status.value = "error";
    }
    async function flush() {
        if (!handle || status.value === "saving") return;
        status.value = "saving";
        try {
            while (dirty.value) {
                const next = board.value;
                const result = await handle.save(next, {expect: revision});
                if (!result.ok) throw new Error(result.code);
                revision = result.revision;
                dirty.value = next !== board.value;
            }
            status.value = "ready";
        } catch (cause) { fail(cause); }
    }
    function set(next: Board) {
        if (status.value !== "ready" && status.value !== "saving") return;
        board.value = next;
        dirty.value = true;
        void flush();
    }
    void load();
    return {board, status, error, dirty, load, flush, set};
}
export type IdeaBoard = ReturnType<typeof createIdeaBoard>;
