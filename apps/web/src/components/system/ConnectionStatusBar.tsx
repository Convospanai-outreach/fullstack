"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { Wifi, WifiOff, AlertTriangle, RefreshCw, Server, Cpu, Activity } from "lucide-react";
import { getBrowserApiUrl } from "@/lib/api/browserBase";

interface ServiceStatus {
    name: string;
    status: "online" | "degraded" | "offline" | "disabled";
    latencyMs?: number;
    detail?: string;
}

interface SystemStatus {
    overall: "online" | "degraded" | "offline";
    services: ServiceStatus[];
    checkedAt: string;
}

const ICON_MAP: Record<string, React.FC<{ className?: string }>> = {
    "CraftMyFunnel DB": Server,
    "Raspberry Pi Node": Cpu,
    "Netjana Signals": Activity,
};

const STATUS_COLORS = {
    online: {
        dot: "bg-success/80",
        text: "text-success",
        ring: "ring-success/30",
        bg: "bg-success/10",
        label: "Online",
    },
    degraded: {
        dot: "bg-warning/80",
        text: "text-warning",
        ring: "ring-warning/30",
        bg: "bg-warning/10",
        label: "Degraded",
    },
    offline: {
        dot: "bg-destructive/80",
        text: "text-destructive",
        ring: "ring-destructive/30",
        bg: "bg-destructive/10",
        label: "Offline",
    },
    disabled: {
        dot: "bg-muted",
        text: "text-muted-foreground",
        ring: "ring-border/30",
        bg: "bg-muted/10",
        label: "Optional / Not Deployed",
    },
};

