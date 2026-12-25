"use client";

import { useState } from "react";

const inputClass = "w-full rounded-lg border border-foreground/10 bg-background/70 px-3 py-2.5 text-sm text-foreground outline-none transition focus:border-primary/70";
const labelClass = "mb-2 block text-xs font-medium text-muted-foreground";
const buttonClass = "rounded-lg bg-primary/90 px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/80 disabled:opacity-60";

// A paid add-on we grant per workspace. The server refuses to connect a node without the grant.
export default function EdgeNodePairingSection({ apiBase, purchased, paired, pairingStatus, endsAt }: { apiBase: string; purchased: boolean; paired: boolean; pairingStatus: string; endsAt?: string | null }) {
  const [fingerprint, setFingerprint] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [nodeApiKey, setNodeApiKey] = useState<string | null>(null);
  const [pairAgain, setPairAgain] = useState(false);

  async function pair() {
    setPairing(true);
    setPairError(null);
    try {
      const res = await fetch(`${apiBase.replace(/\/$/, "")}/edge/nodes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hardwareFingerprint: fingerprint, publicKey, endpoint }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setNodeApiKey(data.nodeApiKey);
    } catch (error: any) {
      setPairError(error?.message || "Failed to pair edge node");
    } finally {
      setPairing(false);
    }
  }

  return (
    <section className="rounded-lg border border-foreground/10 bg-background/60 p-5">
      <h3 className="text-lg font-semibold text-foreground">Covospan EDGE node (paid add-on)</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        A node you run that masks replies before they reach an AI model. Your text goes to your node only. If it is offline, that text is not sent to an AI model.
      </p>
      {endsAt && <p className="mt-2 text-sm text-warning">This add-on ends on {new Date(endsAt).toLocaleString()}. <a className="underline" href="https://craftmyfunnel.live/contact" target="_blank" rel="noreferrer">Contact us</a> to keep it.</p>}
      {nodeApiKey ? (
        <div className="mt-4 space-y-2 rounded-lg border border-success/30 bg-success/10 p-4 text-sm text-foreground" role="status">
          <p>Node connected. Set this as <code>EDGE_API_KEY</code> on the node and restart it. It is shown only once.</p>
          <code className="block break-all font-mono text-xs">{nodeApiKey}</code>
        </div>
      ) : paired && !pairAgain ? (
        <div className="mt-4 space-y-3 text-sm">
          <div className="rounded-lg bg-success/10 border border-success/30 p-4 text-success">Node paired ({pairingStatus}).</div>
          {purchased && <button type="button" className={buttonClass} onClick={() => setPairAgain(true)}>Pair again (new key)</button>}
        </div>
      ) : purchased ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-muted-foreground">
            Find the hardware fingerprint and public key in your node&apos;s startup log (printed once it is powered on with cloud connectivity configured).
          </p>
          <label className="block"><span className={labelClass}>Hardware fingerprint</span><input className={inputClass} value={fingerprint} onChange={(e) => setFingerprint(e.target.value)} /></label>
          <label className="block"><span className={labelClass}>Public key (PEM)</span><textarea className={`${inputClass} min-h-28 font-mono text-xs`} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} /></label>
          <label className="block"><span className={labelClass}>Public https address of the node, such as a tunnel to it. A local test server may also accept its configured private address.</span><input className={inputClass} value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://edge.yourcompany.com" /></label>
          {pairError && <p className="text-xs text-chart-4" role="alert">{pairError}</p>}
          <button type="button" data-write onClick={pair} disabled={pairing || !fingerprint || !publicKey || !endpoint} className={buttonClass}>
            {pairing ? "Pairing..." : "Pair node"}
          </button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          Only needed if you&apos;ve bought it. Skip this otherwise, or{" "}
          <a className="underline" href="https://craftmyfunnel.live/contact" target="_blank" rel="noreferrer">ask us to add it</a>.
        </p>
      )}
    </section>
  );
}
