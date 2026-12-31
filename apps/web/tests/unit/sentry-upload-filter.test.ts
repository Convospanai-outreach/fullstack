import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

// The root package.json overrides the glob version Sentry's plugin asks for. glob 15.0.16 and later
// fail the Vercel build here, and CI misses it because it doesn't upload source maps.
describe("Sentry's source map filter", () => {
    it("works with the installed glob version", () => {
        const plugin = path.dirname(require.resolve("@sentry/bundler-plugins/webpack"));
        const { createUploadFilter } = require(path.join(plugin, "../core/upload-filter.js"));
        const shouldUpload = createUploadFilter({ sourcemaps: { ignore: ["**/skip/**"] } });

        expect(shouldUpload("chunks/a.js")).toBe(true);
        expect(shouldUpload("skip/a.js")).toBe(false);
    });
});
