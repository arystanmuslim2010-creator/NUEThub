import type { Question, MockPaper, Stage, Word } from "../domain/types";
import {
  subjects,
  short,
  mk,
  math,
  gen,
  bankSeed,
  stages,
  mockSeed,
  wordsSeed,
} from "../data/demo";
import {
  allBank,
  bankNo,
  nextBankNo,
  allStages,
  allMocks,
  allWords,
  unique,
  rate,
} from "../domain/selectors";
import { adminGo } from "../app/navigation";
import { Vocabulary } from "./vocabulary";
import { downloadJSON, exportProgress, resetDemo } from "../services/demoActions";
import {
  safe,
  keyed,
  tag,
  btn,
  metric,
  header,
  icon,
  FormSelect,
} from "../components/ui";
import {
  store,
  ui,
  save,
  render,
  showModal,
  closeModal,
  toast,
} from "../app/store";

export function AdminPage() {
  let tabs = {
    overview: ["Overview", "Manage your NUET preparation content."],
    bank: [
      "Question Bank",
      "Independent bank questions · create, publish, and archive content.",
    ],
    path: [
      "Practice Path",
      "Manage structured stages and stage-owned questions.",
    ],
    mocks: ["Mock Tests", "Create independent timed exam sections."],
    vocab: ["Vocabulary", "Manage flashcards and context exercises."],
    students: ["Students", "Local demo learner progress."],
    archive: ["Archive", "Restore content previously withdrawn."],
    settings: ["Settings", "Prototype configuration."],
  };
  let t = tabs[ui.adminTab];
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Administration workspace",
          t[0],
          t[1],
          tag("Local admin preview", "blue"),
        )}
        {{
          overview: adminOverview,
          bank: adminBank,
          path: adminPath,
          mocks: adminMocks,
          vocab: adminVocab,
          students: adminStudents,
          archive: adminArchive,
          settings: adminSettings,
        }[ui.adminTab]()}
      </div>
    </>
  );
}

export function adminOverview() {
  return (
    <>
      <div className={"grid4"}>
        {metric("Bank questions", allBank().length, "Independent content")}
        {metric("Practice stages", allStages().length, "Across 3 subjects")}
        {metric("Mock tests", allMocks().length, "Separate content")}
        {metric("Vocabulary words", allWords().length, "Flashcards & practice")}
      </div>
      <div className={"section"}>
        <div className={"grid2"}>
          {keyed(
            [
              [
                "bank",
                "Question Bank",
                "Import or create independent questions.",
              ],
              [
                "path",
                "Practice Path",
                "Create a structured milestone and its questions.",
              ],
              ["mocks", "Mock Tests", "Create and publish simulations."],
              ["vocab", "Vocabulary", "Add words and contextual exercises."],
            ].map(([id, t, d]) => (
              <>
                <div className={"card row between"}>
                  <div>
                    <h3>{t}</h3>
                    <p className={"muted small"}>{d}</p>
                  </div>
                  {btn(
                    "Manage",
                    (event: any) => {
                      adminGo(id);
                    },
                    "outline smallbtn",
                    {},
                  )}
                </div>
              </>
            )),
          )}
        </div>
      </div>
    </>
  );
}

