import { AnalyticsTabs } from "@/components/dashboard/AnalyticsTabs";
import { ChannelReport } from "@/components/analytics/ChannelReport";

export default function ChannelsPage() {
    return (
        <div className="space-y-6">
            <AnalyticsTabs />
            <ChannelReport />
        </div>
    );
}
