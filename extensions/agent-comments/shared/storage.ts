import {defineRecord} from "@notnotype/nb-plugin-sdk/storage";
import type {RecordSnapshot, StorageService} from "@notnotype/nb-plugin-sdk/storage";
import {addComments, ReviewSchema, takeComments} from "./review";
import type {Change, Comment, Delivery, Review} from "./review";

export type ReviewStorage = ReturnType<typeof createReviewStorage>;

export function createReviewStorage(storage: StorageService, scope: "project" | "user") {
    const record = defineRecord({key: "comment-drafts", scope, locality: "shared", version: 1, keyed: true, maxBytes: 1024 * 1024, schema: ReviewSchema});
    async function open(key: string) {
        const result = await storage.open(record, key);
        if (!result.ok) throw new Error(result.detail);
        return result.handle;
    }
    function value(snapshot: RecordSnapshot<Review>): Review {
        if (snapshot.status === "missing") return {comments: []};
        if (snapshot.status === "ok") return snapshot.value;
        throw new Error(snapshot.detail);
    }
    return {
        async read(key: string) { return value(await (await open(key)).read()).comments; },
        async update(key: string, change: Change) {
            const saved = await (await open(key)).update(current => ({...current, comments: [...change(current?.comments ?? [])]}));
            if (!saved.ok) throw new Error(saved.detail);
            return saved.value.comments;
        },
        async claim(key: string, delivery: Delivery) {
            const saved = await (await open(key)).update(current => {
                if (current?.pending) throw new Error("这个对话有一批待确认的批注，请先打开批注审阅。");
                return {...current, comments: takeComments(current?.comments ?? [], delivery.comments), pending: delivery};
            });
            if (!saved.ok) throw new Error(saved.detail);
            return saved.value.comments;
        },
        async finish(key: string, id: string, restore: boolean) {
            const saved = await (await open(key)).update(current => {
                if (!current || current.pending?.id !== id) return current ?? {comments: []};
                const {pending, ...rest} = current;
                return {...rest, comments: restore ? addComments(rest.comments, pending.comments, false) : rest.comments};
            });
            if (!saved.ok) throw new Error(saved.detail);
            return saved.value.comments;
        },
        async watch(key: string, accept: (items: readonly Comment[], pending?: Delivery) => void, failed: (error: unknown) => void) {
            const sub = await (await open(key)).subscribe(snapshot => {
                try { const record = value(snapshot); accept(record.comments, record.pending); } catch (error) { failed(error); }
            }, {onEnd: failed});
            if (!sub.ok) throw new Error(sub.detail);
            return () => sub.handle.release();
        },
        async importLocal(key: string, legacy: readonly Comment[]) {
            if (!legacy.length) return;
            // 共享落盘与清理旧记录分两次。如果期间关页，重试也不会复活已发送的批注。
            const saved = await (await open(key)).update(current => {
                const imported = new Set(current?.imported);
                const fresh = legacy.filter(item => !imported.has(item.id));
                for (const item of fresh) imported.add(item.id);
                return {comments: addComments(current?.comments ?? [], fresh, false), imported: [...imported]};
            });
            if (!saved.ok) throw new Error(saved.detail);
        },
    };
}
