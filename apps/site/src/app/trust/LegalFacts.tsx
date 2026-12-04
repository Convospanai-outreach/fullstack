import facts from "@craftmyfunnel/ui/legal-facts.json";

// Facts the owner supplies, from packages/ui/legal-facts.json. An unfilled one shows as it is written there.

export function ControllerFacts() {
  const { controller, dpo, privacyContactEmail } = facts;
  return (
    <ul>
      <li>Data controller: {controller.name}</li>
      <li>Registered address: {controller.registeredAddress}</li>
      <li>Privacy contact: <a href={`mailto:${privacyContactEmail}`}>{privacyContactEmail}</a></li>
      {dpo.name ? <li>Data protection officer: {dpo.name}, {dpo.contact}</li> : null}
    </ul>
  );
}

export function RetentionPeriods() {
  return (
    <ul>
      {facts.retention.map((row) => (
        <li key={row.category}>{row.category}: {row.period}</li>
      ))}
    </ul>
  );
}

export function AiProviderTerms() {
  return (
    <ul>
      {facts.aiProviders.map((p) => (
        <li key={p.name}>
          {p.name}. Region: {p.region}. Data terms:{" "}
          {p.dataTermsUrl.startsWith("https://") ? <a className="underline" href={p.dataTermsUrl}>{p.dataTermsUrl}</a> : p.dataTermsUrl}.
          Opted out of training: {p.trainingOptOut}.
        </li>
      ))}
    </ul>
  );
}
