"use client";

import { useSyncExternalStore } from "react";
import { useAccount } from "wagmi";

const noop = () => () => {};

/** false while React hydrates (it reads the server snapshot), true on every render after. */
export const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

/**
 * The connected address, but only once hydration is over. wagmi can reconnect an already-authorised wallet between
 * the layout's hydration and a later Suspense boundary's (the page under loading.tsx); reading the live store there
 * would render a signed-in tree over signed-out server HTML.
 */
export function useWalletAddress() {
  const { address } = useAccount();
  return useHydrated() ? address : undefined;
}
