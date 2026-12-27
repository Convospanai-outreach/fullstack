const ROBOTS = `# https://contentsignals.org/ - IETF draft-romm-aipref-contentsignals
# AI systems may read and cite this site; they may not use it for training.
User-Agent: *
Allow: /
Disallow: /admin
Disallow: /dashboard
Disallow: /settings
Disallow: /api
Content-Signal: search=yes, ai-input=yes, ai-train=no

User-Agent: OAI-SearchBot
User-Agent: ChatGPT-User
User-Agent: PerplexityBot
User-Agent: Perplexity-User
User-Agent: Claude-SearchBot
User-Agent: Claude-User
User-Agent: Googlebot
User-Agent: Google-GeminiNotebook
User-Agent: Bingbot
User-Agent: YouBot
User-Agent: DuckAssistBot
User-Agent: MistralAI-User
User-Agent: iAsk-Bot
User-Agent: LinkedInBot
User-Agent: facebookexternalhit
Allow: /
Allow: /blog
Allow: /pricing
Allow: /products
Allow: /industries
Allow: /regions
Allow: /faq
Allow: /docs
Allow: /vs
Allow: /about
Allow: /contact
Allow: /security
Allow: /privacy
Allow: /terms
Allow: /google-api-disclosure
Allow: /data-deletion
Allow: /help
Allow: /support
Allow: /locations
Allow: /llms.txt
Allow: /llms-full.txt
Disallow: /admin
Disallow: /dashboard
Disallow: /settings
Disallow: /api
Content-Signal: search=yes, ai-input=yes, ai-train=no

User-Agent: GPTBot
User-Agent: ClaudeBot
User-Agent: Claude-Web
User-Agent: anthropic-ai
User-Agent: Google-Extended
User-Agent: GoogleOther
User-Agent: Google-CloudVertexBot
User-Agent: Applebot-Extended
User-Agent: CCBot
User-Agent: cohere-ai
User-Agent: cohere-training-data-crawler
User-Agent: Meta-ExternalAgent
User-Agent: Bytespider
User-Agent: Amazonbot
User-Agent: Diffbot
User-Agent: AI2Bot
Disallow: /

Sitemap: https://craftmyfunnel.live/sitemap.xml
`;

export default {
	fetch() {
		return new Response(ROBOTS, {
			headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" },
		});
	},
};
