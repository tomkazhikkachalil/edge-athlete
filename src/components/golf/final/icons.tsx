import type { ReactNode } from 'react';

/** The final preview's own line icons (the mech line weight, 24 box). */
interface IconProps {
  size?: number;
}

function Svg({ size = 16, children }: IconProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const SunIcon = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></Svg>;
export const CloudIcon = (p: IconProps) => <Svg {...p}><path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 11a3.75 3.75 0 0 1-.25 7.5H7Z" /></Svg>;
export const CloudSunIcon = (p: IconProps) => <Svg {...p}><path d="M8 3v1.6M3.4 5.4l1.1 1.1M2 10h1.6M12.6 5.4l-1.1 1.1" /><path d="M5.2 11.2a3.2 3.2 0 0 1 5.6-3" /><path d="M9 19.5a3.7 3.7 0 0 1-.5-7.37A5 5 0 0 1 18.2 13.4a3.1 3.1 0 0 1-.2 6.1H9Z" /></Svg>;
export const RainIcon = (p: IconProps) => <Svg {...p}><path d="M7 15a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 7.5a3.75 3.75 0 0 1-.25 7.5H7Z" /><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5" /></Svg>;
export const WindIcon = (p: IconProps) => <Svg {...p}><path d="M3 9h10.5a2.5 2.5 0 1 0-2.5-2.5" /><path d="M3 13h15a2.75 2.75 0 1 1-2.75 2.75" /><path d="M3 17h6" /></Svg>;
export const FlagIcon = (p: IconProps) => <Svg {...p}><path d="M6.5 21V3.5" /><path d="M6.5 4.5 17.5 8l-11 4" /><path d="M3.5 21h6" /></Svg>;

/** The sky icon for a stored weather key. */
export function SkyIcon({ sky, size }: { sky: string; size?: number }) {
  if (sky === 'partly-cloudy') return <CloudSunIcon size={size} />;
  if (sky === 'cloudy') return <CloudIcon size={size} />;
  if (sky === 'rainy') return <RainIcon size={size} />;
  if (sky === 'windy') return <WindIcon size={size} />;
  return <SunIcon size={size} />;
}
