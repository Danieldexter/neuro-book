/** 真实浏览器中的公开 MarkdownDisplay 属性驱动；不注入或替换解析器。 */
import {createApp, h, nextTick, shallowRef} from "vue";
import {MarkdownDisplay} from "@notnotype/nb-markdown/display";

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const paragraph = "这是一段合成记录，核对 **金额、凭证与时间**，并保留每次修改的依据。\n\n";
const percentile = (values: number[], fraction: number) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))] ?? 0;

async function mountMany(count: number) {
    const root = document.createElement("div");
    document.body.append(root);
    root.style.cssText = "width:760px;height:640px;overflow:auto";
    const text = paragraph.repeat(80);
    const app = createApp({render: () => h("div", Array.from({length: count}, (_, key) => h(MarkdownDisplay, {key, text})))});
    const started = performance.now();
    try {
        app.mount(root);
        await nextTick();
        await frame();
        const displays = [...root.querySelectorAll<HTMLElement>("[data-markdown-display]")];
        const bottom = root.getBoundingClientRect().bottom;
        return {count, charsPerMessage: text.length, mountMs: performance.now() - started, paragraphs: [...root.querySelectorAll("p")].filter((element) => element.textContent !== "").length, offscreen: displays.filter((element) => element.getBoundingClientRect().top >= bottom).length, contentVisibility: getComputedStyle(displays[0]!).contentVisibility};
    } finally {
        app.unmount();
        root.remove();
    }
}

async function stream() {
    const root = document.createElement("div");
    root.style.cssText = "width:760px;height:640px;overflow:auto";
    document.body.append(root);
    const text = shallowRef(paragraph.repeat(800));
    const app = createApp({render: () => h(MarkdownDisplay, {text: text.value, streaming: true})});
    const gaps: number[] = [];
    let renders = 0;
    const observer = new MutationObserver(() => { renders += 1; });
    try {
        app.mount(root);
        observer.observe(root, {subtree: true, childList: true, characterData: true});
        const started = performance.now();
        let previous = started;
        for (let index = 0; index < 96; index += 1) {
            text.value += paragraph.repeat(4);
            await nextTick();
            await frame();
            const now = performance.now();
            gaps.push(now - previous);
            previous = now;
        }
        text.value += "\n最后的流式标记\n";
        await nextTick();
        for (let index = 0; index < 120 && !root.textContent?.includes("最后的流式标记"); index += 1) await frame();
        return {chars: text.value.length, propUpdates: 97, renders, elapsedMs: performance.now() - started, frameP50Ms: percentile([...gaps], 0.5), frameP95Ms: percentile([...gaps], 0.95), maxFrameMs: Math.max(...gaps), finalVisible: root.textContent?.includes("最后的流式标记") === true};
    } finally {
        observer.disconnect();
        app.unmount();
        root.remove();
    }
}

declare global {
    interface Window {
        markdownPerformance: {mountMany: typeof mountMany; stream: typeof stream};
    }
}
window.markdownPerformance = {mountMany, stream};
