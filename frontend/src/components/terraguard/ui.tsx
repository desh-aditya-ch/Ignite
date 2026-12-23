"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import Link from "next/link";
import { useRef } from "react";

import CountUp from "@/components/CountUp";

gsap.registerPlugin(useGSAP);

/** Model-written text can contain em dashes (or en dashes used as them); the product copy rules forbid them. */
export function plain(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/^([ \t]*)[\u2013\u2014][ \t]+/gm, "$1- ") // dash used as a list bullet
    .replace(/[ \t]*\u2014[ \t]*/g, ", ") // em dash anywhere
    .replace(/[ \t]+\u2013[ \t]+/g, ", "); // spaced en dash used as an em dash (ranges like 35.75\u201365.75 stay)
}

export const QUEUE = {
  response_review: { label: "Response review", color: "var(--tg-red)", hex: "#ef4b3f" },
  verification: { label: "Verify first", color: "var(--tg-orange)", hex: "#f59a2f" },
  monitor: { label: "Monitor", color: "var(--tg-faint)", hex: "#646b73" },
} as const;

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <span className="grid place-items-center rounded-xl bg-[var(--tg-raised)]" style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" width={size * 0.62} height={size * 0.62} aria-hidden>
        <path d="M32 12 48 19v12c0 10.5-6.8 18.6-16 21-9.2-2.4-16-10.5-16-21V19z" fill="none" stroke="#eef0f2" strokeWidth="4" strokeLinejoin="round" />
        <path d="M22 34c3.3-2.6 6.7-2.6 10 0s6.7 2.6 10 0" fill="none" stroke="#5eeaff" strokeWidth="4" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function Panel({ children, className = "", ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`rounded-2xl border border-[var(--tg-line)] bg-[var(--tg-panel)] ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function IconButton({ label, active, onClick, children, href, disabled }: {
  label: string; active?: boolean; onClick?: () => void; children: React.ReactNode; href?: string; disabled?: boolean;
}) {
  const cls = `group relative grid h-10 w-10 place-items-center rounded-xl border transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-35 ${
    active ? "border-white bg-white text-[#111]" : "border-[var(--tg-line)] bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"
  }`;
  const tip = (
    <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-md border border-[var(--tg-line)] bg-[var(--tg-raised)] px-2 py-1 text-xs text-[var(--tg-text)] opacity-0 transition-opacity group-hover:opacity-100">
      {label}
    </span>
  );
  if (href) return <Link href={href} aria-label={label} className={cls}>{children}{tip}</Link>;
  return <button type="button" aria-label={label} className={cls} onClick={onClick} disabled={disabled}>{children}{tip}</button>;
}

export function Tabs<T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist">
      {items.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={`h-9 rounded-lg px-3.5 text-[13px] transition-colors duration-200 ${
            value === k ? "bg-white font-medium text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"
          }`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Num({ value, decimals = 0, suffix = "", className = "" }: { value: number; decimals?: number; suffix?: string; className?: string }) {
  return <CountUp to={value} decimals={decimals} separator="," duration={1.1} suffix={suffix} className={`tg-num ${className}`} trigger="load" />;
}

/** Ring gauge in the style of the reference: 300 degree arc, coloured progress, thin needle. */
export function Ring({ value, max = 100, color, size = 104 }: { value: number; max?: number; color: string; size?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const r = 42, c = 2 * Math.PI * r, arc = c * (300 / 360);
  const frac = Math.max(0, Math.min(1, value / max));
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(ref.current!.querySelector(".prog"), { strokeDashoffset: arc }, { strokeDashoffset: arc * (1 - frac), duration: 1.2, ease: "power3.out", delay: 0.25 });
      gsap.fromTo(ref.current!.querySelector(".needle"), { rotate: 0 }, { rotate: 300 * frac, duration: 1.2, ease: "power3.out", delay: 0.25, svgOrigin: "50 50" });
    });
    mm.add("(prefers-reduced-motion: reduce)", () => {
      gsap.set(ref.current!.querySelector(".prog"), { strokeDashoffset: arc * (1 - frac) });
      gsap.set(ref.current!.querySelector(".needle"), { rotate: 300 * frac, svgOrigin: "50 50" });
    });
  }, { dependencies: [frac], scope: ref });
  return (
    <svg ref={ref} viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <g transform="rotate(120 50 50)">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="3" strokeDasharray={`${arc} ${c}`} strokeLinecap="round" />
        <circle className="prog" cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="3" strokeDasharray={`${arc} ${c}`} strokeDashoffset={arc} strokeLinecap="round" />
      </g>
      <g className="needle" transform="rotate(0 50 50)">
        <line x1="50" y1="50" x2={50 + 30 * Math.cos((120 * Math.PI) / 180)} y2={50 + 30 * Math.sin((120 * Math.PI) / 180)} stroke="rgba(255,255,255,0.55)" strokeWidth="1" />
      </g>
    </svg>
  );
}

/** Thin bar histogram with two marker pins (min and max), like the reference intensity strip. */
export function Histogram({ values, colors, labels }: { values: number[]; colors: string[]; labels: [string, string, number, number] }) {
  const max = Math.max(1, ...values);
  const [loLabel, hiLabel, loIdx, hiIdx] = labels;
  return (
    <div className="relative">
      <div className="flex h-16 items-end gap-[3px]">
        {values.map((v, i) => (
          <div key={i} className="relative flex h-full flex-1 items-end">
            {(i === loIdx || i === hiIdx) && (
              <span className="absolute -top-1 left-1/2 h-[calc(100%+4px)] w-px -translate-x-1/2 border-l border-dashed border-white/35">
                <span className="absolute -top-1 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[3px] border-b-[5px] border-x-transparent border-b-white/80" />
              </span>
            )}
            <div data-a="bar" className="w-full rounded-[1px]" style={{ height: `${Math.max(4, (v / max) * 100)}%`, background: colors[i] }} />
          </div>
        ))}
      </div>
      <div className="relative mt-1.5 h-4 text-[11px] text-[var(--tg-faint)] tg-num">
        <span className="absolute -translate-x-1/2" style={{ left: `${((loIdx + 0.5) / values.length) * 100}%` }}>{loLabel}</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${((hiIdx + 0.5) / values.length) * 100}%` }}>{hiLabel}</span>
      </div>
    </div>
  );
}

