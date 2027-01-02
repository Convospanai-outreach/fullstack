"use client";

import { useEffect, useState } from "react";
import { Handshake, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { confirmAction } from "@/components/ui/confirmAction";

type PartnerLink = { id: string; code: string; label: string | null; status: string; createdAt: string; clicks: number; signups: number };
type Balance = { currency: string; onHold: number; payable: number; paid: number };
type Partner = { id: string; name: string; email: string; status: string; createdAt: string; links: PartnerLink[]; balances: Balance[] };

// Amounts are in the currency's smallest unit (cents, paise).
const money = (amount: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount / 100);
type Data = { enabled: boolean; partners: Partner[] };

// Invite-only partner referrals: add a partner, give them links, see clicks and new workspaces per link.
export default function PartnersTab({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [origin, setOrigin] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [refunded, setRefunded] = useState("");
  const [references, setReferences] = useState<Record<string, string>>({});

  const load = async () => {
    setError(null);
    try {
      const response = await fetch("/api/superadmin/partners", { cache: "no-store" });
      if (response.status === 401) return onLoggedOut();
      if (!response.ok) throw new Error(String(response.status));
      setData(await response.json());
    } catch {
      setError("Couldn't load partners.");
    }
  };

  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/superadmin/partners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.status === 401) return onLoggedOut();
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Couldn't save the change.");
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the change.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addPartner = async () => {
    if (await act({ action: "addPartner", name, email })) {
      setName("");
      setEmail("");
    }
  };

  const recordRefund = async () => {
    const minor = Math.round(Number(refunded) * 100);
    if (await act({ action: "recordRefund", invoiceNumber: invoiceNumber.trim(), refundedAmount: minor })) {
      setInvoiceNumber("");
      setRefunded("");
    }
  };

  const recordPayout = async (partner: Partner, balance: Balance) => {
    const key = `${partner.id}:${balance.currency}`;
    const confirmed = await confirmAction(
      `Record that you paid ${partner.name} ${money(balance.payable, balance.currency)}? Do this only after the money has been sent.`,
      "Record payout",
    );
    if (!confirmed) return;
    if (await act({ action: "recordPayout", partnerId: partner.id, currency: balance.currency, reference: references[key] ?? "" })) {
      setReferences((current) => ({ ...current, [key]: "" }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
          <Handshake className="h-4 w-4 text-primary" />
          Partners
        </h3>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {data && !data.enabled && (
        <p className="rounded-[2px] border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          The <code>partner_referrals</code> switch is off (Features &amp; Teams). Links open the sign-up page but no clicks
          or sign-ups are recorded until it is on.
        </p>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}

      <GlassCard className="p-4">
        <p className="mb-2 text-xs font-semibold text-foreground">Add a partner</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button size="sm" onClick={() => void addPartner()} disabled={busy || !name.trim() || !email.trim()}>
            Add partner
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          A sign-up is counted when a new person creates a new workspace after opening the link in the same browser
          session, within 60 days of the click. The partner&apos;s own email never counts.
        </p>
      </GlassCard>

      <GlassCard className="p-4">
        <p className="mb-2 text-xs font-semibold text-foreground">Refunds and disputes</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input placeholder="Invoice number (INV-...)" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
          <Input placeholder="Total refunded, e.g. 49.50" inputMode="decimal" value={refunded} onChange={(e) => setRefunded(e.target.value)} />
          <Button size="sm" onClick={() => void recordRefund()} disabled={busy || !invoiceNumber.trim() || !(Number(refunded) > 0)}>
            Record refund
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void act({ action: "recordDispute", invoiceNumber: invoiceNumber.trim() })}
            disabled={busy || !invoiceNumber.trim()}
          >
            Mark disputed
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Record refunds and chargebacks made in Razorpay here; the app doesn&apos;t pick them up on its own. Enter the
          total refunded so far in the invoice&apos;s currency. A commission not yet paid out shrinks or is cancelled; one
          already paid out comes off the partner&apos;s next payout.
        </p>
      </GlassCard>

      {data?.partners.length === 0 && <p className="text-xs text-muted-foreground">No partners yet.</p>}

      {data?.partners.map((partner) => (
        <GlassCard key={partner.id} className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">
                {partner.name}
                {partner.status === "suspended" && <span className="ml-2 text-xs font-normal text-destructive">Suspended</span>}
              </p>
              <p className="truncate text-xs text-muted-foreground">{partner.email}</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void act({ action: "addLink", partnerId: partner.id })}>
                New link
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void act({ action: "setPartnerStatus", partnerId: partner.id, status: partner.status === "suspended" ? "approved" : "suspended" })
                }
              >
                {partner.status === "suspended" ? "Reinstate" : "Suspend"}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-foreground">Commission</p>
            {partner.status === "suspended" && (
              <p className="text-xs text-muted-foreground">Suspended: earns no commission and can&apos;t be paid out.</p>
            )}
            {partner.balances.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                None yet. Referred workspaces earn 32% of each subscription payment before tax for their first 12 months,
                payable 30 days after each payment.
              </p>
            ) : (
              partner.balances.map((balance) => {
                const key = `${partner.id}:${balance.currency}`;
                return (
                  <div key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                    <span>On hold {money(balance.onHold, balance.currency)}</span>
                    <span className={balance.payable < 0 ? "text-destructive" : "font-semibold text-foreground"}>
                      Payable {money(balance.payable, balance.currency)}
                    </span>
                    <span className="text-muted-foreground">Paid {money(balance.paid, balance.currency)}</span>
                    {balance.payable > 0 && partner.status !== "suspended" && (
                      <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                        <Input
                          className="h-8 min-w-0 flex-1 sm:w-44 sm:flex-none"
                          placeholder="Payment reference"
                          value={references[key] ?? ""}
                          onChange={(e) => setReferences((current) => ({ ...current, [key]: e.target.value }))}
                        />
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void recordPayout(partner, balance)}>
                          Record payout
                        </Button>
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {partner.links.length === 0 ? (
            <p className="text-xs text-muted-foreground">No links yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Link</th>
                    <th className="py-1 pr-3 font-medium">Clicks (60 days)</th>
                    <th className="py-1 pr-3 font-medium">New workspaces</th>
                    <th className="py-1 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {partner.links.map((link) => (
                    <tr key={link.id} className="border-t border-border">
                      <td className="py-1.5 pr-3 font-mono text-foreground">
                        <span className={link.status === "revoked" ? "line-through opacity-60" : ""}>{`${origin}/r/${link.code}`}</span>
                      </td>
                      <td className="py-1.5 pr-3">{link.clicks}</td>
                      <td className="py-1.5 pr-3">{link.signups}</td>
                      <td className="py-1.5 text-right">
                        {link.status === "active" ? (
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act({ action: "revokeLink", linkId: link.id })}>
                            Revoke
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">Revoked</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      ))}
    </div>
  );
}
