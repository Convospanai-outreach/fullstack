"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

// Shown where marketing email is set up or launched while the team has no postal address.
// The address goes in every marketing email footer; with the team setting REQUIRE_POSTAL_ADDRESS on,
// sends wait until it is added.
export function PostalAddressBanner() {
    const [missing, setMissing] = useState(false);

    useEffect(() => {
        let active = true;
        fetch("/api/settings/compliance")
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (active && data && !data.degraded && !data.noTeam) setMissing(!String(data.mailingAddress ?? "").trim());
            })
            .catch(() => {});
        return () => {
            active = false;
        };
    }, []);

    if (!missing) return null;
    return (
        <div role="status" className="rounded-xl border border-warning/20 bg-warning/10 p-3.5 text-sm">
            <p className="font-semibold text-foreground">Add your business postal address before sending.</p>
            <p className="text-muted-foreground">
                It is required in the footer of every marketing email.{" "}
                <Link href="/settings/general" className="font-medium text-primary underline">
                    Add it in Settings &rarr; General
                </Link>
            </p>
        </div>
    );
}
