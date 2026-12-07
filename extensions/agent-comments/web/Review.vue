<script setup lang="ts">
import {computed, onMounted, ref, shallowRef, watch} from "vue";
import type {ComputedRef} from "vue";
import type {ViewContext} from "@notnotype/nb-plugin-sdk/workbench";
import {Button, Select, Textarea} from "@notnotype/nb-plugin-sdk/components";
import type {ReviewStorage} from "../shared/storage";
import type {Comment, Delivery} from "../shared/review";

const {client} = defineProps<{context?: ViewContext; client: {
    project?: string; storage: ReviewStorage; target: ComputedRef<string>; pickTarget(id: string): void;
    hasNativeComposer(): boolean;
    list(): Promise<{id: string; title: string}[]>; send(id: string, comments: readonly Comment[], instruction: string): Promise<string>;
    deliver(key: string, batch: Delivery): Promise<string>;
    focus(id: string): Promise<{ok: boolean}>;
}}>();
const sessions = ref<{id: string; title: string}[]>([]);
const comments = shallowRef<readonly Comment[]>([]);
const pending = shallowRef<Delivery>();
const notes = ref<Record<string, string>>({});
const error = ref("");
const busy = ref(false);
const ready = ref(false);
const refresh = ref(0);
const sentTo = ref("");
const options = computed(() => {
    const items = sessions.value.map(s => ({value: s.id, label: s.title}));
    const target = client.target.value;
    if (target !== "new.view" && !items.some(s => s.value === target)) items.unshift({value: target, label: target});
    const otherDrafts = client.hasNativeComposer() ? [{value: "new.page", label: "编辑区的新对话草稿"}, {value: "new.desk", label: "书房的新对话草稿"}] : [];
    return [{value: "new.view", label: "新对话草稿"}, ...otherDrafts, ...items];
});
async function loadList() {
    try { sessions.value = await client.list(); }
    catch (cause) { error.value = String(cause); }
}
onMounted(loadList);
watch([client.target, refresh], ([id], _, cleanup) => {
    let active = true;
    let release: (() => void) | undefined;
    cleanup(() => { active = false; release?.(); });
    ready.value = false;
    comments.value = [];
    pending.value = undefined;
    error.value = "";
    if (!client.project) return;
    const failed = (cause: unknown) => { if (active) { error.value = String(cause); ready.value = false; } };
    void client.storage.watch(id, (items, batch) => {
        if (active) { comments.value = items; pending.value = batch; ready.value = true; }
    }, failed).then(stop => { if (active) release = stop; else stop(); }).catch(failed);
}, {immediate: true});
async function remove(item: Comment) {
    try { await client.storage.update(client.target.value, items => items.filter(c => c.id !== item.id)); }
    catch (cause) { error.value = String(cause); }
}
async function send() {
    if (busy.value || !ready.value || !comments.value.length) return;
    busy.value = true;
    error.value = "";
    const id = client.target.value;
    try {
        sentTo.value = await client.send(id, comments.value, notes.value[id] ?? "");
        delete notes.value[id];
        await loadList();
    } catch (cause) { error.value = String(cause); }
    finally { busy.value = false; }
}
async function recover(restore: boolean) {
    const batch = pending.value;
    if (!batch || busy.value) return;
    busy.value = true;
    error.value = "";
    try {
        if (batch.source === "move") await client.deliver(client.target.value, batch);
        else if (batch.source === "review") sentTo.value = await client.deliver(client.target.value, batch);
        else await client.storage.finish(client.target.value, batch.id, restore);
    } catch (cause) { error.value = String(cause); }
    finally { busy.value = false; }
}
async function openSent() {
    if (!(await client.focus(sentTo.value)).ok) error.value = "对话暂时打不开，请从会话列表重试。";
}
</script>

<template>
    <div class="review" data-review-plugin>
        <p v-if="!client.project">请先打开作品。</p>
        <template v-else>
            <Select aria-label="批注所属对话" :model-value="client.target.value" :options="options" :disabled="busy" @update:model-value="client.pickTarget" />
            <p v-if="error" role="alert">{{ error }} <Button size="sm" @click="refresh++; loadList()">重试</Button></p>
            <p v-else-if="!ready" role="status">正在读取批注…</p>
            <div v-if="pending && !busy" role="status">
                <p>正在确认上一批 {{ pending.comments.length }} 条批注</p>
                <blockquote>{{ pending.text }}</blockquote>
                <Button v-if="pending.source === 'move'" size="sm" @click="recover(false)">继续移入新对话</Button>
                <Button v-else-if="pending.source === 'review'" size="sm" @click="recover(false)">使用原消息重试</Button>
                <template v-else>
                    <p>请核对 Agent 对话中的消息。</p>
                    <Button size="sm" @click="recover(true)">确认未发出，放回草稿</Button>
                    <Button size="sm" @click="recover(false)">确认已收到</Button>
                </template>
            </div>
            <p v-if="ready && !pending && !comments.length">选中 Markdown 正文，点选区菜单的「为选区添加批注」。</p>
            <template v-if="ready && comments.length">
                <strong role="status">{{ comments.length }} 条批注</strong>
                <article v-for="item in comments" :key="item.id">
                    <small>{{ item.address }}</small>
                    <blockquote>{{ item.quote }}</blockquote>
                    <p>{{ item.body }}</p>
                    <Button size="sm" variant="subtle" :disabled="busy" @click="remove(item)">移除</Button>
                </article>
                <Textarea v-model="notes[client.target.value]" :disabled="busy" aria-label="补充要求" placeholder="补充要求（可选）" :rows="2" />
                <Button variant="primary" :loading="busy" :disabled="busy || !ready || !!pending" @click="send">发送给 Agent</Button>
            </template>
            <div v-if="sentTo" role="status">已发送 <Button size="sm" @click="openSent">打开对话</Button></div>
        </template>
    </div>
</template>

<style scoped>
.review { display: grid; gap: var(--space-3, 12px); min-width: 0; align-content: start; overflow-wrap: anywhere; }
article { padding-block: .5em; border-top: 1px solid var(--divider); }
p, blockquote { margin: .4em 0; white-space: pre-wrap; }
small, blockquote { color: var(--text-muted); }
blockquote { border-inline-start: 2px solid var(--divider); padding-inline-start: .65em; }
</style>

<style>
.comment-review-page { height: 100%; overflow: auto; padding: 1em; }
@media (max-width: 700px) {
    /* 0.19.2 的选区工具栏单行排布，末尾的插件按钮会落到屏幕外。 */
    [data-markdown-selection-menu]:has(.i-lucide-message-square-plus) { max-width: calc(100vw - 16px); flex-wrap: wrap; }
}
</style>
