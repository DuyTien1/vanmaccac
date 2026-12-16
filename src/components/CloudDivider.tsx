import React from 'react';

interface CloudDividerProps {
  className?: string;
}

export const CloudDivider: React.FC<CloudDividerProps> = ({ className = '' }) => {
  return (
    <div className={`flex items-center gap-4 py-1 ${className}`} aria-hidden="true">
      <div className="h-px flex-1 bg-[#E3DDD1] dark:bg-[#232725]" />
      <svg
        viewBox="0 0 88 18"
        fill="none"
        className="w-20 h-4 text-[#8C8478] dark:text-[#68635B] shrink-0"
      >
        <path
          d="M4 9.5H26C29.5 9.5 31 6.5 34.5 6.5C37.5 6.5 39 9.5 44 9.5C49 9.5 50.5 6.5 53.5 6.5C57 6.5 58.5 9.5 62 9.5H84"
          stroke="currentColor"
          strokeWidth="1"
          strokeLinecap="round"
        />
        <path
          d="M36.5 12.5C39 10.5 41.5 10.5 44 12.5C46.5 10.5 49 10.5 51.5 12.5"
          stroke="currentColor"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.7"
        />
        <circle cx="44" cy="4.2" r="1.3" fill="currentColor" opacity="0.65" />
      </svg>
      <div className="h-px flex-1 bg-[#E3DDD1] dark:bg-[#232725]" />
    </div>
  );
};
