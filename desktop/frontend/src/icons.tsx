// Inline stroke icons (no icon-font or network requests).
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...rest }: P & { children: React.ReactNode }) {
  return (
    <svg className="atlas-svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const IconDoc = (p: P) => (<Svg {...p}><path d="M7 3h8l5 5v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M15 3v5h5M9 13h7M9 17h7" /></Svg>);
export const IconList = (p: P) => (<Svg {...p}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="m8 9 1.5 1.5L12 8m2 2h3M8 16h9" /></Svg>);
export const IconGrid = (p: P) => (<Svg {...p}><rect x="3" y="3" width="7" height="8" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="11" width="7" height="10" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /></Svg>);
export const IconSearch = (p: P) => (<Svg {...p}><circle cx="10.8" cy="10.8" r="7" /><path d="m16 16 5 5" /></Svg>);
export const IconSun = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.5 1.5m11.2 11.2 1.5 1.5M4.9 19.1l1.5-1.5m11.2-11.2 1.5-1.5" /></Svg>);
export const IconMoon = (p: P) => (<Svg {...p}><path d="M21 14a9 9 0 0 1-11-11A9 9 0 1 0 21 14z" /></Svg>);
export const IconMonitor = (p: P) => (<Svg {...p}><rect x="3" y="3" width="18" height="7" rx="1.8" /><rect x="3" y="14" width="18" height="7" rx="1.8" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></Svg>);
export const IconChevronRight = (p: P) => (<Svg {...p}><path d="M5 12h14m-6-6 6 6-6 6" /></Svg>);
export const IconMenu = (p: P) => (<Svg {...p}><path d="M3 6h18M3 12h18M3 18h18" /></Svg>);
export const IconCopy = (p: P) => (<Svg {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5h10" /></Svg>);
export const IconUpload = (p: P) => (<Svg {...p}><path d="M12 16V5m-4 4 4-4 4 4M5 19h14" /></Svg>);
export const IconBullets = (p: P) => (<Svg {...p}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></Svg>);
export const IconSidebar = (p: P) => (<Svg {...p}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9.5 4v16M5.5 8h1.5M5.5 11h1.5" /></Svg>);
export const IconChevronDown = (p: P) => (<Svg {...p}><path d="m6 9 6 6 6-6" /></Svg>);
export const IconArrowUp = (p: P) => (<Svg {...p}><path d="m6 15 6-6 6 6" /></Svg>);
export const IconCheck = (p: P) => (<Svg {...p}><path d="m4 12 5 5L20 6" /></Svg>);
export const IconClose = (p: P) => (<Svg {...p}><path d="M5 5l14 14M19 5L5 19" /></Svg>);
export const IconClock = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l4 2" /></Svg>);
export const IconWarning = (p: P) => (<Svg {...p}><path d="M12 3 2 21h20zM12 9v5m0 4h.01" /></Svg>);
export const IconHammer = (p: P) => (<Svg {...p}><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m7 9 3 3-3 3m6 0h4M7 6h10" /></Svg>);
export const IconDownload = (p: P) => (<Svg {...p}><path d="M7 3h8l4 4v11a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z" /><path d="M15 3v5h5M12 10v7m-3-3 3 3 3-3" /></Svg>);
export const IconFolder = (p: P) => (<Svg {...p}><path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Svg>);
export const IconNetwork = (p: P) => (<Svg {...p}><circle cx="12" cy="5" r="2.5" /><circle cx="5" cy="19" r="2.5" /><circle cx="19" cy="19" r="2.5" /><path d="m11 7-5 9m7-9 5 9M7.5 19h9" /></Svg>);
export const IconApi = (p: P) => (<Svg {...p}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18m-14 5 2-2m-2 2 2 2m8-4-2 2 2 2m-7 2 3-8" /></Svg>);
export const IconSettings = (p: P) => (<Svg {...p}><path d="M12 2.5 14 4l2.5-.7 1.2 2.3 2.5.9-.2 2.6L22 11l-1.6 2 0 2.7-2.5.8-1.1 2.4-2.6-.4L12 21l-2.2-2.5-2.6.4-1.1-2.4-2.5-.8V13l-1.6-2 2-1.9-.2-2.6 2.5-.9 1.2-2.3L10 4z" /><circle cx="12" cy="11.6" r="3.1" /></Svg>);
export const IconLayers = (p: P) => (<Svg {...p}><path d="m12 3 9 5-9 5-9-5 9-5zM3 13l9 5 9-5" /></Svg>);
export const IconSync = (p: P) => (<Svg {...p}><path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4" /></Svg>);
export const IconPlus = (p: P) => (<Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>);
export const IconTrash = (p: P) => (<Svg {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Svg>);
export const IconEdit = (p: P) => (<Svg {...p}><path d="M4 20h4l10-10-4-4L4 16z" /><path d="m12.5 7.5 4 4" /></Svg>);
export const IconEye = (p: P) => (<Svg {...p}><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></Svg>);
export const IconPlay = (p: P) => (<Svg {...p}><path d="m8 5 12 7-12 7z" /></Svg>);
export const IconKey = (p: P) => (<Svg {...p}><circle cx="8" cy="14" r="3.2" /><path d="M11 14h9l2 2m-4-2 2 2" /></Svg>);
export const IconShield = (p: P) => (<Svg {...p}><path d="M12 2 4 6v6c0 5 3 8 8 10 5-2 8-5 8-10V6z" /><path d="m8.5 12 2.5 2.5 4.5-5" /></Svg>);
export const IconInfo = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="9.5" /><path d="M12 11v6m0-10h.01" /></Svg>);
export const IconTerminal = (p: P) => (<Svg {...p}><rect x="2.5" y="3.5" width="19" height="17" rx="2.5" /><path d="m7 8 4 4-4 4m6 0h4" /></Svg>);
