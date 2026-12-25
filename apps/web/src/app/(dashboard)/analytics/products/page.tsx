import { ProductReport } from "@/components/analytics/ProductReport";
import { linkedDates } from "@/components/analytics/channelReportCopy";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> }) {
    const dates = linkedDates(await searchParams);
    return (
        <div className="space-y-6">
            {/* Other dates in the address, or none, start the report again. */}
            <ProductReport key={dates ? `${dates.from} ${dates.to}` : ""} dates={dates} />
        </div>
    );
}
