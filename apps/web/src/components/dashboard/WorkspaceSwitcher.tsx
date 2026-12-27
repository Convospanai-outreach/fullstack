"use client";

import { useState, useEffect } from "react";
import { Check, ChevronsUpDown, PlusCircle, Building2 } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { frameFetch } from "@/lib/api/frameFetch";

function formatTeamName(name?: string | null): string {
    if (!name) return "Select Team";
    return name.replace(/\bWorkspace\s+Workspace\b/gi, "Workspace").trim();
}

export function WorkspaceSwitcher() {
    const [teams, setTeams] = useState<any[]>([]);
    const [activeTeam, setActiveTeam] = useState<any>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;

        fetchTeams(cancelled).finally(() => {
            if (!cancelled) {
                setLoading(false);
            }
        });

        return () => {
            cancelled = true;
        };
    }, []);

    const fetchTeams = async (cancelled = false) => {
        try {
            const res = await frameFetch(getBrowserApiUrl("/user/teams"));
            if (!res.ok) {
                return;
            }
            const data = await res.json();

            if (!cancelled && data.teams) {
                setTeams(data.teams);

                // Get active from cookie or default
                const cookieValue = document.cookie
                    .split("; ")
                    .find((row) => row.startsWith("convo-workspace-id="))
                    ?.split("=")[1];

                const chosen = data.teams.find((t: any) => t.id === cookieValue);
                setActiveTeam(chosen || data.teams[0]);
                // The API can't pick between several workspaces by itself, so record the default once.
                if (!chosen && data.teams.length > 1) switchTeam(data.teams[0].id);
            }
        } catch {
            if (!cancelled) {
                setTeams([]);
                setActiveTeam(null);
            }
        }
    };

    const switchTeam = (teamId: string) => {
        // Set cookie
        document.cookie = `convo-workspace-id=${teamId}; path=/; max-age=31536000; SameSite=Lax`;
        // Refresh to update server context. Only once the cookie reads back, so a browser that
        // won't store it can't reload forever.
        if (document.cookie.split("; ").includes(`convo-workspace-id=${teamId}`)) window.location.reload();
    };

    if (loading) {
        return <div className="h-12 w-full bg-muted animate-pulse rounded-xl" />;
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button className="glass-dark w-full flex items-center justify-between p-2.5 hover:bg-sidebar-foreground/10 transition-colors">
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-[3px] bg-[#C2A36B] flex items-center justify-center text-[#1A1414] font-semibold text-sm">
                            {activeTeam?.name?.charAt(0) || "T"}
                        </div>
                        <div className="text-left">
                            <p className="text-sm font-semibold text-sidebar-foreground line-clamp-1">{formatTeamName(activeTeam?.name)}</p>
                            <p className="text-xs text-sidebar-muted">Workspace</p>
                        </div>
                    </div>
                    <ChevronsUpDown className="w-4 h-4 text-sidebar-muted" />
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56 bg-card border-border text-foreground" align="start">
                <DropdownMenuLabel className="text-xs text-muted-foreground uppercase tracking-widest">My Workspaces</DropdownMenuLabel>
                {teams.map((team) => (
                    <DropdownMenuItem
                        key={team.id}
                        onClick={() => switchTeam(team.id)}
                        className="flex items-center justify-between cursor-pointer focus:bg-accent focus:text-foreground"
                    >
                        <div className="flex items-center gap-2">
                            <Building2 className="w-4 h-4 text-muted-foreground" />
                            <span>{formatTeamName(team.name)}</span>
                        </div>
                        {activeTeam?.id === team.id && <Check className="w-4 h-4 text-primary" />}
                    </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator className="bg-border" />
                <DropdownMenuItem className="cursor-pointer focus:bg-accent focus:text-foreground text-muted-foreground">
                    <div className="flex items-center gap-2">
                        <PlusCircle className="w-4 h-4" />
                        <span>Create Workspace</span>
                    </div>
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
