import { Context, Schema } from "effect";

export const AgentCaller = Schema.TaggedStruct("Agent", {
  client: Schema.String,
  session: Schema.String,
});

export type AgentCallerValue = typeof AgentCaller.Type;

export const UserCaller = Schema.TaggedStruct("User", {});

export const CallerSchema = Schema.Union([AgentCaller, UserCaller]);

export type CallerValue = typeof CallerSchema.Type;

export const USER: CallerValue = UserCaller.make({});

export const isAgent = Schema.is(AgentCaller);

export const agentCaller = (session: string, client: string) =>
  AgentCaller.make({ client, session });

export const Caller = Context.Reference<CallerValue>("@tape-deck/core/Caller", {
  defaultValue: () => USER,
});

const SHORT_SESSION = 8;

export const sessionLabel = (caller: AgentCallerValue) =>
  `agent: ${caller.client} session ${caller.session.slice(0, SHORT_SESSION)}`;
