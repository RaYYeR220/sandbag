export * from "./abi.ts";
export * from "./deployments.ts";
export * from "./spec.ts";
export * from "./metrics.ts";
export * from "./math.ts";

export const POSITION = { NO: 0, YES: 1 } as const;
export const positionId = (marketId: bigint, outcome: 0 | 1): bigint => (marketId << 1n) | BigInt(outcome);

export const RESOLUTION = ["UNRESOLVED", "NO_WINS", "YES_WINS", "INVALID"] as const;
export const EVENT_STATUS = ["NONE", "SCHEDULED", "SETTLED", "INVALID"] as const;
export const ASSERTION_STATE = ["NONE", "PENDING", "DISPUTED", "ESCALATED", "ACCEPTED", "OVERTURNED"] as const;

