import { useRef, useState } from "react";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { QuestionContent } from "../components/QuestionContent";
import { btn } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { readSafeBlocks, staffQuestionAssetUrl, uploadQuestionAsset, type SafeBlock } from "../services/supabase/content";
import { QuestionProvenance } from "./QuestionProvenance";
import { questionProvenance } from "../services/questionProvenance";
import type { EditorialDraft, getEditorialTaxonomy } from "../services/supabase/editorial";
import type { Json } from "../services/supabase/database";

type Taxonomy = Awaited<ReturnType<typeof getEditorialTaxonomy>>;
type BlockInput = { rich: boolean; value: string };
const plain = (value = ""): BlockInput => ({ rich: false, value });
const encode = (blocks: SafeBlock[]): BlockInput => blocks.length === 0 ? plain() :
  blocks.length === 1 && blocks[0].type === "text" ? plain(blocks[0].data) :
    { rich: true, value: JSON.stringify(blocks, null, 2) };

function decode(input: BlockInput, label: string, optional = false): SafeBlock[] {
  try {
    if (!input.rich) {
      const value = input.value.trim();
      return readSafeBlocks(value ? [{ type: "text", data: value }] : [], optional);
    }
    return readSafeBlocks(JSON.parse(input.value) as Json, optional);
  } catch {
    throw new Error(label + " needs text or a valid list of content blocks.");
  }
}

function BlockField({ label, input, onChange, compact = false }: {
  label: string; input: BlockInput; onChange: (next: BlockInput) => void; compact?: boolean;
}) {
  const properties = { "aria-label": label, value: input.value, maxLength: input.rich ? 32000 : 5000,
    onChange: (event: { currentTarget: { value: string } }) => onChange({ ...input, value: event.currentTarget.value }) };
  return (
    <div className="field">
      <label>{label}</label>
      {compact && !input.rich ? <input {...properties} /> : <textarea {...properties} rows={input.rich ? 5 : 3} />}
      <label className="row small muted">
        <input type="checkbox" style={{ width: "auto" }} checked={input.rich} onChange={(event) => {
          const rich = event.currentTarget.checked;
          try { onChange(rich ? { rich, value: JSON.stringify(decode(input, label, true), null, 2) } :
            plain(decode(input, label, true).filter((block) => block.type === "text").map((block) => block.data).join("\n"))); }
          catch { onChange({ rich, value: input.value }); }
        }} /> Rich blocks
      </label>
    </div>
  );
}

