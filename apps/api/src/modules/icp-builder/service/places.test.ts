import { describe, expect, it } from "vitest";
import { placeFit } from "../../../../../../packages/db/places";

describe("placeFit", () => {
    it.each([
        ["India", "Mumbai"],
        ["India", "Greater Bengaluru Area"],
        ["India", "Pune, Maharashtra"],
        ["India", "IN"],
        ["Bangalore", "Bengaluru, Karnataka, India"],
        ["Gurugram", "Gurgaon"],
        ["Maharashtra", "Mumbai, India"],
        ["New Delhi", "Delhi, India"],
        ["US", "Austin, TX"],
        ["United States", "Lubbock, TX 79401"],
        ["US", "Atlanta, Georgia"],
        ["USA", "San Francisco Bay Area"],
        ["UK", "Edinburgh"],
        ["UAE", "Dubai"],
        ["Saudi Arabia", "Riyadh, KSA"],
        ["Turkey", "Istanbul, Türkiye"],
        ["Brazil", "Sao Paulo"],
        ["Germany", "München"],
        ["Europe", "Berlin, Germany"],
        ["EU", "Paris"],
        ["GCC", "Doha, Qatar"],
        ["Middle East", "Cairo, Egypt"],
        ["North America", "Toronto, ON"],
        ["Southeast Asia", "Singapore"],
        ["Worldwide", "Lagos, Nigeria"],
        ["Satara", "Satara, Maharashtra"],
        ["US", "Cambridge, MA"],
        ["US", "Birmingham, Alabama"],
        ["India", "Chennai, TN"],
        ["US", "Nashville, TN"],
        ["India", "Goa, GA"],
        ["India", "Satara, MH"],
        ["Germany", "Berlin, DE"],
        ["US", "Indianapolis, IN"],
        ["New York", "New York, NY"],
        ["Mumbai", "Delhi / Mumbai"],
        ["US and Canada", "Toronto"],
        ["Middle East and India", "Chennai"],
    ])("%s holds %s", (want, have) => expect(placeFit([want], have)).toBe("match"));

    it.each([
        ["US", "Mumbai, India"],
        ["India", "Indianapolis, Indiana, United States"],
        ["UK", "Russia"],
        ["Mexico", "Albuquerque, New Mexico"],
        ["England", "Glasgow, UK"],
        ["Dubai", "Abu Dhabi, UAE"],
        ["Mumbai", "Delhi, India"],
        ["EU", "London, UK"],
        ["GCC", "Cairo, Egypt"],
        ["UK", "London, Ontario, Canada"],
        ["UK", "Cambridge, MA"],
        ["US", "Chennai, TN"],
    ])("%s does not hold %s", (want, have) => expect(placeFit([want], have)).toBe("miss"));

    // Not enough to say: the place is not one we know, or the lead only shows the wider place.
    it.each([
        ["India", "Satara"],
        ["India", "Remote"],
        ["LATAM", "Lima, Peru"],
        ["Mumbai", "India"],
        ["Texas", "United States"],
        ["India", "Satara, IN"],
        ["US", "Tbilisi, Georgia"],
        ["UK", "London, ON"],
        ["India", "Satara, TN"],
        ["Latin America", "Austin, US"],
        ["India", ""],
    ])("%s and %s cannot be told", (want, have) => expect(placeFit([want], have)).toBe("unknown"));

    it("takes the best of several places, and rules out only when every one is known and wrong", () => {
        expect(placeFit(["US", "India"], "Chennai")).toBe("match");
        expect(placeFit(["US", "UK"], "Chennai")).toBe("miss");
        expect(placeFit(["US", "LATAM"], "Chennai")).toBe("unknown");
    });
});
