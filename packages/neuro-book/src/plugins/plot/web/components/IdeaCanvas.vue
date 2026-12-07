<script setup lang="ts">
import {computed, nextTick, onMounted, onScopeDispose, shallowRef, useId, watch} from "vue";
import {Button, SegmentedControl, Select, Textarea} from "@notnotype/nb-ui/components";
import type {ContentMapNode, ContentMapTarget} from "../content-map";
import type {IdeaBoard, IdeaCard, IdeaLink} from "../idea-board";
import {usePlotText} from "../text";

const props = defineProps<{store: IdeaBoard; chapters: ReadonlyMap<string, ContentMapNode>}>();
const emit = defineEmits<{open: [target: ContentMapTarget]}>();
const text = usePlotText();
const {board, status, dirty, error, writable} = props.store;
const stage = shallowRef<HTMLElement | null>(null);
const marker = useId();
const width = 216, height = 140;
type Point = {x: number; y: number};
const view = shallowRef({x: 20, y: 20, zoom: 1});
const selected = shallowRef("");
const filter = shallowRef("");
const source = shallowRef("");
const confirming = shallowRef(false);
const active = computed(() => board.value.cards.find(card => card.id === selected.value));
const visible = computed(() => board.value.cards.filter(card => !filter.value || card.chapters.includes(filter.value)));
type Gesture = {kind: "move" | "pan" | "link"; id: string; pointer: number; start: Point; origin: Point; current: Point};
const gesture = shallowRef<Gesture | null>(null);
function position(card: IdeaCard): Point {
    const g = gesture.value;
    return g?.kind === "move" && g.id === card.id ? g.current : card;
}
const positions = computed(() => new Map(visible.value.map(card => [card.id, position(card)])));
// 两端都截在卡片外框，反向画线或上下移动后，箭头仍指向目标。
function border(a: Point, b: Point): Point {
    const dx = b.x - a.x, dy = b.y - a.y;
    const factor = 0.5 / (Math.max(Math.abs(dx) / width, Math.abs(dy) / height) || 1);
    return {x: a.x + width / 2 + dx * factor, y: a.y + height / 2 + dy * factor};
}
const edges = computed(() => board.value.links.flatMap(link => {
    const a = positions.value.get(link.from), b = positions.value.get(link.to);
    return a && b ? [{link, a: border(a, b), b: border(b, a)}] : [];
}));
const connections = computed(() => board.value.links.filter(l => l.from === selected.value || l.to === selected.value));
const linkKinds = computed(() => [{value: "related", label: text("ideas.related")}, {value: "causes", label: text("ideas.causes")}]);
const chapterOptions = computed(() => [...props.chapters].filter(([id]) => !active.value?.chapters.includes(id)).map(([value]) => ({value, label: chapterName(value)})));
function chapterName(id: string) {
    const n = props.chapters.get(id);
    return n ? text("map.chapter", {id: n.chapter ?? id, title: n.label}) : text("ideas.missing", {id});
}
function openChapter(id: string) {
    const target = props.chapters.get(id)?.target;
    if (target) emit("open", target);
}
function select(id: string) {
    selected.value = id;
    confirming.value = false;
}
function updateCard(id: string, change: Partial<Omit<IdeaCard, "id">>) {
    props.store.set({...board.value, cards: board.value.cards.map(c => c.id === id ? {...c, ...change} : c)}, change.text === undefined ? "immediate" : "after-input");
}
function world(client: Point): Point {
    const box = stage.value!.getBoundingClientRect();
    return {x: (client.x - box.left - view.value.x) / view.value.zoom, y: (client.y - box.top - view.value.y) / view.value.zoom};
}
function zoomBy(scale: number, anchor?: Point) {
    if (!stage.value) return;
    const v = view.value, next = Math.min(2, Math.max(0.08, v.zoom * scale));
    const x = anchor?.x ?? stage.value.clientWidth / 2, y = anchor?.y ?? stage.value.clientHeight / 2;
    view.value = {x: x - (x - v.x) * next / v.zoom, y: y - (y - v.y) * next / v.zoom, zoom: next};
}
function wheel(event: WheelEvent) {
    const el = stage.value;
    if (!el || (!event.ctrlKey && event.target instanceof HTMLTextAreaElement && event.target.scrollHeight > event.target.clientHeight)) return;
    event.preventDefault();
    const box = el.getBoundingClientRect();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
    zoomBy(Math.exp(-event.deltaY * units * 0.0015), {x: event.clientX - box.left - el.clientLeft, y: event.clientY - box.top - el.clientTop});
}
function fit() {
    if (!stage.value || !visible.value.length) { view.value = {x: 20, y: 20, zoom: 1}; return; }
    const cards = visible.value;
    const left = Math.min(...cards.map(c => c.x)), right = Math.max(...cards.map(c => c.x + width));
    const top = Math.min(...cards.map(c => c.y)), bottom = Math.max(...cards.map(c => c.y + height));
    const w = stage.value.clientWidth, h = stage.value.clientHeight;
    const zoom = Math.min(1, Math.max(1, w - 32) / (right - left), Math.max(1, h - 32) / (bottom - top));
    view.value = {x: (w - (right - left) * zoom) / 2 - left * zoom, y: (h - (bottom - top) * zoom) / 2 - top * zoom, zoom};
}
function showAll() { filter.value = ""; source.value = ""; fit(); }
async function add(point?: Point, chapter = filter.value) {
    if (!stage.value || !writable.value) return;
    let x = point?.x ?? (20 - view.value.x) / view.value.zoom;
    let y = point?.y ?? (20 - view.value.y) / view.value.zoom;
    if (!point) {
        while (visible.value.some(c => Math.abs(c.x - x) < width + 16 && Math.abs(c.y - y) < height + 16)) {
            x += width + 24;
        }
    }
    const id = crypto.randomUUID();
    props.store.set({...board.value, cards: [...board.value.cards, {id, x, y, text: "", chapters: chapter ? [chapter] : []}]});
    source.value = "";
    select(id);
    if (!point) {
        const v = view.value;
        view.value = {...v, x: Math.min(v.x, stage.value.clientWidth - 16 - (x + width) * v.zoom), y: Math.min(v.y, stage.value.clientHeight - 16 - (y + height) * v.zoom)};
    }
    await nextTick();
    stage.value?.querySelector<HTMLTextAreaElement>('[data-selected="true"] textarea')?.focus({preventScroll: true});
}
function fromChapter(id: string, create: boolean) {
    filter.value = id;
    select("");
    fit();
    if (create) void add(undefined, id);
}
defineExpose({fromChapter});
function visibilityChanged() {
    if (document.visibilityState === "hidden") void props.store.flushPending();
}
onMounted(() => {
    fit();
    document.addEventListener("visibilitychange", visibilityChanged);
});
onScopeDispose(() => {
    document.removeEventListener("visibilitychange", visibilityChanged);
    void props.store.flushPending();
});
watch(() => status.value === "loading", async (loading, previous) => {
    if (!loading && previous) { await nextTick(); fit(); }
});
function connect(from: string, to: string) {
    if (from !== to && !board.value.links.some(l => l.from === from && l.to === to)) {
        props.store.set({...board.value, links: [...board.value.links, {from, to, kind: "related"}]});
    }
    source.value = "";
    select(to);
}
function port(id: string) {
    if (source.value) connect(source.value, id);
    else { source.value = id; select(id); }
}
function begin(e: PointerEvent, kind: Gesture["kind"], card?: IdeaCard) {
    if (e.button !== 0 || gesture.value || (kind !== "pan" && !writable.value)) return;
    const start = {x: e.clientX, y: e.clientY};
    const origin = kind === "pan" ? view.value : card!;
    if (card) select(card.id);
    gesture.value = {kind, pointer: e.pointerId, id: card?.id ?? "", start, origin, current: origin};
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
    const g = gesture.value;
    if (!g || g.pointer !== e.pointerId) return;
    const scale = g.kind === "pan" ? 1 : view.value.zoom;
    const current = g.kind === "link" ? world({x: e.clientX, y: e.clientY}) : {x: g.origin.x + (e.clientX - g.start.x) / scale, y: g.origin.y + (e.clientY - g.start.y) / scale};
    gesture.value = {...g, current};
    if (g.kind === "pan") view.value = {...view.value, ...current};
}
function end(e: PointerEvent) {
    const g = gesture.value;
    if (!g || g.pointer !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) > 3;
    move(e);
    if (g.kind === "move" && moved) updateCard(g.id, gesture.value!.current);
    if (g.kind === "link" && moved) {
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-idea-card]");
        if (target && stage.value?.contains(target)) connect(g.id, target.dataset.ideaCard!);
    } else if (g.kind === "link") port(g.id);
    gesture.value = null;
}
function nudge(e: KeyboardEvent, card: IdeaCard) {
    const delta: Record<string, Point> = {ArrowLeft: {x: -10, y: 0}, ArrowRight: {x: 10, y: 0}, ArrowUp: {x: 0, y: -10}, ArrowDown: {x: 0, y: 10}};
    const d = delta[e.key];
    if (d) { e.preventDefault(); updateCard(card.id, {x: card.x + d.x, y: card.y + d.y}); }
}
function changeLink(link: IdeaLink, kind: unknown) {
    if (kind !== null && kind !== "related" && kind !== "causes") return;
    props.store.set({...board.value, links: board.value.links.flatMap(l => l !== link ? [l] : kind === null ? [] : [{...l, kind}])});
}
function removeCard(id: string) {
    props.store.set({cards: board.value.cards.filter(c => c.id !== id), links: board.value.links.filter(l => l.from !== id && l.to !== id)});
    select(""); source.value = "";
}
function cardName(id: string) { return board.value.cards.find(c => c.id === id)?.text.trim().slice(0, 44) || text("ideas.untitled"); }
</script>

