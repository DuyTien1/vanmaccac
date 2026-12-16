import React from 'react';

interface BrandMarkProps {
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ className = 'w-8 h-8' }) => {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Chamfered Antique Inkstone Seal Frame */}
      <path
        d="M 10 2 H 54 L 62 10 V 54 L 54 62 H 10 L 2 54 V 10 Z"
        className="fill-[#1A1917] stroke-[#2C5E4F] dark:fill-[#131614] dark:stroke-[#5B9A84]"
        strokeWidth="2"
      />

      {/* Inner Classical Double-Line Engraving */}
      <path
        d="M 12 6.5 H 52 L 57.5 12 V 52 L 52 57.5 H 12 L 6.5 52 V 12 Z"
        className="stroke-[#4D8B76]/55 dark:stroke-[#5B9A84]/55"
        strokeWidth="1.2"
      />

      {/* Cinnabar Scholar Chop (upper-right sky) */}
      <rect
        x="46"
        y="9"
        width="8"
        height="8"
        rx="1.2"
        className="fill-[#C0392B] dark:fill-[#D64B3C]"
      />
      <path
        d="M 48 11.6 H 52 M 50 11.6 V 14.8 M 48 14.5 H 52"
        className="stroke-[#1A1917] dark:stroke-[#131614]"
        strokeWidth="1.15"
        strokeLinecap="round"
      />

      {/* Flying-Eave Xianxia Pavilion Roof (Phi Diêm Các) */}
      <path
        d="M 10.5 20.5 C 15.5 24.5, 24.5 22, 32 13.5 C 39.5 22, 48.5 24.5, 53.5 20.5 C 49.5 26.5, 41 27.5, 32 25 C 23 27.5, 14.5 26.5, 10.5 20.5 Z"
        className="fill-[#FBF9F5]"
      />

      {/* Pavilion Sanctuary Pillars */}
      <rect x="20.5" y="28.5" width="3.8" height="12.2" rx="0.9" className="fill-[#FBF9F5]" />
      <rect x="39.7" y="28.5" width="3.8" height="12.2" rx="0.9" className="fill-[#FBF9F5]" />

      {/* Celadon Jade Moon-Gate */}
      <circle
        cx="32"
        cy="34.6"
        r="5"
        className="fill-[#4D8B76] dark:fill-[#5B9A84]"
      />

      {/* Classic Xiangyun Cloud Scroll Base */}
      <path
        d="M 19.5 49.2 C 14.5 49.2, 13.5 46.2, 14.5 44 C 15.5 42, 19.5 42, 22 44 C 24.5 46, 39.5 46, 42 44 C 44.5 42, 48.5 42, 49.5 44 C 50.5 46.2, 49.5 49.2, 44.5 49.2"
        className="stroke-[#FBF9F5]"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Jade Mist Ripple */}
      <path
        d="M 23.5 52.6 Q 32 50.6 40.5 52.6"
        className="stroke-[#4D8B76] dark:stroke-[#5B9A84]"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
};
