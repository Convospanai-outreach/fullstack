import * as Sentry from '@sentry/nextjs';
import { scrubBreadcrumb, scrubEvent, scrubSpan } from './lib/sentryScrub';

export async function register() {
    if (process.env['NEXT_RUNTIME'] === 'nodejs') {
        // Initialise Sentry first, before the hardware-verify logic can early-return
        // (which it does whenever ENABLE_WEB_HARDWARE_VERIFY is unset, i.e. in prod).
        // No-op until SENTRY_DSN is provisioned.
        const sentryDsn = process.env['SENTRY_DSN'];
        Sentry.init({
            ...(sentryDsn ? { dsn: sentryDsn } : {}),
            tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
            debug: false,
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
            beforeSend(event) {
                if (process.env.NODE_ENV === 'development') {
                    return null;
                }
                return scrubEvent(event);
            },
            beforeSendSpan: scrubSpan,
            beforeBreadcrumb: scrubBreadcrumb,
        });

        const runtimeMode = process.env['CRAFTMYFUNNEL_RUNTIME_MODE'];
        const isVercelRuntime = process.env['VERCEL'] === '1' || Boolean(process.env['VERCEL_ENV']);
        const explicitlyEnabled = process.env['ENABLE_WEB_HARDWARE_VERIFY'] === 'true';
        const betaSkipEnabled = process.env['BETA_SKIP_HARDWARE_VERIFY'] === 'true';
        const shouldSkipHardwareVerification =
            isVercelRuntime ||
            !explicitlyEnabled ||
            runtimeMode === 'email_first_beta' ||
            betaSkipEnabled;

        if (shouldSkipHardwareVerification) {
            const reason = isVercelRuntime
                ? 'Vercel/serverless runtime'
                : !explicitlyEnabled
                    ? 'ENABLE_WEB_HARDWARE_VERIFY not set'
                    : runtimeMode === 'email_first_beta'
                        ? 'email_first_beta mode'
                        : betaSkipEnabled
                            ? 'BETA_SKIP_HARDWARE_VERIFY flag'
                            : 'serverless runtime';
            console.log(`Skipping hardware verification: ${reason}.`);
            return;
        }
        try {
            const { HardwareService } = await import('./services/HardwareService');
            // Only run on the server side
            console.log('Starting Hardware Verification...');
            await HardwareService.verifyHardwareIdentity();
        } catch (error) {
            console.warn('Warning: Hardware Verification Failed (Running in Software-Only Mode)');
            // throw new Error('Hardware verification failed'); // Disabled for Beta
        }
    }
}

// Reports server/SSR errors to Sentry. Next 16 calls this hook automatically.
export const onRequestError = Sentry.captureRequestError;