export function QuestionDraftEditor({ taxonomy, saved, snapshotId, busy, error, onSave, onClose, fixedSubject, topicRequired = true }: {
  taxonomy: Taxonomy; saved?: EditorialDraft; snapshotId?: string;
  busy: boolean; error?: string;
  fixedSubject?: string; topicRequired?: boolean;
  onSave: (draft: EditorialDraft, request: string) => void;
  onClose: () => void;
}) {
  const subjects = taxonomy.subjects.filter((subject) => subject.active && (!fixedSubject || subject.id === fixedSubject));
  const [subject, setSubject] = useState(saved?.subject_id ?? fixedSubject ?? subjects[0]?.id ?? "");
  const [topic, setTopic] = useState(saved?.topic_id ?? "");
  const [prompt, setPrompt] = useState(saved ? encode(saved.prompt_blocks) : plain());
  const [explanation, setExplanation] = useState(saved ? encode(saved.explanation_blocks) : plain());
  const [options, setOptions] = useState(() => saved?.option_blocks.map((option) => ({
    id: option.id, input: encode(option.blocks),
  })) ?? Array.from({ length: 5 }, () => ({ id: crypto.randomUUID(), input: plain() })));
  const [correct, setCorrect] = useState(saved?.correct_option_id ?? options[0].id);
  const [changed, setChanged] = useState(false);
  const [localError, setLocalError] = useState("");
  const [preview, setPreview] = useState<SafeBlock[]>(null);
  const [uploading, setUploading] = useState(false);
  const request = useRef<{ key: string; id: string }>(null);
  const uploadRequest = useRef<{ file: File; id: string }>(null);
  const loadAsset = useRef(async (id: string, signal: AbortSignal) => {
    try { return await staffQuestionAssetUrl(id, snapshotId ?? null, signal); }
    catch (cause) {
      if (snapshotId && cause instanceof ApiError && cause.code === "NOT_FOUND") {
        return staffQuestionAssetUrl(id, null, signal);
      }
      throw cause;
    }
  });
  const blocked = busy || uploading;
  const topics = taxonomy.topics.filter((candidate) => candidate.active && candidate.subjectId === subject);

  function close() {
    if (!changed || window.confirm("Discard unsaved changes to this draft?")) onClose();
  }

  return (
    <WorkspaceDialog title={saved ? "Edit question" : "Create question"} onClose={close} busy={blocked} className="ad-editor-dialog">
      <form className="stack" onChange={() => setChanged(true)} onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        try {
          const draft: EditorialDraft = {
            subject_id: subject, topic_id: topic || null, difficulty: String(fields.get("difficulty")) as EditorialDraft["difficulty"],
            prompt_blocks: decode(prompt, "Prompt"), explanation_blocks: decode(explanation, "Explanation", true),
            option_blocks: options.map((option, index) => ({
              id: option.id, blocks: decode(option.input, "Option " + String.fromCharCode(65 + index)),
            })),
            ...questionProvenance(fields),
            correct_option_id: correct, rights_confirmed: fields.get("rights") === "on",
            access_tier: String(fields.get("access")) as EditorialDraft["access_tier"],
          };
          const serialized = JSON.stringify(draft);
          if (request.current?.key !== serialized) request.current = { key: serialized, id: crypto.randomUUID() };
          setLocalError("");
          onSave(draft, request.current.id);
        } catch (cause) {
          setLocalError(cause instanceof Error ? cause.message : "Check your draft.");
        }
      }}>
        <div className="ad-editor-layout">
        <aside className="ad-inspector ad-surface stack" aria-labelledby="question-classification">
        <h3 id="question-classification">Classification</h3>
        <div className="grid2">
          <label className="field">Subject
            <select value={subject} onChange={(event) => { setSubject(event.currentTarget.value); setTopic(""); }} required>
              <option value="">Select subject</option>
              {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.title}</option>)}
            </select>
          </label>
          <label className="field">Difficulty
            <select name="difficulty" defaultValue={saved?.difficulty ?? "easy"}>
              <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
            </select>
          </label>
        </div>
        <label className="field">Topic
          <select value={topic} onChange={(event) => setTopic(event.currentTarget.value)} required={topicRequired}>
            <option value="">Select topic</option>
            {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
          </select>
        </label>
        <label className="field">Access
          <select name="access" defaultValue={saved?.access_tier ?? "free"}>
            <option value="free">Free eligible</option><option value="premium">Premium</option>
          </select>
        </label>
        <h3>Source &amp; permissions</h3>
        <QuestionProvenance saved={saved} />
        <label className="row"><input name="rights" type="checkbox" style={{ width: "auto" }}
          defaultChecked={saved?.rights_confirmed} /> I confirm the content rights.</label>
        </aside>
        <section className="ad-question-content ad-surface stack" aria-labelledby="question-content-heading">
        <h3 id="question-content-heading">Question content</h3>
        <BlockField label="Prompt" input={prompt} onChange={setPrompt} />
        <div className="grid2">
          {options.map((option, index) => <BlockField key={option.id} label={"Option " + String.fromCharCode(65 + index)}
            input={option.input} compact onChange={(input) => setOptions((current) =>
              current.map((candidate) => candidate.id === option.id ? { ...candidate, input } : candidate))} />)}
        </div>
        <div className="row wraprow">
          {btn("Add option", () => {
            setOptions((current) => [...current, { id: crypto.randomUUID(), input: plain() }]); setChanged(true);
          }, "outline smallbtn", { type: "button", disabled: blocked || options.length >= 6 })}
          {btn("Remove last option", () => {
            if (options.at(-1).id === correct) setCorrect(options[0].id);
            setOptions((current) => current.slice(0, -1)); setChanged(true);
          }, "outline smallbtn", { type: "button", disabled: blocked || options.length <= 2 })}
        </div>
        <label className="field">Correct option
          <select value={correct} onChange={(event) => setCorrect(event.currentTarget.value)} required>
            {options.map((option, index) => <option key={option.id} value={option.id}>{String.fromCharCode(65 + index)}</option>)}
          </select>
        </label>
        <BlockField label="Explanation" input={explanation} onChange={setExplanation} />
        <div className="row wraprow">
          <label className="field">Add a PNG diagram to the prompt
            <input type="file" accept="image/png" disabled={blocked} onChange={async (event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              if (!file) return;
              const alt = file.name.replace(/\.png$/i, "").trim().slice(0, 240) || "Question diagram";
              if (uploadRequest.current?.file !== file) uploadRequest.current = { file, id: crypto.randomUUID() };
              setUploading(true);
              setLocalError("");
              try {
                const blocks = decode(prompt, "Prompt", true);
                const media = await uploadQuestionAsset(file, uploadRequest.current.id);
                setPrompt(encode([...blocks, { type: "image", data: { assetId: media.id, alt } }]));
                setChanged(true);
              } catch (cause) {
                setLocalError(cause instanceof Error ? cause.message : "Image could not be uploaded.");
              } finally {
                input.value = "";
                setUploading(false);
              }
            }} />
          </label>
          {btn("Preview prompt", () => {
            try { setPreview(decode(prompt, "Prompt")); setLocalError(""); }
            catch (cause) { setLocalError(cause.message); }
          }, "outline smallbtn", { type: "button", disabled: blocked })}
        </div>
        {preview && <div className="notice"><QuestionContent blocks={preview} loadAsset={loadAsset.current} /></div>}
        </section>
        </div>
        {(localError || error) && <p role="alert">{localError || error}</p>}
        <div className="row between">
          {btn("Cancel", close, "outline", { type: "button", disabled: blocked })}
          {btn("Save draft", undefined, "primary", { type: "submit", disabled: blocked })}
        </div>
      </form>
    </WorkspaceDialog>
  );
}
