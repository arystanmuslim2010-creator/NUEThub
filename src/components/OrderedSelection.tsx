import { btn } from "./ui";

export function OrderedSelection({ items, selection, onChange, label }: {
  items: { id: string; title: string }[];
  selection: string[];
  onChange: (ids: string[]) => void;
  label: string;
}) {
  const ordered = [...selection.map((id) => items.find((item) => item.id === id)).filter(Boolean),
    ...items.filter((item) => !selection.includes(item.id))];
  function move(index: number, offset: number) {
    const next = [...selection];
    const moving = next[index];
    next.splice(index, 1);
    next.splice(index + offset, 0, moving);
    onChange(next);
  }
  return <div className="stack" role="group" aria-label={label}>
    {ordered.map(({ id, title }) => {
      const index = selection.indexOf(id);
      return (
        <div className="row between wraprow" key={id}>
          <label className="row">
            <input type="checkbox" style={{ width: "auto" }} checked={index >= 0} onChange={() =>
              onChange(index < 0 ? [...selection, id] : selection.filter((entry) => entry !== id))} />
            {index >= 0 && (index + 1) + ". "}{title}
          </label>
          {index >= 0 && <div className="row">
            {btn("↑", () => move(index, -1), "outline smallbtn", {
              type: "button", disabled: index === 0, "aria-label": "Move " + title + " up",
            })}
            {btn("↓", () => move(index, 1), "outline smallbtn", {
              type: "button", disabled: index === selection.length - 1, "aria-label": "Move " + title + " down",
            })}
          </div>}
        </div>
      );
    })}
  </div>;
}
