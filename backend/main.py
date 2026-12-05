from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import math
import os
import random
import time
import uuid
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Literal, Optional

import joblib
import nacl.bindings
import numpy as np
import redis.asyncio as aioredis
from dotenv import load_dotenv
from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

logger = logging.getLogger("vajrasense")

# Load backend/.env (utf-8-sig handles optional UTF-8 BOM without altering .env).
BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
MODEL_PATH = BASE_DIR / "model_lgbm.joblib"
load_dotenv(dotenv_path=ENV_PATH, override=False, encoding="utf-8-sig")

DEFAULT_FEATURE_COLS = [
    "taint_score",
    "passthrough_ratio",
    "tx_velocity_per_hour",
    "round_amount_ratio",
    "night_tx_ratio",
    "counterparty_diversity",
    "tenure_days",
    "is_merchant_acct",
    "trust_shield_score",
    "total_tx_count",
    "avg_tx_amount",
]

REDIS_URL = os.getenv("REDIS_URL", "")
OPRF_SECRET_KEY_RAW = os.getenv("OPRF_SECRET_KEY", "")

# Risk added for a payee with no transaction history in the exchange. A rule, not a model
# output: it keeps an unknown payee out of the "proven safe" band without inventing data.
# 0.20 alone stays LOW; with a high amount or risky payer context it reaches MEDIUM.
UNSEEN_PAYEE_BASELINE = 0.20
# Mule model scores, loaded by load_mule_scores.py (keyed by PPRT; outside vajra:* so demo reset keeps them).
MULE_KEY = "vajra-model:mule"
MULE_META_KEY = "vajra-model:mule:meta"
MULE_FIELD_HEX = 32
MULE_META_TTL_S = 60.0
# Each bank sets its own mule threshold and how long it freezes a mule's debits (RBIH: 1-2 hours).
# Outside vajra:* so a demo reset keeps the banks' choices.
BANK_POLICY_KEY = "vajra-config:bank-policy"
FREEZE_MIN_MINUTES = 60
FREEZE_MAX_MINUTES = 120
DEFAULT_FREEZE_MINUTES = 60

TAINT_DECAY = 0.75
TAINT_EPSILON = 0.01
# Live mule-ring detection: follow money as it is forwarded from account to account.
RING_WINDOW_S = 1800          # a relay counts if the money arrived within the last 30 minutes
RELAY_MIN_SHARE = 0.5         # forwarding at least half of a recent inflow counts as relaying it
RELAY_MIN_AMOUNT = 1000.0     # ignore small change
RING_ALERT_RELAYS = 2         # victim -> A -> B -> C: A and B relayed = ring
RING_HOLD_TAINT = 0.9
RING_MEMBER_TAINT = 0.85
RINGS_ACTIVE_KEY = "vajra:rings:active"
HUB_MIN_DEGREE = 25           # accounts with more counterparties than this are hubs (merchants)
MAX_TAINT_HOPS = 6
RECENT_EVENTS_KEY = "vajra:events:recent"
AUDIT_REVOCATIONS_KEY = "vajra:audit:revocations"
CASCADE_CONFIG_KEY = "vajra:config:cascade_enabled"
MAX_RECENT_EVENTS = 100

# ---------------------------------------------------------------------------
# Ristretto255 (RFC 9496) & OPRF(ristretto255, SHA-512) (RFC 9497)
# Uses PyNaCl's libsodium scalar arithmetic (nacl.bindings.crypto_core_ed25519_*)
# ---------------------------------------------------------------------------

_P = (1 << 255) - 19
_L = (1 << 252) + 27742317777372353535851937790883648493


def _modp(x: int) -> int:
    return x % _P


def _invp(x: int) -> int:
    return pow(x % _P, _P - 2, _P)


def _is_negative(x: int) -> bool:
    return (x % _P) & 1 == 1


def _ct_abs(x: int) -> int:
    x = x % _P
    return (-x) % _P if _is_negative(x) else x


_D = _modp(-121665 * _invp(121666))
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)
_D_MINUS_ONE_SQ = _modp((_D - 1) * (_D - 1))
_ONE_MINUS_D_SQ = _modp((1 - _D * _D))


