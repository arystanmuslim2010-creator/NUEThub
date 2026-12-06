import { useState, type ReactNode } from "react";
import { icon } from "../components/ui";
import { DiamondField } from "../landing/DiamondField";
import { WorkshopIcon } from "../components/WorkshopIcon";
import "./number-index.css";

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
  onSelection?: (ids: string[]) => void;
  bookmarkedOnly?: boolean;
  onBookmarks?: (enabled: boolean) => void;
}

const statuses = [
  ["unseen", "Unsolved"], ["first_correct", "Correct first try"], ["incorrect", "Incorrect"], ["corrected", "Correct after retry"],
] as const;
const statusForTone = { good: "first_correct", bad: "incorrect", mixed: "corrected" };
const statusMark = { first_correct: "✓", incorrect: "×", corrected: "↻" };

export function BankView({ filters, fields, items, total, busy, generatingDisabled, empty, intro, footer, pageControls,
  onFilter, onReset, onGenerate, onQuestion, onSelection, bookmarkedOnly, onBookmarks }: BankViewProps) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  function select(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((question) => question !== id) :
      current.length < 50 ? [...current, id] : current);
  }
  function filter(id: BankFilter, value: string) {
    setSelected([]);
    onFilter(id, value);
  }
  const groups = new Map<string, BankViewProps["items"]>();
  for (const item of items) {
    const subject = item.subject ?? "";
    const group = groups.get(subject);
    if (group) group.push(item);
    else groups.set(subject, [item]);
  }
  return (
    <div className="wrap number-index">
      <div className="page-head"><h1>Question Bank</h1></div>
      <div className="bank-layout" data-bank-layout="index">
        <form className="bank-filters" aria-label="Find questions" onSubmit={(event) => {
          event.preventDefault();
          filter("search", String(new FormData(event.currentTarget).get("q") ?? ""));
        }}>
          <div className="bank-filter-heading">
            <button type="button" className="text-link" onClick={() => { setSelected([]); onReset(); }}>Reset filters <span aria-hidden="true">↗</span></button>
          </div>
          <div className="bank-filter-fields">
          <div className="bank-search">
            <input type="search" name="q" aria-label="Find question" placeholder="Question number or text" key={filters.search}
              defaultValue={filters.search} maxLength={100} />
            <button className="search-submit" aria-label="Find" title="Find"><WorkshopIcon name="search" /></button>
          </div>
          {fields.map(({ label, id, options }) => (
            <label key={id}><span>{label}</span>
              <select id={"bank-filter-" + id} aria-label={label} value={filters[id]} onChange={(event) => filter(id, event.currentTarget.value)}>
                {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          ))}
          <label className="bank-bookmark-filter">
            <input type="checkbox" checked={onBookmarks ? bookmarkedOnly : filters.status === "bookmarked"}
              onChange={(event) => {
                setSelected([]);
                if (onBookmarks) onBookmarks(event.currentTarget.checked);
                else onFilter("status", event.currentTarget.checked ? "bookmarked" : "all");
              }} /><span>Bookmarked only</span>
          </label>
          </div>
        </form>
        <section className="bank-catalog" aria-label="Question catalogue">
        <div className="bank-overview">
          <div>
            <h2 className="bank-count index-count">{busy ? "—" : total}<span> questions</span></h2>
            <p>Select a number to solve directly, or generate a session.</p>
          </div>
          <div className="bank-art" aria-hidden="true"><DiamondField still /></div>
        </div>
        {intro}
        <div className="bank-tools">
          <div className="bank-legend" aria-label="Question statuses">
            {statuses.map(([status, label]) => <span key={status}><i className="legend-dot" data-status={status} />{label}</span>)}
            <span>{icon("bookmark", 12)} Bookmarked</span>
          </div>
          <div className="bank-action-group">
            {onSelection && <button className="secondary" type="button" aria-pressed={selecting}
              disabled={busy || (!selecting && !items.length)} onClick={() => {
              setSelecting(!selecting);
              setSelected([]);
            }}>{selecting ? "Cancel selection" : "Select multiple"}</button>}
            <button className="primary" type="button" onClick={onGenerate}
              disabled={busy || generatingDisabled || total === 0}>Generate practice <span aria-hidden="true">↗</span></button>
          </div>
        </div>
        {selecting && <div className="selection-bar">
          <span role="status">{selected.length} selected · up to 50 questions</span>
          <button className="text-link" onClick={() => setSelected([])} disabled={!selected.length}>Clear selection</button>
          <button className="primary" onClick={() => onSelection(selected)} disabled={busy || !selected.length}>Start selected <span aria-hidden="true">↗</span></button>
        </div>}
        <div aria-label="Matching question numbers" aria-busy={busy}>
          {items.length ? (
            <>
              {[...groups].map(([subject, questions]) => <section className="bank-group" key={subject}>
                {subject && <div className="bank-group-head"><h3>{subject}</h3><span>{questions.length} on this page</span></div>}
                <div className="number-grid">
                  {questions.map((item) => {
                    const status = statusForTone[item.tone] ?? "unseen";
                    return <button key={item.id} className="q-number" data-status={status}
                      data-locked={item.locked || undefined} data-selected={selecting && selected.includes(item.id) || undefined}
                      title={item.title} aria-label={item.title} aria-description={[statuses.find(([id]) => id === status)?.[1],
                        item.bookmarked ? "Bookmarked" : null].filter(Boolean).join(" · ")} disabled={busy}
                      aria-pressed={selecting ? selected.includes(item.id) : undefined}
                      onClick={() => selecting && !item.locked ? select(item.id) : onQuestion(item.id)}>
                      {item.number}
                      {item.bookmarked && <span className="num-marker" aria-hidden="true">{icon("bookmark", 10)}</span>}
                      {item.locked && <span className="num-lock" aria-hidden="true">{icon("lock", 10)}</span>}
                      {statusMark[status] && <span className="num-status" aria-hidden="true">{statusMark[status]}</span>}
                    </button>;
                  })}
                </div>
              </section>)}
            </>
          ) : (
            <div className="bank-empty" role="status">{empty ?? "No questions match these filters."}</div>
          )}
          {pageControls}
        </div>
        </section>
      </div>
      {footer && <div className="section">{footer}</div>}
    </div>
  );
}
