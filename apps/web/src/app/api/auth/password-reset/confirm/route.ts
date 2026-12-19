import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { applyRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import { passwordProblem, registerSchema } from "@/lib/passwordAuth";
import { applyPasswordReset, findResetAccount } from "@/lib/passwordReset";
import { logger } from "@/lib/logger";

const bodySchema = z.object({ token: z.string().min(1).max(200), password: registerSchema.shape.password });
const DEAD_LINK = "This link has expired or was already used. Request a new one.";

export async function POST(req: NextRequest) {
    const limited = await applyRateLimit(req, RATE_LIMITS.REGISTRATION, "password-reset-confirm");
    if (limited) return limited;

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const { token, password } = parsed.data;

    const user = await findResetAccount(token);
    if (!user) return NextResponse.json({ error: DEAD_LINK }, { status: 400 });

    const problem = await passwordProblem(password, user.email);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    if (!(await applyPasswordReset(token, user, password))) {
        return NextResponse.json({ error: DEAD_LINK }, { status: 400 });
    }
    logger.info("auth.password_reset", { userId: user.id });
    return NextResponse.json({ success: true });
}
