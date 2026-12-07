/** Ordinal's mark: an "O" with the ordinal indicator (º), as in 1º. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden focusable="false">
      <rect width="512" height="512" rx="120" fill="var(--brand, #2f47c9)" />
      <circle cx="226" cy="282" r="118" fill="none" stroke="#fff" strokeWidth="52" />
      <circle cx="378" cy="146" r="38" fill="none" stroke="#fff" strokeWidth="24" />
      <rect x="336" y="208" width="84" height="24" rx="12" fill="#fff" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <LogoMark />
      <span className="wordmark-text">Ordinal</span>
    </span>
  );
}
