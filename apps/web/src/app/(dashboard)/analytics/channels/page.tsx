import { ChannelReport } from "@/components/analytics/ChannelReport";
import { linkedDates } from "@/components/analytics/channelReportCopy";

export default async function ChannelsPage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> }) {
    const dates = linkedDates(await searchParams);
    return (
        <div className="space-y-6">
            {/* Other dates in the address, or none, start the report again. */}
            <ChannelReport key={dates ? `${dates.from} ${dates.to}` : ""} dates={dates} />
        </div>
    );
}
