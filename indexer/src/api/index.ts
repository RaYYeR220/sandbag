import { db } from "ponder:api";
import schema from "ponder:schema";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { graphql, and, asc, count, desc, eq, inArray, sql, sum } from "ponder";

const app = new Hono();
app.use("*", cors());
// Read-only, curated routes plus GraphQL (depth-limited by Ponder). No raw SQL endpoint is exposed.
app.use("/graphql", graphql({ db, schema }));

/** bigint-safe JSON */
const json = (c: { body: (b: string, s?: number, h?: Record<string, string>) => Response }, data: unknown, maxAge = 5) =>
  c.body(
    JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    200,
    { "content-type": "application/json", "cache-control": `public, max-age=${maxAge}` },
  );

app.get("/stats", async (c) => {
  const [accounts] = await db.select({ n: count() }).from(schema.account);
  const [traders] = await db.select({ n: count() }).from(schema.account).where(sql`${schema.account.trades} > 0`);
  const [trades] = await db
    .select({ n: count(), volume: sum(schema.trade.collateral), fees: sum(schema.trade.fee) })
    .from(schema.trade);
  const [attributed] = await db.select({ n: count() }).from(schema.trade).where(eq(schema.trade.attributed, true));
  const [markets] = await db.select({ n: count(), lp: sum(schema.market.liquidityAdded) }).from(schema.market);
  const [events] = await db.select({ n: count() }).from(schema.earningsEvent);
  const [settled] = await db
    .select({ n: count() })
    .from(schema.earningsEvent)
    .where(eq(schema.earningsEvent.status, "SETTLED"));
  const [assertions] = await db.select({ n: count() }).from(schema.assertion);
  const [disputes] = await db
    .select({ n: count() })
    .from(schema.assertion)
    .where(sql`${schema.assertion.disputer} is not null`);
  const [redeemed] = await db.select({ total: sum(schema.account.redeemed) }).from(schema.account);
  const daily = await db.select().from(schema.dailyStat).orderBy(asc(schema.dailyStat.day));
  const recent = await db.select().from(schema.trade).orderBy(desc(schema.trade.timestamp)).limit(25);
  return json(c, {
    totals: {
      accounts: accounts?.n ?? 0,
      traders: traders?.n ?? 0,
      trades: trades?.n ?? 0,
      attributedTrades: attributed?.n ?? 0,
      volume: trades?.volume ?? "0",
      fees: trades?.fees ?? "0",
      liquidityProvided: markets?.lp ?? "0",
      markets: markets?.n ?? 0,
      events: events?.n ?? 0,
      eventsSettled: settled?.n ?? 0,
      assertions: assertions?.n ?? 0,
      disputes: disputes?.n ?? 0,
      redeemed: redeemed?.total ?? "0",
    },
    daily,
    recent,
  });
});

app.get("/events", async (c) => {
  const events = await db.select().from(schema.earningsEvent).orderBy(asc(schema.earningsEvent.expectedReportTime));
  const markets = await db.select().from(schema.market).orderBy(asc(schema.market.threshold));
  const values = await db.select().from(schema.reportedValue);
  const assertions = await db.select().from(schema.assertion).orderBy(asc(schema.assertion.id));
  return json(
    c,
    events.map((e) => {
      const last = assertions.filter((a) => a.eventId === e.id).at(-1);
      return {
        ...e,
        specURI: undefined, // large; served by /events/:id
        markets: markets.filter((m) => m.eventId === e.id),
        values: values.filter((v) => v.eventId === e.id),
        latestAssertion: last
          ? { id: last.id, state: last.state, assertedAt: last.assertedAt, disputedAt: last.disputedAt ?? null }
          : null,
      };
    }),
  );
});

app.get("/events/:id", async (c) => {
  const id = BigInt(c.req.param("id"));
  const [event] = await db.select().from(schema.earningsEvent).where(eq(schema.earningsEvent.id, id));
  if (!event) return c.json({ error: "not found" }, 404);
  const markets = await db
    .select()
    .from(schema.market)
    .where(eq(schema.market.eventId, id))
    .orderBy(asc(schema.market.threshold));
  const values = await db.select().from(schema.reportedValue).where(eq(schema.reportedValue.eventId, id));
  const assertions = await db
    .select()
    .from(schema.assertion)
    .where(eq(schema.assertion.eventId, id))
    .orderBy(asc(schema.assertion.id));
  const trades = await db
    .select()
    .from(schema.trade)
    .where(eq(schema.trade.eventId, id))
    .orderBy(asc(schema.trade.timestamp))
    .limit(2000);
  return json(c, { event, markets, values, assertions, trades });
});

app.get("/accounts/:address", async (c) => {
  const address = c.req.param("address").toLowerCase() as `0x${string}`;
  const positions = await db.select().from(schema.position).where(eq(schema.position.account, address));
  const ids = positions.map((p) => p.marketId);
  const markets = ids.length ? await db.select().from(schema.market).where(inArray(schema.market.id, ids)) : [];
  const eventIds = [...new Set(markets.map((m) => m.eventId))];
  const events = eventIds.length
    ? await db.select().from(schema.earningsEvent).where(inArray(schema.earningsEvent.id, eventIds))
    : [];
  const trades = await db
    .select()
    .from(schema.trade)
    .where(and(eq(schema.trade.trader, address)))
    .orderBy(desc(schema.trade.timestamp))
    .limit(200);
  const [acct] = await db.select().from(schema.account).where(eq(schema.account.address, address));
  return json(c, { account: acct ?? null, positions, markets, events: events.map((e) => ({ ...e, specURI: undefined })), trades }, 2);
});

export default app;
