"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/Input";
import { Settings } from "lucide-react";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import { startEmbeddedSignup } from "@/lib/whatsappEmbeddedSignup";

const API_BASE = getBrowserApiBase();

export interface WabaSettings {
    hasWaba: boolean;
    phoneNumberId: string | null;
    businessAccountId?: string | null;
    /** Present when Meta's one-click signup is set up on the server; the button is hidden without it. */
    embeddedSignup?: { appId: string; configId: string } | null;
}

export function WabaSetupCard({ settings, onSaved }: { settings: WabaSettings; onSaved: (next: WabaSettings) => void }) {
    const [editing, setEditing] = useState(false);
    const [phoneNumberId, setPhoneNumberId] = useState("");
    const [accessToken, setAccessToken] = useState("");
    const [businessAccountId, setBusinessAccountId] = useState("");
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    async function save(hasWaba: boolean) {
        setSaving(true);
        setFormError(null);
        try {
            const res = await fetch(`${API_BASE}/whatsapp/settings`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(hasWaba ? { hasWaba, phoneNumberId, accessToken, businessAccountId: businessAccountId.trim() || undefined } : { hasWaba: false }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
            onSaved(json);
            setEditing(false);
            setAccessToken("");
        } catch (e: any) {
            setFormError(e.message || "Failed to save");
        } finally {
            setSaving(false);
        }
    }

    async function connectWithWhatsApp() {
        if (!settings.embeddedSignup) return;
        setSaving(true);
        setFormError(null);
        try {
            const signup = await startEmbeddedSignup(settings.embeddedSignup);
            const res = await fetch(`${API_BASE}/whatsapp/embedded-signup`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(signup),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
            onSaved({ ...json, embeddedSignup: settings.embeddedSignup });
            setEditing(false);
        } catch (e: any) {
            setFormError(e.message || "Could not connect WhatsApp");
        } finally {
            setSaving(false);
        }
    }

    return (
        <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-sm font-semibold">WhatsApp Business API (WABA)</h2>
                {settings.hasWaba ? <Badge variant="info">Automated</Badge> : <Badge variant="secondary">Human-in-the-loop</Badge>}
            </div>

            {settings.hasWaba && !editing ? (
                <div className="text-sm text-muted-foreground space-y-2">
                    <p>Sequence WhatsApp steps send automatically via phone number ID <code>{settings.phoneNumberId}</code>.</p>
                    <p>
                        {settings.businessAccountId
                            ? <>Template steps are checked against Business Account <code>{settings.businessAccountId}</code>.</>
                            : "Add the Business Account ID (Change credentials) to send approved templates from sequences."}
                    </p>
                    {formError && <p className="text-xs text-destructive">{formError}</p>}
                    <div className="flex gap-2">
                        {settings.embeddedSignup && (
                            <Button size="sm" variant="outline" data-write onClick={connectWithWhatsApp} disabled={saving}>Reconnect with WhatsApp</Button>
                        )}
                        <Button data-write size="sm" variant="outline" onClick={() => setEditing(true)}>Change credentials</Button>
                        <Button size="sm" variant="outline" data-write onClick={() => save(false)} disabled={saving}>Disable automation</Button>
                    </div>
                </div>
            ) : editing ? (
                <div className="space-y-2 max-w-sm">
                    <p className="text-xs text-muted-foreground">Enter your Meta WhatsApp Business phone number ID and access token. We verify them before saving.</p>
                    <Input placeholder="Phone number ID" value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} />
                    <Input placeholder="Access token" type="password" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} />
                    <Input placeholder="Business Account ID (for templates, optional)" inputMode="numeric" value={businessAccountId} onChange={(e) => setBusinessAccountId(e.target.value)} />
                    {formError && <p className="text-xs text-destructive">{formError}</p>}
                    <div className="flex gap-2">
                        <Button size="sm" data-write onClick={() => save(true)} disabled={saving || !phoneNumberId || !accessToken}>
                            {saving ? "Verifying..." : "Save"}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => { setEditing(false); setFormError(null); }}>Cancel</Button>
                    </div>
                </div>
            ) : (
                <div className="text-sm text-muted-foreground space-y-2">
                    <p>No WABA connected. WhatsApp sequence steps will queue a task for a rep to send manually instead of sending automatically.</p>
                    {formError && <p className="text-xs text-destructive">{formError}</p>}
                    <div className="flex gap-2">
                        {settings.embeddedSignup && (
                            <Button size="sm" data-write onClick={connectWithWhatsApp} disabled={saving}>
                                {saving ? "Connecting..." : "Connect with WhatsApp"}
                            </Button>
                        )}
                        <Button data-write size="sm" variant={settings.embeddedSignup ? "outline" : "default"} onClick={() => setEditing(true)}>
                            {settings.embeddedSignup ? "Enter credentials manually" : "Connect a WABA"}
                        </Button>
                    </div>
                </div>
            )}
        </Card>
    );
}
