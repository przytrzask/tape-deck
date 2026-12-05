import { Schema } from "effect";

export class ServeFailed extends Schema.TaggedError<
  ServeFailed,
  { readonly brand: unique symbol }
>()("ServeFailed", {
  host: Schema.String,
  port: Schema.Int,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Could not listen on ${this.host}:${String(this.port)}: ${this.reason}. Another process may hold the port, or the address is not on this host. Fix: stop that process (\`lsof -nP -iTCP:${String(this.port)} -sTCP:LISTEN\`) or set \`TAPEDECK_PORT\` / \`TAPEDECK_HOST\`.`;
  }
}
