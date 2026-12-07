import {definePlugin, defineServiceKey, remoteService} from "@notnotype/nb-plugin-sdk";
import {Type} from "typebox";
import type {ReviewStorage} from "./storage";

export const plugin = definePlugin({id: "danieldexter.agent-comments", version: "0.2.0", locations: ["browser", "server"]});
export const reviewKey = defineServiceKey<ReviewStorage>("danieldexter.agent-comments/drafts");
export const windowKey = defineServiceKey<{project: {id: string} | null}>("nbook/window-project");
export const stateKey = defineServiceKey<{read(key: string): {status: string; value?: unknown}}>("nbook.state/public");
const id = Type.String({minLength: 1, maxLength: 128});
const errors = {rejected: Type.Object({reason: Type.String()})};
export const sessions = remoteService(plugin, {
    name: "review", version: 1, provider: "server", callers: ["browser"],
    methods: {
        list: {input: Type.Object({project: id}), output: Type.Array(Type.Object({id, title: Type.String()})), effect: "read", errors},
        create: {input: Type.Object({project: id}), output: id, effect: "write", errors},
        send: {input: Type.Object({project: id, session: id, commandId: id, text: Type.String({minLength: 1})}), output: Type.Null(), effect: "write", errors},
    },
});
