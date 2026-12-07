import {expect, test} from "bun:test";
import {join} from "node:path";
import {rm} from "node:fs/promises";
import {createTestTmpRoot} from "@notnotype/neuro-book-test-support/tmp";
import {createPartition} from "../storage/backend/partition";
import {createPartitionOwner} from "../storage/backend/owner";
import {createStorageFacade} from "../storage/shared/facade";
import {createReviewStorage} from "../../../../../extensions/agent-comments/shared/storage";
import {addComments, formatComment} from "../../../../../extensions/agent-comments/shared/review";
import type {Delivery} from "../../../../../extensions/agent-comments/shared/review";

test("两台设备追加批注，竞争同一批发送，重开后仍可按原消息恢复；旧草稿只迁移一次", async () => {
    const root = await createTestTmpRoot("neuro-book-review", "shared");
    const owner = createPartitionOwner(createPartition({path: join(root, "project.sqlite")}), "project", error => { throw error; });
    const client = (id: string) => {
        const identity = {instanceId: id, location: "browser" as const, client: id, plugin: "danieldexter.agent-comments", entry: "browser", generation: 1, via: null};
        const route = () => owner.route(identity);
        return createReviewStorage(createStorageFacade(identity, {project: route, user: route}).service, "project");
    };
    try {
        const phone = client("phone"), desktop = client("desktop");
        const a = {address: "project://章节.md", quote: "雨停了。", body: "再慢一点", id: "a"};
        const b = {...a, body: "留下伏笔", id: "b"};
        await Promise.all([phone.importLocal("chat-a", [a]), desktop.update("chat-a", rows => addComments(rows, [b]))]);
        expect((await desktop.read("chat-a")).map(row => row.id).sort()).toEqual(["a", "b"]);
        expect(await phone.read("chat-b")).toEqual([]);
        const batch: Delivery = {id: "request-a", source: "review", target: "chat-a", comments: [a], text: formatComment(a) + "\n保留人物语气"};
        const claims = await Promise.allSettled([phone.claim("chat-a", batch), desktop.claim("chat-a", {...batch, id: "request-b", source: "composer"})]);
        expect(claims.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(await phone.read("chat-a")).toEqual([b]);
        const reopened = client("reopened");
        let recovered: Delivery | undefined;
        const stop = await reopened.watch("chat-a", (_, pending) => { recovered = pending; }, error => { throw error; });
        stop();
        expect(recovered?.comments).toEqual([a]);
        expect(recovered?.text).toContain("保留人物语气");
        await reopened.finish("chat-a", recovered!.id, true);
        await reopened.claim("chat-a", batch);
        await reopened.finish("chat-a", batch.id, false);
        await phone.importLocal("chat-a", [a]);
        expect(await phone.read("chat-a")).toEqual([b]);
    } finally {
        owner.close();
        await rm(root, {recursive: true, force: true});
    }
});
