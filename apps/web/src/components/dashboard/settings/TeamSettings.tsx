"use client";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { getBrowserApiBase } from "@/lib/api/browserBase";

const fetcher = (url: string) => fetch(url).then((res) => res.json());

export default function TeamSettings() {
    const { data: team, mutate } = useSWR(getBrowserApiBase() + "/team", fetcher);
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteRole, setInviteRole] = useState("member");
    const [loading, setLoading] = useState(false);
    const [inviteLink, setInviteLink] = useState<string | null>(null);

    const handleInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setInviteLink(null);
        try {
            const res = await fetch(getBrowserApiBase() + "/team/invite", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to invite");

            toast.success("Invitation created!");
            setInviteLink(data.inviteLink);
            mutate(); // Refresh member list
            setInviteEmail("");
        } catch (err: any) {
            toast.error(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleRemove = async (id: string) => {
        if (!confirm("Are you sure you want to remove this member?")) return;
        try {
            const res = await fetch(`${getBrowserApiBase()}/team/members/${id}`, { method: "DELETE" });
            if (!res.ok) throw new Error("Failed to remove");
            toast.success("Member removed");
            mutate();
        } catch (err) {
            toast.error("Error removing member");
        }
    };

    const handleRoleUpdate = async (id: string, newRole: string) => {
        try {
            const res = await fetch(`${getBrowserApiBase()}/team/members/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: newRole }),
            });
            if (!res.ok) throw new Error("Failed to update role");
            toast.success("Role updated");
            mutate();
        } catch (err) {
            toast.error("Error updating role");
        }
    };

    if (!team) return <div className="p-8 text-center text-muted-foreground">Loading team...</div>;
    // Assuming /api/team returns { ...team, members: [...] }
    const members = team.members || [];

    return (
        <div className="space-y-8">
            <div className="flex flex-col gap-2">
                <h3 className="text-xl font-bold text-foreground">Team Members</h3>
                <p className="text-sm text-muted-foreground">Manage your team and invites.</p>
            </div>

            {/* Invite Form */}
            <div className="glass p-6 rounded-xl border border-border">
                <h4 className="text-lg font-semibold text-foreground mb-4">Invite New Member</h4>
                <form onSubmit={handleInvite} className="flex gap-4 items-end">
                    <div className="flex-1">
                        <label className="block text-xs text-muted-foreground mb-1">Email Address</label>
                        <input aria-label="Email Address"
                            type="email"
                            required
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            className="w-full bg-muted border border-border rounded-lg px-4 py-2 text-foreground focus:outline-none focus:border-primary/30"
                            placeholder="colleague@company.com"
                        />
                    </div>
                    <div>
                        <label className="block text-xs text-muted-foreground mb-1">Role</label>
                        <select aria-label="Role"
                            value={inviteRole}
                            onChange={(e) => setInviteRole(e.target.value)}
                            className="bg-muted border border-border rounded-lg px-4 py-2 text-foreground focus:outline-none focus:border-primary/30"
                        >
                            <option value="member">Member</option>
                            <option value="admin">Admin</option>
                        </select>
                    </div>
                    <button
                        type="submit"
                        disabled={loading}
                        className="px-6 py-2 bg-primary hover:bg-primary text-primary-foreground rounded-lg font-medium transition disabled:opacity-50"
                    >
                        {loading ? "Inviting..." : "Send Invite"}
                    </button>
                </form>
                {inviteLink && (
                    <div className="mt-4 p-3 bg-success/10 border border-success/20 rounded-lg text-success text-sm">
                        <p className="font-semibold mb-1">Invitation Link Generated:</p>
                        <code className="block bg-muted p-2 rounded select-all">{inviteLink}</code>
                    </div>
                )}
            </div>

            {/* Member List */}
            <div className="glass p-6 rounded-xl border border-border">
                <h4 className="text-lg font-semibold text-foreground mb-4">Current Members</h4>
                <div className="flex flex-col gap-2">
                    {members.length === 0 ? (
                        <div className="text-muted-foreground italic">No other members yet.</div>
                    ) : (
                        members.map((m: any) => (
                            <div key={m.id} className="flex items-center justify-between p-3 bg-muted rounded-lg border border-border">
                                <div>
                                    <div className="text-foreground font-medium">{m.email}</div>
                                    <div className="text-xs text-muted-foreground flex gap-2 items-center">
                                        <span className={`uppercase font-bold text-[10px] ${m.status === 'invited' ? 'text-warning' : 'text-success'}`}>
                                            {m.status}
                                        </span>
                                        •
                                        Added {new Date(m.createdAt).toLocaleDateString()}
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    <select
                                        aria-label={`Role for ${m.name || m.email || "member"}`}
                                        value={m.role}
                                        onChange={(e) => handleRoleUpdate(m.id, e.target.value)}
                                        className="bg-muted border border-border rounded px-2 py-1 text-xs text-muted-foreground focus:outline-none"
                                    >
                                        <option value="member">Member</option>
                                        <option value="admin">Admin</option>
                                        <option value="owner">Owner</option>
                                    </select>
                                    <button
                                        onClick={() => handleRemove(m.id)}
                                        className="text-destructive hover:text-destructive p-2"
                                        title="Remove member"
                                    >
                                        ✕
                                    </button>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
