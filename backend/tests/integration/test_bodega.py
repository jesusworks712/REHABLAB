"""Bodega (migración 014): solicitudes de reactivos del bacteriólogo y temperaturas de neveras.

Sobre la base de desarrollo en una transacción que siempre se revierte (fixture `db` de conftest).
"""

import uuid
from datetime import timedelta

import pytest
import pytest_asyncio
from sqlalchemy import select

from app.models.inventory import InventoryMovement
from app.models.lab import BacteriologistSection, KardexEntry
from app.models.lot import Lot
from app.models.product import LabSection, Product, Warehouse
from app.models.user import User
from app.schemas.lab import DeliverIn, DeliveryLineIn, RequestCreate, RequestItemIn, TemperatureCorrection, TemperatureIn
from app.schemas.lot import LotCreate
from app.services import lot_service, reagent_request_service as solicitudes, temperature_service as temperaturas
from app.services.exceptions import ServiceError
from app.utils.dates import hoy_bogota


def _usuario(rol: str) -> User:
    return User(id=uuid.uuid4(), email=f"bodega-{uuid.uuid4().hex[:8]}@prueba.local", password_hash="x",
                full_name=f"Prueba {rol}", role=rol, is_active=True)


@pytest_asyncio.fixture
async def escena(db):
    """Bacteriólogo de una sección con un reactivo (2 lotes), otro reactivo de otra sección y Jair."""
    suf = uuid.uuid4().hex[:6].upper()
    sec, otra = LabSection(name=f"Sección E2E {suf}"), LabSection(name=f"Otra sección E2E {suf}")
    bodega = Warehouse(name=f"Bodega E2E {suf}")
    bact, jair, otro_bact = _usuario("bacteriologo"), _usuario("auxiliar"), _usuario("bacteriologo")
    db.add_all([sec, otra, bodega, bact, jair, otro_bact])
    await db.flush()
    db.add(BacteriologistSection(user_id=bact.id, section_id=sec.id, is_primary=True))
    mio = Product(internal_code=f"E2E-M-{suf}", name=f"Reactivo mío {suf}", section_id=sec.id, is_active=True)
    ajeno = Product(internal_code=f"E2E-A-{suf}", name=f"Reactivo ajeno {suf}", section_id=otra.id, is_active=True)
    db.add_all([mio, ajeno])
    await db.flush()
    hoy = hoy_bogota()

    async def lote(numero, cant, dias):
        return (await lot_service.crear_lote(db, LotCreate(
            product_id=mio.id, lot_number=numero, warehouse_id=bodega.id, initial_quantity=cant, unit_cost=5000,
            expiry_date=hoy + timedelta(days=dias)), jair.id)).id

    tarde, pronto = await lote("E2E-TARDE", 4, 300), await lote("E2E-PRONTO", 2, 60)
    return {"bact": bact, "jair": jair, "otro": otro_bact, "mio": mio, "ajeno": ajeno, "sec": sec,
            "tarde": tarde, "pronto": pronto, "bodega": bodega}


@pytest.mark.asyncio
async def test_solicitud_entrega_descuenta_inventario_y_entra_al_kardex(db, escena):
    e = escena
    sol = await solicitudes.crear(db, RequestCreate(items=[RequestItemIn(product_id=e["mio"].id, quantity=3)]), e["bact"])
    assert sol["status"] == "pendiente" and sol["section_id"] == e["sec"].id
    assert (await solicitudes.pendientes(db, e["jair"]))["pending"] >= 1

    # Jair ve los lotes sugeridos en orden FEFO
    vista = await solicitudes.obtener(db, sol["id"], e["jair"])
    assert [x["lot_id"] for x in vista["items"][0]["lots"]] == [e["pronto"], e["tarde"]]

    item = vista["items"][0]["id"]
    with pytest.raises(ServiceError):  # más de lo pedido
        await solicitudes.entregar(db, sol["id"], DeliverIn(lines=[DeliveryLineIn(item_id=item, lot_id=e["tarde"], quantity=4)]), e["jair"])
    with pytest.raises(ServiceError):  # más de lo que tiene el lote
        await solicitudes.entregar(db, sol["id"], DeliverIn(lines=[DeliveryLineIn(item_id=item, lot_id=e["pronto"], quantity=3)]), e["jair"])

    hecho = await solicitudes.entregar(db, sol["id"], DeliverIn(lines=[
        DeliveryLineIn(item_id=item, lot_id=e["pronto"], quantity=2),
        DeliveryLineIn(item_id=item, lot_id=e["tarde"], quantity=1),
    ]), e["jair"])
    assert hecho["status"] == "entregada" and hecho["items"][0]["delivered_quantity"] == 3

    saldos = dict((await db.execute(select(Lot.id, Lot.current_quantity).where(Lot.id.in_([e["pronto"], e["tarde"]])))).all())
    assert float(saldos[e["pronto"]]) == 0 and float(saldos[e["tarde"]]) == 3
    salidas = (await db.scalars(select(InventoryMovement).where(
        InventoryMovement.movement_type == "salida", InventoryMovement.reference_document == hecho["number"]))).all()
    assert sorted(float(m.quantity) for m in salidas) == [1, 2]
    kardex = (await db.scalars(select(KardexEntry).where(KardexEntry.user_id == e["bact"].id))).all()
    assert [(k.entry_type, float(k.quantity)) for k in sorted(kardex, key=lambda k: k.quantity)] == [("ingreso", 1), ("ingreso", 2)]

    with pytest.raises(ServiceError):  # no se entrega dos veces
        await solicitudes.entregar(db, sol["id"], DeliverIn(lines=[DeliveryLineIn(item_id=item, lot_id=e["tarde"], quantity=1)]), e["jair"])


