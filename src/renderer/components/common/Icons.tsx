import type { ReactElement } from 'react';

export interface IconProps {
  className?: string;
  size?: number;
}

export function BrandMark({ className, size = 18 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="8.25" height="6" rx="2" />
      <rect
        x="13.25"
        y="2.5"
        width="8.25"
        height="6"
        rx="2"
        fill="var(--ui-accent, currentColor)"
        stroke="var(--ui-accent, currentColor)"
      />
      <rect x="2.5" y="10.25" width="8.25" height="5.5" rx="2" />
      <rect x="13.25" y="10.25" width="8.25" height="5.5" rx="2" />
      <rect x="4.5" y="17.5" width="15" height="4.25" rx="2.5" />
    </svg>
  );
}

export function SearchIcon({ className, size = 14 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L13.75 13.75" />
    </svg>
  );
}

export function CloseIcon({ className, size = 14 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 4L12 12M12 4L4 12" />
    </svg>
  );
}

export function MinimizeIcon({ className, size = 14 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 8.5H12.5" />
    </svg>
  );
}

export function CheckIcon({ className, size = 14 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.25 8.25L6.5 11.5L12.75 4.75" />
    </svg>
  );
}

export function ChevronRightIcon({ className, size = 12 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3.75L10.25 8L6 12.25" />
    </svg>
  );
}

export function RecordDotIcon({ className, size = 10 }: IconProps): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="6" cy="6" r="4" />
    </svg>
  );
}
