"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FunnelFace, HoloFunnel } from "@/components/brand/HoloFunnel";
import { BUDDY_NAME } from "@/lib/setupBuddyTips";

// Full-screen intro before the setup wizard: Tick, the funnel, says three lines to set the
// context, filling a third with each one. Shown once per browser.
export const SETUP_INTRO_LINES = [
    "Let's Craft Your Funnel",
    "Let's power up your engine",
    "Answer a few questions, add your domain, integrate your LinkedIn and add your WhatsApp",
] as const;

export const SETUP_INTRO_SEEN_KEY = "cmf_setup_intro_seen";
/** Fired on window when the intro closes, so the sidebar tour can start after it. */
export const SETUP_INTRO_DONE_EVENT = "cmf:setup-intro-done";

export function SetupIntro() {
    const [open, setOpen] = useState(false);
    const [index, setIndex] = useState(0);
    const [typed, setTyped] = useState(0);
    const [reduceMotion, setReduceMotion] = useState(false);

    useEffect(() => {
        try {
            if (!localStorage.getItem(SETUP_INTRO_SEEN_KEY)) setOpen(true);
        } catch {
            // Storage blocked: skip the intro rather than show it on every visit.
        }
        setReduceMotion(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    }, []);

    const line = SETUP_INTRO_LINES[index]!;
    const talking = !reduceMotion && typed < line.length;

    // Type the line out while the mouth moves.
    useEffect(() => {
        if (!open) return;
        if (reduceMotion) {
            setTyped(line.length);
            return;
        }
        setTyped(0);
        const timer = setInterval(() => {
            setTyped((n) => {
                if (n >= line.length) {
                    clearInterval(timer);
                    return n;
                }
                return n + 1;
            });
        }, 32);
        return () => clearInterval(timer);
    }, [open, index, line.length, reduceMotion]);

    function close() {
        setOpen(false);
        try {
            localStorage.setItem(SETUP_INTRO_SEEN_KEY, "true");
        } catch {
            // ignore
        }
        window.dispatchEvent(new Event(SETUP_INTRO_DONE_EVENT));
    }

    function next() {
        if (index < SETUP_INTRO_LINES.length - 1) setIndex(index + 1);
        else close();
    }

    if (!open) return null;
    const last = index === SETUP_INTRO_LINES.length - 1;

    return createPortal(
        <div
            role="dialog"
            aria-modal="true"
            aria-label={`${BUDDY_NAME} introduces setup`}
            className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden bg-background px-6 animate-in fade-in duration-500"
        >
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(45%_45%_at_50%_40%,rgba(194,163,107,.20),transparent_70%),radial-gradient(40%_40%_at_15%_90%,rgba(116,37,58,.35),transparent_70%)]" />

            <div className="relative flex w-full max-w-4xl flex-col items-center gap-8 md:flex-row md:gap-12">
                <HoloFunnel
                    level={(index + 1) / SETUP_INTRO_LINES.length}
                    pouring={!last || talking}
                    reduceMotion={reduceMotion}
                    className="h-60 w-48 shrink-0 sm:h-80 sm:w-60"
                >
                    <FunnelFace mood={last && !talking ? "happy" : "idle"} talking={talking} />
                </HoloFunnel>

                <div className="flex w-full flex-col items-center gap-6 md:items-start">
                    {/* Speech bubble, tail pointing at the funnel */}
                    <div className="relative w-full rounded-2xl border border-primary/40 bg-card/90 px-6 py-6 shadow-2xl backdrop-blur sm:px-8 sm:py-8">
                        <span aria-hidden className="absolute -top-2 left-1/2 h-4 w-4 -translate-x-1/2 rotate-45 border-l border-t border-primary/40 bg-card md:-left-2 md:top-1/2 md:-translate-y-1/2 md:translate-x-0 md:-rotate-45" />
                        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">{BUDDY_NAME}</p>
                        <p className="mt-3 min-h-[2.5em] text-3xl font-semibold leading-tight text-foreground font-display sm:text-5xl" aria-live="polite">
                            <span className="sr-only">{line}</span>
                            <span aria-hidden>{line.slice(0, typed)}</span>
                        </p>
                    </div>

                    <div className="flex w-full items-center justify-between gap-6">
                        <div className="flex items-center gap-2" aria-label={`Line ${index + 1} of ${SETUP_INTRO_LINES.length}`}>
                            {SETUP_INTRO_LINES.map((_, i) => (
                                <span key={i} className={`h-2 rounded-full transition-all ${i === index ? "w-8 bg-primary" : "w-2 bg-foreground/20"}`} />
                            ))}
                        </div>
                        <div className="flex items-center gap-6">
                            <button onClick={close} className="text-sm text-muted-foreground hover:text-foreground">Skip</button>
                            <button onClick={next} className="rounded-xl bg-primary px-6 py-3 text-base font-semibold text-primary-foreground hover:bg-primary/90">
                                {last ? "Start setup" : "Next"}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
}
