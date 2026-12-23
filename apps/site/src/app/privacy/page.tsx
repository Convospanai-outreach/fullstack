import { ProsePage } from "@/components/marketing/site/kit";
import { ControllerFacts, RetentionPeriods } from "../trust/LegalFacts";
import { PRIVACY_CONTACT_EMAIL } from "@/lib/trust";

export const metadata = {
  title: "Privacy Policy | CraftMyFunnel",
  description: "How CraftMyFunnel collects, uses, and protects personal data, and how to exercise your privacy rights.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPolicyPage() {
  return (
    <ProsePage eyebrow="Legal" title="Privacy Policy" updated="December 23, 2026">
          <p>
            CraftMyFunnel helps teams prepare, approve, and manage funnel workflows from buyer signals to qualified meeting tracking. This policy explains what information we collect, how we use it, and how users can request deletion of their information.
          </p>

          <h2>Who is responsible</h2>
          <ControllerFacts />

          <h2>Information we collect</h2>
          <p>
            We may collect account information, workspace information, campaign settings, uploaded lead records, message drafts, approval activity, connected integration configuration, mailbox connection status, and support requests required to provide the service.
          </p>

          <h2>Google user data</h2>
          <p>
            When a user connects Google Workspace or Gmail, CraftMyFunnel requests only the access required for the selected feature. CraftMyFunnel uses Gmail send permission to send user-approved emails, and uses limited, read-only Gmail access to detect replies to sent campaign emails so reply status can be shown in the product. Google tokens are stored securely and are not sold, rented, or shared with advertisers.
          </p>
          <p>
            Google mailbox data is used only to provide requested product functionality such as connecting a sender mailbox, sending approved emails, detecting replies to sent campaign emails, checking mailbox connection status, and displaying relevant sending and reply activity. Google user data is not used for advertising.
          </p>
          <p>
            If a user chooses to use search terms from Google during setup, CraftMyFunnel reads their Google Search Console websites and search terms with read-only access. That access is not saved. Only the terms the user adds are saved, as keywords in their company profile, and in an ideal customer profile if the user chooses to create one, and they may be included when AI features draft content for the user.
          </p>

          <h2>CraftMyFunnel Chrome extension</h2>
          <p>
            The CraftMyFunnel Chrome extension helps you prepare LinkedIn outreach. When you open a LinkedIn profile page and choose to capture it, the extension reads only the details visible on that page &mdash; profile URL, name, headline, current company, and location &mdash; along with any notes, qualification fields, and message drafts you enter yourself. The extension does not collect your LinkedIn credentials, cookies, session tokens, private messages, or any data from pages you have not chosen to capture, and it does not automate connecting, messaging, liking, or following on LinkedIn.
          </p>
          <p>
            Captured data is stored locally in your browser. If you configure and trigger a workspace sync, that data is sent to your CraftMyFunnel workspace to prepare a lead record; sync only happens when you explicitly enable and initiate it. You can clear the extension&apos;s local data at any time from its settings, and you can request deletion of any synced lead data the same way as other account data &mdash; see &quot;Data retention and deletion&quot; below or visit our <a href="/data-deletion">data deletion page</a>.
          </p>

          <h2>How we use information</h2>
          <p>
            We use information to provide the product, authenticate users, prepare and send user-approved outreach, maintain campaign records, support approval workflows, improve reliability, prevent misuse, and respond to customer requests.
          </p>

          <h2>Data sharing</h2>
          <p>
            We do not sell user data. We may share limited information with service providers that help us operate hosting, databases, authentication, email delivery, logging, security, and customer support, only as needed to provide the service, comply with law, or protect the service.
          </p>

          <h2>AI apps you connect</h2>
          <p>
            If you connect an AI app such as Claude or ChatGPT to your workspace, the app and its provider receive the records it asks for. Lead names, email addresses, phone numbers, LinkedIn links, notes and message text are left out unless a workspace admin allows them, but job title, company, status and dates are included, so a person may still be recognisable. Text your team wrote, such as templates, is included, with contact details removed unless an admin allows them. Your agreement with that provider covers how it uses them. You can disconnect an app at any time on the Agent connections page, which stops new access but does not remove what the app has already received. Change requests from an app are kept, with their results, and deleted after 7 days.
          </p>

          <h2>Partner referral links</h2>
          <p>
            If you arrive through a partner&apos;s referral link, we record that the link was opened; that record holds no IP address or device details and keep which link you used in a cookie until you close your browser. If you also agree, separately from analytics, we keep it for up to 60 days so the partner is credited if you sign up on a later visit. You can change that choice any time in Cookie settings. If you create a new workspace, we record which partner link it came from.
          </p>

          <h2>Data security</h2>
          <p>
            We use access controls, encrypted secret storage where applicable, and operational safeguards to protect user information. Users should only connect accounts, domains, and mailboxes they are authorized to use.
          </p>

          <h2>Data retention and deletion</h2>
          <p>
            Users may request deletion of account, workspace, campaign, uploaded lead, integration, or Google connection data by contacting support. When a Google mailbox is disconnected, stored OAuth tokens should be revoked or deleted from the application database where applicable.
          </p>

          <p>
            To request deletion of your personal data, email <a href="mailto:admin@craftmyfunnel.live">admin@craftmyfunnel.live</a> and include your complete contact details so we can verify the request. We complete deletion requests within 72 hours.
          </p>

          <h3>How long we keep data</h3>
          <RetentionPeriods />

          <h2>Contact</h2>
          <p>
            For privacy requests, contact: <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`}>{PRIVACY_CONTACT_EMAIL}</a>
          </p>
        </ProsePage>
  );
}
