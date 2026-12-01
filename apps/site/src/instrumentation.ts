import * as Sentry from '@sentry/nextjs';
import { scrubBreadcrumb, scrubEvent, scrubSpan } from './lib/sentryScrub';

export async function register() {
    if (process.env['NEXT_RUNTIME'] !== 'nodejs') return;
    const dsn = process.env['SENTRY_DSN'];
    Sentry.init({
        ...(dsn ? { dsn } : {}),
        tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
        environment: process.env.NODE_ENV || 'development',
        // Sentry 11 collects more by default; this keeps the v10 sendDefaultPii: false behaviour.
        dataCollection: {
            userInfo: false,
            cookies: false,
            httpHeaders: {
                request: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
                response: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
            },
            httpBodies: [],
            urlQueryParams: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
            genAI: { inputs: false, outputs: false },
            databaseQueryData: false,
            queues: false,
            graphQL: { document: false, variables: false },
        },
        beforeSend: scrubEvent,
        beforeSendSpan: scrubSpan,
        beforeBreadcrumb: scrubBreadcrumb,
    });
}

export const onRequestError = Sentry.captureRequestError;
