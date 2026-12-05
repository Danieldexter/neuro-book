<script setup lang="ts">
import {computed, onMounted, onScopeDispose, shallowRef, watch} from "vue";
import {Button, SegmentedControl} from "@notnotype/nb-ui/components";
import type {CanonReads} from "nbook/plugins/canon/shared/reads";
import type {MapEntity} from "../../core/author/relation-map";
import type {AuthorOutputs, PlotAuthorClient} from "../author";
import type {ContentMapNode, ContentMapTarget} from "../content-map";
import type {IdeaBoard} from "../idea-board";
import type {RelationDrafts} from "../relation-drafts";
import {canCompare, relationNetwork} from "../relation-network";
import type {NetworkEdge} from "../relation-network";
import {usePlotText} from "../text";

const props = defineProps<{active: boolean; reads: CanonReads; client: PlotAuthorClient; chapters: ReadonlyMap<string, ContentMapNode>; ideas?: IdeaBoard; drafts?: RelationDrafts; roots: MapEntity[]; focus: MapEntity | null; writable: boolean}>();
const emit = defineEmits<{focus: [node: MapEntity]; compare: [node: MapEntity]; connect: [from: MapEntity, to: MapEntity]; revise: [id: string]; open: [target: ContentMapTarget]}>();
const text = usePlotText();
const pages = props.reads.useExternalList<{}, AuthorOutputs["relationGraph"]>("relationGraph", () => ({}), (_, cursor, limit) => props.client.call("relationGraph", {cursor, limit}), 200);
watch(pages.state, state => {
    if (state?.more && !state.stale && !state.error) pages.more();
}, {immediate:true, flush:"post"});
const graph = computed(() => relationNetwork(pages.state.value?.items ?? [], props.chapters.keys(), props.drafts?.board.value, props.ideas?.board.value));
const scope = shallowRef("all");
const roots = computed(() => new Set(props.roots.map(n => n.id)));
const scopeIds = computed(() => {
    if (scope.value === "all") return new Set(graph.value.nodes.keys());
    const ids = new Set(roots.value);
    for (const e of graph.value.edges) {
        if (roots.value.has(e.from)) ids.add(e.to);
        if (roots.value.has(e.to)) ids.add(e.from);
    }
    return ids;
});
const selected = computed(() => props.focus && graph.value.nodes.get(props.focus.id));
const incident = computed(() => graph.value.edges.filter(e => e.from === selected.value?.id || e.to === selected.value?.id));
const neighbours = computed(() => new Set(incident.value.flatMap(e => [e.from, e.to])));
const degree = computed(() => {
    const counts = new Map<string, number>();
    for (const e of graph.value.edges) for (const id of [e.from, e.to]) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
});
function title(node: MapEntity) {
    return node.kind === "chapter" ? text("map.chapter", {id: props.chapters.get(node.name)?.chapter ?? node.name, title: props.chapters.get(node.name)?.label ?? ""}) : node.name || text("ideas.untitled");
}
function relation(e: NetworkEdge) {
    if (e.label) return e.label;
    if (e.via === "idea") return text("relations.note");
    if (e.via === "causes" || e.via === "related") return text(`ideas.${e.via}`);
    return text(`relations.edge.${e.via}`);
}
type Point = {x: number; y: number};
const points = shallowRef(new Map<string, Point>());
const busy = shallowRef(false), layoutError = shallowRef(false), retry = shallowRef(0);
watch([graph, retry], ([data], _, clean) => {
    if (!pages.state.value || pages.state.value.loading || pages.state.value.more || pages.state.value.error) return;
    layoutError.value = false;
    if (!data.nodes.size) { points.value = new Map(); busy.value = false; return; }
    busy.value = true;
    const worker = new Worker(new URL("../relation-layout.worker.ts", import.meta.url), {type:"module"});
    clean(() => worker.terminate());
    worker.onerror = () => { busy.value = false; layoutError.value = true; worker.terminate(); };
    worker.onmessage = ({data: result}: MessageEvent<(Point & {id:string})[]>) => {
        points.value = new Map(result.map(p => [p.id, p]));
        busy.value = false;
        worker.terminate();
    };
    worker.postMessage({ids: [...data.nodes.keys()], pairs: data.edges.map(e => [e.from, e.to])});
}, {immediate:true});
const dots = computed(() => Array.from(scopeIds.value).flatMap(id => {
    const p = points.value.get(id), node = graph.value.nodes.get(id);
    return p && node ? [{node, ...p, radius: Math.min(10, 3 + Math.sqrt(degree.value.get(id) ?? 0))}] : [];
}));
const strokes = computed(() => {
    const rest: string[] = [], highlighted: string[] = [];
    for (const e of graph.value.edges) {
        if (!scopeIds.value.has(e.from) || !scopeIds.value.has(e.to)) continue;
        const a = points.value.get(e.from), b = points.value.get(e.to);
        if (!a || !b) continue;
        const batch = e.from === selected.value?.id || e.to === selected.value?.id ? highlighted : rest;
        batch.push(`M${a.x},${a.y}L${b.x},${b.y}`);
        if (batch === highlighted) {
            const length = Math.hypot(b.x-a.x, b.y-a.y);
            if (!length) continue;
            const dx = (b.x-a.x)/length, dy = (b.y-a.y)/length;
            const inset = Math.min(10, 3 + Math.sqrt(degree.value.get(e.to) ?? 0)) + 1;
            const x = b.x-dx*inset, y = b.y-dy*inset;
            highlighted.push(`M${x-5*dx+2*dy},${y-5*dy-2*dx}L${x},${y}l${-5*dx-2*dy},${-5*dy+2*dx}`);
        }
    }
    return {rest:rest.join(" "), highlighted:highlighted.join(" ")};
});
const surface = shallowRef<SVGSVGElement | null>(null);
const center = shallowRef<Point>({x:0,y:0}), zoom = shallowRef(1);
const size = shallowRef({width:640,height:400});
function fit() {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const p of dots.value) {
        left = Math.min(left,p.x); right = Math.max(right,p.x); top = Math.min(top,p.y); bottom = Math.max(bottom,p.y);
    }
    if (!Number.isFinite(left)) return;
    center.value = {x:(left+right)/2,y:(top+bottom)/2};
    zoom.value = Math.min(2.5, size.value.width / (right-left+80), size.value.height / (bottom-top+64));
}
watch([points, scopeIds], fit);
let observer: ResizeObserver | undefined;
onMounted(() => {
    observer = new ResizeObserver(([entry]) => {
        const {width,height} = entry.contentRect;
        if (!width || !height || (width === size.value.width && height === size.value.height)) return;
        size.value = {width,height}; fit();
    });
    if (surface.value) observer.observe(surface.value);
});
onScopeDispose(() => observer?.disconnect());
function zoomBy(factor: number, at?: Point) {
    const old = zoom.value, next = Math.max(0.02, Math.min(12, old * factor));
    if (at) center.value = {x:center.value.x+at.x*(1/old-1/next),y:center.value.y+at.y*(1/old-1/next)};
    zoom.value = next;
}
function wheel(e: WheelEvent) {
    const r = surface.value!.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.15 : 1/1.15, {x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2});
}
const linking = shallowRef(false), source = shallowRef<MapEntity | null>(null), pointer = shallowRef<Point | null>(null);
function stopLink() { linking.value = false; source.value = null; pointer.value = null; }
watch(() => props.active, active => {
    stopLink();
    if (active && selected.value && !scopeIds.value.has(selected.value.id)) scope.value = "all";
});
function pick(n: MapEntity) {
    if (linking.value) {
        if (!source.value) source.value = n;
        else if (source.value.id !== n.id) { emit("connect", source.value, n); stopLink(); }
    } else emit("focus", n);
}
let drag: {client: Point; center: Point; from?: string} | undefined;
const dragSource = shallowRef("");
const dotAt = (el: Element | null) => el?.closest("[data-dot]")?.getAttribute("data-dot") ?? undefined;
function down(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return;
    const id = dotAt(e.target as Element);
    if (id && !linking.value) return;
    drag = {client:{x:e.clientX,y:e.clientY},center:center.value,from:id};
    dragSource.value = id ?? "";
    surface.value?.setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
    if (!drag) return;
    if (drag.from) {
        const r = surface.value!.getBoundingClientRect();
        pointer.value = {x:center.value.x+(e.clientX-r.left-r.width/2)/zoom.value,y:center.value.y+(e.clientY-r.top-r.height/2)/zoom.value};
    } else center.value = {x:drag.center.x-(e.clientX-drag.client.x)/zoom.value,y:drag.center.y-(e.clientY-drag.client.y)/zoom.value};
}
const startPoint = computed(() => points.value.get(dragSource.value || source.value?.id || ""));
function end(e: PointerEvent) {
    const from = drag?.from;
    drag = undefined; pointer.value = null; dragSource.value = "";
    if (!from) return;
    const to = dotAt(document.elementFromPoint(e.clientX,e.clientY));
    if (!to) return;
    if (from !== to) source.value = graph.value.nodes.get(from) ?? null;
    const n = graph.value.nodes.get(to);
    if (n) pick(n);
}
function adjacent(e: NetworkEdge) { return graph.value.nodes.get(e.from === selected.value?.id ? e.to : e.from)!; }
function inspect(node: MapEntity) {
    if (!scopeIds.value.has(node.id)) scope.value = "all";
    emit("focus", node);
}
const openTarget = computed<ContentMapTarget | undefined>(() => {
    const n = selected.value;
    if (n?.kind === "chapter") return props.chapters.get(n.name)?.target;
    if (n?.kind === "event" || n?.kind === "plan") return {kind:"change",id:n.id};
});
</script>
<template>
    <section class="network" data-relation-network>
        <div class="bar">
            <SegmentedControl size="sm" v-model="scope" :aria-label="text('network.scope')" :options="[{value:'all',label:text('network.all')},{value:'roots',label:text('network.near')}]" />
            <div class="controls">
                <Button size="sm" variant="ghost" :aria-label="text('ideas.out')" @click="zoomBy(1/1.3)">−</Button>
                <Button size="sm" variant="ghost" :aria-label="text('ideas.in')" @click="zoomBy(1.3)">＋</Button>
                <Button size="sm" variant="ghost" @click="fit">{{ text('ideas.all') }}</Button>
                <Button size="sm" :disabled="!writable" :aria-pressed="linking" @click="linking ? stopLink() : linking = true">{{ text('network.link') }}</Button>
            </div>
        </div>
        <p v-if="pages.state.value?.error || layoutError" role="alert">{{ text('relations.failed') }} <Button size="sm" @click="layoutError ? retry++ : reads.retry()">{{ text('page.retry') }}</Button></p>
        <p v-else-if="!pages.state.value || pages.state.value.loading || pages.state.value.more || busy" role="status">{{ text('page.loading') }}</p>
        <p v-else-if="!dots.length" role="status">{{ text('relations.noBranches') }}</p>
        <p v-if="ideas?.status.value === 'error'" role="alert">{{ text('ideas.readError', {reason:ideas.error.value}) }} <Button size="sm" @click="ideas.load()">{{ text(ideas.dirty.value ? 'ideas.reload' : 'page.retry') }}</Button></p>
        <p v-if="linking" role="status">{{ source ? text('network.pickTarget', {name:title(source)}) : text('network.pickPair') }}</p>
        <svg ref="surface" class="surface" :aria-label="text('network.title')" @wheel.prevent="wheel" @pointerdown="down" @pointermove="move" @pointerup="end" @pointercancel="drag = undefined; pointer = null" @keydown.esc="stopLink">
            <g :transform="`translate(${size.width/2} ${size.height/2}) scale(${zoom}) translate(${-center.x} ${-center.y})`">
                <path class="lines" :d="strokes.rest" /><path class="lit" :d="strokes.highlighted" />
                <line v-if="pointer && startPoint" class="lit" :x1="startPoint.x" :y1="startPoint.y" :x2="pointer.x" :y2="pointer.y" />
                <g v-for="p in dots" :key="p.node.id" :data-dot="p.node.id" :transform="`translate(${p.x} ${p.y})`" role="button" tabindex="0" :aria-label="title(p.node)" :aria-pressed="selected?.id === p.node.id" :class="{pinned:roots.has(p.node.id),chosen:selected?.id === p.node.id || source?.id === p.node.id, neighbour:neighbours.has(p.node.id)}" @click="!linking && emit('focus',p.node)" @keydown.enter.prevent="pick(p.node)" @keydown.space.prevent="pick(p.node)">
                    <title>{{ title(p.node) }}</title><circle class="hit" :r="p.radius+3"/><circle class="dot" :r="p.radius" />
                    <text v-if="selected?.id === p.node.id || (roots.has(p.node.id) && zoom > 0.55) || (neighbours.has(p.node.id) && zoom > 1.3)" :x="p.radius+3" y="3">{{ title(p.node).slice(0,18) }}</text>
                </g>
            </g>
        </svg>
        <div v-if="selected" class="details">
            <div class="bar"><strong>{{ title(selected) }}</strong><span>{{ text(`relations.${selected.kind}`) }}</span>
                <Button v-if="canCompare(selected) && !roots.has(selected.id)" size="sm" @click="emit('compare',selected)">{{ text('network.pin') }}</Button>
                <Button v-if="openTarget" size="sm" @click="emit('open',openTarget)">{{ text('network.open') }}</Button>
            </div>
            <ul><li v-for="(e,i) in incident" :key="e.draftId ?? i"><span>{{ e.from === selected.id ? '→' : '←' }} {{ relation(e) }}</span> <Button size="sm" variant="ghost" @click="inspect(adjacent(e))">{{ title(adjacent(e)) }}</Button><Button v-if="e.draftId" size="sm" variant="ghost" @click="emit('revise',e.draftId)">{{ text('relations.editDraft') }}</Button></li></ul>
        </div>
    </section>
