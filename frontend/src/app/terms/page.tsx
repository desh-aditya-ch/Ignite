import type { Metadata } from "next";

import { DocPage, DocSection } from "@/components/terraguard/shell";

export const metadata: Metadata = { title: "Terms and conditions | TerraGuard" };

export default function TermsPage() {
  return (
    <DocPage title="Terms and conditions" updated="23 December 2026">
      <p>These terms apply to anyone who uses TerraGuard. By using it you accept them.</p>
      <DocSection title="What TerraGuard is">
        <p>
          TerraGuard ranks flood-affected zones to help operators decide where to look first. It is a decision-support prototype built for
          IGNITE 2026. It is not an official flood map, an emergency service or a substitute for the judgement of responders and local authorities.
        </p>
      </DocSection>
      <DocSection title="Limits of the results">
        <ul className="list-disc space-y-1 pl-5">
          <li>The hazard layer is a candidate change-detection product from Sentinel-1 radar. Radar under-detects water between dense buildings and under vegetation.</li>
          <li>Population figures are modelled estimates from WorldPop, and facility data comes from OpenStreetMap, which can be incomplete.</li>
          <li>Claims extracted from reports by a language model can be wrong. Each one carries its source quote so an operator can check it.</li>
          <li>Scores with an unknown indicator are shown as an interval. A low score or the absence of reports does not mean a zone is safe.</li>
          <li>The scoring weights are a demonstration policy and should be set by the responsible authority before real use.</li>
        </ul>
      </DocSection>
      <DocSection title="Operator responsibilities">
        <ul className="list-disc space-y-1 pl-5">
          <li>Verify results before acting on them, and keep a person in charge of every response decision.</li>
          <li>Approve a verification call or message only to people who have agreed to be contacted.</li>
          <li>Paste only the report content the response needs, and handle personal data under the laws that apply to you.</li>
        </ul>
      </DocSection>
      <DocSection title="Data sources and licences">
        <p>
          Sentinel-1 data is provided by the European Space Agency under the Copernicus programme. Population data is from WorldPop.
          Map data is © OpenStreetMap contributors, available under the Open Database Licence. Basemap tiles are provided by Esri.
          Use of each source must follow its own licence and attribution terms.
        </p>
      </DocSection>
      <DocSection title="No warranty">
        <p>
          TerraGuard is provided as is, without warranty of any kind. The authors are not liable for decisions taken using it or for any
          loss that follows from its use.
        </p>
      </DocSection>
      <DocSection title="Changes">
        <p>These terms can change as the project develops. The date at the top shows the latest version.</p>
      </DocSection>
    </DocPage>
  );
}
