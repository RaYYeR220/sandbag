import { index, onchainTable, primaryKey, relations } from "ponder";

export const earningsEvent = onchainTable("earnings_event", (t) => ({
  id: t.bigint().primaryKey(),
  stock: t.hex().notNull(),
  ticker: t.text().notNull(),
  fiscalPeriod: t.text().notNull(),
  closeTime: t.integer().notNull(),
  expectedReportTime: t.integer().notNull(),
  deadline: t.integer().notNull(),
  maxDeadline: t.integer().notNull(),
  specHash: t.hex().notNull(),
  specURI: t.text().notNull(),
  status: t.text().notNull(), // SCHEDULED | SETTLED | INVALID
  closedEarlyAt: t.integer(),
  closedEarlyReason: t.text(),
  deadlineReason: t.text(),
  evidenceHash: t.hex(),
  settledAt: t.integer(),
  createdAt: t.integer().notNull(),
  createdTx: t.hex().notNull(),
}));

export const reportedValue = onchainTable(
  "reported_value",
  (t) => ({
    eventId: t.bigint().notNull(),
    metric: t.hex().notNull(),
    value: t.bigint().notNull(),
  }),
  (t) => ({ pk: primaryKey({ columns: [t.eventId, t.metric] }) }),
);

export const market = onchainTable(
  "market",
  (t) => ({
    id: t.bigint().primaryKey(),
    eventId: t.bigint().notNull(),
    metric: t.hex().notNull(),
    threshold: t.bigint().notNull(),
    horizon: t.integer().notNull(),
    feeBps: t.integer().notNull(),
    u: t.bigint().notNull(),
    price: t.bigint().notNull(), // YES price, 1e18
    openingPrice: t.bigint().notNull(),
    volume: t.bigint().notNull(), // collateral traded, 1e6
    fees: t.bigint().notNull(),
    trades: t.integer().notNull(),
    liquidityAdded: t.bigint().notNull(),
    resolution: t.text().notNull(), // UNRESOLVED | NO_WINS | YES_WINS | INVALID
    createdAt: t.integer().notNull(),
  }),
  (t) => ({ byEvent: index().on(t.eventId) }),
);

export const trade = onchainTable(
  "trade",
  (t) => ({
    id: t.text().primaryKey(),
    marketId: t.bigint().notNull(),
    eventId: t.bigint().notNull(),
    trader: t.hex().notNull(),
    outcome: t.integer().notNull(),
    isBuy: t.boolean().notNull(),
    collateral: t.bigint().notNull(),
    tokens: t.bigint().notNull(),
    fee: t.bigint().notNull(),
    priceAfter: t.bigint().notNull(),
    timestamp: t.integer().notNull(),
    txHash: t.hex().notNull(),
    attributed: t.boolean().notNull(), // calldata carries an ERC-8021 builder-code suffix
  }),
  (t) => ({ byMarket: index().on(t.marketId, t.timestamp), byTrader: index().on(t.trader) }),
);

export const position = onchainTable(
  "position",
  (t) => ({
    account: t.hex().notNull(),
    marketId: t.bigint().notNull(),
    yes: t.bigint().notNull(),
    no: t.bigint().notNull(),
    shares: t.bigint().notNull(),
    redeemed: t.bigint().notNull(),
  }),
  (t) => ({ pk: primaryKey({ columns: [t.account, t.marketId] }), byAccount: index().on(t.account) }),
);

export const account = onchainTable("account", (t) => ({
  address: t.hex().primaryKey(),
  firstSeen: t.integer().notNull(),
  firstTx: t.hex().notNull(),
  trades: t.integer().notNull(),
  volume: t.bigint().notNull(),
  provided: t.bigint().notNull(),
  redeemed: t.bigint().notNull(),
}));

export const assertion = onchainTable(
  "assertion",
  (t) => ({
    id: t.bigint().primaryKey(),
    eventId: t.bigint().notNull(),
    asserter: t.hex().notNull(),
    metrics: t.hex().array().notNull(),
    values: t.bigint().array().notNull(),
    evidenceHash: t.hex().notNull(),
    evidenceURI: t.text().notNull(),
    state: t.text().notNull(), // PENDING | DISPUTED | ESCALATED | ACCEPTED | OVERTURNED
    assertedAt: t.integer().notNull(),
    assertedTx: t.hex().notNull(),
    disputer: t.hex(),
    disputedAt: t.integer(),
    umaAssertionId: t.hex(),
    counterValues: t.bigint().array(),
    counterEvidenceURI: t.text(),
    finalizedAt: t.integer(),
    finalizedTx: t.hex(),
  }),
  (t) => ({ byEvent: index().on(t.eventId) }),
);

export const dailyStat = onchainTable("daily_stat", (t) => ({
  day: t.integer().primaryKey(), // unix day
  trades: t.integer().notNull(),
  volume: t.bigint().notNull(),
  newAccounts: t.integer().notNull(),
}));

export const eventRelations = relations(earningsEvent, ({ many }) => ({ markets: many(market), values: many(reportedValue) }));
export const marketRelations = relations(market, ({ one, many }) => ({
  event: one(earningsEvent, { fields: [market.eventId], references: [earningsEvent.id] }),
  trades: many(trade),
}));
export const reportedValueRelations = relations(reportedValue, ({ one }) => ({
  event: one(earningsEvent, { fields: [reportedValue.eventId], references: [earningsEvent.id] }),
}));
export const tradeRelations = relations(trade, ({ one }) => ({
  market: one(market, { fields: [trade.marketId], references: [market.id] }),
}));
