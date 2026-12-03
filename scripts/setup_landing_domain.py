"""
Set up a Cloudflare zone to host customer landing pages
=======================================================
Makes <zone> the landing pages domain: customers point their own domain at
pages.<zone> with one CNAME record, and the landing-pages Worker serves it.
Use a domain that does nothing else, and never one that sends email: a page
reported as spam or phishing can get the whole domain blocklisted.

1. Finds the zone and the LANDING_PAGES KV namespace (must match wrangler.jsonc)
2. Adds pages.<zone> as an originless proxied record (AAAA 100::)
3. Deploys workers/landing-pages with DEFAULT_HOST=pages.<zone>
4. Adds a no-Worker route for every other proxied name in the zone, so they
   keep working, then the catch-all */* route to the Worker
5. Sets pages.<zone> as the Cloudflare for SaaS fallback origin, if SaaS is on
6. Checks the excluded names still answer as before, and prints the app settings

Before anything changes it checks the token's permissions, that Node and wrangler are installed, that
Cloudflare for SaaS is on, and that the zone has no mail records; any problem is listed in plain words and
the script stops (a dry run still shows the plan). --env-file saves the app settings, never the token.

Safe to run more than once. --dry-run only reads and prints the plan.

The API token needs: Zone Read, DNS Edit, Workers Routes Edit and SSL and
Certificates Edit on the zone; Workers Scripts Edit and Workers KV Storage Edit
on the account.

Usage (PowerShell, from the repo root):
    $env:CLOUDFLARE_API_TOKEN = "<token>"
    python scripts\\setup_landing_domain.py landing-domain.example --dry-run
    python scripts\\setup_landing_domain.py landing-domain.example
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request

API = "https://api.cloudflare.com/client/v4"
WORKER = "craftmyfunnel-landing-pages"
KV_TITLE = "LANDING_PAGES"
WORKER_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "workers", "landing-pages")


class CloudflareError(Exception):
    pass


def cf(token, method, path, body=None, query=""):
    req = urllib.request.Request(
        f"{API}{path}{query}",
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.loads(res.read())["result"]
    except urllib.error.HTTPError as e:
        try:
            errors = json.loads(e.read()).get("errors", [])
        except ValueError:
            errors = []
        raise CloudflareError("; ".join(f"{x.get('code')}: {x.get('message')}" for x in errors) or f"HTTP {e.code}")


def http_status(host):
    req = urllib.request.Request(f"https://{host}/", method="GET", headers={"User-Agent": "landing-setup-check"})
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            return res.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception as e:
        return f"error ({type(e).__name__})"


def wrangler_kv_id():
    text = open(os.path.join(WORKER_DIR, "wrangler.jsonc"), encoding="utf-8").read()
    match = re.search(r'"binding":\s*"LANDING_PAGES",.*?"id":\s*"([0-9a-f]*)"', text, re.S)
    return match.group(1) if match else ""


def deploy_worker(token, account_id, pages_host):
    npx = shutil.which("npx")
    if not npx:
        sys.exit("npx was not found; install Node.js, then run `npm install` in workers/landing-pages.")
    env = dict(os.environ, CLOUDFLARE_API_TOKEN=token, CLOUDFLARE_ACCOUNT_ID=account_id)
    result = subprocess.run([npx, "--no-install", "wrangler", "deploy", "--var", f"DEFAULT_HOST:{pages_host}"], cwd=WORKER_DIR, env=env)
    if result.returncode != 0:
        sys.exit("wrangler deploy failed; nothing after the DNS record was changed.")


def preflight(token, zone_id, account_id):
    """Read-only probes, one per permission the setup needs. Returns the plain-words problems found."""
    probes = [
        ("read DNS records", "Zone > DNS > Edit", f"/zones/{zone_id}/dns_records", "?per_page=1"),
        ("read Worker routes", "Zone > Workers Routes > Edit", f"/zones/{zone_id}/workers/routes", ""),
        ("read Worker scripts", "Account > Workers Scripts > Edit", f"/accounts/{account_id}/workers/scripts", ""),
        ("read the KV namespace list", "Account > Workers KV Storage > Edit", f"/accounts/{account_id}/storage/kv/namespaces", "?per_page=1"),
    ]
    problems = []
    for what, permission, path, query in probes:
        try:
            cf(token, "GET", path, query=query)
            print(f"  ok       can {what}")
        except CloudflareError as e:
            print(f"  MISSING  cannot {what} ({e})")
            problems.append(f"Add the token permission '{permission}'.")
    try:
        cf(token, "GET", f"/zones/{zone_id}/custom_hostnames/fallback_origin")
        print("  ok       Cloudflare for SaaS is on and readable")
    except CloudflareError as e:
        if "1551" in str(e):
            # Custom Hostnames is on; the fallback origin just isn't set yet. This script sets it below.
            print("  ok       Cloudflare for SaaS is on (fallback origin not set yet; this script sets it)")
        elif "1456" in str(e):
            print("  MISSING  Cloudflare for SaaS is not switched on for this zone")
            problems.append("Switch on Cloudflare for SaaS: zone > SSL/TLS > Custom Hostnames, then run this again.")
        else:
            print(f"  MISSING  cannot read Custom Hostnames ({e})")
            problems.append("Add the token permission 'Zone > SSL and Certificates > Edit'.")
    if not shutil.which("npx"):
        print("  MISSING  Node.js (npx) was not found")
        problems.append("Install Node.js, then run `npm install` in workers/landing-pages.")
    elif not os.path.isdir(os.path.join(WORKER_DIR, "node_modules", "wrangler")):
        print("  MISSING  wrangler is not installed in workers/landing-pages")
        problems.append("Run `npm install` in workers/landing-pages.")
    else:
        print("  ok       Node.js and wrangler are installed")
    return problems


def zone_handles_email(records):
    """True when the zone already carries mail records: a page flagged as spam could take that mail down with it."""
    for r in records:
        if r["type"] == "MX":
            return True
        if r["type"] == "TXT" and r["content"].strip('"').lower().startswith("v=spf1"):
            return True
    return False


def main():
    parser = argparse.ArgumentParser(description="Set up a Cloudflare zone to host customer landing pages.")
    parser.add_argument("zone", help="the domain on Cloudflare, e.g. landing-domain.example")
    parser.add_argument("--dry-run", action="store_true", help="read only; print what would change")
    parser.add_argument("--env-file", help="also write the app settings (no secrets) to this file, ready to copy to Render and the VMs")
    parser.add_argument("--allow-email-zone", action="store_true", help="use a zone that already has mail records (not recommended)")
    args = parser.parse_args()
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    if not token:
        sys.exit("Set CLOUDFLARE_API_TOKEN first (see the top of this file).")
    zone_name = args.zone.lower().strip(".")
    pages_host = f"pages.{zone_name}"
    plan = "[dry run] would" if args.dry_run else "Will"

    zones = cf(token, "GET", "/zones", query=f"?name={zone_name}")
    if not zones:
        sys.exit(f"{zone_name} is not a zone this token can see. Add it to Cloudflare first.")
    zone_id, account_id = zones[0]["id"], zones[0]["account"]["id"]
    print(f"Zone {zone_name}: {zone_id} (account {account_id})")

    print("\nChecking the token and tools (nothing is changed yet):")
    problems = preflight(token, zone_id, account_id)
    mail_check = cf(token, "GET", f"/zones/{zone_id}/dns_records", query="?per_page=500")
    if zone_handles_email(mail_check) and not args.allow_email_zone:
        problems.append(f"{zone_name} already has mail records (MX or SPF). Use a domain that does nothing else, or pass --allow-email-zone if you accept the risk.")
    if problems:
        print("\nFix these first, then run the same command again:")
        for p in problems:
            print(f"  - {p}")
        if not args.dry_run:
            sys.exit(1)
        print("\n(dry run: continuing to show the rest of the plan)")
    print()

    namespaces = cf(token, "GET", f"/accounts/{account_id}/storage/kv/namespaces", query="?per_page=100")
    kv = next((n for n in namespaces if n["title"] == KV_TITLE), None)
    if not kv or kv["id"] != wrangler_kv_id():
        sys.exit(f"KV namespace {KV_TITLE} is missing or differs from workers/landing-pages/wrangler.jsonc; fix that first.")
    print(f"KV namespace {KV_TITLE}: {kv['id']}")

    records = cf(token, "GET", f"/zones/{zone_id}/dns_records", query="?per_page=500")
    if any(r["name"] == pages_host for r in records):
        print(f"DNS {pages_host} already exists.")
    else:
        print(f"{plan} add DNS AAAA {pages_host} -> 100:: (proxied).")
        if not args.dry_run:
            cf(token, "POST", f"/zones/{zone_id}/dns_records", {"type": "AAAA", "name": pages_host, "content": "100::", "proxied": True, "ttl": 1, "comment": "Landing pages Worker and Cloudflare for SaaS fallback origin"})

    print(f"{plan} deploy the {WORKER} Worker with DEFAULT_HOST={pages_host}.")
    if not args.dry_run:
        deploy_worker(token, account_id, pages_host)

    keep = sorted({r["name"] for r in records if r.get("proxied") and r["name"] != pages_host})
    before = {host: http_status(host) for host in keep}
    routes = cf(token, "GET", f"/zones/{zone_id}/workers/routes")
    existing = {r["pattern"]: r.get("script") for r in routes}
    for host in keep:
        pattern = f"{host}/*"
        if pattern in existing:
            print(f"Route {pattern} already exists (Worker: {existing[pattern] or 'none'}).")
            continue
        print(f"{plan} add route {pattern} with no Worker, so {host} keeps working.")
        if not args.dry_run:
            cf(token, "POST", f"/zones/{zone_id}/workers/routes", {"pattern": pattern})
    if existing.get("*/*") == WORKER:
        print("Route */* already points at the Worker.")
    elif "*/*" in existing:
        sys.exit(f"Route */* exists but points at {existing['*/*'] or 'no Worker'}; change it by hand.")
    else:
        print(f"{plan} add route */* -> {WORKER}.")
        if not args.dry_run:
            cf(token, "POST", f"/zones/{zone_id}/workers/routes", {"pattern": "*/*", "script": WORKER})

    saas_on = True
    try:
        current = cf(token, "GET", f"/zones/{zone_id}/custom_hostnames/fallback_origin").get("origin")
    except CloudflareError as e:
        saas_on = "1456" not in str(e)
        current = None
        # 1551 = Custom Hostnames is on but no fallback origin is set yet: carry on and set it.
        if saas_on and "1551" not in str(e):
            raise
    if not saas_on:
        print("Cloudflare for SaaS is off: switch it on (SSL/TLS -> Custom Hostnames), then run this again.")
    elif current == pages_host:
        print(f"Fallback origin is already {pages_host}.")
    else:
        print(f"{plan} set the fallback origin to {pages_host} (was {current or 'unset'}).")
        if not args.dry_run:
            cf(token, "PUT", f"/zones/{zone_id}/custom_hostnames/fallback_origin", {"origin": pages_host})

    if not args.dry_run:
        changed = [f"{h}: {before[h]} -> {s}" for h in keep if (s := http_status(h)) != before[h]]
        if changed:
            print("WARNING - these names answer differently now; check them:\n  " + "\n  ".join(changed))
        else:
            print(f"Checked {len(keep)} existing name(s); all answer as before.")
        print(f"{pages_host}/ answers {http_status(pages_host)} (404 is expected: no page at the root).")

    settings = [
        f"CLOUDFLARE_ZONE_ID={zone_id}",
        f"CLOUDFLARE_ACCOUNT_ID={account_id}",
        f"CLOUDFLARE_KV_NAMESPACE_ID={kv['id']}",
        f"LANDING_PAGES_CNAME_TARGET={pages_host}",
    ]
    print("\nApp settings (Render craftmyfunnel-web and both Oracle VMs):")
    for line in settings:
        print(f"  {line}" + ("   (Render only)" if line.startswith("LANDING_PAGES_CNAME_TARGET") else ""))
    print("  CLOUDFLARE_API_TOKEN=<a token with SSL and Certificates Edit on the zone + Workers KV Storage Edit>")
    if args.env_file:
        # Identifiers only: the API token is never written to disk by this script.
        with open(args.env_file, "w", encoding="utf-8") as f:
            f.write("\n".join(settings) + "\n")
        print(f"\nSaved the settings above (without the token) to {args.env_file}.")

    print("\nNext steps:")
    print("  1. Add the settings to Render craftmyfunnel-web and both Oracle VMs, then redeploy web and recreate the API containers.")
    print("  2. In the app: Settings > Branding > Domains, connect a test domain, add the CNAME it shows, and wait for Active.")
    print("  3. Publish a page, pick it as the domain's home page, and open the domain to confirm it loads.")


if __name__ == "__main__":
    try:
        main()
    except CloudflareError as e:
        sys.exit(f"Cloudflare API error: {e}")
