import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import Papa from "papaparse";
import { canonicalLinkedInProfileUrl, linkedInForStorage } from "@/lib/crm/linkedin";
import { internalErrorMessage } from "@/lib/internalError";
import { recordCaptureConsent } from "@/modules/governance/captureConsent";
import { isAffirmative } from "@/modules/governance/consentCell";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { companyColumn, companyDetails } from "../../../../../../../packages/db/csvCompanyColumns";

export const dynamic = "force-dynamic";

// Same ceiling as apps/api's CSV upload (MAX_CSV_UPLOAD_BYTES in
// modules/csv-ingestion/api/upload.ts) - roadmap 3.5 / S-14.
const MAX_CSV_UPLOAD_BYTES = 10 * 1024 * 1024;
// A JSON body carries the CSV as an escaped string plus the mapping fields, so it
// can be larger than the CSV itself. It gets headroom here, and the CSV inside is
// held to MAX_CSV_UPLOAD_BYTES once parsed.
const MAX_JSON_UPLOAD_BYTES = 2 * MAX_CSV_UPLOAD_BYTES;

// Returns null once the body exceeds maxBytes. Content-Length is only a hint (absent
// on chunked uploads, and a caller can lie), so bytes are also counted as they
// arrive and the stream is cancelled as soon as the cap is passed.
async function readCappedBody(req: NextRequest, maxBytes: number): Promise<string | null> {
    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) return null;
    if (!req.body) return "";

    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
}

function autoDetectFieldMapping(headers: string[]): Record<string, string> {
    const mapping: Record<string, string> = {};
    headers.forEach((h) => {
        const nh = h.toLowerCase().replace(/[\s_]+/g, "");
        const companyField = companyColumn(h);
        if (nh.includes("email") || nh === "mail") mapping[h] = "email";
        // Before "name", or "Company Name" becomes the person's name.
        else if (companyField) mapping[h] = companyField;
        else if (nh.includes("name") || nh === "fullname" || nh === "contactname") mapping[h] = "fullName";
        else if (nh.includes("linkedin") || nh.includes("profile")) mapping[h] = "linkedIn";
        else if (nh.includes("company") || nh === "org") mapping[h] = "company";
        else if (nh.includes("title") || nh.includes("role")) mapping[h] = "jobTitle";
        else if (nh.includes("location") || nh.includes("city")) mapping[h] = "location";
        else if (nh.includes("consent") && nh.includes("proof")) mapping[h] = "consentProof";
        else if (nh.includes("consent") || nh.includes("optin")) mapping[h] = "consent";
    });
    return mapping;
}

