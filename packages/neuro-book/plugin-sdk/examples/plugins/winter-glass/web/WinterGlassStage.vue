<script setup lang="ts">
/**
 * 冬夜极光玻璃动态舞台（同名 .md）：仅在本皮肤激活或预览时由工作台挂载。
 * - 背景层（`z-index: -1`，位于 `.nb-workbench-page` 隔离层叠上下文内）：收敛扩散后的冬夜极光灯火散景 + 背景飘雪画布，
 *   落在毛玻璃卡片背后被真实模糊与折射。
 * - 前景层（`<Teleport to="body">`，层级取 `context.zIndex.foreground`，严格 `pointer-events: none` 与 `aria-hidden="true"`）：
 *   1D 高度场卡片顶沿积雪（冷蓝 AO 接触投影 + 圆角收薄 + `#CBD5E1` 立体底边）、边沿滑落雪团、被动 `pointermove` 鼠标扫雪雪粉，
 *   以及输入框打字时的极轻冰晶微闪。
 */

import {onBeforeUnmount, onMounted, ref, watch} from "vue";

import type {ThemeStageContext, ThemeStageRect} from "@notnotype/nb-plugin-sdk/workbench";

import type {SnowMode, SnowRate} from "../shared/contracts";
import {BIN_WIDTH, cornerFactor, glassEdgeOffsetY, SnowWorld} from "./snow-physics";
import type {SnowFlake, SnowLedgeState} from "./snow-physics";

defineOptions({name: "WinterGlassStage"});

const props = defineProps<{
    readonly context: ThemeStageContext;
    readonly snowMode: SnowMode;
    readonly snowRate: SnowRate;
    /** 每次递增触发一键抖落全部卡片积雪。 */
    readonly shakeSeq: number;
}>();

const bgCanvas = ref<HTMLCanvasElement | null>(null);
const fgCanvas = ref<HTMLCanvasElement | null>(null);
const reducedMotion = ref(false);
const highContrast = ref(false);

const world = new SnowWorld();
const pointer = {x: -999, y: -999, vx: 0, vy: 0, active: false};

let rafId: number | null = null;
let lastTime = 0;
let lastLedgeSync = 0;
let readingZones: ReadonlyArray<ThemeStageRect> = [];
let mounted = false;

function shouldAnimate(): boolean {
    return mounted && !document.hidden && !reducedMotion.value && !highContrast.value && props.snowMode !== "off";
}

