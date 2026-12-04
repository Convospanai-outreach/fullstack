import crypto from "crypto";

// AES-256-GCM with ENCRYPTION_KEY, the same pattern as the CRM and mailbox secrets (see
// crm-integration/service/crmSecrets.ts). The Instantly API key is stored only in this form.

type EncryptedSecret = { v: 1; cipher: string; iv: string; tag: string };

function getEncryptionKey(): Buffer {
    const key = process.env["ENCRYPTION_KEY"];
    if (typeof key !== "string" || key.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(key)) {
        throw new Error("ENCRYPTION_KEY must be a 64-character hex string.");
    }
    return Buffer.from(key, "hex");
}

export function encryptInstantlyKey(value: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const payload: EncryptedSecret = { v: 1, cipher: encrypted.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
    return JSON.stringify(payload);
}

// Returns undefined when nothing is stored or the stored value is not a valid encrypted payload.
export function decryptInstantlyKey(stored: string | null | undefined): string | undefined {
    if (!stored) return undefined;
    try {
        const payload = JSON.parse(stored) as EncryptedSecret;
        if (payload.v !== 1 || !payload.cipher || !payload.iv || !payload.tag) return undefined;
        const decipher = crypto.createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(payload.iv, "base64"));
        decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(payload.cipher, "base64")), decipher.final()]).toString("utf8");
    } catch {
        return undefined;
    }
}
