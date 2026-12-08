import { PageHead } from "@/components/ui";

/** Same boxes as the markets page, so the real content replaces them without a jump. */
export default function Loading() {
  return (
    <main className="wrap page" aria-busy="true" aria-label="Loading markets">
      <PageHead
        eyebrow="Markets"
        title="Every print, as a ladder."
        lead="One event per earnings release. Each line pays $1 if the reported figure clears it. Trading closes before the report."
      />
      <div className="card h-[180px] p-6">
        <span className="skel inline-block h-[14px] w-[120px]" />
        <span className="skel mt-4 block h-[22px] w-[60%]" />
        <span className="skel mt-3 block h-[14px] w-[80%]" />
      </div>
      <section className="mt-12">
        <span className="skel inline-block h-[14px] w-[160px]" />
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card mcard">
              <div className="flex items-center gap-3">
                <span className="skel inline-block h-[26px] w-[56px]" />
                <span className="skel inline-block h-[14px] w-[72px]" />
              </div>
              <span className="skel mt-4 block h-[12px] w-[55%]" />
              <div className="mt-4 grid gap-3">
                {[0, 1, 2, 3].map((j) => (
                  <span key={j} className="skel block h-[16px]" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