export async function POST(req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const { prisma } = await import("@/lib/db");

        const contentType = req.headers.get("content-type");
        let csvText = "";
        let fieldMapping: any = undefined;
        let campaignId: string | undefined = undefined;

        const tooLarge = () => NextResponse.json(
            { error: `CSV upload is too large. Maximum size is ${MAX_CSV_UPLOAD_BYTES / (1024 * 1024)}MB.` },
            { status: 413 }
        );
        const isJson = !!contentType?.includes("application/json");
        const rawBody = await readCappedBody(req, isJson ? MAX_JSON_UPLOAD_BYTES : MAX_CSV_UPLOAD_BYTES);
        if (rawBody === null) return tooLarge();

        if (isJson) {
            const body = JSON.parse(rawBody);
            csvText = body.csv || body.csvText || "";
            fieldMapping = body.fieldMapping;
            campaignId = body.campaignId;
            if (typeof csvText === "string" && Buffer.byteLength(csvText, "utf8") > MAX_CSV_UPLOAD_BYTES) {
                return tooLarge();
            }
        } else {
            csvText = rawBody;
        }

        if (!csvText || csvText.trim() === "") {
            return NextResponse.json({ error: "CSV content is required" }, { status: 400 });
        }

        // campaignId is caller-supplied - verify it actually belongs to this team
        // before linking any imported lead to it, or a caller could attach their
        // leads to (and pollute the stats of) another tenant's campaign, matching
        // the guard already applied in csvIngestionService.ts.
        if (campaignId) {
            const campaign = await prisma.campaign.findFirst({
                where: { id: campaignId, teamId },
                select: { id: true },
            });
            if (!campaign) {
                campaignId = undefined;
            }
        }

        const parsed = Papa.parse(csvText, {
            header: true,
            skipEmptyLines: true,
        });

        if (parsed.errors.length > 0 && parsed.data.length === 0) {
            return NextResponse.json({
                success: false,
                created: 0,
                skipped: 0,
                errors: parsed.errors.map((e) => ({ message: e.message })),
                totalParsed: 0,
            });
        }

        const headers = parsed.meta.fields || [];
        const activeMapping = fieldMapping || autoDetectFieldMapping(headers);

        const emailKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "email");
        const fullNameKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "fullName");
        const companyKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "company");
        const jobTitleKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "jobTitle");
        const linkedInKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "linkedIn");
        const locationKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "location");
        const industryKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "industry");
        const companySizeKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "companySize");
        const consentKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "consent");
        const consentProofKey = Object.keys(activeMapping).find((k) => activeMapping[k] === "consentProof");

        let created = 0;
        let skipped = 0;
        const errors: Array<{ message: string }> = [];
        const rows = parsed.data as Array<Record<string, string>>;

        for (const row of rows) {
            try {
                const rawEmail = emailKey ? row[emailKey] : undefined;
                const email = rawEmail?.trim().toLowerCase() || undefined;

                const linkedIn = linkedInKey ? linkedInForStorage(row[linkedInKey]?.trim()) : undefined;
                const profileUrl = canonicalLinkedInProfileUrl(linkedIn);

                // Without an email, a person's LinkedIn profile is enough to identify them: the email can be found later.
                if (email ? !email.includes("@") : !profileUrl) {
                    errors.push({ message: `Row ${created + skipped + 1}: Needs an email address or a LinkedIn profile URL` });
                    skipped++;
                    continue;
                }

                const fullName = fullNameKey ? row[fullNameKey]?.trim() : undefined;
                const company = companyKey ? row[companyKey]?.trim() : undefined;
                const jobTitle = jobTitleKey ? row[jobTitleKey]?.trim() : undefined;
                const location = locationKey ? row[locationKey]?.trim() : undefined;

                // Never query with an undefined email: Prisma would drop the condition and match any lead.
                let existing = await prisma.lead.findFirst({
                    where: email ? { email, teamId } : { teamId, linkedIn: profileUrl! },
                });
                // A lead the Chrome extension captured has the LinkedIn URL but no email yet:
                // this row gives it the email instead of adding the same person again.
                if (!existing && email && profileUrl) {
                    existing = await prisma.lead.findFirst({ where: { teamId, linkedIn: profileUrl, email: null } });
                }

                // Kept beside whatever the lead already has there, such as website signals.
                const companyFacts = companyDetails(industryKey && row[industryKey], companySizeKey && row[companySizeKey]);
                const enrichedData = Object.keys(companyFacts).length
                    ? { ...((existing?.enrichedData as object | null) ?? {}), ...companyFacts }
                    : undefined;

                // A consent column that plainly says yes is the person's consent on record; no column or any other
                // value records nothing. The proof is the row's own proof cell when it has one.
                const rowConsent = email && consentKey && isAffirmative(row[consentKey])
                    ? {
                        notes: "Consent column in a CSV import",
                        proof: (consentProofKey && row[consentProofKey]?.trim()) || "CSV import: consent column said yes",
                    }
                    : null;
                const recordRowConsent = (leadId: string) => rowConsent
                    ? recordCaptureConsent({ leadId, userId, channel: "EMAIL", ...rowConsent })
                    : Promise.resolve(false);

                if (existing) {
                    const updateData: any = {};
                    if (email && !existing.email) updateData.email = email;
                    if (campaignId) updateData.campaignId = campaignId;
                    if (fullName) updateData.fullName = fullName;
                    if (company) updateData.company = company;
                    if (jobTitle) updateData.jobTitle = jobTitle;
                    if (linkedIn) updateData.linkedIn = linkedIn;
                    if (location) updateData.location = location;
                    if (enrichedData) updateData.enrichedData = enrichedData;

                    await prisma.lead.update({
                        where: { id: existing.id },
                        data: updateData,
                    });
                    // After the save: the database marks a suppressed new address do-not-contact, and consent
                    // capture reads that status.
                    await recordRowConsent(existing.id);
                    created++;
                } else {
                    const createData: any = {
                        email,
                        teamId,
                        status: "NEW",
                        pipelineState: "COLD",
                    };
                    // Marks the lead as waiting for an email lookup.
                    if (!email) createData.source = "csv_import";
                    if (campaignId) createData.campaignId = campaignId;
                    if (fullName) createData.fullName = fullName;
                    if (company) createData.company = company;
                    if (jobTitle) createData.jobTitle = jobTitle;
                    if (linkedIn) createData.linkedIn = linkedIn;
                    if (location) createData.location = location;
                    if (enrichedData) createData.enrichedData = enrichedData;

                    const createdLead = await prisma.lead.create({
                        data: createData,
                    });
                    await recordRowConsent(createdLead.id);
                    created++;
                }
            } catch (e: any) {
                errors.push({ message: e.message || "Failed to process lead row" });
                skipped++;
            }
        }

        // Sync campaign targetCount if campaignId is provided
        if (campaignId && created > 0) {
            try {
                const totalLeadsInCampaign = await prisma.lead.count({ where: { campaignId } });
                await prisma.campaign.update({
                    where: { id: campaignId },
                    data: { targetCount: totalLeadsInCampaign },
                });
            } catch (e: any) {
                console.warn("[UploadCSV] Failed updating campaign targetCount:", e);
            }
        }

        return NextResponse.json({
            success: true,
            created,
            skipped,
            totalParsed: rows.length,
            errors,
        });
    } catch (error: any) {
        console.error("POST /api/upload/csv error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}
