"use client";

import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { SETUP_INTRO_DONE_EVENT, SETUP_INTRO_SEEN_KEY } from "@/components/setup/SetupIntro";

// Tour steps — one per sidebar area plus the Help menu. Targets must match real hrefs
// in DashboardSidebar.tsx (scoped to the sidebar nav, since the logo also links to
// /dashboard) or the data-tour hook on WorkspaceHelpPanel.
// Copy is grounded in apps/web/src/lib/featureHelp.ts — see OPEN-83 follow-up.
const TOUR_STEPS = [
    {
        target: "h1",
        content: "Welcome to CraftMyFunnel! Here's a 60-second map of your workspace.",
        position: "bottom",
    },
    {
        target: "aside nav a[href='/dashboard']",
        content: "Home: start here to see what needs you today.",
        position: "right",
    },
    {
        target: "aside nav a[href='/inbox']",
        content: "Inbox: replies to answer and anything waiting for your approval. The badge counts both.",
        position: "right",
    },
    {
        target: "aside nav a[href='/leads']",
        content: "Leads, Campaigns and Pipeline: build your list, reach out, and track deals. Each opens with tabs for its related pages, like Accounts, Automations and Calendar.",
        position: "right",
    },
    {
        target: "aside nav a[href='/templates']",
        content: "Content and Reports: templates, landing pages and playbooks; then ROI, journey and buyer signals.",
        position: "right",
    },
    {
        target: "aside a[href='/settings']",
        content: "Settings: your workspace, mailboxes and integrations, trust controls, team and billing, and personal preferences.",
        position: "right",
    },
    {
        target: "[data-tour='help-panel']",
        content: "Help: explains the page you're on, links to the help center and Labs (beta and advanced tools), and switches the theme.",
        position: "bottom",
    },
];

// Room kept free at the bottom of the window for the fixed "Cookie settings" button (ConsentBanner).
const BOTTOM_GAP = 48;

export default function WelcomeTour() {
    const [stepIndex, setStepIndex] = useState(0);
    const [visible, setVisible] = useState(false);
    const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
    const [tooltipHeight, setTooltipHeight] = useState(0);
    const tooltipRef = useRef<HTMLDivElement>(null);

    // Show once per browser: gated by localStorage, cleared only by handleClose below.
    useEffect(() => {
        const hasSeenTour = localStorage.getItem("convo_tour_seen");
        if (hasSeenTour) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // Delay slightly to let page load
        const start = () => { timer = setTimeout(() => setVisible(true), 1000); };
        // On /setup, Tick's full-screen intro comes first: wait until it closes.
        const introPending = window.location.pathname.startsWith("/setup") && !localStorage.getItem(SETUP_INTRO_SEEN_KEY);
        if (!introPending) {
            start();
            return () => clearTimeout(timer);
        }
        window.addEventListener(SETUP_INTRO_DONE_EVENT, start, { once: true });
        return () => {
            window.removeEventListener(SETUP_INTRO_DONE_EVENT, start);
            clearTimeout(timer);
        };
    }, []);

    useEffect(() => {
        if (!visible) return;
        const step = TOUR_STEPS[stepIndex]!;
        const el = document.querySelector(step.target);
        // A target inside the closed phone menu is hidden: skip it like a missing one.
        if (el && getComputedStyle(el).visibility !== "hidden") {
            setTargetRect(el.getBoundingClientRect());
            el.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
            // Skip if element not found (e.g. mobile menu hidden)
            handleNext();
        }
    }, [stepIndex, visible]);

    useLayoutEffect(() => {
        setTooltipHeight(tooltipRef.current?.offsetHeight ?? 0);
    }, [targetRect, visible]);

    const handleNext = () => {
        if (stepIndex < TOUR_STEPS.length - 1) {
            setStepIndex(stepIndex + 1);
        } else {
            handleClose();
        }
    };

    const handleClose = () => {
        setVisible(false);
        localStorage.setItem("convo_tour_seen", "true");
    };

    if (!visible || !targetRect) return null;

    const step = TOUR_STEPS[stepIndex];
    const beside = step?.position === "right";

    // Simple positioning logic
    let top = targetRect.bottom + 10;
    let left = targetRect.left;

    // Adjust based on position preference (very basic)
    if (beside) {
        top = targetRect.top;
        left = targetRect.right + 10;
    }

    // Keep the tooltip on-screen for header targets sitting near the right edge.
    const tooltipWidth = 264; // w-64
    if (typeof window !== "undefined") {
        left = Math.max(16, Math.min(left, window.innerWidth - tooltipWidth - 16));
        // And above the bottom edge for targets low in the sidebar, like Settings.
        // First-time visitors usually still have the cookie dialog open, which would cover the Next button.
        const cookieDialog = document.querySelector("[role='dialog'][aria-label='Analytics cookie preferences']");
        const bottomLimit = cookieDialog ? cookieDialog.getBoundingClientRect().top - 8 : window.innerHeight - BOTTOM_GAP;
        top = Math.max(16, Math.min(top, bottomLimit - tooltipHeight));
    }
    // Beside a sidebar item the arrow sits on the left edge, level with the item (the arrow is 12px tall).
    const arrowTop = Math.max(12, Math.min(targetRect.top + targetRect.height / 2 - top - 6, tooltipHeight - 24));

    return createPortal(
        <div className="fixed inset-0 z-50 pointer-events-none">
            {/* Highlight overlay - complex to do perfectly, so skipping mask for now */}

            {/* Tooltip */}
            <div
                ref={tooltipRef}
                data-testid="tour-tooltip"
                className="absolute bg-card text-foreground p-4 rounded-xl shadow-2xl w-64 pointer-events-auto border-2 border-primary/30 animate-in fade-in zoom-in duration-300"
                style={{ top, left }}
            >
                <div className="text-[11px] font-medium text-primary mb-1">
                    Step {stepIndex + 1} of {TOUR_STEPS.length}
                </div>
                <div className="text-sm font-medium mb-2">{step?.content}</div>
                <div className="flex justify-between items-center mt-3">
                    <button onClick={handleClose} className="text-xs text-muted-foreground hover:text-foreground">Skip</button>
                    <button onClick={handleNext} className="px-3 py-1 bg-primary text-primary-foreground text-xs rounded-lg hover:bg-primary/90">
                        {stepIndex === TOUR_STEPS.length - 1 ? "Finish" : "Next"}
                    </button>
                </div>
                {/* Arrow */}
                <div
                    data-testid="tour-arrow"
                    className={`absolute w-3 h-3 bg-card border-t border-l border-primary/30 transform ${beside ? "-rotate-45 -left-1.5" : "-rotate-45 -top-1.5 left-4"}`}
                    style={beside ? { top: arrowTop } : undefined}
                />
            </div>
        </div>,
        document.body
    );
}
