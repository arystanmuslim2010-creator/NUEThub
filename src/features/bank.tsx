import { subjects, topicLists, stages } from "../data/demo";
import { allBank, bankNo, status } from "../domain/selectors";
import { startPractice, bookmark } from "./practice";
import {
  safe,
  keyed,
  tag,
  btn,
  header,
  icon,
  FormSelect,
} from "../components/ui";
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

export function selectField(label, field, values, selected) {
  return (
    <>
      <div className={"field"}>
        <label>{label}</label>
        <FormSelect
          onChange={(event: any) => {
            filterBank(field, event.currentTarget.value);
          }}
        >
          {keyed(
            values.map(([v, l]) => (
              <>
                <option
                  value={safe(v)}
                  {...(String(v) === String(selected)
                    ? { selected: true }
                    : {})}
                >
                  {safe(l)}
                </option>
              </>
            )),
          )}
        </FormSelect>
      </div>
    </>
  );
}

export function filterBank(k, v) {
  ui.bank[k] = v;
  if (k === "subject") ui.bank.topic = "all";
  render();
}

export function QuestionBank() {
  let qs = filteredBank(),
    topics =
      ui.bank.subject === "all"
        ? [...new Set(topicLists.flat())]
        : topicLists[Number(ui.bank.subject)];
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Focused practice",
          "Question Bank",
          "Filter questions by subject, skills and your personal progress.",
        )}
        <div className={"card"}>
          <div className={"filter-grid"}>
            {selectField(
              "Subject",
              "subject",
              [["all", "All subjects"], ...subjects.map((s, i) => [i, s])],
              ui.bank.subject,
            )}
            {selectField(
              "Topic",
              "topic",
              [["all", "All topics"], ...topics.map((t) => [t, t])],
              ui.bank.topic,
            )}
            {selectField(
              "Difficulty",
              "difficulty",
              [
                ["all", "All levels"],
                ...["Easy", "Medium", "Hard"].map((x) => [x, x]),
              ],
              ui.bank.difficulty,
            )}
            {selectField(
              "Status",
              "status",
              [
                ["all", "All statuses"],
                ["unsolved", "Unsolved"],
                ["good", "Correct first try"],
                ["bad", "Incorrect"],
                ["mixed", "Correct after retry"],
                ["bookmarked", "Bookmarked"],
              ],
              ui.bank.status,
            )}
          </div>
          <div className={"row wraprow between"} style={{ marginTop: "16px" }}>
            <form
              onSubmit={(event: any) => {
                event.preventDefault();
                filterBank(
                  "search",
                  (
                    event.currentTarget.elements.namedItem(
                      "q",
                    ) as HTMLInputElement
                  ).value,
                );
              }}
              className={"row"}
              style={{ flex: "1", maxWidth: "410px" }}
            >
              <div className={"field flex1"}>
                <input
                  name={"q"}
                  placeholder={"Find question by ID or text"}
                  key={ui.bank.search}
                  defaultValue={safe(ui.bank.search)}
                />
              </div>
              {btn(
                "Find",
                (event: any) => {
                  void 0;
                },
                "outline smallbtn",
                { type: "submit" },
              )}
            </form>
            <button
              className={"textbtn"}
              onClick={(event: any) => {
                resetFilters();
              }}
            >
              {"Reset filters"}
            </button>
          </div>
        </div>
        <div className={"section"}>
          <div className={"sectionhead"}>
            <div>
              <h2>
                {qs.length}
                {" questions"}
              </h2>
              <p className={"muted small"}>
                {"Select a number to solve directly, or generate a session."}
              </p>
            </div>
            {btn(
              <>
                {"Generate practice "}
                {icon("arrow", 14)}
              </>,
              (event: any) => {
                generatePractice();
              },
              "primary",
              qs.length ? {} : { disabled: true },
            )}
          </div>
          <div className={"card"}>
            <div className={"chips"} style={{ marginBottom: "19px" }}>
              {tag("Unsolved")}
              {tag("Correct", "good")}
              {tag("Incorrect", "bad")}
              {tag("Correct after retry", "warn")}
              {tag(
                <>
                  {icon("bookmark", 12)}
                  {" Bookmarked"}
                </>,
              )}
            </div>
            {qs.length ? (
              <>
                <div className={"qlist"}>
                  {keyed(
                    qs.map((q) => (
                      <>
                        <button
                          className={
                            "qnum " +
                            status(q.id) +
                            " " +
                            (store.db.bookmarks.includes(q.id) ? "flagged" : "")
                          }
                          title={safe(
                            "#" +
                              bankNo(q) +
                              " · " +
                              q.id +
                              " · " +
                              subjects[q.subject] +
                              " · " +
                              q.topic,
                          )}
                          onClick={(event: any) => {
                            openBank(q.id);
                          }}
                        >
                          {bankNo(q)}
                        </button>
                      </>
                    )),
                  )}
                </div>
              </>
            ) : (
              <>
                <div className={"empty"}>
                  {"No questions match these filters."}
                </div>
              </>
            )}
          </div>
        </div>
        <div className={"section"}>
          <div className={"notice"}>
            {
              "Question Bank content is independent from administrator-authored Practice Path stages and Mock Tests. This prototype includes "
            }
            {allBank().length}
            {" original demonstration questions."}
          </div>
        </div>
      </div>
    </>
  );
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
