import { subjects, topicLists } from "../data/demo";
import { allBank, bankNo, status } from "../domain/selectors";
import { startPractice } from "./practice";
import { btn } from "../components/ui";
import { BankView } from "./BankView";
import { store, ui, render, showModal, closeModal } from "../app/store";

export function filteredBank() {
  return allBank().filter(
    (q) =>
      q.published &&
      (ui.bank.subject === "all" || q.subject === Number(ui.bank.subject)) &&
      (ui.bank.topic === "all" || q.topic === ui.bank.topic) &&
      (ui.bank.difficulty === "all" || q.difficulty === ui.bank.difficulty) &&
      (ui.bank.status === "all" ||
        (ui.bank.status === "bookmarked"
          ? store.db.bookmarks.includes(q.id)
          : status(q.id) === ui.bank.status)) &&
      (!ui.bank.search ||
        String(bankNo(q)) === ui.bank.search.trim() ||
        q.id.toLowerCase().includes(ui.bank.search.toLowerCase()) ||
        q.prompt.toLowerCase().includes(ui.bank.search.toLowerCase())),
  );
}

export function filterBank(k, v) {
  ui.bank[k] = v;
  if (k === "subject") ui.bank.topic = "all";
  render();
}

export function QuestionBank() {
  const questions = filteredBank();
  const topics = ui.bank.subject === "all" ? Array.from(new Set(topicLists.flat())) : topicLists[Number(ui.bank.subject)];
  return <BankView filters={ui.bank} fields={[
    { label: "Subject", id: "subject", options: [["all", "All subjects"], ...subjects.map((title, index): [string, string] => [String(index), title])] },
    { label: "Topic", id: "topic", options: [["all", "All topics"], ...topics.map((title): [string, string] => [title, title])] },
    { label: "Difficulty", id: "difficulty", options: [["all", "All levels"], ["Easy", "Easy"], ["Medium", "Medium"], ["Hard", "Hard"]] },
    { label: "Status", id: "status", options: [["all", "All statuses"], ["unsolved", "Unsolved"], ["good", "Correct first try"],
      ["bad", "Incorrect"], ["mixed", "Correct after retry"], ["bookmarked", "Bookmarked"]] },
  ]} items={questions.map((question) => ({
    id: question.id, number: bankNo(question), tone: status(question.id),
    title: "#" + bankNo(question) + " · " + question.id + " · " + subjects[question.subject] + " · " + question.topic,
    bookmarked: store.db.bookmarks.includes(question.id),
  }))} total={questions.length} onFilter={filterBank} onReset={resetFilters}
    onGenerate={generatePractice} onQuestion={openBank}
    footer={<div className="notice">
      Question Bank content is independent from administrator-authored Practice Path stages and Mock Tests. This prototype includes {allBank().length} original demonstration questions.
    </div>} />;
}

export function resetFilters() {
  ui.bank = {
    subject: "all",
    topic: "all",
    difficulty: "all",
    status: "all",
    search: "",
  };
  render();
}

export function openBank(id) {
  let qs = filteredBank(),
    i = qs.findIndex((q) => q.id === id);
  if (i < 0) return;
  startPractice(qs, "Question Bank", "bank", "bank", null, i, true);
}

export function generatePractice() {
  let qs = filteredBank();
  if (!qs.length) return;
  showModal(
    <>
      <h2>{"Generate practice"}</h2>
      <p className={"muted"} style={{ marginBottom: "16px" }}>
        {"Choose a session length from your current filters."}
      </p>
      <form
        onSubmit={(event: any) => {
          event.preventDefault();
          startGenerated(
            +(
              event.currentTarget.elements.namedItem(
                "count",
              ) as HTMLInputElement
            ).value,
          );
        }}
      >
        <div className={"field"}>
          <label>{"Questions"}</label>
          <input
            name={"count"}
            type={"number"}
            min={"1"}
            max={qs.length}
            defaultValue={Math.min(10, qs.length)}
            required={true}
          />
        </div>
        <div className={"row between"} style={{ marginTop: "20px" }}>
          {btn(
            "Cancel",
            (event: any) => {
              closeModal();
            },
            "outline",
            { type: "button" },
          )}
          {btn(
            "Start practice",
            (event: any) => {
              void 0;
            },
            "primary",
            { type: "submit" },
          )}
        </div>
      </form>
    </>,
  );
}

export function startGenerated(n) {
  closeModal();
  let qs = filteredBank();
  let ordered = [...qs].sort(
    (a, b) =>
      (status(a.id) === "bad" ? 0 : status(a.id) === "unsolved" ? 1 : 2) -
      (status(b.id) === "bad" ? 0 : status(b.id) === "unsolved" ? 1 : 2),
  );
  startPractice(
    ordered.slice(0, Math.max(1, Math.min(n, qs.length))),
    "Custom practice",
    "bank",
    "generated",
  );
}
