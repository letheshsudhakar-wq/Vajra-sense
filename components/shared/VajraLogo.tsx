"use client";

export function VajraLogo({ size = 64 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="VajraSense logo"
    >
      <rect width="64" height="64" rx="18" fill="#F5F7FB" />
      <path
        d="M17 20L32 47L47 20"
        stroke="#0B57D0"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M25.5 20L32 32.5L38.5 20"
        stroke="#188038"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="14" r="3.5" fill="#F9AB00" />
    </svg>
  );
}

export function UpiPoweredMark({ className = "" }: { className?: string }) {
  return (
    <div className={`inline-flex flex-col items-center select-none ${className}`}>
      <span className="text-[8px] font-medium tracking-widest text-[#5F6368] uppercase leading-none">
        Simulated
      </span>
      <span className="text-xs font-bold tracking-wider text-[#202124] italic leading-tight">
        UPI<span className="text-[#188038]">▶</span>
      </span>
    </div>
  );
}
