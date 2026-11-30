import PartnerVerifyButton from "./PartnerVerifyButton";

// Opening the emailed link only shows this page; the link is used when the partner presses the
// button, so a mail scanner that opens links cannot use it up.
export default async function PartnerVerifyPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
    const { token } = await searchParams;
    return (
        <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
            <div className="w-full max-w-sm border border-border bg-card p-6">
                <h1 className="text-lg font-semibold">Partner sign-in</h1>
                <PartnerVerifyButton token={typeof token === "string" ? token : ""} />
            </div>
        </div>
    );
}
