import { prisma } from "@/lib/db";
import Papa from "papaparse";
import { recordCaptureConsent } from "@/modules/governance/captureConsent";
import { isAffirmative } from "@/modules/governance/consentCell";
import { tryNormalizeDomain, extractDomainFromEmail } from "@/lib/crm/domain";
import { recordLeadDataSources } from "@/lib/crm/leadDataSource";
import { canonicalLinkedInProfileUrl, linkedInForStorage } from "@/lib/crm/linkedin";
import { companyColumn, companyDetails } from "../../../../../../packages/db/csvCompanyColumns";

export interface ConsentAttestation {
    userId: string;
    hasConsent: boolean;
}

// Rows are processed sequentially (a findFirst + create/update per row) - an unbounded
// CSV would tie up the request/worker indefinitely.
const MAX_ROWS = 5000;

export interface CSVRow {
    email: string;
    fullName?: string;
    company?: string;
    jobTitle?: string;
    linkedIn?: string;
    location?: string;
}

class CSVIngestionService {
    /**
     * Get AI-suggested mapping for CSV headers
     */
    async suggestMapping(headers: string[]) {
        // Simple heuristic fallback
        return this.autoDetectFieldMapping(headers);
    }

    /**
     * Simple client-side auto-detection fallback
     */
    autoDetectFieldMapping(headers: string[]): Record<string, string> {
        const mapping: Record<string, string> = {};
        headers.forEach(h => {
            const nh = h.toLowerCase().replace(/[\s_]+/g, '');
            const companyField = companyColumn(h);
            if (nh.includes('email') || nh === 'mail') mapping[h] = 'email';
            // Before 'name', or "Company Name" becomes the person's name.
            else if (companyField) mapping[h] = companyField;
            else if (nh.includes('name') || nh === 'fullname' || nh === 'contactname') mapping[h] = 'fullName';
            else if (nh.includes('linkedin') || nh.includes('profile')) mapping[h] = 'linkedIn';
            else if (nh.includes('company') || nh === 'org') mapping[h] = 'company';
            else if (nh.includes('domain') || nh.includes('website') || nh === 'url') mapping[h] = 'domain';
            else if (nh.includes('title') || nh.includes('role')) mapping[h] = 'jobTitle';
            else if (nh.includes('location') || nh.includes('city')) mapping[h] = 'location';
            else if (nh.includes('consent') && nh.includes('proof')) mapping[h] = 'consentProof';
            else if (nh.includes('consent') || nh.includes('optin')) mapping[h] = 'consent';
        });
        return mapping;
    }

