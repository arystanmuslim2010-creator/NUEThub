import { useState } from "react";
import { originalQuestionProvenance } from "../services/questionProvenance";

export function QuestionProvenance({ saved, batch }: {
  saved?: { source: string; license: string }; batch?: boolean;
}) {
  const [origin, setOrigin] = useState(batch ? "each-row" :
    saved?.source === originalQuestionProvenance.source && saved.license === originalQuestionProvenance.license ? "original" : "external");
  return <>
    <label className="field">{batch ? "Source and license for this import" : "Question origin"}
      <select name="provenance" value={origin} onChange={(event) => setOrigin(event.target.value)}>
        {batch && <option value="each-row">Use each row’s source and license</option>}
        <option value="external">External content</option>
        <option value="original">Created by NUEThub</option>
      </select>
    </label>
    {origin === "original" && <p className="small muted">NUEThub Original · Owned by NUEThub</p>}
    {origin === "external" && <details open>
      <summary>Advanced Settings</summary>
      <div className="grid2">
        <label className="field">Source<input name="source" required maxLength={500}
          defaultValue={saved?.source === originalQuestionProvenance.source ? "" : saved?.source} /></label>
        <label className="field">License<input name="license" required maxLength={200}
          defaultValue={saved?.license === originalQuestionProvenance.license ? "" : saved?.license} /></label>
      </div>
    </details>}
  </>;
}
