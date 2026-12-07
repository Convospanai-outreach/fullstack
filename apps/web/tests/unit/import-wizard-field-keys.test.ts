import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The server drops a mapped column whose key it does not match, with no error, so every
// key the wizard offers must be one processCSV looks up.
const read = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8");

describe("ImportWizard field keys", () => {
    it("only offers keys that apps/api processCSV reads", () => {
        const wizard = read("src/components/import/ImportWizard.tsx");
        const dbFields = wizard.match(/const DB_FIELDS = \[([\s\S]*?)\];/)?.[1] ?? "";
        const offered = [...dbFields.matchAll(/key: "(\w+)"/g)].map((m) => m[1]);
        const service = read("../api/src/modules/csv-ingestion/service/csvIngestionService.ts");
        const readByServer = [...service.matchAll(/activeMapping\[k\] === '(\w+)'/g)].map((m) => m[1]);

        expect(offered.length).toBeGreaterThan(0);
        expect(offered.filter((key) => !readByServer.includes(key))).toEqual([]);
    });
});
