import { after, NextRequest, NextResponse } from "next/server";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import { allowForEmail } from "@/lib/botCheck";

// Always answers the same, and does the account lookup and sending after the response, so neither
// the answer nor its timing shows which emails are registered.
export async function POST(req: NextRequest) {
    const limited = await applyRateLimit(req, RATE_LIMITS.REGISTRATION, "password-reset");
    if (limited) return limited;

    const body = await req.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

    // Per-address cap so this can't be used to flood someone's inbox, even from rotating IPs.
    if (email && email.length <= 254 && (await allowForEmail(email, "password-reset", 3, 60 * 60 * 1000))) {
        after(async () => {
            try {
                const { sendPasswordReset } = await import("@/lib/passwordReset");
                await sendPasswordReset(email);
            } catch (error) {
                console.error("Failed to send password reset email", error);
            }
        });
    }

    return NextResponse.json({ success: true });
}
