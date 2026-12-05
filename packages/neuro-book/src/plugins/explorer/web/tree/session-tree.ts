/** 会话的显示层级；真实资源仍以 sessions://<id> 寻址，分组键只属于资源树。 */
import type {VirtualEntry} from "nbook/plugins/files/shared/contracts";

import {parentAddress, pathOf} from "./address";

const ROOT = "sessions://";
const GROUP = "explorer-session-children://";

export function sessionGroupId(mount: string): string {
    return `${GROUP}${pathOf(mount)}`;
}

/** 虚拟分组没有文件地址；它的所有者是这个真实会话挂载点。 */
export function sessionGroupMount(id: string): string | null {
    return id.startsWith(GROUP) ? `${ROOT}${pathOf(id)}` : null;
}

export interface SessionTree {
    readonly roots: readonly VirtualEntry[];
    readonly children: ReadonlyMap<string, readonly VirtualEntry[]>;
    /** 包含可见主会话、其后代与分组；缺父或成环的分支不进入树。 */
    readonly parents: ReadonlyMap<string, string>;
}

export function sessionTree(entries: readonly VirtualEntry[]): SessionTree {
    const roots: VirtualEntry[] = [];
    const children = new Map<string, VirtualEntry[]>();
    for (const entry of entries) {
        const parent = entry.meta?.parent;
        if (parent === undefined) roots.push(entry);
        else {
            let siblings = children.get(parent);
            if (siblings === undefined) children.set(parent, (siblings = []));
            siblings.push(entry);
        }
    }
    const parents = new Map<string, string>();
    const visit = (entry: VirtualEntry, parent: string): void => {
        const mount = `${ROOT}${entry.name}`;
        if (parents.has(mount)) return;
        parents.set(mount, parent);
        const descendants = children.get(entry.name) ?? [];
        if (descendants.length === 0) return;
        const group = sessionGroupId(mount);
        parents.set(group, mount);
        for (const child of descendants) visit(child, group);
    };
    for (const root of roots) visit(root, ROOT);
    return {roots, children, parents};
}

/** 路径父目录与显示父节点分开：子会话挂在分组下，分组本身不参与文件操作。 */
export function sessionTreeParent(id: string, tree: SessionTree): string | null {
    return tree.parents.get(id) ?? sessionGroupMount(id) ?? parentAddress(id);
}