</template>
<style scoped>
.network { margin-top:12px; border:1px solid var(--divider); border-radius:var(--radius-control); overflow:hidden; }
.bar,.controls { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
.bar { padding:8px 10px; justify-content:space-between; }
.surface { width:100%; height:clamp(17rem,47vh,36rem); display:block; touch-action:none; cursor:grab; background:var(--panel-surface); }
.surface:active { cursor:grabbing; }
.lines,.lit { fill:none; stroke:var(--text-muted); opacity:.45; stroke-width:1; vector-effect:non-scaling-stroke; pointer-events:none; }
.lit { stroke:var(--accent-main); opacity:.95; stroke-width:1.5; }
[data-dot] { cursor:pointer; }
.hit { fill:transparent; }
.dot { fill:var(--text-secondary); }
.neighbour .dot,.pinned .dot { fill:var(--accent-main); }
.pinned .dot { stroke:var(--accent-text); stroke-width:1; }
.chosen .dot,[data-dot]:focus-visible .dot { stroke:var(--text-primary); stroke-width:2.5; }
text { fill:var(--text-primary); font-size:9px; pointer-events:none; paint-order:stroke; stroke:var(--panel-surface); stroke-width:3px; }
.details { border-top:1px solid var(--divider); }
.details .bar { justify-content:flex-start; overflow-wrap:anywhere; }
.details span { color:var(--text-secondary); }
.details ul { max-height:12rem; overflow:auto; padding:0 10px; }
.details li { display:flex; align-items:center; gap:4px; flex-wrap:wrap; }
.network p { padding:4px 10px; }
</style>
