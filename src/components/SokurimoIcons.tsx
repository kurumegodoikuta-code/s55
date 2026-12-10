import React from 'react';

interface IconProps {
  className?: string;
}

// ==========================================
// 0. Brand Instrument Mark (Precision Optical Emblem)
// ==========================================

export const S5InstrumentMark: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <rect x="2" y="2" width="36" height="36" rx="8" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.5" />
    <circle cx="20" cy="20" r="11" stroke="#B45309" strokeOpacity="0.45" strokeWidth="1.2" strokeDasharray="3 2.5" />
    {/* Outer optical crosshair */}
    <path d="M20 5V11M20 29V35M5 20H11M29 20H35" stroke="#92400E" strokeWidth="1.6" strokeLinecap="round" />
    {/* Center S5 prism diamond */}
    <polygon points="20,10 29,20 20,30 11,20" fill="#FACC15" fillOpacity="0.65" stroke="#78350F" strokeWidth="1.8" strokeLinejoin="round" />
    <circle cx="20" cy="20" r="2.8" fill="#FFFFFF" stroke="#78350F" strokeWidth="1" />
  </svg>
);

// ==========================================
// 1. Home Main 6 Tile Precision Icons (Duotone Technical SVG)
// ==========================================

export const IconJobsTile: React.FC<IconProps> = ({className = 'w-9 h-9'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    {/* Folder / Site Blueprint Folio */}
    <path
      d="M7 13C7 10.8 8.8 9 11 9H19.5L23 13.5H37C39.2 13.5 41 15.3 41 17.5V35.5C41 37.7 39.2 39.5 37 39.5H11C8.8 39.5 7 37.7 7 35.5V13Z"
      fill="currentColor"
      fillOpacity="0.16"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinejoin="round"
    />
    <path d="M7 19.5H41" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.65" />
    {/* Survey Control Triangle (△) + Coordinate Grid Pin */}
    <polygon
      points="24,23.5 30.5,34.5 17.5,34.5"
      fill="currentColor"
      fillOpacity="0.28"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <circle cx="24" cy="30.8" r="1.5" fill="currentColor" />
    <path d="M33.5 23.5H36.5M35 22V25" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const IconBrowseTile: React.FC<IconProps> = ({className = 'w-9 h-9'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    {/* Precision Coordinate Table / Data Layers */}
    <rect
      x="8"
      y="9"
      width="32"
      height="30"
      rx="4"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="2.2"
    />
    {/* Header bar */}
    <path d="M8 17.5H40" stroke="currentColor" strokeWidth="2" />
    <line x1="19" y1="17.5" x2="19" y2="39" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.55" />
    <line x1="8" y1="24.8" x2="40" y2="24.8" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.45" />
    <line x1="8" y1="32" x2="40" y2="32" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.45" />
    {/* Coordinate ticks */}
    <circle cx="13.5" cy="21.2" r="1.5" fill="currentColor" />
    <circle cx="13.5" cy="28.4" r="1.5" fill="currentColor" />
    <circle cx="13.5" cy="35.6" r="1.5" fill="currentColor" />
    <path d="M23.5 21.2H35.5M23.5 28.4H33M23.5 35.6H35.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <circle cx="13" cy="13.2" r="1.3" fill="currentColor" />
    <circle cx="18" cy="13.2" r="1.3" fill="currentColor" />
  </svg>
);

export const IconFieldbookTile: React.FC<IconProps> = ({className = 'w-9 h-9'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    {/* Rugged Electronic Fieldbook / Controller */}
    <rect
      x="11"
      y="6.5"
      width="26"
      height="35"
      rx="4.5"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="2.2"
    />
    {/* Screen bezel */}
    <rect
      x="15"
      y="10.5"
      width="18"
      height="13.5"
      rx="2"
      fill="currentColor"
      fillOpacity="0.22"
      stroke="currentColor"
      strokeWidth="1.8"
    />
    {/* Angle readout line & crosshair inside screen */}
    <path d="M18 15.5H27M18 19.5H24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <circle cx="29.5" cy="19.2" r="1.5" fill="currentColor" />
    {/* Keypad dots */}
    <rect x="16" y="27.5" width="4" height="3.2" rx="0.9" fill="currentColor" />
    <rect x="22" y="27.5" width="4" height="3.2" rx="0.9" fill="currentColor" />
    <rect x="28" y="27.5" width="4" height="3.2" rx="0.9" fill="currentColor" />
    <rect x="16" y="33.2" width="4" height="3.2" rx="0.9" fill="currentColor" />
    <rect x="22" y="33.2" width="10" height="3.2" rx="0.9" fill="currentColor" />
  </svg>
);

export const IconObserveTile: React.FC<IconProps> = ({className = 'w-9 h-9'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    {/* Trimble S5 Robotic Total Station Silhouette */}
    {/* U-shaped Alidade / Yoke */}
    <path
      d="M14 14V23C14 25.2 15.8 27 18 27H30C32.2 27 34 25.2 34 23V14"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
    />
    {/* Top carry handle */}
    <path d="M18 8.5H30" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    {/* Telescope housing & EDM objective */}
    <rect
      x="17.5"
      y="11.5"
      width="13"
      height="11.5"
      rx="3"
      fill="currentColor"
      fillOpacity="0.22"
      stroke="currentColor"
      strokeWidth="2"
    />
    <circle cx="24" cy="17.2" r="3.4" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="24" cy="17.2" r="1.2" fill="currentColor" />
    {/* Laser sight axis */}
    <path d="M34 17.2H41" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2 2.5" />
    {/* Tribrach base + Tripod */}
    <rect x="16" y="27" width="16" height="4" rx="1.2" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.8" />
    <path d="M19 31L11.5 41.5M29 31L36.5 41.5M24 31V41.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
  </svg>
);

export const IconCrossSectionTile: React.FC<IconProps> = ({className = 'w-9 h-9'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    {/* Terrain & Road Cross-Section Profile */}
    {/* Baseline datum */}
    <path d="M7 36.5H41" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    {/* Ground profile fill + stroke */}
    <path
      d="M8 21L15.5 23.5L21 29.5H27L32.5 23.5L40 20.5V36.5H8V21Z"
      fill="currentColor"
      fillOpacity="0.2"
    />
    <path
      d="M8 21L15.5 23.5L21 29.5H27L32.5 23.5L40 20.5"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Centerline CL dashed axis */}
    <path d="M24 10V39" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.5 2.5" strokeOpacity="0.8" />
    {/* Elevation measurement ticks */}
    <line x1="15.5" y1="23.5" x2="15.5" y2="36.5" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.65" />
    <line x1="32.5" y1="23.5" x2="32.5" y2="36.5" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.65" />
    <circle cx="15.5" cy="23.5" r="2" fill="currentColor" />
    <circle cx="24" cy="29.5" r="2" fill="currentColor" />
    <circle cx="32.5" cy="23.5" r="2" fill="currentColor" />
  </svg>
);

export const IconStakeoutTile: React.FC<IconProps> = ({className = 'w-9 h-9'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    {/* Precision Target Reticle + Ground Stake */}
    <circle cx="24" cy="18" r="10.5" stroke="currentColor" strokeWidth="2" strokeOpacity="0.85" />
    <circle cx="24" cy="18" r="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.8" />
    <path d="M24 5V11M24 25V31M11 18H17M31 18H37" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <circle cx="24" cy="18" r="2" fill="currentColor" />
    {/* Boundary Stake driven into datum */}
    <path
      d="M20.5 31H27.5V37.5L24 41.5L20.5 37.5V31Z"
      fill="currentColor"
      fillOpacity="0.3"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <path d="M12 41.5H36" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.7" />
  </svg>
);

// ==========================================
// 1b. Home Secondary Tool Icons & App Utility Icons
// ==========================================

export const IconInspectTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="5.5" cy="12" r="2.5" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="18.5" cy="12" r="2.5" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.8" />
    <path d="M8.5 12H15.5M10.5 9.5L8 12L10.5 14.5M13.5 9.5L16 12L13.5 14.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M5.5 5V7.5M18.5 5V7.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.55" />
  </svg>
);

export const IconTieTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <polygon points="5,19 8.2,19 6.6,15.8" fill="currentColor" />
    <circle cx="18.5" cy="6.5" r="2.2" stroke="currentColor" strokeWidth="1.8" fill="currentColor" fillOpacity="0.2" />
    <circle cx="18.5" cy="17.5" r="2.2" stroke="currentColor" strokeWidth="1.8" fill="currentColor" fillOpacity="0.2" />
    <path d="M7.5 16.2L16.5 7.8M8.5 17.5H16" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.6" strokeLinecap="round" />
    <path d="M18.5 9.2V14.8" stroke="currentColor" strokeWidth="2" strokeDasharray="2 1.8" strokeLinecap="round" />
  </svg>
);

export const IconCogoTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M4 19L19 5M5 6L19 19" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeOpacity="0.7" />
    <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="2" />
    <circle cx="12" cy="12" r="1" fill="currentColor" />
  </svg>
);

export const IconExchangeTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M5 8.5H18.5L15 5M19 15.5H5.5L9 19" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const IconMapTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M3.5 6.5L9 4.5L15 6.8L20.5 4.8V17.5L15 19.5L9 17.2L3.5 19.2V6.5Z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <path d="M9 4.5V17.2M15 6.8V19.5" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.55" />
    <circle cx="12" cy="11.5" r="1.8" fill="currentColor" />
  </svg>
);

export const IconTraverseTile: React.FC<IconProps> = ({className = 'w-10 h-10'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <path
      d="M7 35L15 13L24 31L33 13L41 35"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <polygon points="7,31 11,38.5 3,38.5" fill="currentColor" />
    <circle cx="15" cy="13" r="3" fill="currentColor" />
    <circle cx="24" cy="31" r="3" fill="currentColor" />
    <circle cx="33" cy="13" r="3" fill="currentColor" />
    <polygon points="41,31 45,38.5 37,38.5" fill="currentColor" />
  </svg>
);

export const IconTraverseTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M4.5 17.5L9 7L14.5 15.5L19.5 6.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <polygon points="4.5,14.8 7,19.2 2,19.2" fill="currentColor" />
    <circle cx="9" cy="7" r="2" fill="currentColor" />
    <circle cx="14.5" cy="15.5" r="2" fill="currentColor" />
    <polygon points="19.5,4.2 22,8.5 17,8.5" fill="currentColor" />
  </svg>
);

export const IconLevelTool: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.3" strokeOpacity="0.65" />
    <path d="M12 3V6M12 18V21M3 12H6M18 12H21" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.6" />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" />
  </svg>
);

// ==========================================
// 1c. Hardware Bottom Bar Precision Icons
// ==========================================

export const HwIconInstrument: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path d="M7.5 6.5H16.5M8 9V14.5C8 15.6 8.9 16.5 10 16.5H14C15.1 16.5 16 15.6 16 14.5V9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <rect x="9.5" y="9" width="5" height="4.5" rx="1.2" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.6" />
    <path d="M9.5 16.5L7 21M14.5 16.5L17 21M12 16.5V21" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
);

