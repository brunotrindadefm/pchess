import { useId } from 'react';

export interface BrandLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

export function BrandLogo({
  size = 28,
  showWordmark = true,
  className = '',
}: BrandLogoProps) {
  const clipId = useId();

  return (
    <span className={`inline-flex items-center gap-2 select-none ${className}`}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        width={size}
        height={size}
        role="img"
        aria-label="pchess"
        className="shrink-0"
      >
        <defs>
          <clipPath id={clipId}>
            <rect width="64" height="64" rx="14" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="64" height="64" fill="#22201d" />
          <rect x="0" y="0" width="32" height="32" fill="#322f2a" />
          <rect x="32" y="32" width="32" height="32" fill="#322f2a" />
        </g>
        <rect
          x="0.75"
          y="0.75"
          width="62.5"
          height="62.5"
          rx="13.25"
          fill="none"
          stroke="#ebecd0"
          strokeOpacity="0.14"
          strokeWidth="1.5"
        />
        <path
          fill="#81b64c"
          fillRule="evenodd"
          d="M 18 12 H 34 A 14 14 0 0 1 34 40 H 25 V 50 A 2 2 0 0 1 23 52 H 18 A 2 2 0 0 1 16 50 V 14 A 2 2 0 0 1 18 12 Z M 25 20 H 34 A 6 6 0 0 1 34 32 H 25 Z"
        />
        <rect x="39" y="43" width="9" height="9" rx="2" fill="#ebecd0" />
      </svg>
      {showWordmark && (
        <span className="text-lg font-extrabold tracking-tight leading-none">
          <span style={{ color: '#81b64c' }}>p</span>
          <span style={{ color: '#f2f1e8' }}>chess</span>
        </span>
      )}
    </span>
  );
}
