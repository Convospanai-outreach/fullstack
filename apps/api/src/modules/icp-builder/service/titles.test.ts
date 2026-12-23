import { describe, expect, it } from "vitest";
import { titleFit, titleList } from "../../../../../../packages/db/titles";

const facility = titleList(["GCC Operations Director / Facility Head/Purchase Head/Purchase Manager"]);
const fit = (wanted: string[], title: string) => titleFit(wanted, { title });

describe("titleList", () => {
    it("splits every entry, in a list or in one string", () => {
        expect(facility).toEqual(["GCC Operations Director", "Facility Head", "Purchase Head", "Purchase Manager"]);
        expect(titleList("CTO, VP of Sales; CFO\nCIO | COO or CMO")).toEqual(["CTO", "VP of Sales", "CFO", "CIO", "COO", "CMO"]);
        expect(titleList(["CTO", "cto", " ", 7])).toEqual(["CTO"]);
        expect(titleList(undefined)).toEqual([]);
        expect(titleList("a,b,c", 2)).toEqual(["a", "b"]);
    });

    // "VP" or "Director" alone would let in every VP and director.
    it("does not leave a level alone when its function is beside it", () => {
        expect(titleList("VP/Director of Sales")).toEqual(["Director of Sales"]);
        expect(titleList(["Director, Procurement"])).toEqual(["Director Procurement"]);
        expect(titleList("Director, Head of Sales")).toEqual(["Director", "Head of Sales"]);
        expect(titleList("Founder/CEO")).toEqual(["Founder", "CEO"]);
    });
});

describe("titleFit on the saved facility management audience", () => {
    it.each(["Facility Head", "Head of Facilities", "Purchase Manager", "Procurement Manager", "Director - Facilities", "Sr. Manager Purchase", "VP, Workplace & Admin", "GCC Operations Director"])(
        "%s is a match", (title) => expect(fit(facility, title)).toBe("match"),
    );
    // Right department but one level down, or the person above everyone.
    it.each(["Facility Manager", "Deputy Facility Head", "Purchase Executive", "Operations Director", "Founder & CEO", "MD"])(
        "%s is close", (title) => expect(fit(facility, title)).toBe("close"),
    );
    it.each(["Sr. Manager", "Sr Executive", "test", "Vice President", ""])(
        "%s does not say enough", (title) => expect(fit(facility, title)).toBe("unclear"),
    );
    it.each(["Software Engineer", "Assistant to the Facility Head", "EA to Facility Head", "HR Manager", "Marketing Head"])(
        "%s is someone else", (title) => expect(fit(facility, title)).toBe("other"),
    );
});

// A Reject is seen by nobody unless they look for it, so a person who often runs the function goes to Review instead.
describe("titleFit on people who often own the function under another name", () => {
    it.each([
        ["Facility Head", "COO"],
        ["Facility Head", "Director Operations"],
        ["Facility Head", "Admin Head"],
        ["Purchase Head", "Supply Chain Head"],
        ["Admin Head", "Head of HR"],
    ])("for %s, %s is close", (wanted, title) => expect(fit([wanted], title)).toBe("close"));

    it("does not make their staff or the other way round close", () => {
        expect(fit(["Facility Head"], "Operations Manager")).toBe("other");
        expect(fit(["COO"], "Head of Facilities")).toBe("other");
    });

    it.each(["Head of Estates", "Head - Corporate Real Estate", "Director, IFM", "Head - Soft Services"])(
        "%s is a facility head", (title) => expect(fit(["Facility Head"], title)).toBe("match"),
    );
    it.each(["Head of Vendor Management", "Category Management Head"])(
        "%s is a purchase head", (title) => expect(fit(["Purchase Head"], title)).toBe("match"),
    );
});

