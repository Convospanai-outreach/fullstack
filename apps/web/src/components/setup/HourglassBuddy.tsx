"use client";

import { useEffect, useRef, useState } from "react";
import { FUNNEL_PATH, HoloFunnel } from "@/components/brand/HoloFunnel";
import {
  BUDDY_NAME,
  CHEERS,
  ERROR_LINES,
  SAVING_LINE,
  STEP_TIPS,
  milestoneLine,
  pickLine,
  sandLevel,
  type BuddyMood,
} from "@/lib/setupBuddyTips";

const MIN_KEY = "cmf.setup.buddy.minimised";

type Props = {
  stepId: number;
  /** Overall setup completion, 0..100. */
  completion: number;
  /** How many visible steps are complete; a rise means the user just finished one. */
  completedCount: number;
  saving: boolean;
  errorMessage: string | null;
};

function Mouth({ mood }: { mood: BuddyMood }) {
  const common = { fill: "none", stroke: "#67E8F9", strokeWidth: 2.4, strokeLinecap: "round" as const };
  if (mood === "cheer") return <path d="M50 56 Q60 70 70 56 Z" fill="#67E8F9" stroke="#67E8F9" strokeWidth={2} strokeLinejoin="round" />;
  if (mood === "happy") return <path d="M51 57 Q60 66 69 57" {...common} />;
  if (mood === "concerned") return <path d="M52 63 Q60 57 68 63" {...common} />;
  if (mood === "thinking") return <ellipse cx="60" cy="60" rx="3" ry="3.4" fill="#67E8F9" />;
  return <path d="M53 59 Q60 63 67 59" {...common} />;
}

