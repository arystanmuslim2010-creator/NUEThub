import {
  Children,
  Fragment,
  isValidElement,
  cloneElement,
  type ReactNode,
  type ReactElement,
  type ButtonHTMLAttributes,
  type SelectHTMLAttributes,
} from "react";
export const safe = (value: unknown) => String(value ?? "");
export const keyed = (nodes: ReactNode[]) =>
  nodes.map((node, i) => <Fragment key={i}>{node}</Fragment>);
export function tag(label: ReactNode, tone = "") {
  return <span className={"tag " + tone}>{label}</span>;
}
export function btn(
  label: ReactNode,
  onClick: ButtonHTMLAttributes<HTMLButtonElement>["onClick"],
  tone = "",
  extra: ButtonHTMLAttributes<HTMLButtonElement> = {},
) {
  return (
    <button className={"btn " + tone} onClick={onClick} {...extra}>
      {label}
    </button>
  );
}
export function bar(p: number, green = false) {
  return (
    <div className={"progress " + (green ? "greenbar" : "")}>
      <span style={{ width: Math.max(0, Math.min(100, p)) + "%" }} />
    </div>
  );
}
export function metric(
  label: ReactNode,
  value: ReactNode,
  desc: ReactNode = "",
) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <div className="metric">{value}</div>
      <div className="small muted">{desc}</div>
    </div>
  );
}
export function header(
  eyebrow: ReactNode,
  title: ReactNode,
  desc: ReactNode,
  action: ReactNode = null,
) {
  return (
    <div className="page-head">
      <div className="row between">
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <h1>{title}</h1>
          <p>{desc}</p>
        </div>
        {action}
      </div>
    </div>
  );
}
/** Converts a default-selected option into a real select default, preserving the prototype's form defaults. */
export function FormSelect({
  children,
  onChange,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  let selected: string | undefined;
  const strip = (nodes: ReactNode): ReactNode =>
    Children.map(nodes, (node) => {
      if (!isValidElement(node)) return node;
      const el = node as ReactElement<{
        selected?: boolean;
        value?: string;
        children?: ReactNode;
      }>;
      if (el.type === "option") {
        if (el.props.selected)
          selected = String(el.props.value ?? el.props.children ?? "");
        return cloneElement(el, { selected: undefined });
      }
      return cloneElement(el, {}, strip(el.props.children));
    });
  const options = strip(children);
  return onChange ? (
    <select
      {...props}
      onChange={onChange}
      value={selected ?? props.value ?? ""}
    >
      {options}
    </select>
  ) : (
    <select {...props} defaultValue={selected ?? props.defaultValue}>
      {options}
    </select>
  );
}

const paths: Record<string, string> = {
  arrow: "M5 12h14m-7-7 7 7-7 7",
  back: "M19 12H5m7-7-7 7 7 7",
  chevron: "m9 18 6-6-6-6",
  check: "m5 12 4 4L19 6",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  math: "M5 3h14v18H5zM8 7h8M8 11h2m4 0h2m-8 4h2m4 0h2",
  target:
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10m0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m0-14v5l3 2",
  flag: "M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0",
  book: "M5 4h14v16H5zM8 8h8m-8 4h8m-8 4h5",
  brain:
    "M12 3v18m0-16C3 0 0 12 6 13 1 19 9 24 12 19m0-14c9-5 12 7 6 8 5 6-3 11-6 6",
  chart: "M4 4v16h16M8 15l4-5 4 3 4-6",
  vocab:
    "M3 5h10M8 3v2m-3 0c0 6 3 9 8 11M12 5c0 6-4 10-9 12m13 3 4-10 4 10m-7-3h6",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  plus: "M12 5v14M5 12h14",
  x: "M5 5l14 14M19 5 5 19",
  refresh: "M20 11a8 8 0 1 0-2 6m2-13v7h-7",
  edit: "M4 20h4L20 8l-4-4L4 16zM14 6l4 4",
  sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10m0-5v2m0 16v2m10-10h-2M4 12H2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
};
export function icon(name: string, size = 18) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || "M4 4h16v16H4z"} />
    </svg>
  );
}
export function subjectIcon(s: number) {
  return icon(["math", "brain", "target"][s], 22);
}
