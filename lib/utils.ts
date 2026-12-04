import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatInr(amount: number, showDecimals = false): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(amount);
}

export function maskVpa(vpa: string): string {
  const [user, domain] = vpa.split("@");
  if (!domain) return vpa;
  if (user.length <= 3) return `${user[0] ?? "*"}***@${domain}`;
  return `${user.slice(0, 2)}***${user.slice(-1)}@${domain}`;
}

export function truncateHex(hex: string, start = 8, end = 6): string {
  if (hex.length <= start + end + 3) return hex;
  return `${hex.slice(0, start)}...${hex.slice(-end)}`;
}
