import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { experimental_execHostFile } from "@get-bb/plugin-sdk/process";
import { hostContract, response } from "./contract";

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    async redeem({ ticket }, context) {
      try {
        // No user-supplied executable, argument, environment, path or working directory.
        const run = experimental_execHostFile("sidelit-host", ["snapshot", "--redeem"], {
          encoding: "utf8", timeout: 10000, maxBuffer: 6 * 4194304 + 65536,
          signal: context.signal,
        });
        run.child.stdin?.on("error", () => {}).end(ticket);
        const { stdout } = await run;
        return response.parse(JSON.parse(stdout));
      } catch {
        throw Error("Snapshot unavailable");
      }
    },
  },
});
