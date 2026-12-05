import type {GraphItem, MapEntity, RelationEdge} from "../core/author/relation-map";
import type {Board} from "./idea-board";
import type {Drafts} from "./relation-drafts";

export type NetworkEdge = RelationEdge & {draftId?: string};

/** ID 标识实体，两个同名人物各自保留。已删除的灵感卡片不会因旧连线快照重新出现。 */
export function relationNetwork(items: readonly GraphItem[], chapters: Iterable<string>, drafts?: Drafts, ideas?: Board) {
    const nodes = new Map<string, MapEntity>();
    const edges: NetworkEdge[] = [];
    for (const item of items) {
        if ("node" in item) nodes.set(item.node.id, item.node);
        else edges.push(item.edge);
    }
    for (const id of chapters) nodes.set("chapter:" + id, {id: "chapter:" + id, kind: "chapter", name: id});
    for (const root of drafts?.roots ?? []) nodes.set(root.id, root);
    for (const card of ideas?.cards ?? []) {
        const id = "idea:" + card.id;
        nodes.set(id, {id, name: card.text, kind: "note"});
        for (const chapter of card.chapters) edges.push({from: id, to: "chapter:" + chapter, via: "related"});
    }
    for (const link of ideas?.links ?? []) edges.push({from: "idea:" + link.from, to: "idea:" + link.to, via: link.kind});
    for (const note of drafts?.notes ?? []) {
        nodes.set(note.id, {id: note.id, name: note.text, kind: "note"});
        edges.push({from: note.owner, to: note.id, via: "idea"});
    }
    for (const e of drafts?.edges ?? []) edges.push({from: e.from.id, to: e.to.id, label: e.label, via: "named", draftId: e.id});
    return {nodes, edges: edges.filter(e => nodes.has(e.from) && nodes.has(e.to))};
}

export function canCompare(node: MapEntity) {
    return node.kind === "person" || node.kind === "organization" || node.kind === "line";
}
