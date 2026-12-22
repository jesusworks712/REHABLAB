"""Rate limiter en memoria para el login: máx. 5 intentos por IP en 15 min."""

from __future__ import annotations

import time
from collections import defaultdict
from fastapi import HTTPException, Request, status

MAX_ATTEMPTS = 5
WINDOW_SECONDS = 900  # 15 minutos

_attempts: dict[str, list[float]] = defaultdict(list)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(request: Request) -> None:
    ip = _client_ip(request)
    now = time.monotonic()
    window = [t for t in _attempts[ip] if now - t < WINDOW_SECONDS]
    _attempts[ip] = window
    if len(window) >= MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Demasiados intentos. Espere {WINDOW_SECONDS // 60} minutos.",
        )


def record_attempt(request: Request) -> None:
    ip = _client_ip(request)
    _attempts[ip].append(time.monotonic())


def clear_attempts(request: Request) -> None:
    ip = _client_ip(request)
    _attempts.pop(ip, None)
