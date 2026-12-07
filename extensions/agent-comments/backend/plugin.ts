import {defineServiceKey, fail, ok, provideRemote} from "@notnotype/nb-plugin-sdk";
import {plugin, sessions} from "../shared/contracts";

type Result<T> = {ok: true; value: T} | {ok: false; code: string};
interface Agent {
    list(options: {project: string}): Promise<Result<{id: string; title: string | null}[]>>;
    create(options: {project: string; profile: string}, view: {asUser: true}): Promise<Result<{id: string}>>;
    session(id: string, view: {asUser: true}): {send(input: {commandId: string; input: {text: string}}): Promise<Result<unknown>>};
}
const agentKey = defineServiceKey<Agent>("nbook.agent/agent");
const reject = (reason: string) => fail("rejected", {reason});

export const backendPlugin = plugin.definition([plugin.entry({
    location: "server", dependencies: [{key: agentKey}], remoteProvides: [sessions],
    activate(context) {
        const agent = context.services.require(agentKey);
        return {remote: [provideRemote(sessions, caller => ({
            methods: {
                async list({project}) {
                    if (caller.plugin !== plugin.id) return reject("denied");
                    const result = await agent.list({project});
                    return result.ok ? ok(result.value.map(item => ({id: item.id, title: item.title || item.id}))) : reject(result.code);
                },
                async create({project}) {
                    if (caller.plugin !== plugin.id) return reject("denied");
                    const result = await agent.create({project, profile: "nbook.agent.main"}, {asUser: true});
                    return result.ok ? ok(result.value.id) : reject(result.code);
                },
                async send({project, session, commandId, text}) {
                    if (caller.plugin !== plugin.id) return reject("denied");
                    const available = await agent.list({project});
                    if (!available.ok) return reject(available.code);
                    if (!available.value.some(item => item.id === session)) return reject("session-unavailable");
                    const result = await agent.session(session, {asUser: true}).send({commandId, input: {text}});
                    return result.ok ? ok(null) : reject(result.code);
                },
            },
        }))]};
    },
})]);
