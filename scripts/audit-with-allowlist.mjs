#!/usr/bin/env node
// Runs `npm audit` and fails only on high/critical findings that aren't explicitly
// allowlisted below. Each entry requires a justification and a link back to
// OPEN_ITEMS.md so the exception stays visible and reviewable.
import { execSync } from "node:child_process";

const ALLOWLIST = new Map([
    [
        "GHSA-w3rx-r6r6-pgpr",
        "image-size (via pptxgenjs): ICNS parser DoS. Fixed in image-size 2.0.3, " +
        "but pptxgenjs@4.0.1 (latest) depends on ^1.2.1 and a root override does " +
        "not apply (same conflicting-override-sets problem as OPEN-40). pptxgenjs " +
        "never loads image-size: its only call site is commented out in its " +
        "bundle. apps/web only passes a synthetic, in-process SVG string to " +
        "pptxgenjs.addImage() (apps/web/src/modules/studio/presentationDeck.ts). " +
        "See OPEN_ITEMS.md OPEN-13 and OPEN-351.",
    ],
    [
        "GHSA-5p2g-fcmc-qvqq",
        "image-size (via pptxgenjs): JXL/HEIF parser DoS. Same package, same " +
        "pptxgenjs pin and same never-loaded usage as GHSA-w3rx-r6r6-pgpr above. " +
        "See OPEN_ITEMS.md OPEN-13 and OPEN-351.",
    ],
    [
        "GHSA-5jgf-p345-68v8",
        "fast-uri (via fastify -> @fastify/ajv-compiler/fast-json-stringify -> " +
        "ajv, 3.0.0-3.1.5): host-confusion via skipped IDN canonicalization on " +
        "scheme-relative references. The vulnerable code path is ajv's URI-" +
        "format validators, only invoked when a fastify route schema declares " +
        "format: \"uri\"/\"uri-reference\" - confirmed via repo-wide search that " +
        "no route in this app declares any JSON-schema `format` keyword at " +
        "all (fastify request/response schema validation isn't used here), so " +
        "the parser never runs against attacker-controlled input. Pinning the " +
        "root override to a patched fast-uri conflicts with the existing " +
        "per-workspace overrides in apps/api and apps/web package.json (same " +
        "\"Conflicting override sets\" failure class as OPEN-40 - confirmed via " +
        "`npm install --loglevel silly`, the pin silently doesn't apply). See " +
        "OPEN_ITEMS.md OPEN-125.",
    ],
    [
        "GHSA-f65p-4m7j-42xc",
        "fast-uri: SSRF via malformed IPv6 normalization. Same unreachable " +
        "dependency chain and override conflict as GHSA-5jgf-p345-68v8 above. " +
        "See OPEN_ITEMS.md OPEN-125.",
    ],
    [
        "GHSA-fph4-wmhf-6fwf",
        "fast-uri: SSRF via repeated hostname percent-decoding. Same " +
        "unreachable dependency chain and override conflict as " +
        "GHSA-5jgf-p345-68v8 above. See OPEN_ITEMS.md OPEN-125.",
    ],
    [
        "GHSA-jqff-g426-hqxp",
        "fast-uri: host confusion via percent-encoded scheme normalization. " +
        "Same unreachable dependency chain and override conflict as " +
        "GHSA-5jgf-p345-68v8 above. See OPEN_ITEMS.md OPEN-125.",
    ],
    [
        "GHSA-5qjj-4xww-7phc",
        "valibot (via prisma -> @prisma/dev, <=1.4.1): record() issue paths can " +
        "make flatten() throw for inherited Object property names. Confirmed no " +
        "app source imports valibot directly - bundled solely by Prisma Studio's " +
        "dev tooling, never invoked by the running api/web server processes. See " +
        "OPEN_ITEMS.md OPEN-125.",
    ],
    [
        "GHSA-gcqx-w48m-w2h4",
        "deepmerge (<=4.3.1, via puppeteer-extra and its plugins): prototype " +
        "poisoning in mergeObject() when merging attacker-supplied source " +
        "objects. No patched release exists. apps/api only uses puppeteer-extra " +
        "in scraper-bridge/browserManager.ts, where the objects merged are the " +
        "stealth plugin's own option and default objects defined in code; no " +
        "request or scraped data is passed to it. Drop this entry once deepmerge " +
        "ships a fix.",
    ],
    [
        "GHSA-3g3m-2fjr-6pw4",
        "glob (>=9.0.0 <=14.0.1): AbortSignal cancellation lets a glob keep walking " +
        "the filesystem after its timeout. Fixed in glob 14.0.2. The copies in the " +
        "tree are glob 10.5.0 (googleapis -> googleapis-common -> gaxios -> " +
        "rimraf@5) and glob 13.0.6 (@sentry/nextjs -> @sentry/bundler-plugins, " +
        "build-time source map upload). No app source imports glob, and nothing " +
        "here aborts a glob with an AbortSignal; the patterns come from those " +
        "libraries and the build config, not from requests. The library internals " +
        "were not audited beyond that. Drop this entry once gaxios and the Sentry " +
        "plugin ship glob >=14.0.2.",
    ],
    [
        "GHSA-g3hv-75wg-m249",
        "minimatch (<11.0.1): denial of service from globparts amplification on a " +
        "crafted pattern. Fixed in minimatch 11.0.1. The copies in the tree are " +
        "3.1.5, 9.0.9 and 10.2.6, all reached only through glob/rimraf (same " +
        "chains as GHSA-3g3m-2fjr-6pw4 above). No " +
        "app source imports minimatch, and no request data is used as a pattern. " +
        "Drop this entry once those libraries move to minimatch >=11.0.1.",
    ],
    [
        "GHSA-fc5q-39xc-vjpf",
        "picomatch (<=4.0.7): ReDoS from single-branch repeated extglobs in a " +
        "crafted pattern. No patched release exists yet (4.0.7 is the latest and " +
        "is in range), so a lockfile bump cannot clear it even though npm audit " +
        "reports fix: true. The single copy in the tree is picomatch 4.0.5, " +
        "reached only through build and test tooling (vitest, vite, tinyglobby/" +
        "fdir, @rollup/plugin-commonjs via @sentry/nextjs). No app source " +
        "imports picomatch, and the patterns come from those tools and the build " +
        "config, not from requests. The library internals were not audited " +
        "beyond that. Drop this entry once picomatch ships a release above 4.0.7 " +
        "and the lockfile moves to it.",
    ],
    [
        "GHSA-c6wh-w8c3-cv3g",
        "glob (<=14.0.5): an absolute `ignore` pattern is silently dropped when " +
        "root/cwd contains braces. Fixed in glob 14.0.6. The copies in range are " +
        "glob 7.2.3, reached through rimraf 2 (geoip-lite) and rimraf 3 " +
        "(puppeteer-extra-plugin-user-data-dir); there is no patched 7.x, and " +
        "rimraf 2/3 use the callback API that newer glob versions removed. " +
        "Neither rimraf passes `ignore` to glob, no app source imports glob or " +
        "rimraf, and geoip-lite only calls rimraf from its database update " +
        "script. Drop this entry once both parents stop depending on glob 7.",
    ],
    [
        "GHSA-ph72-6qx5-m2gq",
        "glob (10.4.0-15.0.4, moderate): the includeChildMatches:false ignore " +
        "pattern leaks children and suppresses siblings. The copy in range is " +
        "glob 14.0.9, reached only through @sentry/nextjs -> " +
        "@sentry/bundler-plugins, which depends on ^14 up to its latest release " +
        "(11.30.0); a root override to glob 15 does not apply (same class as " +
        "OPEN-40). That plugin never sets includeChildMatches and only searches " +
        "our own build output while building. Drop this entry once Sentry moves " +
        "to glob >=15.0.14. See OPEN_ITEMS.md OPEN-405.",
    ],
    [
        "GHSA-w4g8-mp59-hhc3",
        "glob (9.2.0-15.0.13, low): `ignore` can miss files below a literal path " +
        "prefix. Same single copy, same build-only use and same blocked upgrade " +
        "as GHSA-ph72-6qx5-m2gq above; the worst case is an extra file of our " +
        "own build being processed. Drop it together with that entry. See " +
        "OPEN_ITEMS.md OPEN-405.",
    ],
]);

function runAudit() {
    try {
        return execSync("npm audit --audit-level=high --omit=dev --json", {
            encoding: "utf8",
        });
    } catch (error) {
        if (typeof error.stdout === "string" && error.stdout.length > 0) {
            return error.stdout;
        }
        throw error;
    }
}

const report = JSON.parse(runAudit());
const foundIds = new Set(
    Object.values(report.vulnerabilities ?? {}).flatMap((vuln) =>
        (vuln.via ?? [])
            .filter((via) => typeof via === "object" && via.url)
            .map((via) => via.url.split("/").pop()),
    ),
);

const unallowed = [...foundIds].filter((id) => !ALLOWLIST.has(id));

if (unallowed.length > 0) {
    console.error(`npm audit found advisories not in the allowlist: ${unallowed.join(", ")}`);
    console.error("Run `npm audit --audit-level=high --omit=dev` for details.");
    process.exit(1);
}

if (foundIds.size > 0) {
    console.log("npm audit: all high/critical findings are allowlisted:");
    for (const id of foundIds) {
        console.log(`  - ${id}: ${ALLOWLIST.get(id)}`);
    }
} else {
    console.log("npm audit: no high/critical vulnerabilities found.");
}
