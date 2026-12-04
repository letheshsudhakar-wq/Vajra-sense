from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import math
import os
import uuid
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Literal, Optional

import nacl.bindings
import redis.asyncio as aioredis
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

# Load backend/.env (utf-8-sig handles optional UTF-8 BOM without altering .env).
ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH, override=False, encoding="utf-8-sig")

REDIS_URL = os.getenv("REDIS_URL", "")
OPRF_SECRET_KEY_RAW = os.getenv("OPRF_SECRET_KEY", "")

TAINT_DECAY = 0.75
TAINT_EPSILON = 0.01
MAX_TAINT_HOPS = 6
RECENT_EVENTS_KEY = "vajra:events:recent"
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


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    global redis_client, oprf_scalar
    oprf_scalar = _load_oprf_scalar(OPRF_SECRET_KEY_RAW)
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
    evaluated_element_b64: str
    evaluated_element_hex: str
    oprf_output_hex: Optional[str] = None


class RiskScoreRequest(BaseModel):
    payee: str = Field(..., min_length=1, description="Payee VPA, account ID, or OPRF token.")
    payer: Optional[str] = Field(default=None, description="Optional payer VPA or account ID.")
    amount: float = Field(default=0.0, ge=0.0, description="Transaction amount in INR.")
    oprf_token: Optional[str] = Field(
        default=None,
        description="Optional pre-computed OPRF token to look up cross-bank taint.",
    )
    is_new_payee: bool = Field(default=False, description="Whether payee is unseen by payer.")


class RiskScoreResponse(BaseModel):
    payee: str
    oprf_token: str
    risk_score: float
    risk_level: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    recommended_action: Literal["ALLOW", "WARN", "CHALLENGE", "BLOCK"]
    taint_score: float
    hop_distance: Optional[int] = None
    graph_metrics: dict[str, Any]
    reasons: list[str]


class TxIngestRequest(BaseModel):
    tx_id: Optional[str] = Field(default=None, description="Unique transaction ID.")
    sender: str = Field(..., min_length=1, description="Sender VPA, account ID, or token.")
    receiver: str = Field(..., min_length=1, description="Receiver VPA, account ID, or token.")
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
    max_hops: int = Field(default=MAX_TAINT_HOPS, ge=1, le=12)
    metadata: dict[str, Any] = Field(default_factory=dict)


class TaintedNodeUpdate(BaseModel):
    node: str
    previous_taint: float
    new_taint: float
    hop: int


class TxIngestResponse(BaseModel):
    tx_id: str
    sender: str
    receiver: str
    amount: float
    taint_decay_factor: float = TAINT_DECAY
    sender_taint: float
    receiver_taint: float
    propagated_nodes: list[TaintedNodeUpdate]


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


def _derive_oprf_token(identifier: str) -> str:
    msg = identifier.encode("utf-8")
    point = oprf_hash_to_group(msg)
    evaluated = _point_scalarmult(oprf_scalar, point)
    evaluated_bytes = ristretto255_encode(evaluated)
    return oprf_finalize(msg, evaluated_bytes).hex()


async def _get_node_state(r: aioredis.Redis, node_id: str) -> dict[str, Any]:
    data = await r.hgetall(_node_key(node_id))
    in_deg = await r.scard(_in_edges_key(node_id))
    out_deg = await r.scard(_out_edges_key(node_id))
    hop_raw = data.get("hop_distance")
    return {
        "taint": float(data.get("taint", 0.0)),
        "hop_distance": int(hop_raw) if hop_raw is not None and hop_raw != "" else None,
        "tx_count": int(data.get("tx_count", 0)),
        "total_received": float(data.get("total_received", 0.0)),
        "total_sent": float(data.get("total_sent", 0.0)),
        "in_degree": int(in_deg or 0),
        "out_degree": int(out_deg or 0),
        "last_seen": data.get("last_seen"),
    }


async def _propagate_taint_bfs(
    r: aioredis.Redis,
    seeds: list[tuple[str, float, int]],
    max_hops: int,
) -> list[TaintedNodeUpdate]:
    """
    Propagate taint downstream across graph:out edges with TAINT_DECAY (0.75x) per hop.
    """
    updates: list[TaintedNodeUpdate] = []
    # Track highest candidate taint queued per node to avoid redundant work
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
                    "hop_distance": str(hop),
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
    return {"status": "ok" if redis_ok else "degraded", "redis": redis_ok}