    async processCSV(csvContent: string, teamId: string | null, mapping?: Record<string, string>, campaignId?: string, consent?: ConsentAttestation) {
        try {
            const parsed = Papa.parse(csvContent, {
                header: true,
                skipEmptyLines: true,
            });

            if (parsed.errors.length > 0) {
                return {
                    success: false,
                    created: 0,
                    skipped: 0,
                    errors: parsed.errors.map(e => ({ message: e.message })),
                    totalParsed: 0,
                    inserted: 0
                };
            }

            // campaignId is caller-supplied - verify it actually belongs to this team
            // before linking any imported lead to it, or a caller could attach their
            // leads to (and pollute the stats of) another tenant's campaign.
            if (campaignId) {
                const campaign = await prisma.campaign.findFirst({
                    where: { id: campaignId, teamId: teamId || undefined },
                    select: { id: true },
                });
                if (!campaign) {
                    campaignId = undefined;
                }
            }

            if ((parsed.data as unknown[]).length > MAX_ROWS) {
                return {
                    success: false,
                    created: 0,
                    skipped: 0,
                    errors: [{ message: `CSV has too many rows (${(parsed.data as unknown[]).length}). Maximum is ${MAX_ROWS} - split the file and import in batches.` }],
                    totalParsed: 0,
                    inserted: 0
                };
            }

            const headers = parsed.meta.fields || [];
            const activeMapping = mapping || this.autoDetectFieldMapping(headers);

            // Find mapping keys
            const emailKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'email');
            const fullNameKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'fullName');
            const companyKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'company');
            const domainKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'domain');
            const jobTitleKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'jobTitle');
            const linkedInKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'linkedIn');
            const locationKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'location');
            const industryKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'industry');
            const companySizeKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'companySize');
            const consentKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'consent');
            const consentProofKey = Object.keys(activeMapping).find(k => activeMapping[k] === 'consentProof');

            let created = 0;
            let skipped = 0;
            const errors: Array<{ message: string }> = [];

            const rows = parsed.data as Array<Record<string, string>>;

            for (const row of rows) {
                try {
                    const rawEmail = emailKey ? row[emailKey] : undefined;
                    const email = rawEmail?.trim().toLowerCase() || undefined;

                    const linkedIn = linkedInKey ? linkedInForStorage(row[linkedInKey]?.trim()) : undefined;

                    // Without an email, a person's LinkedIn profile is enough to identify them: the email can be found later.
                    if (!email && !(teamId && canonicalLinkedInProfileUrl(linkedIn))) {
                        errors.push({ message: `Row ${created + skipped + 1}: Needs an email address or a LinkedIn profile URL` });
                        skipped++;
                        continue;
                    }

                    // Check if email format is basic valid
                    if (email && !email.includes("@")) {
                        errors.push({ message: `Row ${created + skipped + 1}: Invalid email format "${email}"` });
                        skipped++;
                        continue;
                    }

                    // Never query with an undefined email: Prisma would drop the condition and match any lead.
                    let existing = await prisma.lead.findFirst({
                        where: email
                            ? { email, teamId: teamId || undefined }
                            : { teamId: teamId!, linkedIn },
                    });
                    // A lead the Chrome extension captured has the LinkedIn URL but no email yet:
                    // this row gives it the email instead of adding the same person again.
                    if (!existing && email && teamId && canonicalLinkedInProfileUrl(linkedIn)) {
                        existing = await prisma.lead.findFirst({ where: { teamId, linkedIn, email: null } });
                    }

                    // Domain resolution order: explicit domain/website column, then the
                    // row's own email domain, else leave null - never guess from the
                    // company-name text, which is the exact free-text-matching failure
                    // mode this field exists to replace.
                    const domain = domainKey
                        ? (tryNormalizeDomain(row[domainKey]) ?? (email ? extractDomainFromEmail(email) : null))
                        : email ? extractDomainFromEmail(email) : null;

                    const companyFacts = companyDetails(industryKey && row[industryKey], companySizeKey && row[companySizeKey]);
                    const hasCompanyFacts = Object.keys(companyFacts).length > 0;

                    // A consent column that plainly says yes is the person's consent on record; no column or any other
                    // value records nothing. The proof is the row's own proof cell when it has one.
                    const rowConsent = email && consentKey && isAffirmative(row[consentKey])
                        ? {
                            notes: "Consent column in a CSV import",
                            proof: (consentProofKey && row[consentProofKey]?.trim()) || "CSV import: consent column said yes",
                        }
                        : null;
                    const recordRowConsent = (leadId: string) => rowConsent
                        ? recordCaptureConsent({ leadId, userId: consent?.userId ?? null, method: "WEB_FORM", channel: "EMAIL", ...rowConsent })
                        : Promise.resolve(false);

                    const addsEmail = !!(existing && email && !existing.email);
                    // A new address is saved before its consent is recorded: the database marks a suppressed one
                    // do-not-contact, and consent capture reads that status.
                    if (existing && !addsEmail) await recordRowConsent(existing.id);
                    if (existing) {
                        if (teamId && ((email && !existing.email) || campaignId)) {
                            const { onLeadHumanAction } = await import("@/modules/inbox/replySubsequenceService");
                            await onLeadHumanAction(teamId, existing.id, consent?.userId ?? null, "csv_update");
                        }
                    }

                    if (existing && hasCompanyFacts && (addsEmail || campaignId)) {
                        // Merged in the database, so what others saved there since the read above stays, such as a sequence
                        // chosen in the extension. The update below moves updatedAt, which the lead check looks at.
                        await prisma.$executeRaw`
                            UPDATE "Lead"
                            SET "enrichedData" = CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb ELSE '{}'::jsonb END
                                || ${JSON.stringify(companyFacts)}::jsonb
                            WHERE "id" = ${existing.id}`;
                    }

                    if (existing && email && !existing.email) {
                        const filledDomain = existing.domain || domain || undefined;
                        await prisma.lead.update({ where: { id: existing.id }, data: { email, domain: filledDomain } });
                        await recordRowConsent(existing.id);
                        await recordLeadDataSources([
                            { leadId: existing.id, field: "email", source: "CSV_IMPORT", value: email },
                            ...(filledDomain && !existing.domain ? [{ leadId: existing.id, field: "domain", source: "CSV_IMPORT" as const, value: filledDomain }] : []),
                        ]);
                        if (!campaignId) {
                            created++;
                            continue;
                        }
                    }

                    if (existing) {
                        if (campaignId) {
                            const updatedCompany = companyKey ? row[companyKey]?.trim() || existing.company || undefined : undefined;
                            const updatedDomain = domain ?? existing.domain ?? undefined;
                            await prisma.lead.update({
                                where: { id: existing.id },
                                data: {
                                    campaignId,
                                    fullName: fullNameKey ? row[fullNameKey]?.trim() || existing.fullName || undefined : undefined,
                                    company: updatedCompany,
                                    domain: updatedDomain,
                                },
                            });
                            const provenance: Parameters<typeof recordLeadDataSources>[0] = [];
                            if (updatedCompany) provenance.push({ leadId: existing.id, field: "company", source: "CSV_IMPORT", value: updatedCompany });
                            if (domain) provenance.push({ leadId: existing.id, field: "domain", source: "CSV_IMPORT", value: domain });
                            await recordLeadDataSources(provenance);
                            created++;
                        } else {
                            skipped++;
                        }
                        continue;
                    }

                    const fullName = fullNameKey ? row[fullNameKey]?.trim() : undefined;
                    const company = companyKey ? row[companyKey]?.trim() : undefined;
                    const jobTitle = jobTitleKey ? row[jobTitleKey]?.trim() : undefined;
                    const location = locationKey ? row[locationKey]?.trim() : undefined;

                    const createdLead = await prisma.lead.create({
                        data: {
                            email,
                            fullName,
                            company,
                            domain: domain || undefined,
                            jobTitle,
                            linkedIn,
                            location,
                            teamId: teamId || undefined,
                            campaignId: campaignId || undefined,
                            status: "NEW",
                            ...(hasCompanyFacts ? { enrichedData: companyFacts } : {}),
                            // Marks the lead as waiting for an email lookup.
                            ...(email ? {} : { source: "csv_import" }),
                        }
                    });

                    const provenance: Parameters<typeof recordLeadDataSources>[0] = email
                        ? [{ leadId: createdLead.id, field: "email", source: "CSV_IMPORT", value: email }]
                        : [{ leadId: createdLead.id, field: "linkedIn", source: "CSV_IMPORT", value: linkedIn! }];
                    if (company) provenance.push({ leadId: createdLead.id, field: "company", source: "CSV_IMPORT", value: company });
                    if (domain) provenance.push({ leadId: createdLead.id, field: "domain", source: "CSV_IMPORT", value: domain });
                    await recordLeadDataSources(provenance);

                    if (rowConsent) {
                        await recordRowConsent(createdLead.id);
                    } else if (email && consent?.hasConsent) {
                        // DPDP Act 2023 / GDPR: log the importer's attestation of consent to the ledger.
                        // Non-blocking: recordCaptureConsent never throws into the row's lead creation.
                        await recordCaptureConsent({
                            leadId: createdLead.id,
                            userId: consent.userId,
                            method: "WEB_FORM",
                            channel: "EMAIL",
                            notes: "Attested by importer during CSV import",
                            proof: "Importer attested consent for this file during CSV import",
                        });
                    }

                    created++;
                } catch (e: any) {
                    errors.push({ message: `Row ${created + skipped + 1}: ${e.message || "Failed to save lead"}` });
                    skipped++;
                }
            }

            // If leads were linked to a campaign, update its targetCount
            if (campaignId && created > 0) {
                try {
                    const totalLeadsInCampaign = await prisma.lead.count({ where: { campaignId } });
                    await prisma.campaign.update({
                        where: { id: campaignId },
                        data: { targetCount: totalLeadsInCampaign },
                    });
                } catch (e: any) {
                    console.warn("[CSVIngestion] Could not update campaign targetCount:", e.message);
                }
            }

            return {
                success: true,
                created,
                skipped,
                errors,
                totalParsed: rows.length,
                inserted: created
            };
        } catch (error: any) {
            console.error("Local CSV processing failed:", error);
            return {
                success: false,
                created: 0,
                skipped: 0,
                errors: [{ message: error.message || "Server-side processing failed" }],
                totalParsed: 0,
                inserted: 0
            };
        }
    }
}

export const csvIngestionService = new CSVIngestionService();

