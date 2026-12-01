
import { loadSiteRedirects, toNextRedirects } from './config/siteRedirects.mjs';
import path from 'path';
import { fileURLToPath } from 'url';
import { withSentryConfig } from '@sentry/nextjs/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const isDevelopment = process.env.NODE_ENV !== 'production';
// Default local/CI builds avoid standalone trace-copy flakiness on Windows.
// Deploy targets can opt in explicitly via NEXT_OUTPUT_MODE=standalone.
const useStandaloneOutput =
    process.env.NEXT_OUTPUT_MODE === 'standalone' ||
    process.env.NEXT_USE_STANDALONE === 'true';
const usePackageImportOptimization =
    process.env.NEXT_OPTIMIZE_PACKAGE_IMPORTS !== 'false' &&
    process.env.NEXT_DISABLE_OPTIMIZE_PACKAGE_IMPORTS !== 'true';

/** @type {import('next').NextConfig} */
const nextConfig = {
    output: useStandaloneOutput ? 'standalone' : undefined,
    reactStrictMode: true,
    compress: true,
    // Don't advertise the framework in an `x-powered-by: Next.js` response header (roadmap S-17).
    poweredByHeader: false,
    // Three.js / R3F are ESM-only packages — Next.js webpack must transpile them
    // or the 3D canvas will silently fail to load in production.
    transpilePackages: ['three', '@react-three/fiber', '@react-three/drei'],
    turbopack: {
        root: repoRoot,
    },
    serverExternalPackages: [
        'ssh2',
        'docker-modem',
        '@genkit-ai/googleai',
        '@cfworker/json-schema',
        '@prisma/client',
        '@prisma/adapter-pg',
        'pg',
    ],
    experimental: {
        // Container build hosts report the machine's full core count through
        // os.cpus() (48 on Render's builder), so `next build` spawned 47
        // page-data/static-generation workers, each loading the whole app. Once
        // withSentryConfig added per-worker weight the build was OOM-killed.
        // A fixed pool keeps peak build memory independent of the host's cores.
        // Only the build pipeline reads this; dev and runtime are unaffected.
        cpus: 4,
        optimizePackageImports: isDevelopment || !usePackageImportOptimization
            ? []
            : ['lucide-react', 'recharts', 'date-fns', 'three', '@react-three/fiber', '@react-three/drei'],
    },
    images: {
        formats: ['image/avif', 'image/webp'],
        remotePatterns: [
            { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
            { protocol: 'https', hostname: '*.google.com' },
            { protocol: 'https', hostname: 'media.licdn.com' },
        ],
    },
    async headers() {
        return [
            {
                source: '/',
                headers: [
                    {
                        key: 'Link',
                        value: '</.well-known/api-catalog>; rel="api-catalog", </api/openapi.json>; rel="service-desc"; type="application/json", </docs>; rel="service-doc"; type="text/html", </llms.txt>; rel="describedby"; type="text/plain"',
                    },
                ],
            },
            {
                source: '/:path*',
                headers: [
                    {
                        key: 'X-DNS-Prefetch-Control',
                        value: 'on',
                    },
                    {
                        key: 'X-Content-Type-Options',
                        value: 'nosniff',
                    },
                    {
                        key: 'X-Frame-Options',
                        value: 'SAMEORIGIN',
                    },
                    {
                        key: 'Referrer-Policy',
                        value: 'strict-origin-when-cross-origin',
                    },
                    {
                        key: 'Permissions-Policy',
                        value: 'camera=(), microphone=(), geolocation=(), payment=()',
                    },
                    {
                        key: 'Strict-Transport-Security',
                        value: 'max-age=31536000; includeSubDomains; preload',
                    },
                ],
            },
            {
                source: '/:flow(login|signup|forgot-password|magic-link|verify-email|accept-invite|client-login|agent-login|complete-profile|onboarding|setup)/:path*',
                headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
            },
            {
                source: '/images/:path*',
                headers: [
                    {
                        key: 'Cache-Control',
                        value: 'public, max-age=31536000, immutable',
                    },
                ],
            },
            {
                source: '/(craftmyfunnel-logo.png|favicon.svg|favicon.ico|apple-touch-icon.png|favicon-16x16.png|favicon-32x32.png)',
                headers: [
                    {
                        key: 'Cache-Control',
                        value: 'public, max-age=31536000, immutable',
                    },
                ],
            },
        ];
    },
    // Public marketing pages have moved to the site. Keep app flows temporary
    // and resolve checkout returns before the public pricing redirect.
    async redirects() {
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, '');
        const marketingPaths = [
            '/', '/about', '/blog/:path*', '/careers/:path*', '/contact', '/docs/:path*',
            '/faq', '/help', '/industries/:path*', '/locations/:path*', '/pricing', '/privacy',
            '/products/:path*', '/regions/:path*', '/security', '/support', '/terms',
            '/trust/:path*', '/vs/:path*', '/data-deletion', '/google-api-disclosure', '/affiliates',
        ];
        const siteResourcePaths = [
            '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/llms.txt', '/llms-full.txt',
            '/uploads/:path*',
        ];
        const appCheckoutReturn = {
            source: '/pricing',
            has: [{ type: 'query', key: 'checkout', value: 'cancelled' }],
            destination: '/pricing/manage',
            permanent: false,
        };
        const appRedirects = [
            ['/audit-logs', '/settings/audit'],
            ['/governance/audit', '/settings/audit'],
            ['/governance/guardrails', '/settings/guardrails'],
            ['/governance/keys', '/settings/keys'],
            ['/automations/approvals', '/inbox?tab=approvals'],
            ['/settings/approvals', '/inbox?tab=approvals'],
            ['/settings/hitl', '/inbox?tab=approvals'],
            ['/approvals', '/inbox?tab=approvals'],
            ['/team', '/settings/team'],
            ['/crm', '/settings/crm'],
            ['/dashboard/settings', '/settings'],
        ];
        const legacy = [
            // Old marketing URLs -> Industries / Regions (Nov 2026 site rework).
            ['/use-cases', '/industries'],
            ['/use-cases/cybersecurity', '/industries/cybersecurity'],
            ['/use-cases/security-services', '/industries/gcc-services'],
            ['/use-cases/facility-management', '/industries/gcc-services'],
            ['/use-cases/managed-it-cloud', '/industries/managed-it-cloud'],
            ['/use-cases/managed-services', '/industries/managed-it-cloud'],
            ['/use-cases/ai-data-erp', '/industries/sap-erp'],
            ['/use-cases/staffing', '/industries/staffing'],
            ['/use-cases/consulting', '/industries/dpdp-consulting'],
            ['/use-cases/training', '/industries'],
            ['/use-cases/regions/:region', '/regions/:region'],
            ['/funnel', '/'],
        ];
        return [
            appCheckoutReturn,
            ...appRedirects.map(([source, destination]) => ({ source, destination, permanent: false })),
            ...(siteUrl ? legacy.map(([source, destination]) => ({ source, destination: siteUrl + destination, permanent: true })) : []),
            ...(siteUrl ? marketingPaths.map(source => ({ source, destination: siteUrl + source, permanent: true })) : []),
            ...(siteUrl ? siteResourcePaths.map(source => ({ source, destination: siteUrl + source, permanent: false })) : []),
        ].concat(
            // Rules editors add in the CMS (content/settings/redirects.json); built-in ones above win.
            toNextRedirects(loadSiteRedirects())
        );
    },
    webpack(config) {
        // Ensure three.js ESM builds resolve correctly in the webpack graph
        config.resolve.extensionAlias = {
            ...config.resolve.extensionAlias,
            '.js': ['.ts', '.tsx', '.js', '.jsx'],
        };
        return config;
    },
};

// Wraps the config so Sentry can inject its client bundle and (when
// SENTRY_AUTH_TOKEN + org/project are set) upload source maps at build time.
// With none of those env vars present the build still succeeds and simply skips
// the upload step, so this is safe to ship before Sentry is provisioned.
export default withSentryConfig(nextConfig, {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    silent: !process.env.CI,
});
