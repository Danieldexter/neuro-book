/**
 * 会话面板的数据（docs/specs/agent/conversation.md 输出 2、3）：下拉和左栏视图共用一份。列表来自服务端（归档的另取），搜索在这里过滤标题和说明，
 * 运行状态来自活动条目。没有打开作品时只有“全部”。
 */

import {computed, ref, shallowRef} from "vue";
import type {ComputedRef, Ref} from "vue";

import type {AgentSessionListItem, SessionPanelFilter} from "@notnotype/nb-agent-ui";
import type {RemoteClient} from "@notnotype/nb-runtime/remote";


import type {ProfileEntry} from "../shared/contracts";
import type {ActivityItem, agentSessionsContract, ListedSession} from "../shared/remote";

type SessionLister = Pick<RemoteClient<typeof agentSessionsContract>, "list">;

export interface SessionListStore {
    readonly items: ComputedRef<readonly AgentSessionListItem[]>;
    /** 根会话（不含子会话、已归档的），按最近活动排；不受搜索与 Profile 过滤影响。只在列表重取后换对象：消息视图拿它当“面板重取过”的信号，跟着重取最近会话。 */
    readonly roots: ComputedRef<readonly {readonly id: string; readonly title: string; readonly icon?: string}[]>;
    readonly query: Ref<string>;
    readonly scope: Ref<"project" | "all">;
    readonly canScope: boolean;
    readonly profiles: ComputedRef<readonly SessionPanelFilter[]>;
    readonly showArchived: Ref<boolean>;
    readonly loading: Ref<boolean>;
    readonly error: Ref<string | null>;
    /** 分组与时间列按它算，每次刷新更新：空闲时也要跨过午夜。 */
    readonly now: Ref<number>;
    /** 子会话的展开记录（面板受控，关掉再打开还在）。 */
    readonly expanded: Ref<Readonly<Record<string, boolean>>>;
    toggleProfile(id: string): void;
    setScope(scope: "project" | "all"): void;
    setShowArchived(show: boolean): void;
    refresh(): Promise<void>;
}

/** 作品和归档筛选可能只返回部分子树。由根遍历，逆序时每个孩子都先于父会话。 */
function sessionTree(entries: readonly ListedSession[]) {
    const children = new Map<string, ListedSession[]>();
    const roots = entries.filter(entry => entry.parent === undefined);
    for (const entry of entries) {
        if (entry.parent === undefined) continue;
        const siblings = children.get(entry.parent);
        if (siblings) siblings.push(entry);
        else children.set(entry.parent, [entry]);
    }
    const order = [...roots];
    for (const parent of order) {
        for (const child of children.get(parent.id) ?? []) order.push(child);
    }
    const latest = new Map<string, number>();
    for (let i = order.length - 1; i >= 0; i--) {
        const entry = order[i]!;
        const at = Math.max(entry.lastActivityAt, latest.get(entry.id) ?? entry.lastActivityAt);
        latest.set(entry.id, at);
        if (entry.parent !== undefined) latest.set(entry.parent, Math.max(at, latest.get(entry.parent) ?? at));
    }
    const sorted = entries.filter(entry => latest.has(entry.id)).sort((a, b) => latest.get(b.id)! - latest.get(a.id)!);
    return {order, sorted, children, latest};
}

