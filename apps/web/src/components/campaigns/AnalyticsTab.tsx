"use client"

import FunnelChart from "@/components/analytics/FunnelChart"
import MetricCard from "@/components/analytics/MetricCard"
import { Send, MailOpen, MousePointerClick, MessageCircle } from "lucide-react"

interface AnalyticsTabProps {
    data: any
}

export default function AnalyticsTab({ data }: AnalyticsTabProps) {
    // Safe defaults
    const funnel = data?.funnel || { sent: 0, opened: 0, clicked: 0, replied: 0 };

    // Calculate Rates
    const openRate = funnel.sent > 0 ? ((funnel.opened / funnel.sent) * 100).toFixed(1) : "0.0";
    const clickRate = funnel.opened > 0 ? ((funnel.clicked / funnel.opened) * 100).toFixed(1) : "0.0";
    const replyRate = funnel.sent > 0 ? ((funnel.replied / funnel.sent) * 100).toFixed(1) : "0.0";

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <MetricCard
                    label="Sent"
                    value={funnel.sent}
                    icon={Send}
                    color="text-primary"
                />
                <MetricCard
                    label="Open Rate"
                    value={`${openRate}%`}
                    icon={MailOpen}
                    color="text-success"
                />
                <MetricCard
                    label="Click Rate"
                    value={`${clickRate}%`}
                    icon={MousePointerClick}
                    color="text-primary"
                />
                <MetricCard
                    label="Reply Rate"
                    value={`${replyRate}%`}
                    icon={MessageCircle}
                    color="text-chart-4"
                />
            </div>

            <FunnelChart data={funnel} />
        </div>
    )
}