@app.post("/v1/oprf/evaluate", response_model=OPRFEvaluateResponse)
async def oprf_evaluate(payload: OPRFEvaluateRequest) -> OPRFEvaluateResponse:
    if not oprf_scalar:
        raise HTTPException(status_code=500, detail="OPRF secret key not initialized")

    if payload.blinded_element:
        blinded_bytes, detected_enc = _decode_point_input(payload.blinded_element)
        try:
            blinded_point = ristretto255_decode(blinded_bytes)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid ristretto255 point: {exc}") from exc

        evaluated_point = _point_scalarmult(oprf_scalar, blinded_point)
        evaluated_bytes = ristretto255_encode(evaluated_point)
        eval_b64 = base64.b64encode(evaluated_bytes).decode("ascii")
        eval_hex = evaluated_bytes.hex()
        out_enc = payload.encoding or detected_enc
        return OPRFEvaluateResponse(
            mode="blind",
            evaluated_element=eval_hex if out_enc == "hex" else eval_b64,
            evaluated_element_b64=eval_b64,
            evaluated_element_hex=eval_hex,
            oprf_output_hex=None,
        )

    assert payload.input is not None
    msg = payload.input.encode("utf-8")
    point = oprf_hash_to_group(msg)
    evaluated_point = _point_scalarmult(oprf_scalar, point)
    evaluated_bytes = ristretto255_encode(evaluated_point)
    final_output = oprf_finalize(msg, evaluated_bytes)
    eval_b64 = base64.b64encode(evaluated_bytes).decode("ascii")
    eval_hex = evaluated_bytes.hex()
    out_enc = payload.encoding or "base64"
    return OPRFEvaluateResponse(
        mode="direct",
        evaluated_element=eval_hex if out_enc == "hex" else eval_b64,
        evaluated_element_b64=eval_b64,
        evaluated_element_hex=eval_hex,
        oprf_output_hex=final_output.hex(),
    )


@app.post("/v1/tx/ingest", response_model=TxIngestResponse)
async def tx_ingest(payload: TxIngestRequest) -> TxIngestResponse:
    r = _require_redis()
    tx_id = payload.tx_id or f"tx_{uuid.uuid4().hex[:12]}"
    now_iso = datetime.now(timezone.utc).isoformat()

    # Persist transaction record and graph edges
    tx_record = {
        "tx_id": tx_id,
        "sender": payload.sender,
        "receiver": payload.receiver,
        "amount": str(payload.amount),
        "is_fraud": "1" if payload.is_fraud else "0",
        "timestamp": now_iso,
        "metadata": json.dumps(payload.metadata),
    }

    pipe = r.pipeline()
    pipe.hset(_tx_key(tx_id), mapping=tx_record)
    pipe.sadd(_out_edges_key(payload.sender), payload.receiver)
    pipe.sadd(_in_edges_key(payload.receiver), payload.sender)
    pipe.hincrby(_node_key(payload.sender), "tx_count", 1)
    pipe.hincrbyfloat(_node_key(payload.sender), "total_sent", payload.amount)
    pipe.hset(_node_key(payload.sender), "last_seen", now_iso)
    pipe.hincrby(_node_key(payload.receiver), "tx_count", 1)
    pipe.hincrbyfloat(_node_key(payload.receiver), "total_received", payload.amount)
    pipe.hset(_node_key(payload.receiver), "last_seen", now_iso)
    await pipe.execute()

    sender_raw = await r.hget(_node_key(payload.sender), "taint")
    sender_taint = float(sender_raw) if sender_raw is not None else 0.0
    sender_hop_raw = await r.hget(_node_key(payload.sender), "hop_distance")
    sender_hop = int(sender_hop_raw) if sender_hop_raw is not None and sender_hop_raw != "" else 0

    seeds: list[tuple[str, float, int]] = []
    if sender_taint >= TAINT_EPSILON:
        seeds.append((payload.receiver, sender_taint * TAINT_DECAY, sender_hop + 1))

    explicit_taint = payload.source_taint
    if payload.is_fraud and explicit_taint is None:
        explicit_taint = 1.0
    if explicit_taint is not None and explicit_taint > 0.0:
        seeds.append((payload.receiver, explicit_taint, 0))

    propagated_nodes = await _propagate_taint_bfs(r, seeds, max_hops=payload.max_hops)

    receiver_raw = await r.hget(_node_key(payload.receiver), "taint")
    receiver_taint = float(receiver_raw) if receiver_raw is not None else 0.0

    await broadcaster.publish(
        "tx_ingested",
        {
            "tx_id": tx_id,
            "sender": payload.sender,
            "receiver": payload.receiver,
            "amount": payload.amount,
            "is_fraud": payload.is_fraud,
            "sender_taint": round(sender_taint, 6),
            "receiver_taint": round(receiver_taint, 6),
            "propagated_nodes": [u.model_dump() for u in propagated_nodes],
        },
        redis_client=r,
    )

    return TxIngestResponse(
        tx_id=tx_id,
        sender=payload.sender,
        receiver=payload.receiver,
        amount=payload.amount,
        sender_taint=round(sender_taint, 6),
        receiver_taint=round(receiver_taint, 6),
        propagated_nodes=propagated_nodes,
    )


