const STAGES: Record<string, { label: string; className: string }> = {
    COLD: { label: "Cold", className: "text-primary border-primary/25 bg-primary/5" },
    // The warning color itself is too pale to read at this size (2.7 to 1 in light mode, 4.5 is needed).
    WARM: { label: "Warm", className: "text-foreground border-warning/40 bg-warning/15" },
    HOT: { label: "Hot", className: "text-destructive border-destructive/25 bg-destructive/5" },
    COORDINATING: { label: "Coordinating", className: "text-primary border-primary/25 bg-primary/5" },
    MEETING_CONFIRMED: { label: "Meeting Confirmed", className: "text-success border-success/25 bg-success/5" },
    COMPLETED: { label: "Completed", className: "text-success border-success/25 bg-success/5" },
    CLOSED_WON: { label: "Won", className: "text-success border-success/25 bg-success/5" },
    CLOSED_LOST: { label: "Lost", className: "text-muted-foreground border-border bg-muted" },
};

export const stageLabel = (stage: string) => STAGES[stage]?.label ?? stage;

/** The stage the lead is in. Never worked out from the score: a reply, a form or a person can set it too. */
export function StageBadge({ stage }: { stage: string | null | undefined }) {
    const current = stage || "COLD";
    return (
        <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium border uppercase tracking-wider ${STAGES[current]?.className ?? "text-muted-foreground border-border bg-muted"}`}>
            {stageLabel(current)}
        </span>
    );
}