export const HwIconAutoLock: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.8" />
    <polygon points="12,8.2 15.5,12 12,15.8 8.5,12" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
  </svg>
);

export const HwIconRemoteDial: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.8" />
    <polygon points="12,5.5 14,8.2 10,8.2" fill="currentColor" />
    <polygon points="12,18.5 14,15.8 10,15.8" fill="currentColor" />
    <polygon points="5.5,12 8.2,10 8.2,14" fill="currentColor" />
    <polygon points="18.5,12 15.8,10 15.8,14" fill="currentColor" />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" />
  </svg>
);

export const HwIconTargetPole: React.FC<IconProps> = ({className = 'w-5 h-5'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <polygon points="10,4 15,12 5,12" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <circle cx="10" cy="9.2" r="1.3" fill="currentColor" />
    <path d="M10 12V20.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M18.5 6V18M16.5 8L18.5 5.5L20.5 8M16.5 16L18.5 18.5L20.5 16" stroke="#EF4444" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// ==========================================
// 2. Traverse Sub-Menu 6 Precision Diagrams
// ==========================================

export const IconTravClosed: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <polygon points="20,7 33,16 28,31 12,31 7,16" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
    <polygon points="20,3.5 23.5,9.5 16.5,9.5" fill="currentColor" />
    <circle cx="33" cy="16" r="2.6" fill="currentColor" />
    <circle cx="28" cy="31" r="2.6" fill="currentColor" />
    <circle cx="12" cy="31" r="2.6" fill="currentColor" />
    <circle cx="7" cy="16" r="2.6" fill="currentColor" />
  </svg>
);

export const IconTravOpen: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <path d="M6 28L14 12L24 26L34 11" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <polygon points="6,23.5 9.8,30.5 2.2,30.5" fill="currentColor" />
    <circle cx="14" cy="12" r="2.5" fill="currentColor" />
    <circle cx="24" cy="26" r="2.5" fill="currentColor" />
    <circle cx="34" cy="11" r="2.8" stroke="currentColor" strokeWidth="2" fill="white" />
  </svg>
);

