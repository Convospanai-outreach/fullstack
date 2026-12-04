const PLACEHOLDER = '[OWNER TO FILL]';

function gaps(value, path) {
    if (typeof value === 'string') return value.includes(PLACEHOLDER) ? [path] : [];
    return Object.entries(value).flatMap(([key, child]) => gaps(child, path ? `${path}.${key}` : key));
}

/** With LEGAL_FACTS_STRICT=true, stops the build while a published legal fact is still unfilled. */
export function assertLegalFactsFilled(facts, env) {
    if (env.LEGAL_FACTS_STRICT !== 'true') return;
    const missing = gaps(facts, '');
    if (missing.length) throw new Error(`LEGAL_FACTS_STRICT: fill these in packages/ui/legal-facts.json: ${missing.join(', ')}`);
}
