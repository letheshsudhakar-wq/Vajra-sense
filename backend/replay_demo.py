from __future__ import annotations

import argparse
import os
import sys
import time
from typing import Any

import httpx

DEFAULT_BASE_URL = "https://vajra-sense.onrender.com"
LOCAL_BASE_URL = "http://127.0.0.1:8000"
PAUSE_SECONDS = 1.5

# Enable UTF-8 and ANSI colors cleanly on Windows terminals.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if os.name == "nt":
    os.system("")  # Activates VT100 ANSI sequences in Windows cmd/PowerShell.

RESET = "\033[0m"
BOLD = "\033[1m"
DIM = "\033[2m"
CYAN = "\033[96m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
RED = "\033[91m"
MAGENTA = "\033[95m"


def _tier_color(tier: str) -> str:
    if tier == "HIGH":
        return RED
    if tier == "MEDIUM":
        return YELLOW
    if tier == "LOW":
        return GREEN
    return MAGENTA


def _short_pprt(pprt: str) -> str:
    return f"{pprt[:12]}...{pprt[-8:]}" if len(pprt) > 24 else pprt


def derive_pprt_via_oprf(client: httpx.Client, vpa: str) -> tuple[str, float]:
    t0 = time.perf_counter()
    resp = client.post("/v1/oprf/evaluate", json={"input": vpa})
    resp.raise_for_status()
    data = resp.json()
    pprt = data.get("oprf_output_hex") or data["evaluated_element_hex"]
    eval_ms = float(data.get("eval_ms", (time.perf_counter() - t0) * 1000.0))
    return pprt, eval_ms


def print_banner(base_url: str) -> None:
    print(f"\n{BOLD}{CYAN}{'=' * 72}{RESET}")
    print(f"{BOLD}{CYAN}  VajraSense RBIH FIH26 Cross-Bank Fraud Replay{RESET}")
    print(f"{DIM}  Target API: {base_url}{RESET}")
    print(f"{BOLD}{CYAN}{'=' * 72}{RESET}\n")


