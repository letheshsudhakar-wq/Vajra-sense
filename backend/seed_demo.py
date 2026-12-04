from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

import redis.asyncio as aioredis
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as backend_main  # noqa: E402

ENV_PATH = BACKEND_DIR / ".env"


async def seed_personas() -> None:
    load_dotenv(dotenv_path=ENV_PATH, override=False, encoding="utf-8-sig")

    redis_url = os.getenv("REDIS_URL", "")
    oprf_secret_raw = os.getenv("OPRF_SECRET_KEY", "")
    if not redis_url:
        raise RuntimeError("REDIS_URL is missing in backend/.env")
    if not oprf_secret_raw:
        raise RuntimeError("OPRF_SECRET_KEY is missing in backend/.env")

    oprf_scalar = backend_main._load_oprf_scalar(oprf_secret_raw)
    client = aioredis.from_url(
        redis_url,
        encoding="utf-8",
        decode_responses=True,
        socket_connect_timeout=10,
        socket_timeout=10,
    )

    try:
        pong = await client.ping()
        if not pong:
            raise RuntimeError("Failed to ping Upstash Redis")

        seeded = await backend_main.seed_demo_personas(client, scalar=oprf_scalar)
        print("=== VajraSense Demo Persona Seed (ristretto255-SHA512 PPRT) ===")
        for item in seeded:
            m = item["fields"]
            print(f"\n{item['name']}")
            print(f"  Raw Identifier : {item['identifier']}")
            print(f"  PPRT Hex       : {item['pprt_hex']}")
            print(f"  Redis Key      : {item['redis_key']}")
            print(
                f"  Seeded Fields  : taint={m['taint']}, "
                f"hop_distance={m['hop_distance']}, "
                f"trust_shield={m['trust_shield']}, "
                f"inflow_15m={m['inflow_15m']}, "
                f"outflow_15m={m['outflow_15m']}"
            )
            print(f"  Target Tier    : {item['expected_risk']}")

        print(f"\nSeeded {len(seeded)} personas into Upstash Redis successfully.")
    finally:
        await client.aclose()


if __name__ == "__main__":
    asyncio.run(seed_personas())