def _sqrt_ratio_m1(u: int, v: int) -> tuple[bool, int]:
    u = _modp(u)
    v = _modp(v)
    v3 = _modp(v * v * v)
    v7 = _modp(v3 * v3 * v)
    r = _modp(u * v3 * pow(_modp(u * v7), (_P - 5) // 8, _P))
    check = _modp(v * r * r)

    correct_sign_sqrt = check == u
    flipped_sign_sqrt = check == _modp(-u)
    flipped_sign_sqrt_i = check == _modp(-u * _SQRT_M1)

    if flipped_sign_sqrt or flipped_sign_sqrt_i:
        r = _modp(r * _SQRT_M1)

    r = _ct_abs(r)
    was_square = correct_sign_sqrt or flipped_sign_sqrt
    return was_square, r


def _compute_ristretto_constants() -> tuple[int, int]:
    # INVSQRT_A_MINUS_D = sqrt(1 / (a - d)), where a = -1 on Ed25519
    ok1, invsqrt_a_minus_d = _sqrt_ratio_m1(1, _modp(-1 - _D))
    if not ok1:
        raise RuntimeError("Failed to compute INVSQRT_A_MINUS_D")
    # SQRT_AD_MINUS_ONE = sqrt(a*d - 1) = sqrt(-d - 1)
    ok2, sqrt_ad_minus_one = _sqrt_ratio_m1(_modp(-_D - 1), 1)
    if not ok2:
        raise RuntimeError("Failed to compute SQRT_AD_MINUS_ONE")
    return invsqrt_a_minus_d, sqrt_ad_minus_one


_INVSQRT_A_MINUS_D, _SQRT_AD_MINUS_ONE = _compute_ristretto_constants()

# Extended twisted Edwards point: (X, Y, Z, T) with X*Y = Z*T mod p
Point = tuple[int, int, int, int]
_IDENTITY: Point = (0, 1, 1, 0)


def _point_add(p1: Point, p2: Point) -> Point:
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = _modp((y1 - x1) * (y2 - x2))
    b = _modp((y1 + x1) * (y2 + x2))
    c = _modp(2 * _D * t1 * t2)
    d = _modp(2 * z1 * z2)
    e = _modp(b - a)
    f = _modp(d - c)
    g = _modp(d + c)
    h = _modp(b + a)
    return (_modp(e * f), _modp(g * h), _modp(f * g), _modp(e * h))


def _point_double(p: Point) -> Point:
    x1, y1, z1, _ = p
    a = _modp(x1 * x1)
    b = _modp(y1 * y1)
    c = _modp(2 * z1 * z1)
    d = _modp(-a)  # a_curve = -1
    e = _modp((x1 + y1) * (x1 + y1) - a - b)
    g = _modp(d + b)
    f = _modp(g - c)
    h = _modp(d - b)
    return (_modp(e * f), _modp(g * h), _modp(f * g), _modp(e * h))


def _point_scalarmult(scalar_bytes: bytes, p: Point) -> Point:
    if len(scalar_bytes) != 32:
        raise ValueError("Scalar must be 32 bytes")
    k = int.from_bytes(scalar_bytes, "little")
    acc = _IDENTITY
    cur = p
    for bit in range(256):
        if (k >> bit) & 1:
            acc = _point_add(acc, cur)
        cur = _point_double(cur)
    return acc


def ristretto255_decode(data: bytes) -> Point:
    if len(data) != 32:
        raise ValueError("Ristretto255 element must be exactly 32 bytes")
    s = int.from_bytes(data, "little")
    if s >= _P or _is_negative(s):
        raise ValueError("Non-canonical Ristretto255 encoding")

    ss = _modp(s * s)
    u1 = _modp(1 - ss)
    u2 = _modp(1 + ss)
    u2_sq = _modp(u2 * u2)

    v = _modp(-(_D * u1 * u1) - u2_sq)
    was_square, invsqrt = _sqrt_ratio_m1(1, _modp(v * u2_sq))

    den_x = _modp(invsqrt * u2)
    den_y = _modp(invsqrt * den_x * v)

    x = _ct_abs(_modp(2 * s * den_x))
    y = _modp(u1 * den_y)
    t = _modp(x * y)

    if (not was_square) or _is_negative(t) or y == 0:
        raise ValueError("Invalid Ristretto255 point")

    return (x, y, 1, t)


def ristretto255_encode(p: Point) -> bytes:
    x, y, z, t = p
    u1 = _modp((z + y) * (z - y))
    u2 = _modp(x * y)
    _, invsqrt = _sqrt_ratio_m1(1, _modp(u1 * u2 * u2))
    den1 = _modp(invsqrt * u1)
    den2 = _modp(invsqrt * u2)
    z_inv = _modp(den1 * den2 * t)
    ix = _modp(x * _SQRT_M1)
    iy = _modp(y * _SQRT_M1)
    enchanted_denominator = _modp(den1 * _INVSQRT_A_MINUS_D)

    rotate = _is_negative(_modp(t * z_inv))
    if rotate:
        x_sel, y_sel, den_inv = iy, ix, enchanted_denominator
    else:
        x_sel, y_sel, den_inv = x, y, den2

    if _is_negative(_modp(x_sel * z_inv)):
        y_sel = _modp(-y_sel)

    s = _ct_abs(_modp((z - y_sel) * den_inv))
    return s.to_bytes(32, "little")


def _ristretto_map(t: int) -> Point:
    r = _modp(_SQRT_M1 * t * t)
    u = _modp((r + 1) * _ONE_MINUS_D_SQ)
    c = _modp(-1)
    v = _modp((c - r * _D) * (r + _D))

    was_square, s = _sqrt_ratio_m1(u, v)
    s_prime = _modp(-_ct_abs(_modp(s * t)))
    if not was_square:
        s = s_prime
        c = r

    n = _modp(c * (r - 1) * _D_MINUS_ONE_SQ - v)
    w0 = _modp(2 * s * v)
    w1 = _modp(n * _SQRT_AD_MINUS_ONE)
    w2 = _modp(1 - s * s)
    w3 = _modp(1 + s * s)
    return (_modp(w0 * w3), _modp(w2 * w1), _modp(w1 * w3), _modp(w0 * w2))


def ristretto255_from_uniform_bytes(uniform_64: bytes) -> Point:
    if len(uniform_64) != 64:
        raise ValueError("Expected 64 uniform bytes")
    r0 = int.from_bytes(uniform_64[:32], "little") & ((1 << 255) - 1)
    r1 = int.from_bytes(uniform_64[32:], "little") & ((1 << 255) - 1)
    return _point_add(_ristretto_map(r0), _ristretto_map(r1))


def _expand_message_xmd_sha512(msg: bytes, dst: bytes, len_in_bytes: int) -> bytes:
    b_in_bytes = 64
    r_in_bytes = 128
    ell = math.ceil(len_in_bytes / b_in_bytes)
    if ell > 255 or len(dst) > 255:
        raise ValueError("Invalid expand_message_xmd parameters")
    dst_prime = dst + bytes([len(dst)])
    z_pad = bytes(r_in_bytes)
    l_i_b_str = len_in_bytes.to_bytes(2, "big")
    msg_prime = z_pad + msg + l_i_b_str + b"\x00" + dst_prime
    b0 = hashlib.sha512(msg_prime).digest()
    b1 = hashlib.sha512(b0 + b"\x01" + dst_prime).digest()
    blocks = [b1]
    for i in range(2, ell + 1):
        xored = bytes(a ^ b for a, b in zip(b0, blocks[-1]))
        blocks.append(hashlib.sha512(xored + bytes([i]) + dst_prime).digest())
    return b"".join(blocks)[:len_in_bytes]


_OPRF_CONTEXT_DST = b"HashToGroup-OPRFV1-\x00-ristretto255-SHA512"


def oprf_hash_to_group(msg: bytes) -> Point:
    uniform = _expand_message_xmd_sha512(msg, _OPRF_CONTEXT_DST, 64)
    return ristretto255_from_uniform_bytes(uniform)


def oprf_finalize(msg: bytes, evaluated_bytes: bytes) -> bytes:
    hash_input = (
        len(msg).to_bytes(2, "big")
        + msg
        + len(evaluated_bytes).to_bytes(2, "big")
        + evaluated_bytes
        + b"Finalize"
    )
    return hashlib.sha512(hash_input).digest()


def _load_oprf_scalar(raw_key: str) -> bytes:
    if not raw_key:
        raise RuntimeError("OPRF_SECRET_KEY is not configured in environment")
    cleaned = raw_key.strip()
    try:
        key_bytes = bytes.fromhex(cleaned)
    except ValueError:
        try:
            key_bytes = base64.b64decode(cleaned, validate=True)
        except Exception:
            key_bytes = hashlib.sha512(cleaned.encode("utf-8")).digest()

    if len(key_bytes) == 32:
        # Reduce 32-byte key modulo group order L via PyNaCl's 64-byte scalar reducer.
        scalar = nacl.bindings.crypto_core_ed25519_scalar_reduce(key_bytes + b"\x00" * 32)
    elif len(key_bytes) == 64:
        scalar = nacl.bindings.crypto_core_ed25519_scalar_reduce(key_bytes)
    else:
        digest = hashlib.sha512(key_bytes).digest()
        scalar = nacl.bindings.crypto_core_ed25519_scalar_reduce(digest)

    if scalar == b"\x00" * 32:
        scalar = nacl.bindings.crypto_core_ed25519_scalar_reduce(
            hashlib.sha512(key_bytes + b"vajra-oprf-fallback").digest()
        )
    return scalar


def _decode_point_input(encoded: str) -> tuple[bytes, Literal["hex", "base64"]]:
    s = encoded.strip()
    if len(s) == 64:
        try:
            return bytes.fromhex(s), "hex"
        except ValueError:
            pass
    try:
        raw = base64.b64decode(s, validate=True)
        if len(raw) == 32:
            return raw, "base64"
    except Exception:
        pass
    try:
        raw = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
        if len(raw) == 32:
            return raw, "base64"
    except Exception:
        pass
    raise HTTPException(
        status_code=400,
        detail="blinded_element must be a 32-byte hex (64 chars) or base64 encoded ristretto255 point",
    )


# ---------------------------------------------------------------------------
# Application State & Event Bus
# ---------------------------------------------------------------------------


class EventBroadcaster:
    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._recent: deque[dict[str, Any]] = deque(maxlen=MAX_RECENT_EVENTS)

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    def recent_events(self) -> list[dict[str, Any]]:
        return list(self._recent)

    async def publish(
        self,
        event_type: str,
        payload: dict[str, Any],
        redis_client: Optional[aioredis.Redis] = None,
    ) -> dict[str, Any]:
        event = {
            "id": str(uuid.uuid4()),
            "type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": payload,
        }
        self._recent.append(event)

        if redis_client is not None:
            try:
                await redis_client.lpush(RECENT_EVENTS_KEY, json.dumps(event))
                await redis_client.ltrim(RECENT_EVENTS_KEY, 0, MAX_RECENT_EVENTS - 1)
            except Exception:
                pass

        for q in list(self._subscribers):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                pass

        return event


broadcaster = EventBroadcaster()
redis_client: Optional[aioredis.Redis] = None
oprf_scalar: bytes = b""
ml_model_bundle: Optional[dict[str, Any]] = None


def _load_ml_model() -> Optional[dict[str, Any]]:
    if not MODEL_PATH.exists():
        logger.warning("ML model not found at %s; using heuristic risk scoring fallback.", MODEL_PATH)
        return None
    try:
        bundle = joblib.load(MODEL_PATH)
        if not isinstance(bundle, dict) or "model" not in bundle:
            logger.warning("Unexpected model bundle format at %s; using heuristic fallback.", MODEL_PATH)
            return None
        return {
            "model": bundle["model"],
            "feature_cols": list(bundle.get("feature_cols") or DEFAULT_FEATURE_COLS),
            "high_threshold": float(bundle.get("high_threshold", 0.05)),
        }
    except Exception as exc:
        logger.warning("Failed to load %s (%s); using heuristic fallback.", MODEL_PATH, exc)
        return None


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    global redis_client, oprf_scalar, ml_model_bundle
    oprf_scalar = _load_oprf_scalar(OPRF_SECRET_KEY_RAW)
    ml_model_bundle = _load_ml_model()
    if REDIS_URL:
        redis_client = aioredis.from_url(
            REDIS_URL,
            encoding="utf-8",
            decode_responses=True,
            socket_connect_timeout=5,
            socket_timeout=5,
            health_check_interval=30,
        )
    try:
        yield
    finally:
        if redis_client is not None:
            await redis_client.aclose()
            redis_client = None


app = FastAPI(
    title="VajraSense API",
    description="Cross-bank UPI fraud prevention backend with ristretto255 OPRF, graph taint propagation, and SSE.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------


class OPRFEvaluateRequest(BaseModel):
    blinded_element: Optional[str] = Field(
        default=None,
        description="Base64 or hex encoded 32-byte blinded ristretto255 element.",
    )
    input: Optional[str] = Field(
        default=None,
        description="Optional plaintext identifier (e.g., UPI VPA) for server-side HashToGroup + evaluation.",
    )
    encoding: Optional[Literal["base64", "hex"]] = Field(
        default=None,
        description="Preferred output encoding for evaluated_element (defaults to matching input or base64).",
    )

    @model_validator(mode="after")
    def validate_one_present(self) -> "OPRFEvaluateRequest":
        if not self.blinded_element and not self.input:
            raise ValueError("Provide either 'blinded_element' or 'input'")
        return self


class OPRFEvaluateResponse(BaseModel):
    ciphersuite: str = "ristretto255-SHA512"
    mode: Literal["blind", "direct"]
    evaluated_element: str
    eval_ms: float
    evaluated_element_b64: str
    evaluated_element_hex: str
    oprf_output_hex: Optional[str] = None


class RiskScoreRequest(BaseModel):
    # Frontend schema fields
    src_pprt: Optional[str] = Field(default=None, description="Payer PPRT hex token.")
    dst_pprt: Optional[str] = Field(default=None, description="Payee PPRT hex token.")
    ts: Optional[int] = Field(default=None, description="Unix timestamp in seconds.")
    # Legacy schema fields
    payee: Optional[str] = Field(default=None, description="Payee VPA, account ID, or OPRF token.")
    payer: Optional[str] = Field(default=None, description="Optional payer VPA or account ID.")
    amount: float = Field(default=0.0, ge=0.0, description="Transaction amount in INR.")
    oprf_token: Optional[str] = Field(
        default=None,
        description="Optional pre-computed OPRF token to look up cross-bank taint.",
    )
    is_new_payee: bool = Field(default=False, description="Whether payee is unseen by payer.")
    context: Optional[dict[str, Any]] = Field(
        default=None,
        description="Optional payer context (first_time_payee, source, active_call, name_matches_listing).",
    )

    @model_validator(mode="after")
    def validate_target_present(self) -> "RiskScoreRequest":
        if not (self.dst_pprt and self.dst_pprt.strip()) and not (self.payee and self.payee.strip()):
            raise ValueError("Provide either 'dst_pprt' or 'payee'")
        return self


class RiskGraphContext(BaseModel):
    hops_to_flagged: Optional[int] = None
    passthrough_ratio_15m: float
    taint_score: float


class RiskScoreResponse(BaseModel):
    # Frontend contract fields
    dst_pprt: str
    risk_score: float
    risk_tier: Literal["LOW", "MEDIUM", "HIGH", "UNKNOWN"]
    cooling_off_seconds: int
    safe_amount_cap: Optional[float] = None
    intervention_mode: Literal["ALLOW", "COOLING_OFF_5S", "COOLING_OFF_60S_CAP"] = "ALLOW"
    notify_trusted_contact: bool = False
    latency_ms: float
    reason_codes: list[str]
    graph_context: RiskGraphContext
    # Legacy backwards-compatible fields
    payee: Optional[str] = None
    oprf_token: Optional[str] = None
    risk_level: Optional[str] = None
    recommended_action: Optional[str] = None
    taint_score: Optional[float] = None
    hop_distance: Optional[int] = None
    graph_metrics: Optional[dict[str, Any]] = None
    reasons: Optional[list[str]] = None


class TxIngestRequest(BaseModel):
    tx_id: Optional[str] = Field(default=None, description="Unique transaction ID.")
    # Frontend schema fields
    src_pprt: Optional[str] = Field(default=None, description="Sender PPRT hex token.")
    dst_pprt: Optional[str] = Field(default=None, description="Receiver PPRT hex token.")
    ts: Optional[int] = Field(default=None, description="Unix timestamp in seconds.")
    # Legacy / convenience schema fields
    sender: Optional[str] = Field(default=None, description="Sender VPA, account ID, or token.")
    receiver: Optional[str] = Field(default=None, description="Receiver VPA, account ID, or token.")
    payer: Optional[str] = Field(default=None, description="Optional payer VPA, account ID, or token.")
    payee: Optional[str] = Field(default=None, description="Optional payee VPA, account ID, or token.")
    amount: float = Field(..., ge=0.0, description="Transaction amount.")
    is_fraud: bool = Field(
        default=False,
        description="Marks receiver as a confirmed fraud/mule source (taint=1.0) and propagates 0.75x downstream.",
    )
    source_taint: Optional[float] = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description="Optional explicit taint score [0.0, 1.0] applied at the receiver before 0.75x hop propagation.",
    )
    mulehunter_flag: Optional[bool] = Field(
        default=None,
        description="Optional RBIH MuleHunter.ai intra-bank flag on the receiver.",
    )
    device_account_count: Optional[int] = Field(
        default=None,
        ge=1,
        description="Number of distinct UPI accounts observed on the receiver's device.",
    )
    baseline_avg_amount: Optional[float] = Field(
        default=None,
        ge=0.0,
        description="Historical baseline average transaction amount for the receiver.",
    )
    tenure_days: Optional[float] = Field(
        default=None,
        ge=0.0,
        description="Account tenure in days for sleeper-mule regime shift detection.",
    )
    max_hops: int = Field(default=MAX_TAINT_HOPS, ge=1, le=12)
    force_cascade: Optional[bool] = Field(
        default=None,
        description="Optional per-request override for the 3-layer mule distribution cascade.",
    )
    risk_score: Optional[float] = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description="Optional pre-PIN assessed risk score [0.0, 1.0].",
    )
    risk_tier: Optional[Literal["LOW", "MEDIUM", "HIGH", "UNKNOWN"]] = Field(
        default=None,
        description="Optional pre-PIN assessed risk tier (LOW | MEDIUM | HIGH | UNKNOWN).",
    )
    reasons: Optional[list[str]] = Field(
        default=None,
        description="Optional pre-PIN risk reason codes or explanations.",
    )
    is_new_payee: bool = Field(
        default=False,
        description="Whether payee is unseen by payer.",
    )
    context: Optional[dict[str, Any]] = Field(
        default=None,
        description="Optional payer context (first_time_payee, source, active_call, name_matches_listing).",
    )
    metadata: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_endpoints_present(self) -> "TxIngestRequest":
        src = (self.src_pprt or self.sender or self.payer or "").strip()
        dst = (self.dst_pprt or self.receiver or self.payee or "").strip()
        if not dst:
            raise ValueError("Provide destination ('dst_pprt', 'receiver', or 'payee')")
        if not src and not (self.payee and self.payee.strip()):
            raise ValueError("Provide both source ('src_pprt' or 'sender') and destination ('dst_pprt' or 'receiver')")
        return self


class TaintedNodeUpdate(BaseModel):
    node: str
    previous_taint: float
    new_taint: float
    hop: int


class TxIngestResponse(BaseModel):
    status: str = "accepted"
    tx_id: str
    src_pprt: str
    dst_pprt: str
    sender: str
    receiver: str
    amount: float
    taint_decay_factor: float = TAINT_DECAY
    sender_taint: float
    receiver_taint: float
    propagated_nodes: list[TaintedNodeUpdate]
    held: bool = False
    ring: Optional[dict[str, Any]] = None
    cascade_tx_ids: list[str] = Field(default_factory=list)
    dpip_freeze: Optional[dict[str, Any]] = None
    home_bank_alert: Optional[dict[str, Any]] = None


class DemoResetRequest(BaseModel):
    enable_cascade: bool = Field(
        default=False,
        description="Whether 3-layer mule distribution cascade is enabled after reset (defaults to False).",
    )


class DemoResetResponse(BaseModel):
    status: str = "ok"
    deleted_keys: int
    seeded_personas: int
    cascade_enabled: bool = False
    personas: list[dict[str, Any]]


class CascadeModeRequest(BaseModel):
    enabled: bool = Field(..., description="Enable or disable 3-layer mule cascade on Layer-1 ingestions.")


class CascadeModeResponse(BaseModel):
    cascade_enabled: bool


class BranchRevokeRequest(BaseModel):
    payee: str = Field(..., min_length=1, description="Payee VPA or 128-char hex PPRT.")
    emp_id: str = Field(..., min_length=1, description="Branch officer employee ID.")
    emp_name: str = Field(..., min_length=1, description="Branch officer full name.")
    branch_ifsc: str = Field(..., min_length=1, description="Bank branch IFSC code.")
    evidence_note: str = Field(..., min_length=1, description="Verification / revocation note.")


class BranchAuditEntry(BaseModel):
    prev_hash: str
    entry_hash: str
    pprt: str
    emp_id: str
    emp_name: str
    branch_ifsc: str
    evidence_note: str
    timestamp_utc: str


class BranchRevokeResponse(BaseModel):
    status: str = "revoked"
    pprt: str
    taint_score: float = 0.0
    trust_shield: float = 0.95
    audit_entry: BranchAuditEntry


class BranchAuditResponse(BaseModel):
    count: int
    chain_valid: bool
    entries: list[BranchAuditEntry]


class TokenPublishRequest(BaseModel):
    payee: str = Field(..., min_length=1, description="Payee VPA or 128-char hex PPRT.")
    bank_id: str = Field(..., min_length=1, description="Originating bank identifier (e.g., ICICI).")
    risk_band: str = Field(..., min_length=1, description="Risk band: high, medium, or low.")
    account_age_bucket: Optional[str] = Field(default=None, description="Account age bucket (e.g., <30d).")
    inflow_bucket: Optional[str] = Field(default=None, description="15m inflow bucket.")
    distinct_payers_bucket: Optional[str] = Field(default=None, description="Distinct payers bucket.")
    dormancy_flag: bool = Field(default=False)
    fanout_flag: bool = Field(default=False)


class TokenPublishResponse(BaseModel):
    status: str = "published"
    pprt: str
    bank_id: str
    risk_band: str
    taint_score: float


class VictimReportRequest(BaseModel):
    payee: str = Field(..., min_length=1, description="Reported payee VPA or 128-char hex PPRT.")
    reporter_bank: str = Field(..., min_length=1, description="Reporting bank identifier (e.g., SBI).")
    scam_type: str = Field(..., min_length=1, description="Scam typology (e.g., APP_QR_DEPOSIT).")
    notes: Optional[str] = Field(default=None, description="Optional incident notes.")


class VictimReportResponse(BaseModel):
    status: str = "reported"
    pprt: str
    taint_score: float = 1.0
    trust_shield: float = 0.0
    reporter_bank: str
    scam_type: str
    propagated_nodes: list[TaintedNodeUpdate]


class OnboardingScreenRequest(BaseModel):
    applicant_id: str = Field(..., min_length=1)
    mobile_hash: str = Field(..., min_length=1)
    device_id: str = Field(..., min_length=1)
    target_vpa: str = Field(..., min_length=1)
    bank_id: str = Field(..., min_length=1)
    accounts_opened_30d: int = Field(default=1, ge=0)


class OnboardingScreenResponse(BaseModel):
    decision: Literal["BLOCK_ACCOUNT_OPENING", "ALLOW_WITH_PROBATION", "ALLOW"]
    reason_codes: list[str]
    pprt: str


class DpipNotifyBankRequest(BaseModel):
    pprt: Optional[str] = Field(default=None, description="Target node PPRT.")
    payee: Optional[str] = Field(default=None, description="Target payee VPA or PPRT.")
    bank_id: Optional[str] = Field(default=None, description="Optional home bank ID override.")
    branch_ifsc: Optional[str] = Field(default=None, description="Optional branch IFSC override.")
    reason: Optional[str] = Field(
        default=None,
        description="Purpose-limited APP fraud freeze alert reason.",
    )

    @model_validator(mode="after")
    def validate_target_present(self) -> "DpipNotifyBankRequest":
        if not (self.pprt and self.pprt.strip()) and not (self.payee and self.payee.strip()):
            raise ValueError("Provide either 'pprt' or 'payee'")
        return self


class DpipNotifyBankResponse(BaseModel):
    status: str = "notified"
    alert_id: str
    pprt: str
    bank_id: str
    branch_ifsc: str
    masked_branch_ifsc: str
    dpdp_purpose: str
    timestamp_utc: str


class SimulateScenarioRequest(BaseModel):
    tier: Literal["LOW", "MEDIUM", "HIGH", "RANDOM", "LIVE_RING"] = "RANDOM"


class SimulateScenarioResponse(BaseModel):
    status: str = "simulated"
    requested_tier: str
    actual_tier: Literal["LOW", "MEDIUM", "HIGH", "LIVE_RING"]
    payee_pprt: str
    risk_score: float
    risk_tier: Literal["LOW", "MEDIUM", "HIGH", "UNKNOWN"]
    cooling_off_seconds: int
    safe_amount_cap: Optional[float] = None
    intervention_mode: str
    reason_codes: list[str]
    tx_ids: list[str]


_HOME_BANK_POOL: list[tuple[str, str]] = [
    ("SBI", "SBIN0001234"),
    ("ICICI", "ICIC0000412"),
    ("HDFC", "HDFC0000891"),
    ("AXIS", "UTIB0000406"),
    ("YESBANK", "YESB0000108"),
]

_VPA_HANDLE_TO_BANK: dict[str, tuple[str, str]] = {
    "oksbi": ("SBI", "SBIN0001234"),
    "okicici": ("ICICI", "ICIC0000412"),
    "okhdfc": ("HDFC", "HDFC0000891"),
    "okhdfcbank": ("HDFC", "HDFC0000891"),
    "ybl": ("YESBANK", "YESB0000108"),
    "okaxis": ("AXIS", "UTIB0000406"),
}


def _resolve_home_bank(
    node_id: str,
    bank_id: Optional[str] = None,
    branch_ifsc: Optional[str] = None,
    raw_identifier: Optional[str] = None,
) -> tuple[str, str]:
    handle_bank: Optional[str] = None
    handle_ifsc: Optional[str] = None
    if raw_identifier and "@" in raw_identifier:
        handle = raw_identifier.strip().lower().split("@", 1)[1]
        if handle in _VPA_HANDLE_TO_BANK:
            handle_bank, handle_ifsc = _VPA_HANDLE_TO_BANK[handle]

    idx = int(hashlib.sha256(node_id.encode("utf-8")).hexdigest()[:8], 16) % len(_HOME_BANK_POOL)
    default_bank, default_ifsc = _HOME_BANK_POOL[idx]
    resolved_bank = (bank_id or handle_bank or default_bank).strip().upper()
    if branch_ifsc and branch_ifsc.strip():
        resolved_ifsc = branch_ifsc.strip().upper()
    elif handle_ifsc and not bank_id:
        resolved_ifsc = handle_ifsc
    else:
        bank_map = {b: ifsc for b, ifsc in _HOME_BANK_POOL}
        resolved_ifsc = bank_map.get(resolved_bank, default_ifsc)
    return resolved_bank, resolved_ifsc


def _mask_ifsc(ifsc: str) -> str:
    cleaned = ifsc.strip().upper()
    return f"{cleaned[:4]}****{cleaned[-4:]}" if len(cleaned) >= 8 else cleaned


# ---------------------------------------------------------------------------
# Demo Persona Seed Definitions (shared with backend/seed_demo.py)
# ---------------------------------------------------------------------------

DEMO_PERSONAS_SPEC: list[dict[str, Any]] = [
    {
        "name": "Persona 0 (Demo Payer)",
        "identifier": "arjun.nair@okicici",
        "taint_score": 0.0,
        "trust_shield": 0.0,
        "hops_to_flagged": 99,
        "mule_layer": 0,
        "inflow_15m": 0.0,
        "outflow_15m": 0.0,
        "tx_count": 0,
        "tenure_days": 730.0,
        "baseline_avg_amount": 1500.0,
        "device_account_count": 1,
        "mulehunter_flag": False,
        "bank_id": "ICICI",
        "branch_ifsc": "ICIC0000412",
        "expected_risk": "LOW (Demo Origin Payer)",
    },
    {
        "name": "Persona 1 (Clean Merchant)",
        "identifier": "merchant@upi",
        "taint_score": 0.0,
        "trust_shield": 1.0,
        "hops_to_flagged": 99,
        "inflow_15m": 0.0,
        "outflow_15m": 0.0,
        "tx_count": 42,
        "tenure_days": 365.0,
        "baseline_avg_amount": 1200.0,
        "device_account_count": 1,
        "mulehunter_flag": False,
        "bank_id": "ICICI",
        "branch_ifsc": "ICIC0000412",
        "expected_risk": "LOW",
    },
    {
        "name": "Persona 2 (Compromised Mule B)",
        "identifier": "mule.b@upi",
        "taint_score": 0.92,
        "trust_shield": 0.0,
        "hops_to_flagged": 1,
        "mule_layer": 1,
        "inflow_15m": 45000.0,
        "outflow_15m": 43500.0,
        "tx_count": 18,
        "tenure_days": 14.0,
        "baseline_avg_amount": 2500.0,
        "device_account_count": 2,
        "mulehunter_flag": False,
        "bank_id": "HDFC",
        "branch_ifsc": "HDFC0000891",
        "expected_risk": "HIGH + 60s cooling-off & safe cap",
    },
    {
        "name": "Persona 3 (3-Hop Layering Node C)",
        "identifier": "layer.c@upi",
        "taint_score": 0.52,
        "trust_shield": 0.0,
        "hops_to_flagged": 3,
        "inflow_15m": 20000.0,
        "outflow_15m": 18500.0,
        "tx_count": 9,
        "tenure_days": 30.0,
        "baseline_avg_amount": 2200.0,
        "device_account_count": 1,
        "mulehunter_flag": False,
        "bank_id": "AXIS",
        "branch_ifsc": "UTIB0000406",
        "expected_risk": "MEDIUM + 8s cooling-off",
    },
    {
        "name": "Persona 4 (Innocent High-Volume Grocery Store)",
        "identifier": "kirana.store@upi",
        "taint_score": 0.25,
        "trust_shield": 1.0,
        "hops_to_flagged": 4,
        "inflow_15m": 85000.0,
        "outflow_15m": 81000.0,
        "tx_count": 124,
        "tenure_days": 540.0,
        "baseline_avg_amount": 685.0,
        "device_account_count": 1,
        "mulehunter_flag": False,
        "bank_id": "SBI",
        "branch_ifsc": "SBIN0001234",
        "expected_risk": "LOW (Trust Shield)",
    },
    {
        "name": "Persona 5 (Sleeper Mule D)",
        "identifier": "sleeper.mule@upi",
        "taint_score": 0.78,
        "trust_shield": 0.0,
        "hops_to_flagged": 2,
        "mule_layer": 1,
        "inflow_15m": 18000.0,
        "outflow_15m": 17200.0,
        "tx_count": 14,
        "tenure_days": 540.0,
        "baseline_avg_amount": 350.0,
        "device_account_count": 4,
        "mulehunter_flag": False,
        "bank_id": "SBI",
        "branch_ifsc": "SBIN0004091",
        "expected_risk": "HIGH (Sleeper Z-Score + Shared Device + 60s cap)",
    },
    {
        "name": "Layer 2 Aggregator Mule C",
        "identifier": "mule.c@upi",
        "taint_score": 0.69,
        "trust_shield": 0.0,
        "hops_to_flagged": 2,
        "mule_layer": 2,
        "inflow_15m": 22000.0,
        "outflow_15m": 19500.0,
        "tx_count": 11,
        "tenure_days": 21.0,
        "baseline_avg_amount": 1800.0,
        "device_account_count": 3,
        "mulehunter_flag": False,
        "bank_id": "AXIS",
        "branch_ifsc": "UTIB0000406",
        "expected_risk": "MEDIUM (Layer 2 Mule Aggregator)",
    },
    {
        "name": "Layer 2 Aggregator Mule D",
        "identifier": "mule.d@upi",
        "taint_score": 0.69,
        "trust_shield": 0.0,
        "hops_to_flagged": 2,
        "mule_layer": 2,
        "inflow_15m": 18000.0,
        "outflow_15m": 16000.0,
        "tx_count": 10,
        "tenure_days": 19.0,
        "baseline_avg_amount": 1500.0,
        "device_account_count": 3,
        "mulehunter_flag": False,
        "bank_id": "YESBANK",
        "branch_ifsc": "YESB0000108",
        "expected_risk": "MEDIUM (Layer 2 Mule Aggregator)",
    },
    {
        "name": "Layer 3 Kingpin Cash-Out E",
        "identifier": "kingpin.e@upi",
        "taint_score": 0.85,
        "trust_shield": 0.0,
        "hops_to_flagged": 3,
        "mule_layer": 3,
        "inflow_15m": 65000.0,
        "outflow_15m": 64000.0,
        "tx_count": 27,
        "tenure_days": 45.0,
        "baseline_avg_amount": 9000.0,
        "device_account_count": 5,
        "mulehunter_flag": True,
        "bank_id": "ICICI",
        "branch_ifsc": "ICIC0000412",
        "expected_risk": "HIGH (Layer 3 Cash-Out Kingpin)",
    },
]


# ---------------------------------------------------------------------------
# Redis & Graph Helpers
# ---------------------------------------------------------------------------


def _require_redis() -> aioredis.Redis:
    if redis_client is None:
        raise HTTPException(status_code=503, detail="Redis client not initialized")
    return redis_client


def _node_key(node_id: str) -> str:
    return f"vajra:node:{node_id}"


def _out_edges_key(node_id: str) -> str:
    return f"vajra:graph:out:{node_id}"


def _in_edges_key(node_id: str) -> str:
    return f"vajra:graph:in:{node_id}"


def _tx_key(tx_id: str) -> str:
    return f"vajra:tx:{tx_id}"


async def _is_cascade_enabled(r: aioredis.Redis) -> bool:
    try:
        return (await r.get(CASCADE_CONFIG_KEY)) == "1"
    except Exception:
        return False


def _derive_oprf_token(identifier: str, scalar: Optional[bytes] = None) -> str:
    global oprf_scalar
    if scalar is not None:
        active_scalar = scalar
    else:
        if not oprf_scalar and OPRF_SECRET_KEY_RAW:
            oprf_scalar = _load_oprf_scalar(OPRF_SECRET_KEY_RAW)
        active_scalar = oprf_scalar
    msg = identifier.strip().lower().encode("utf-8")
    point = oprf_hash_to_group(msg)
    evaluated = _point_scalarmult(active_scalar, point)
    evaluated_bytes = ristretto255_encode(evaluated)
    return oprf_finalize(msg, evaluated_bytes).hex()


async def seed_demo_personas(
    r: aioredis.Redis,
    scalar: Optional[bytes] = None,
) -> list[dict[str, Any]]:
    now_iso = datetime.now(timezone.utc).isoformat()
    seeded: list[dict[str, Any]] = []
    for persona in DEMO_PERSONAS_SPEC:
        pprt_hex = _derive_oprf_token(persona["identifier"], scalar=scalar)
        redis_key = _node_key(pprt_hex)
        mapping: dict[str, str] = {
            "taint": f"{persona['taint_score']:.6f}",
            "hop_distance": str(persona["hops_to_flagged"]),
            "tx_count": str(persona["tx_count"]),
            "total_received": f"{persona['inflow_15m']:.2f}",
            "total_sent": f"{persona['outflow_15m']:.2f}",
            "last_seen": now_iso,
            "taint_score": f"{persona['taint_score']:.6f}",
            "trust_shield": f"{persona['trust_shield']:.6f}",
            "hops_to_flagged": str(persona["hops_to_flagged"]),
            "inflow_15m": f"{persona['inflow_15m']:.2f}",
            "outflow_15m": f"{persona['outflow_15m']:.2f}",
            "tenure_days": str(persona.get("tenure_days", 180.0)),
            "baseline_avg_amount": f"{persona.get('baseline_avg_amount', 500.0):.2f}",
            "device_account_count": str(persona.get("device_account_count", 1)),
            "mulehunter_flag": "1" if persona.get("mulehunter_flag") else "0",
            "bank_id": str(persona.get("bank_id", "SBI")),
            "branch_ifsc": str(persona.get("branch_ifsc", "SBIN0001234")),
            "persona": persona["name"],
        }
        if "mule_layer" in persona:
            mapping["mule_layer"] = str(persona["mule_layer"])
        if persona["taint_score"] > 0.0:
            mapping["last_tainted_at"] = now_iso

        await r.hset(redis_key, mapping=mapping)
        seeded.append(
            {
                "name": persona["name"],
                "identifier": persona["identifier"],
                "pprt_hex": pprt_hex,
                "redis_key": redis_key,
                "expected_risk": persona["expected_risk"],
                "fields": mapping,
            }
        )
    return seeded


async def _get_node_state(r: aioredis.Redis, node_id: str) -> dict[str, Any]:
    data = await r.hgetall(_node_key(node_id))
    in_deg = await r.scard(_in_edges_key(node_id))
    out_deg = await r.scard(_out_edges_key(node_id))
    hop_raw = data.get("hop_distance") or data.get("hops_to_flagged")
    taint_raw = data.get("taint") or data.get("taint_score") or 0.0
    total_received = float(data.get("total_received", 0.0))
    total_sent = float(data.get("total_sent", 0.0))
    inflow_15m = float(data.get("inflow_15m", total_received))
    outflow_15m = float(data.get("outflow_15m", total_sent))
    return {
        "exists": bool(data),
        "bank_id": data.get("bank_id"),
        "taint": float(taint_raw),
        "hop_distance": int(hop_raw) if hop_raw is not None and hop_raw != "" else None,
        "trust_shield": float(data.get("trust_shield", 0.0)),
        "tx_count": int(data.get("tx_count", 0)),
        "total_received": total_received,
        "total_sent": total_sent,
        "inflow_15m": inflow_15m,
        "outflow_15m": outflow_15m,
        "in_degree": int(in_deg or 0),
        "out_degree": int(out_deg or 0),
        "tx_velocity_per_hour": float(data["tx_velocity_per_hour"]) if "tx_velocity_per_hour" in data else None,
        "round_amount_ratio": float(data["round_amount_ratio"]) if "round_amount_ratio" in data else None,
        "night_tx_ratio": float(data["night_tx_ratio"]) if "night_tx_ratio" in data else None,
        "counterparty_diversity": float(data["counterparty_diversity"]) if "counterparty_diversity" in data else None,
        "tenure_days": float(data["tenure_days"]) if "tenure_days" in data else None,
        "is_merchant_acct": float(data["is_merchant_acct"]) if "is_merchant_acct" in data else None,
        "mulehunter_flag": data.get("mulehunter_flag") == "1",
        "device_account_count": int(data.get("device_account_count", 1)),
        "baseline_avg_amount": float(data["baseline_avg_amount"]) if "baseline_avg_amount" in data else None,
        "probationary": data.get("probationary") == "1",
        "live_ring": data.get("live_ring") or None,
        "held": _hold_active(data),
        "hold_until": data.get("hold_until") if _hold_active(data) else None,
        "hold_reason": data.get("hold_reason") if _hold_active(data) else None,
        "last_seen": data.get("last_seen"),
    }


_mule_meta_cache: dict[str, Any] = {"at": 0.0, "meta": None}


async def _get_mule_meta(r: aioredis.Redis) -> Optional[dict[str, Any]]:
    now = time.monotonic()
    if now - _mule_meta_cache["at"] > MULE_META_TTL_S:
        raw = await r.get(MULE_META_KEY)
        _mule_meta_cache["meta"] = json.loads(raw) if raw else None
        _mule_meta_cache["at"] = now
    return _mule_meta_cache["meta"]


async def _get_mule_score(r: aioredis.Redis, pprt: str) -> Optional[dict[str, Any]]:
    """The mule model's score for this payee token, or None if the bank data has no account for it."""
    try:
        raw = await r.hget(MULE_KEY, pprt[:MULE_FIELD_HEX].lower())
        if not raw:
            return None
        meta = await _get_mule_meta(r) or {}
    except Exception as exc:  # a lookup failure must not block the payment check
        logger.warning("Mule score lookup failed (%s)", exc)
        return None
    rec = json.loads(raw)
    texts = meta.get("reason_text", {})
    codes = [c for c in (rec.get("r") or "").split("|") if c]
    cutoffs = meta.get("cutoffs") or {}
    return {
        "score": float(rec["s"]),
        "tier": rec["t"],
        "known_mule": bool(rec.get("k")),
        "reason_codes": codes,
        "reasons": [texts.get(c, c) for c in codes],
        "window": rec.get("w"),
        "high": float(cutoffs.get("high", 0.5)),
        "medium": float(cutoffs.get("medium", 0.05)),
        "model_created_utc": meta.get("model_created_utc"),
    }


def _mule_display_score(m: dict[str, Any]) -> float:
    """Map the calibrated mule probability onto the app's 0-1 scale so the model's own cut-offs
    land on the app's tier lines (MEDIUM 0.40, HIGH 0.75)."""
    if m["known_mule"]:
        return 0.95
    s, hi, med = m["score"], m["high"], min(m["medium"], m["high"])
    if s >= hi:
        return round(0.75 + 0.25 * min(1.0, (s - hi) / max(1.0 - hi, 1e-6)), 4)
    if s >= med:
        return round(0.40 + 0.35 * (s - med) / max(hi - med, 1e-6), 4)
    return round(0.40 * s / max(med, 1e-6), 4)


def _hold_active(data: dict[str, Any]) -> bool:
    """A freeze lasts as long as the account's bank chose; after hold_until it lifts by itself."""
    if data.get("hold") != "1":
        return False
    until = data.get("hold_until")
    try:
        return until is None or float(until) > time.time()
    except (TypeError, ValueError):
        return True


async def _get_bank_policy(r: aioredis.Redis, bank_id: Optional[str]) -> dict[str, Any]:
    """The bank's own mule threshold (on the calibrated mule probability) and freeze length.
    Default threshold: the model's HIGH cut-off (50% precision on out-of-time validation)."""
    bank = (bank_id or "").strip().upper() or "DEFAULT"
    meta = await _get_mule_meta(r) or {}
    default_th = float((meta.get("cutoffs") or {}).get("high", 0.5))
    raw = await r.hget(BANK_POLICY_KEY, bank)
    if raw:
        pol = json.loads(raw)
        return {"bank_id": bank, "mule_threshold": float(pol["mule_threshold"]),
                "freeze_minutes": int(pol["freeze_minutes"]), "source": "bank",
                "updated_at": pol.get("updated_at")}
    return {"bank_id": bank, "mule_threshold": default_th, "freeze_minutes": DEFAULT_FREEZE_MINUTES,
            "source": "default", "updated_at": None}


async def _freeze_debits(
    r: aioredis.Redis, pprt: str, minutes: int, reason: str, lien_amount: Optional[float] = None
) -> dict[str, Any]:
    """Freeze an account's outgoing payments for `minutes`. Never shortens an active freeze.

    With `lien_amount` only that much is locked (a lien on the traced money, like a bank's lien on a
    disputed amount): money the account receives afterwards, such as a salary, can still be spent.
    Without it the whole account is frozen (the bank's own threshold freeze)."""
    key = _node_key(pprt)
    cur = await r.hgetall(key)
    active = _hold_active(cur)
    until = time.time() + minutes * 60
    if active and cur.get("hold_until"):
        until = max(until, float(cur["hold_until"]))
    now_iso = datetime.now(timezone.utc).isoformat()
    mapping = {"hold": "1", "hold_since": cur.get("hold_since") if active else now_iso,
               "hold_until": f"{until:.0f}", "hold_reason": reason}
    if lien_amount is not None and (not active or cur.get("lien_amount")):
        prev = float(cur.get("lien_amount") or 0.0) if active else 0.0
        mapping["lien_amount"] = f"{prev + lien_amount:.2f}"
        if not active:
            mapping["lien_free"] = "0"
    elif lien_amount is None:
        mapping["lien_amount"] = ""  # full freeze
    await r.hset(key, mapping=mapping)
    freeze_info = {"until": until, "until_iso": datetime.fromtimestamp(until, timezone.utc).isoformat(),
                   "minutes": minutes, "reason": reason}
    await r.set(f"vajra:freeze:{pprt}", json.dumps(freeze_info), ex=max(60, int(minutes * 60)))
    return freeze_info


def _resolve_target_pprt(raw_identifier: str, explicit_token: Optional[str] = None) -> tuple[str, str]:
    raw_target = raw_identifier.strip()
    is_hex_pprt = len(raw_target) == 128 and all(c in "0123456789abcdefABCDEF" for c in raw_target)
    if explicit_token:
        return raw_target, explicit_token.strip().lower()
    if is_hex_pprt:
        return raw_target, raw_target.lower()
    return raw_target, _derive_oprf_token(raw_target)


def _compute_audit_entry_hash(entry_without_hash: dict[str, str]) -> str:
    canonical = json.dumps(entry_without_hash, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


async def _propagate_taint_bfs(
    r: aioredis.Redis,
    seeds: list[tuple[str, float, int]],
    max_hops: int,
) -> list[TaintedNodeUpdate]:
    """
    Propagate taint downstream across graph:out edges with TAINT_DECAY (0.75x) per hop.
    """
    updates: list[TaintedNodeUpdate] = []
    best_seen: dict[str, float] = {}
    queue: deque[tuple[str, float, int]] = deque(seeds)

    while queue:
        node_id, candidate_taint, hop = queue.popleft()
        candidate_taint = round(min(1.0, max(0.0, candidate_taint)), 6)
        if candidate_taint < TAINT_EPSILON or hop > max_hops:
            continue

        if best_seen.get(node_id, 0.0) >= candidate_taint:
            continue
        best_seen[node_id] = candidate_taint

        prev_raw = await r.hget(_node_key(node_id), "taint")
        prev_taint = float(prev_raw) if prev_raw is not None else 0.0

        if candidate_taint > prev_taint + 1e-9:
            await r.hset(
                _node_key(node_id),
                mapping={
                    "taint": f"{candidate_taint:.6f}",
                    "taint_score": f"{candidate_taint:.6f}",
                    "hop_distance": str(hop),
                    "hops_to_flagged": str(hop),
                    "last_tainted_at": datetime.now(timezone.utc).isoformat(),
                },
            )
            updates.append(
                TaintedNodeUpdate(
                    node=node_id,
                    previous_taint=round(prev_taint, 6),
                    new_taint=candidate_taint,
                    hop=hop,
                )
            )
            effective_taint = candidate_taint
        else:
            effective_taint = prev_taint

        next_taint = round(effective_taint * TAINT_DECAY, 6)
        if next_taint >= TAINT_EPSILON and hop + 1 <= max_hops:
            downstream_nodes = await r.smembers(_out_edges_key(node_id))
            for nxt in downstream_nodes:
                if best_seen.get(nxt, 0.0) < next_taint:
                    queue.append((nxt, next_taint, hop + 1))

    return updates


def _relay_in_key(node_id: str) -> str:
    return f"vajra:relay:in:{node_id}"


def _ring_key(ring_id: str) -> str:
    return f"vajra:ring:{ring_id}"


def _short_node_label(node_id: str, node_hash: dict[str, str]) -> str:
    if node_hash.get("persona"):
        return node_hash["persona"]
    return f"pprt_{node_id[:8]}...{node_id[-4:]}" if len(node_id) > 16 else node_id


async def _ring_public(r: aioredis.Redis, ring_id: str) -> Optional[dict[str, Any]]:
    data = await r.hgetall(_ring_key(ring_id))
    if not data:
        return None
    nodes = json.loads(data.get("nodes", "[]"))
    pipe = r.pipeline()
    for n in nodes:
        pipe.hgetall(_node_key(n))
    hashes = await pipe.execute()
    return {
        "ring_id": ring_id,
        "status": data.get("status", "forming"),
        "nodes": [
            {"pprt": n, "label": _short_node_label(n, h), "bank_id": h.get("bank_id"), "held": _hold_active(h)}
            for n, h in zip(nodes, hashes)
        ],
        "edges": json.loads(data.get("edges", "[]")),
        "relays": int(data.get("max_depth", 0)),
        "started_at": data.get("started_at"),
        "elapsed_s": round(float(data.get("last_ts", 0)) - float(data.get("started_ts", 0)), 1),
        "amount_in": float(data.get("amount_in", 0.0)),
        "amount_held": float(data.get("amount_held", 0.0)),
        "amount_blocked": float(data.get("amount_blocked", 0.0)),
        "holder": data.get("holder") or None,
        "trigger": data.get("trigger"),
    }


async def _ring_member_flagged(r: aioredis.Redis, nodes: list[str]) -> Optional[str]:
    """Is an account on the path already HIGH risk? A single relay is only enough to hold money
    when it passes through one: holding funds is a strong action, so MEDIUM isn't enough."""
    for n in nodes:
        mule = await _get_mule_score(r, n)
        if mule is not None and (mule["known_mule"] or mule["tier"] == "HIGH"):
            return "bank-flagged mule" if mule["known_mule"] else "mule model HIGH"
        taint_raw = await r.hget(_node_key(n), "taint")
        if taint_raw is not None and float(taint_raw) >= 0.75:
            return "high-taint"
    return None


async def _track_relay(
    r: aioredis.Redis, src: str, dst: str, amount: float, ts: float, tx_id: str, is_fraud: bool,
    repeat_payee: bool = False,
) -> Optional[dict[str, Any]]:
    """Follow money through accounts while it moves. When an account forwards most of a payment it
    received in the last RING_WINDOW_S, the two payments are one chain. A chain with
    RING_ALERT_RELAYS relays (or one relay touching a flagged account) is a live mule ring: the
    account now holding the money is put on hold before it can cash out."""
    if amount < RELAY_MIN_AMOUNT:
        return None
    window_start = ts - RING_WINDOW_S
    in_key = _relay_in_key(src)
    await r.zremrangebyscore(in_key, "-inf", window_start)
    recent = await r.zrangebyscore(in_key, window_start, ts + 1)

    source = None
    # Paying someone you've paid before (rent, family) is not a relay hop, unless the money came
    # from a reported fraud.
    if repeat_payee:
        recent = [m for m in recent if json.loads(m).get("fraud")]
    for member in reversed(recent):  # newest first
        rec = json.loads(member)
        if RELAY_MIN_SHARE * rec["amt"] <= amount <= rec["amt"] * 1.05:
            source = rec
            break

    ring_id: Optional[str] = None
    depth = 0
    if source is not None:
        depth = int(source.get("depth", 0)) + 1
        ring_id = source.get("ring") or f"ring_{uuid.uuid4().hex[:10]}"
        key = _ring_key(ring_id)
        data = await r.hgetall(key)
        if data:
            nodes = json.loads(data["nodes"])
            edges = json.loads(data["edges"])
        else:
            nodes = [source["src"], src]
            edges = [{"src": source["src"], "dst": src, "amount": source["amt"], "tx_id": source["tx"]}]
            data = {
                "started_ts": str(source["ts"]),
                "started_at": datetime.fromtimestamp(source["ts"], tz=timezone.utc).isoformat(),
                "amount_in": str(source["amt"]),
                "status": "forming",
                "flagged_origin": "1" if source.get("fraud") else "0",
            }
        if dst not in nodes:
            nodes.append(dst)
        edges.append({"src": src, "dst": dst, "amount": amount, "tx_id": tx_id})
        await r.hset(key, mapping={
            **{k: v for k, v in data.items() if k in ("started_ts", "started_at", "amount_in", "status", "flagged_origin", "trigger", "amount_held", "amount_blocked", "holder")},
            "nodes": json.dumps(nodes),
            "edges": json.dumps(edges),
            "last_ts": str(ts),
            "max_depth": str(max(depth, int(data.get("max_depth", 0)))),
        })
        await r.expire(key, RING_WINDOW_S * 4)
        await r.zadd(RINGS_ACTIVE_KEY, {ring_id: ts})

    await r.zadd(_relay_in_key(dst), {json.dumps({
        "tx": tx_id, "src": src, "amt": amount, "ts": ts, "ring": ring_id, "depth": depth,
        "fraud": bool(is_fraud),
    }, separators=(",", ":")): ts})
    await r.expire(_relay_in_key(dst), RING_WINDOW_S * 2)

    if ring_id is None:
        return None

    key = _ring_key(ring_id)
    data = await r.hgetall(key)
    nodes = json.loads(data["nodes"])
    already_alerted = data.get("status") in ("alerted", "held")
    trigger = None
    if depth >= RING_ALERT_RELAYS:
        trigger = f"money forwarded {depth} times within {int((ts - float(data['started_ts'])) / 60) + 1} min"
    elif data.get("flagged_origin") == "1":
        trigger = "relay of a reported fraud payment"
    else:
        flagged = await _ring_member_flagged(r, nodes[1:])
        if flagged:
            trigger = f"relay through a {flagged} account"

    if trigger is None and not already_alerted:
        return {"ring_id": ring_id, "status": "forming", "relays": depth}

    # Alert: hold the account that holds the money now; mark the rest of the chain.
    now_iso = datetime.now(timezone.utc).isoformat()
    for n in nodes[1:]:
        prev = float(await r.hget(_node_key(n), "taint") or 0.0)
        target = RING_HOLD_TAINT if n == dst else RING_MEMBER_TAINT
        mapping = {"live_ring": ring_id}
        if target > prev:
            mapping.update({"taint": f"{target:.6f}", "taint_score": f"{target:.6f}", "last_tainted_at": now_iso})
        await r.hset(_node_key(n), mapping=mapping)
    holder_bank = await r.hget(_node_key(dst), "bank_id")
    policy = await _get_bank_policy(r, holder_bank)
    dst_info = await r.hmget(_node_key(dst), ["is_merchant_acct", "trust_shield"])
    if dst_info[0] == "1" or float(dst_info[1] or 0.0) >= 0.8:
        # A verified merchant at the end of a chain is where a victim bought something, not a mule:
        # alert its bank, never hold it.
        await r.hset(key, mapping={"status": "alerted", "trigger": data.get("trigger") or trigger or "",
                                   "holder": "", "note": "ended at a verified merchant: alert only"})
        return await _ring_public(r, ring_id)
    freeze = await _freeze_debits(r, dst, policy["freeze_minutes"], "live_mule_ring", lien_amount=amount)
    held_total = float(data.get("amount_held", 0.0)) + amount
    await r.hset(key, mapping={
        "status": "alerted", "holder": dst, "amount_held": str(held_total),
        "trigger": data.get("trigger") or trigger or "",
        "hold_until": freeze["until_iso"], "freeze_minutes": str(policy["freeze_minutes"]),
        "holder_bank": policy["bank_id"],
    })
    ring = await _ring_public(r, ring_id)
    await broadcaster.publish(
        "live_ring_extended" if already_alerted else "live_ring_detected",
        {**(ring or {}), "action": "HOLD_DEBITS_AT_HOLDER",
         "message": f"Mule ring detected ({trigger or 'extension'}). Debits held on the account now holding INR {amount:,.0f}."},
        redis_client=r,
    )
    return ring


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/health")
async def health() -> dict[str, Any]:
    redis_ok = False
    if redis_client is not None:
        try:
            pong = await redis_client.ping()
            redis_ok = bool(pong)
        except Exception:
            redis_ok = False
    mule_scores = None
    cascade_enabled = False
    if redis_ok and redis_client is not None:
        try:
            mule_scores = int(await redis_client.hlen(MULE_KEY))
        except Exception:
            mule_scores = None
        cascade_enabled = await _is_cascade_enabled(redis_client)
    return {
        "status": "ok" if redis_ok else "degraded",
        "redis": redis_ok,
        "mule_scores": mule_scores,
        "cascade_enabled": cascade_enabled,
    }


@app.post("/v1/oprf/evaluate", response_model=OPRFEvaluateResponse)
async def oprf_evaluate(payload: OPRFEvaluateRequest) -> OPRFEvaluateResponse:
    if not oprf_scalar:
        raise HTTPException(status_code=500, detail="OPRF secret key not initialized")

    t0 = time.perf_counter()

    if payload.blinded_element:
        blinded_bytes, detected_enc = _decode_point_input(payload.blinded_element)
        try:
            blinded_point = ristretto255_decode(blinded_bytes)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid ristretto255 point: {exc}") from exc

        evaluated_point = _point_scalarmult(oprf_scalar, blinded_point)
        evaluated_bytes = ristretto255_encode(evaluated_point)
        eval_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        eval_b64 = base64.b64encode(evaluated_bytes).decode("ascii")
        eval_hex = evaluated_bytes.hex()
        out_enc = payload.encoding or detected_enc
        return OPRFEvaluateResponse(
            mode="blind",
            evaluated_element=eval_hex if out_enc == "hex" else eval_b64,
            eval_ms=eval_ms,
            evaluated_element_b64=eval_b64,
            evaluated_element_hex=eval_hex,
            oprf_output_hex=None,
        )

    assert payload.input is not None
    msg = payload.input.strip().lower().encode("utf-8")
    point = oprf_hash_to_group(msg)
    evaluated_point = _point_scalarmult(oprf_scalar, point)
    evaluated_bytes = ristretto255_encode(evaluated_point)
    final_output = oprf_finalize(msg, evaluated_bytes)
    eval_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    eval_b64 = base64.b64encode(evaluated_bytes).decode("ascii")
    eval_hex = evaluated_bytes.hex()
    out_enc = payload.encoding or "hex"
    return OPRFEvaluateResponse(
        mode="direct",
        evaluated_element=eval_hex if out_enc == "hex" else eval_b64,
        eval_ms=eval_ms,
        evaluated_element_b64=eval_b64,
        evaluated_element_hex=eval_hex,
        oprf_output_hex=final_output.hex(),
    )


_CASCADE_ENTRY_IDENTIFIERS = ("mule.b@upi", "sleeper.mule@upi", "rohan.traders@okaxis")


def _infer_node_layer(
    node_id: str,
    data: dict[str, str],
    risk_tier: str,
    out_deg: int = 0,
    is_known_mule: bool = False,
) -> Optional[int]:
    """Resolve deterministic cascade layer (0=Payer, 1=L1 Entry, 2=L2 Split, 3=L3 Cashout)."""
    raw_layer = data.get("mule_layer") or data.get("layer")
    if raw_layer is not None and str(raw_layer).strip() != "":
        try:
            return max(0, min(3, int(raw_layer)))
        except ValueError:
            pass

    label = (data.get("persona") or "").lower()
    if any(tok in label for tok in ("kingpin", "cash-out", "cashout", "layer 3")):
        return 3
    if any(tok in label for tok in ("layer 2", "aggregator", "persona 3", "layering node c")):
        return 2
    if any(tok in label for tok in ("persona 2", "mule b", "sleeper mule", "rohan traders")):
        return 1
    if any(tok in label for tok in ("demo payer", "victim", "customer")):
        return 0

    if node_id in {_derive_oprf_token("kingpin.e@upi")}:
        return 3
    if node_id in {_derive_oprf_token("mule.c@upi"), _derive_oprf_token("mule.d@upi")}:
        return 2
    if node_id in {_derive_oprf_token(i) for i in _CASCADE_ENTRY_IDENTIFIERS}:
        return 1

    if risk_tier == "HIGH" or is_known_mule:
        return 1
    if out_deg > 0 and risk_tier == "LOW":
        return 0
    return None


async def _record_cascade_hop(
    r: aioredis.Redis,
    *,
    src: str,
    dst: str,
    raw_src: str,
    raw_dst: str,
    amount: float,
    tx_id: str,
    hop: int,
    event_ts: float,
    max_hops: int,
    metadata: dict[str, Any],
    src_layer: Optional[int] = None,
    dst_layer: Optional[int] = None,
    source_taint: Optional[float] = None,
    is_fraud: bool = False,
    mulehunter_flag: Optional[bool] = None,
    device_account_count: Optional[int] = None,
    baseline_avg_amount: Optional[float] = None,
    tenure_days: Optional[float] = None,
    cascade_taint_override: Optional[float] = None,
    repeat_payee: bool = False,
    spending_free: bool = False,
    explicit_risk_score: Optional[float] = None,
    explicit_risk_tier: Optional[str] = None,
    explicit_reasons: Optional[list[str]] = None,
    is_new_payee: bool = False,
    context: Optional[dict[str, Any]] = None,
    pending_events: Optional[list[tuple[str, dict[str, Any]]]] = None,
) -> tuple[float, float, list[TaintedNodeUpdate], Optional[dict[str, Any]]]:
    """Persist one transaction hop in Redis, propagate taint, and publish a tx_ingested SSE frame."""
    now_iso = datetime.fromtimestamp(event_ts, tz=timezone.utc).isoformat()
    src_bank, src_ifsc = _resolve_home_bank(src, raw_identifier=raw_src)
    dst_bank, dst_ifsc = _resolve_home_bank(dst, raw_identifier=raw_dst)

    pipe = r.pipeline()
    pipe.sadd(_out_edges_key(src), dst)
    pipe.sadd(_in_edges_key(dst), src)
    pipe.hincrby(_node_key(src), "tx_count", 1)
    pipe.hincrbyfloat(_node_key(src), "total_sent", amount)
    pipe.hincrbyfloat(_node_key(src), "outflow_15m", amount)
    pipe.hset(_node_key(src), "last_seen", now_iso)
    pipe.hsetnx(_node_key(src), "bank_id", src_bank)
    pipe.hsetnx(_node_key(src), "branch_ifsc", src_ifsc)
    if src_layer is not None:
        pipe.hsetnx(_node_key(src), "mule_layer", str(src_layer))
    pipe.hincrby(_node_key(dst), "tx_count", 1)
    pipe.hincrbyfloat(_node_key(dst), "total_received", amount)
    pipe.hincrbyfloat(_node_key(dst), "inflow_15m", amount)
    pipe.hset(_node_key(dst), "last_seen", now_iso)
    pipe.hsetnx(_node_key(dst), "bank_id", dst_bank)
    pipe.hsetnx(_node_key(dst), "branch_ifsc", dst_ifsc)
    if dst_layer is not None:
        pipe.hset(_node_key(dst), "mule_layer", str(dst_layer))
    dst_extra_fields: dict[str, str] = {}
    if mulehunter_flag is not None:
        dst_extra_fields["mulehunter_flag"] = "1" if mulehunter_flag else "0"
    if device_account_count is not None:
        dst_extra_fields["device_account_count"] = str(device_account_count)
    if baseline_avg_amount is not None:
        dst_extra_fields["baseline_avg_amount"] = f"{baseline_avg_amount:.2f}"
    if tenure_days is not None:
        dst_extra_fields["tenure_days"] = f"{tenure_days:.1f}"
    if dst_extra_fields:
        pipe.hset(_node_key(dst), mapping=dst_extra_fields)
    await pipe.execute()

    sender_raw = await r.hget(_node_key(src), "taint")
    sender_taint = float(sender_raw) if sender_raw is not None else 0.0
    sender_hop_raw = await r.hget(_node_key(src), "hop_distance")
    sender_hop = int(sender_hop_raw) if sender_hop_raw is not None and sender_hop_raw != "" else 0

    seeds: list[tuple[str, float, int]] = []
    if sender_taint >= TAINT_EPSILON:
        seeds.append((dst, sender_taint * TAINT_DECAY, sender_hop + 1))

    explicit_taint = 1.0 if (is_fraud and source_taint is None) else source_taint
    if explicit_taint is not None and explicit_taint > 0.0:
        seeds.append((dst, explicit_taint, 0))

    propagated_nodes = await _propagate_taint_bfs(r, seeds, max_hops=max_hops)
    if hop == 1:
        ring = (
            None
            if spending_free
            else await _track_relay(
                r, src, dst, amount, event_ts, tx_id, is_fraud, repeat_payee=repeat_payee
            )
        )
        # Money arriving at an account under a lien is its own, unless it is the traced money itself.
        dst_hold = await r.hmget(_node_key(dst), ["hold", "hold_until", "lien_amount", "lien_free"])
        if (
            _hold_active({"hold": dst_hold[0], "hold_until": dst_hold[1]})
            and dst_hold[2]
            and not (ring and ring.get("holder") == dst and ring.get("status") in ("alerted", "held"))
        ):
            await r.hset(_node_key(dst), "lien_free", f"{float(dst_hold[3] or 0.0) + amount:.2f}")
    else:
        ring = None

    src_data = await r.hgetall(_node_key(src))
    dst_data = await r.hgetall(_node_key(dst))
    receiver_taint = float(dst_data.get("taint") or dst_data.get("taint_score") or 0.0)
    receiver_trust_shield = float(dst_data.get("trust_shield", 0.0))

    rank = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}
    if cascade_taint_override is not None:
        computed_score = round(max(receiver_taint, float(cascade_taint_override)), 6)
    elif receiver_trust_shield >= 0.8:
        computed_score = round(min(0.24, receiver_taint * 0.3), 4) if receiver_taint > 0 else 0.0
    else:
        dst_mule = await _get_mule_score(r, dst)
        dst_ml_risk = _mule_display_score(dst_mule) if dst_mule is not None else 0.0
        tx_cnt_int = int(dst_data.get("tx_count") or 0)
        unseen_base = UNSEEN_PAYEE_BASELINE if (hop == 1 and tx_cnt_int <= 1 and dst_mule is None) else 0.0
        amount_risk = 0.20 if amount >= 50000 else (0.10 if amount >= 10000 else 0.0)
        new_payee_risk = 0.08 if is_new_payee else 0.0
        ctx = context or {}
        ctx_risk = (
            (0.12 if ctx.get("active_call") else 0.0)
            + (0.08 if ctx.get("name_matches_listing") is False else 0.0)
            + (0.05 if (ctx.get("first_time_payee") and str(ctx.get("source", "")).strip().lower() == "qr") else 0.0)
        )
        heuristic_floor = min(1.0, receiver_taint * 0.70 + unseen_base + amount_risk + new_payee_risk)
        computed_score = round(min(1.0, max(receiver_taint, dst_ml_risk, heuristic_floor + ctx_risk)), 6)

    pre_pin_score = float(explicit_risk_score) if explicit_risk_score is not None else 0.0
    final_score = round(min(1.0, max(computed_score, pre_pin_score)), 6)

    if receiver_trust_shield >= 0.8 and explicit_risk_tier not in ("MEDIUM", "HIGH"):
        score_tier = "LOW"
    elif final_score >= 0.75:
        score_tier = "HIGH"
    elif final_score >= 0.40:
        score_tier = "MEDIUM"
    else:
        score_tier = "LOW"

    if explicit_risk_tier in rank and rank[explicit_risk_tier] > rank[score_tier]:
        risk_tier = explicit_risk_tier
        if risk_tier == "HIGH" and final_score < 0.75:
            final_score = 0.75
        elif risk_tier == "MEDIUM" and final_score < 0.40:
            final_score = 0.40
    else:
        risk_tier = score_tier

    effective_reasons = list(explicit_reasons or [])
    if not effective_reasons:
        raw_existing_reasons = dst_data.get("reason_codes")
        if raw_existing_reasons:
            try:
                parsed_r = json.loads(raw_existing_reasons)
                if isinstance(parsed_r, list):
                    effective_reasons = [str(item) for item in parsed_r]
            except Exception:
                pass

    edge_taint = (
        round(float(cascade_taint_override), 6)
        if cascade_taint_override is not None
        else round(
            max(receiver_taint, final_score)
            if (risk_tier != "LOW" and receiver_trust_shield < 0.8) or explicit_risk_tier in ("MEDIUM", "HIGH")
            else receiver_taint,
            6,
        )
    )
    taint_rounded = edge_taint

    prev_node_risk = float(dst_data.get("risk_score") or 0.0)
    node_risk_score = round(max(prev_node_risk, final_score), 6)
    prev_node_tier = dst_data.get("risk_tier")
    node_risk_tier = (
        prev_node_tier
        if prev_node_tier in rank and rank[prev_node_tier] > rank[risk_tier]
        else risk_tier
    )
    node_updates: dict[str, str] = {
        "risk_score": f"{node_risk_score:.6f}",
        "risk_tier": node_risk_tier,
    }
    if effective_reasons:
        node_updates["reason_codes"] = json.dumps(effective_reasons)
    if (risk_tier in ("MEDIUM", "HIGH") and (receiver_trust_shield < 0.8 or explicit_risk_tier in ("MEDIUM", "HIGH"))) and edge_taint > receiver_taint:
        node_updates["taint"] = f"{edge_taint:.6f}"
        node_updates["taint_score"] = f"{edge_taint:.6f}"
        receiver_taint = edge_taint
    await r.hset(_node_key(dst), mapping=node_updates)

    sender_label = _short_node_label(src, src_data)
    receiver_label = _short_node_label(dst, dst_data)

    tx_record = {
        "tx_id": tx_id,
        "sender": src,
        "receiver": dst,
        "src_pprt": src,
        "dst_pprt": dst,
        "sender_label": sender_label,
        "receiver_label": receiver_label,
        "amount": str(amount),
        "hop": str(hop),
        "risk_tier": risk_tier,
        "risk_score": f"{final_score:.6f}",
        "taint_score": f"{taint_rounded:.6f}",
        "reasons": json.dumps(effective_reasons),
        "is_fraud": "1" if is_fraud else "0",
        "timestamp": now_iso,
        "metadata": json.dumps(metadata),
    }
    await r.hset(_tx_key(tx_id), mapping=tx_record)
    await r.hset(
        f"vajra:graph:edge:{src}:{dst}",
        mapping={
            "tx_id": tx_id,
            "src_pprt": src,
            "dst_pprt": dst,
            "amount": str(amount),
            "hop": str(hop),
            "risk_tier": risk_tier,
            "risk_score": f"{final_score:.6f}",
            "taint_score": f"{taint_rounded:.6f}",
            "timestamp": now_iso,
        },
    )

    tx_event_payload = {
        "tx_id": tx_id,
        "src_pprt": src,
        "dst_pprt": dst,
        "sender": src,
        "receiver": dst,
        "sender_label": sender_label,
        "receiver_label": receiver_label,
        "amount": amount,
        "hop": hop,
        "src_layer": src_layer,
        "dst_layer": dst_layer,
        "risk_tier": risk_tier,
        "risk_score": final_score,
        "taint_score": taint_rounded,
        "reasons": effective_reasons,
        "reason_codes": effective_reasons,
        "timestamp": now_iso,
        "is_fraud": is_fraud,
        "sender_taint": round(sender_taint, 6),
        "receiver_taint": round(receiver_taint, 6),
        "propagated_nodes": [u.model_dump() for u in propagated_nodes],
        "live_ring": (ring or {}).get("ring_id") if ring and ring.get("status") != "forming" else None,
    }
    if pending_events is not None:
        pending_events.append(("tx_ingested", tx_event_payload))
    else:
        await broadcaster.publish("tx_ingested", tx_event_payload, redis_client=r)
    return sender_taint, receiver_taint, propagated_nodes, ring


@app.post("/v1/tx/ingest", response_model=TxIngestResponse)
async def tx_ingest(payload: TxIngestRequest) -> TxIngestResponse:
    r = _require_redis()
    raw_src = (payload.src_pprt or payload.sender or payload.payer or "arjun.nair@okicici").strip()
    raw_dst = (payload.dst_pprt or payload.receiver or payload.payee or "").strip()
    _, src = _resolve_target_pprt(raw_src)
    _, dst = _resolve_target_pprt(raw_dst)
    tx_id = payload.tx_id or f"tx_{uuid.uuid4().hex[:12]}"
    now_iso = (
        datetime.fromtimestamp(payload.ts, tz=timezone.utc).isoformat()
        if payload.ts is not None
        else datetime.now(timezone.utc).isoformat()
    )

    src_bank, src_ifsc = _resolve_home_bank(src, raw_identifier=raw_src)
    dst_bank, dst_ifsc = _resolve_home_bank(dst, raw_identifier=raw_dst)
    event_ts = float(payload.ts) if payload.ts is not None else time.time()

    # Paid this payee before? Then it's a known relationship (rent, family), not a relay hop.
    repeat_payee = bool(await r.sismember(_out_edges_key(src), dst))

    entry_mule_pprts = {_derive_oprf_token(ident) for ident in _CASCADE_ENTRY_IDENTIFIERS}
    cascade_downstream_pprts = {
        _derive_oprf_token("mule.c@upi"),
        _derive_oprf_token("mule.d@upi"),
        _derive_oprf_token("kingpin.e@upi"),
    }
    dst_node_meta = await r.hgetall(_node_key(dst))
    dst_taint_val = float(dst_node_meta.get("taint") or dst_node_meta.get("taint_score") or 0.0)
    dst_trust_shield = float(dst_node_meta.get("trust_shield", 0.0))
    dst_mule_score = await _get_mule_score(r, dst)
    dst_is_high_risk = bool(
        dst_trust_shield < 0.8
        and dst not in cascade_downstream_pprts
        and dst_node_meta.get("mule_layer") not in ("2", "3")
        and (
            dst_taint_val >= 0.70
            or dst_node_meta.get("mulehunter_flag") == "1"
            or payload.is_fraud
            or payload.risk_tier == "HIGH"
            or (payload.risk_score is not None and payload.risk_score >= 0.75)
            or (payload.source_taint is not None and payload.source_taint >= 0.70)
            or (
                dst_mule_score is not None
                and (
                    dst_mule_score["known_mule"]
                    or dst_mule_score["tier"] == "HIGH"
                    or _mule_display_score(dst_mule_score) >= 0.70
                )
            )
        )
    )
    is_layer1_entry_mule = (
        dst in entry_mule_pprts
        or dst_node_meta.get("mule_layer") == "1"
        or dst_is_high_risk
    )

    # A held account (live mule ring) cannot move the held money on: the payment is stopped.
    # Under a lien only the traced amount is locked; money received after the hold stays usable.
    src_hold = await r.hmget(_node_key(src), ["hold", "live_ring", "taint", "hold_until", "lien_amount", "lien_free"])
    src_held = _hold_active({"hold": src_hold[0], "hold_until": src_hold[3]})
    spending_free = False
    if src_held and src_hold[4]:
        free = float(src_hold[5] or 0.0)
        if payload.amount <= free:
            await r.hset(_node_key(src), "lien_free", f"{free - payload.amount:.2f}")
            src_held, spending_free = False, True
    if src_held:
        ring_id = src_hold[1]
        src_data = await r.hgetall(_node_key(src))
        await r.hsetnx(_node_key(dst), "bank_id", dst_bank)
        await r.hsetnx(_node_key(dst), "branch_ifsc", dst_ifsc)
        dst_data = await r.hgetall(_node_key(dst))
        await r.sadd(_out_edges_key(src), dst)
        await r.sadd(_in_edges_key(dst), src)
        src_taint = float(src_hold[2] or 0.0)
        await r.hset(_tx_key(tx_id), mapping={
            "tx_id": tx_id, "sender": src, "receiver": dst, "src_pprt": src, "dst_pprt": dst,
            "sender_label": _short_node_label(src, src_data), "receiver_label": _short_node_label(dst, dst_data),
            "amount": str(payload.amount), "risk_tier": "HIGH", "taint_score": f"{src_taint:.6f}",
            "is_fraud": "0", "timestamp": now_iso, "status": "HELD", "live_ring": ring_id or "",
            "metadata": json.dumps(payload.metadata),
        })
        ring = None
        if ring_id:
            blocked = float(await r.hget(_ring_key(ring_id), "amount_blocked") or 0.0) + payload.amount
            await r.hset(_ring_key(ring_id), mapping={"amount_blocked": str(blocked), "status": "held"})
            ring = await _ring_public(r, ring_id)
        await broadcaster.publish(
            "payment_held",
            {
                "tx_id": tx_id, "src_pprt": src, "dst_pprt": dst,
                "sender_label": _short_node_label(src, src_data),
                "receiver_label": _short_node_label(dst, dst_data),
                "amount": payload.amount, "timestamp": now_iso, "ring": ring,
                "message": f"Stopped INR {payload.amount:,.0f} leaving a frozen mule account.",
            },
            redis_client=r,
        )
        return TxIngestResponse(
            status="held", tx_id=tx_id, src_pprt=src, dst_pprt=dst, sender=src, receiver=dst,
            amount=payload.amount, sender_taint=round(src_taint, 6), receiver_taint=0.0,
            propagated_nodes=[], held=True, ring=ring,
        )

    cascade_cfg = await _is_cascade_enabled(r)
    cascade_active = payload.force_cascade if payload.force_cascade is not None else cascade_cfg
    should_cascade = bool(cascade_active and is_layer1_entry_mule and payload.amount > 0)
    pending_events: list[tuple[str, dict[str, Any]]] = []

    sender_taint, receiver_taint, propagated_nodes, ring = await _record_cascade_hop(
        r,
        src=src,
        dst=dst,
        raw_src=raw_src,
        raw_dst=raw_dst,
        amount=payload.amount,
        tx_id=tx_id,
        hop=1,
        event_ts=event_ts,
        max_hops=payload.max_hops,
        metadata=payload.metadata,
        src_layer=0 if should_cascade else None,
        dst_layer=1 if should_cascade else None,
        source_taint=payload.source_taint,
        is_fraud=payload.is_fraud,
        mulehunter_flag=payload.mulehunter_flag,
        device_account_count=payload.device_account_count,
        baseline_avg_amount=payload.baseline_avg_amount,
        tenure_days=payload.tenure_days,
        repeat_payee=repeat_payee,
        spending_free=spending_free,
        explicit_risk_score=payload.risk_score,
        explicit_risk_tier=payload.risk_tier,
        explicit_reasons=payload.reasons,
        is_new_payee=payload.is_new_payee,
        context=payload.context,
        pending_events=pending_events,
    )

    cascade_tx_ids: list[str] = [tx_id]
    dpip_freeze_info: Optional[dict[str, Any]] = None
    home_bank_alert_info: Optional[dict[str, Any]] = None

    if should_cascade:
        mule_c_pprt = _derive_oprf_token("mule.c@upi")
        mule_d_pprt = _derive_oprf_token("mule.d@upi")
        kingpin_e_pprt = _derive_oprf_token("kingpin.e@upi")

        hop2_c_amt = round(payload.amount * 0.60, 2)
        hop2_d_amt = round(payload.amount - hop2_c_amt, 2)
        hop2_taint = round(max(receiver_taint, 0.75) * TAINT_DECAY, 6)

        _, c_taint, c_updates, _ = await _record_cascade_hop(
            r,
            src=dst,
            dst=mule_c_pprt,
            raw_src=raw_dst,
            raw_dst="mule.c@upi",
            amount=hop2_c_amt,
            tx_id=f"{tx_id}-H2C",
            hop=2,
            event_ts=event_ts + 1.0,
            max_hops=payload.max_hops,
            metadata={"cascade_parent": tx_id, "split_pct": 0.60},
            src_layer=1,
            dst_layer=2,
            cascade_taint_override=hop2_taint,
            pending_events=pending_events,
        )
        _, d_taint, d_updates, _ = await _record_cascade_hop(
            r,
            src=dst,
            dst=mule_d_pprt,
            raw_src=raw_dst,
            raw_dst="mule.d@upi",
            amount=hop2_d_amt,
            tx_id=f"{tx_id}-H2D",
            hop=2,
            event_ts=event_ts + 1.2,
            max_hops=payload.max_hops,
            metadata={"cascade_parent": tx_id, "split_pct": 0.40},
            src_layer=1,
            dst_layer=2,
            cascade_taint_override=hop2_taint,
            pending_events=pending_events,
        )
        cascade_tx_ids.extend([f"{tx_id}-H2C", f"{tx_id}-H2D"])
        propagated_nodes.extend(c_updates)
        propagated_nodes.extend(d_updates)

        hop3_c_amt = round(hop2_c_amt * 0.85, 2)
        hop3_d_amt = round(hop2_d_amt * 0.85, 2)
        hop3_taint = round(max(c_taint, d_taint, hop2_taint) * TAINT_DECAY, 6)

        _, _, e1_updates, _ = await _record_cascade_hop(
            r,
            src=mule_c_pprt,
            dst=kingpin_e_pprt,
            raw_src="mule.c@upi",
            raw_dst="kingpin.e@upi",
            amount=hop3_c_amt,
            tx_id=f"{tx_id}-H3C",
            hop=3,
            event_ts=event_ts + 2.0,
            max_hops=payload.max_hops,
            metadata={"cascade_parent": tx_id, "commission_retained_pct": 0.15},
            src_layer=2,
            dst_layer=3,
            cascade_taint_override=hop3_taint,
            pending_events=pending_events,
        )
        _, _, e2_updates, _ = await _record_cascade_hop(
            r,
            src=mule_d_pprt,
            dst=kingpin_e_pprt,
            raw_src="mule.d@upi",
            raw_dst="kingpin.e@upi",
            amount=hop3_d_amt,
            tx_id=f"{tx_id}-H3D",
            hop=3,
            event_ts=event_ts + 2.2,
            max_hops=payload.max_hops,
            metadata={"cascade_parent": tx_id, "commission_retained_pct": 0.15},
            src_layer=2,
            dst_layer=3,
            cascade_taint_override=hop3_taint,
            pending_events=pending_events,
        )
        cascade_tx_ids.extend([f"{tx_id}-H3C", f"{tx_id}-H3D"])
        propagated_nodes.extend(e1_updates)
        propagated_nodes.extend(e2_updates)

        kingpin_bank, kingpin_ifsc = _resolve_home_bank(kingpin_e_pprt, raw_identifier="kingpin.e@upi")
        l1_policy = await _get_bank_policy(r, dst_bank)
        l3_policy = await _get_bank_policy(r, kingpin_bank)
        l1_freeze = await _freeze_debits(r, dst, l1_policy["freeze_minutes"], "3_hop_mule_cascade")
        l3_freeze = await _freeze_debits(r, kingpin_e_pprt, l3_policy["freeze_minutes"], "3_hop_mule_cascade_kingpin")

        alert_id = f"DPIP-{uuid.uuid4().hex[:10].upper()}"
        alert_ts = datetime.now(timezone.utc).isoformat()
        home_bank_alert_info = {
            "alert_id": alert_id,
            "entry_pprt": dst,
            "entry_bank_id": dst_bank,
            "entry_masked_ifsc": _mask_ifsc(dst_ifsc),
            "kingpin_pprt": kingpin_e_pprt,
            "kingpin_bank_id": kingpin_bank,
            "kingpin_masked_ifsc": _mask_ifsc(kingpin_ifsc),
            "amount_inr": payload.amount,
            "timestamp_utc": alert_ts,
        }
        dpip_freeze_info = {
            "entry_mule_freeze": l1_freeze,
            "kingpin_freeze": l3_freeze,
        }
        await r.hset(
            _node_key(kingpin_e_pprt),
            mapping={
                "dpip_freeze_notified": "1",
                "last_dpip_alert_id": alert_id,
                "last_dpip_notify_at": alert_ts,
            },
        )
        await r.rpush("vajra:dpip:alerts", json.dumps(home_bank_alert_info))
        pending_events.append(
            (
                "DPIP_BANK_NOTIFIED",
                {
                    "alert_id": alert_id,
                    "pprt": kingpin_e_pprt,
                    "bank_id": kingpin_bank,
                    "masked_branch_ifsc": _mask_ifsc(kingpin_ifsc),
                    "reason": f"3-hop mule cascade detected (INR {payload.amount:,.2f} -> L2 {hop2_c_amt:,.0f}/{hop2_d_amt:,.0f} -> L3 {hop3_c_amt + hop3_d_amt:,.0f})",
                    "dpdp_purpose": "Cross-bank APP fraud freeze alert (DPDP Act 2023 Sec. 7)",
                    "timestamp_utc": alert_ts,
                },
            )
        )

    for event_type, event_data in pending_events:
        await broadcaster.publish(event_type, event_data, redis_client=r)

    return TxIngestResponse(
        status="accepted",
        tx_id=tx_id,
        src_pprt=src,
        dst_pprt=dst,
        sender=src,
        receiver=dst,
        amount=payload.amount,
        sender_taint=round(sender_taint, 6),
        receiver_taint=round(receiver_taint, 6),
        propagated_nodes=propagated_nodes,
        ring=ring,
        cascade_tx_ids=cascade_tx_ids,
        dpip_freeze=dpip_freeze_info,
        home_bank_alert=home_bank_alert_info,
    )


@app.post("/v1/risk/score", response_model=RiskScoreResponse)
async def risk_score(payload: RiskScoreRequest) -> RiskScoreResponse:
    t0 = time.perf_counter()
    r = _require_redis()

    raw_target, dst_pprt = _resolve_target_pprt(
        payload.dst_pprt or payload.payee or "",
        explicit_token=payload.oprf_token,
    )

    target_state = await _get_node_state(r, raw_target)
    token_state = await _get_node_state(r, dst_pprt) if dst_pprt != raw_target else target_state

    # Prefer populated node state (seeded personas live under vajra:node:{pprt})
    if token_state["exists"] and (token_state["taint"] >= target_state["taint"] or not target_state["exists"]):
        primary_state = token_state
    else:
        primary_state = target_state

    taint_score = max(target_state["taint"], token_state["taint"])
    trust_shield = max(target_state["trust_shield"], token_state["trust_shield"])
    raw_hop = primary_state["hop_distance"]
    hops_to_flagged = raw_hop if (taint_score > 0 and raw_hop is not None and raw_hop < 99) else None

    # Mule model score from the banks' data (RBIH D1-D5), looked up by the payee's PPRT.
    mule = await _get_mule_score(r, dst_pprt)
    # The payee's bank decides what counts as a mule: its own threshold, its own freeze length.
    payee_bank = target_state.get("bank_id") or token_state.get("bank_id") or \
        _resolve_home_bank(dst_pprt, raw_identifier=raw_target)[0]
    bank_policy = await _get_bank_policy(r, payee_bank)
    bank_freeze: Optional[dict[str, Any]] = None
    if mule is not None and (mule["known_mule"] or mule["score"] >= bank_policy["mule_threshold"]):
        bank_freeze = await _freeze_debits(r, dst_pprt, bank_policy["freeze_minutes"], "bank_mule_threshold")

    in_degree = max(target_state["in_degree"], token_state["in_degree"])
    out_degree = max(target_state["out_degree"], token_state["out_degree"])
    total_received = max(target_state["total_received"], token_state["total_received"])
    total_sent = max(target_state["total_sent"], token_state["total_sent"])
    inflow_15m = max(target_state["inflow_15m"], token_state["inflow_15m"])
    outflow_15m = max(target_state["outflow_15m"], token_state["outflow_15m"])
    tx_count = max(target_state["tx_count"], token_state["tx_count"])
    # A payee with no transactions in the exchange has no behaviour to score. We do not invent
    # features for it: the ML model is skipped and the score comes only from what is actually
    # known (bank token / taint if any, amount, payer context) plus an explicit, labelled
    # no-history baseline (UNSEEN_PAYEE_BASELINE).
    # The banks' data counts as history: a payee the mule model has scored is not "unseen".
    is_unseen_payee = tx_count == 0 and trust_shield < 0.8 and mule is None

    passthrough_ratio_15m = round(outflow_15m / inflow_15m, 4) if inflow_15m > 0 else 0.0
    effective_inflow_15m = inflow_15m

    # Assemble the 11-feature vector from Redis node state (only used when the payee has history)
    if primary_state["tx_velocity_per_hour"] is not None:
        tx_velocity_per_hour = primary_state["tx_velocity_per_hour"]
    else:
        tx_velocity_per_hour = float(tx_count) * 4.0 if inflow_15m > 0 else float(tx_count)

    if primary_state["round_amount_ratio"] is not None:
        round_amount_ratio = primary_state["round_amount_ratio"]
    elif payload.amount > 0 and payload.amount % 500 == 0:
        round_amount_ratio = 1.0
    elif payload.amount > 0 and payload.amount % 100 == 0:
        round_amount_ratio = 0.5
    else:
        round_amount_ratio = 0.0

    if primary_state["night_tx_ratio"] is not None:
        night_tx_ratio = primary_state["night_tx_ratio"]
    else:
        dt = (
            datetime.fromtimestamp(payload.ts, tz=timezone.utc)
            if payload.ts is not None
            else datetime.now(timezone.utc)
        )
        # Approximate IST (+5:30) night window (23:00 - 05:59 IST)
        ist_hour = (dt.hour + 5 + (1 if dt.minute >= 30 else 0)) % 24
        night_tx_ratio = 1.0 if (ist_hour >= 23 or ist_hour < 6) else 0.0

    counterparty_diversity = (
        primary_state["counterparty_diversity"]
        if primary_state["counterparty_diversity"] is not None
        else float(in_degree + out_degree)
    )
    tenure_known = primary_state["tenure_days"] is not None
    tenure_days = (
        primary_state["tenure_days"]
        if tenure_known
        else (365.0 if trust_shield >= 0.8 else (7.0 if taint_score > 0 else 180.0))
    )
    is_merchant_acct = (
        primary_state["is_merchant_acct"]
        if primary_state["is_merchant_acct"] is not None
        else (1.0 if trust_shield >= 0.8 else 0.0)
    )
    avg_tx_amount = (
        inflow_15m / max(tx_count, 1)
        if inflow_15m > 0 and tx_count > 0
        else float(payload.amount)
    )
    ml_total_tx_count = float(tx_count)
    mulehunter_flag = target_state["mulehunter_flag"] or token_state["mulehunter_flag"]
    device_account_count = max(target_state["device_account_count"], token_state["device_account_count"])
    if primary_state["baseline_avg_amount"] is not None:
        baseline_avg_amount = primary_state["baseline_avg_amount"]
    elif inflow_15m > 0 and tx_count > 0:
        baseline_avg_amount = inflow_15m / max(tx_count, 1)
    else:
        baseline_avg_amount = 500.0
    z_spike_ratio = round(payload.amount / max(baseline_avg_amount, 500.0), 4)

    feature_map: dict[str, float] = {
        "taint_score": float(taint_score),
        "passthrough_ratio": float(passthrough_ratio_15m),
        "tx_velocity_per_hour": float(tx_velocity_per_hour),
        "round_amount_ratio": float(round_amount_ratio),
        "night_tx_ratio": float(night_tx_ratio),
        "counterparty_diversity": float(counterparty_diversity),
        "tenure_days": float(tenure_days),
        "is_merchant_acct": float(is_merchant_acct),
        "trust_shield_score": float(trust_shield),
        "total_tx_count": ml_total_tx_count,
        "avg_tx_amount": float(avg_tx_amount),
    }

    ml_raw_prob: Optional[float] = None
    ml_risk = 0.0
    ml_applied = False
    if mule is not None:
        # The mule model (out-of-time validated, calibrated) replaces the legacy 11-feature model.
        ml_raw_prob = mule["score"]
        ml_risk = _mule_display_score(mule)
        ml_applied = True
    # Legacy model: only when the payee has real history; never on invented inputs.
    elif ml_model_bundle is not None and not is_unseen_payee:
        try:
            feature_cols = ml_model_bundle["feature_cols"]
            high_threshold = float(ml_model_bundle["high_threshold"])
            vec = np.array([[feature_map.get(col, 0.0) for col in feature_cols]], dtype=float)
            model_obj = ml_model_bundle["model"]
            ml_raw_prob = float(model_obj.predict_proba(vec)[:, 1][0])
            # TODO(retrain): replace this rescaling with the calibrated probability and
            # cut-offs chosen on out-of-time validation (see ml/explore/README.md).
            ml_risk = round(min(1.0, ml_raw_prob / max(high_threshold, 0.05) * 0.75), 4) if ml_raw_prob > 0 else 0.0
            ml_applied = True
        except Exception as exc:
            logger.warning("ML inference failed (%s); falling back to heuristic scoring.", exc)
            ml_raw_prob = None
            ml_risk = 0.0

    ctx = payload.context or {}
    ctx_first_time_payee = bool(ctx.get("first_time_payee", False))
    ctx_source = str(ctx.get("source", "")).strip().lower()
    ctx_active_call = bool(ctx.get("active_call", False))
    ctx_name_matches_listing = ctx.get("name_matches_listing", True)

    reason_codes: list[str] = []
    reasons: list[str] = []

    if trust_shield >= 0.8:
        # Innocent-User Trust Shield suppresses false positives on high-volume verified merchants.
        combined = round(min(0.24, taint_score * 0.3), 4) if taint_score > 0 else 0.0
        reason_codes.append("TRUST_SHIELD_VERIFIED_HISTORY")
        reasons.append("Verified merchant history suppressed taint elevation via Trust Shield")
        if taint_score == 0.0:
            reason_codes.append("LOW_VELOCITY_ESTABLISHED_COUNTERPARTY")
            reasons.append("No flagged taint proximity detected")
    else:
        live_ring = target_state["live_ring"] or token_state["live_ring"]
        if live_ring:
            reason_codes.append("LIVE_MULE_RING")
            reasons.append(
                "Part of a mule chain detected in the last 30 minutes: money arriving here is being "
                "forwarded on; the bank has been asked to hold it"
                if not (target_state["held"] or token_state["held"])
                else "Account is on hold: it is holding money from a live mule chain"
            )

        if target_state["probationary"] or token_state["probationary"]:
            reason_codes.append("PROBATIONARY_NEW_ACCOUNT")
            reasons.append("Newly opened account under DPIP probationary monitoring")

        if taint_score > 0:
            hop_note = f" (hop {hops_to_flagged})" if hops_to_flagged is not None else ""
            reasons.append(f"Payee graph taint score is {taint_score:.2f}{hop_note}")
            if hops_to_flagged == 1:
                reason_codes.append("1_HOP_MULE_TAINT_PROXIMITY")
            elif hops_to_flagged == 2:
                reason_codes.append("2_HOP_MULE_TAINT_PROXIMITY")
            elif hops_to_flagged == 3:
                reason_codes.append("3_HOP_MULE_TAINT_PROXIMITY")
            else:
                reason_codes.append("MULTI_HOP_TAINT_PROXIMITY")

        velocity_risk = 0.0
        if passthrough_ratio_15m >= 0.7 and (in_degree >= 5 or effective_inflow_15m >= 15000):
            velocity_risk = 0.35 if in_degree >= 5 else 0.20
            reason_codes.append("HIGH_PASSTHROUGH_VELOCITY_15M")
            reasons.append(f"High 15m pass-through ratio ({passthrough_ratio_15m:.2f})")
        elif in_degree >= 3:
            velocity_risk = 0.15
            reason_codes.append("RAPID_FAN_OUT_HOLD_TIME_UNDER_45S")
            reasons.append(f"Elevated incoming counterparties ({in_degree})")

        amount_risk = 0.0
        if payload.amount >= 50000:
            amount_risk = 0.20
            reason_codes.append("HIGH_VALUE_TRANSFER")
            reasons.append(f"High-value transfer ({payload.amount:,.2f} INR)")
        elif payload.amount >= 10000:
            amount_risk = 0.10
            reason_codes.append("ELEVATED_TRANSFER_AMOUNT")
            reasons.append(f"Moderate-high transfer ({payload.amount:,.2f} INR)")

        new_payee_risk = 0.08 if payload.is_new_payee else 0.0
        if payload.is_new_payee:
            reason_codes.append("NEW_PAYEE_INTERACTION")
            reasons.append("First-time payment to an unfamiliar payee")

        sleeper_risk = 0.0
        if tenure_days >= 365 and z_spike_ratio > 10.0:
            sleeper_risk = 0.25
            reason_codes.append("SLEEPER_MULE_REGIME_SPIKE")
            reasons.append(
                f"Dormant/aged account (tenure {int(tenure_days)}d) spiking {z_spike_ratio:.1f}x above baseline (INR {baseline_avg_amount:,.0f})"
            )

        device_risk = 0.0
        if device_account_count >= 3:
            device_risk = 0.25
            reason_codes.append("SHARED_DEVICE_RENTED_MULE")
            reasons.append(f"Payee device shared across {device_account_count} accounts (rented mule indicator)")

        mulehunter_risk = 0.0
        if mulehunter_flag:
            mulehunter_risk = 0.30
            reason_codes.append("MULEHUNTER_INTRA_BANK_ALERT")
            reasons.append("Flagged by RBIH MuleHunter.ai intra-bank intelligence")

        context_risk = 0.0
        if ctx_active_call:
            context_risk += 0.12
            reason_codes.append("ACTIVE_VOICE_CALL_DETECTED")
            reasons.append("Active voice call detected during payment")
        if ctx_name_matches_listing is False:
            context_risk += 0.08
            reason_codes.append("PAYEE_NAME_LISTING_MISMATCH")
            reasons.append("Payee name does not match QR/listing")
        if ctx_first_time_payee and ctx_source == "qr":
            context_risk += 0.05
            reason_codes.append("FIRST_TIME_QR_PAYEE")
            reasons.append("First-time payment initiated via QR code")

        # Explicit, labelled baseline for a payee with no history: "unknown" is not "proven safe".
        unseen_baseline = UNSEEN_PAYEE_BASELINE if is_unseen_payee else 0.0
        if is_unseen_payee:
            reason_codes.append("NEW_UNVERIFIED_PAYEE")
            reasons.append(
                "No transaction history for this payee in the exchange yet; "
                "score uses only the amount, payer context and any bank token"
            )

        heuristic_score = min(
            1.0,
            max(
                taint_score,
                0.70 * taint_score
                + unseen_baseline
                + velocity_risk
                + amount_risk
                + new_payee_risk
                + sleeper_risk
                + device_risk
                + mulehunter_risk,
            ),
        )
        blended_score = max(ml_risk, taint_score)

        base_score = min(1.0, max(blended_score, heuristic_score))
        combined = round(min(1.0, base_score + context_risk), 4)

        if bank_freeze is not None:
            reason_codes.append("BANK_THRESHOLD_FREEZE")
            reasons.append(
                f"Above {bank_policy['bank_id']}'s mule threshold: its outgoing payments are frozen for "
                f"{bank_freeze['minutes']} minutes while the bank checks it"
            )
        if mule is not None:
            if mule["known_mule"]:
                reason_codes.append("BANK_FLAGGED_MULE_ACCOUNT")
            elif mule["tier"] == "HIGH":
                reason_codes.append("MULE_MODEL_HIGH")
            elif mule["tier"] == "MEDIUM":
                reason_codes.append("MULE_MODEL_MEDIUM")
            else:
                reason_codes.append("MULE_MODEL_LOW")
                reasons.append("The payee's bank activity shows no mule pattern")
            reasons.extend(mule["reasons"])
        elif ml_risk > 0.0:
            reason_codes.append("LGBM_BEHAVIOURAL_RISK_SCORE")
            reasons.append(f"LightGBM behavioural classifier risk signal ({ml_risk:.2f})")

    notify_trusted_contact = bool(combined >= 0.88 or (ctx_active_call and combined >= 0.75))

    if combined >= 0.75:
        risk_tier: Literal["LOW", "MEDIUM", "HIGH", "UNKNOWN"] = "HIGH"
        cooling_off_seconds = 60
        intervention_mode: Literal["ALLOW", "COOLING_OFF_5S", "COOLING_OFF_60S_CAP"] = "COOLING_OFF_60S_CAP"
        if payload.amount > 1000:
            safe_amount_cap: Optional[float] = 500.0 if taint_score >= 0.85 else 1000.0
        else:
            safe_amount_cap = None
        action = "CHALLENGE"
    elif combined >= 0.40:
        risk_tier = "MEDIUM"
        cooling_off_seconds = 8
        intervention_mode = "COOLING_OFF_5S"
        safe_amount_cap = 2000.0 if payload.amount > 2000 else None
        action = "WARN"
    else:
        risk_tier = "LOW"
        cooling_off_seconds = 0
        intervention_mode = "ALLOW"
        safe_amount_cap = None
        action = "ALLOW"
        if not reason_codes:
            reason_codes.append("LOW_VELOCITY_ESTABLISHED_COUNTERPARTY")
        if not reasons:
            reasons.append("No adverse graph taint or velocity signals detected")

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    graph_context = RiskGraphContext(
        hops_to_flagged=hops_to_flagged,
        passthrough_ratio_15m=passthrough_ratio_15m,
        taint_score=round(taint_score, 6),
    )
    graph_metrics = {
        "in_degree": in_degree,
        "out_degree": out_degree,
        "tx_count": tx_count,
        "total_received": round(total_received, 2),
        "total_sent": round(total_sent, 2),
        "inflow_15m": round(inflow_15m, 2),
        "outflow_15m": round(outflow_15m, 2),
        "passthrough_ratio": passthrough_ratio_15m,
        "trust_shield": round(trust_shield, 6),
        "ml_model_loaded": ml_model_bundle is not None,
        "ml_applied": ml_applied,
        "payee_history": "none" if is_unseen_payee else ("bank_data" if mule is not None else "present"),
        "mule_model": (
            {
                "probability": round(mule["score"], 6),
                "tier": mule["tier"],
                "known_mule": mule["known_mule"],
                "window": mule["window"],
                "model_created_utc": mule["model_created_utc"],
            }
            if mule is not None
            else None
        ),
        "bank_policy": {**bank_policy, "freeze": bank_freeze},
        "tenure_known": tenure_known,
        "ml_raw_prob": round(ml_raw_prob, 6) if ml_raw_prob is not None else None,
        "ml_risk": ml_risk,
        "z_spike_ratio": z_spike_ratio,
        "baseline_avg_amount": round(baseline_avg_amount, 2),
        "device_account_count": device_account_count,
        "mulehunter_flag": mulehunter_flag,
        "tenure_days": tenure_days,
    }

    raw_src = (payload.src_pprt or payload.payer or "").strip()
    resolved_src = _resolve_target_pprt(raw_src)[1] if raw_src else None

    await broadcaster.publish(
        "risk_scored",
        {
            "dst_pprt": dst_pprt,
            "src_pprt": resolved_src,
            "amount": payload.amount,
            "risk_score": combined,
            "risk_tier": risk_tier,
            "cooling_off_seconds": cooling_off_seconds,
            "safe_amount_cap": safe_amount_cap,
            "intervention_mode": intervention_mode,
            "notify_trusted_contact": notify_trusted_contact,
            "taint_score": round(taint_score, 6),
            "latency_ms": latency_ms,
            "reason_codes": reason_codes,
        },
        redis_client=r,
    )

    return RiskScoreResponse(
        dst_pprt=dst_pprt,
        risk_score=combined,
        risk_tier=risk_tier,
        cooling_off_seconds=cooling_off_seconds,
        safe_amount_cap=safe_amount_cap,
        intervention_mode=intervention_mode,
        notify_trusted_contact=notify_trusted_contact,
        latency_ms=latency_ms,
        reason_codes=reason_codes,
        graph_context=graph_context,
        payee=payload.payee or dst_pprt,
        oprf_token=dst_pprt,
        risk_level=risk_tier,
        recommended_action=action,
        taint_score=round(taint_score, 6),
        hop_distance=hops_to_flagged,
        graph_metrics=graph_metrics,
        reasons=reasons,
    )


@app.post("/v1/tokens/publish", response_model=TokenPublishResponse)
async def tokens_publish(payload: TokenPublishRequest) -> TokenPublishResponse:
    r = _require_redis()
    _, pprt = _resolve_target_pprt(payload.payee)
    band = payload.risk_band.strip().lower()
    if band == "high":
        taint_floor = 0.75
    elif band == "medium":
        taint_floor = 0.45
    else:
        taint_floor = 0.0

    prev_raw = await r.hget(_node_key(pprt), "taint")
    prev_taint = float(prev_raw) if prev_raw is not None else 0.0
    new_taint = round(max(prev_taint, taint_floor), 6)
    now_iso = datetime.now(timezone.utc).isoformat()

    mapping: dict[str, str] = {
        "bank_id": payload.bank_id.strip().upper(),
        "risk_band": band,
        "dormancy_flag": "1" if payload.dormancy_flag else "0",
        "fanout_flag": "1" if payload.fanout_flag else "0",
        "taint": f"{new_taint:.6f}",
        "taint_score": f"{new_taint:.6f}",
        "last_seen": now_iso,
    }
    if payload.account_age_bucket is not None:
        mapping["account_age_bucket"] = payload.account_age_bucket
    if payload.inflow_bucket is not None:
        mapping["inflow_bucket"] = payload.inflow_bucket
    if payload.distinct_payers_bucket is not None:
        mapping["distinct_payers_bucket"] = payload.distinct_payers_bucket
    if new_taint > 0.0:
        mapping["last_tainted_at"] = now_iso

    await r.hset(_node_key(pprt), mapping=mapping)

    await broadcaster.publish(
        "TOKEN_PUBLISHED",
        {
            "pprt": pprt,
            "bank_id": mapping["bank_id"],
            "risk_band": band,
            "taint_score": new_taint,
            "account_age_bucket": payload.account_age_bucket,
            "inflow_bucket": payload.inflow_bucket,
            "distinct_payers_bucket": payload.distinct_payers_bucket,
            "dormancy_flag": payload.dormancy_flag,
            "fanout_flag": payload.fanout_flag,
        },
        redis_client=r,
    )

    return TokenPublishResponse(
        status="published",
        pprt=pprt,
        bank_id=mapping["bank_id"],
        risk_band=band,
        taint_score=new_taint,
    )


@app.post("/v1/report", response_model=VictimReportResponse)
async def victim_report(payload: VictimReportRequest) -> VictimReportResponse:
    r = _require_redis()
    raw_target, pprt = _resolve_target_pprt(payload.payee)
    now_iso = datetime.now(timezone.utc).isoformat()

    report_fields = {
        "taint": "1.000000",
        "taint_score": "1.000000",
        "trust_shield": "0.000000",
        "hop_distance": "0",
        "hops_to_flagged": "0",
        "reported_by_bank": payload.reporter_bank.strip().upper(),
        "scam_type": payload.scam_type.strip(),
        "last_reported_at": now_iso,
        "last_tainted_at": now_iso,
    }
    if payload.notes:
        report_fields["report_notes"] = payload.notes.strip()

    await r.hset(_node_key(pprt), mapping=report_fields)

    seeds: list[tuple[str, float, int]] = []
    for target in ({pprt, raw_target} if raw_target != pprt else {pprt}):
        neighbors = await r.smembers(_out_edges_key(target))
        for nxt in neighbors:
            seeds.append((nxt, round(1.0 * TAINT_DECAY, 6), 1))

    propagated_nodes = await _propagate_taint_bfs(r, seeds, max_hops=MAX_TAINT_HOPS)

    await broadcaster.publish(
        "SCAM_REPORTED",
        {
            "pprt": pprt,
            "reporter_bank": report_fields["reported_by_bank"],
            "scam_type": report_fields["scam_type"],
            "taint_score": 1.0,
            "trust_shield": 0.0,
            "propagated_nodes": [u.model_dump() for u in propagated_nodes],
        },
        redis_client=r,
    )

    return VictimReportResponse(
        status="reported",
        pprt=pprt,
        taint_score=1.0,
        trust_shield=0.0,
        reporter_bank=report_fields["reported_by_bank"],
        scam_type=report_fields["scam_type"],
        propagated_nodes=propagated_nodes,
    )


@app.post("/v1/onboarding/screen", response_model=OnboardingScreenResponse)
async def onboarding_screen(payload: OnboardingScreenRequest) -> OnboardingScreenResponse:
    r = _require_redis()
    _, pprt = _resolve_target_pprt(payload.target_vpa)
    mobile_pprt = _derive_oprf_token(payload.mobile_hash)
    device_pprt = _derive_oprf_token(payload.device_id)
    now_iso = datetime.now(timezone.utc).isoformat()

    device_accounts_key = f"vajra:device:{device_pprt}:accounts"
    await r.sadd(device_accounts_key, pprt)
    tracked_device_accounts = int(await r.scard(device_accounts_key) or 1)

    vpa_state = await _get_node_state(r, pprt)
    mobile_state = await _get_node_state(r, mobile_pprt)
    device_state = await _get_node_state(r, device_pprt)

    max_taint = max(vpa_state["taint"], mobile_state["taint"], device_state["taint"])
    device_account_count = max(
        tracked_device_accounts,
        vpa_state["device_account_count"],
        mobile_state["device_account_count"],
        device_state["device_account_count"],
    )

    reason_codes: list[str] = []
    if max_taint >= 0.85:
        reason_codes.append("PRIOR_CONFIRMED_FRAUD_REPORT")
    if device_account_count >= 3:
        reason_codes.append("SHARED_DEVICE_REUSE")
    if payload.accounts_opened_30d >= 3:
        reason_codes.append("RAPID_CROSS_BANK_ACCOUNT_OPENING")

    if max_taint >= 0.85 or (device_account_count >= 3 and payload.accounts_opened_30d >= 3):
        decision: Literal["BLOCK_ACCOUNT_OPENING", "ALLOW_WITH_PROBATION", "ALLOW"] = "BLOCK_ACCOUNT_OPENING"
    elif device_account_count >= 3 or payload.accounts_opened_30d >= 3 or max_taint >= 0.40:
        decision = "ALLOW_WITH_PROBATION"
        reason_codes.append("PROBATIONARY_NEW_ACCOUNT")
        await r.hset(
            _node_key(pprt),
            mapping={
                "taint": "0.650000",
                "taint_score": "0.650000",
                "trust_shield": "0.000000",
                "probationary": "1",
                "bank_id": payload.bank_id.strip().upper(),
                "device_account_count": str(device_account_count),
                "accounts_opened_30d": str(payload.accounts_opened_30d),
                "last_seen": now_iso,
                "last_tainted_at": now_iso,
            },
        )
    else:
        decision = "ALLOW"

    await broadcaster.publish(
        "ONBOARDING_SCREENED",
        {
            "pprt": pprt,
            "bank_id": payload.bank_id.strip().upper(),
            "decision": decision,
            "reason_codes": reason_codes,
            "device_account_count": device_account_count,
            "accounts_opened_30d": payload.accounts_opened_30d,
        },
        redis_client=r,
    )

    return OnboardingScreenResponse(
        decision=decision,
        reason_codes=reason_codes,
        pprt=pprt,
    )


@app.post("/v1/branch/revoke", response_model=BranchRevokeResponse)
async def branch_revoke(payload: BranchRevokeRequest) -> BranchRevokeResponse:
    r = _require_redis()
    raw_target, pprt = _resolve_target_pprt(payload.payee)
    timestamp_utc = datetime.now(timezone.utc).isoformat()

    revoke_fields = {
        "taint": "0.000000",
        "taint_score": "0.000000",
        "trust_shield": "0.950000",
        "revoked_by_branch": payload.branch_ifsc.strip().upper(),
        "last_revoked_at": timestamp_utc,
    }
    await r.hset(_node_key(pprt), mapping=revoke_fields)
    if raw_target != pprt and await r.exists(_node_key(raw_target)):
        await r.hset(_node_key(raw_target), mapping=revoke_fields)

    last_raw = await r.lindex(AUDIT_REVOCATIONS_KEY, -1)
    if last_raw:
        try:
            prev_hash = str(json.loads(last_raw).get("entry_hash", "0" * 64))
        except Exception:
            prev_hash = "0" * 64
    else:
        prev_hash = "0" * 64

    entry_body = {
        "prev_hash": prev_hash,
        "pprt": pprt,
        "emp_id": payload.emp_id.strip(),
        "emp_name": payload.emp_name.strip(),
        "branch_ifsc": payload.branch_ifsc.strip().upper(),
        "evidence_note": payload.evidence_note.strip(),
        "timestamp_utc": timestamp_utc,
    }
    entry_hash = _compute_audit_entry_hash(entry_body)
    audit_entry = BranchAuditEntry(entry_hash=entry_hash, **entry_body)

    await r.rpush(AUDIT_REVOCATIONS_KEY, json.dumps(audit_entry.model_dump()))
    await broadcaster.publish(
        "BRANCH_REVOCATION",
        audit_entry.model_dump(),
        redis_client=r,
    )

    return BranchRevokeResponse(
        status="revoked",
        pprt=pprt,
        taint_score=0.0,
        trust_shield=0.95,
        audit_entry=audit_entry,
    )


@app.get("/v1/branch/audit", response_model=BranchAuditResponse)
async def branch_audit() -> BranchAuditResponse:
    r = _require_redis()
    raw_entries = await r.lrange(AUDIT_REVOCATIONS_KEY, 0, -1)
    entries: list[BranchAuditEntry] = []
    chain_valid = True
    expected_prev = "0" * 64

    for raw in raw_entries:
        parsed = json.loads(raw)
        entry = BranchAuditEntry(**parsed)
        body_for_hash = {
            "prev_hash": entry.prev_hash,
            "pprt": entry.pprt,
            "emp_id": entry.emp_id,
            "emp_name": entry.emp_name,
            "branch_ifsc": entry.branch_ifsc,
            "evidence_note": entry.evidence_note,
            "timestamp_utc": entry.timestamp_utc,
        }
        recomputed = _compute_audit_entry_hash(body_for_hash)
        if entry.prev_hash != expected_prev or entry.entry_hash != recomputed:
            chain_valid = False
        expected_prev = entry.entry_hash
        entries.append(entry)

    return BranchAuditResponse(
        count=len(entries),
        chain_valid=chain_valid,
        entries=entries,
    )


@app.get("/v1/demo/cascade", response_model=CascadeModeResponse)
async def get_demo_cascade() -> CascadeModeResponse:
    r = _require_redis()
    return CascadeModeResponse(cascade_enabled=await _is_cascade_enabled(r))


@app.post("/v1/demo/cascade", response_model=CascadeModeResponse)
async def set_demo_cascade(payload: CascadeModeRequest) -> CascadeModeResponse:
    r = _require_redis()
    await r.set(CASCADE_CONFIG_KEY, "1" if payload.enabled else "0")
    await broadcaster.publish(
        "CASCADE_MODE_CHANGED",
        {"cascade_enabled": payload.enabled},
        redis_client=r,
    )
    return CascadeModeResponse(cascade_enabled=payload.enabled)


@app.post("/v1/demo/reset", response_model=DemoResetResponse)
async def demo_reset(
    payload: Optional[DemoResetRequest] = Body(default=None),
) -> DemoResetResponse:
    r = _require_redis()
    enable_cascade = bool(payload.enable_cascade) if payload is not None else False
    keys_to_delete: list[str] = []
    async for key in r.scan_iter(match="vajra:*", count=200):
        keys_to_delete.append(key)

    deleted_count = 0
    if keys_to_delete:
        deleted_count = int(await r.delete(*keys_to_delete))

    await r.set(CASCADE_CONFIG_KEY, "1" if enable_cascade else "0")
    broadcaster._recent.clear()
    personas = await seed_demo_personas(r)

    await broadcaster.publish(
        "demo_reset",
        {
            "deleted_keys": deleted_count,
            "seeded_personas": len(personas),
            "cascade_enabled": enable_cascade,
        },
        redis_client=r,
    )

    return DemoResetResponse(
        status="ok",
        deleted_keys=deleted_count,
        seeded_personas=len(personas),
        cascade_enabled=enable_cascade,
        personas=[
            {
                "name": p["name"],
                "identifier": p["identifier"],
                "pprt_hex": p["pprt_hex"],
                "expected_risk": p["expected_risk"],
            }
            for p in personas
        ],
    )


_background_tasks: set[asyncio.Task] = set()
LIVE_RING_STEP_S = 2.5


async def _run_live_ring_scenario(tag: str) -> None:
    """A scam unfolding in real time among ordinary payments. Nothing is reported as fraud: the ring
    is found only because money keeps being forwarded, and the cash-out is stopped."""
    r = _require_redis()
    who = {
        "victim": (f"victim.{tag}@oksbi", "Victim (on a call)", "SBI"),
        "a": (f"acct.a.{tag}@okicici", "Account A", "ICICI"),
        "b": (f"acct.b.{tag}@okhdfc", "Account B", "HDFC"),
        "c": (f"acct.c.{tag}@okaxis", "Account C", "AXIS"),
        "cash": (f"cashout.{tag}@ybl", "Cash-out wallet", "YESB"),
        "atm": (f"atm.agent.{tag}@paytm", "Cash agent", "PYTM"),
        "shop": (f"freshmart.{tag}@okicici", "FreshMart (merchant)", "ICICI"),
        "employer": (f"payroll.{tag}@okhdfc", "Employer payroll", "HDFC"),
        "priya": (f"priya.{tag}@oksbi", "Priya (salary)", "SBI"),
        "landlord": (f"landlord.{tag}@okaxis", "Landlord", "AXIS"),
    }
    for i in range(1, 7):
        who[f"s{i}"] = (f"shopper{i}.{tag}@okaxis", f"Shopper {i}", "AXIS")
    for key, (vpa, label, _bank) in who.items():
        await r.hset(_node_key(_derive_oprf_token(vpa)), mapping={"persona": label})
    await r.hset(_node_key(_derive_oprf_token(who["shop"][0])), mapping={"trust_shield": "0.920000", "is_merchant_acct": "1"})

    steps: list[tuple[str, str, float]] = [
        ("s1", "shop", 640.0), ("employer", "priya", 30000.0), ("s2", "shop", 1250.0),
        ("victim", "a", 48500.0),                 # the scam payment (victim is on a call)
        ("s3", "shop", 420.0), ("priya", "landlord", 18000.0),   # one relay, not a ring: rent
        ("a", "b", 47200.0),                      # relay 1: ring forming
        ("s4", "shop", 980.0), ("s5", "shop", 310.0),
        ("b", "c", 46000.0),                      # relay 2: ring detected, C put on hold
        ("s6", "shop", 1500.0),
        ("c", "cash", 45500.0),                   # cash-out attempt: stopped
        ("c", "atm", 20000.0),                    # second attempt: stopped
    ]
    try:
        for n, (frm, to, amount) in enumerate(steps):
            await tx_ingest(TxIngestRequest(
                tx_id=f"LIVE-{tag}-{n:02d}", sender=who[frm][0], receiver=who[to][0], amount=amount,
                ts=int(time.time()),
            ))
            await asyncio.sleep(LIVE_RING_STEP_S)
    except Exception as exc:  # never crash the server from a demo task
        logger.warning("live ring scenario stopped: %s", exc)


@app.post("/v1/demo/simulate-scenario", response_model=SimulateScenarioResponse)
async def simulate_scenario(payload: SimulateScenarioRequest) -> SimulateScenarioResponse:
    r = _require_redis()
    if payload.tier == "LIVE_RING":
        tag = uuid.uuid4().hex[:6]
        task = asyncio.create_task(_run_live_ring_scenario(tag))
        _background_tasks.add(task)
        task.add_done_callback(_background_tasks.discard)
        return SimulateScenarioResponse(
            status="started",
            requested_tier="LIVE_RING",
            actual_tier="LIVE_RING",
            payee_pprt=_derive_oprf_token(f"acct.c.{tag}@okaxis"),
            risk_score=0.0,
            risk_tier="UNKNOWN",
            cooling_off_seconds=0,
            intervention_mode="ALLOW",
            reason_codes=["LIVE_RING_SCENARIO_STARTED"],
            tx_ids=[f"LIVE-{tag}-{n:02d}" for n in range(13)],
        )
    chosen_tier: Literal["LOW", "MEDIUM", "HIGH"] = (
        random.choice(["LOW", "MEDIUM", "HIGH"])
        if payload.tier == "RANDOM"
        else payload.tier
    )
    tag = uuid.uuid4().hex[:6]
    now_ts = int(time.time())
    tx_ids: list[str] = []

    if chosen_tier == "LOW":
        payer_vpa = f"ravi.{tag}@okicici"
        payee_vpa = f"freshmart.{tag}@okicici"
        payee_pprt = _derive_oprf_token(payee_vpa)
        await r.hset(
            _node_key(payee_pprt),
            mapping={
                "persona": f"Verified Merchant ({tag})",
                "trust_shield": "0.920000",
                "taint": "0.000000",
                "taint_score": "0.000000",
                "tenure_days": "640.0",
                "baseline_avg_amount": "520.00",
                "device_account_count": "1",
                "is_merchant_acct": "1",
                "bank_id": "ICICI",
                "branch_ifsc": "ICIC0000412",
            },
        )
        ing = await tx_ingest(
            TxIngestRequest(
                tx_id=f"SIM-LOW-{tag}",
                sender=payer_vpa,
                receiver=payee_vpa,
                amount=480.0,
                ts=now_ts,
                tenure_days=640.0,
                baseline_avg_amount=520.0,
                device_account_count=1,
            )
        )
        tx_ids.append(ing.tx_id)
        score_res = await risk_score(
            RiskScoreRequest(
                src_pprt=_derive_oprf_token(payer_vpa),
                dst_pprt=payee_pprt,
                amount=480.0,
                ts=now_ts,
            )
        )
    elif chosen_tier == "MEDIUM":
        u_vpa = f"cust.{tag}@oksbi"
        a_vpa = f"relay.{tag}@okaxis"
        b_vpa = f"layer.{tag}@okhdfc"
        payee_pprt = _derive_oprf_token(b_vpa)
        ing1 = await tx_ingest(
            TxIngestRequest(
                tx_id=f"SIM-MED1-{tag}",
                sender=u_vpa,
                receiver=a_vpa,
                amount=14500.0,
                ts=now_ts - 180,
                source_taint=0.68,
                tenure_days=95.0,
                baseline_avg_amount=1800.0,
                device_account_count=2,
            )
        )
        ing2 = await tx_ingest(
            TxIngestRequest(
                tx_id=f"SIM-MED2-{tag}",
                sender=a_vpa,
                receiver=b_vpa,
                amount=13800.0,
                ts=now_ts - 45,
                tenure_days=45.0,
                baseline_avg_amount=1900.0,
                device_account_count=2,
            )
        )
        await r.hset(
            _node_key(payee_pprt),
            mapping={
                "persona": f"Layering Node ({tag})",
                "outflow_15m": "12900.00",
                "total_sent": "12900.00",
                "tx_velocity_per_hour": "24.0",
                "counterparty_diversity": "14.0",
                "round_amount_ratio": "0.60",
                "night_tx_ratio": "0.25",
                "bank_id": "HDFC",
                "branch_ifsc": "HDFC0000891",
            },
        )
        tx_ids.extend([ing1.tx_id, ing2.tx_id])
        score_res = await risk_score(
            RiskScoreRequest(
                src_pprt=_derive_oprf_token(f"payer.{tag}@okicici"),
                dst_pprt=payee_pprt,
                amount=4200.0,
                ts=now_ts,
            )
        )
    else:
        u_vpa = f"victim.{tag}@oksbi"
        a_vpa = f"mule.a.{tag}@okicici"
        b_vpa = f"mule.b.{tag}@okhdfc"
        c_vpa = f"cashout.{tag}@ybl"
        payee_pprt = _derive_oprf_token(b_vpa)
        ing1 = await tx_ingest(
            TxIngestRequest(
                tx_id=f"SIM-HI1-{tag}",
                sender=u_vpa,
                receiver=a_vpa,
                amount=48500.0,
                ts=now_ts - 240,
                is_fraud=True,
                tenure_days=18.0,
                device_account_count=3,
            )
        )
        ing2 = await tx_ingest(
            TxIngestRequest(
                tx_id=f"SIM-HI2-{tag}",
                sender=a_vpa,
                receiver=b_vpa,
                amount=47000.0,
                ts=now_ts - 120,
                tenure_days=16.0,
                baseline_avg_amount=1200.0,
                device_account_count=4,
                mulehunter_flag=True,
            )
        )
        ing3 = await tx_ingest(
            TxIngestRequest(
                tx_id=f"SIM-HI3-{tag}",
                sender=b_vpa,
                receiver=c_vpa,
                amount=45000.0,
                ts=now_ts - 30,
                tenure_days=12.0,
                device_account_count=3,
            )
        )
        await r.hset(
            _node_key(payee_pprt),
            mapping={
                "persona": f"High-Velocity Mule ({tag})",
                "tx_velocity_per_hour": "40.92",
                "round_amount_ratio": "0.85",
                "night_tx_ratio": "0.47",
                "counterparty_diversity": "40.0",
                "tx_count": "460",
                "bank_id": "HDFC",
                "branch_ifsc": "HDFC0000891",
            },
        )
        tx_ids.extend([ing1.tx_id, ing2.tx_id, ing3.tx_id])
        score_res = await risk_score(
            RiskScoreRequest(
                src_pprt=_derive_oprf_token(f"payer.{tag}@oksbi"),
                dst_pprt=payee_pprt,
                amount=25000.0,
                ts=now_ts,
            )
        )

    return SimulateScenarioResponse(
        status="simulated",
        requested_tier=payload.tier,
        actual_tier=chosen_tier,
        payee_pprt=payee_pprt,
        risk_score=score_res.risk_score,
        risk_tier=score_res.risk_tier,
        cooling_off_seconds=score_res.cooling_off_seconds,
        safe_amount_cap=score_res.safe_amount_cap,
        intervention_mode=score_res.intervention_mode,
        reason_codes=score_res.reason_codes,
        tx_ids=tx_ids,
    )


@app.post("/v1/dpip/notify-bank", response_model=DpipNotifyBankResponse)
async def dpip_notify_bank(payload: DpipNotifyBankRequest) -> DpipNotifyBankResponse:
    r = _require_redis()
    raw_target = (payload.pprt or payload.payee or "").strip()
    _, pprt = _resolve_target_pprt(raw_target)
    node_data = await r.hgetall(_node_key(pprt))
    resolved_bank, resolved_ifsc = _resolve_home_bank(
        pprt,
        bank_id=payload.bank_id or node_data.get("bank_id"),
        branch_ifsc=payload.branch_ifsc or node_data.get("branch_ifsc"),
    )
    masked_ifsc = _mask_ifsc(resolved_ifsc)
    timestamp_utc = datetime.now(timezone.utc).isoformat()
    alert_id = f"DPIP-{uuid.uuid4().hex[:10].upper()}"
    dpdp_purpose = "Cross-bank APP fraud freeze alert (DPDP Act 2023 Sec. 7)"

    await r.hset(
        _node_key(pprt),
        mapping={
            "bank_id": resolved_bank,
            "branch_ifsc": resolved_ifsc,
            "dpip_freeze_notified": "1",
            "last_dpip_alert_id": alert_id,
            "last_dpip_notify_at": timestamp_utc,
        },
    )

    alert_record = {
        "alert_id": alert_id,
        "pprt": pprt,
        "bank_id": resolved_bank,
        "masked_branch_ifsc": masked_ifsc,
        "reason": (payload.reason or "Suspicious mule-network velocity/taint alert").strip(),
        "dpdp_purpose": dpdp_purpose,
        "timestamp_utc": timestamp_utc,
    }
    await r.rpush("vajra:dpip:alerts", json.dumps(alert_record))
    await broadcaster.publish("DPIP_BANK_NOTIFIED", alert_record, redis_client=r)

    return DpipNotifyBankResponse(
        status="notified",
        alert_id=alert_id,
        pprt=pprt,
        bank_id=resolved_bank,
        branch_ifsc=resolved_ifsc,
        masked_branch_ifsc=masked_ifsc,
        dpdp_purpose=dpdp_purpose,
        timestamp_utc=timestamp_utc,
    )


@app.get("/v1/graph")
async def get_graph_snapshot(
    limit: int = Query(default=200, ge=1, le=500, description="Max recent transactions/edges to return."),
    view: Literal["all", "mule"] = Query(
        default="all", description="all = everything; mule = risky accounts and their neighbourhood only."
    ),
    hops: int = Query(default=2, ge=1, le=3, description="With view=mule: steps out from a risky account."),
) -> dict[str, Any]:
    r = _require_redis()
    # In the mule view the filter needs the whole picture first; the limit applies to what is shown.
    edge_cap = 5000 if view == "mule" else limit

    node_keys: list[str] = [k async for k in r.scan_iter(match="vajra:node:*", count=200)]
    tx_keys: list[str] = [k async for k in r.scan_iter(match="vajra:tx:*", count=200)]
    out_keys: list[str] = [k async for k in r.scan_iter(match="vajra:graph:out:*", count=200)]

    nodes: list[dict[str, Any]] = []
    if node_keys:
        pipe = r.pipeline()
        for key in node_keys:
            pipe.hgetall(key)
        node_hashes = await pipe.execute()
        node_ids = [k.removeprefix("vajra:node:") for k in node_keys]
        # Mule model scores for every node in one round trip.
        try:
            raw_scores = await r.hmget(MULE_KEY, [n[:MULE_FIELD_HEX].lower() for n in node_ids]) if node_ids else []
        except Exception:
            raw_scores = [None] * len(node_ids)

        for node_id, data, raw_score in zip(node_ids, node_hashes, raw_scores):
            if not data:
                continue
            taint_score = float(data.get("taint") or data.get("taint_score") or 0.0)
            trust_shield = float(data.get("trust_shield", 0.0))
            hop_raw = data.get("hop_distance") or data.get("hops_to_flagged")
            hop_int = int(hop_raw) if hop_raw is not None and hop_raw != "" else None
            hops_to_flagged = hop_int if (taint_score > 0 and hop_int is not None and hop_int < 99) else None

            total_received = float(data.get("total_received", 0.0))
            total_sent = float(data.get("total_sent", 0.0))
            inflow_15m = float(data.get("inflow_15m", total_received))
            outflow_15m = float(data.get("outflow_15m", total_sent))
            passthrough_ratio = round(outflow_15m / inflow_15m, 4) if inflow_15m > 0 else 0.0
            stored_risk_score = (
                float(data["risk_score"])
                if data.get("risk_score") not in (None, "")
                else None
            )
            effective_node_score = (
                stored_risk_score
                if (trust_shield >= 0.8 and stored_risk_score is not None)
                else (
                    round(min(0.24, taint_score * 0.3), 4)
                    if trust_shield >= 0.8 and taint_score > 0
                    else round(max(taint_score, stored_risk_score or 0.0), 6)
                )
            )
            stored_risk_tier = data.get("risk_tier")
            rank = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}

            if trust_shield >= 0.8 and stored_risk_tier not in ("MEDIUM", "HIGH"):
                risk_tier = "LOW"
            elif effective_node_score >= 0.75:
                risk_tier = "HIGH"
            elif effective_node_score >= 0.40:
                risk_tier = "MEDIUM"
            else:
                risk_tier = "LOW"

            if stored_risk_tier in rank and rank[stored_risk_tier] > rank[risk_tier]:
                if trust_shield < 0.8 or stored_risk_tier in ("MEDIUM", "HIGH"):
                    risk_tier = stored_risk_tier

            model = json.loads(raw_score) if raw_score else None
            model_tier = model["t"] if model else None
            is_dpip_revoked = data.get("dpip_revoked") == "1"
            known_mule = False if is_dpip_revoked else bool(model and model.get("k"))
            if is_dpip_revoked:
                risk_tier = "LOW"
            elif known_mule:
                risk_tier = "HIGH"
            elif model_tier and trust_shield < 0.8 and rank[model_tier] > rank[risk_tier]:
                risk_tier = model_tier

            parsed_reasons: list[str] = []
            if data.get("reason_codes"):
                try:
                    raw_reasons = json.loads(data["reason_codes"])
                    if isinstance(raw_reasons, list):
                        parsed_reasons = [str(item) for item in raw_reasons]
                except Exception:
                    parsed_reasons = []

            bank_id, branch_ifsc = _resolve_home_bank(
                node_id,
                bank_id=data.get("bank_id"),
                branch_ifsc=data.get("branch_ifsc"),
            )
            short_pprt = f"pprt_{node_id[:8]}...{node_id[-4:]}" if len(node_id) > 16 else node_id
            out_deg_count = int(await r.scard(_out_edges_key(node_id)) or 0)
            node_layer = _infer_node_layer(
                node_id,
                data,
                risk_tier=risk_tier,
                out_deg=out_deg_count,
                is_known_mule=known_mule,
            )
            nodes.append(
                {
                    "id": node_id,
                    "pprt": node_id,
                    "label": data.get("persona") or short_pprt,
                    "bank_id": bank_id,
                    "branch_ifsc": branch_ifsc,
                    "masked_branch_ifsc": _mask_ifsc(branch_ifsc),
                    "risk_tier": risk_tier,
                    "risk_score": round(effective_node_score, 6),
                    "taint_score": round(taint_score, 6),
                    "trust_shield": round(trust_shield, 6),
                    "reason_codes": parsed_reasons,
                    "hops_to_flagged": hops_to_flagged,
                    "passthrough_ratio_15m": passthrough_ratio,
                    "inflow_15m": round(inflow_15m, 2),
                    "outflow_15m": round(outflow_15m, 2),
                    "total_inflow": round(total_received, 2),
                    "total_outflow": round(total_sent, 2),
                    "layer": node_layer,
                    "tx_count": int(data.get("tx_count", 0)),
                    "last_seen": data.get("last_seen"),
                    "model_tier": model_tier,
                    "model_probability": round(float(model["s"]), 6) if model else None,
                    "known_mule": known_mule,
                    "live_ring": data.get("live_ring") or None,
                    "held": False if is_dpip_revoked else _hold_active(data),
                    "dpip_status": data.get("dpip_status") or None,
                    "dpip_revoked": is_dpip_revoked,
                }
            )

    node_by_id = {n["id"]: n for n in nodes}
    edges: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()
    if tx_keys:
        pipe = r.pipeline()
        for key in tx_keys:
            pipe.hgetall(key)
        tx_hashes = await pipe.execute()

        for data in tx_hashes:
            if not data:
                continue
            src = data.get("src_pprt") or data.get("sender") or ""
            dst = data.get("dst_pprt") or data.get("receiver") or ""
            if not src or not dst:
                continue
            seen_pairs.add((src, dst))
            src_node = node_by_id.get(src)
            dst_node = node_by_id.get(dst)
            src_short = f"pprt_{src[:8]}...{src[-4:]}" if len(src) > 16 else src
            dst_short = f"pprt_{dst[:8]}...{dst[-4:]}" if len(dst) > 16 else dst
            edge_reasons: list[str] = []
            if data.get("reasons"):
                try:
                    raw_edge_reasons = json.loads(data["reasons"])
                    if isinstance(raw_edge_reasons, list):
                        edge_reasons = [str(item) for item in raw_edge_reasons]
                except Exception:
                    edge_reasons = []
            edge_score = float(
                data.get("risk_score")
                or data.get("taint_score")
                or (dst_node["risk_score"] if dst_node else 0.0)
            )
            edges.append(
                {
                    "tx_id": data.get("tx_id"),
                    "src_pprt": src,
                    "dst_pprt": dst,
                    "source": src,
                    "target": dst,
                    "sender_label": data.get("sender_label") or (src_node["label"] if src_node else src_short),
                    "receiver_label": data.get("receiver_label") or (dst_node["label"] if dst_node else dst_short),
                    "amount": float(data.get("amount", 0.0)),
                    "hop": int(data["hop"]) if data.get("hop") is not None and str(data.get("hop")).isdigit() else None,
                    "risk_tier": data.get("risk_tier") or (dst_node["risk_tier"] if dst_node else "LOW"),
                    "risk_score": round(edge_score, 6),
                    "taint_score": float(data.get("taint_score", dst_node["taint_score"] if dst_node else 0.0)),
                    "reasons": edge_reasons,
                    "is_fraud": data.get("is_fraud") == "1",
                    "timestamp": data.get("timestamp"),
                    "status": data.get("status") or "COMPLETED",
                    "live_ring": data.get("live_ring") or None,
                }
            )

    if out_keys and len(edges) < edge_cap:
        pipe = r.pipeline()
        for key in out_keys:
            pipe.smembers(key)
        out_sets = await pipe.execute()

        for key, targets in zip(out_keys, out_sets):
            src = key.removeprefix("vajra:graph:out:")
            for dst in targets or ():
                if (src, dst) not in seen_pairs and len(edges) < edge_cap:
                    seen_pairs.add((src, dst))
                    src_node = node_by_id.get(src)
                    dst_node = node_by_id.get(dst)
                    src_short = f"pprt_{src[:8]}...{src[-4:]}" if len(src) > 16 else src
                    dst_short = f"pprt_{dst[:8]}...{dst[-4:]}" if len(dst) > 16 else dst
                    edges.append(
                        {
                            "tx_id": None,
                            "src_pprt": src,
                            "dst_pprt": dst,
                            "source": src,
                            "target": dst,
                            "sender_label": src_node["label"] if src_node else src_short,
                            "receiver_label": dst_node["label"] if dst_node else dst_short,
                            "amount": 0.0,
                            "hop": None,
                            "risk_tier": dst_node["risk_tier"] if dst_node else "LOW",
                            "risk_score": dst_node["risk_score"] if dst_node else 0.0,
                            "taint_score": dst_node["taint_score"] if dst_node else 0.0,
                            "is_fraud": False,
                            "timestamp": None,
                            "status": "COMPLETED",
                            "live_ring": None,
                        }
                    )

    cascade_enabled = await _is_cascade_enabled(r)
    edges.sort(key=lambda e: e.get("timestamp") or "", reverse=True)
    if view == "all":
        return {"nodes": nodes, "edges": edges[:limit], "cascade_enabled": cascade_enabled}
    mule_payload = _mule_view(nodes, edges, hops=hops, limit=limit, cascade_enabled=cascade_enabled)
    mule_payload["cascade_enabled"] = cascade_enabled
    return mule_payload


