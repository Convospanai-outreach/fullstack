// Places as a tree (city, state, country), so "Mumbai" is in India and "Glasgow" is not in England.
// A place that is not in the tree is unknown, never wrong. Pure: no database import.

import { hasPhrase, words } from "./titles";

interface Place {
    within?: Place;
    state?: boolean;
}

// country code: { state: "city, city=other name" }. Cities under "" have no state here.
const CITIES: Record<string, Record<string, string>> = {
    IN: {
        "": "delhi=new delhi=delhi ncr=ncr, chandigarh, puducherry=pondicherry",
        "andhra pradesh": "visakhapatnam=vizag, vijayawada, tirupati",
        assam: "guwahati",
        bihar: "patna",
        chhattisgarh: "raipur",
        goa: "panaji=panjim",
        gujarat: "ahmedabad, surat, vadodara=baroda, rajkot, gandhinagar",
        haryana: "gurugram=gurgaon, faridabad, panipat",
        "himachal pradesh": "shimla",
        jharkhand: "ranchi, jamshedpur",
        karnataka: "bengaluru=bangalore, mysuru=mysore, mangaluru=mangalore, hubli",
        kerala: "kochi=cochin, thiruvananthapuram=trivandrum, kozhikode=calicut",
        "madhya pradesh": "bhopal, indore",
        maharashtra: "mumbai=bombay, navi mumbai, pune=poona, nagpur, nashik=nasik, thane, aurangabad",
        odisha: "bhubaneswar",
        punjab: "ludhiana, amritsar, mohali",
        rajasthan: "jaipur, udaipur, jodhpur",
        "tamil nadu=tamilnadu": "chennai=madras, coimbatore, madurai",
        telangana: "hyderabad, secunderabad",
        "uttar pradesh": "noida, greater noida, lucknow, ghaziabad, kanpur, agra, varanasi",
        uttarakhand: "dehradun",
        "west bengal": "kolkata=calcutta, howrah",
    },
    US: {
        "": "washington dc=washington d c",
        alabama: "", alaska: "", arizona: "phoenix, scottsdale", arkansas: "", california: "los angeles, san francisco, san diego, san jose, sacramento, palo alto, silicon valley",
        colorado: "denver, boulder", connecticut: "", delaware: "", florida: "miami, orlando, tampa, jacksonville", georgia: "atlanta", hawaii: "", idaho: "boise",
        illinois: "chicago", indiana: "indianapolis", iowa: "", kansas: "", kentucky: "louisville", louisiana: "new orleans", maine: "", maryland: "baltimore",
        massachusetts: "boston, cambridge", michigan: "detroit", minnesota: "minneapolis", mississippi: "", missouri: "st louis, kansas city", montana: "", nebraska: "omaha", nevada: "las vegas",
        "new hampshire": "", "new jersey": "jersey city, newark", "new mexico": "albuquerque", "new york": "new york city=nyc=new york, brooklyn, manhattan",
        "north carolina": "charlotte, raleigh", "north dakota": "", ohio: "columbus, cleveland, cincinnati", oklahoma: "", oregon: "portland", pennsylvania: "philadelphia, pittsburgh",
        "rhode island": "", "south carolina": "", "south dakota": "", tennessee: "nashville, memphis", texas: "austin, dallas, houston, san antonio, fort worth, plano",
        utah: "salt lake city", vermont: "", virginia: "", washington: "seattle, bellevue, redmond", "west virginia": "", wisconsin: "milwaukee", wyoming: "",
    },
    GB: {
        england: "london, manchester, birmingham, leeds, liverpool, bristol, sheffield, nottingham, newcastle, reading, cambridge, oxford",
        scotland: "edinburgh, glasgow, aberdeen", wales: "cardiff", "northern ireland": "belfast",
    },
    AE: { "": "dubai, abu dhabi, al ain, sharjah, ajman, ras al khaimah, fujairah" },
    CA: {
        ontario: "toronto, ottawa, mississauga, waterloo", quebec: "montreal, quebec city", "british columbia": "vancouver", alberta: "calgary, edmonton",
        manitoba: "winnipeg", "nova scotia": "halifax", saskatchewan: "",
    },
    AU: { "new south wales=nsw": "sydney", victoria: "melbourne", queensland: "brisbane, gold coast", "western australia": "perth", "south australia": "adelaide", tasmania: "" },
    SA: { "": "riyadh, jeddah, dammam, mecca=makkah, medina=madinah, khobar=al khobar, neom" },
    QA: { "": "doha" }, KW: { "": "kuwait city" }, BH: { "": "manama" }, OM: { "": "muscat" },
    EG: { "": "cairo, alexandria" }, IL: { "": "tel aviv, jerusalem" }, TR: { "": "istanbul, ankara" }, JO: { "": "amman" }, LB: { "": "beirut" },
    DE: { "": "berlin, munich=munchen, hamburg, frankfurt, cologne=koln, stuttgart, dusseldorf" }, FR: { "": "paris, lyon, marseille, toulouse" },
    NL: { "": "amsterdam, rotterdam, the hague, utrecht, eindhoven" }, IE: { "": "dublin, cork" }, ES: { "": "madrid, barcelona, valencia" }, IT: { "": "rome, milan=milano, turin" },
    CH: { "": "zurich, geneva, basel" }, BE: { "": "brussels, antwerp" }, AT: { "": "vienna" }, SE: { "": "stockholm, gothenburg" }, DK: { "": "copenhagen" }, NO: { "": "oslo" },
    FI: { "": "helsinki" }, PL: { "": "warsaw, krakow, wroclaw" }, PT: { "": "lisbon, porto" }, CZ: { "": "prague" }, HU: { "": "budapest" }, RO: { "": "bucharest" }, GR: { "": "athens" }, RU: { "": "moscow" },
    CN: { "": "beijing, shanghai, shenzhen, guangzhou" }, JP: { "": "tokyo, osaka" }, KR: { "": "seoul" }, TW: { "": "taipei" }, MY: { "": "kuala lumpur, penang" }, TH: { "": "bangkok" },
    ID: { "": "jakarta" }, PH: { "": "manila, makati, cebu" }, VN: { "": "hanoi, ho chi minh city" }, PK: { "": "karachi, lahore, islamabad" }, BD: { "": "dhaka" }, LK: { "": "colombo" }, NP: { "": "kathmandu" },
    NZ: { "": "auckland, wellington" }, ZA: { "": "johannesburg, cape town, durban" }, KE: { "": "nairobi" }, NG: { "": "lagos, abuja" },
    BR: { "": "sao paulo, rio de janeiro" }, MX: { "": "mexico city, monterrey, guadalajara" }, AR: { "": "buenos aires" }, CO: { "": "bogota" }, CL: { "": "santiago" }, PE: { "": "lima" },
};

