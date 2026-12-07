import {Type} from "typebox";
import type {Static} from "typebox";

export const CommentSchema = Type.Object({
    id: Type.String({minLength: 1}), address: Type.String({minLength: 1}),
    quote: Type.String({minLength: 1}), body: Type.String({minLength: 1}),
}, {additionalProperties: false});
export type Comment = Static<typeof CommentSchema>;
export const DeliverySchema = Type.Object({
    id: Type.String(), target: Type.String(), source: Type.Union([Type.Literal("composer"), Type.Literal("review"), Type.Literal("move")]),
    comments: Type.Array(CommentSchema), text: Type.String(),
}, {additionalProperties: false});
export type Delivery = Static<typeof DeliverySchema>;
export const ReviewSchema = Type.Object({
    comments: Type.Array(CommentSchema),
    pending: Type.Optional(DeliverySchema),
    imported: Type.Optional(Type.Array(Type.String())),
}, {additionalProperties: false});
export type Review = Static<typeof ReviewSchema>;
export type Change = (current: readonly Comment[]) => readonly Comment[];

export function addComments(current: readonly Comment[], additions: readonly Comment[], replace = true): Comment[] {
    const byId = new Map(current.map(item => [item.id, item]));
    for (const item of additions) {
        if (replace || !byId.has(item.id)) byId.set(item.id, item);
    }
    return [...byId.values()];
}

export function sameComment(a: Comment, b: Comment): boolean {
    return a.id === b.id && a.address === b.address && a.quote === b.quote && a.body === b.body;
}

/** 两端都点发送时，只有仍持有这批原文和意见的一端可以取走。 */
export function takeComments(current: readonly Comment[], selected: readonly Comment[]): Comment[] {
    const byId = new Map(current.map(item => [item.id, item]));
    for (const item of selected) {
        const stored = byId.get(item.id);
        if (!stored || !sameComment(stored, item)) throw new Error("批注已变更，请重新查看。");
        byId.delete(item.id);
    }
    return [...byId.values()];
}

export function formatComment(comment: Comment): string {
    return `文件：${comment.address}\n原文：\n${comment.quote}\n批注：\n${comment.body}`;
}