def _mule_view(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
    hops: int,
    limit: int,
    cascade_enabled: bool = False,
) -> dict[str, Any]:
    """Keep risky accounts (seeds) and the accounts within `hops` payments of them; fold the rest
    into counts. Hubs (merchants with many counterparties) are shown but not expanded through."""
    neighbours: dict[str, set[str]] = {}
    for e in edges:
        neighbours.setdefault(e["source"], set()).add(e["target"])
        neighbours.setdefault(e["target"], set()).add(e["source"])
    by_id = {n["id"]: n for n in nodes}

    include_cascade_topology = cascade_enabled or len(edges) == 0

    def is_seed(n: dict[str, Any]) -> bool:
        return (
            n["risk_tier"] in ("HIGH", "MEDIUM")
            or bool(n.get("live_ring"))
            or bool(n.get("held"))
            or bool(n.get("known_mule"))
            or (include_cascade_topology and n.get("layer") in (0, 1, 2, 3))
        )

    layer: dict[str, int] = {n["id"]: 0 for n in nodes if is_seed(n)}
    frontier = list(layer)
    for depth in range(1, hops + 1):
        nxt: list[str] = []
        for node_id in frontier:
            if depth > 1 and len(neighbours.get(node_id, ())) >= HUB_MIN_DEGREE:
                continue  # don't walk through a hub
            for nb in neighbours.get(node_id, ()):
                if nb not in layer:
                    layer[nb] = depth
                    nxt.append(nb)
        frontier = nxt

    shown_nodes = []
    for node_id, lay in layer.items():
        n = by_id.get(node_id)
        if n is None:
            continue
        degree = len(neighbours.get(node_id, ()))
        hidden = sum(1 for nb in neighbours.get(node_id, ()) if nb not in layer)
        explicit_layer = n.get("layer")
        effective_layer = explicit_layer if explicit_layer is not None else (lay if lay > 0 else None)
        shown_nodes.append({**n, "layer": effective_layer, "is_hub": degree >= HUB_MIN_DEGREE and lay > 0,
                            "hidden_neighbours": hidden})
    shown_edges = [e for e in edges if e["source"] in layer and e["target"] in layer]
    return {
        "nodes": shown_nodes,
        "edges": shown_edges[:limit],
        "summary": {
            "view": "mule",
            "hops": hops,
            "seeds": sum(1 for v in layer.values() if v == 0),
            "shown_nodes": len(shown_nodes),
            "hidden_nodes": max(0, len(nodes) - len(shown_nodes)),
            "shown_edges": min(len(shown_edges), limit),
            "hidden_edges": max(0, len(edges) - len(shown_edges)),
        },
    }


