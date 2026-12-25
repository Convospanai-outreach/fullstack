"use client";

import React, { useEffect, useState } from "react";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { getBrowserApiBase } from "@/lib/api/browserBase";

export default function TeamSettingsPage() {
    const [members, setMembers] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteRole, setInviteRole] = useState("member");
    const [inviting, setInviting] = useState(false);

    useEffect(() => {
        fetchMembers();
    }, []);

    const fetchMembers = async () => {
        try {
            const res = await fetch(getBrowserApiBase() + "/team");
            const data = await res.json();
            if (Array.isArray(data)) {
                setMembers(data);
            }
        } catch (error) {
            console.error("Failed to fetch members", error);
        } finally {
            setLoading(false);
        }
    };

    const handleInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        setInviting(true);
        try {
            const res = await fetch(getBrowserApiBase() + "/team", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
            });
            if (res.ok) {
                setInviteEmail("");
                fetchMembers();
            } else {
                alert("Failed to invite member");
            }
        } catch (error) {
            console.error(error);
        } finally {
            setInviting(false);
        }
    };

    const handleRemove = async (id: string) => {
        if (!confirm("Are you sure you want to remove this member?")) return;
        try {
            const res = await fetch(`${getBrowserApiBase()}/team/${id}`, { method: "DELETE" });
            if (res.ok) {
                fetchMembers();
            } else {
                alert("Failed to remove member");
            }
        } catch (error) {
            console.error(error);
        }
    };

    if (loading) return <div className="p-8 text-foreground">Loading team...</div>;

    return (
        <div className="p-8 min-h-screen bg-foreground relative overflow-hidden">
            {/* Background Gradients */}
            <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 pointer-events-none">
                <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-primary/20 rounded-full blur-[120px]" />
                <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-primary/20 rounded-full blur-[120px]" />
            </div>

            <div className="relative z-10 max-w-4xl mx-auto">
                <SectionHeader title="Team Settings" subtitle="Manage your squad" />

                {/* Invite Form */}
                <div className="glass p-6 rounded-xl border border-foreground/10 mb-8 mt-8">
                    <h3 className="text-lg font-semibold text-foreground mb-4">Invite New Member</h3>
                    <form data-write onSubmit={handleInvite} className="flex gap-4">
                        <input
                            type="email"
                            placeholder="colleague@example.com"
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            className="flex-1 bg-foreground/5 border border-foreground/10 rounded-lg px-4 py-2 text-foreground focus:outline-none focus:border-primary/30"
                            required
                        />
                        <select
                            aria-label="Invite role"
                            value={inviteRole}
                            onChange={(e) => setInviteRole(e.target.value)}
                            className="bg-foreground/5 border border-foreground/10 rounded-lg px-4 py-2 text-foreground focus:outline-none focus:border-primary/30"
                        >
                            <option value="member">Member</option>
                            <option value="admin">Admin</option>
                        </select>
                        <button
                            type="submit"
                            disabled={inviting}
                            className="bg-primary hover:bg-primary/90 text-primary-foreground px-6 py-2 rounded-lg font-medium transition-colors disabled:opacity-50"
                        >
                            {inviting ? "Inviting..." : "Invite"}
                        </button>
                    </form>
                </div>

                {/* Members List */}
                <div className="glass rounded-xl border border-foreground/10 overflow-hidden">
                    <table className="w-full text-left">
                        <thead className="bg-foreground/5 text-muted-foreground text-sm uppercase">
                            <tr>
                                <th className="px-6 py-4">User</th>
                                <th className="px-6 py-4">Role</th>
                                <th className="px-6 py-4">Status</th>
                                <th className="px-6 py-4 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-foreground/10">
                            {members.map((member) => (
                                <tr key={member.id} className="hover:bg-foreground/5 transition-colors">
                                    <td className="px-6 py-4">
                                        <div className="text-foreground font-medium">{member.user?.name || "Pending..."}</div>
                                        <div className="text-muted-foreground text-sm">{member.email}</div>
                                    </td>
                                    <td className="px-6 py-4">
                                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${member.role === 'owner' ? 'bg-primary/10 text-primary' : 'bg-primary/10 text-primary'
                                            }`}>
                                            {member.role}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4">
                                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${member.status === 'active' ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'
                                            }`}>
                                            {member.status}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4 text-right">
                                        {member.role !== "owner" && (
                                            <button
                                                data-write onClick={() => handleRemove(member.id)}
                                                className="text-destructive hover:text-destructive text-sm font-medium"
                                            >
                                                Remove
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
