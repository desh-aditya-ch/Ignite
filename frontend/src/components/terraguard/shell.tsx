import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { Logo } from "./ui";

/** One header for the public pages: wordmark home link, two section links and the main action. */
export function SiteHeader() {
  return (
    <header className="flex items-center justify-between gap-3 border-b border-[var(--tg-line)] px-5 py-4 md:px-7">
      <Link href="/" className="flex items-center gap-3">
        <Logo size={36} />
        <span className="text-[15px] font-medium tracking-tight text-[var(--tg-text)]">TerraGuard</span>
      </Link>
      <nav className="flex items-center gap-1 md:gap-2">
        <Link href="/#how" className="hidden h-9 items-center rounded-lg px-3 text-[13px] text-[var(--tg-muted)] transition-colors hover:text-white md:inline-flex">How it works</Link>
        <Link href="/#areas" className="hidden h-9 items-center rounded-lg px-3 text-[13px] text-[var(--tg-muted)] transition-colors hover:text-white md:inline-flex">Areas</Link>
        <Link href="/new" className="ml-2 inline-flex h-9 items-center gap-2 rounded-lg bg-white px-3.5 text-[13px] font-medium text-[#111] transition-colors hover:bg-white/90">
          New area <ArrowRight size={14} />
        </Link>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--tg-line)] pt-6 text-xs text-[var(--tg-faint)] md:mx-7">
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
      <SiteHeader />
      <div className="relative mx-auto max-w-[920px] px-5 pb-8 md:px-7">
        <div className="tg-enter py-10 md:py-14">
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