class BankPolicyUpdate(BaseModel):
    mule_threshold: float = Field(..., gt=0.0, lt=1.0,
                                  description="Calibrated mule probability at or above which the bank treats an account as a mule")
    freeze_minutes: int = Field(..., ge=FREEZE_MIN_MINUTES, le=FREEZE_MAX_MINUTES,
                                description="How long the bank freezes the account's outgoing payments")


@app.get("/v1/banks/policies")
async def bank_policies() -> dict[str, Any]:
    """Every bank's mule threshold and freeze length, plus the model's menu of operating points
    (for each threshold: mules caught and genuine accounts frozen, on out-of-time validation)."""
    r = _require_redis()
    stored = await r.hkeys(BANK_POLICY_KEY)
    banks = sorted({b for b, _ in _HOME_BANK_POOL} | {b for b in stored if b != "DEFAULT"})
    meta = await _get_mule_meta(r) or {}
    return {
        "freeze_minutes_range": [FREEZE_MIN_MINUTES, FREEZE_MAX_MINUTES],
        "model_cutoffs": meta.get("cutoffs"),
        "policies": [await _get_bank_policy(r, b) for b in banks],
        "operating_points": meta.get("bank_operating_points"),
    }


@app.put("/v1/banks/{bank_id}/policy")
async def set_bank_policy(bank_id: str, payload: BankPolicyUpdate) -> dict[str, Any]:
    r = _require_redis()
    bank = bank_id.strip().upper()
    if not bank or len(bank) > 32:
        raise HTTPException(status_code=422, detail="bank_id must be 1-32 characters")
    record = {"mule_threshold": payload.mule_threshold, "freeze_minutes": payload.freeze_minutes,
              "updated_at": datetime.now(timezone.utc).isoformat()}
    await r.hset(BANK_POLICY_KEY, bank, json.dumps(record))
    policy = await _get_bank_policy(r, bank)
    await broadcaster.publish("bank_policy_updated", policy, redis_client=r)
    return policy