def run_replay(base_url: str, pause: float = PAUSE_SECONDS) -> None:
    print_banner(base_url)

    with httpx.Client(base_url=base_url.rstrip("/"), timeout=30.0) as client:
        # Step 0: Reset Demo State
        t0 = time.perf_counter()
        reset_resp = client.post("/v1/demo/reset", json={})
        reset_resp.raise_for_status()
        reset_data: dict[str, Any] = reset_resp.json()
        reset_ms = (time.perf_counter() - t0) * 1000.0
        print(
            f"{BOLD}[RESET]{RESET} Cleared {reset_data.get('deleted_keys', 0)} keys, "
            f"seeded {reset_data.get('seeded_personas', 0)} personas "
            f"{DIM}({reset_ms:.1f} ms){RESET}"
        )
        time.sleep(pause)

        # Derive OPRF PPRTs for scenario participants
        ravi_pprt, ravi_eval_ms = derive_pprt_via_oprf(client, "customer.ravi@okicici")
        kirana_pprt, kirana_eval_ms = derive_pprt_via_oprf(client, "kirana.store@upi")
        victim_pprt, _ = derive_pprt_via_oprf(client, "victim.elder@oksbi")
        mule_a_pprt, _ = derive_pprt_via_oprf(client, "mule.alpha@upi")
        mule_b_pprt, mule_b_eval_ms = derive_pprt_via_oprf(client, "mule.b@upi")
        sleeper_pprt, sleeper_eval_ms = derive_pprt_via_oprf(client, "sleeper.mule@upi")
        bank3_payer_pprt, _ = derive_pprt_via_oprf(client, "customer.meera@okhdfcbank")

        now_ts = int(time.time())

        # Step 1: Legitimate Merchant Payment (Trust Shield)
        print(f"\n{BOLD}{CYAN}[STEP 1/6] Legitimate Merchant Payment: customer.ravi@okicici -> kirana.store@upi (INR 450){RESET}")
        t_score1 = time.perf_counter()
        score1 = client.post(
            "/v1/risk/score",
            json={"src_pprt": ravi_pprt, "dst_pprt": kirana_pprt, "amount": 450.0, "ts": now_ts - 300},
        )
        score1.raise_for_status()
        s1 = score1.json()
        s1_http_ms = (time.perf_counter() - t_score1) * 1000.0

        ingest1 = client.post(
            "/v1/tx/ingest",
            json={
                "tx_id": f"TX-MERCH-{now_ts}",
                "src_pprt": ravi_pprt,
                "dst_pprt": kirana_pprt,
                "amount": 450.0,
                "ts": now_ts - 300,
            },
        )
        ingest1.raise_for_status()

        c1 = _tier_color(s1["risk_tier"])
        print(f"  src_pprt        : {DIM}{_short_pprt(ravi_pprt)}{RESET} (OPRF {ravi_eval_ms:.2f} ms)")
        print(f"  dst_pprt        : {DIM}{_short_pprt(kirana_pprt)}{RESET} (OPRF {kirana_eval_ms:.2f} ms)")
        print(f"  risk_tier       : {BOLD}{c1}{s1['risk_tier']}{RESET} (score={s1['risk_score']:.4f}, taint={s1['graph_context']['taint_score']:.2f})")
        print(f"  intervention    : {s1['intervention_mode']} (cooling_off={s1['cooling_off_seconds']}s, safe_cap={s1['safe_amount_cap']})")
        print(f"  latency_ms      : {s1['latency_ms']:.2f} ms (HTTP {s1_http_ms:.1f} ms)")
        print(f"  reason_codes    : {s1['reason_codes']}")
        time.sleep(pause)

        # Step 2: Hop 1 (Victim -> Mule Account A at Bank 1)
        print(f"\n{BOLD}{YELLOW}[STEP 2/6] Hop 1 (Victim -> Mule A @ Bank 1): victim.elder@oksbi -> mule.alpha@upi (INR 48,500){RESET}")
        t_h1 = time.perf_counter()
        hop1 = client.post(
            "/v1/tx/ingest",
            json={
                "tx_id": f"TX-HOP1-{now_ts}",
                "src_pprt": victim_pprt,
                "dst_pprt": mule_a_pprt,
                "amount": 48500.0,
                "ts": now_ts - 210,
                "is_fraud": True,
            },
        )
        hop1.raise_for_status()
        h1 = hop1.json()
        h1_ms = (time.perf_counter() - t_h1) * 1000.0
        print(f"  src_pprt        : {DIM}{_short_pprt(victim_pprt)}{RESET}")
        print(f"  dst_pprt        : {DIM}{_short_pprt(mule_a_pprt)}{RESET}")
        print(f"  taint_update    : receiver_taint={RED}{h1['receiver_taint']:.4f}{RESET} (decay={h1['taint_decay_factor']}x)")
        print(f"  latency_ms      : {h1_ms:.1f} ms")
        time.sleep(pause)

        # Step 3: Hop 2 (Rapid Passthrough -> Mule B at Bank 2)
        print(f"\n{BOLD}{YELLOW}[STEP 3/6] Hop 2 (Rapid Passthrough -> Mule B @ Bank 2): mule.alpha@upi -> mule.b@upi (INR 47,000){RESET}")
        t_h2 = time.perf_counter()
        hop2 = client.post(
            "/v1/tx/ingest",
            json={
                "tx_id": f"TX-HOP2-{now_ts}",
                "src_pprt": mule_a_pprt,
                "dst_pprt": mule_b_pprt,
                "amount": 47000.0,
                "ts": now_ts - 30,
            },
        )
        hop2.raise_for_status()
        h2 = hop2.json()
        h2_ms = (time.perf_counter() - t_h2) * 1000.0
        print(f"  src_pprt        : {DIM}{_short_pprt(mule_a_pprt)}{RESET} (taint={h2['sender_taint']:.4f})")
        print(f"  dst_pprt        : {DIM}{_short_pprt(mule_b_pprt)}{RESET} (taint={RED}{h2['receiver_taint']:.4f}{RESET}, 0.75x decay)")
        print(f"  latency_ms      : {h2_ms:.1f} ms")
        time.sleep(pause)

        # Step 4: Hop 3 (Pre-Payment Interception at Bank 3)
        print(f"\n{BOLD}{RED}[STEP 4/6] Hop 3 (Pre-Payment Interception @ Bank 3): customer -> mule.b@upi (INR 25,000){RESET}")
        t_score4 = time.perf_counter()
        score4 = client.post(
            "/v1/risk/score",
            json={"src_pprt": bank3_payer_pprt, "dst_pprt": mule_b_pprt, "amount": 25000.0, "ts": now_ts},
        )
        score4.raise_for_status()
        s4 = score4.json()
        s4_http_ms = (time.perf_counter() - t_score4) * 1000.0
        c4 = _tier_color(s4["risk_tier"])
        print(f"  src_pprt        : {DIM}{_short_pprt(bank3_payer_pprt)}{RESET}")
        print(f"  dst_pprt        : {DIM}{_short_pprt(mule_b_pprt)}{RESET} (OPRF {mule_b_eval_ms:.2f} ms)")
        print(f"  risk_tier       : {BOLD}{c4}{s4['risk_tier']}{RESET} (score={s4['risk_score']:.4f}, taint={s4['graph_context']['taint_score']:.2f})")
        print(f"  intervention    : {BOLD}{RED}{s4['intervention_mode']} ({s4['cooling_off_seconds']}s buffer, safe_cap=INR {s4['safe_amount_cap']}){RESET}")
        print(f"  latency_ms      : {s4['latency_ms']:.2f} ms (HTTP {s4_http_ms:.1f} ms)")
        print(f"  reason_codes    : {s4['reason_codes']}")
        time.sleep(pause)

        # Step 5: Sleeper Mule Z-Score + Shared Device Detection
        print(f"\n{BOLD}{RED}[STEP 5/6] Sleeper Mule D Regime Spike: customer -> sleeper.mule@upi (INR 7,500 vs INR 350 baseline){RESET}")
        t_score5 = time.perf_counter()
        score5 = client.post(
            "/v1/risk/score",
            json={"src_pprt": bank3_payer_pprt, "dst_pprt": sleeper_pprt, "amount": 7500.0, "ts": now_ts},
        )
        score5.raise_for_status()
        s5 = score5.json()
        s5_http_ms = (time.perf_counter() - t_score5) * 1000.0
        c5 = _tier_color(s5["risk_tier"])
        print(f"  dst_pprt        : {DIM}{_short_pprt(sleeper_pprt)}{RESET} (OPRF {sleeper_eval_ms:.2f} ms)")
        print(f"  risk_tier       : {BOLD}{c5}{s5['risk_tier']}{RESET} (score={s5['risk_score']:.4f}, z_spike={s5['graph_metrics']['z_spike_ratio']}x)")
        print(f"  intervention    : {BOLD}{RED}{s5['intervention_mode']} ({s5['cooling_off_seconds']}s buffer, safe_cap=INR {s5['safe_amount_cap']}){RESET}")
        print(f"  latency_ms      : {s5['latency_ms']:.2f} ms (HTTP {s5_http_ms:.1f} ms)")
        print(f"  reason_codes    : {s5['reason_codes']}")
        time.sleep(pause)

        # Step 6: Tamper-Evident Branch Revocation + Audit Log Verification
        print(f"\n{BOLD}{CYAN}[STEP 6/6] DPIP Branch Revocation & Hash-Chained Audit: sleeper.mule@upi{RESET}")
        rev_resp = client.post(
            "/v1/branch/revoke",
            json={
                "payee": "sleeper.mule@upi",
                "emp_id": "BM-4091",
                "emp_name": "Anita Deshmukh",
                "branch_ifsc": "SBIN0004091",
                "evidence_note": "In-branch KYC re-verified; genuine salary credit spike confirmed.",
            },
        )
        rev_resp.raise_for_status()
        rev = rev_resp.json()
        audit_resp = client.get("/v1/branch/audit")
        audit_resp.raise_for_status()
        audit = audit_resp.json()
        print(f"  revoked_pprt    : {DIM}{_short_pprt(rev['pprt'])}{RESET}")
        print(f"  updated_state   : taint={rev['taint_score']}, trust_shield={rev['trust_shield']}")
        print(f"  entry_hash      : {DIM}{rev['audit_entry']['entry_hash'][:24]}...{RESET} (chain_valid={audit['chain_valid']}, count={audit['count']})")

        # Snapshot check
        graph_resp = client.get("/v1/graph")
        graph_resp.raise_for_status()
        g = graph_resp.json()
        print(
            f"\n{BOLD}{GREEN}[DONE]{RESET} Graph snapshot has {len(g.get('nodes', []))} nodes "
            f"and {len(g.get('edges', []))} edges.\n"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Replay VajraSense 4-step RBIH FIH26 fraud demo.")
    parser.add_argument(
        "--local",
        action="store_true",
        help=f"Target local server ({LOCAL_BASE_URL}) instead of {DEFAULT_BASE_URL}.",
    )
    parser.add_argument(
        "--url",
        default=None,
        help="Optional explicit backend base URL override.",
    )
    parser.add_argument(
        "--pause",
        type=float,
        default=PAUSE_SECONDS,
        help="Pause in seconds between demo steps (default: 1.5).",
    )
    args = parser.parse_args()
    target_url = args.url or (LOCAL_BASE_URL if args.local else DEFAULT_BASE_URL)
    run_replay(target_url, pause=args.pause)


if __name__ == "__main__":
    main()
