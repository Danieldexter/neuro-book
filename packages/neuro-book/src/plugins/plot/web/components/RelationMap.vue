<script setup lang="ts">
import {computed, nextTick, shallowRef, watch} from "vue";
import {Button, Input, SearchSelect, Select, Textarea} from "@notnotype/nb-ui/components";
import type {CanonReads} from "nbook/plugins/canon/shared/reads";
import type {MapEntity} from "../../core/author/relation-map";
import type {PlotAuthorClient} from "../author";
import type {ContentMapNode, ContentMapTarget} from "../content-map";
import {createRelationDrafts} from "../relation-drafts";
import type {DraftRoot, RelationDrafts} from "../relation-drafts";
import {useRelationRows} from "../relation-rows";
import {usePlotText} from "../text";
import RelationBranch from "./RelationBranch.vue";

const props = defineProps<{reads: CanonReads; client: PlotAuthorClient; chapters: ReadonlyMap<string, ContentMapNode>; getDrafts?: (create: typeof createRelationDrafts) => RelationDrafts}>();
const emit = defineEmits<{open: [target: ContentMapTarget]}>();
const text = usePlotText();
const drafts = props.getDrafts?.(createRelationDrafts);
const writable = computed(() => drafts?.status.value === "ready" || drafts?.status.value === "saving");
const selected = shallowRef<MapEntity | null>(null);
const owner = shallowRef<MapEntity | null>(null);
const form = shallowRef<"root" | "note" | "edge" | null>(null);
const editing = shallowRef("");
const confirmRemove = shallowRef(false);
const value = shallowRef("");
const kind = shallowRef<"person" | "line">("person");
const target = shallowRef<DraftRoot | null>(null);
const inputArea = shallowRef<HTMLElement | null>(null);
const query = shallowRef(""), targetQuery = shallowRef("");
const roots = useRelationRows(props.reads, props.client, () => ({query: query.value}));
const targets = useRelationRows(props.reads, props.client, () => form.value === "edge" ? {query: targetQuery.value} : null);
function choices(list: typeof roots, filter: string): DraftRoot[] {
    const local = drafts?.board.value.roots.filter(n => n.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())) ?? [];
    const recorded = (list.state.value?.items ?? []).flatMap(({node}) => {
        const k = node.kind;
        return k === "person" || k === "line" || k === "organization" ? [{...node, kind: k}] : [];
    });
    return [...local, ...recorded];
}
const available = computed(() => choices(roots, query.value));
const possible = computed(() => choices(targets, targetQuery.value).filter(n => n.id !== owner.value?.id));
const options = (nodes: DraftRoot[]) => nodes.map(n => ({value: n.id, label: n.name, description: text(`relations.${n.kind}`)}));
watch(available, nodes => {
    if (!selected.value && !query.value && nodes.length) selected.value = nodes.find(n => n.kind === "person") ?? nodes[0];
}, {immediate: true});
function choose(id: string) {
    const root = available.value.find(n => n.id === id);
    if (root) { selected.value = root; form.value = null; }
}
function edit(node: MapEntity | null, type: "root" | "edge" | "note", id = "", initial = "") {
    owner.value = node;
    form.value = type;
    editing.value = id;
    confirmRemove.value = false;
    value.value = initial;
    target.value = null;
    targetQuery.value = "";
    nextTick(() => inputArea.value?.querySelector<HTMLElement>("input,textarea")?.focus());
}
function extend(node: MapEntity) {
    edit(node, node.kind === "person" || node.kind === "line" || node.kind === "organization" ? "edge" : "note");
}
function revise(id: string) {
    const data = drafts?.board.value;
    const edge = data?.edges.find(e => e.id === id);
    if (edge) { edit(edge.from, "edge", id, edge.label); target.value = edge.to; return; }
    const note = data?.notes.find(n => n.id === id);
    if (note) edit(null, "note", id, note.text);
}
function editRoot() {
    const node = drafts?.board.value.roots.find(n => n.id === selected.value?.id);
    if (!node || node.kind === "organization") return;
    edit(null, "root", node.id, node.name);
    kind.value = node.kind;
}
function submit() {
    const name = value.value.trim();
    if (!name || !drafts || !writable.value) return;
    const board = drafts.board.value, id = editing.value || "local:" + crypto.randomUUID();
    if (form.value === "root") {
        const node = {id, name, kind: kind.value};
        drafts.set(editing.value ? {...board, roots: board.roots.map(n => n.id === id ? node : n), edges: board.edges.map(edge => ({
            ...edge, from: edge.from.id === id ? node : edge.from, to: edge.to.id === id ? node : edge.to,
        }))} : {...board, roots: [...board.roots, node]});
        selected.value = node;
        query.value = "";
    } else if (form.value === "note") {
        if (editing.value) drafts.set({...board, notes: board.notes.map(n => n.id === id ? {...n, text: name} : n)});
        else if (owner.value) drafts.set({...board, notes: [...board.notes, {owner: owner.value.id, text: name, id}]});
    } else if (form.value === "edge" && owner.value && target.value) {
        const {kind: k, id: fromId, name: fromName} = owner.value;
        if (k !== "person" && k !== "organization" && k !== "line") return;
        const edge = {id, from: {kind: k, id: fromId, name: fromName} as DraftRoot, to: target.value, label: name};
        drafts.set({...board, edges: editing.value ? board.edges.map(e => e.id === id ? edge : e) : [...board.edges, edge]});
    }
    form.value = null;
}
function remove() {
    if (!drafts || !writable.value || !editing.value) return;
    const b = drafts.board.value;
    const id = editing.value;
    if (form.value === "root") {
        if (!confirmRemove.value) { confirmRemove.value = true; return; }
        selected.value = null;
        drafts.set({roots: b.roots.filter(n => n.id !== id), edges: b.edges.filter(e => e.from.id !== id && e.to.id !== id), notes: b.notes.filter(n => n.owner !== id)});
        query.value = "";
    } else drafts.set({...b, edges: b.edges.filter(e => e.id !== id), notes: b.notes.filter(n => n.id !== id)});
    form.value = null;
}
</script>
<template>
    <section class="relation-map" data-relation-map>
        <div class="tools">
            <SearchSelect size="sm" class="picker" :aria-label="text('relations.start')" :placeholder="text('relations.start')" :model-value="selected?.id ?? ''" :selected-label="selected?.name" :filter="false" :options="options(available)" @search="query = $event" @update:model-value="choose" />
            <Button v-if="roots.state.value?.more" variant="ghost" size="sm" @click="roots.more()">{{ text('page.moreUnknown') }}</Button>
            <Button v-if="drafts" size="sm" :disabled="!writable" @click="edit(null, 'root')">{{ text('relations.newRoot') }}</Button>
            <Button v-if="selected?.id.startsWith('local:')" size="sm" variant="ghost" :disabled="!writable" @click="editRoot">{{ text('relations.editRoot') }}</Button>
        </div>
        <p v-if="roots.state.value?.error" role="alert">{{ text('relations.failed') }} <Button size="sm" @click="reads.retry()">{{ text('page.retry') }}</Button></p>
        <p v-else-if="roots.state.value?.loading && !selected" role="status">{{ text('page.loading') }}</p>
        <p v-else-if="!selected" role="status">{{ text('relations.empty') }}</p>
        <p v-if="drafts?.status.value === 'saving'" role="status">{{ text('ideas.saving') }}</p>
        <div v-if="drafts?.status.value === 'error'" role="alert">
            {{ text(drafts.dirty.value ? 'ideas.saveError' : 'ideas.readError', {reason: drafts.error.value}) }}
            <Button v-if="drafts.dirty.value && drafts.error.value !== 'conflict'" size="sm" @click="drafts.flush()">{{ text('page.retry') }}</Button>
            <Button size="sm" @click="drafts.load()">{{ text(drafts.dirty.value ? 'ideas.reload' : 'page.retry') }}</Button>
        </div>
        <form v-if="form" ref="inputArea" class="draft-form" @submit.prevent="submit">
            <strong>{{ owner ? owner.name : text(form === 'root' ? (editing ? 'relations.editRoot' : 'relations.newRoot') : 'relations.note') }}</strong>
            <template v-if="form === 'root'">
                <Select size="sm" v-model="kind" :aria-label="text('relations.kind')" :options="[{value:'person',label:text('relations.person')},{value:'line',label:text('relations.line')}]" />
                <Input v-model="value" :aria-label="text('relations.name')" :placeholder="text('relations.name')" />
            </template>
            <template v-else>
                <div v-if="!editing && owner && ['person','line','organization'].includes(owner.kind)" class="tools">
                    <Button size="sm" type="button" :aria-pressed="form === 'edge'" @click="edit(owner, 'edge')">{{ text('relations.newEdge') }}</Button>
                    <Button size="sm" type="button" :aria-pressed="form === 'note'" @click="edit(owner, 'note')">{{ text('relations.newNote') }}</Button>
                </div>
                <template v-if="form === 'edge'">
                    <SearchSelect size="sm" :aria-label="text('relations.target')" :placeholder="text('relations.target')" :model-value="target?.id ?? ''" :selected-label="target?.name" :filter="false" :options="options(possible)" @search="targetQuery = $event" @update:model-value="id => target = possible.find(n => n.id === id) ?? null" />
                    <Button v-if="targets.state.value?.more" type="button" size="sm" @click="targets.more()">{{ text('page.moreUnknown') }}</Button>
                    <p v-if="targets.state.value?.error" role="alert">{{ text('relations.failed') }} <Button type="button" size="sm" @click="reads.retry()">{{ text('page.retry') }}</Button></p>
                    <Input v-model="value" :aria-label="text('relations.relation')" :placeholder="text('relations.example')" />
                </template>
                <Textarea v-else v-model="value" :rows="2" :aria-label="text('relations.note')" :placeholder="text('ideas.placeholder')" />
            </template>
            <div class="tools"><Button type="submit" size="sm" :disabled="!writable || !value.trim() || (form === 'edge' && !target)">{{ text('relations.save') }}</Button>
                <Button type="button" size="sm" variant="ghost" @click="form = null">{{ text('ideas.cancel') }}</Button>
                <Button v-if="editing" type="button" size="sm" variant="ghost" :disabled="!writable" @click="remove">{{ text(confirmRemove ? 'relations.removeRoot' : 'relations.remove') }}</Button>
            </div>
        </form>
        <div v-if="selected" class="tree" tabindex="0" :aria-label="text('relations.title')">
            <RelationBranch :key="selected.id" :node="selected" :path="[]" :chapters="chapters" :reads="reads" :client="client" :drafts="drafts" @open="emit('open', $event)" @edit="extend" @revise="revise" />
        </div>
    </section>
</template>
<style scoped>
.relation-map { container:relation / inline-size; min-width:0; font-size:var(--text-sm); }
.tools { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
.picker { flex:1 1 12rem; max-width:24rem; }
.tree { max-width:100%; max-height:64vh; overflow:auto; margin-top:12px; padding:16px 10px; border:1px solid var(--divider); border-radius:var(--radius-control); }
.draft-form { display:grid; max-width:30rem; gap:8px; padding:12px; margin-top:10px; border:1px solid var(--divider); border-radius:var(--radius-control); }
</style>
