import { describe, expect, it } from "vitest";
import { changeText, periodQuery, periodText } from "./channelReportCopy";

// Thursday 24 Dec 2026, 14:15 in India (UTC+5:30). That week's Monday starts at 20 Dec 18:30 UTC.
const NOW = new Date("2026-12-24T08:45:00.000Z");

describe("periodQuery", () => {
    it("asks for this week from Monday midnight in India, and leaves the end to the server", () => {
        // A browser clock a minute fast would otherwise make the server slide the start back into Sunday.
        expect(periodQuery("this_week", NOW)).toBe("from=2026-12-20T18%3A30%3A00.000Z");
        expect(periodQuery("this_week", new Date("2026-12-20T18:29:00.000Z"))).toBe("from=2026-12-13T18%3A30%3A00.000Z");
        expect(periodQuery("this_week", new Date("2026-12-20T18:30:00.000Z"))).toBe("from=2026-12-20T18%3A30%3A00.000Z");
    });

    it("asks for the whole of last week, Monday to Sunday", () => {
        expect(periodQuery("last_week", NOW)).toBe("from=2026-12-13T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z");
    });

    it("sends both ends of a day range, so 90 days never grows past the limit on the way", () => {
        const params = new URLSearchParams(periodQuery("90_days", NOW));
        expect(new Date(params.get("to")!).getTime() - new Date(params.get("from")!).getTime()).toBe(90 * 24 * 60 * 60 * 1000);
    });
});

describe("periodText", () => {
    it("names the last day included when a period ends at midnight", () => {
        expect(periodText({ from: "2026-12-13T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z" })).toBe("14 Dec to 20 Dec");
    });

    it("gives the time when a period starts or stops part way through a day", () => {
        expect(periodText({ from: "2026-12-20T18:30:00.000Z", to: "2026-12-24T08:45:00.000Z" })).toBe("21 Dec to 24 Dec, 2:15 pm");
        expect(periodText({ from: "2026-11-24T08:45:00.000Z", to: "2026-12-24T08:45:00.000Z" })).toBe("24 Nov, 2:15 pm to 24 Dec, 2:15 pm");
    });
});

describe("changeText", () => {
    it("always gives the number before", () => {
        expect(changeText(12, 8)).toBe("up from 8");
        expect(changeText(1200, 1500)).toBe("down from 1,500");
        expect(changeText(8, 8)).toBe("same as before");
        expect(changeText(3, 0)).toBe("up from 0");
    });
});
