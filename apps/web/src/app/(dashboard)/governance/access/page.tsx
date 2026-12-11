"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import GovernanceLayout from "@/components/governance/GovernanceLayout";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/button";
import {
    UserPlus,
    Shield,
    Mail,
    MoreHorizontal
} from "lucide-react";
import { getBrowserApiBase } from "@/lib/api/browserBase";

interface Member {
    id: string;
    email: string;
    role: string;
    status: string;
    user: {
        name: string | null;
        image: string | null;
    } | null;
}

interface SsoConfig {
    providerType?: string;
    enforced?: boolean;
    clientId?: string | null;
    wellKnownUrl?: string | null;
    clientSecret?: string;
    allowedDomains?: string[];
}

export default function AccessControlPage() {
    const [loading, setLoading] = useState(true);
    const [members, setMembers] = useState<Member[]>([]);
    // null = not known (loading, no permission, or the request failed), so no status is shown.
    const [sso, setSso] = useState<SsoConfig | null>(null);

    useEffect(() => {
        fetch(getBrowserApiBase() + "/settings/sso")
            .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
            .then(setSso)
            .catch(() => setSso(null));
    }, []);

    // The conditions isSsoEnforcedForEmail (lib/sso/oidc.ts) needs from the saved settings. The browser cannot
    // check that the secret decrypts or that no other workspace claims a domain, so the copy only reports settings.
    const ssoDomains = sso?.allowedDomains ?? [];
    const ssoEnforced = Boolean(
        sso?.enforced && sso.providerType === "OIDC" && sso.clientId && sso.wellKnownUrl && sso.clientSecret && ssoDomains.length
    );

    useEffect(() => {
        fetch(getBrowserApiBase() + "/governance/members")
            .then(res => res.json())
            .then(data => {
                if (data.success) setMembers(data.members);
                setLoading(false);
            });
    }, []);

    return (
        <GovernanceLayout>
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-xl font-bold text-foreground">Identity & Access</h2>
                    <p className="text-muted-foreground text-sm">Manage who has access to this workspace and their permission levels.</p>
                </div>
                <Button className="gap-2">
                    <UserPlus className="w-4 h-4" />
                    Invite Operator
                </Button>
            </div>

            <div className="grid grid-cols-1 gap-6">
                <Card>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left">
                            <thead>
                                <tr className="border-b border-border text-[10px] uppercase font-bold tracking-widest text-muted-foreground">
                                    <th className="px-6 py-4">Identity</th>
                                    <th className="px-6 py-4">Role</th>
                                    <th className="px-6 py-4">Status</th>
                                    <th className="px-6 py-4 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                                {loading ? (
                                    Array.from({ length: 4 }).map((_, i) => (
                                        <tr key={i}>
                                            <td colSpan={4} className="px-6 py-4">
                                                <Skeleton className="h-12 w-full" />
                                            </td>
                                        </tr>
                                    ))
                                ) : (
                                    members.map((member) => (
                                        <tr key={member.id} className="hover:bg-accent transition-colors group">
                                            <td className="px-6 py-5">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-primary/20 to-primary/20 flex items-center justify-center text-foreground font-bold border border-border shadow-sm">
                                                        {member.user?.image ? (
                                                            <img src={member.user.image} alt="" className="w-full h-full rounded-xl object-cover" />
                                                        ) : (
                                                            (member.user?.name || member.email).charAt(0).toUpperCase()
                                                        )}
                                                    </div>
                                                    <div>
                                                        <p className="text-sm font-bold text-foreground tracking-tight">{member.user?.name || "Pending Invite"}</p>
                                                        <div className="flex items-center gap-1.5 text-muted-foreground text-xs">
                                                            <Mail className="w-3 h-3" />
                                                            {member.email}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-5">
                                                <div className="flex items-center gap-2 text-sm text-foreground font-medium">
                                                    <Shield className="w-3.5 h-3.5 text-primary" />
                                                    {member.role.charAt(0).toUpperCase() + member.role.slice(1)}
                                                </div>
                                            </td>
                                            <td className="px-6 py-5">
                                                <Badge variant={member.status === "active" ? "success" : "warning"}>
                                                    {member.status}
                                                </Badge>
                                            </td>
                                            <td className="px-6 py-5 text-right">
                                                <button className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition">
                                                    <MoreHorizontal className="w-4 h-4" />
                                                </button>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </Card>

                <div className="glass p-6 rounded-2xl border border-border">
                    <div className="flex items-start justify-between mb-4">
                        <div className="p-3 bg-primary/10 rounded-xl text-primary">
                            <Shield className="w-6 h-6" />
                        </div>
                        {sso && (
                            <Badge variant={ssoEnforced ? "success" : "warning"}>{ssoEnforced ? "Enforcement on" : "Not enforced"}</Badge>
                        )}
                    </div>
                    <h4 className="text-lg font-bold text-foreground">Single sign-on</h4>
                    <p className="text-sm text-muted-foreground mt-1">
                        {ssoEnforced
                            ? `Saved settings require OIDC sign-in for ${ssoDomains.join(", ")}.`
                            : "Manage how people sign in to this workspace."}
                    </p>
                    <Link href="/settings/sso" className="mt-6 block text-center rounded-xl border border-border px-4 py-2 text-xs font-bold text-foreground hover:bg-accent transition">
                        Manage Authentication
                    </Link>
                </div>
            </div>
        </GovernanceLayout>
    );
}
