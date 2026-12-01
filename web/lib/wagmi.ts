import { createConfig, http } from "wagmi";
import { baseAccount, injected } from "wagmi/connectors";
import { chain, RPC_URL } from "./config";

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: [
    baseAccount({ appName: "Sandbag" }),
    injected({ shimDisconnect: true }),
  ],
  transports: { [chain.id]: http(RPC_URL) } as Record<number, ReturnType<typeof http>>,
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
