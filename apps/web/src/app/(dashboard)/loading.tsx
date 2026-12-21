import { Skeleton } from "@/components/ui/Skeleton";

// Shown while any dashboard page loads. One file covers every page below it; the shell and nav stay in place.
export default function DashboardLoading() {
    return (
        <div role="status" aria-live="polite" aria-busy="true" className="space-y-6 p-2">
            <span className="sr-only">Loading</span>
            <Skeleton className="h-8 w-1/3" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
            </div>
            <Skeleton className="h-64 w-full" />
        </div>
    );
}
