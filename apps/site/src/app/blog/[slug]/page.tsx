import { jsonLdScript } from "@/lib/jsonLd";
import { getBlogPostBySlug, getBlogPosts } from '@/lib/blog';
import { notFound } from 'next/navigation';
import { Metadata } from 'next';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowLeft } from 'lucide-react';
import { APP_URL } from '../../../../config/appUrl.mjs';

interface BlogPostPageProps {
  params: Promise<{
    slug: string;
  }>;
}

// Generate static params for SEO/performance
export function generateStaticParams() {
  const posts = getBlogPosts();
  return posts.map((post) => ({
    slug: post.slug,
  }));
}

export async function generateMetadata({ params }: BlogPostPageProps): Promise<Metadata> {
  const resolvedParams = await params;
  const post = getBlogPostBySlug(resolvedParams.slug);

  if (!post) {
    return {
      title: 'Post Not Found',
    };
  }

  const siteUrl = (process.env["NEXT_PUBLIC_SITE_URL"] || "https://craftmyfunnel.live").replace(/\/$/, "");
  const canonicalUrl = `${siteUrl}/blog/${resolvedParams.slug}`;

  return {
    title: `${post.title} | CraftMyFunnel AI Blog`,
    description: post.description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      images: [{ url: '/images/brand/share-card.jpg', width: 1200, height: 630, alt: 'CraftMyFunnel AI: Someone is ready to buy. Are you in the picture?' }],
      title: post.title,
      description: post.description,
      type: 'article',
      publishedTime: post.date,
      url: canonicalUrl,
      authors: ['CraftMyFunnel Editorial Team'],
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.description,
    },
  };
}

