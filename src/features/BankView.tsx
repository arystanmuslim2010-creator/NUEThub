import type { ReactNode } from "react";
import { btn, FormSelect, header, icon, tag } from "../components/ui";

export type BankFilter = "subject" | "topic" | "difficulty" | "status" | "search";
export interface BankViewProps {
  filters: Record<BankFilter, string>;
  fields: { label: string; id: Exclude<BankFilter, "search">; options: [string, string][] }[];
  items: { id: string; number: number; title: string; tone: string; bookmarked: boolean; locked?: boolean; subject?: string }[];
  total: number;
  busy?: boolean;
  generatingDisabled?: boolean;
  empty?: ReactNode;
  intro?: ReactNode;
  footer?: ReactNode;
  pageControls?: ReactNode;
  onFilter: (filter: BankFilter, value: string) => void;
  onReset: () => void;
  onGenerate: () => void;
  onQuestion: (id: string) => void;
}

export function BankView({ filters, fields, items, total, busy, generatingDisabled, empty, intro, footer, pageControls,
  onFilter, onReset, onGenerate, onQuestion }: BankViewProps) {
  const groups = new Map<string, BankViewProps["items"]>();
  for (const item of items) {
    const subject = item.subject ?? "";
    const group = groups.get(subject);
    if (group) group.push(item);
    else groups.set(subject, [item]);
  }
  return (
    <div className="wrap number-index">
      {header("Focused practice", "Question Bank", "Filter questions by subject, skills and your personal progress.")}
      {intro}
      <div className="card">
        <div className="filter-grid">
          {fields.map(({ label, id, options }) => (
            <div className="field" key={id}>
              <label htmlFor={"bank-filter-" + id}>{label}</label>
              <FormSelect id={"bank-filter-" + id} value={filters[id]}
                onChange={(event) => onFilter(id, event.currentTarget.value)}>
                {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </FormSelect>
            </div>
          ))}
        </div>
        <div className="row wraprow between" style={{ marginTop: "16px" }}>
          <form onSubmit={(event) => {
            event.preventDefault();
            onFilter("search", String(new FormData(event.currentTarget).get("q") ?? ""));
          }} className="row" style={{ flex: "1", maxWidth: "410px" }}>
            <div className="field flex1">
              <input name="q" aria-label="Find question" placeholder="Find question by number or text"
                key={filters.search} defaultValue={filters.search} maxLength={100} />
            </div>
            {btn("Find", undefined, "outline smallbtn", { type: "submit" })}
          </form>
          <button className="textbtn" onClick={onReset}>Reset filters</button>
        </div>
      </div>
      <div className="section">
        <div className="sectionhead">
          <div>
            <h2>{total} questions</h2>
            <p className="muted small">Select a number to solve directly, or generate a session.</p>
          </div>
          {btn("Generate practice", onGenerate, "primary",
            { disabled: busy || generatingDisabled || total === 0 })}
        </div>
        <div className="card" aria-busy={busy}>
          <div className="chips" style={{ marginBottom: "19px" }}>
            {tag("Unsolved")}
            {tag("Correct", "good")}
            {tag("Incorrect", "bad")}
            {tag("Correct after retry", "warn")}
            {tag(<>{icon("bookmark", 12)} Bookmarked</>)}
          </div>
          {items.length ? (
            <div className="stack">
              {[...groups].map(([subject, questions]) => <section key={subject}>
                {subject && <h3>{subject}</h3>}
                <div className="qlist">
                  {questions.map((item) => (
                    <button key={item.id} className={"qnum " + item.tone + (item.bookmarked ? " flagged" : "")}
                      title={item.title} aria-label={item.title} disabled={busy}
                      onClick={() => onQuestion(item.id)}>
                      {item.number}{item.locked && <span aria-hidden="true">{icon("lock", 11)}</span>}
                    </button>
                  ))}
                </div>
              </section>)}
            </div>
          ) : (
            <div className="empty" role="status">{empty ?? "No questions match these filters."}</div>
          )}
          {pageControls}
        </div>
      </div>
      {footer && <div className="section">{footer}</div>}
    </div>
  );
}
