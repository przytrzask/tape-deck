import { toRpcGroup } from "@tape-deck/capability/rpc-group";
import { contracts } from "@tape-deck/domain/contracts";
import { Context, Layer } from "effect";
import type { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";

export const RPC_URL = "/rpc";

const { group } = toRpcGroup(contracts);

const make = RpcClient.make(group);

export class TapeDeckRpc extends Context.Service<
  TapeDeckRpc,
  Effect.Success<typeof make>
>()("@tape-deck/web/TapeDeckRpc", { make }) {
  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide(
      RpcClient.layerProtocolHttp({ url: RPC_URL }).pipe(
        Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson])
      )
    )
  );
}