<template>
    <section class="idea-canvas" :aria-label="text('ideas.title')" :data-idea-state="status">
        <div class="tools">
            <Button size="sm" :disabled="!writable" @click="add()">{{ text('ideas.add') }}</Button>
            <Button size="sm" variant="ghost" @click="showAll">{{ text('ideas.all') }}</Button>
            <div class="zoom">
                <Button size="sm" variant="ghost" :aria-label="text('ideas.out')" @click="zoomBy(1 / 1.25)">−</Button>
                <span class="scale">{{ Math.round(view.zoom * 100) }}%</span>
                <Button size="sm" variant="ghost" :aria-label="text('ideas.in')" @click="zoomBy(1.25)">＋</Button>
            </div>
            <span v-if="filter" class="scope">{{ chapterName(filter) }}</span>
            <span v-if="status === 'loading' || status === 'saving'" role="status">{{ text(status === 'loading' ? 'page.loading' : 'ideas.saving') }}</span>
        </div>
        <div v-if="status === 'error'" role="alert" class="tools">
            {{ text(dirty ? 'ideas.saveError' : 'ideas.readError', {reason: error}) }}
            <Button v-if="dirty && error !== 'conflict'" size="sm" @click="props.store.flush()">{{ text('page.retry') }}</Button>
            <Button size="sm" @click="props.store.load()">{{ text(dirty ? 'ideas.reload' : 'page.retry') }}</Button>
        </div>
        <div v-if="source" class="tools" role="status">{{ text('ideas.pick') }} <Button size="sm" variant="ghost" @click="source = ''">{{ text('ideas.cancel') }}</Button></div>
        <div ref="stage" class="stage" data-idea-stage tabindex="0" :aria-label="text('ideas.title')"
            :style="{backgroundSize: `${16 * view.zoom}px ${16 * view.zoom}px`, backgroundPosition: `${view.x}px ${view.y}px`}" @wheel="wheel"
            @keydown.esc="source = ''" @pointerdown="begin($event, 'pan')" @pointermove="move" @pointerup="end" @pointercancel="gesture = null" @lostpointercapture="gesture = null"
            @dblclick="add(world({x: $event.clientX, y: $event.clientY}))">
            <p v-if="!visible.length && writable" class="hint">{{ text('ideas.empty') }}</p>
            <div class="world" :style="{transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')'}">
                <svg class="wires" aria-hidden="true">
                    <defs><marker :id="marker" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10Z" fill="context-stroke" /></marker></defs>
                    <line v-for="{link, a, b} in edges" :key="JSON.stringify([link.from, link.to])" :data-idea-link="link.kind" :class="{cause: link.kind === 'causes'}"
                        :x1="a.x" :y1="a.y" :x2="b.x" :y2="b.y" :marker-end="'url(#' + marker + ')'" />
                    <line v-if="gesture?.kind === 'link'" class="preview" :x1="gesture.origin.x + width / 2" :y1="gesture.origin.y + height / 2" :x2="gesture.current.x" :y2="gesture.current.y" />
                </svg>
                <article v-for="card in visible" :key="card.id" :data-idea-card="card.id" :data-selected="selected === card.id" class="card"
                    :style="{left: position(card).x + 'px', top: position(card).y + 'px', width: width + 'px', height: height + 'px'}"
                    @dblclick.stop @pointerdown.stop="select(card.id)" @focusin="select(card.id)">
                    <div class="card-head">
                        <Button size="sm" variant="ghost" class="handle" :title="text('ideas.move')" :aria-label="text('ideas.move')" @keydown="nudge($event, card)" @pointerdown.stop="begin($event, 'move', card)"><span class="i-lucide-grip-horizontal" aria-hidden="true" /></Button>
                        <Button size="sm" variant="ghost" :disabled="!writable" :aria-label="text('ideas.link')" :aria-pressed="source === card.id" :title="text('ideas.link')" @pointerdown.stop="begin($event, 'link', card)" @click="($event.detail === 0) && port(card.id)"><span class="i-lucide-link" aria-hidden="true" /></Button>
                    </div>
                    <Textarea variant="bare" :rows="2" :model-value="card.text" :readonly="!writable" :aria-label="text('ideas.body')" :placeholder="text('ideas.placeholder')" @update:model-value="updateCard(card.id, {text: $event})" />
                    <div v-if="card.chapters.length" class="refs"><Button v-for="id in card.chapters" :key="id" size="sm" variant="ghost" :disabled="!props.chapters.get(id)?.target" @click="openChapter(id)">{{ chapterName(id) }}</Button></div>
                </article>
            </div>
        </div>
        <div v-if="active" class="inspector" data-idea-inspector>
            <div class="tools">
                <Select v-if="chapterOptions.length" size="sm" class="chapter-select" model-value="" :aria-label="text('ideas.attach')" :placeholder="text('ideas.attach')" :options="chapterOptions" :disabled="!writable" @update:model-value="id => active && id && updateCard(active.id, {chapters: [...active.chapters, id]})" />
                <Button v-for="id in active.chapters" :key="id" size="sm" variant="ghost" :disabled="!writable" :aria-label="text('ideas.detach', {name: chapterName(id)})" @click="updateCard(active.id, {chapters: active.chapters.filter(c => c !== id)})">{{ chapterName(id) }} ×</Button>
                <Button size="sm" variant="ghost" :disabled="!writable" @click="confirming ? removeCard(active.id) : confirming = true">{{ text(confirming ? 'ideas.confirmDelete' : 'ideas.delete') }}</Button>
                <Button v-if="confirming" size="sm" variant="ghost" @click="confirming = false">{{ text('ideas.cancel') }}</Button>
            </div>
            <div v-for="l in connections" :key="JSON.stringify([l.from, l.to])" class="tools edge-row">
                <span>{{ cardName(l.from) }} → {{ cardName(l.to) }}</span>
                <SegmentedControl size="sm" :disabled="!writable" :aria-label="text('ideas.toggle')" :options="linkKinds" :model-value="l.kind" @update:model-value="kind => changeLink(l, kind)" />
                <Button size="sm" variant="ghost" :disabled="!writable" @click="changeLink(l, null)">{{ text('ideas.unlink') }}</Button>
            </div>
        </div>
    </section>