export function HourglassBuddy({ stepId, completion, completedCount, saving, errorMessage }: Props) {
  const [minimised, setMinimised] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [blink, setBlink] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);
  const [spins, setSpins] = useState(0);
  const [burst, setBurst] = useState<{ mood: BuddyMood; line: string } | null>(null);
  const [announce, setAnnounce] = useState("");
  const previous = useRef({ completedCount, completion });
  const burstTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    try {
      setMinimised(window.localStorage.getItem(MIN_KEY) === "1");
    } catch {
      /* storage blocked: stay expanded */
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduceMotion(query.matches);
    const onChange = () => setReduceMotion(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // Blink every few seconds.
  useEffect(() => {
    if (reduceMotion || minimised) return;
    let open: number | undefined;
    let close: number | undefined;
    const schedule = () => {
      open = window.setTimeout(() => {
        setBlink(true);
        close = window.setTimeout(() => {
          setBlink(false);
          schedule();
        }, 140);
      }, 2800 + Math.random() * 2600);
    };
    schedule();
    return () => {
      window.clearTimeout(open);
      window.clearTimeout(close);
    };
  }, [reduceMotion, minimised]);

  // A new step starts from its first tip.
  useEffect(() => setTipIndex(0), [stepId]);

  // React to progress: a finished step gets a cheer, crossing 50% or 100% gets a bigger one.
  useEffect(() => {
    const before = previous.current;
    previous.current = { completedCount, completion };
    if (completedCount <= before.completedCount) return;
    const milestone = milestoneLine(before.completion, completion);
    const line = milestone ?? pickLine(CHEERS, completedCount);
    setBurst({ mood: milestone ? "cheer" : "happy", line });
    setAnnounce(line);
    window.clearTimeout(burstTimer.current);
    burstTimer.current = window.setTimeout(() => setBurst(null), milestone ? 6500 : 4000);
  }, [completedCount, completion]);

  useEffect(() => () => window.clearTimeout(burstTimer.current), []);

  const tips = STEP_TIPS[stepId] ?? [];
  let mood: BuddyMood = "idle";
  let line = tips[tipIndex % Math.max(1, tips.length)] ?? `${BUDDY_NAME} is here if you need a hand.`;
  if (saving) {
    mood = "thinking";
    line = SAVING_LINE;
  } else if (errorMessage) {
    mood = "concerned";
    line = pickLine(ERROR_LINES, stepId);
  } else if (burst) {
    mood = burst.mood;
    line = burst.line;
  }

  const level = sandLevel(completion);
  // The funnel fills from the spout up as setup completes; it keeps pouring until it's full.
  const streaming = level < 1;

  function setMin(value: boolean) {
    setMinimised(value);
    try {
      window.localStorage.setItem(MIN_KEY, value ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  function poke() {
    if (tips.length > 1) setTipIndex((i) => (i + 1) % tips.length);
    if (!reduceMotion) setSpins((n) => n + 1);
  }

  if (minimised) {
    return (
      <button
        type="button"
        onClick={() => setMin(false)}
        className="mt-4 inline-flex items-center gap-2 rounded-full border border-foreground/10 px-3 py-1.5 text-xs font-semibold text-foreground/80 transition hover:bg-foreground/5 hover:text-foreground"
        aria-label={`Show ${BUDDY_NAME}, your setup helper`}
      >
        <svg viewBox="0 0 120 160" className="h-5 w-4" aria-hidden="true">
          <path d={FUNNEL_PATH} fill="#1E2A3F" stroke="#67E8F9" strokeWidth={6} />
        </svg>
        Show {BUDDY_NAME}
      </button>
    );
  }

  return (
    <div className="mt-4 flex items-start gap-3" data-mood={mood}>
      <button
        type="button"
        onClick={poke}
        className="shrink-0 rounded-lg p-1 outline-none transition hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-primary/40"
        aria-label={`${BUDDY_NAME}, your setup helper. Press for another tip.`}
      >
        <HoloFunnel
          level={level}
          pouring={streaming || saving}
          reduceMotion={reduceMotion}
          readout={`${Math.round(level * 100)}%`}
          className={`h-24 w-[4.5rem] lg:h-28 lg:w-[5.25rem] ${mood === "cheer" && !reduceMotion ? "animate-bounce" : ""}`}
          style={{
            transform: `rotate(${spins * 360}deg)`,
            transition: reduceMotion ? "none" : "transform 700ms cubic-bezier(.4,1.4,.6,1)",
          }}
        >
          {/* LED visor face on the bowl */}
          <g filter="drop-shadow(0 0 2px #67E8F9)">
            {mood === "happy" || mood === "cheer" ? (
              <>
                <path d="M45 50 Q50 44 55 50" fill="none" stroke="#67E8F9" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M65 50 Q70 44 75 50" fill="none" stroke="#67E8F9" strokeWidth="2.6" strokeLinecap="round" />
              </>
            ) : (
              <>
                <rect x={mood === "thinking" ? 46 : 44} y={mood === "thinking" ? 42 : 44} width="11" height={blink ? 1.4 : 6} rx="2" fill="#67E8F9" />
                <rect x={mood === "thinking" ? 66 : 64} y={mood === "thinking" ? 42 : 44} width="11" height={blink ? 1.4 : 6} rx="2" fill="#67E8F9" />
              </>
            )}
            {mood === "concerned" && (
              <>
                <path d="M43 39 L56 42" stroke="#F87171" strokeWidth="2" strokeLinecap="round" />
                <path d="M77 39 L64 42" stroke="#F87171" strokeWidth="2" strokeLinecap="round" />
              </>
            )}
            <Mouth mood={mood} />
          </g>
        </HoloFunnel>
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">{BUDDY_NAME}</p>
          <button
            type="button"
            onClick={() => setMin(true)}
            className="rounded px-1 text-xs text-muted-foreground transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label={`Hide ${BUDDY_NAME}`}
          >
            Hide
          </button>
        </div>
        <p className="mt-1 rounded-lg rounded-tl-none bg-card/80 px-3 py-2 text-sm leading-snug text-foreground">{line}</p>
      </div>

      <span className="sr-only" role="status" aria-live="polite">{announce}</span>
    </div>
  );
}
