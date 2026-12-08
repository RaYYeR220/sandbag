import { PageHead } from "@/components/ui";

export default function Loading() {
  return (
    <main className="wrap page" aria-busy="true" aria-label="Loading usage">
      <PageHead eyebrow="Usage" title="Usage, from the chain" lead="Every number on this page is computed from contract events, not from a database we write to." />
      <div className="card grid grid-cols-2 gap-px overflow-hidden sm:grid-cols-4" style={{ background: "var(--sb-line)" }}>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="bg-ground p-5 sm:p-6">
            <span className="skel inline-block h-[12px] w-[70%]" />
            <span className="skel mt-3 block h-[26px] w-[55%]" />
            <span className="skel mt-2 block h-[12px] w-[40%]" />
          </div>
        ))}
      </div>
      <span className="skel mt-12 inline-block h-[14px] w-[120px]" />
      <div className="card mt-3 h-[220px]" />
    </main>
  );
}
