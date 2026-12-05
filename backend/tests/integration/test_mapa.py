"""Mapa de actividad (capa B): agregación, privacidad y permisos.

Usa la base de desarrollo dentro de una transacción que SIEMPRE se revierte: crea usuarios y
eventos de prueba en un período antiguo (enero de 2020) y no deja rastro. Si la base no está
disponible, las pruebas de agregación se omiten.
"""

import json
import uuid
from datetime import date, datetime, timezone

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from app.api.deps import get_current_user
from app.core.config import get_settings
from app.main import app
from app.models.audit import AuditLog
from app.models.user import User
from app.services import mapa_service

DESDE, HASTA = date(2020, 1, 1), date(2020, 1, 7)


def _usuario(rol: str, nombre: str) -> User:
    return User(id=uuid.uuid4(), email=f"mapa-{uuid.uuid4().hex[:8]}@prueba.local", password_hash="x",
                full_name=nombre, role=rol, is_active=True)


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine(get_settings().DATABASE_URL, poolclass=NullPool)
    try:
        conn = await engine.connect()
    except Exception as e:  # noqa: BLE001
        await engine.dispose()
        pytest.skip(f"Base de datos no disponible: {e}")
    trans = await conn.begin()
    session = AsyncSession(bind=conn, expire_on_commit=False)
    try:
        yield session
    finally:
        await session.close()
        await trans.rollback()
        await conn.close()
        await engine.dispose()


@pytest_asyncio.fixture
async def escenario(db):
    """2 de estadística piden a coordinación (3 solicitudes), coordinación aprueba 2 y devuelve 1,
    bodega entrega 4 traslados a coordinación, 1 evento fuera del período y 1 de catálogo sin flujo."""
    u = {
        "eli": _usuario("estadistica", "Prueba Estadística Uno"),
        "eli2": _usuario("estadistica", "Prueba Estadística Dos"),
        "pilar": _usuario("coordinador", "Prueba Coordinadora"),
        "jair": _usuario("auxiliar", "Prueba Bodega"),
        "gerente": _usuario("gerencia", "Prueba Gerencia"),
        "admin": _usuario("admin", "Prueba Admin"),
    }
    db.add_all(u.values())
    await db.flush()
    t = datetime(2020, 1, 3, 15, tzinfo=timezone.utc)

    def ev(actor, tipo, destino=None, rol=None, cuando=t, n=1):
        for _ in range(n):
            db.add(AuditLog(user_id=u[actor].id, action="x", entity_type="purchase_order", description="prueba",
                            event_type=tipo, target_user_id=u[destino].id if destino else None,
                            target_role=rol, created_at=cuando))

    ev("eli", "solicitud", rol="coordinador", n=2)
    ev("eli2", "solicitud", rol="coordinador")
    ev("pilar", "aprobacion", destino="eli", n=2)
    ev("pilar", "devolucion", destino="eli2")
    ev("jair", "entrega", destino="pilar", n=4)
    ev("eli", "solicitud", rol="coordinador", cuando=datetime(2020, 2, 1, tzinfo=timezone.utc))  # fuera
    db.add(AuditLog(user_id=u["admin"].id, action="create", entity_type="product", description="catálogo",
                    created_at=t))  # sin flujo
    await db.flush()
    return u


def _con_eventos(r: dict) -> dict:
    return {(a["origen"], a["destino"], a["tipo"]): a["cantidad"] for a in r["aristas"] if a["cantidad"]}


@pytest.mark.asyncio
async def test_agregacion_por_rol(db, escenario):
    r = await mapa_service.actividad(db, escenario["admin"], DESDE, HASTA, "rol")
    assert _con_eventos(r) == {
        ("rol:estadistica", "rol:coordinador", "solicitud"): 3,
        ("rol:coordinador", "rol:estadistica", "aprobacion"): 2,
        ("rol:coordinador", "rol:estadistica", "devolucion"): 1,
        ("rol:auxiliar", "rol:coordinador", "entrega"): 4,
    }
    assert sum(_con_eventos(r).values()) == 10  # ni el evento de febrero ni el de catálogo


@pytest.mark.asyncio
async def test_agregacion_por_persona_para_admin(db, escenario):
    u = escenario
    r = await mapa_service.actividad(db, u["admin"], DESDE, HASTA, "persona")
    e = _con_eventos(r)
    assert r["agrupar"] == "persona"
    assert e[(f"persona:{u['eli'].id}", "rol:coordinador", "solicitud")] == 2
    assert e[(f"persona:{u['pilar'].id}", f"persona:{u['eli'].id}", "aprobacion")] == 2
    assert e[(f"persona:{u['jair'].id}", f"persona:{u['pilar'].id}", "entrega")] == 4


@pytest.mark.asyncio
async def test_filtro_por_tipo(db, escenario):
    r = await mapa_service.actividad(db, escenario["admin"], DESDE, HASTA, "rol", tipo="entrega")
    assert _con_eventos(r) == {("rol:auxiliar", "rol:coordinador", "entrega"): 4}


@pytest.mark.asyncio
async def test_gerencia_no_recibe_nombres_aunque_pida_persona(db, escenario):
    r = await mapa_service.actividad(db, escenario["gerente"], DESDE, HASTA, "persona")
    assert r["agrupar"] == "rol"
    texto = json.dumps(r, default=str)
    for usuario in escenario.values():
        assert usuario.full_name not in texto
        assert str(usuario.id) not in texto
    assert all(n["tipo"] == "rol" for n in r["nodos"])


@pytest.mark.asyncio
async def test_bodega_solo_ve_sus_flujos(db, escenario):
    r = await mapa_service.actividad(db, escenario["jair"], DESDE, HASTA, "rol")
    assert set(_con_eventos(r)) == {("rol:auxiliar", "rol:coordinador", "entrega")}


@pytest.mark.parametrize("ruta", ["/api/v1/mapa/roles", "/api/v1/mapa/actividad", "/api/v1/mapa/pendientes"])
@pytest.mark.parametrize("rol", ["bacteriologo", "compras", "estadistica"])
@pytest.mark.asyncio
async def test_roles_sin_permiso_reciben_403(ruta, rol):
    app.dependency_overrides[get_current_user] = lambda: _usuario(rol, "Sin permiso")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r = await c.get(ruta)
        assert r.status_code == 403
    finally:
        app.dependency_overrides.clear()
