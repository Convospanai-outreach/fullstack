import { NextResponse } from "next/server";
import { EmailService } from "@/lib/emailService";
import { provisionUserTeam } from "@/lib/passwordOnboarding";

// POST, not GET: verifying consumes the token, and a link prefetcher or mail scanner must not be able to use it up.
export async function POST(req: Request) {
    try {
        const body = await req.json().catch(() => null);
        const token = typeof body?.token === "string" ? body.token : "";
        if (!token) {
            return NextResponse.json({ error: "Verification token is required" }, { status: 400 });
        }

        const result = await EmailService.verifyToken(token);
        if (!result.success) {
            return NextResponse.json({ error: result.error || "Invalid or expired verification link" }, { status: 400 });
        }

        if (result.email) {
            await provisionUserTeam(result.email);
        }

        return NextResponse.json({ success: true, email: result.email });
    } catch (error) {
        return NextResponse.json({ error: "Failed to verify email" }, { status: 500 });
    }
}
