import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { HardwareService } from "@/services/HardwareService";

// The team's own edge node: whether one is connected, and whether it answers.
export async function GET() {
  const ctx = await getCurrentContext();
  if (!ctx.teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const node = await prisma.edgeNode.findUnique({ where: { teamId: ctx.teamId }, select: { ipAddress: true, revokedAt: true } });
  if (!node || node.revokedAt) {
    return NextResponse.json({
      success: true,
      data: { configured: false, available: false, optional: true, required: false, status: "NOT_CONFIGURED", message: "No edge node is connected to this workspace." },
    });
  }

  const { connected, latencyMs, error } = await HardwareService.getStatus(ctx.teamId);
  return NextResponse.json({
    success: true,
    data: {
      configured: true,
      available: connected,
      optional: true,
      required: false,
      status: connected ? "UP" : "DOWN",
      message: connected ? "Edge node reachable." : `${error ?? "The edge node did not answer"}. Text that this node should mask is not sent anywhere until it is back.`,
      endpoint: node.ipAddress,
      latencyMs,
    },
  });
}
