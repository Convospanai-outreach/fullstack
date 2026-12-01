import { jsonLdScript } from "@/lib/jsonLd";
import { getBlogPosts } from '@/lib/blog';
import Link from 'next/link';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'B2B Growth Insights | CraftMyFunnel',
  description: 'Practical articles on B2B growth systems, GTM strategy, revenue operations, and governed AI workflows from Siddharth Tewari.',
  openGraph: {
    images: [{ url: '/images/brand/share-card.jpg', width: 1200, height: 630, alt: 'CraftMyFunnel AI: Someone is ready to buy. Are you in the picture?' }],
    title: 'B2B Growth Insights | CraftMyFunnel',
    description: 'Practical articles on B2B growth systems, GTM strategy, revenue operations, and governed AI workflows.',
    type: 'website',
  },
  alternates: { canonical: "/blog" },
};

export default function BlogIndex() {
  const posts = getBlogPosts();
  const siteUrl = (process.env["NEXT_PUBLIC_SITE_URL"] || "https://craftmyfunnel.live").replace(/\/$/, "");

  const collectionSchema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "name": "B2B Growth Insights",
    "description": "Articles on B2B growth systems, GTM strategy, revenue operations, and governed AI workflows.",
    "url": `${siteUrl}/blog`,
    "mainEntity": {
      "@type": "ItemList",
      "itemListElement": posts.map((post, idx) => ({
        "@type": "ListItem",
        "position": idx + 1,
        "url": `${siteUrl}/blog/${post.slug}`,
        "name": post.title,
        "description": post.description,
      })),
    },
  };

  return (
    <div className="container mx-auto px-4 pt-6 pb-16 max-w-5xl">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(collectionSchema) }}
      />
      <div className="mb-12">
        <h1 className="text-4xl md:text-5xl font-medium tracking-tight mb-4 text-foreground">
          B2B Growth Insights
        </h1>
        <p className="text-xl text-muted-foreground">
          Practical ideas for carrying buyer context from marketing to sales to operations.
        </p>
      </div>

      <section className="mb-12 rounded-xl border bg-card p-6 md:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary mb-3">From the founder</p>
        <h2 className="text-2xl font-bold mb-3">Siddharth Tewari</h2>
        <p className="text-muted-foreground mb-5">
          I build B2B growth systems and GTM strategy. After 15+ years leading marketing and revenue operations across SaaS and multi-brand businesses, I write about the handoffs, decisions, and governed workflows that help teams carry buyer context forward.
        </p>
        <div className="flex flex-wrap gap-4 text-sm font-medium text-primary">
          <a href="https://medium.com/@tewari.85/why-b2b-growth-breaks-between-marketing-sales-and-operations-11fde19a73b1" className="hover:underline">Read the latest essay &rarr;</a>
          <a href="https://www.youtube.com/@SiddharthTewari4U" className="hover:underline">YouTube channel &rarr;</a>
          <a href="https://b2bsystembuilder.substack.com/" className="hover:underline">Subscribe on Substack &rarr;</a>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        {posts.map((post) => (
          <Link href={`/blog/${post.slug}`} key={post.slug} className="group flex flex-col space-y-3 block border rounded-xl p-6 transition-all hover:shadow-lg hover:border-primary/50 bg-card">
            {post.category && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{post.category}</p>}
            <p className="text-sm text-muted-foreground">
              {new Date(post.date).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </p>
            <h2 className="text-2xl font-bold group-hover:text-primary transition-colors line-clamp-2">
              {post.title}
            </h2>
            <p className="text-muted-foreground line-clamp-3">
              {post.description}
            </p>
            <div className="pt-4 mt-auto">
              <span className="text-primary font-medium text-sm group-hover:underline">
                Read Article &rarr;
              </span>
            </div>
          </Link>
        ))}
      </div>

      {posts.length === 0 && (
        <div className="text-center py-20">
          <p className="text-muted-foreground text-lg">No posts available yet. Check back soon!</p>
        </div>
      )}
    </div>
  );
}
