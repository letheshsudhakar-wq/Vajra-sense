import { DEMO_PERSONA_RECIPIENTS } from "./mock-data";
import type { DemoRecipient } from "@/types/transaction";

export interface DemoPersonaConfig {
  id: string;
  recipient: DemoRecipient;
  /** Visible in standard demo mode; hidden in blind judge mode */
  standardLabel: string;
  /** Ordinary fictional label used in blind judge mode */
  blindLabel: string;
  purpose: string;
}

export const DEMO_PERSONAS: DemoPersonaConfig[] = [
  {
    id: "persona-merchant",
    recipient: DEMO_PERSONA_RECIPIENTS[0],
    standardLabel: "Verified Merchant",
    blindLabel: "Aarav Fresh Mart",
    purpose: "Demonstrate a genuine low-risk payment",
  },
  {
    id: "persona-mule-b",
    recipient: DEMO_PERSONA_RECIPIENTS[1],
    standardLabel: "High-Velocity Mule B",
    blindLabel: "Rohan Traders",
    purpose: "Demonstrate suspicious passthrough behavior",
  },
  {
    id: "persona-node-c",
    recipient: DEMO_PERSONA_RECIPIENTS[2],
    standardLabel: "3-Hop Layering Node C",
    blindLabel: "Kiran Logistics",
    purpose: "Demonstrate multi-hop network intelligence",
  },
];

export function getPersonaDisplayLabel(
  persona: DemoPersonaConfig,
  blindMode: boolean
): string {
  return blindMode ? persona.blindLabel : persona.standardLabel;
}
