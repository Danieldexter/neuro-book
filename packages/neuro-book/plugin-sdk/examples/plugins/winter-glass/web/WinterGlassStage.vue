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

import type {ThemeStageContext} from "@notnotype/nb-plugin-sdk/workbench";

import type {SnowMode, SnowRate} from "../shared/contracts";
import {BIN_WIDTH, cornerFactor, SnowWorld} from "./snow-physics";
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
}

function drawFlakes(ctx: CanvasRenderingContext2D, flakes: ReadonlyArray<SnowFlake>, isLight: boolean): void {
    const baseRgb = isLight ? "92, 134, 178" : "242, 249, 255";
    for (const f of flakes) {
        const alpha = isLight ? f.alpha * 0.82 : f.alpha;
        if (f.soft) {
            const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 2.1);
            grad.addColorStop(0, `rgba(${baseRgb}, ${alpha})`);
            grad.addColorStop(1, `rgba(${baseRgb}, 0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r * 2.1, 0, Math.PI * 2);
            ctx.fill();
        } else {
            ctx.fillStyle = `rgba(${baseRgb}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function drawSnowSegment(ctx: CanvasRenderingContext2D, ledge: SnowLedgeState, s: number, e: number, isLight: boolean, t: number): void {
    const b = ledge.bins;
    if (e - s < 1) return;
    const n = b.length;
    const baseY = ledge.y + 1.4;
    let peak = 2;
    for (let i = s; i <= e; i += 1) {
        const h = b[i] ?? 0;
        if (h > peak) peak = h;
    }

    ctx.save();
    ctx.beginPath();
    const x0 = ledge.x + s * BIN_WIDTH;
    const xEnd = ledge.x + (e + 1) * BIN_WIDTH;
    ctx.moveTo(x0, baseY);

    let prevX = x0;
    let prevY = baseY - (b[s] ?? 0) * cornerFactor(s, n, ledge.radius) * 0.55;
    ctx.lineTo(prevX, prevY);
    for (let i = s + 1; i <= e; i += 1) {
        const cf = 0.22 + 0.78 * cornerFactor(i, n, ledge.radius);
        const currX = ledge.x + (i + 0.5) * BIN_WIDTH;
        const currY = baseY - (b[i] ?? 0) * cf;
        ctx.quadraticCurveTo(prevX, prevY, (prevX + currX) * 0.5, (prevY + currY) * 0.5);
        prevX = currX;
        prevY = currY;
    }
    ctx.lineTo(xEnd, baseY - (b[e] ?? 0) * cornerFactor(e, n, ledge.radius) * 0.45);
    ctx.lineTo(xEnd, baseY + 0.8);
    for (let i = e; i >= s; i -= 1) {
        const cf = cornerFactor(i, n, ledge.radius);
        const cx = ledge.x + (i + 0.5) * BIN_WIDTH;
        const overhang = Math.min(2.4, (b[i] ?? 0) * 0.22) * cf * (0.68 + 0.32 * Math.sin(i * 0.85 + ledge.shimmerSeed));
        ctx.lineTo(cx, baseY + overhang);
    }
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, baseY - peak - 1, 0, baseY + 3);
    if (isLight) {
        grad.addColorStop(0, "rgba(255, 255, 255, 0.98)");
        grad.addColorStop(0.58, "rgba(241, 247, 254, 0.94)");
        grad.addColorStop(1, "rgba(203, 213, 225, 0.86)");
    } else {
        grad.addColorStop(0, "rgba(252, 254, 255, 0.96)");
        grad.addColorStop(0.58, "rgba(228, 240, 252, 0.90)");
        grad.addColorStop(1, "rgba(203, 213, 225, 0.68)");
    }

    // 冷蓝色接触投影（AO），让积雪有厚度并真正压在玻璃上沿。
    ctx.shadowColor = isLight ? "rgba(30, 64, 108, 0.24)" : "rgba(6, 18, 36, 0.52)";
    ctx.shadowBlur = 5.5;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(240, 248, 255, 0.62)";
    ctx.lineWidth = 0.75;
    ctx.stroke();

    for (let i = s + 2; i < e - 1; i += 7) {
        const h = b[i] ?? 0;
        if (h < 2.2) continue;
        const sparkle = 0.22 + 0.5 * Math.max(0, Math.sin(t * 2.0 + i * 1.3 + ledge.shimmerSeed));
        ctx.fillStyle = `rgba(255, 255, 255, ${sparkle})`;
        ctx.beginPath();
        ctx.arc(ledge.x + i * BIN_WIDTH, baseY - h * 0.65, 0.9, 0, Math.PI * 2);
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

    // 每 250ms 节流同步一次可见卡片几何，兼顾分栏缩放、弹窗开关与 60fps 性能。
    if (props.snowMode === "snow-ledge" && now - lastLedgeSync >= 250) {
        lastLedgeSync = now;
        world.syncLedges(props.context.readLedges(), world.ledges.size === 0);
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
                <radialGradient id="wg-bokeh-gold" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#f5d061" stop-opacity="0.44" />
                    <stop offset="52%" stop-color="#d4a23a" stop-opacity="0.14" />
                    <stop offset="100%" stop-color="#d4a23a" stop-opacity="0" />
                </radialGradient>
                <radialGradient id="wg-bokeh-wine" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#c93b47" stop-opacity="0.34" />
                    <stop offset="55%" stop-color="#8c202a" stop-opacity="0.11" />
                    <stop offset="100%" stop-color="#8c202a" stop-opacity="0" />
                </radialGradient>
                <radialGradient id="wg-bokeh-ice" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#7cd4f6" stop-opacity="0.36" />
                    <stop offset="55%" stop-color="#2574a9" stop-opacity="0.11" />
                    <stop offset="100%" stop-color="#2574a9" stop-opacity="0" />
                </radialGradient>
                <linearGradient id="wg-aurora" x1="0%" y1="0%" x2="100%" y2="30%">
                    <stop offset="0%" stop-color="#1cb597" stop-opacity="0" />
                    <stop offset="28%" stop-color="#1cb597" stop-opacity="0.22" />
                    <stop offset="58%" stop-color="#3c8ce0" stop-opacity="0.18" />
                    <stop offset="82%" stop-color="#d4b252" stop-opacity="0.10" />
                    <stop offset="100%" stop-color="#1cb597" stop-opacity="0" />
                </linearGradient>
            </defs>
            <path d="M-60,120 C190,30 380,210 660,96 C880,10 1050,140 1280,68 L1280,240 C1030,295 850,175 630,255 C360,348 160,185 -60,260 Z" fill="url(#wg-aurora)" />
            <circle cx="95" cy="130" r="145" fill="url(#wg-bokeh-gold)" />
            <circle cx="240" cy="390" r="160" fill="url(#wg-bokeh-ice)" />
            <circle cx="135" cy="525" r="125" fill="url(#wg-bokeh-wine)" />
            <circle cx="995" cy="140" r="150" fill="url(#wg-bokeh-gold)" />
            <circle cx="1110" cy="340" r="145" fill="url(#wg-bokeh-wine)" />
            <circle cx="940" cy="495" r="160" fill="url(#wg-bokeh-ice)" />
            <circle cx="610" cy="65" r="125" fill="url(#wg-bokeh-gold)" />
            <path v-if="context.appearance.value === 'dark'" d="M0,620 L0,528 L38,476 L74,528 L118,452 L164,522 L210,468 L260,540 L340,502 L415,552 L520,520 L640,556 L770,506 L845,546 L912,464 L968,530 L1026,448 L1082,522 L1138,478 L1200,534 L1200,620 Z" fill="#051318" opacity="0.54" />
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
    opacity: 0.92;
}

.winter-stage__bg[data-appearance="light"] .winter-stage__bokeh {
    opacity: 0.65;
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