export function createSessionList(options: {
    readonly remote: SessionLister;
    readonly project: string | null;
    readonly profileEntries: () => readonly ProfileEntry[];
    readonly activity: () => readonly ActivityItem[];
    readonly failed: (code: string) => string;
    readonly now: () => number;
}): SessionListStore {
    const entries = shallowRef<readonly ListedSession[]>([]);
    const query = ref("");
    const scope = ref<"project" | "all">(options.project === null ? "all" : "project");
    const selectedProfiles = ref<ReadonlySet<string>>(new Set());
    const showArchived = ref(false);
    const loading = ref(false);
    const error = ref<string | null>(null);
    const now = ref(options.now());
    const expanded = ref<Readonly<Record<string, boolean>>>({});

    /** 只有最后一次请求的结果算数：换范围时前一次可能还在路上。 */
    let latest = 0;
    async function refresh(): Promise<void> {
        latest += 1;
        const token = latest;
        loading.value = true;
        now.value = options.now();
        const filter = {...(scope.value === "project" && options.project !== null ? {project: options.project} : {}), ...(showArchived.value ? {archived: true} : {})};
        const result = await options.remote.list(filter);
        if (token !== latest) return;
        loading.value = false;
        if (result.ok) {
            entries.value = result.value;
            error.value = null;
        } else error.value = options.failed(result.code);
    }

    const profileById = computed(() => new Map(options.profileEntries().map((profile) => [profile.key, profile])));
    /**
     * 子会话挂在父会话下（conversation.md 输出 3 的子会话部分）：个数与“子代理等你处理”按未过滤的会话算；过滤命中子会话时把它的祖先一并
     * 交进来、标 `dimmed`；父会话的时间取自身与后代中最新的，跟着最新的子代理排到前面。
     */
    const tree = computed(() => sessionTree(entries.value));
    const roots = computed(() => tree.value.sorted.filter(entry => !entry.archived && entry.parent === undefined).map(entry => {
        const icon = profileById.value.get(entry.profile)?.icon;
        return {id: entry.id, title: entry.title ?? "", ...(icon === undefined ? {} : {icon})};
    }));
    const filtered = computed(() => {
        const {order, sorted} = tree.value;
        const needle = query.value.trim().toLowerCase();
        const matched = new Set(order.filter(entry =>
            (selectedProfiles.value.size === 0 || selectedProfiles.value.has(entry.profile)) &&
            (needle === "" || `${entry.title ?? ""}\n${entry.description ?? ""}`.toLowerCase().includes(needle)),
        ).map(entry => entry.id));
        const listed = new Set(matched);
        for (let i = order.length - 1; i >= 0; i--) {
            const entry = order[i]!;
            if (entry.parent !== undefined && listed.has(entry.id)) listed.add(entry.parent);
        }
        return {entries: sorted.filter(entry => listed.has(entry.id)), matched};
    });
    const items = computed<readonly AgentSessionListItem[]>(() => {
        const {children, latest, order} = tree.value;
        const activity = new Map(options.activity().map(item => [item.id, listStatus(item.state)]));
        const childWaiting = new Set<string>();
        for (let i = order.length - 1; i >= 0; i--) {
            const entry = order[i]!;
            if (entry.parent !== undefined && (activity.get(entry.id) === "waiting" || childWaiting.has(entry.id))) childWaiting.add(entry.parent);
        }
        return filtered.value.entries.map(entry => {
            const profile = profileById.value.get(entry.profile);
            const kids = children.get(entry.id)?.length ?? 0;
            return {
                id: entry.id, title: entry.title ?? "", updatedAt: latest.get(entry.id)!,
                status: activity.get(entry.id) ?? "idle",
                ...(entry.description === null ? {} : {description: entry.description}),
                ...(profile?.icon === undefined ? {} : {icon: profile.icon}),
                iconTitle: profile?.name ?? entry.profile,
                ...(entry.archived ? {archived: true} : {}),
                ...(entry.parent === undefined ? {} : {parentId: entry.parent}),
                ...(kids === 0 ? {} : {childCount: kids}),
                ...(childWaiting.has(entry.id) ? {childWaiting: true} : {}),
                ...(filtered.value.matched.has(entry.id) ? {} : {dimmed: true}),
            };
        });
    });
    const profiles = computed<readonly SessionPanelFilter[]>(() => options.profileEntries().filter((profile) => profile.hidden !== true).map((profile) => ({id: profile.key, label: profile.name, ...(profile.icon === undefined ? {} : {icon: profile.icon}), active: selectedProfiles.value.has(profile.key)})));

    return {
        items,
        roots,
        query,
        scope,
        canScope: options.project !== null,
        profiles,
        showArchived,
        loading,
        error,
        now,
        expanded,
        toggleProfile(id) {
            const next = new Set(selectedProfiles.value);
            if (!next.delete(id)) next.add(id);
            selectedProfiles.value = next;
        },
        setScope(value) {
            scope.value = value;
            void refresh();
        },
        setShowArchived(show) {
            showArchived.value = show;
            void refresh();
        },
        refresh,
    };
}

/** 第一屏“最近对话”的一张卡片。 */
export interface RecentSession {
    readonly id: string;
    /** 会话标题；还没有标题时是空字符串，界面写“未命名会话”。 */
    readonly title: string;
    /** 最近的活动时间，含它的子会话。 */
    readonly at: number;
}

export interface RecentSessions {
    /** 顶层、未归档的会话，最近的在前；第一屏取前几条（排除当前会话之后）。 */
    readonly sessions: ComputedRef<readonly RecentSession[]>;
    refresh(): Promise<void>;
}

/**
 * 第一屏的“最近对话”（docs/specs/agent/conversation.md 输出 41）：顶层、未归档、本作品范围的会话。与会话面板那份分开取：面板的
 * 搜索、Profile 过滤与“显示归档”是用户在面板里的选择，不该改第一屏；面板不开时那份也没人刷新。
 */
export function createRecentSessions(options: {
    readonly remote: SessionLister;
    readonly project: string | null;
}): RecentSessions {
    const entries = shallowRef<readonly ListedSession[]>([]);
    let latest = 0;
    async function refresh(): Promise<void> {
        latest += 1;
        const token = latest;
        const result = await options.remote.list(options.project === null ? {} : {project: options.project});
        // 读不到时保留上一次的：第一屏只是捷径，失败不另报，会话面板里有完整的失败提示。
        if (token === latest && result.ok) entries.value = result.value;
    }
    const sessions = computed(() => {
        const {sorted, latest} = sessionTree(entries.value);
        return sorted.filter(entry => !entry.archived && entry.parent === undefined)
            .map((entry): RecentSession => ({id: entry.id, title: entry.title ?? "", at: latest.get(entry.id)!}));
    });
    return {sessions, refresh};
}

/** 只有用户能放行的留着的话在列表里按等你处理画（agent/conversation.md 输出 48）。 */
function listStatus(state: "running" | "waiting" | "held" | undefined): "running" | "waiting" | "idle" {
    return state === "held" ? "waiting" : state ?? "idle";
}
