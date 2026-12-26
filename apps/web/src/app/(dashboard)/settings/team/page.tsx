"use client";

import { useDialogA11y } from "@/hooks/useDialogA11y";
import { useEffect, useState } from "react";
import {
    UserPlus,
    Trash2,
    Loader2,
    Mail,
    ShieldCheck,
    ShieldAlert,
    UserCheck,
    CheckCircle2
} from "lucide-react";
import { toast } from "sonner";
import { useTeamRole, TeamRole } from "@/hooks/useTeamRole";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { confirmAction } from "@/components/ui/confirmAction";

// The invite form's choices, as the roles the invites API takes.
const INVITE_ROLES: Record<string, string> = { member: "SALES_USER", admin: "ORG_ADMIN", viewer: "VIEWER", caller: "CALLER" };

interface TeamMember {
    id: string;
    email: string;
    role: string;
    status: string;
    user?: {
        name: string;
        image: string;
    };
    createdAt: string;
}

export default function TeamSettingsPage() {
    const { loading: roleLoading, hasPermission } = useTeamRole();
    const [members, setMembers] = useState<TeamMember[]>([]);
    const [loading, setLoading] = useState(true);
    const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
    const inviteDialogRef = useDialogA11y<HTMLDivElement>(isInviteModalOpen, () => setIsInviteModalOpen(false));

    // Invite Form State
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteRole, setInviteRole] = useState("member");
    const [inviting, setInviting] = useState(false);
    // Set when an invitation was created but its email did not go out.
    const [unsentInvite, setUnsentInvite] = useState<{ email: string; link: string } | null>(null);

    useEffect(() => {
        loadMembers();
    }, []);

    const loadMembers = async () => {
        try {
            const res = await fetch(getBrowserApiUrl("/team/members"));
            const data = await res.json();
            if (data.success) {
                setMembers(data.data);
            }
        } catch (error) {
            toast.error("Failed to load members");
        } finally {
            setLoading(false);
        }
    };

    const handleInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        setInviting(true);
        setUnsentInvite(null);
        try {
            const res = await fetch(getBrowserApiUrl("/invitations/team"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ emails: [inviteEmail], role: INVITE_ROLES[inviteRole] })
            });
            const data = await res.json();
            const result = data.results?.[0];
            if (!result?.ok) throw new Error(result?.error || data.error);

            if (result.emailed) {
                toast.success("Invitation sent successfully");
            } else {
                toast.warning("Invitation created, but the email could not be sent");
                setUnsentInvite({ email: result.email, link: result.inviteLink });
            }
            setIsInviteModalOpen(false);
            setInviteEmail("");
            loadMembers();
        } catch (error: any) {
            toast.error(error.message || "Failed to send invitation");
        } finally {
            setInviting(false);
        }
    };

    const handleRemove = async (id: string) => {
        if (!await confirmAction("Are you sure you want to remove this member?", "Remove")) return;

        try {
            const res = await fetch(getBrowserApiUrl(`/team/members/${id}`), { method: "DELETE" });
            const data = await res.json();
            if (data.success) {
                toast.success("Member removed");
                loadMembers();
            } else {
                throw new Error(data.error);
            }
        } catch (error: any) {
            toast.error(error.message || "Failed to remove member");
        }
    };

    const handleRoleUpdate = async (id: string, newRole: string) => {
        try {
            const res = await fetch(getBrowserApiUrl(`/team/members/${id}`), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: newRole })
            });
            const data = await res.json();
            if (data.success) {
                toast.success(`Role updated to ${newRole}`);
                loadMembers();
            } else {
                throw new Error(data.error);
            }
        } catch (error: any) {
            toast.error(error.message || "Failed to update role");
        }
    };

    const canManage = hasPermission(TeamRole.ADMIN);
    const isOwner = hasPermission(TeamRole.OWNER);

    if (loading || roleLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <Loader2 className="w-8 h-8 text-primary animate-spin" />
            </div>
        );
    }

    return (
        <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* Header */}
            <div className="flex justify-between items-end">
                <SectionHeader title="Team Members" subtitle="Manage workspace access and granular permissions." />
                {canManage && (
                    <button data-write
                        onClick={() => setIsInviteModalOpen(true)}
                        className="flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-xl font-semibold hover:bg-primary shadow-lg shadow-primary/40 transition-all active:scale-95"
                    >
                        <UserPlus className="w-5 h-5" /> Invite Member
                    </button>
                )}
            </div>

            {unsentInvite && (
                <div role="status" className="rounded-2xl border border-warning/30 bg-warning/10 p-4 text-sm text-foreground">
                    <p className="font-semibold">We couldn&apos;t email {unsentInvite.email}. Send them this link yourself:</p>
                    <code className="mt-2 block select-all break-all rounded-lg bg-muted p-2">{unsentInvite.link}</code>
                </div>
            )}

            {/* Members List */}
            <div className="glass-panel overflow-hidden border border-border rounded-2xl">
                <div className="overflow-x-auto">
                    <table className="w-full text-left">
                        <thead>
                            <tr className="bg-muted border-b border-border">
                                <th className="px-6 py-4 text-xs font-bold uppercase tracking-widest text-muted-foreground">Collaborator</th>
                                <th className="px-6 py-4 text-xs font-bold uppercase tracking-widest text-muted-foreground">Access Role</th>
                                <th className="px-6 py-4 text-xs font-bold uppercase tracking-widest text-muted-foreground">Status</th>
                                <th className="px-6 py-4 text-xs font-bold uppercase tracking-widest text-muted-foreground text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-foreground/5">
                            {members.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-6 py-12 text-center text-muted-foreground">
                                        <div className="flex flex-col items-center justify-center space-y-3">
                                            <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
                                                <UserCheck className="w-6 h-6" />
                                            </div>
                                            <div className="font-medium text-foreground">No team members found</div>
                                            <p className="text-xs text-muted-foreground max-w-sm">
                                                Add collaborators to manage campaigns, approval queues, and domain settings together.
                                            </p>
                                            {canManage && (
                                                <button data-write
                                                    onClick={() => setIsInviteModalOpen(true)}
                                                    className="mt-2 text-xs font-semibold text-primary hover:text-primary transition-colors"
                                                >
                                                    + Invite your first collaborator
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                members.map((member) => (
                                <tr key={member.id} className="hover:bg-muted transition-colors group">
                                    <td className="px-6 py-5">
                                        <div className="flex items-center gap-4">
                                            <div className="relative">
                                                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary to-primary/60 flex items-center justify-center text-foreground font-bold shadow-lg">
                                                    {(member.user?.name || member.email || "?")[0]?.toUpperCase()}
                                                </div>
                                                {member.status === 'active' && (
                                                    <div className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-success border-2 border-background flex items-center justify-center">
                                                        <CheckCircle2 className="w-2.5 h-2.5 text-foreground" />
                                                    </div>
                                                )}
                                            </div>
                                            <div>
                                                <div className="text-sm font-bold text-foreground flex items-center gap-2">
                                                    {member.user?.name || "Pending Account"}
                                                    {member.email === members.find(m => m.status === 'active')?.email && (
                                                        <span className="text-[10px] bg-primary/20 text-primary px-1.5 py-0.5 rounded uppercase tracking-tighter">You</span>
                                                    )}
                                                </div>
                                                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                                                    <Mail className="w-3 h-3" /> {member.email}
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-6 py-5">
                                        {canManage ? (
                                            <select
                                                aria-label={`Role for ${member.email || "member"}`}
                                                disabled={member.role === TeamRole.OWNER && !isOwner}
                                                value={member.role}
                                                onChange={(e) => handleRoleUpdate(member.id, e.target.value)}
                                                className="bg-card border border-input rounded-lg px-2 py-1 text-xs font-semibold text-foreground focus:outline-none focus:border-primary"
                                            >
                                                <option value="member">Member</option>
                                                <option value="admin">Admin</option>
                                                <option value="viewer">Viewer</option>
                                                {isOwner && <option value="owner">Owner</option>}
                                            </select>
                                        ) : (
                                            <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground capitalize">
                                                {member.role === 'owner' ? <ShieldAlert className="w-3 h-3 text-destructive" /> :
                                                    member.role === 'admin' ? <ShieldCheck className="w-3 h-3 text-primary" /> :
                                                        <UserCheck className="w-3 h-3 text-muted-foreground" />}
                                                {member.role}
                                            </div>
                                        )}
                                    </td>
                                    <td className="px-6 py-5">
                                        <span className={`inline-flex items-center px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider ${member.status === 'active' ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'
                                            }`}>
                                            {member.status}
                                        </span>
                                    </td>
                                    <td className="px-6 py-5 text-right">
                                        {canManage && member.role !== TeamRole.OWNER && (
                                            <button
                                                data-write onClick={() => handleRemove(member.id)}
                                                aria-label={`Remove ${member.email || "member"}`}
                                                className="p-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg transition-all"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            )))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Invite Modal */}
            {isInviteModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-foreground/80 backdrop-blur-sm animate-in fade-in duration-300">
                    <div ref={inviteDialogRef} role="dialog" aria-modal="true" aria-labelledby="invite-collaborator-title" className="glass-panel w-full max-w-md p-8 rounded-3xl border border-border shadow-2xl animate-in zoom-in-95 duration-200">
                        <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-6">
                            <UserPlus className="w-6 h-6 text-primary" />
                        </div>
                        <h2 id="invite-collaborator-title" className="text-2xl font-bold text-foreground mb-2">Invite Collaborator</h2>
                        <p className="text-sm text-muted-foreground mb-8">We&apos;ll email them a link to join your team workspace.</p>

                        <form data-write onSubmit={handleInvite} className="space-y-6">
                            <div>
                                <label htmlFor="team-page-email-address" className="text-xs font-bold text-muted-foreground uppercase tracking-widest block mb-2">Email Address</label>
                                <input id="team-page-email-address" aria-label="Email Address"
                                    type="email"
                                    required
                                    value={inviteEmail}
                                    onChange={(e) => setInviteEmail(e.target.value)}
                                    placeholder="partner@company.com"
                                    className="w-full bg-card border border-input rounded-xl px-4 py-3 text-foreground focus:outline-none focus:border-primary shadow-inner"
                                />
                            </div>
                            <div>
                                <span className="text-xs font-bold text-muted-foreground uppercase tracking-widest block mb-2">Permissions Role</span>
                                <div className="grid grid-cols-2 gap-3">
                                    {["member", ...(isOwner ? ["admin"] : []), "viewer", "caller"].map((r) => (
                                        <button
                                            key={r}
                                            type="button"
                                            onClick={() => setInviteRole(r)}
                                            className={`px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all ${inviteRole === r
                                                ? "bg-primary border-primary/30 text-primary-foreground"
                                                : "bg-muted border-border text-muted-foreground hover:bg-muted"
                                                }`}
                                        >
                                            {r.charAt(0).toUpperCase() + r.slice(1)}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="flex gap-3 pt-4">
                                <button
                                    type="submit"
                                    disabled={inviting}
                                    className="flex-1 bg-primary text-primary-foreground rounded-xl py-3 font-bold hover:bg-primary transition-all active:scale-95 shadow-lg shadow-primary/40 disabled:opacity-50"
                                >
                                    {inviting ? "Sending..." : "Send Invitation"}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsInviteModalOpen(false)}
                                    className="px-6 bg-muted text-muted-foreground rounded-xl py-3 font-bold hover:bg-muted transition-all"
                                >
                                    Cancel
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