@app.get("/v1/rings")
async def list_live_rings(limit: int = Query(default=10, ge=1, le=50)) -> dict[str, Any]:
    """Live mule rings seen in the last RING_WINDOW_S, newest first."""
    r = _require_redis()
    cutoff = time.time() - RING_WINDOW_S * 4
    await r.zremrangebyscore(RINGS_ACTIVE_KEY, "-inf", cutoff)
    ids = await r.zrevrange(RINGS_ACTIVE_KEY, 0, limit - 1)
    rings = [ring for ring in [await _ring_public(r, i) for i in ids] if ring and ring["status"] != "forming"]
    return {"rings": rings}


_EDD_DRIVER_CATALOG: dict[str, tuple[str, str, str]] = {
    "HIGH_PASSTHROUGH_VELOCITY_15M": (
        "15m Pass-Through Velocity",
        "HIGH",
        "Outflow/inflow ratio within 15 minutes exceeds rapid mule pass-through thresholds.",
    ),
    "RAPID_FAN_OUT_HOLD_TIME_UNDER_45S": (
        "Rapid Fan-Out Velocity",
        "HIGH",
        "Incoming funds forwarded across multiple counterparties with sub-45s median hold time.",
    ),
    "MULTI_HOP_MULE_CASCADE_LAYERING": (
        "Multi-Hop Mule Cascade Layering",
        "HIGH",
        "Account participates in a multi-hop layering chain distributing funds toward cash-out.",
    ),
    "1_HOP_MULE_TAINT_PROXIMITY": (
        "1-Hop Flagged Mule Proximity",
        "HIGH",
        "Direct 1-hop graph edge proximity to a confirmed/flagged mule source (γ=0.75 decay).",
    ),
    "2_HOP_MULE_TAINT_PROXIMITY": (
        "2-Hop Flagged Mule Proximity",
        "HIGH",
        "2-hop downstream graph taint propagation from a flagged mule cluster.",
    ),
    "3_HOP_MULE_TAINT_PROXIMITY": (
        "3-Hop Layering Proximity",
        "MEDIUM",
        "3-hop layering topology proximity with exponential taint decay.",
    ),
    "SHARED_DEVICE_RENTED_MULE": (
        "Shared Device / Ring Proximity",
        "HIGH",
        "Device fingerprint shared across multiple distinct UPI accounts (rented mule indicator).",
    ),
    "LIVE_MULE_RING": (
        "Live Mule Ring Activity",
        "HIGH",
        "Account relayed funds inside an active 30-minute live mule ring.",
    ),
    "ACTIVE_VOICE_CALL_DETECTED": (
        "Active Call Coercion Signal",
        "HIGH",
        "Payer exhibited an active voice call during payment initiation (social-engineering indicator).",
    ),
    "HIGH_VALUE_TRANSFER": (
        "High-Value Transfer Velocity",
        "MEDIUM",
        "Single transfer amount >= ₹50,000 triggers elevated MRM velocity threshold.",
    ),
    "ELEVATED_TRANSFER_AMOUNT": (
        "Elevated Transfer Amount",
        "MEDIUM",
        "Transfer amount >= ₹10,000 increases risk weighting for unverified/flagged payees.",
    ),
    "FIRST_TIME_QR_PAYEE": (
        "First-Time QR Payee",
        "MEDIUM",
        "First-time payment initiated via scanned QR code without prior bilateral history.",
    ),
    "NEW_UNVERIFIED_PAYEE": (
        "Unseen Payee High-Value Velocity",
        "LOW",
        "Unseen PPRT without verified Trust Shield history.",
    ),
    "SLEEPER_MULE_REGIME_SPIKE": (
        "Sleeper Mule Regime Shift",
        "HIGH",
        "Aged/dormant account exhibited >10x Z-score spike above historical baseline.",
    ),
    "MULEHUNTER_INTRA_BANK_ALERT": (
        "RBIH MuleHunter.ai Signal",
        "HIGH",
        "Account flagged by RBIH MuleHunter.ai intra-bank behavioral telemetry.",
    ),
    "BANK_FLAGGED_MULE_ACCOUNT": (
        "Bank-Flagged Mule Account",
        "HIGH",
        "Home bank intelligence marked this PPRT as a confirmed mule account.",
    ),
    "MULE_MODEL_HIGH": (
        "RBIH Behavioral Model (HIGH)",
        "HIGH",
        "Calibrated LightGBM/RBIH classifier scored HIGH mule probability.",
    ),
    "MULE_MODEL_MEDIUM": (
        "RBIH Behavioral Model (MEDIUM)",
        "MEDIUM",
        "Calibrated LightGBM/RBIH classifier scored MEDIUM mule probability.",
    ),
    "TRUST_SHIELD_VERIFIED_HISTORY": (
        "Innocent-User Trust Shield",
        "LOW",
        "Verified high-volume merchant history suppressed false-positive taint elevation.",
    ),
}


