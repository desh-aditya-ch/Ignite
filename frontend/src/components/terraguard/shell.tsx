import Link from "next/link";

/** Soft, out-of-focus field behind the app frame, in the reference's olive, teal and amber. */
export function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-0 overflow-hidden bg-[#1d2a22]">
      <div className="absolute -left-[15%] -top-[20%] h-[70vh] w-[60vw] rounded-full bg-[#5d7a3a] opacity-70 blur-[120px]" />
      <div className="absolute -right-[10%] top-[-10%] h-[60vh] w-[55vw] rounded-full bg-[#1d3a4a] opacity-90 blur-[120px]" />
      <div className="absolute -bottom-[25%] left-[10%] h-[60vh] w-[50vw] rounded-full bg-[#8a8a32] opacity-60 blur-[130px]" />
      <div className="absolute -bottom-[20%] -right-[10%] h-[60vh] w-[45vw] rounded-full bg-[#a8642a] opacity-60 blur-[130px]" />
      <div className="absolute inset-0 bg-black/25" />
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative mt-6 flex flex-wrap items-center justify-between gap-3 px-2 text-xs text-white/60">
      <span>© 2026 TerraGuard. Built for IGNITE 2026, problem statement 4.</span>
      <nav className="flex items-center gap-5">
        <Link href="/privacy" className="hover:text-white">Privacy policy</Link>
        <Link href="/terms" className="hover:text-white">Terms and conditions</Link>
        <a href="https://github.com/desh-aditya-ch/Ignite" className="hover:text-white" target="_blank" rel="noreferrer">Source code</a>
      </nav>
    </footer>
  );
}

/** Frame used by the text pages (privacy, terms). */
export function DocPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <Backdrop />
      <div className="relative mx-auto max-w-[920px] px-3 py-6 md:px-8 md:py-10">
        <div className="tg-enter rounded-[28px] border border-white/[0.06] bg-[var(--tg-frame)] p-6 shadow-[0_40px_120px_rgba(0,0,0,0.45)] md:p-12">
          <Link href="/" className="text-xs text-[var(--tg-muted)] hover:text-white">TerraGuard</Link>
          <h1 className="mt-6 text-[40px] font-light leading-tight tracking-tight">{title}</h1>
          <p className="mt-2 text-xs text-[var(--tg-faint)]">Last updated {updated}</p>
          <div className="tg-doc mt-10 space-y-8 text-[14px] leading-relaxed text-[var(--tg-muted)]">{children}</div>
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}

export function DocSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-[17px] font-normal text-[var(--tg-text)]">{title}</h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}
