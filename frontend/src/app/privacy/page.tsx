import type { Metadata } from "next";

import { DocPage, DocSection } from "@/components/terraguard/shell";

export const metadata: Metadata = { title: "Privacy policy | TerraGuard" };

export default function PrivacyPage() {
  return (
    <DocPage title="Privacy policy" updated="23 December 2026">
      <p>
        TerraGuard is a decision-support tool for flood response operators. This page explains what the software stores, which outside
        services it sends data to, and why. It describes the software as published in its source repository. Whoever runs a copy of
        TerraGuard is responsible for that deployment and should adapt this policy to it.
      </p>
      <DocSection title="What TerraGuard stores">
        <p>All records are kept in the MongoDB database of the server that runs TerraGuard. Nothing is stored in your browser: the app sets no cookies and uses no local storage.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Field reports pasted or uploaded by an operator, and the claims extracted from them.</li>
          <li>Operator decisions: claim reviews with their stated rationale, approvals, and manually entered verification results.</li>
          <li>Run records: hazard, exposure and ranking results, agent events, briefs and evaluation results.</li>
          <li>Verification call records: the call status and the transcript returned by the voice service.</li>
          <li>An audit log of these actions.</li>
        </ul>
      </DocSection>
      <DocSection title="Outside services">
        <p>TerraGuard sends data to these services only to do the job described:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><span className="text-[var(--tg-text)]">Groq</span>: report text, tool results and operator questions are sent to a language model to extract claims, write briefs and answer copilot questions.</li>
          <li><span className="text-[var(--tg-text)]">Sarvam AI</span>: the English brief is sent for translation into Telugu.</li>
          <li><span className="text-[var(--tg-text)]">ElevenLabs and Twilio</span>: when an operator approves a verification call, the zone name and questions are used to place a call to the configured consenting number. Twilio also carries WhatsApp briefs when an operator sends one.</li>
          <li><span className="text-[var(--tg-text)]">Microsoft Planetary Computer, WorldPop and OpenStreetMap (Overpass)</span>: the server downloads satellite scenes, population grids and facility data. No personal data is sent.</li>
          <li><span className="text-[var(--tg-text)]">Esri</span>: your browser loads map tiles from Esri&apos;s servers, which receive your IP address as part of any web request.</li>
        </ul>
        <p>Calls and WhatsApp messages are off unless the server operator sets LIVE_ACTIONS_ENABLED, and each one still needs an operator to approve it.</p>
      </DocSection>
      <DocSection title="Personal data in reports">
        <p>
          Field reports can contain names, phone numbers or descriptions of people. Operators should paste only what the response needs.
          Report text is treated as untrusted data and is never executed as instructions.
        </p>
      </DocSection>
      <DocSection title="Retention and deletion">
        <p>Records stay in the deployment&apos;s database until the operator deletes them. The person who runs a deployment can remove any record on request.</p>
      </DocSection>
      <DocSection title="Contact">
        <p>Questions about this policy can be raised as an issue in the project&apos;s source repository on GitHub.</p>
      </DocSection>
    </DocPage>
  );
}