export function SparkBars({ items }: { items: { v: number; color: string; title: string }[] }) {
  const max = Math.max(1, ...items.map((i) => i.v));
  return (
    <div className="flex h-12 items-end gap-[3px]">
      {items.map((it, i) => (
        <div key={i} title={it.title} data-a="bar" className="flex-1 rounded-[3px]" style={{ height: `${Math.max(14, (it.v / max) * 100)}%`, background: it.color }} />
      ))}
    </div>
  );
}

export function Line({ value, color }: { value: number; color: string }) {
  return (
    <div className="h-[3px] w-full rounded-full bg-white/[0.08]">
      <div data-a="grow" className="h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, value * 100))}%`, background: color }} />
    </div>
  );
}

export function Dot({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs" style={{ color }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
      {children}
    </span>
  );
}

export function Tag({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="rounded-md px-1.5 py-0.5 text-[11px]" style={{ color, background: `color-mix(in oklab, ${color} 16%, transparent)` }}>
      {children}
    </span>
  );
}

/** Page-load sequence used on every page: frame settles, blocks rise out of a light blur, bars grow. */
export function useEntrance(scope: React.RefObject<HTMLElement | null>, ready: boolean) {
  useGSAP(() => {
    if (!ready || !scope.current) return;
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.from("[data-a='frame']", { opacity: 0, scale: 0.985, filter: "blur(10px)", duration: 0.7, clearProps: "filter,transform,opacity" })
        .from("[data-a='rise']", { opacity: 0, y: 14, filter: "blur(8px)", duration: 0.6, stagger: 0.06, clearProps: "filter,transform,opacity" }, "-=0.35")
        .from("[data-a='map']", { opacity: 0.2, filter: "blur(16px)", duration: 1.1, clearProps: "filter,opacity" }, "<")
        .from("[data-a='bar']", { scaleY: 0, transformOrigin: "50% 100%", duration: 0.6, stagger: 0.008 }, "-=0.8")
        .from("[data-a='grow']", { scaleX: 0, transformOrigin: "0% 50%", duration: 0.8 }, "<");
    });
  }, { scope, dependencies: [ready] });
}

/**
 * Danger level of a zone for the red / yellow / green view: the midpoint of its priority score (0 to 100).
 * Fixed bands so colours mean the same in every area: red 50 and above, yellow 30 to 49, green below 30.
 */
export const DANGER = {
  red: { color: "#ef4b3f", label: "High danger", min: 50 },
  yellow: { color: "#e9c23d", label: "Moderate", min: 30 },
  green: { color: "#3ecf8e", label: "Low", min: 0 },
} as const;
export type DangerLevel = keyof typeof DANGER;

export function danger(r: { score_low: number; score_high: number }): { pct: number; level: DangerLevel; color: string; label: string } {
  const pct = Math.round((r.score_low + r.score_high) / 2);
  const level: DangerLevel = pct >= DANGER.red.min ? "red" : pct >= DANGER.yellow.min ? "yellow" : "green";
  return { pct, level, color: DANGER[level].color, label: DANGER[level].label };
}
