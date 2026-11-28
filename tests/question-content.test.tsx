// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuestionContent } from "../src/components/QuestionContent";
import { readSafeBlocks } from "../src/services/supabase/content";

it("renders text, a table and untrusted math without executable markup or links", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => {
      root.render(<QuestionContent blocks={readSafeBlocks([
        { type: "text", data: '<img src=x onerror="alert(1)">' },
        { type: "table", data: [["A", "B"], ["1", "2"]] },
        { type: "math", data: "\\frac{1}{2}" },
        { type: "math", data: "\\href{https://example.invalid}{click}" },
      ])} />);
    });
    await vi.waitFor(() => expect(host.querySelector("math")).not.toBeNull());
    expect(host.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(host.querySelectorAll("td")).toHaveLength(4);
    expect(host.querySelector("img, a, script")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});

it("rejects unsupported and malformed server block data", () => {
  expect(() => readSafeBlocks([{ type: "html", data: "example" }])).toThrow();
  expect(() => readSafeBlocks([{ type: "table", data: [["A"], ["B", "C"]] }])).toThrow();
  expect(() => readSafeBlocks([{ type: "image", data: { assetId: "https://example.invalid", alt: "Example" } }])).toThrow();
});