describe("titleFit", () => {
    it("reads short and long forms as the same title", () => {
        expect(fit(["CTO"], "Chief Technology Officer")).toBe("match");
        expect(fit(["VP Finance"], "CFO")).toBe("match");
        expect(fit(["Head of HR"], "Vice President - Human Resources")).toBe("match");
        expect(fit(["CEO"], "Managing Director")).toBe("match");
        expect(fit(["CEO"], "Co-Founder")).toBe("match");
        expect(fit(["IT Head"], "Chief Information Officer")).toBe("match");
        expect(fit(["Sales Head"], "Director of Business Development")).toBe("match");
    });

    it("keeps functions that only sound alike apart", () => {
        expect(fit(["Security Head"], "Head of Information Security")).toBe("other");
        expect(fit(["Finance Manager"], "Account Manager")).toBe("other");
        expect(fit(["Finance Manager"], "Accounts Manager")).toBe("match");
        expect(fit(["CEO"], "Product Owner")).toBe("other");
    });

    it("puts someone two levels below out, and one level below close", () => {
        expect(fit(["CTO"], "VP Engineering")).toBe("close");
        expect(fit(["CTO"], "Engineering Manager")).toBe("other");
        expect(fit(["Facility Head"], "Assistant Facility Manager")).toBe("other");
        expect(fit(["Facility Manager"], "Assistant Manager - Facilities")).toBe("close");
        expect(fit(["CTO"], "Sr. Manager")).toBe("other");
    });

    it.each(["Assistant Vice President", "Associate Vice President", "Deputy Vice President", "Asst. VP", "AVP"])("reads %s as the same head-level title", (avp) => {
        expect(fit(["Facility Head"], `${avp} - Facilities`)).toBe("match");
        expect(fit(["CEO"], `${avp} - Facilities`)).toBe("other");
    });

    it("still reads the assistant to a vice president as an assistant", () => {
        expect(fit(["Facility Head"], "Assistant to the Vice President - Facilities")).toBe("other");
        expect(fit(["Facility Head"], "Executive Assistant, Vice President Facilities")).not.toBe("match");
    });

    it("does not read a vice president as the president, or an assistant as their boss", () => {
        expect(fit(["President"], "Vice President")).not.toBe("match");
        expect(fit(["CTO"], "Assistant to the CTO")).toBe("other");
        expect(fit(["CEO"], "Chief of Staff to CEO")).toBe("unclear");
        expect(fit(["Marketing"], "Executive Assistant")).toBe("other");
        expect(fit(["Executive Assistant"], "Executive Assistant to the CTO")).toBe("match");
        expect(fit(["Legal Head"], "Company Secretary")).not.toBe("other");
    });

    it("leaves out the employer, but not the words of a title", () => {
        expect(fit(["Procurement Head"], "Head of Sales at Procurement Partners")).toBe("other");
        expect(fit(["Procurement Head"], "Head of Sales @Procurement Partners")).toBe("other");
        expect(fit(["Marketing Head"], "Head of Go to Market Marketing")).toBe("match");
        expect(fit(["Finance Head"], "Head - Order to Cash, Finance")).toBe("match");
    });

    it("matches a wanted level without a function on that level or above", () => {
        expect(fit(["Director"], "VP Sales")).toBe("match");
        expect(fit(["Director"], "Sales Manager")).toBe("close");
        expect(fit(["Director"], "Accountant")).toBe("other");
    });

    it("matches a wanted function without a level on any level", () => {
        expect(fit(["Marketing"], "Marketing Executive")).toBe("match");
    });

    it("compares words it does not know as they are", () => {
        expect(fit(["Dietician"], "Senior Dietician")).toBe("match");
        expect(fit(["Head of Growth"], "Growth Director")).toBe("match");
        expect(fit(["Customer Success Head"], "Customer Success Manager")).toBe("close");
        expect(fit(["Facility Head"], "Chief Dietician")).toBe("unclear");
    });

    it("uses the department when the title names no function", () => {
        expect(titleFit(["Facility Head"], { title: "Director", department: "Facilities" })).toBe("match");
        expect(titleFit(["Facility Head"], { title: "Director", department: "Engineering" })).toBe("other");
        expect(titleFit(["Facility Head"], { title: "Facilities", seniority: "Director" })).toBe("match");
    });

    it("never rules a person out on seniority alone", () => {
        expect(titleFit(["CTO"], { seniority: "Manager" })).toBe("unclear");
        expect(titleFit(["Director"], { seniority: "Director" })).toBe("match");
        expect(titleFit(["CTO"], {})).toBe("unclear");
    });

    it("takes the best of several wanted titles", () => {
        expect(fit(["CFO", "Marketing Head"], "Marketing Manager")).toBe("close");
        expect(fit(["CFO", "Marketing Manager"], "Marketing Manager")).toBe("match");
        expect(fit([], "CTO")).toBe("unclear");
    });
});
