/** Our mark: a pixel pile cut by the print (deliberately not a square). */
export function BrandMark() {
  return (
    <svg width="27" height="16" viewBox="0 0 27 16" aria-hidden="true">
      <g fill="var(--sb-blue)">
        <rect x="12" y="1" width="3" height="3" />
        <rect x="8" y="5" width="3" height="3" />
        <rect x="12" y="5" width="3" height="3" />
        <rect x="16" y="5" width="3" height="3" />
        <rect x="4" y="9" width="3" height="3" />
        <rect x="8" y="9" width="3" height="3" />
        <rect x="12" y="9" width="3" height="3" />
        <rect x="16" y="9" width="3" height="3" />
        <rect x="0" y="13" width="3" height="3" />
        <rect x="4" y="13" width="3" height="3" />
        <rect x="8" y="13" width="3" height="3" />
        <rect x="12" y="13" width="3" height="3" />
        <rect x="16" y="13" width="3" height="3" />
      </g>
      <g fill="#b8b8ff">
        <rect x="21" y="9" width="3" height="3" />
        <rect x="21" y="13" width="3" height="3" />
        <rect x="25" y="13" width="2" height="3" />
      </g>
      <rect x="19.5" y="0" width="1" height="16" fill="#0a0b0d" />
    </svg>
  );
}
