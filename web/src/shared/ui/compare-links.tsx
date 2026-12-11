// GitHub 比較連結：一個程式庫給一個連結；多個程式庫收在「比較」裡各給一個
import { L } from '../i18n';

export interface RepoComparison {
  name?: string;
  primary?: boolean;
  branch?: string;
  url?: string | null;
}

export function hasCompareLink(x: { compareUrl?: string | null; comparisons?: RepoComparison[] }) {
  return !!x.compareUrl || !!x.comparisons?.some(item => item.url);
}

export function CompareLinks({
  compareUrl,
  comparisons = [],
  label,
}: {
  compareUrl?: string | null;
  comparisons?: RepoComparison[];
  label: string;
}) {
  if (comparisons.length > 1 && comparisons.some(item => item.url)) {
    return (
      <details className="repo-compare small">
        <summary>{L('比較 ▾', 'Compare ▾')}</summary>
        {comparisons.map((item, i) => {
          const text = [item.name, item.primary ? L('主要', 'Primary') : '', item.branch]
            .filter(Boolean)
            .join(' · ');
          return item.url ? (
            <a key={i} className="link" href={item.url} target="_blank" rel="noopener noreferrer">
              {text}
            </a>
          ) : (
            <span key={i} className="muted">
              {text}
            </span>
          );
        })}
      </details>
    );
  }
  return compareUrl ? (
    <a className="link small" href={compareUrl} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  ) : null;
}
