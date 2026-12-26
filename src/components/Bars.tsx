export interface Bar {
  key: string;
  label: string;
  /** Shares from 0 to 100: reported as a failure, and flagged for review on top of that. */
  reported: number;
  flagged: number;
  note: string;
}

const SCALE = [100, 50, 0];

/**
 * Shares as columns side by side on one scale, in the colours of the growth rings. The solid part was reported as a
 * failure and the pale part above it was flagged for review. The columns repeat the text under them, so they are hidden
 * from screen readers.
 */
export function Bars({ bars, label }: { bars: Bar[]; label: string }) {
  return (
    <div className="columns">
      <div className="columns__scale" aria-hidden="true">
        {SCALE.map((value) => (
          <span key={value} style={{ insetBlockEnd: `${value}%` }}>
            {value}%
          </span>
        ))}
      </div>
      <ul aria-label={label}>
        {bars.map((bar) => (
          <li key={bar.key}>
            <span className="columns__track" aria-hidden="true">
              <span className={`columns__bar columns__bar--${bar.key}`} style={{ blockSize: `${bar.reported + bar.flagged}%` }}>
                <span style={{ blockSize: `${(bar.reported / (bar.reported + bar.flagged)) * 100}%` }} />
              </span>
            </span>
            <strong className="columns__value">{(bar.reported + bar.flagged).toFixed(1)}%</strong> <span className="columns__label">{bar.label}</span>{" "}
            <span className="columns__note">{bar.note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
