import { Button } from "@/components/ui/button";
import { PERIODS, type LinkedDates, type PeriodKey } from "./channelReportCopy";

/** The dates of a report, the same choices on Channels and Products. None is pressed for dates that came from a link. */
export function PeriodPicker({ period, onChange }: { period: PeriodKey | LinkedDates; onChange: (period: PeriodKey) => void }) {
    return (
        <div role="group" aria-label="Time window" className="inline-flex flex-wrap items-center gap-[3px] self-start rounded-lg border border-border bg-card p-[3px] md:self-auto">
            {PERIODS.map(({ key, label }) => (
                <Button
                    key={key}
                    size="sm"
                    variant={period === key ? "default" : "ghost"}
                    className={period === key ? "" : "text-muted-foreground"}
                    aria-pressed={period === key}
                    onClick={() => onChange(key)}
                >
                    {label}
                </Button>
            ))}
        </div>
    );
}
