/** The event page's frame (header, ladder, bet panel) as skeletons while the server reads the indexer. */
export default function Loading() {
  return (
    <div className="wrap page" aria-busy="true" aria-label="Loading event">
      <div className="page-head">
        <div>
          <div className="flex items-center gap-3">
            <span className="skel inline-block h-[26px] w-[56px]" />
            <span className="skel inline-block h-[14px] w-[120px]" />
          </div>
          <span className="skel mt-3 block h-[44px] w-[min(520px,80vw)]" />
        </div>
        <div className="grid w-full grid-cols-2 gap-x-6 gap-y-5 sm:w-auto sm:grid-cols-3 sm:gap-x-10">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <span className="skel inline-block h-[12px] w-[110px]" />
              <span className="skel mt-2 block h-[18px] w-[90px]" />
            </div>
          ))}
        </div>
      </div>
      <div className="ev-grid">
        <section className="ev-ladder">
          <span className="skel mb-3 inline-block h-[14px] w-[96px]" />
          <div className="card rowlist overflow-hidden">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex h-[52px] items-center gap-4 px-5">
                <span className="skel inline-block h-[16px] w-[40%]" />
                <span className="skel ml-auto inline-block h-[16px] w-[28%]" />
              </div>
            ))}
          </div>
        </section>
        <aside className="ev-side">
          <div className="card p-5">
            <span className="skel inline-block h-[12px] w-[96px]" />
            <span className="skel mt-5 block h-[60px]" />
            <span className="skel mt-5 block h-[48px]" />
            <span className="skel mt-5 block h-[48px]" />
            <span className="skel mt-5 block h-[48px]" style={{ borderRadius: 9999 }} />
          </div>
        </aside>
      </div>
    </div>
  );
}