@app.get("/v1/node/{pprt}/edd-report")
async def get_node_edd_report(pprt: str) -> dict[str, Any]:
    """Generate a 1-click RBIH MuleHunter.ai & RBI MRM 2026 Enhanced Due Diligence (EDD) dossier."""
    r = _require_redis()
    _, resolved_pprt = _resolve_target_pprt(pprt)
    node_data = await r.hgetall(_node_key(resolved_pprt))

    tx_keys: list[str] = [k async for k in r.scan_iter(match="vajra:tx:*", count=200)]
    edge_keys: list[str] = [k async for k in r.scan_iter(match="vajra:graph:edge:*", count=200)]
    node_keys: list[str] = [k async for k in r.scan_iter(match="vajra:node:*", count=200)]

    tx_hashes: list[dict[str, str]] = []
    if tx_keys:
        pipe = r.pipeline()
        for key in tx_keys:
            pipe.hgetall(key)
        tx_hashes = await pipe.execute()

    edge_hashes: list[dict[str, str]] = []
    if edge_keys:
        pipe = r.pipeline()
        for key in edge_keys:
            pipe.hgetall(key)
        edge_hashes = await pipe.execute()

    node_labels: dict[str, str] = {}
    if node_keys:
        pipe = r.pipeline()
        for key in node_keys:
            pipe.hget(key, "persona")
        personas = await pipe.execute()
        for key, persona in zip(node_keys, personas):
            nid = key.removeprefix("vajra:node:")
            if persona:
                node_labels[nid] = persona

    direct_txs: list[dict[str, str]] = []
    root_tx_ids: set[str] = set()
    for tx in tx_hashes:
        if not tx:
            continue
        src = tx.get("src_pprt") or tx.get("sender") or ""
        dst = tx.get("dst_pprt") or tx.get("receiver") or ""
        if src == resolved_pprt or dst == resolved_pprt:
            direct_txs.append(tx)
            tid = tx.get("tx_id") or ""
            if tid:
                root_tx_ids.add(tid.split("-H")[0])
            meta_raw = tx.get("metadata")
            if meta_raw:
                try:
                    meta_obj = json.loads(meta_raw)
                    if isinstance(meta_obj, dict) and meta_obj.get("cascade_parent"):
                        root_tx_ids.add(str(meta_obj["cascade_parent"]))
                except Exception:
                    pass

    matching_edges: list[dict[str, str]] = []
    for edge in edge_hashes:
        if not edge:
            continue
        src = edge.get("src_pprt") or ""
        dst = edge.get("dst_pprt") or ""
        if src == resolved_pprt or dst == resolved_pprt:
            matching_edges.append(edge)

    if not node_data and not direct_txs and not matching_edges:
        raise HTTPException(status_code=404, detail=f"Node {resolved_pprt[:16]}... not found")

    # Include full H1 -> H2 -> H3 cascade chain linked by cascade_parent / root_tx_ids
    trace_txs: list[dict[str, str]] = []
    seen_trace_ids: set[str] = set()
    for tx in tx_hashes:
        if not tx:
            continue
        src = tx.get("src_pprt") or tx.get("sender") or ""
        dst = tx.get("dst_pprt") or tx.get("receiver") or ""
        tid = tx.get("tx_id") or ""
        cascade_parent = None
        if tx.get("metadata"):
            try:
                meta_obj = json.loads(tx["metadata"])
                if isinstance(meta_obj, dict):
                    cascade_parent = meta_obj.get("cascade_parent")
            except Exception:
                cascade_parent = None

        is_direct = src == resolved_pprt or dst == resolved_pprt
        is_cascade_sibling = bool(
            (cascade_parent and str(cascade_parent) in root_tx_ids)
            or (tid and tid.split("-H")[0] in root_tx_ids)
        )
        if not (is_direct or is_cascade_sibling):
            continue
        dedup_key = tid or f"{src}->{dst}:{tx.get('timestamp', '')}"
        if dedup_key in seen_trace_ids:
            continue
        seen_trace_ids.add(dedup_key)
        trace_txs.append(tx)

    def _short(nid: str) -> str:
        return f"pprt_{nid[:8]}...{nid[-4:]}" if len(nid) > 16 else nid

    transaction_trace: list[dict[str, Any]] = []
    stored_tx_reasons: list[str] = []
    for tx in trace_txs:
        src = tx.get("src_pprt") or tx.get("sender") or ""
        dst = tx.get("dst_pprt") or tx.get("receiver") or ""
        hop_raw = tx.get("hop")
        hop_val = int(hop_raw) if hop_raw is not None and str(hop_raw).isdigit() else 1
        if dst == resolved_pprt:
            direction = "INBOUND"
            counterparty = src
            counterparty_label = tx.get("sender_label") or node_labels.get(src) or _short(src)
        elif src == resolved_pprt:
            direction = "OUTBOUND"
            counterparty = dst
            counterparty_label = tx.get("receiver_label") or node_labels.get(dst) or _short(dst)
        else:
            direction = "DOWNSTREAM_CASCADE"
            counterparty = dst
            counterparty_label = tx.get("receiver_label") or node_labels.get(dst) or _short(dst)

        if tx.get("reasons"):
            try:
                parsed_r = json.loads(tx["reasons"])
                if isinstance(parsed_r, list):
                    stored_tx_reasons.extend(str(item) for item in parsed_r)
            except Exception:
                pass

        transaction_trace.append(
            {
                "tx_id": tx.get("tx_id") or "UNTRACKED",
                "hop": hop_val,
                "direction": direction,
                "src_pprt": src,
                "dst_pprt": dst,
                "src_label": tx.get("sender_label") or node_labels.get(src) or _short(src),
                "dst_label": tx.get("receiver_label") or node_labels.get(dst) or _short(dst),
                "counterparty_pprt": counterparty,
                "counterparty_label": counterparty_label,
                "amount": round(float(tx.get("amount") or 0.0), 2),
                "risk_tier": tx.get("risk_tier") or "LOW",
                "risk_score": round(float(tx.get("risk_score") or tx.get("taint_score") or 0.0), 4),
                "timestamp": tx.get("timestamp"),
            }
        )

    for edge in matching_edges:
        etid = edge.get("tx_id") or ""
        if etid and etid in seen_trace_ids:
            continue
        src = edge.get("src_pprt") or ""
        dst = edge.get("dst_pprt") or ""
        hop_raw = edge.get("hop")
        hop_val = int(hop_raw) if hop_raw is not None and str(hop_raw).isdigit() else 1
        direction = "INBOUND" if dst == resolved_pprt else "OUTBOUND"
        counterparty = src if direction == "INBOUND" else dst
        transaction_trace.append(
            {
                "tx_id": etid or "EDGE",
                "hop": hop_val,
                "direction": direction,
                "src_pprt": src,
                "dst_pprt": dst,
                "src_label": node_labels.get(src) or _short(src),
                "dst_label": node_labels.get(dst) or _short(dst),
                "counterparty_pprt": counterparty,
                "counterparty_label": node_labels.get(counterparty) or _short(counterparty),
                "amount": round(float(edge.get("amount") or 0.0), 2),
                "risk_tier": edge.get("risk_tier") or "LOW",
                "risk_score": round(float(edge.get("risk_score") or edge.get("taint_score") or 0.0), 4),
                "timestamp": edge.get("timestamp"),
            }
        )

    transaction_trace.sort(key=lambda item: (item["timestamp"] or "", item["hop"]))

    taint_score = float(node_data.get("taint") or node_data.get("taint_score") or 0.0)
    trust_shield = float(node_data.get("trust_shield", 0.0))
    stored_risk_score = (
        float(node_data["risk_score"])
        if node_data.get("risk_score") not in (None, "")
        else None
    )
    effective_score = (
        stored_risk_score
        if (trust_shield >= 0.8 and stored_risk_score is not None)
        else (
            round(min(0.24, taint_score * 0.3), 4)
            if trust_shield >= 0.8 and taint_score > 0
            else round(max(taint_score, stored_risk_score or 0.0), 6)
        )
    )
    rank = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}
    stored_tier = node_data.get("risk_tier")
    if trust_shield >= 0.8 and stored_tier not in ("MEDIUM", "HIGH"):
        risk_tier = "LOW"
    elif effective_score >= 0.75:
        risk_tier = "HIGH"
    elif effective_score >= 0.40:
        risk_tier = "MEDIUM"
    else:
        risk_tier = "LOW"

    if stored_tier in rank and rank[stored_tier] > rank[risk_tier]:
        if trust_shield < 0.8 or stored_tier in ("MEDIUM", "HIGH"):
            risk_tier = stored_tier

    mule = await _get_mule_score(r, resolved_pprt)
    known_mule = bool(mule and mule.get("k"))
    model_tier = mule["t"] if mule else None
    if known_mule:
        risk_tier = "HIGH"
    elif model_tier and trust_shield < 0.8 and rank[model_tier] > rank[risk_tier]:
        risk_tier = model_tier

    bank_id, branch_ifsc = _resolve_home_bank(
        resolved_pprt,
        bank_id=node_data.get("bank_id"),
        branch_ifsc=node_data.get("branch_ifsc"),
    )
    masked_ifsc = _mask_ifsc(branch_ifsc)
    inflow_15m = float(node_data.get("inflow_15m", node_data.get("total_received", 0.0)))
    outflow_15m = float(node_data.get("outflow_15m", node_data.get("total_sent", 0.0)))
    pass_through_15m_pct = round((outflow_15m / inflow_15m) * 100.0, 2) if inflow_15m > 0 else 0.0
    out_deg_count = int(await r.scard(_out_edges_key(resolved_pprt)) or 0)
    cascade_layer = _infer_node_layer(
        resolved_pprt,
        node_data,
        risk_tier=risk_tier,
        out_deg=out_deg_count,
        is_known_mule=known_mule,
    )

    # Active DPIP freezes & alerts
    raw_alerts = await r.lrange("vajra:dpip:alerts", 0, -1)
    matching_alerts: list[dict[str, Any]] = []
    for raw_a in raw_alerts:
        try:
            parsed_a = json.loads(raw_a)
            if resolved_pprt in (
                parsed_a.get("pprt"),
                parsed_a.get("entry_pprt"),
                parsed_a.get("kingpin_pprt"),
            ):
                matching_alerts.append(parsed_a)
        except Exception:
            continue

    freeze_active = False if node_data.get("dpip_revoked") == "1" else _hold_active(node_data)
    dpip_status = node_data.get("dpip_status") or ""
    freeze_reason = node_data.get("freeze_reason") or node_data.get("hold_reason") or ""
    freeze_minutes = node_data.get("freeze_minutes") or "60"
    freeze_until = node_data.get("hold_until")
    if dpip_status == "REVOKED_VERIFIED_CLEAN":
        freeze_status = "REVOKED_VERIFIED_CLEAN"
    elif dpip_status == "DISPUTED_UNDER_INTERBANK_REVIEW":
        freeze_status = "DISPUTED_UNDER_INTERBANK_REVIEW"
    elif freeze_active:
        freeze_status = (
            f"ACTIVE_DPIP_DEBIT_FREEZE ({freeze_minutes}m · {freeze_reason or 'mule_risk_hold'})"
        )
    elif matching_alerts:
        freeze_status = f"DPIP_ALERT_ISSUED ({len(matching_alerts)} alert(s))"
    else:
        freeze_status = "NONE"

    # Latest SHA-256 audit ledger hash (vajra:audit:*)
    audit_keys: list[str] = [k async for k in r.scan_iter(match="vajra:audit:*", count=50)]
    branch_ledger_head: Optional[str] = None
    last_rev_raw = await r.lindex(AUDIT_REVOCATIONS_KEY, -1)
    if last_rev_raw:
        try:
            branch_ledger_head = str(json.loads(last_rev_raw).get("entry_hash") or "") or None
        except Exception:
            branch_ledger_head = None
    if not branch_ledger_head:
        for akey in audit_keys:
            if akey == AUDIT_REVOCATIONS_KEY:
                continue
            try:
                key_type = await r.type(akey)
                if key_type == "list":
                    tail = await r.lindex(akey, -1)
                    if tail:
                        branch_ledger_head = hashlib.sha256(tail.encode("utf-8")).hexdigest()
                        break
                elif key_type == "string":
                    val = await r.get(akey)
                    if val:
                        branch_ledger_head = hashlib.sha256(val.encode("utf-8")).hexdigest()
                        break
            except Exception:
                continue

    # Build explainability drivers from stored reason codes + live telemetry
    explainability_drivers: list[dict[str, str]] = []
    seen_driver_codes: set[str] = set()

    def _add_driver(code: str, feature: str, attribution: str, description: str) -> None:
        if code in seen_driver_codes:
            return
        seen_driver_codes.add(code)
        explainability_drivers.append(
            {
                "code": code,
                "feature": feature,
                "attribution": attribution,
                "description": description,
            }
        )

    stored_node_reasons: list[str] = []
    if node_data.get("reason_codes"):
        try:
            parsed_nr = json.loads(node_data["reason_codes"])
            if isinstance(parsed_nr, list):
                stored_node_reasons = [str(item) for item in parsed_nr]
        except Exception:
            pass

    for code in [*stored_node_reasons, *stored_tx_reasons]:
        meta_entry = _EDD_DRIVER_CATALOG.get(code)
        if meta_entry:
            _add_driver(code, meta_entry[0], meta_entry[1], meta_entry[2])
        else:
            _add_driver(code, code.replace("_", " ").title(), risk_tier, f"Risk signal triggered: {code}")

    if pass_through_15m_pct >= 70.0 and trust_shield < 0.8:
        _add_driver(
            "HIGH_PASSTHROUGH_VELOCITY_15M",
            "15m Pass-Through Velocity",
            "HIGH",
            f"15m outflow/inflow ratio is {pass_through_15m_pct:.1f}% (₹{outflow_15m:,.0f} / ₹{inflow_15m:,.0f}), matching rapid mule layering.",
        )

    hop_numbers = sorted({int(t["hop"]) for t in transaction_trace if isinstance(t.get("hop"), int)})
    if (cascade_layer is not None and cascade_layer >= 1) or len(hop_numbers) > 1:
        hop_span = " -> ".join(f"H{h}" for h in hop_numbers) if hop_numbers else f"L{cascade_layer or 1}"
        _add_driver(
            "MULTI_HOP_MULE_CASCADE_LAYERING",
            "Multi-Hop Mule Cascade Layering",
            "HIGH" if risk_tier == "HIGH" else "MEDIUM",
            f"Account sits at cascade layer L{cascade_layer if cascade_layer is not None else 1} ({hop_span} trace across {len(transaction_trace)} edge(s)).",
        )

    dev_count = int(float(node_data.get("device_account_count") or 1))
    if dev_count >= 2 or node_data.get("live_ring"):
        _add_driver(
            "SHARED_DEVICE_RENTED_MULE",
            "Shared Device / Ring Proximity",
            "HIGH" if dev_count >= 3 or node_data.get("live_ring") else "MEDIUM",
            f"Device shared across {dev_count} account(s){' · active live ring linked' if node_data.get('live_ring') else ''}.",
        )

    if taint_score >= 0.40 and trust_shield < 0.8:
        _add_driver(
            "CROSS_BANK_TAINT_EXPOSURE",
            "Cross-Bank PPRT Graph Taint (γ=0.75)",
            "HIGH" if taint_score >= 0.75 else "MEDIUM",
            f"Graph taint score {taint_score:.2f} propagated across bank boundaries via pseudonymous PPRT.",
        )

    if mule is not None:
        _add_driver(
            "BANK_FLAGGED_MULE_ACCOUNT" if known_mule else f"MULE_MODEL_{model_tier or 'LOW'}",
            "RBIH MuleHunter.ai / Calibrated Model",
            model_tier or "LOW",
            "; ".join(mule.get("reasons") or []) or f"RBIH model tier {model_tier} (p={mule['score']:.2f}).",
        )

    if not explainability_drivers:
        _add_driver(
            "LOW_VELOCITY_ESTABLISHED_COUNTERPARTY",
            "Baseline Behavioral Telemetry",
            "LOW",
            "No adverse pass-through velocity, shared-device, or cross-bank mule taint signals detected.",
        )

    generated_at = datetime.now(timezone.utc).isoformat()
    audit_payload = {
        "prev_hash": branch_ledger_head or ("0" * 64),
        "pprt": resolved_pprt,
        "risk_tier": risk_tier,
        "risk_score": f"{effective_score:.6f}",
        "trace_ids": ",".join(t["tx_id"] for t in transaction_trace),
        "generated_at": generated_at,
    }
    sha256_chain_head = _compute_audit_entry_hash(audit_payload)
    report_id = f"EDD-2026-{sha256_chain_head[:8].upper()}"

    if risk_tier == "HIGH":
        recommended_action = "Maintain 120m DPIP Debit Freeze & File STR / EDD Review"
    elif risk_tier == "MEDIUM":
        recommended_action = "Enhanced Monitoring"
    else:
        recommended_action = "Clear"

    return {
        "report_id": report_id,
        "generated_at": generated_at,
        "regulatory_alignment": "RBIH MuleHunter.ai Explainability / RBI MRM 2026",
        "subject": {
            "pprt": resolved_pprt,
            "label": node_data.get("persona") or _short(resolved_pprt),
            "bank": bank_id,
            "masked_ifsc": masked_ifsc,
            "cascade_layer": cascade_layer,
            "risk_score": round(effective_score, 4),
            "risk_tier": risk_tier,
            "taint_score": round(taint_score, 4),
            "pass_through_15m_pct": pass_through_15m_pct,
            "freeze_status": freeze_status,
            "freeze_until": freeze_until,
            "dpip_alerts_count": len(matching_alerts),
        },
        "explainability_drivers": explainability_drivers,
        "transaction_trace": transaction_trace,
        "audit_proof": {
            "sha256_chain_head": sha256_chain_head,
            "branch_ledger_head": branch_ledger_head,
            "privacy_guarantee": "RFC 9497 Blind OPRF — Zero Raw PII Exposed",
            "recommended_compliance_action": recommended_action,
        },
    }