@app.post("/v1/risk/score", response_model=RiskScoreResponse)
async def risk_score(payload: RiskScoreRequest) -> RiskScoreResponse:
    r = _require_redis()
    derived_token = _derive_oprf_token(payload.payee)
    token_to_use = payload.oprf_token or derived_token

    payee_state = await _get_node_state(r, payload.payee)
    token_state = (
        await _get_node_state(r, token_to_use)
        if token_to_use != payload.payee
        else payee_state
    )

    taint_score = max(payee_state["taint"], token_state["taint"])
    hop_distance = (
        payee_state["hop_distance"]
        if payee_state["taint"] >= token_state["taint"]
        else token_state["hop_distance"]
    )
    in_degree = max(payee_state["in_degree"], token_state["in_degree"])
    out_degree = max(payee_state["out_degree"], token_state["out_degree"])
    total_received = max(payee_state["total_received"], token_state["total_received"])
    total_sent = max(payee_state["total_sent"], token_state["total_sent"])
    tx_count = max(payee_state["tx_count"], token_state["tx_count"])

    reasons: list[str] = []

    # 1. Graph taint component (dominant signal)
    if taint_score > 0:
        hop_note = f" (hop {hop_distance})" if hop_distance is not None else ""
        reasons.append(f"Payee graph taint score is {taint_score:.2f}{hop_note}")

    # 2. Mule pass-through / fan-in velocity heuristics
    passthrough_ratio = (total_sent / total_received) if total_received > 0 else 0.0
    velocity_risk = 0.0
    if in_degree >= 5 and passthrough_ratio >= 0.7:
        velocity_risk = 0.35
        reasons.append(
            f"High fan-in ({in_degree} senders) with rapid pass-through ratio ({passthrough_ratio:.2f})"
        )
    elif in_degree >= 3:
        velocity_risk = 0.15
        reasons.append(f"Elevated incoming counterparties ({in_degree})")

    # 3. Amount & new-payee heuristic
    amount_risk = 0.0
    if payload.amount >= 50000:
        amount_risk = 0.20
        reasons.append(f"High-value transfer ({payload.amount:,.2f} INR)")
    elif payload.amount >= 10000:
        amount_risk = 0.10
        reasons.append(f"Moderate-high transfer ({payload.amount:,.2f} INR)")

    new_payee_risk = 0.08 if payload.is_new_payee else 0.0
    if payload.is_new_payee:
        reasons.append("First-time payment to an unfamiliar payee")

    combined = min(1.0, max(taint_score, 0.70 * taint_score + velocity_risk + amount_risk + new_payee_risk))
    combined = round(combined, 4)

    if combined >= 0.85:
        risk_level: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "CRITICAL"
        action: Literal["ALLOW", "WARN", "CHALLENGE", "BLOCK"] = "BLOCK"
    elif combined >= 0.65:
        risk_level = "HIGH"
        action = "CHALLENGE"
    elif combined >= 0.35:
        risk_level = "MEDIUM"
        action = "WARN"
    else:
        risk_level = "LOW"
        action = "ALLOW"
        if not reasons:
            reasons.append("No adverse graph taint or velocity signals detected")

    graph_metrics = {
        "in_degree": in_degree,
        "out_degree": out_degree,
        "tx_count": tx_count,
        "total_received": round(total_received, 2),
        "total_sent": round(total_sent, 2),
        "passthrough_ratio": round(passthrough_ratio, 4),
    }

    await broadcaster.publish(
        "risk_scored",
        {
            "payee": payload.payee,
            "payer": payload.payer,
            "amount": payload.amount,
            "risk_score": combined,
            "risk_level": risk_level,
            "recommended_action": action,
            "taint_score": round(taint_score, 6),
        },
        redis_client=r,
    )

    return RiskScoreResponse(
        payee=payload.payee,
        oprf_token=token_to_use,
        risk_score=combined,
        risk_level=risk_level,
        recommended_action=action,
        taint_score=round(taint_score, 6),
        hop_distance=hop_distance,
        graph_metrics=graph_metrics,
        reasons=reasons,
    )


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
            yield f"id: {connected_evt['id']}\nevent: connected\ndata: {json.dumps(connected_evt)}\n\n"

            if replay:
                for past in broadcaster.recent_events():
                    yield f"id: {past['id']}\nevent: {past['type']}\ndata: {json.dumps(past)}\n\n"

            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"id: {event['id']}\nevent: {event['type']}\ndata: {json.dumps(event)}\n\n"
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
