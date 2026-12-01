import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CraftMyFunnel AI — Governed Funnel Workflows',
    short_name: 'CraftMyFunnel',
    description: 'Governed B2B buyer signal detection, AI outreach with human approval, and qualified meeting pipeline management.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F3EDE4',
    theme_color: '#5C1A2B',
    icons: [
      {
        src: '/images/brand/favicon-16.png',
        sizes: '16x16',
        type: 'image/png',
      },
      {
        src: '/images/brand/favicon-32.png',
        sizes: '32x32',
        type: 'image/png',
      },
      {
        src: '/images/brand/apple-touch-icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
      {
        src: '/images/brand/logo-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/images/brand/logo-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
