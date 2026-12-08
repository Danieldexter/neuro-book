/**
 * 皮肤动态舞台的提供者表（docs/specs/theme/skins.md 输出 21）：收集 `workbench.theme-stages` 贡献，按当前激活主题的
 * `stageProvider` 给出此刻要挂载的提供者。与 `scene-providers.ts` 对称：
 * - 句柄在 `published` 时登记、`revoke` 时摘除；入口开始停止时句柄先失去 `published`，`providerFor` 立刻返回 null，舞台随即卸载。
 * - 提供者所在入口需要在启动时激活（`onStartup`）；主题引用了还没发布的提供者时，宽限期（默认 5 秒）后按提供者记一次诊断。
 */

import {shallowRef} from "@vue/reactivity";
import type {Component} from "vue";

import type {ContributionHandle, ContributionReceiver} from "@notnotype/nb-runtime/plugins";

import type {StageProviderDeclaration} from "../shared/themes";
import type {ThemeStageImplementation} from "./contracts";

export interface ThemeStageProvider {
    readonly id: string;
    load(): Promise<Component>;
}

export interface StageProviderOptions {
    /** 提供者未发布或被撤回时的诊断回调；同一个未发布 id 在撤回前只报一次。 */
    readonly report?: (providerId: string, problem: string) => void;
    /** 启动后等待入口发布的宽限期（毫秒）；测试可传小值缩短等待。 */
    readonly publishGraceMs?: number;
}

type StageHandle = ContributionHandle<StageProviderDeclaration, ThemeStageImplementation>;

const PUBLISH_GRACE_MS = 5_000;

export class StageProviderSlot {
    readonly #handles = shallowRef<ReadonlyMap<string, {readonly handle: StageHandle; readonly provider: ThemeStageProvider}>>(new Map());
    readonly #reported = new Set<string>();
    readonly #watched = new Map<string, ReturnType<typeof setTimeout>>();
    readonly #report: (providerId: string, problem: string) => void;
    readonly #publishGraceMs: number;
    #disposed = false;

    constructor(options: StageProviderOptions = {}) {
        this.#report = options.report ?? (() => undefined);
        this.#publishGraceMs = options.publishGraceMs ?? PUBLISH_GRACE_MS;
    }

    /** 某个提供者 id 此刻是否已发布且可用；不可用时排一次宽限期检查（只写非响应式 Map，可在 computed 内安全调用）。 */
    providerFor(providerId: string | null): ThemeStageProvider | null {
        if (providerId === null || this.#disposed) return null;
        const entry = this.#handles.value.get(providerId);
        if (entry === undefined || !entry.handle.published) {
            this.#watchPublished(providerId);
            return null;
        }
        return entry.provider;
    }

    receiver(): ContributionReceiver<StageProviderDeclaration, ThemeStageImplementation> {
        return {
            published: (handle) => {
                const next = new Map(this.#handles.value);
                // 每次重新发布建新的 provider 对象，舞台宿主按对象引用作 key 触发干净重载。
                next.set(handle.id, {handle, provider: {id: handle.id, load: async () => handle.implementation().load()}});
                this.#handles.value = next;
                const timer = this.#watched.get(handle.id);
                if (timer !== undefined) clearTimeout(timer);
                this.#watched.delete(handle.id);
            },
            revoke: (handle) => {
                if (this.#handles.value.get(handle.id)?.handle === handle) {
                    const next = new Map(this.#handles.value);
                    next.delete(handle.id);
                    this.#handles.value = next;
                }
                this.#reported.delete(handle.id);
                const timer = this.#watched.get(handle.id);
                if (timer !== undefined) clearTimeout(timer);
                this.#watched.delete(handle.id);
            },
        };
    }

    dispose(): void {
        this.#disposed = true;
        this.#handles.value = new Map();
        for (const timer of this.#watched.values()) clearTimeout(timer);
        this.#watched.clear();
        this.#reported.clear();
    }

    #watchPublished(providerId: string): void {
        if (this.#watched.has(providerId)) return;
        this.#watched.set(providerId, setTimeout(() => {
            this.#watched.delete(providerId);
            if (this.#disposed) return;
            const entry = this.#handles.value.get(providerId);
            if (entry !== undefined && entry.handle.published) return;
            if (this.#reported.has(providerId)) return;
            this.#reported.add(providerId);
            this.#report(providerId, "没有发布：舞台提供者所在的入口要在启动时激活（activationEvents 写 onStartup），也可能插件没启用");
        }, this.#publishGraceMs));
    }
}
