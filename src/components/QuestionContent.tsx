import { useEffect, useRef, useState } from "react";
import type { SafeBlock } from "../services/supabase/content";

type AssetLoader = (assetId: string, signal: AbortSignal) => Promise<string>;

function Formula({ value }: { value: string }) {
  const output = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = output.current;
    let active = true;
    if (!node) return;
    node.textContent = value;
    Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([{ default: katex }]) => {
      if (active) katex.render(value, node, { trust: false, strict: "error", maxExpand: 128, maxSize: 12 });
    }).catch(() => {
      if (active) node.textContent = value;
    });
    return () => {
      active = false;
      node.textContent = "";
    };
  }, [value]);
  return <span ref={output} />;
}

function QuestionImage({ data, loadAsset }: {
  data: { assetId: string; alt: string };
  loadAsset?: AssetLoader;
}) {
  const [url, setUrl] = useState<string>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const operation = new AbortController();
    setUrl(null);
    setFailed(false);
    if (loadAsset) {
      loadAsset(data.assetId, operation.signal).then((value) => {
        if (!operation.signal.aborted) setUrl(value);
      }).catch(() => {
        if (!operation.signal.aborted) setFailed(true);
      });
    }
    return () => operation.abort();
  }, [data.assetId, loadAsset]);
  if (!loadAsset || failed) return <span role="img" aria-label={data.alt}>Image unavailable</span>;
  if (!url) return <span role="status">Loading image…</span>;
  return <img src={url} alt={data.alt} referrerPolicy="no-referrer" decoding="async"
    onError={() => setFailed(true)} style={{ maxWidth: "100%", height: "auto" }} />;
}

export function QuestionContent({ blocks, loadAsset }: { blocks: SafeBlock[]; loadAsset?: AssetLoader }) {
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.type) {
          case "text": return <div key={index} style={{ whiteSpace: "pre-wrap" }}>{block.data}</div>;
          case "math": return <Formula key={index} value={block.data} />;
          case "image": return <QuestionImage key={index + block.data.assetId} data={block.data} loadAsset={loadAsset} />;
          case "table": return (
            <div key={index} style={{ overflowX: "auto" }}>
              <table>
                <tbody>{block.data.map((row, rowIndex) => (
                  <tr key={rowIndex}>{row.map((cell, columnIndex) => <td key={columnIndex}>{cell}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
          );
        }
      })}
    </>
  );
}