export const IconTravConnecting: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <path d="M6 28L14 12L26 27L34 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <polygon points="6,23.5 9.8,30.5 2.2,30.5" fill="currentColor" />
    <circle cx="14" cy="12" r="2.5" fill="currentColor" />
    <circle cx="26" cy="27" r="2.5" fill="currentColor" />
    <polygon points="34,7.5 37.8,14.5 30.2,14.5" fill="currentColor" />
  </svg>
);

export const IconTravTwoPoint: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <path d="M7 29L16 11L25 22L33 11" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <line x1="7" y1="29" x2="33" y2="11" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 2.5" strokeOpacity="0.65" />
    <polygon points="7,24.5 10.8,31.5 3.2,31.5" fill="currentColor" />
    <circle cx="16" cy="11" r="2.4" fill="currentColor" />
    <circle cx="25" cy="22" r="2.4" fill="currentColor" />
    <polygon points="33,6.5 36.8,13.5 29.2,13.5" fill="currentColor" />
  </svg>
);

export const IconTravThreePoint: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <path d="M7 31L20 20L33 31M20 20V8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <polygon points="7,26.5 10.8,33.5 3.2,33.5" fill="currentColor" />
    <polygon points="33,26.5 36.8,33.5 29.2,33.5" fill="currentColor" />
    <polygon points="20,4 23.8,11 16.2,11" fill="currentColor" />
    <circle cx="20" cy="20" r="3" fill="currentColor" />
  </svg>
);