class DpipActionRequest(BaseModel):
    emp_id: str = Field(default="DPIP-OPS-01", description="Compliance or bank officer ID.")
    emp_name: str = Field(default="Command Centre Officer", description="Officer display name.")
    reason: str = Field(default="", description="Audit note or dispute reason.")


class AbortScamRequest(BaseModel):
    src_pprt: Optional[str] = None
    dst_pprt: Optional[str] = None
    payer: Optional[str] = None
    payee: Optional[str] = None
    amount: float = Field(default=0.0, ge=0.0)
    risk_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    risk_tier: Optional[str] = None
    active_call: bool = False
    reasons: Optional[list[str]] = None


async def _append_audit_record(
    r: aioredis.Redis,
    *,
    pprt: str,
    emp_id: str,
    emp_name: str,
    branch_ifsc: str,
    evidence_note: str,
    timestamp_utc: str,
) -> BranchAuditEntry:
    last_raw = await r.lindex(AUDIT_REVOCATIONS_KEY, -1)
    if last_raw:
        try:
            prev_hash = str(json.loads(last_raw).get("entry_hash", "0" * 64))
        except Exception:
            prev_hash = "0" * 64
    else:
        prev_hash = "0" * 64

    entry_body = {
        "prev_hash": prev_hash,
        "pprt": pprt,
        "emp_id": emp_id.strip() or "DPIP-OPS-01",
        "emp_name": emp_name.strip() or "Command Centre Officer",
        "branch_ifsc": branch_ifsc.strip().upper(),
        "evidence_note": evidence_note.strip(),
        "timestamp_utc": timestamp_utc,
    }
    entry_hash = _compute_audit_entry_hash(entry_body)
    audit_entry = BranchAuditEntry(entry_hash=entry_hash, **entry_body)
    await r.rpush(AUDIT_REVOCATIONS_KEY, json.dumps(audit_entry.model_dump()))
    return audit_entry