@pytest.mark.asyncio
async def test_bacteriologo_solo_pide_lo_de_su_seccion_y_ve_lo_suyo(db, escena):
    e = escena
    with pytest.raises(ServiceError):
        await solicitudes.crear(db, RequestCreate(items=[RequestItemIn(product_id=e["ajeno"].id, quantity=1)]), e["bact"])
    sol = await solicitudes.crear(db, RequestCreate(items=[RequestItemIn(product_id=e["mio"].id, quantity=1)]), e["bact"])
    with pytest.raises(ServiceError):  # otro bacteriólogo no la ve
        await solicitudes.obtener(db, sol["id"], e["otro"])
    assert all(s["requested_by_id"] == str(e["otro"].id) for s in await solicitudes.listar(db, e["otro"]))
    with pytest.raises(ServiceError):  # ni la cancela
        await solicitudes.cancelar(db, sol["id"], e["otro"])
    assert (await solicitudes.cancelar(db, sol["id"], e["bact"]))["status"] == "cancelada"


@pytest.mark.asyncio
async def test_rechazo_no_mueve_inventario(db, escena):
    e = escena
    sol = await solicitudes.crear(db, RequestCreate(items=[RequestItemIn(product_id=e["mio"].id, quantity=1)]), e["bact"])
    r = await solicitudes.rechazar(db, sol["id"], "No hay reactivo en bodega", e["jair"])
    assert r["status"] == "rechazada" and r["resolution_notes"] == "No hay reactivo en bodega"
    assert float(await db.scalar(select(Lot.current_quantity).where(Lot.id == e["pronto"]))) == 2


@pytest.mark.asyncio
async def test_temperaturas_una_por_turno_y_fuera_de_rango_exige_accion(db, escena):
    e = escena
    nevera = Warehouse(name=f"Nevera E2E {uuid.uuid4().hex[:6]}", temperature_controlled=True, temperature_min=2, temperature_max=8)
    db.add(nevera)
    await db.flush()
    hoy = hoy_bogota()

    ok = await temperaturas.registrar(db, TemperatureIn(warehouse_id=nevera.id, shift="am", temperature=4.5), e["jair"].id)
    assert ok["out_of_range"] is False and ok["min_allowed"] == 2
    with pytest.raises(ServiceError):  # el mismo turno dos veces
        await temperaturas.registrar(db, TemperatureIn(warehouse_id=nevera.id, shift="am", temperature=5), e["jair"].id)
    with pytest.raises(ServiceError):  # fuera de rango sin acción
        await temperaturas.registrar(db, TemperatureIn(warehouse_id=nevera.id, shift="pm", temperature=9.2), e["jair"].id)
    fuera = await temperaturas.registrar(db, TemperatureIn(warehouse_id=nevera.id, shift="pm", temperature=9.2,
                                                           action_taken="Se cerró la puerta y se volvió a medir"), e["jair"].id)
    assert fuera["out_of_range"] is True
    with pytest.raises(ServiceError):  # futuro no
        await temperaturas.registrar(db, TemperatureIn(warehouse_id=nevera.id, shift="am", temperature=5,
                                                       reading_date=hoy + timedelta(days=1)), e["jair"].id)
    with pytest.raises(ServiceError):  # bodega sin control de temperatura
        await temperaturas.registrar(db, TemperatureIn(warehouse_id=e["bodega"].id, shift="am", temperature=20), e["jair"].id)

    corregida = await temperaturas.corregir(db, fuera["id"], TemperatureCorrection(temperature=7.9, reason="Error al digitar"), e["jair"].id)
    assert corregida["out_of_range"] is False and corregida["correction_reason"] == "Error al digitar"

    hoja = await temperaturas.planilla(db, hoy.year, hoy.month)
    mia = next(w for w in hoja["warehouses"] if w["id"] == nevera.id)
    dia = mia["days"][hoy.day - 1]
    assert dia["am"]["temperature"] == 4.5 and dia["pm"]["temperature"] == 7.9
    assert mia["readings"] == 2 and mia["out_of_range"] == 0