export const IconTravRadial: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
    <path d="M20 21L8 11M20 21L32 11M20 21L33 25M20 21L20 34M20 21L7 26" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <polygon points="20,16 24.5,24 15.5,24" fill="currentColor" />
    <circle cx="8" cy="11" r="2.4" fill="currentColor" />
    <circle cx="32" cy="11" r="2.4" fill="currentColor" />
    <circle cx="33" cy="25" r="2.4" fill="currentColor" />
    <circle cx="20" cy="34" r="2.4" fill="currentColor" />
    <circle cx="7" cy="26" r="2.4" fill="currentColor" />
  </svg>
);

// ==========================================
// 3. TS Dock & Target Precision Icons
// ==========================================

export const DockIconAutoLock: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="7" stroke="currentColor" strokeWidth="1.9" />
    <polygon points="12,8 16,12 12,16 8,12" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const DockIconPrism: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <polygon points="12,3 20,16 4,16" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
    <circle cx="12" cy="11.5" r="1.9" fill="currentColor" />
    <line x1="12" y1="16" x2="12" y2="22" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const DockIconNonPrism: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <line x1="19" y1="4" x2="19" y2="20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M3 12H15M11 8L15 12L11 16" stroke="#EF4444" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const DockIconSheet: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.9" />
    <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.7" />
    <line x1="4" y1="12" x2="20" y2="12" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.7" />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" />
  </svg>
);

export const DockIconLaser: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="3" fill="#EF4444" />
    <path d="M12 3V6M12 18V21M3 12H6M18 12H21M5.6 5.6L7.8 7.8M16.2 16.2L18.4 18.4M18.4 5.6L16.2 7.8M7.8 16.2L5.6 18.4" stroke="#F87171" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

// Keep unused legacy alias exported safely if anything references it
export const IconSettingsTile: React.FC<IconProps> = ({className = 'w-10 h-10'}) => (
  <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
    <line x1="13" y1="9" x2="13" y2="39" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    <line x1="24" y1="9" x2="24" y2="39" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    <line x1="35" y1="9" x2="35" y2="39" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    <rect x="9" y="15" width="8" height="5" rx="2" fill="currentColor" />
    <rect x="20" y="28" width="8" height="5" rx="2" fill="currentColor" />
    <rect x="31" y="18" width="8" height="5" rx="2" fill="currentColor" />
  </svg>
);
export const IconExchangeTile = IconExchangeTool;
export const IconMapTile = IconMapTool;
export const IconCogoTile = IconCogoTool;
