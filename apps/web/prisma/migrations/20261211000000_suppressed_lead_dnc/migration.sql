-- A lead whose address is on its team's suppression list is saved as do-not-contact, however it was created.
-- Non-email channels read the lead's status, never "SuppressionEntry", so a re-import has to set it here.
-- The lookup below uses this: addresses are compared lower-cased and trimmed, whoever stored them.
CREATE INDEX "SuppressionEntry_teamId_address_idx" ON "SuppressionEntry" ("teamId", (lower(btrim("email", E' \t\r\n\f'))));

CREATE FUNCTION "lead_apply_suppression"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "SuppressionEntry" s
        WHERE s."teamId" = NEW."teamId"
          AND lower(btrim(s."email", E' \t\r\n\f')) = lower(btrim(NEW."email", E' \t\r\n\f'))
          -- A bounce only says the address was dead. Every other reason, free text included, stops all channels.
          AND s."reason" <> 'BOUNCE'
    ) THEN
        -- A status that already means do-not-contact is left as it is.
        IF lower(coalesce(NEW."status", '')) NOT IN ('dnc', 'do_not_contact', 'opt_out', 'unsubscribed') THEN
            NEW."status" := 'DNC';
        END IF;
        NEW."consentObtained" := false;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "lead_suppression_on_insert" BEFORE INSERT ON "Lead"
    FOR EACH ROW EXECUTE FUNCTION "lead_apply_suppression"();

-- Only a new address counts: saving the same one again must not undo a status an admin lifted by hand.
CREATE TRIGGER "lead_suppression_on_email_change" BEFORE UPDATE OF "email" ON "Lead"
    FOR EACH ROW WHEN (lower(btrim(NEW."email", E' \t\r\n\f')) IS DISTINCT FROM lower(btrim(OLD."email", E' \t\r\n\f')))
    EXECUTE FUNCTION "lead_apply_suppression"();
