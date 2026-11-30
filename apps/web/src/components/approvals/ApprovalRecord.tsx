"use client";

import useSWR from "swr";
import { format } from "date-fns";

interface RecordResponse {
  record: { id: string; action: string; status: string; at: string; by: string | null }[];
}

const fetcher = async (url: string) => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`overview ${res.status}`);
  return res.json();
};

// "email_draft_approval" -> "Email draft approval"
function words(code: string) {
  const text = code.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// The last five approve/reject decisions (moved here from Home). Renders nothing if the API is unavailable.
export function ApprovalRecord() {
  const { data, error } = useSWR<RecordResponse>("/api/dashboard/overview", fetcher);
  if (error || !data?.record) return null;

  return (
    <section aria-labelledby="approval-record-heading">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="approval-record-heading" className="text-sm font-medium text-foreground">Approval record</h2>
        <span className="text-xs text-muted-foreground">Keeps decisions and outcomes, never message text.</span>
      </div>
      {data.record.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
          Every draft you approve or reject is listed here, starting with your first one.
        </p>
      ) : (
        <div className="glass overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">When</th>
                <th className="px-4 py-2.5 font-medium">Who</th>
                <th className="px-4 py-2.5 font-medium">Action</th>
                <th className="px-4 py-2.5 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.record.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="px-4 py-2.5 text-muted-foreground">{format(new Date(r.at), "d MMM, HH:mm")}</td>
                  <td className="px-4 py-2.5 text-foreground">{r.by ?? "System"}</td>
                  <td className="px-4 py-2.5 text-foreground">{words(r.action)}</td>
                  <td className={`px-4 py-2.5 font-medium ${r.status === "APPROVED" ? "text-success" : "text-destructive"}`}>{words(r.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