function PulseDot({ status }: { status: ServiceStatus["status"] }) {
    const colors = STATUS_COLORS[status];
    return (
        <span className="relative flex h-2.5 w-2.5">
            {status === "online" && (
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${colors.dot} opacity-50`} />
            )}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${colors.dot}`} />
        </span>
    );
}

interface ConnectionStatusBarProps {
    inline?: boolean;
    /** Render nothing while loading or while every service is online. */
    onlyWhenUnhealthy?: boolean;
}

// Skeleton pill shown before any data arrives — no flash/empty corner
function StatusPillSkeleton({ inline }: { inline?: boolean }) {
    return (
        <div className={inline ? "relative z-40" : "fixed top-4 right-6 z-50"}>
            <div className="flex items-center gap-2 px-2.5 sm:px-3 py-1 rounded-full bg-card/60 backdrop-blur border border-foreground/10 shadow-sm animate-pulse">
                <div className="w-2.5 h-2.5 rounded-full bg-secondary" />
                <div className="hidden sm:block h-3 w-24 rounded bg-secondary" />
            </div>
        </div>
    );
}

export function ConnectionStatusBar({ inline = false, onlyWhenUnhealthy = false }: ConnectionStatusBarProps) {
    // Start with a defined "loading" state so there is never an empty corner
    const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [hasLoaded, setHasLoaded] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [unreachable, setUnreachable] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const fetchStatus = useCallback(async (showLoader = false) => {
        if (showLoader) setIsLoading(true);
        try {
            const res = await fetch(getBrowserApiUrl("/system/status"));
            if (res.ok) {
                const data = await res.json();
                setSystemStatus(data);
                setHasLoaded(true);
                setUnreachable(false);
            } else {
                setUnreachable(true);
            }
        } catch {
            // silently fail on background refresh
            setUnreachable(true);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchStatus(true);
        const interval = setInterval(() => fetchStatus(false), 30000);
        return () => clearInterval(interval);
    }, [fetchStatus]);

    useEffect(() => {
        if (triggerRef.current) {
            triggerRef.current.setAttribute("aria-expanded", expanded ? "true" : "false");
        }
    }, [expanded]);

    // Click outside and Escape key listeners to close popover
    useEffect(() => {
        if (!expanded) return;

        function handleClickOutside(event: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setExpanded(false);
            }
        }

        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                setExpanded(false);
            }
        }

        document.addEventListener("mousedown", handleClickOutside);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [expanded]);

    if (onlyWhenUnhealthy && unreachable) {
        return (
            <span role="status" className="flex items-center gap-1.5 whitespace-nowrap text-xs text-destructive">
                <span className="w-2 h-2 rounded-full bg-destructive" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Can&apos;t reach server</span>
            </span>
        );
    }
    if (onlyWhenUnhealthy && (!hasLoaded || systemStatus?.overall === "online")) return null;

    // Show skeleton until first load completes
    if (!hasLoaded) return <StatusPillSkeleton inline={inline} />;

    if (!systemStatus) return null;

    const overall = systemStatus.overall;
    const overallColors = STATUS_COLORS[overall];
    const checkedAt = new Date(systemStatus.checkedAt).toLocaleTimeString();

    const OverallIcon = overall === "online" ? Wifi : overall === "degraded" ? AlertTriangle : WifiOff;

    return (
        <div ref={containerRef} className={inline ? "relative z-40 flex flex-col items-end" : "fixed top-3 right-6 z-50 flex flex-col items-end"}>
            {/* Toggle Pill */}
            <button
                ref={triggerRef}
                onClick={() => setExpanded(!expanded)}
                aria-label={`System status: ${overall}. Click to ${expanded ? "close" : "expand"}.`}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium backdrop-blur transition-all duration-200
                    ${overallColors.bg} ring-1 ${overallColors.ring} border border-foreground/10 hover:ring-2`}
            >
                <OverallIcon className={`w-3.5 h-3.5 ${overallColors.text}`} />
                <span className="text-foreground hidden sm:inline">
                    {overall === "online"
                        ? "All Systems Operational"
                        : overall === "degraded"
                        ? "Partial Outage"
                        : "Systems Offline"}
                </span>
                <PulseDot status={overall} />
            </button>

            {/* Expanded Card */}
            {expanded && (
                <div className={`${inline ? "absolute right-0 top-full" : ""} mt-2 bg-background/95 backdrop-blur-xl border border-foreground/10 rounded-2xl p-4 shadow-2xl w-72 max-w-[calc(100vw-2rem)] animate-in slide-in-from-top-2 duration-200`}>
                    <div className="flex items-center justify-between mb-3 border-b border-foreground/5 pb-2">
                        <div className="flex items-center gap-2">
                            <h3 className="text-sm font-semibold text-foreground">System Connections</h3>
                            <span className="text-[10px] text-muted-foreground">{checkedAt}</span>
                        </div>
                        <button
                            onClick={() => setExpanded(false)}
                            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-foreground/10 transition-colors"
                            aria-label="Close status panel"
                        >
                            ✕
                        </button>
                    </div>

                    <div className="space-y-2">
                        {systemStatus.services.map((svc) => {
                            const colors = STATUS_COLORS[svc.status];
                            const Icon = ICON_MAP[svc.name] ?? Server;
                            return (
                                <div
                                    key={svc.name}
                                    className={`flex items-center gap-3 p-2.5 rounded-xl ${colors.bg} ring-1 ${colors.ring}`}
                                >
                                    <Icon className={`w-4 h-4 shrink-0 ${colors.text}`} />
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-medium text-foreground truncate">{svc.name}</span>
                                            <span className={`text-[10px] font-semibold uppercase tracking-wider ${colors.text} ml-2 shrink-0`}>
                                                {colors.label}
                                            </span>
                                        </div>
                                        {svc.detail && (
                                            <p className="text-[10px] text-muted-foreground truncate mt-0.5">{svc.detail}</p>
                                        )}
                                        {svc.latencyMs != null && (
                                            <p className="text-[10px] text-muted-foreground mt-0.5">{svc.latencyMs}ms</p>
                                        )}
                                    </div>
                                    <PulseDot status={svc.status} />
                                </div>
                            );
                        })}
                    </div>

                    <button
                        onClick={() => fetchStatus(true)}
                        disabled={isLoading}
                        className="mt-3 w-full flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors py-1"
                        aria-label="Refresh connection status"
                    >
                        <RefreshCw className={`w-3 h-3 ${isLoading ? "animate-spin" : ""}`} />
                        Refresh
                    </button>
                </div>
            )}
        </div>
    );
}