function clearCanvas(canvas: HTMLCanvasElement | null): void {
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx !== null) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function resizeCanvases(): void {
    const viewW = Math.max(320, window.innerWidth);
    const viewH = Math.max(240, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    world.resize(viewW, viewH);
    for (const canvas of [bgCanvas.value, fgCanvas.value]) {
        if (canvas === null) continue;
        canvas.width = Math.round(viewW * dpr);
        canvas.height = Math.round(viewH * dpr);
        const ctx = canvas.getContext("2d");
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (props.snowMode === "snow-ledge") {
        world.syncLedges(props.context.readLedges(), world.ledges.size === 0);
    }
    readingZones = props.context.readReadingZones?.() ?? [];
}

function insideReadingZone(x: number, y: number): boolean {
    for (const zone of readingZones) {
        if (x >= zone.left && x <= zone.right && y >= zone.top && y <= zone.bottom) return true;
    }
    return false;
}

function drawFlakes(ctx: CanvasRenderingContext2D, flakes: ReadonlyArray<SnowFlake>, isLight: boolean): void {
    const baseRgb = isLight ? "92, 134, 178" : "242, 249, 255";
    for (const f of flakes) {
        const baseAlpha = isLight ? f.alpha * 0.82 : f.alpha;
        // 正文阅读区上方雪花不透明度压低 50%，避免干扰长文码字视线。
        const alpha = insideReadingZone(f.x, f.y) ? baseAlpha * 0.48 : baseAlpha;
        if (f.soft) {
            const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 2.2);
            grad.addColorStop(0, `rgba(${baseRgb}, ${alpha})`);
            grad.addColorStop(1, `rgba(${baseRgb}, 0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r * 2.2, 0, Math.PI * 2);
            ctx.fill();
        } else {
            ctx.fillStyle = `rgba(${baseRgb}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

/**
 * 绘制一段紧贴玻璃圆弧的半透霜雪：
 * 1. 基线沿 `glassEdgeOffsetY` 精确贴合卡片的左上/右上真实圆弧（直边拼接处平滑贯通，圆角处顺弧自然收薄、绝不悬空探出）；
 * 2. 去掉生硬的整圈白描边，改用三层光学层次融入通透毛玻璃：
 *    ① 贴着玻璃顶缘的 2.5px 极淡冰霜凝结底雾；
 *    ② 半透霜白→冰蓝融雪渐变主体 + 柔和冷蓝 AO 贴合投影（底部渐隐融进玻璃顶部高光，不再像实心白贴纸）；
 *    ③ 仅在顶脊画一条极淡的冷白月光高光丝与稀疏雪晶微闪。
 */
function drawSnowSegment(ctx: CanvasRenderingContext2D, ledge: SnowLedgeState, s: number, e: number, isLight: boolean, t: number): void {
    const b = ledge.bins;
    if (e - s < 1) return;
    const n = b.length;
    const rL = ledge.radiusLeft;
    const rR = ledge.radiusRight;
    // 在陡峭的圆角侧壁外端略微内缩，防止积雪越过玻璃圆角轮廓悬空。
    const minLocalX = rL * 0.24;
    const maxLocalX = Math.max(minLocalX + BIN_WIDTH, ledge.w - rR * 0.24);

    const points: Array<{x: number; edgeY: number; topY: number; h: number; cf: number}> = [];
    let peak = 1.6;
    for (let i = s; i <= e; i += 1) {
        const localX = Math.min(maxLocalX, Math.max(minLocalX, (i + 0.5) * BIN_WIDTH));
        const cf = cornerFactor(i, n, rL, rR);
        const h = (b[i] ?? 0) * cf;
        if (h > peak) peak = h;
        const edgeY = ledge.y + glassEdgeOffsetY(localX, ledge.w, rL, rR) + 1.2;
        points.push({x: ledge.x + localX, edgeY, topY: edgeY - h, h, cf});
    }
    if (points.length < 2) return;

    const first = points[0]!;
    const last = points[points.length - 1]!;
    const minTopY = Math.min(...points.map((p) => p.topY));
    const maxEdgeY = Math.max(...points.map((p) => p.edgeY));

    ctx.save();

    // ① 玻璃顶缘薄霜凝结层（先结霜、再落雪，桥接毛玻璃高光与雪体）
    ctx.beginPath();
    ctx.moveTo(first.x, first.edgeY);
    for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1]!;
        const curr = points[i]!;
        ctx.quadraticCurveTo(prev.x, prev.edgeY, (prev.x + curr.x) * 0.5, (prev.edgeY + curr.edgeY) * 0.5);
    }
    ctx.lineTo(last.x, last.edgeY);
    const frostGrad = ctx.createLinearGradient(first.x, 0, last.x, 0);
    const frostColor = isLight ? "rgba(255, 255, 255, 0.42)" : "rgba(196, 230, 255, 0.22)";
    frostGrad.addColorStop(0, rL > 0 ? "rgba(196, 230, 255, 0)" : frostColor);
    frostGrad.addColorStop(0.08, frostColor);
    frostGrad.addColorStop(0.92, frostColor);
    frostGrad.addColorStop(1, rR > 0 ? "rgba(196, 230, 255, 0)" : frostColor);
    ctx.strokeStyle = frostGrad;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.stroke();

    // ② 半透霜雪主体轮廓（顶脊平滑贝塞尔曲线，底沿紧贴玻璃圆弧带极微 0.5~1.1px 融霜过渡）
    ctx.beginPath();
    ctx.moveTo(first.x, first.edgeY);
    ctx.lineTo(first.x, first.edgeY - first.h * 0.45);
    for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1]!;
        const curr = points[i]!;
        ctx.quadraticCurveTo(prev.x, prev.topY, (prev.x + curr.x) * 0.5, (prev.topY + curr.topY) * 0.5);
    }
    ctx.lineTo(last.x, last.edgeY - last.h * 0.45);
    ctx.lineTo(last.x, last.edgeY);
    for (let i = points.length - 1; i >= 0; i -= 1) {
        const p = points[i]!;
        const melt = Math.min(1.15, p.h * 0.16) * p.cf * (0.7 + 0.3 * Math.sin(i * 0.9 + ledge.shimmerSeed));
        ctx.lineTo(p.x, p.edgeY + melt);
    }
    ctx.closePath();

    const bodyGrad = ctx.createLinearGradient(0, minTopY - 0.5, 0, maxEdgeY + 2);
    if (isLight) {
        bodyGrad.addColorStop(0, "rgba(255, 255, 255, 0.92)");
        bodyGrad.addColorStop(0.58, "rgba(232, 243, 253, 0.72)");
        bodyGrad.addColorStop(1, "rgba(176, 206, 234, 0.16)");
    } else {
        bodyGrad.addColorStop(0, "rgba(232, 244, 255, 0.78)");
        bodyGrad.addColorStop(0.55, "rgba(196, 222, 246, 0.52)");
        bodyGrad.addColorStop(1, "rgba(148, 190, 230, 0.10)");
    }

    // 柔和冷蓝 AO 贴合投影，让雪轻压在毛玻璃上而不显脏重。
    ctx.shadowColor = isLight ? "rgba(34, 72, 118, 0.18)" : "rgba(5, 16, 34, 0.45)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // ③ 仅在顶脊画极细冷白月光高光丝（底边不描边，消除贴纸切边感）
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.beginPath();
    ctx.moveTo(first.x, first.edgeY - first.h * 0.45);
    for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1]!;
        const curr = points[i]!;
        ctx.quadraticCurveTo(prev.x, prev.topY, (prev.x + curr.x) * 0.5, (prev.topY + curr.topY) * 0.5);
    }
    ctx.lineTo(last.x, last.edgeY - last.h * 0.45);
    const crestGrad = ctx.createLinearGradient(first.x, 0, last.x, 0);
    const crestPeak = isLight ? "rgba(255, 255, 255, 0.88)" : "rgba(244, 250, 255, 0.48)";
    crestGrad.addColorStop(0, "rgba(244, 250, 255, 0)");
    crestGrad.addColorStop(0.12, crestPeak);
    crestGrad.addColorStop(0.88, crestPeak);
    crestGrad.addColorStop(1, "rgba(244, 250, 255, 0)");
    ctx.strokeStyle = crestGrad;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // 稀疏微闪冰晶
    for (let i = 2; i < points.length - 2; i += 8) {
        const p = points[i]!;
        if (p.h < 1.8) continue;
        const sparkle = 0.18 + 0.42 * Math.max(0, Math.sin(t * 1.9 + i * 1.3 + ledge.shimmerSeed));
        ctx.fillStyle = `rgba(248, 252, 255, ${sparkle})`;
        ctx.beginPath();
        ctx.arc(p.x, p.edgeY - p.h * 0.62, 0.85, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawLedges(ctx: CanvasRenderingContext2D, isLight: boolean, t: number): void {
    for (const ledge of world.ledges.values()) {
        const b = ledge.bins;
        const n = b.length;
        let segStart = -1;
        for (let i = 0; i <= n; i += 1) {
            const hasSnow = i < n && (b[i] ?? 0) > 0.32;
            if (hasSnow && segStart === -1) segStart = i;
            else if (!hasSnow && segStart !== -1) {
                drawSnowSegment(ctx, ledge, segStart, i - 1, isLight, t);
                segStart = -1;
            }
        }
    }
}

function drawLoose(ctx: CanvasRenderingContext2D, isLight: boolean): void {
    const rgb = isLight ? "142, 178, 214" : "242, 249, 255";
    for (const p of world.looseParticles) {
        const fade = Math.max(0, 1 - p.life / p.maxLife);
        const a = p.alpha * fade;
        ctx.fillStyle = p.kind === "clump"
            ? (isLight ? `rgba(255, 255, 255, ${a})` : `rgba(242, 249, 255, ${a})`)
            : p.kind === "spark"
                ? (isLight ? `rgba(92, 152, 214, ${a})` : `rgba(218, 244, 255, ${a})`)
                : `rgba(${rgb}, ${a})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
    }
}

function stopLoop(): void {
    if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
    }
}

function tick(now: number): void {
    rafId = null;
    if (!shouldAnimate()) {
        clearCanvas(bgCanvas.value);
        clearCanvas(fgCanvas.value);
        return;
    }
    const dt = lastTime === 0 ? 0.016 : Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    const t = now / 1000;

    // 每 250ms 节流同步一次可见卡片与正文阅读区几何，兼顾分栏缩放、弹窗开关与 60fps 性能。
    if (now - lastLedgeSync >= 250) {
        lastLedgeSync = now;
        if (props.snowMode === "snow-ledge") world.syncLedges(props.context.readLedges(), world.ledges.size === 0);
        readingZones = props.context.readReadingZones?.() ?? [];
    }

    world.step(dt, t, props.snowMode, props.snowRate, pointer);
    if (props.snowMode === "snow-ledge" && pointer.active) {
        world.brushAt(pointer.x, pointer.y, pointer.vx, pointer.vy);
        pointer.vx *= 0.6;
        pointer.vy *= 0.6;
    }

    const isLight = props.context.appearance.value === "light";
    const bgCtx = bgCanvas.value?.getContext("2d") ?? null;
    const fgCtx = fgCanvas.value?.getContext("2d") ?? null;

    if (bgCtx !== null) {
        bgCtx.clearRect(0, 0, world.width, world.height);
        drawFlakes(bgCtx, world.bgFlakes, isLight);
    }
    if (fgCtx !== null) {
        fgCtx.clearRect(0, 0, world.width, world.height);
        if (props.snowMode === "snow-ledge") drawLedges(fgCtx, isLight, t);
        drawFlakes(fgCtx, world.fgFlakes, isLight);
        drawLoose(fgCtx, isLight);
    }

    rafId = requestAnimationFrame(tick);
}

function syncLoop(): void {
    if (!shouldAnimate()) {
        stopLoop();
        clearCanvas(bgCanvas.value);
        clearCanvas(fgCanvas.value);
        return;
    }
    if (rafId === null) {
        lastTime = 0;
        rafId = requestAnimationFrame(tick);
    }
}

function onPointerMove(event: PointerEvent): void {
    if (props.snowMode !== "snow-ledge" || !shouldAnimate()) return;
    if (pointer.active) {
        pointer.vx = event.clientX - pointer.x;
        pointer.vy = event.clientY - pointer.y;
    }
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
}

function onPointerLeave(): void {
    pointer.active = false;
    pointer.vx = 0;
    pointer.vy = 0;
}

function onInputTyping(event: Event): void {
    if (!shouldAnimate()) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const control = target.closest(".nb-ui-control, .acv-composer__frame");
    if (!(control instanceof HTMLElement)) return;
    const rect = control.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 10) return;
    const valueLen = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target.value.length : 0;
    const sparkX = Math.min(rect.right - 14, rect.left + 16 + valueLen * 6);
    world.spawnInputSparks(sparkX, rect.top + rect.height * 0.5);
}

function onVisibilityChange(): void {
    syncLoop();
}

watch(() => props.snowMode, (mode) => {
    if (mode !== "snow-ledge") world.ledges.clear();
    else if (mounted) world.syncLedges(props.context.readLedges(), true);
    syncLoop();
});

watch(() => props.shakeSeq, () => {
    world.shakeAll();
});

let motionQuery: MediaQueryList | null = null;
let contrastQuery: MediaQueryList | null = null;
let forcedColorsQuery: MediaQueryList | null = null;

function updateMediaFlags(): void {
    reducedMotion.value = motionQuery?.matches === true;
    highContrast.value = contrastQuery?.matches === true || forcedColorsQuery?.matches === true;
    syncLoop();
}

onMounted(() => {
    mounted = true;
    if (typeof window.matchMedia === "function") {
        motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
        contrastQuery = window.matchMedia("(prefers-contrast: more)");
        forcedColorsQuery = window.matchMedia("(forced-colors: active)");
        motionQuery.addEventListener("change", updateMediaFlags);
        contrastQuery.addEventListener("change", updateMediaFlags);
        forcedColorsQuery.addEventListener("change", updateMediaFlags);
        updateMediaFlags();
    }
    resizeCanvases();
    window.addEventListener("resize", resizeCanvases, {passive: true});
    window.addEventListener("pointermove", onPointerMove, {passive: true});
    window.addEventListener("pointerleave", onPointerLeave, {passive: true});
    window.addEventListener("input", onInputTyping, {passive: true});
    document.addEventListener("visibilitychange", onVisibilityChange);
    syncLoop();
});

onBeforeUnmount(() => {
    mounted = false;
    stopLoop();
    window.removeEventListener("resize", resizeCanvases);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("input", onInputTyping);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    motionQuery?.removeEventListener("change", updateMediaFlags);
    contrastQuery?.removeEventListener("change", updateMediaFlags);
    forcedColorsQuery?.removeEventListener("change", updateMediaFlags);
    world.ledges.clear();
    world.looseParticles.length = 0;
    // 置零释放位图显存，满足热卸载与 L2 内存回收。
    for (const canvas of [bgCanvas.value, fgCanvas.value]) {
        if (canvas !== null) {
            canvas.width = 0;
            canvas.height = 0;
        }
    }
});
</script>

<template>
    <div class="winter-stage__bg" aria-hidden="true" data-winter-glass-bg :data-appearance="context.appearance.value">
        <svg v-if="!highContrast" class="winter-stage__bokeh" viewBox="0 0 1200 620" preserveAspectRatio="xMidYMid slice">
            <defs>
                <radialGradient id="wg-gold" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#f5d061" stop-opacity="0.46" />
                    <stop offset="52%" stop-color="#d4a23a" stop-opacity="0.16" />
                    <stop offset="100%" stop-color="#d4a23a" stop-opacity="0" />
                </radialGradient>
                <radialGradient id="wg-red" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#c93b47" stop-opacity="0.36" />
                    <stop offset="55%" stop-color="#8c202a" stop-opacity="0.12" />
                    <stop offset="100%" stop-color="#8c202a" stop-opacity="0" />
                </radialGradient>
                <radialGradient id="wg-ice" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#7cd4f6" stop-opacity="0.38" />
                    <stop offset="55%" stop-color="#2574a9" stop-opacity="0.12" />
                    <stop offset="100%" stop-color="#2574a9" stop-opacity="0" />
                </radialGradient>
                <linearGradient id="wg-aurora" x1="0%" y1="0%" x2="100%" y2="30%">
                    <stop offset="0%" stop-color="#1cb597" stop-opacity="0" />
                    <stop offset="28%" stop-color="#1cb597" stop-opacity="0.22" />
                    <stop offset="58%" stop-color="#3c8ce0" stop-opacity="0.20" />
                    <stop offset="82%" stop-color="#d4b252" stop-opacity="0.11" />
                    <stop offset="100%" stop-color="#1cb597" stop-opacity="0" />
                </linearGradient>
            </defs>
            <!-- 冬夜极光丝带 + 收敛后的冷暖圣诞散景灯火 + 底部松林剪影，供毛玻璃面板实时采样折射 -->
            <path d="M-60,120 C190,30 380,210 660,96 C880,10 1050,140 1280,68 L1280,240 C1030,295 850,175 630,255 C360,348 160,185 -60,260 Z" fill="url(#wg-aurora)" />
            <circle cx="95" cy="130" r="145" fill="url(#wg-gold)" />
            <circle cx="240" cy="390" r="160" fill="url(#wg-ice)" />
            <circle cx="135" cy="525" r="125" fill="url(#wg-red)" />
            <circle cx="995" cy="140" r="150" fill="url(#wg-gold)" />
            <circle cx="1110" cy="340" r="145" fill="url(#wg-red)" />
            <circle cx="940" cy="495" r="160" fill="url(#wg-ice)" />
            <circle cx="610" cy="65" r="125" fill="url(#wg-gold)" />
            <path
                d="M0,620 L0,528 L38,476 L74,528 L118,452 L164,522 L210,468 L260,540 L340,502 L415,552 L520,520 L640,556 L770,506 L845,546 L912,464 L968,530 L1026,448 L1082,522 L1138,478 L1200,534 L1200,620 Z"
                :fill="context.appearance.value === 'light' ? '#5c86b0' : '#051318'"
                :opacity="context.appearance.value === 'light' ? 0.16 : 0.56"
            />
        </svg>
        <canvas ref="bgCanvas" class="winter-stage__canvas" />
    </div>
    <Teleport to="body">
        <canvas
            ref="fgCanvas"
            class="winter-stage__fg"
            :style="{zIndex: context.zIndex.foreground}"
            aria-hidden="true"
            data-winter-glass-stage="active"
            :data-snow-mode="snowMode"
        />
    </Teleport>
</template>

<style scoped>
.winter-stage__bg {
    position: fixed;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    pointer-events: none;
    user-select: none;
}

.winter-stage__bokeh {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    filter: blur(14px);
    opacity: 1;
}

.winter-stage__bg[data-appearance="light"] .winter-stage__bokeh {
    opacity: 0.45;
}

.winter-stage__canvas,
.winter-stage__fg {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    user-select: none;
}
</style>