</template>

<style scoped>
.idea-canvas { min-width: 0; color: var(--text-main); font-size: var(--text-sm); }
.tools, .card-head, .refs { display: flex; align-items: center; gap: 4px; }
.tools { flex-wrap: wrap; margin: 6px 0; }
.zoom { display: inline-flex; align-items: center; }
.scale, .scope { color: var(--text-secondary); font-size: var(--text-xs); padding: 0 4px; }
.scale { font-variant-numeric: tabular-nums; }
.stage { position: relative; overflow: hidden; isolation: isolate; height: clamp(280px, 55vh, 600px); border: 1px solid var(--divider); border-radius: var(--radius-control); touch-action: none; background-image: radial-gradient(var(--divider) 1px, transparent 1px); background-size: 16px 16px; cursor: grab; }
.world { position: absolute; inset: 0 auto auto 0; transform-origin: 0 0; }
.hint { position: absolute; top: 44%; width: 100%; text-align: center; pointer-events: none; color: var(--text-muted); }
.wires { position: absolute; width: 1px; height: 1px; overflow: visible; pointer-events: none; }
.wires line { stroke: var(--text-secondary); stroke-width: 2; stroke-dasharray: 5 3; }
.wires .cause { stroke: var(--accent-main); stroke-dasharray: none; }
.card { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; gap: 4px; padding: 6px 10px; overflow: hidden; border: 1px solid var(--divider); border-radius: var(--radius-control); background: var(--panel-surface); cursor: auto; }
.card[data-selected=true] { outline: 2px solid var(--accent-main); z-index: 1; }
.card-head { justify-content: space-between; }
.handle { flex: 1; cursor: grab; }
.card :deep(textarea) { flex: 1; min-height: 0; width: 100%; resize: none; }
.refs { overflow: auto; flex-shrink: 0; }
.refs button { flex-shrink: 0; }
.inspector { padding: 6px 0; }
.chapter-select { max-width: 17rem; }
.edge-row span { overflow-wrap: anywhere; }
</style>
