import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { contract, hostContract } from "./contract";

export default function scorro(bb: BbPluginApi) {
  const client = bb.hosts.experimental_client({ contract: hostContract });
  bb.rpc.register(contract, {
    async redeem({ hostId, ticket }, context) {
      if (context.experimental_caller.kind !== "client") throw Error("Snapshot unavailable");
      try {
        return await client.call("redeem", { ticket }, {
          hostId, signal: context.experimental_signal, timeoutMs: 12000,
        });
      } catch {
        throw Error("Snapshot unavailable");
      }
    },
  });
}
