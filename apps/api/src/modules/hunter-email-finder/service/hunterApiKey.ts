// The Hunter key is documented as HUNTER_API_KEY (.env.example); HUNTER_IO_API_KEY is the older name and still works.
// Read on every call so both Hunter code paths agree and a key set after startup is picked up.
export function hunterApiKey(): string {
    return process.env["HUNTER_API_KEY"] || process.env["HUNTER_IO_API_KEY"] || "";
}
