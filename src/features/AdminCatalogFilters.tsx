import type { CatalogFilters } from "../services/supabase/editorial";

export function AdminCatalogFilters({ label, total, topics, onSearch }: {
  label: string; total?: number; topics?: { id: string; title: string }[];
  onSearch: (criteria: CatalogFilters) => void;
}) {
  return <form className="ad-catalog-filters" onSubmit={(event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "").trim() || undefined;
    onSearch({ search_text: value("search"), status_filter: value("status"), access_filter: value("access"), topic_filter: value("topic") });
  }}>
    <input name="search" type="search" aria-label={label} placeholder={label} maxLength={120} />
    <select name="status" aria-label="Status"><option value="">All statuses</option><option value="draft">Draft</option>
      <option value="published">Published</option></select>
    {topics && <select name="topic" aria-label="Topic"><option value="">All topics</option>
      {topics.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select>}
    <select name="access" aria-label="Access"><option value="">Any access</option><option value="free">Free</option>
      <option value="premium">Premium</option></select>
    <button className="btn outline smallbtn">Find</button>
    {total != null && <span className="small muted" role="status">{total} results</span>}
  </form>;
}