// Everyday names beside the ones Intl gives.
const COUNTRY_NAMES: Record<string, string> = {
    US: "us, usa, u s, u s a, united states of america", GB: "uk, u k, great britain, britain", AE: "uae, u a e", SA: "ksa", NL: "holland, the netherlands", TR: "turkey", CZ: "czech republic",
    KR: "korea, republic of korea", HK: "hong kong", MO: "macau, macao", MM: "myanmar, burma", CI: "ivory coast", CD: "congo", PS: "palestine", RU: "russian federation", VN: "viet nam",
};

// Two-letter states as written after a city: "Austin, TX", "Toronto, ON". Some are two states: "Nashville, TN", "Chennai, TN".
const STATE_CODES =
    "AL alabama,AK alaska,AZ arizona,AR arkansas,CA california,CO colorado,CT connecticut,DE delaware,DC washington dc,FL florida,GA georgia,HI hawaii,ID idaho,IL illinois,IN indiana,IA iowa,KS kansas,KY kentucky,LA louisiana,ME maine,MD maryland,MA massachusetts,MI michigan,MN minnesota,MS mississippi,MO missouri,MT montana,NE nebraska,NV nevada,NH new hampshire,NJ new jersey,NM new mexico,NY new york,NC north carolina,ND north dakota,OH ohio,OK oklahoma,OR oregon,PA pennsylvania,RI rhode island,SC south carolina,SD south dakota,TN tennessee,TX texas,UT utah,VT vermont,VA virginia,WA washington,WV west virginia,WI wisconsin,WY wyoming,ON ontario,BC british columbia,QC quebec,AB alberta,AP andhra pradesh,DL delhi,GA goa,GJ gujarat,HR haryana,KA karnataka,KL kerala,MH maharashtra,MP madhya pradesh,PB punjab,RJ rajasthan,TN tamil nadu,TS telangana,UP uttar pradesh,WB west bengal";

const EU = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE";
const GULF = "AE SA QA KW BH OM";
const REGIONS: Record<string, string> = {
    "eu=european union": EU,
    "europe": `${EU} GB CH NO IS LI AL AD BA BY MC MD ME MK RS SM UA VA XK`,
    "gcc=gulf=gulf countries=gcc countries": GULF,
    "middle east": `${GULF} JO LB IQ IR IL SY YE EG TR PS`,
    "north america": "US CA MX",
    "southeast asia=south east asia=sea": "SG MY ID TH VN PH BN KH LA MM TL",
    "worldwide=global=globally=anywhere=international": "*",
};

interface Atlas {
    /** Every place a name can stand for: "georgia" is a country and a US state. */
    byName: Map<string, Place[]>;
    countries: Map<string, Place>;
    regions: Map<string, Set<Place> | "*">;
}

