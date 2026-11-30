"use client";

// The browser bundle carries no Sentry: server-side errors reach Sentry through
// onRequestError in src/instrumentation.ts.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
    return (
        <html>
            <body className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
                <div className="text-center">
                    <h2 className="text-3xl font-semibold">Something went wrong</h2>
                    <button onClick={reset} className="mt-6 border px-5 py-2">Try again</button>
                </div>
            </body>
        </html>
    );
}
