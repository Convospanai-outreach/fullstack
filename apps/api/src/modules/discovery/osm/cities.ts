// City name -> centre point for OSM discovery, so users pick a city instead of typing
// coordinates and nothing calls a geocoder. Points are approximate city centres; the search
// radius does the rest. Add a city by adding a line.
export type City = { name: string; lat: number; lon: number };

export const CITIES: readonly City[] = [
    { name: "Ahmedabad", lat: 23.0225, lon: 72.5714 },
    { name: "Bengaluru", lat: 12.9716, lon: 77.5946 },
    { name: "Bhopal", lat: 23.2599, lon: 77.4126 },
    { name: "Bhubaneswar", lat: 20.2961, lon: 85.8245 },
    { name: "Chandigarh", lat: 30.7333, lon: 76.7794 },
    { name: "Chennai", lat: 13.0827, lon: 80.2707 },
    { name: "Coimbatore", lat: 11.0168, lon: 76.9558 },
    { name: "Delhi", lat: 28.6139, lon: 77.209 },
    { name: "Goa (Panaji)", lat: 15.4909, lon: 73.8278 },
    { name: "Gurugram", lat: 28.4595, lon: 77.0266 },
    { name: "Guwahati", lat: 26.1445, lon: 91.7362 },
    { name: "Hyderabad", lat: 17.385, lon: 78.4867 },
    { name: "Indore", lat: 22.7196, lon: 75.8577 },
    { name: "Jaipur", lat: 26.9124, lon: 75.7873 },
    { name: "Kanpur", lat: 26.4499, lon: 80.3319 },
    { name: "Kochi", lat: 9.9312, lon: 76.2673 },
    { name: "Kolkata", lat: 22.5726, lon: 88.3639 },
    { name: "Lucknow", lat: 26.8467, lon: 80.9462 },
    { name: "Ludhiana", lat: 30.901, lon: 75.8573 },
    { name: "Mumbai", lat: 19.076, lon: 72.8777 },
    { name: "Mysuru", lat: 12.2958, lon: 76.6394 },
    { name: "Nagpur", lat: 21.1458, lon: 79.0882 },
    { name: "Nashik", lat: 19.9975, lon: 73.7898 },
    { name: "Noida", lat: 28.5355, lon: 77.391 },
    { name: "Patna", lat: 25.5941, lon: 85.1376 },
    { name: "Pune", lat: 18.5204, lon: 73.8567 },
    { name: "Surat", lat: 21.1702, lon: 72.8311 },
    { name: "Thiruvananthapuram", lat: 8.5241, lon: 76.9366 },
    { name: "Vadodara", lat: 22.3072, lon: 73.1812 },
    { name: "Visakhapatnam", lat: 17.6868, lon: 83.2185 },
];

// Old and short names people type, folded onto the names above.
const ALIASES: Readonly<Record<string, string>> = {
    bangalore: "bengaluru", bombay: "mumbai", "new delhi": "delhi", calcutta: "kolkata", madras: "chennai",
    gurgaon: "gurugram", mysore: "mysuru", trivandrum: "thiruvananthapuram", cochin: "kochi", vizag: "visakhapatnam",
    baroda: "vadodara", panaji: "goa (panaji)", goa: "goa (panaji)",
};

export function findCity(input: string): City | null {
    const folded = input.trim().toLowerCase().replace(/\s+/g, " ");
    const name = Object.hasOwn(ALIASES, folded) ? ALIASES[folded] : folded;
    return CITIES.find(c => c.name.toLowerCase() === name) ?? null;
}