let atlas: Atlas | undefined;
/** Built on first use. */
function getAtlas(): Atlas {
    if (atlas) return atlas;
    const byName = new Map<string, Place[]>();
    const countries = new Map<string, Place>();
    const regions: Atlas["regions"] = new Map();
    const name = (names: string[], place: Place) => {
        for (const n of names) {
            const key = words(n).filter((w) => w !== "and").join(" ");
            const known = byName.get(key) ?? [];
            if (key && !known.includes(place)) byName.set(key, [...known, place]);
        }
    };
    const add = (names: string, place: Place) => {
        name(names.split("="), place);
        return place;
    };

    const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
    for (let i = 0; i < 26 * 26; i++) {
        const code = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
        const said = regionNames.of(code);
        // Codes that are not a country, or are an old one's ("DD"), are left out.
        if (!said || said === code || /^(EU|EZ|UN|ZZ|QO|XA|XB)$/.test(code) || new Intl.Locale(`und-${code}`).region !== code) continue;
        const country: Place = {};
        countries.set(code, country);
        name([said, ...(COUNTRY_NAMES[code]?.split(",") ?? [])], country);
    }
    for (const [code, states] of Object.entries(CITIES)) {
        const country = countries.get(code);
        if (!country) continue;
        for (const [state, cities] of Object.entries(states)) {
            const within = state ? add(state, { within: country, state: true }) : country;
            for (const city of cities.split(",")) if (city.trim()) add(city, { within });
        }
    }
    for (const [names, codes] of Object.entries(REGIONS)) {
        const held = codes === "*" ? "*" : new Set(codes.split(" ").map((c) => countries.get(c)).filter((c): c is Place => !!c));
        for (const n of names.split("=")) regions.set(n, held);
    }
    atlas = { byName, countries, regions };
    return atlas;
}

const isWithin = (place: Place, outer: Place): boolean => place === outer || (!!place.within && isWithin(place.within, outer));
const countryOf = (place: Place): Place => (place.within ? countryOf(place.within) : place);

/** The places a text names, narrowest only: "Pune, Maharashtra, India" is Pune. Empty when none is known. */
function placesIn(text: string): Place[] {
    const { byName, countries } = getAtlas();
    const alone = /^[A-Za-z]{2}$/.test(text.trim()) ? countries.get(text.trim().toUpperCase()) : undefined;
    if (alone) return [alone];

    // One entry per name in the text, with every place that name can stand for.
    let named: Place[][] = [];
    const said = words(text).filter((w) => w !== "and");
    // The longest name first, and each word once: "New Mexico" is not Mexico.
    for (let i = 0; i < said.length; ) {
        let length = Math.min(5, said.length - i);
        while (length > 0 && !byName.has(said.slice(i, i + length).join(" "))) length--;
        if (length) named.push(byName.get(said.slice(i, i + length).join(" "))!);
        i += length || 1;
    }
    // Taken as certain only when a full name in the text agrees, so it is kept apart until then.
    const code = text.match(/[\s,]([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/)?.[1] ?? text.trim();
    const coded = STATE_CODES.split(",").filter((s) => s.startsWith(`${code} `)).flatMap((s) => byName.get(s.slice(3))!.filter((p) => p.within));
    // "IN" is as often India as Indiana, "DE" as often Germany as Delaware.
    if (/^(IN|DE|IL|ID)$/.test(code)) coded.push(countries.get(code)!);

    // A country, or else a state, settles which place a name beside it means: "London, Ontario".
    const certain = named.filter((places) => places.length === 1).map((places) => places[0]!);
    const country = certain.filter((p) => !p.within);
    const settles = new Set((country.length ? country : certain.filter((p) => p.state)).map(countryOf));
    if (coded.length) named.push(coded);
    if (settles.size) named = named.map((places) => places.filter((p) => settles.has(countryOf(p))));
    else named = named.map((places, i) => {
        // "Georgia" beside Atlanta is the state, "TN" beside Chennai is Tamil Nadu.
        const agreeing = places.filter((p) => named.some((other, j) => j !== i && other.some((q) => countryOf(q) === countryOf(p))));
        return agreeing.length ? agreeing : places;
    });
    const found = [...new Set(named.flat())];
    return found.filter((p) => !found.some((q) => q !== p && isWithin(q, p)));
}

type PlaceFit = "match" | "miss" | "unknown";

function placeStatus(wanted: string, location: string, at: Place[]): PlaceFit {
    const { regions } = getAtlas();
    if (regions.get(words(wanted).join(" ")) === "*") return location.trim() ? "match" : "unknown";
    const inRegions = [...regions].flatMap(([name, held]) => (held !== "*" && hasPhrase(wanted, name) ? [...held] : []));
    const asked = [...inRegions, ...placesIn(wanted)];
    if (!asked.length || !at.length) return hasPhrase(location, wanted) ? "match" : "unknown";
    const inside = at.filter((p) => asked.some((a) => isWithin(p, a)));
    if (inside.length === at.length || (inside.length && hasPhrase(location, wanted))) return "match";
    // Two readings that disagree ("Satara, IN"), or only the wider place is given ("India" for Mumbai).
    return inside.length || at.some((p) => asked.some((a) => isWithin(a, p))) ? "unknown" : "miss";
}

/**
 * Whether a lead's location is in any of the places asked for: a country, a state, a city or a region.
 * A miss only when the location is known to be somewhere else.
 */
export function placeFit(wanted: string[], location: string): PlaceFit {
    const at = placesIn(location);
    const found = wanted.map((w) => placeStatus(w, location, at));
    return found.includes("match") ? "match" : found.length && found.every((f) => f === "miss") ? "miss" : "unknown";
}
