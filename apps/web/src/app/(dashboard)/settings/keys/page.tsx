"use client";

import { useEffect, useState } from 'react';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { GlassCard } from '@/components/ui/GlassCard';
import { toast } from 'sonner';
import { Key, Trash2, Copy, Check, Plus } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { getBrowserApiUrl } from '@/lib/api/browserBase';
import { confirmAction } from "@/components/ui/confirmAction";

export default function ApiKeysPage() {
    const [keys, setKeys] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [newKey, setNewKey] = useState<string | null>(null);
    const [showCreate, setShowCreate] = useState(false);
    const [createName, setCreateName] = useState("");

    useEffect(() => {
        loadKeys();
        return () => setNewKey(null);
    }, []);

    const loadKeys = async () => {
        try {
            const res = await fetch(getBrowserApiUrl("/settings/keys"));
            if (!res.ok) return;
            const data = await res.json();
            setKeys(Array.isArray(data) ? data : []);
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async () => {
        try {
            const res = await fetch(getBrowserApiUrl("/settings/keys"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: createName, scopes: ["leads:read", "campaigns:read", "leads:write"] })
            });
            const data = await res.json();

            if (res.ok) {
                setNewKey(data.secret);
                loadKeys();
                setShowCreate(false);
                setCreateName("");
                toast.success("API Key created");
            }
        } catch (e) {
            toast.error("Failed to create key");
        }
    };

    const handleDelete = async (id: string) => {
        if (!await confirmAction("Are you sure? Integration using this key will stop working.", "Revoke")) return;
        try {
            const res = await fetch(getBrowserApiUrl(`/settings/keys/${id}`), { method: "DELETE" });
            if (!res.ok) {
                toast.error("Failed to revoke key");
                return;
            }
            toast.success("Key revoked");
            loadKeys();
        } catch (e) {
            toast.error("Failed to revoke key");
        }
    };

    const copyKey = () => {
        if (newKey) {
            navigator.clipboard.writeText(newKey);
            toast.success("Copied to clipboard");
        }
    };

    return (
        <div className="space-y-8 max-w-5xl mr-auto">
            <SectionHeader
                title="API Keys"
                subtitle="Manage access keys for the Public API"
            />

            {newKey && (
                <div className="p-6 bg-success/20 border border-success/50 rounded-xl space-y-4">
                    <h3 className="text-success font-bold flex items-center gap-2">
                        <Check className="w-5 h-5" /> Key Created Successfully
                    </h3>
                    <p className="text-sm text-foreground">
                        This is the only time you will see this key. Please copy it immediately.
                    </p>
                    <div className="flex gap-2">
                        <code className="flex-1 bg-background p-3 rounded font-mono text-foreground overflow-x-auto">
                            {newKey}
                        </code>
                        <button onClick={copyKey} aria-label="Copy key" className="p-3 bg-muted hover:bg-accent rounded text-foreground">
                            <Copy className="w-5 h-5" />
                        </button>
                    </div>
                    <button onClick={() => setNewKey(null)} className="text-sm text-muted-foreground hover:text-foreground underline">
                        I have saved it
                    </button>
                </div>
            )}

            <GlassCard className="p-6">
                <div className="flex justify-between items-center mb-6">
                    <h3 className="text-lg font-bold text-foreground">Active Keys</h3>
                    <button data-write
                        onClick={() => setShowCreate(!showCreate)}
                        className="flex items-center gap-2 px-4 py-2 bg-primary hover:bg-primary rounded-lg text-primary-foreground font-medium"
                    >
                        <Plus className="w-4 h-4" /> Create New Key
                    </button>
                </div>

                {showCreate && (
                    <div className="mb-6 p-4 bg-muted rounded-lg flex items-end gap-3 animated fadeIn">
                        <div className="flex-1 space-y-2">
                            <label htmlFor="keys-page-key-name" className="text-xs text-muted-foreground uppercase">Key Name</label>
                            <input id="keys-page-key-name"
                                autoFocus
                                type="text"
                                className="w-full bg-card border border-input rounded px-3 py-2 text-foreground"
                                placeholder="e.g. Zapier Integration"
                                value={createName}
                                onChange={e => setCreateName(e.target.value)}
                            />
                        </div>
                        <button data-write onClick={handleCreate} className="px-4 py-2 bg-success text-background rounded font-medium">
                            Generate
                        </button>
                    </div>
                )}

                <div className="space-y-4">
                    {keys.map(key => (
                        <div key={key.id} className="flex justify-between items-center p-4 bg-muted rounded-lg border border-border">
                            <div className="flex items-center gap-4">
                                <div className="p-3 bg-primary/20 rounded text-primary">
                                    <Key className="w-5 h-5" />
                                </div>
                                <div>
                                    <h4 className="font-bold text-foreground">{key.name}</h4>
                                    <div className="text-xs text-muted-foreground">
                                        Created {new Date(key.createdAt).toLocaleDateString()} •
                                        Last used: {key.lastUsedAt ? formatDistanceToNow(new Date(key.lastUsedAt), { addSuffix: true }) : "Never"}
                                    </div>
                                    <div className="mt-2 font-mono text-xs text-muted-foreground">
                                        {key.displayKey}
                                    </div>
                                    <div className="flex gap-2 mt-2">
                                        {key.scopes.map((scope: string) => (
                                            <span key={scope} className="text-[10px] px-2 py-0.5 bg-muted rounded-full text-foreground">
                                                {scope}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            </div>
                            <button
                                data-write onClick={() => handleDelete(key.id)}
                                className="text-destructive hover:text-destructive hover:bg-destructive/10 p-2 rounded"
                            >
                                <Trash2 className="w-5 h-5" />
                            </button>
                        </div>
                    ))}

                    {keys.length === 0 && !loading && (
                        <div className="text-center py-8 text-muted-foreground italic">No active API keys.</div>
                    )}
                </div>
            </GlassCard>
        </div>
    );
}
