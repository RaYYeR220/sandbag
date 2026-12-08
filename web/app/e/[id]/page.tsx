import { notFound } from "next/navigation";
import { verifySpec, type EventSpec } from "@sandbag/sdk";
import { api } from "@/lib/api";
import { challengeWindow } from "@/lib/chain";
import { EventView } from "@/components/EventView";

export const dynamic = "force-dynamic";

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  let detail;
  try {
    detail = await api.event(id);
  } catch {
    notFound();
  }
  let spec: EventSpec | null = null;
  let ok = false;
  if (detail.event.specURI) {
    try {
      const v = verifySpec(detail.event.specURI, detail.event.specHash);
      spec = v.spec;
      ok = v.ok;
    } catch {
      spec = null;
    }
  }
  const { specURI: _omit, ...event } = detail.event;
  const cw = await challengeWindow();
  return <EventView initial={{ ...detail, event }} spec={spec} specOk={ok} challengeWindow={cw} serverNow={Math.floor(Date.now() / 1000)} />;
}
