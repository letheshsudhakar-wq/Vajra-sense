"use client";

export function BankBadge({
  brandCode,
  size = "md",
}: {
  brandCode: "ICICI" | "HDFC" | "AXIS";
  size?: "sm" | "md";
}) {
  const boxClass = size === "sm" ? "w-8 h-6 text-[9px]" : "w-11 h-8 text-[10px]";

  if (brandCode === "ICICI") {
    return (
      <div
        className={`${boxClass} rounded-md border border-[#DADCE0] bg-white flex items-center justify-center shrink-0`}
      >
        <span className="font-bold italic text-[#B02A30] tracking-tight">i</span>
        <span className="w-1.5 h-1.5 rounded-full bg-[#F37E20] ml-0.5" />
      </div>
    );
  }

  if (brandCode === "HDFC") {
    return (
      <div
        className={`${boxClass} rounded-md border border-[#DADCE0] bg-white flex items-center justify-center shrink-0`}
      >
        <div className="w-4 h-4 bg-[#E31E24] flex items-center justify-center rounded-[2px]">
          <div className="w-2 h-2 bg-[#004C8F] border border-white" />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${boxClass} rounded-md border border-[#DADCE0] bg-white flex items-center justify-center shrink-0`}
    >
      <span className="font-bold text-[#97144D] text-sm leading-none">A</span>
    </div>
  );
}