export default async function BlogPostPage({ params }: BlogPostPageProps) {
  const resolvedParams = await params;
  const post = getBlogPostBySlug(resolvedParams.slug);

  if (!post) {
    notFound();
  }

  const siteUrl = (process.env["NEXT_PUBLIC_SITE_URL"] || "https://craftmyfunnel.live").replace(/\/$/, "");
  const postUrl = `${siteUrl}/blog/${post.slug}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          {
            "@type": "ListItem",
            "position": 1,
            "name": "Home",
            "item": siteUrl
          },
          {
            "@type": "ListItem",
            "position": 2,
            "name": "Blog",
            "item": `${siteUrl}/blog`
          },
          {
            "@type": "ListItem",
            "position": 3,
            "name": post.title,
            "item": postUrl
          }
        ]
      },
      {
        "@type": "BlogPosting",
        "headline": post.title,
        "description": post.description,
        "datePublished": post.date,
        "dateModified": post.date,
        "mainEntityOfPage": {
          "@type": "WebPage",
          "@id": postUrl,
        },
        "author": {
          "@type": "Organization",
          "name": "CraftMyFunnel Editorial Team",
          "url": siteUrl,
        },
        "publisher": {
          "@type": "Organization",
          "name": "CraftMyFunnel",
          "url": siteUrl,
          "logo": {
            "@type": "ImageObject",
            "url": `${siteUrl}/favicon.ico`,
          },
        },
      }
    ]
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }}
      />
      <article className="container mx-auto px-4 pt-6 pb-16 max-w-4xl">
        <Link href="/blog" className="inline-flex items-center text-sm font-medium text-muted-foreground hover:text-foreground mb-8 transition-colors">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Blog
        </Link>

        <header className="mb-12">
          <h1 className="text-4xl md:text-5xl lg:text-6xl font-medium tracking-tight mb-6 leading-tight text-foreground">
            {post.title}
          </h1>
          <div className="flex items-center space-x-4 text-muted-foreground border-b pb-8">
            <time dateTime={post.date}>
              {new Date(post.date).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </time>
            <span>&bull;</span>
            <span>6 min read</span>
          </div>
        </header>

        <div className="prose prose-lg max-w-none prose-headings:font-bold prose-a:text-link prose-a:hover:text-link-hover prose-code:before:content-none prose-code:after:content-none">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              table: ({ node: _node, ...props }) => (
                <div role="region" aria-label="Table" tabIndex={0} className="overflow-x-auto"><table {...props} /></div>
              ),
            }}
          >
            {post.content}
          </ReactMarkdown>
        </div>

        {/* Related Product Solutions Cross-Links for SEO & Internal Equity */}
        <div className="mt-16 pt-10 border-t border-[#1A1414]/10">
          <div className="mb-6">
            <h3 className="text-xl font-bold text-foreground">Explore Governed Outreach Solutions</h3>
            <p className="text-sm text-muted-foreground">Discover dedicated systems designed for signal capture, AI personalization, and deliverability control.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Link href="/products/fluid-funnel-engine" className="p-4 rounded-xl border border-border bg-card hover:border-primary hover:bg-secondary transition-all group">
              <div className="font-semibold text-foreground group-hover:text-link text-sm mb-1">Fluid Funnel Engine &rarr;</div>
              <p className="text-xs text-muted-foreground line-clamp-2">Adaptive multi-stage sequence routing that shifts cadences based on prospect engagement.</p>
            </Link>
            <Link href="/products/buyer-signals" className="p-4 rounded-xl border border-border bg-card hover:border-primary hover:bg-secondary transition-all group">
              <div className="font-semibold text-foreground group-hover:text-link text-sm mb-1">Buyer Signals — NetJana &rarr;</div>
              <p className="text-xs text-muted-foreground line-clamp-2">Zero-latency intent capture across job postings, executive moves, and tech migrations.</p>
            </Link>
            <Link href="/products/ai-outreach" className="p-4 rounded-xl border border-border bg-card hover:border-primary hover:bg-secondary transition-all group">
              <div className="font-semibold text-foreground group-hover:text-link text-sm mb-1">AI Outreach — CMF Core &rarr;</div>
              <p className="text-xs text-muted-foreground line-clamp-2">Multi-model draft generation with strict prompt guardrails and deliverability headers.</p>
            </Link>
            <Link href="/products/human-layer" className="p-4 rounded-xl border border-border bg-card hover:border-primary hover:bg-secondary transition-all group">
              <div className="font-semibold text-foreground group-hover:text-link text-sm mb-1">Human Layer &rarr;</div>
              <p className="text-xs text-muted-foreground line-clamp-2">Caller tasks with the outreach history, for the follow-ups a person should make.</p>
            </Link>
            <Link href="/products/covospan-edge" className="p-4 rounded-xl border border-border bg-card hover:border-primary hover:bg-secondary transition-all group">
              <div className="font-semibold text-foreground group-hover:text-link text-sm mb-1">Covospan EDGE &rarr;</div>
              <p className="text-xs text-muted-foreground line-clamp-2">A paid add-on node that masks recognised personal data before connected AI steps read it.</p>
            </Link>
            <Link href="/industries" className="p-4 rounded-xl border border-border bg-card hover:border-primary hover:bg-secondary transition-all group">
              <div className="font-semibold text-foreground group-hover:text-link text-sm mb-1">Vertical Playbooks &rarr;</div>
              <p className="text-xs text-muted-foreground line-clamp-2">Pre-engineered outbound playbooks for SaaS, staffing, consulting, IT MSPs, and FM.</p>
            </Link>
          </div>
        </div>

        {/* In-Article Conversion & Backlink Box */}
        <div className="mt-12 p-8 rounded-2xl bg-[#E8DFD2] border border-[#1A1414]/10 text-center space-y-4">
          <h3 className="text-2xl font-bold text-[#1A1414]">Outreach Your Team Can Stand Behind</h3>
          <p className="text-[#1A1414]/75 max-w-xl mx-auto text-sm">
            Draft with AI, approve AI-written messages before they are sent (on by default), and keep replies and opt-outs in one workspace.
          </p>
          <div className="pt-2 flex justify-center gap-4">
            <Link href={`${APP_URL}/signup`} className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-[#1A1414] font-semibold text-sm transition-all shadow-lg shadow-blue-500/20">
              Start Pilot &rarr;
            </Link>
            <Link href="/pricing" className="px-6 py-2.5 rounded-xl border border-[#1A1414]/15 hover:bg-[#E8DFD2] text-[#1A1414]/75 font-semibold text-sm transition-all">
              View Pricing
            </Link>
          </div>
        </div>
      </article>
    </>
  );
}
