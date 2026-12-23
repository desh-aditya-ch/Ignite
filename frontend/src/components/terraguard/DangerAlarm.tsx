"use client";

import { Siren, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { plain } from "./ui";

export type Alert = {
  alert_id: string; zone_id: string; zone_label: string; reasons: string[]; quotes: string[]; created_at: string; test?: boolean;
};

/* ------------------------------------------------------------------ Siren (Web Audio, no sound file) */

let ctx: AudioContext | null = null;
/** Browsers only allow sound after a click. Create the audio context on the first click anywhere on the page. */
export function primeAudio() {
  if (typeof window === "undefined") return;
  const unlock = () => {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  return () => window.removeEventListener("pointerdown", unlock);
}

/** A two-tone emergency siren: a slow wail alternating with a fast yelp, plus a low horn, through a hard compressor. */
function startSiren(): () => void {
  if (!ctx) ctx = new AudioContext();
  const ac = ctx;
  if (ac.state === "suspended") ac.resume();
  const master = ac.createGain();
  master.gain.value = 0;
  master.gain.linearRampToValueAtTime(1, ac.currentTime + 0.15);
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 0; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.1;
  const shaper = ac.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) { const x = (i / 512) - 1; curve[i] = Math.tanh(3 * x); }
  shaper.curve = curve;
  shaper.connect(comp); comp.connect(master); master.connect(ac.destination);

  // Siren voice: sawtooth + square an octave apart, swept by an LFO.
  const a = ac.createOscillator(); a.type = "sawtooth";
  const b = ac.createOscillator(); b.type = "square";
  const ga = ac.createGain(); ga.gain.value = 0.55;
  const gb = ac.createGain(); gb.gain.value = 0.3;
  a.connect(ga); b.connect(gb); ga.connect(shaper); gb.connect(shaper);
  const lfo = ac.createOscillator(); lfo.type = "triangle"; lfo.frequency.value = 0.45;
  const depthA = ac.createGain(); depthA.gain.value = 420;
  const depthB = ac.createGain(); depthB.gain.value = 210;
  a.frequency.value = 1050; b.frequency.value = 525;
  lfo.connect(depthA); lfo.connect(depthB); depthA.connect(a.frequency); depthB.connect(b.frequency);

  // Low horn pulse under the siren.
  const horn = ac.createOscillator(); horn.type = "square"; horn.frequency.value = 196;
  const hornGain = ac.createGain(); hornGain.gain.value = 0;
  horn.connect(hornGain); hornGain.connect(shaper);

  [a, b, lfo, horn].forEach((o) => o.start());

  // Alternate wail (slow sweep) and yelp (fast sweep) every 3.2 s, and pulse the horn.
  let yelp = false;
  const mode = window.setInterval(() => {
    yelp = !yelp;
    lfo.frequency.setTargetAtTime(yelp ? 6 : 0.45, ac.currentTime, 0.05);
  }, 3200);
  const pulse = window.setInterval(() => {
    const t = ac.currentTime;
    hornGain.gain.cancelScheduledValues(t);
    hornGain.gain.setValueAtTime(0.0, t);
    hornGain.gain.linearRampToValueAtTime(0.45, t + 0.02);
    hornGain.gain.setValueAtTime(0.45, t + 0.28);
    hornGain.gain.linearRampToValueAtTime(0.0, t + 0.32);
  }, 800);

  return () => {
    window.clearInterval(mode); window.clearInterval(pulse);
    const t = ac.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(0, t + 0.12);
    window.setTimeout(() => { [a, b, lfo, horn].forEach((o) => { try { o.stop(); } catch { /* already stopped */ } }); master.disconnect(); }, 200);
  };
}

/* ------------------------------------------------------------------ Full-screen alarm */

export function DangerAlarm({ alerts, onAck }: { alerts: Alert[]; onAck: (a: Alert) => void }) {
  const a = alerts[0];
  const [muted, setMuted] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const active = !!a && !muted;

  useEffect(() => {
    if (!active) return;
    stop.current = startSiren();
    if ("vibrate" in navigator && navigator.userActivation?.hasBeenActive) navigator.vibrate([600, 200, 600, 200, 600]);
    const title = document.title;
    let on = false;
    const flash = window.setInterval(() => { on = !on; document.title = on ? "DANGER REPORTED" : title; }, 700);
    return () => { stop.current?.(); stop.current = null; window.clearInterval(flash); document.title = title; };
  }, [active, a?.alert_id]);

  if (!a) return null;
  const time = new Date(a.created_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return (
    <div role="alertdialog" aria-live="assertive" aria-label={`Danger reported in ${a.zone_label}`}
      className="tg-alarm fixed inset-0 z-[3000] grid place-items-center p-4">
      <div className="relative w-[min(720px,100%)] overflow-hidden rounded-[24px] border-2 border-[#ff3b30] bg-[#140606]/95 p-7 shadow-[0_0_120px_rgba(255,59,48,0.55)] md:p-9">
        <div className="tg-alarm-bar absolute inset-x-0 top-0 h-2" />
        <div className="flex items-start gap-5">
          <span className="tg-alarm-icon grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-[#ff3b30] text-white"><Siren size={34} /></span>
          <div className="min-w-0">
            <div className="text-xs font-medium uppercase tracking-[0.2em] text-[#ff8a80]">{a.test ? "Alarm test" : "Alert for the disaster control room"}</div>
            <h2 className="mt-1 text-[34px] font-semibold leading-tight tracking-tight text-white md:text-[42px]">Danger reported</h2>
            <div className="mt-1 text-[18px] text-white/85">{a.zone_label} <span className="text-white/50">· zone {a.zone_id} · {time}</span></div>
          </div>
        </div>
        <ul className="mt-6 space-y-1.5">
          {a.reasons.map((r) => <li key={r} className="flex gap-2 text-[15px] text-white"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff3b30]" />{plain(r)}</li>)}
        </ul>
        {a.quotes.length > 0 && (
          <div className="mt-5 space-y-2">
            <div className="text-xs text-white/50">What the local contact said</div>
            {a.quotes.map((q) => <blockquote key={q} className="border-l-2 border-[#ff3b30] pl-3 text-[15px] leading-relaxed text-white/90">&ldquo;{q}&rdquo;</blockquote>)}
          </div>
        )}
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <button onClick={() => onAck(a)} className="h-12 rounded-xl bg-white px-6 text-[15px] font-semibold text-[#140606] hover:bg-white/90">
            Acknowledge and stop alarm
          </button>
          <button onClick={() => setMuted((m) => !m)} className="flex h-12 items-center gap-2 rounded-xl border border-white/25 px-4 text-[14px] text-white hover:border-white/50">
            {muted ? <Volume2 size={16} /> : <VolumeX size={16} />}{muted ? "Sound on" : "Mute"}
          </button>
          {alerts.length > 1 && <span className="text-xs text-white/60">{alerts.length - 1} more alert{alerts.length > 2 ? "s" : ""} waiting</span>}
        </div>
        <p className="mt-5 text-[11px] leading-relaxed text-white/45">
          Raised automatically from the verification answer. A person must confirm before any team is sent; TerraGuard never dispatches on its own.
        </p>
      </div>
    </div>
  );
}
