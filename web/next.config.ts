import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@sandbag/sdk"],
  reactStrictMode: true,
  poweredByHeader: false,
  turbopack: {
    // The wallet SDK's node entry pulls in server-only payment tooling we never use; SSR gets the browser build.
    resolveAlias: { "@base-org/account": "@base-org/account/browser" },
  },
};

export default config;