export function adminBank() {
  let qs = allBank().filter(
    (q) =>
      !ui.adminSearch ||
      (q.prompt + " " + q.topic + " " + q.id)
        .toLowerCase()
        .includes(ui.adminSearch.toLowerCase()),
  );
  return (
    <>
      <div className={"card"}>
        <div className={"row between wraprow"}>
          <form
            className={"row flex1"}
            onSubmit={(event: any) => {
              event.preventDefault();
              ui.adminSearch = (
                event.currentTarget.elements.namedItem("q") as HTMLInputElement
              ).value;
              render();
            }}
          >
            <div className={"field flex1"}>
              <input
                name={"q"}
                defaultValue={safe(ui.adminSearch)}
                placeholder={"Find by ID, topic or question"}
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
          <div className={"row wraprow"}>
            {btn(
              "Import JSON",
              (event: any) => {
                importBank();
              },
              "outline smallbtn",
              {},
            )}
            {btn(
              <>
                {"New question "}
                {icon("plus", 14)}
              </>,
              (event: any) => {
                questionModal();
              },
              "primary",
              {},
            )}
          </div>
        </div>
        <div className={"line"}></div>
        <div className={"tablewrap"}>
          <table>
            <thead>
              <tr>
                <th>{"ID"}</th>
                <th>{"Question"}</th>
                <th>{"Subject / topic"}</th>
                <th>{"Status"}</th>
                <th>{"Actions"}</th>
              </tr>
            </thead>
            <tbody>
              {keyed(
                qs.map((q) => (
                  <>
                    <tr>
                      <td className={"small muted"}>{safe(q.id)}</td>
                      <td style={{ minWidth: "180px" }}>
                        <b>{safe(q.prompt)}</b>
                        <br />
                        <span className={"small muted"}>
                          {safe(q.difficulty)}
                        </span>
                      </td>
                      <td>
                        {short[q.subject]}
                        <br />
                        <span className={"small muted"}>{safe(q.topic)}</span>
                      </td>
                      <td>
                        {tag(
                          q.published ? "Published" : "Draft",
                          q.published ? "good" : "warn",
                        )}
                      </td>
                      <td>
                        <div className={"row wraprow"}>
                          {btn(
                            "Edit",
                            (event: any) => {
                              questionModal(q.id);
                            },
                            "outline smallbtn",
                            {},
                          )}
                          {btn(
                            "Archive",
                            (event: any) => {
                              archiveItem(q.id);
                            },
                            "danger smallbtn",
                            {},
                          )}
                        </div>
                      </td>
                    </tr>
                  </>
                )),
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className={"section"}>
        <div className={"notice"}>
          {
            "Question Bank questions are not automatically copied into fixed stages or mock papers."
          }
        </div>
      </div>
    </>
  );
}

export function findBank(id) {
  return allBank().find((q) => q.id === id);
}

export function questionFields(q) {
  return (
    <>
      <div className={"grid2"}>
        <div className={"field"}>
          <label>{"Subject"}</label>
          <FormSelect name={"subject"}>
            {keyed(
              subjects.map((s, i) => (
                <>
                  <option
                    value={i}
                    {...(q?.subject === i ? { selected: true } : {})}
                  >
                    {s}
                  </option>
                </>
              )),
            )}
          </FormSelect>
        </div>
        <div className={"field"}>
          <label>{"Difficulty"}</label>
          <FormSelect name={"difficulty"}>
            {keyed(
              ["Easy", "Medium", "Hard"].map((x) => (
                <>
                  <option {...(q?.difficulty === x ? { selected: true } : {})}>
                    {x}
                  </option>
                </>
              )),
            )}
          </FormSelect>
        </div>
      </div>
      <div className={"field"}>
        <label>{"Topic"}</label>
        <input
          name={"topic"}
          required={true}
          defaultValue={safe(q?.topic || "Algebra")}
        />
      </div>
      <div className={"field"}>
        <label>{"Prompt"}</label>
        <textarea
          name={"prompt"}
          required={true}
          defaultValue={safe(q?.prompt || "")}
        ></textarea>
      </div>
      <div className={"grid2"}>
        {keyed(
          Array.from({ length: 5 }, (_, i) => (
            <>
              <div className={"field"}>
                <label>
                  {"Option "}
                  {String.fromCharCode(65 + i)}
                </label>
                <input
                  name={"o" + i}
                  required={true}
                  defaultValue={safe(q?.options[i] || "")}
                />
              </div>
            </>
          )),
        )}
      </div>
      <div className={"field"}>
        <label>{"Correct option"}</label>
        <FormSelect name={"answer"}>
          {keyed(
            Array.from({ length: 5 }, (_, i) => (
              <>
                <option
                  value={i}
                  {...(q?.answer === i ? { selected: true } : {})}
                >
                  {String.fromCharCode(65 + i)}
                </option>
              </>
            )),
          )}
        </FormSelect>
      </div>
      <div className={"field"}>
        <label>{"Explanation"}</label>
        <textarea
          name={"explanation"}
          required={true}
          defaultValue={safe(q?.explanation || "")}
        ></textarea>
      </div>
    </>
  );
}

export function questionModal(id?: string) {
  let q = id ? findBank(id) : null;
  showModal(
    <>
      <h2>
        {q ? "Edit" : "Create"}
        {" question"}
      </h2>
      <form
        className={"stack"}
        onSubmit={(event: any) => {
          saveQuestion(event, event.currentTarget, id || "");
        }}
      >
        {questionFields(q)}
        <div className={"row between"}>
          {btn(
            "Save draft",
            (event: any) => {
              void 0;
            },
            "outline",
            { type: "submit", name: "publish", value: "0" },
          )}
          {btn(
            "Save and publish",
            (event: any) => {
              void 0;
            },
            "primary",
            { type: "submit", name: "publish", value: "1" },
          )}
        </div>
      </form>
    </>,
  );
}

export function readQuestion(f, id, published) {
  let options = Array.from({ length: 5 }, (_, i) =>
    String(f.get("o" + i)).trim(),
  );
  if (new Set(options).size !== 5 || options.some((x) => !x))
    throw Error("Provide five distinct options.");
  let q = mk(
    id,
    +f.get("subject"),
    String(f.get("topic")).trim(),
    String(f.get("difficulty")),
    String(f.get("prompt")).trim(),
    options,
    +f.get("answer"),
    String(f.get("explanation")).trim(),
  );
  q.published = published;
  return q;
}

export function saveQuestion(e, form, id) {
  e.preventDefault();
  try {
    let q = readQuestion(
      new FormData(form),
      id || "U" + Date.now(),
      (e.nativeEvent?.submitter as HTMLButtonElement | undefined)?.value ===
        "1",
    );
    q.number = id ? bankNo(findBank(id)) : nextBankNo();
    store.db.custom = store.db.custom.filter((x) => x.id !== q.id).concat(q);
    save();
    closeModal();
    render();
    toast(q.published ? "Published to Question Bank." : "Draft saved.");
  } catch (err) {
    toast(err.message);
  }
}

export function importBank() {
  showModal(
    <>
      <h2>{"Import questions"}</h2>
      <p className={"small muted"}>
        {
          "Import JSON question records with subject (0–2), topic, difficulty, prompt, five options, answer (0–4), and explanation. Imported questions remain drafts."
        }
      </p>
      <div className={"field"} style={{ marginTop: "15px" }}>
        <input
          type={"file"}
          id={"importFile"}
          accept={".json,application/json"}
        />
      </div>
      <div className={"row between"} style={{ marginTop: "18px" }}>
        {btn(
          "Download example",
          (event: any) => {
            downloadJSON([bankSeed[0]], "question-template.json");
          },
          "outline",
          {},
        )}
        {btn(
          "Import drafts",
          (event: any) => {
            doImport();
          },
          "primary",
          {},
        )}
      </div>
    </>,
  );
}

export async function doImport() {
  try {
    let file = (document.getElementById("importFile") as HTMLInputElement)
      ?.files?.[0];
    if (!file) throw Error("Select a JSON file first.");
    let data = JSON.parse(await file.text());
    if (!Array.isArray(data) || !data.length)
      throw Error("Expected a non-empty array.");
    let out = data.map((q, i) => {
      if (
        !Number.isInteger(q.subject) ||
        q.subject < 0 ||
        q.subject > 2 ||
        !q.topic ||
        !q.prompt ||
        !q.explanation ||
        !Array.isArray(q.options) ||
        q.options.length !== 5 ||
        new Set(q.options).size !== 5 ||
        !Number.isInteger(q.answer) ||
        q.answer < 0 ||
        q.answer > 4
      )
        throw Error("Invalid question " + (i + 1));
      return {
        ...q,
        id: "I" + Date.now() + "-" + i,
        number: nextBankNo() + i,
        published: false,
      };
    });
    store.db.custom.push(...out);
    save();
    closeModal();
    render();
    toast(out.length + " drafts imported.");
  } catch (err) {
    toast(err.message);
  }
}

export function archiveItem(id) {
  if (confirm("Archive this item? Existing history will be retained.")) {
    if (!store.db.archived.includes(id)) store.db.archived.push(id);
    save();
    render();
    toast("Archived.");
  }
}

export function restoreItem(id) {
  store.db.archived = store.db.archived.filter((x) => x !== id);
  save();
  render();
  toast("Restored.");
}

export function adminPath() {
  return (
    <>
      <div className={"card"}>
        <div className={"row between"}>
          <h3>{"Structured stages"}</h3>
          {btn(
            <>
              {"New stage "}
              {icon("plus", 14)}
            </>,
            (event: any) => {
              stageModal();
            },
            "primary",
            {},
          )}
        </div>
        <div className={"line"}></div>
        <div className={"tablewrap"}>
          <table>
            <thead>
              <tr>
                <th>{"Stage"}</th>
                <th>{"Subject"}</th>
                <th>{"Questions"}</th>
                <th>{"Actions"}</th>
              </tr>
            </thead>
            <tbody>
              {keyed(
                allStages().map((s) => (
                  <>
                    <tr>
                      <td>
                        <b>{safe(s.title)}</b>
                        <br />
                        <span className={"small muted"}>{safe(s.desc)}</span>
                      </td>
                      <td>{subjects[s.subject]}</td>
                      <td>{s.questions.length}</td>
                      <td>
                        <div className={"row wraprow"}>
                          {btn(
                            "Manage questions",
                            (event: any) => {
                              stageEditor(s.id);
                            },
                            "outline smallbtn",
                            {},
                          )}
                          {btn(
                            "Archive",
                            (event: any) => {
                              archiveItem(s.id);
                            },
                            "danger smallbtn",
                            {},
                          )}
                        </div>
                      </td>
                    </tr>
                  </>
                )),
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function stageModal() {
  showModal(
    <>
      <h2>{"Create structured stage"}</h2>
      <form
        className={"stack"}
        onSubmit={(event: any) => {
          event.preventDefault();
          createStage(event.currentTarget);
        }}
      >
        <div className={"field"}>
          <label>{"Subject"}</label>
          <FormSelect name={"subject"}>
            {keyed(
              subjects.map((s, i) => (
                <>
                  <option value={i}>{s}</option>
                </>
              )),
            )}
          </FormSelect>
        </div>
        <div className={"field"}>
          <label>{"Stage title"}</label>
          <input name={"title"} required={true} />
        </div>
        <div className={"field"}>
          <label>{"Short description"}</label>
          <input name={"desc"} required={true} />
        </div>
        <div className={"notice"}>
          {
            "Create the stage and add its own questions in the next step. Empty stages remain unavailable to students."
          }
        </div>
        {btn(
          "Create stage",
          (event: any) => {
            void 0;
          },
          "primary",
          { type: "submit" },
        )}
      </form>
    </>,
  );
}

export function createStage(form) {
  let f = new FormData(form),
    id = "S" + Date.now();
  store.db.customStages.push({
    id,
    subject: +f.get("subject"),
    title: String(f.get("title")),
    desc: String(f.get("desc")),
    questions: [],
  });
  save();
  closeModal();
  render();
  stageEditor(id);
}

export function stageEditor(id) {
  let s = allStages().find((x) => x.id === id);
  if (!s) return;
  showModal(
    <>
      <h2>{safe(s.title)}</h2>
      <p className={"muted small"}>
        {"Stage-owned content · "}
        {s.questions.length}
        {" questions"}
      </p>
      <div className={"line"}></div>
      {keyed(
        s.questions.map((q) => (
          <>
            <div style={{ margin: "12px 0" }}>
              <b>{safe(q.prompt)}</b>
              <p className={"small muted"}>{safe(q.options[q.answer])}</p>
            </div>
          </>
        )),
      )}
      <div className={"line"}></div>
      {btn(
        "Add owned question",
        (event: any) => {
          ownedQuestionModal(id);
        },
        "primary",
        {},
      )}
    </>,
  );
}

export function ownedQuestionModal(id) {
  let s = allStages().find((x) => x.id === id);
  showModal(
    <>
      <h2>{"New stage question"}</h2>
      <form
        className={"stack"}
        onSubmit={(event: any) => {
          saveOwnedQuestion(event, event.currentTarget, id);
        }}
      >
        {questionFields({
          subject: s.subject,
          topic: s.topic || s.title,
          options: [],
          answer: 0,
        })}
        {btn(
          "Add to stage",
          (event: any) => {
            void 0;
          },
          "primary",
          { type: "submit" },
        )}
      </form>
    </>,
  );
}

export function saveOwnedQuestion(e, form, id) {
  e.preventDefault();
  try {
    let s = allStages().find((x) => x.id === id),
      q = readQuestion(new FormData(form), "OWN" + Date.now(), true);
    q.subject = s.subject;
    if (
      stages.some((x) => x.id === id) &&
      !store.db.customStages.some((x) => x.id === id)
    ) {
      let copy = structuredClone(s);
      store.db.customStages = store.db.customStages
        .filter((x) => x.id !== id)
        .concat(copy);
      s = copy;
    }
    let target = store.db.customStages.find((x) => x.id === id);
    target.questions.push(q);
    save();
    closeModal();
    render();
    stageEditor(id);
    toast("Added to stage only.");
  } catch (err) {
    toast(err.message);
  }
}

export function adminMocks() {
  return (
    <>
      <div className={"card"}>
        <div className={"row between"}>
          <h3>{"Mock tests"}</h3>
          {btn(
            <>
              {"New mock "}
              {icon("plus", 14)}
            </>,
            (event: any) => {
              mockAdminModal();
            },
            "primary",
            {},
          )}
        </div>
        <div className={"line"}></div>
        <div className={"tablewrap"}>
          <table>
            <thead>
              <tr>
                <th>{"Exam"}</th>
                <th>{"Sections"}</th>
                <th>{"Questions"}</th>
                <th>{"Status"}</th>
                <th>{"Actions"}</th>
              </tr>
            </thead>
            <tbody>
              {keyed(
                allMocks().map((m) => (
                  <>
                    <tr>
                      <td>
                        <b>{safe(m.title)}</b>
                      </td>
                      <td>{m.sections.length}</td>
                      <td>
                        {m.sections.reduce((n, s) => n + s.questions.length, 0)}
                      </td>
                      <td>
                        {tag(
                          m.published ? "Published" : "Draft",
                          m.published ? "good" : "warn",
                        )}
                      </td>
                      <td>
                        <div className={"row wraprow"}>
                          {btn(
                            "Inspect",
                            (event: any) => {
                              inspectMock(m.id);
                            },
                            "outline smallbtn",
                            {},
                          )}
                          {store.db.customMocks.some((x) => x.id === m.id)
                            ? btn(
                                m.published ? "Unpublish" : "Publish",
                                (event: any) => {
                                  publishMock(m.id);
                                },
                                "primary smallbtn",
                                {},
                              )
                            : ""}
                          {btn(
                            "Archive",
                            (event: any) => {
                              archiveItem(m.id);
                            },
                            "danger smallbtn",
                            {},
                          )}
                        </div>
                      </td>
                    </tr>
                  </>
                )),
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function mockAdminModal() {
  showModal(
    <>
      <h2>{"Create mock draft"}</h2>
      <form
        className={"stack"}
        onSubmit={(event: any) => {
          event.preventDefault();
          createMockDraft(event.currentTarget);
        }}
      >
        <div className={"field"}>
          <label>{"Title"}</label>
          <input name={"title"} required={true} />
        </div>
        <div className={"field"}>
          <label>{"Type"}</label>
          <FormSelect name={"kind"}>
            <option value={"full"}>{"Full simulation · 60 questions"}</option>
            <option value={"math"}>{"Mathematics · 30 questions"}</option>
            <option value={"thinking"}>{"CT & PS · 30 questions"}</option>
          </FormSelect>
        </div>
        <div className={"notice"}>
          {
            "For prototype demonstration, this creates a draft from the built-in original question generator. Production will support authoring and manually ordering reserved questions."
          }
        </div>
        {btn(
          "Create draft",
          (event: any) => {
            void 0;
          },
          "primary",
          { type: "submit" },
        )}
      </form>
    </>,
  );
}

export function createMockDraft(form) {
  let f = new FormData(form),
    kind = String(f.get("kind")),
    id = "DM" + Date.now(),
    offset = store.db.customMocks.length * 31 + 205;
  let sections = [];
  if (kind !== "thinking")
    sections.push({
      title: "Mathematics",
      duration: 3600,
      questions: Array.from({ length: 30 }, (_, i) =>
        math(i + offset, id + "A" + i),
      ),
    });
  if (kind !== "math")
    sections.push({
      title: "Critical Thinking & Problem Solving",
      duration: 3600,
      questions: Array.from({ length: 30 }, (_, i) =>
        gen[(i % 2) + 1](i + offset, id + "B" + i),
      ),
    });
  store.db.customMocks.push({
    id,
    title: String(f.get("title")),
    kind,
    sections,
    published: false,
  });
  save();
  closeModal();
  render();
  toast("Mock draft created.");
}

export function publishMock(id) {
  let m = store.db.customMocks.find((x) => x.id === id);
  if (m) {
    m.published = !m.published;
    save();
    render();
    toast(m.published ? "Mock published." : "Mock unpublished.");
  }
}

export function inspectMock(id) {
  let m = allMocks().find((x) => x.id === id);
  if (m)
    showModal(
      <>
        <h2>{safe(m.title)}</h2>
        {keyed(
          m.sections.map((s) => (
            <>
              <h3 style={{ margin: "15px 0" }}>
                {safe(s.title)}
                {" · "}
                {s.questions.length}
                {" questions"}
              </h3>
              {keyed(
                s.questions.map((q, i) => (
                  <>
                    <details
                      style={{
                        padding: "12px 0",
                        borderBottom: "1px solid var(--line)",
                      }}
                    >
                      <summary>
                        {i + 1}
                        {". "}
                        {safe(q.prompt)}
                      </summary>
                      <p className={"small green"}>
                        {"Correct: "}
                        {safe(q.options[q.answer])}
                      </p>
                      <p className={"small muted"}>{safe(q.explanation)}</p>
                    </details>
                  </>
                )),
              )}
            </>
          )),
        )}
      </>,
    );
}

export function adminVocab() {
  return (
    <>
      <div className={"card"}>
        <div className={"row between"}>
          <h3>{"Word library"}</h3>
          {btn(
            <>
              {"Add word "}
              {icon("plus", 14)}
            </>,
            (event: any) => {
              wordModal();
            },
            "primary",
            {},
          )}
        </div>
        <div className={"line"}></div>
        <div className={"tablewrap"}>
          <table>
            <thead>
              <tr>
                <th>{"Word"}</th>
                <th>{"Translation"}</th>
                <th>{"Context"}</th>
                <th>{"Status"}</th>
                <th>{"Actions"}</th>
              </tr>
            </thead>
            <tbody>
              {keyed(
                allWords().map((w) => (
                  <>
                    <tr>
                      <td>
                        <b>{safe(w.word)}</b>
                      </td>
                      <td>{safe(w.translation)}</td>
                      <td>{safe(w.sentence)}</td>
                      <td>
                        {tag(
                          w.published ? "Published" : "Draft",
                          w.published ? "good" : "warn",
                        )}
                      </td>
                      <td>
                        <div className={"row wraprow"}>
                          {btn(
                            "Edit",
                            (event: any) => {
                              wordModal(w.id);
                            },
                            "outline smallbtn",
                            {},
                          )}
                          {btn(
                            "Archive",
                            (event: any) => {
                              archiveItem(w.id);
                            },
                            "danger smallbtn",
                            {},
                          )}
                        </div>
                      </td>
                    </tr>
                  </>
                )),
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function wordModal(id?: string) {
  let w = id ? allWords().find((x) => x.id === id) : null;
  showModal(
    <>
      <h2>
        {w ? "Edit" : "New"}
        {" vocabulary word"}
      </h2>
      <form
        className={"stack"}
        onSubmit={(event: any) => {
          saveWord(event, event.currentTarget, id || "");
        }}
      >
        {keyed(
          [
            ["word", "Word"],
            ["translation", "Translation"],
            ["definition", "Definition"],
            ["sentence", "Sentence (include ___)"],
          ].map(([k, l]) => (
            <>
              <div className={"field"}>
                <label>{l}</label>
                <input
                  name={k}
                  required={true}
                  defaultValue={safe(w?.[k] || "")}
                />
              </div>
            </>
          )),
        )}
        <div className={"field"}>
          <label>{"Four options, separated by | (include the word)"}</label>
          <input
            name={"options"}
            required={true}
            defaultValue={safe(w?.options.join("|") || "")}
          />
        </div>
        <div className={"row between"}>
          {btn(
            "Save draft",
            (event: any) => {
              void 0;
            },
            "outline",
            { type: "submit", value: "0" },
          )}
          {btn(
            "Publish",
            (event: any) => {
              void 0;
            },
            "primary",
            { type: "submit", value: "1" },
          )}
        </div>
      </form>
    </>,
  );
}

export function saveWord(e, form, id) {
  e.preventDefault();
  let f = new FormData(form),
    word = String(f.get("word")).trim(),
    options = String(f.get("options"))
      .split("|")
      .map((x) => x.trim()),
    sentence = String(f.get("sentence"));
  if (
    options.length !== 4 ||
    new Set(options.map((x) => x.toLowerCase())).size !== 4 ||
    !options.some((x) => x.toLowerCase() === word.toLowerCase()) ||
    !sentence.includes("___")
  )
    return toast(
      "Use four distinct choices, the correct word, and a blank (___).",
    );
  let w = {
    id: id || "VW" + Date.now(),
    word,
    translation: String(f.get("translation")),
    definition: String(f.get("definition")),
    sentence,
    answer: word,
    options,
    published:
      (e.nativeEvent?.submitter as HTMLButtonElement | undefined)?.value ===
      "1",
  };
  store.db.customWords = store.db.customWords
    .filter((x) => x.id !== w.id)
    .concat(w);
  save();
  closeModal();
  render();
  toast(w.published ? "Word published." : "Draft saved.");
}

export function adminStudents() {
  return (
    <>
      <div className={"card"}>
        <div className={"row between"}>
          <div className={"row"}>
            <div className={"iconbox"}>{icon("book")}</div>
            <div>
              <h3>{safe(store.db.profile.name)}</h3>
              <p className={"small muted"}>{"Demo student · local profile"}</p>
            </div>
          </div>
          {tag("Student")}
        </div>
        <div className={"line"}></div>
        <div className={"grid3"}>
          {metric("Unique attempts", unique())}
          {metric("Accuracy", rate() === null ? "—" : rate() + "%")}
          {metric("Mocks completed", store.db.mocks.length)}
        </div>
        <div className={"line"}></div>
        {btn(
          "Export learner data",
          (event: any) => {
            exportProgress();
          },
          "outline",
          {},
        )}
      </div>
    </>
  );
}

export function adminArchive() {
  let objects: (Question | Stage | MockPaper | Word)[] = [
    ...bankSeed,
    ...store.db.custom,
    ...stages,
    ...store.db.customStages,
    ...mockSeed,
    ...store.db.customMocks,
    ...wordsSeed,
    ...store.db.customWords,
  ];
  return (
    <>
      <div className={"card"}>
        {store.db.archived.length ? (
          keyed(
            store.db.archived.map((id) => {
              let q = objects.find((x) => x.id === id);
              return (
                <>
                  <div
                    className={"row between"}
                    style={{
                      padding: "13px 0",
                      borderBottom: "1px solid var(--line)",
                    }}
                  >
                    <div className={"flex1"}>
                      <b>
                        {safe(
                          (q &&
                            ("prompt" in q
                              ? q.prompt
                              : "title" in q
                                ? q.title
                                : q.word)) ||
                            id,
                        )}
                      </b>
                      <p className={"small muted"}>{safe(id)}</p>
                    </div>
                    {btn(
                      "Restore",
                      (event: any) => {
                        restoreItem(id);
                      },
                      "outline smallbtn",
                      {},
                    )}
                  </div>
                </>
              );
            }),
          )
        ) : (
          <>
            <div className={"empty"}>{"No archived items."}</div>
          </>
        )}
      </div>
    </>
  );
}

export function adminSettings() {
  return (
    <>
      <div className={"card"}>
        <h2>{"Prototype settings"}</h2>
        <p className={"muted"} style={{ margin: "12px 0 17px" }}>
          {
            "This administrative view is accessible for design review. Real permissions, publication transactions, content snapshots and server grading will use AXIOM’s Supabase foundation."
          }
        </p>
        <div className={"row wraprow"}>
          {btn(
            "Export local state",
            (event: any) => {
              downloadJSON(store.db, "nuet-prototype-state.json");
            },
            "outline",
            {},
          )}
          {btn(
            "Reset demo",
            (event: any) => {
              resetDemo();
            },
            "danger",
            {},
          )}
        </div>
      </div>
    </>
  );
}