@app.post("/v1/node/{pprt}/dpip-revoke")
async def dpip_revoke_node_freeze(
    pprt: str,
    payload: Optional[DpipActionRequest] = Body(default=None),
) -> dict[str, Any]:
    """Verify node clean, clear any active DPIP freeze, reset taint/risk score to 0.05 (LOW), and log."""
    r = _require_redis()
    _, resolved_pprt = _resolve_target_pprt(pprt)
    node_data = await r.hgetall(_node_key(resolved_pprt))
    bank_id, branch_ifsc = _resolve_home_bank(
        resolved_pprt,
        bank_id=node_data.get("bank_id"),
        branch_ifsc=node_data.get("branch_ifsc"),
    )
    masked_ifsc = _mask_ifsc(branch_ifsc)
    timestamp_utc = datetime.now(timezone.utc).isoformat()
    note = (
        (payload.reason if payload and payload.reason.strip() else "")
        or f"Verified clean via Command Centre; DPIP freeze revoked ({bank_id} {masked_ifsc})"
    )

    await r.delete(f"vajra:freeze:{resolved_pprt}")
    await r.hset(
        _node_key(resolved_pprt),
        mapping={
            "hold": "0",
            "hold_until": "",
            "hold_since": "",
            "hold_reason": "",
            "freeze_reason": "",
            "lien_amount": "",
            "lien_free": "",
            "live_ring": "",
            "dpip_freeze_notified": "0",
            "dpip_revoked": "1",
            "dpip_status": "REVOKED_VERIFIED_CLEAN",
            "taint": "0.050000",
            "taint_score": "0.050000",
            "risk_score": "0.050000",
            "risk_tier": "LOW",
            "trust_shield": "0.900000",
            "reason_codes": json.dumps(["DPIP_FREEZE_REVOKED_VERIFIED_CLEAN"]),
            "last_seen": timestamp_utc,
        },
    )

    audit_entry = await _append_audit_record(
        r,
        pprt=resolved_pprt,
        emp_id=payload.emp_id if payload else "DPIP-OPS-01",
        emp_name=payload.emp_name if payload else "Command Centre Officer",
        branch_ifsc=branch_ifsc,
        evidence_note=note,
        timestamp_utc=timestamp_utc,
    )

    event_payload = {
        "pprt": resolved_pprt,
        "bank_id": bank_id,
        "masked_branch_ifsc": masked_ifsc,
        "risk_tier": "LOW",
        "risk_score": 0.05,
        "taint_score": 0.05,
        "held": False,
        "dpip_revoked": True,
        "dpip_status": "REVOKED_VERIFIED_CLEAN",
        "audit_entry": audit_entry.model_dump(),
        "timestamp_utc": timestamp_utc,
        "message": f"DPIP freeze revoked & verified clean for {bank_id} ({masked_ifsc})",
    }
    await broadcaster.publish("DPIP_FREEZE_REVOKED", event_payload, redis_client=r)
    return {"status": "revoked", **event_payload}


@app.post("/v1/node/{pprt}/dpip-dispute")
async def dpip_dispute_node(
    pprt: str,
    payload: Optional[DpipActionRequest] = Body(default=None),
) -> dict[str, Any]:
    """Mark a node's DPIP alert under inter-bank dispute review, append signed audit entry, and notify."""
    r = _require_redis()
    _, resolved_pprt = _resolve_target_pprt(pprt)
    node_data = await r.hgetall(_node_key(resolved_pprt))
    bank_id, branch_ifsc = _resolve_home_bank(
        resolved_pprt,
        bank_id=node_data.get("bank_id"),
        branch_ifsc=node_data.get("branch_ifsc"),
    )
    masked_ifsc = _mask_ifsc(branch_ifsc)
    timestamp_utc = datetime.now(timezone.utc).isoformat()
    dispute_status = "DISPUTED_UNDER_INTERBANK_REVIEW"
    note = (
        (payload.reason if payload and payload.reason.strip() else "")
        or f"[{dispute_status}] Inter-bank DPIP review requested ({bank_id} {masked_ifsc})"
    )

    await r.hset(
        _node_key(resolved_pprt),
        mapping={
            "dpip_status": dispute_status,
            "dpip_dispute_at": timestamp_utc,
        },
    )

    audit_entry = await _append_audit_record(
        r,
        pprt=resolved_pprt,
        emp_id=payload.emp_id if payload else "DPIP-OPS-01",
        emp_name=payload.emp_name if payload else "Command Centre Officer",
        branch_ifsc=branch_ifsc,
        evidence_note=note,
        timestamp_utc=timestamp_utc,
    )

    event_payload = {
        "pprt": resolved_pprt,
        "bank_id": bank_id,
        "masked_branch_ifsc": masked_ifsc,
        "dpip_status": dispute_status,
        "audit_entry": audit_entry.model_dump(),
        "timestamp_utc": timestamp_utc,
        "message": f"Inter-bank dispute raised ({bank_id} {masked_ifsc}): {dispute_status}",
    }
    await broadcaster.publish("DPIP_DISPUTE_RAISED", event_payload, redis_client=r)
    return {"status": "disputed", **event_payload}


@app.post("/v1/tx/abort-scam")
async def abort_scam_rescue(payload: AbortScamRequest) -> dict[str, Any]:
    """Record a 1930 victim rescue abort, accumulate saved INR amount in Redis, and broadcast SCAM_ABORTED."""
    r = _require_redis()
    raw_src = (payload.src_pprt or payload.payer or "arjun.nair@okicici").strip()
    raw_dst = (payload.dst_pprt or payload.payee or "unknown.payee@upi").strip()
    _, src = _resolve_target_pprt(raw_src)
    _, dst = _resolve_target_pprt(raw_dst)

    now_iso = datetime.now(timezone.utc).isoformat()
    abort_id = f"RESCUE-1930-{uuid.uuid4().hex[:8].upper()}"
    saved_total = float(await r.incrbyfloat("vajra:stats:saved_amount_inr", float(payload.amount)))
    aborts_count = int(await r.incr("vajra:stats:scams_aborted_count"))

    record = {
        "abort_id": abort_id,
        "src_pprt": src,
        "dst_pprt": dst,
        "amount": round(float(payload.amount), 2),
        "risk_score": payload.risk_score,
        "risk_tier": payload.risk_tier or "HIGH",
        "active_call": bool(payload.active_call),
        "reasons": list(payload.reasons or []),
        "helpline": "1930",
        "saved_amount_inr": round(saved_total, 2),
        "scams_aborted_count": aborts_count,
        "timestamp": now_iso,
        "message": (
            f"1930 Helpline Rescue: Aborted INR {payload.amount:,.0f} "
            f"{'coercion-call ' if payload.active_call else ''}payment (total saved INR {saved_total:,.0f})."
        ),
    }
    await r.rpush("vajra:1930:aborts", json.dumps(record))
    await broadcaster.publish("SCAM_ABORTED", record, redis_client=r)
    return {"status": "aborted", **record}


@app.get("/v1/stream/events")
async def stream_events(
    request: Request,
    replay: bool = Query(default=False, description="Replay recent cached events on connect."),
) -> StreamingResponse:
    queue = broadcaster.subscribe()

    async def event_generator() -> AsyncIterator[str]:
        try:
            connected_evt = {
                "id": str(uuid.uuid4()),
                "type": "connected",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "data": {"message": "Subscribed to VajraSense event stream"},
            }
            yield f"id: {connected_evt['id']}\ndata: {json.dumps(connected_evt)}\n\n"

            if replay:
                for past in broadcaster.recent_events():
                    yield f"id: {past['id']}\ndata: {json.dumps(past)}\n\n"

            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"id: {event['id']}\ndata: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            broadcaster.unsubscribe(queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
