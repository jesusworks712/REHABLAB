"""Carga datos de demostración realistas para RehabLab.

Uso (desde la raíz del proyecto):
    backend/.venv/Scripts/python.exe database/seed_demo.py

- Se conecta con la configuración del backend (DATABASE_URL de backend/.env o el valor por defecto).
- Usa los services del backend para que se validen los datos y queden los movimientos
  y la auditoría. Solo usa SQL/ORM directo donde no hay service: usuarios, proveedores,
  lotes ya vencidos (el service no los acepta) y para fechar los exámenes en el pasado.
- Es idempotente: lo que ya existe (por correo, NIT, código de referencia, número de lote,
  código CUPS, nombre, número de contrato) no se vuelve a crear. Los exámenes solo se
  cargan si no hay exámenes de demo.
- Las fechas son relativas a hoy (hora de Bogotá): lotes vencidos, por vencer en 30 días,
  a 6 meses y a 1 año; exámenes de los últimos 3 meses.
"""

import asyncio
import os
import random
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND))
os.chdir(BACKEND)  # para que Settings lea backend/.env

from sqlalchemy import select, text  # noqa: E402

from app.core.database import AsyncSessionLocal  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.models.contract import Contract, ContractProcedureRate  # noqa: E402
from app.models.costing import OverheadCost  # noqa: E402
from app.models.inventory import InventoryMovement  # noqa: E402
from app.models.lot import Lot  # noqa: E402
from app.models.procedure import Procedure, ProcedureRecipe  # noqa: E402
from app.models.product import Product  # noqa: E402
from app.models.supplier import Supplier, SupplierProduct  # noqa: E402
from app.models.user import User  # noqa: E402
from app.schemas.contract import ContractWrite, RateCreate  # noqa: E402
from app.schemas.costing import ExamCreate, OverheadWrite, ProcedureWrite, RecipeItemCreate  # noqa: E402
from app.schemas.lot import LotCreate  # noqa: E402
from app.schemas.product import ProductWrite  # noqa: E402
from app.services import (  # noqa: E402
    alert_service,
    contract_service,
    costing_service,
    inventory_service,
    lot_service,
    procedure_service,
    product_service,
    recipe_service,
)
from app.services.audit_service import registrar_auditoria  # noqa: E402
from app.utils.dates import LAB_TZ, hoy_bogota  # noqa: E402

PASSWORD = "Lab2024*"
DEMO_NOTE = "Carga demo"
HOY = hoy_bogota()

# ---------------------------------------------------------------- catálogos de la BD
UNIT = {"ml": 1, "L": 2, "und": 3, "kit": 7, "fco": 8, "caja": 9}
SEC = {"QUI": 1, "HEM": 2, "MIC": 3, "INM": 4, "URO": 5, "COA": 7, "HOR": 8, "MT": 9}
BODEGA_PRINCIPAL, NEVERA = 1, 2

USERS = [
    ("pilar.pabon@rehabilitarlab.com", "María del Pilar Pabón", "coordinador"),
    ("auxiliar1@rehabilitarlab.com", "Carolina Muñoz", "auxiliar"),
    ("gerencia@rehabilitarlab.com", "Director General", "gerencia"),
    ("compras@rehabilitarlab.com", "Jorge Ramírez", "compras"),
    ("auditoria@rehabilitarlab.com", "Laura Gómez", "auditor"),
    # Bacteriólogos: solo su Kardex personal de las secciones asignadas (BACT_SECCIONES)
    ("isabel@rehabilitarlab.com", "Isabel (bacterióloga)", "bacteriologo"),
    ("paula@rehabilitarlab.com", "Paula (bacterióloga)", "bacteriologo"),
    ("luis.palencia@rehabilitarlab.com", "Luis Palencia (bacteriólogo)", "bacteriologo"),
]
BACT_SECCIONES = {
    "isabel@rehabilitarlab.com": ["HEM", "COA"],
    "paula@rehabilitarlab.com": ["QUI"],
    "luis.palencia@rehabilitarlab.com": ["MIC", "URO"],
}

SUPPLIERS = [  # clave, razón social, NIT, contacto, teléfono, días de entrega
    ("SIE", "Siemens Healthineers Colombia", "900.123.456-7", "Andrés Rojas", "601 555 0101", 5),
    ("ROC", "Roche Diagnostics Colombia", "800.234.567-8", "Paola Vargas", "601 555 0102", 7),
    ("ABB", "Abbott Laboratories Colombia", "900.345.678-9", "Camilo Torres", "601 555 0103", 6),
    ("BD", "Becton Dickinson Colombia", "800.456.789-0", "Diana Cárdenas", "601 555 0104", 4),
    ("BIO", "BioMérieux Colombia", "900.567.890-1", "Felipe Ortiz", "601 555 0105", 10),
]

# código referencia, nombre, marca, presentación, sección, unidad, mín, máx, costo unitario,
# proveedor, refrigerado, días al vencimiento del registro INVIMA
PRODUCTS = [
    ("SKY-QUI-001", "Reactivo de Glucosa", "Siemens", "Frasco x 500 mL", "QUI", "ml", 500, 2000, 150, "SIE", True, 900),
    ("SKY-QUI-002", "Reactivo de Creatinina", "Roche", "Frasco x 250 mL", "QUI", "ml", 300, 1500, 220, "ROC", True, 1100),
    ("SKY-QUI-003", "Reactivo de Perfil Lipídico", "Siemens", "Kit x 4 frascos x 100 mL", "QUI", "ml", 400, 1800, 350, "SIE", True, 700),
    ("SKY-QUI-004", "Reactivo de Transaminasas TGO/TGP", "Roche", "Frasco x 200 mL", "QUI", "ml", 200, 1000, 260, "ROC", True, 1300),
    ("SKY-HEM-001", "Reactivo de Hemograma", "Sysmex/Siemens", "Galón x 5.000 mL", "HEM", "ml", 1000, 5000, 45, "SIE", False, 800),
    ("SKY-HEM-002", "Diluyente para Hematología", "Sysmex/Siemens", "Caneca x 20 L", "HEM", "L", 10, 50, 85000, "SIE", False, 1500),
    ("SKY-HEM-003", "Reactivo de Hemoglobina Glicosilada", "Abbott", "Kit x 50 pruebas", "HEM", "kit", 2, 10, 850000, "ABB", True, 600),
    ("SKY-COA-001", "Reactivo de PT (Tiempo de Protrombina)", "Siemens", "Vial x 10 mL", "COA", "ml", 200, 800, 900, "SIE", True, 1000),
    ("SKY-COA-002", "Reactivo de PTT", "Siemens", "Vial x 10 mL", "COA", "ml", 200, 800, 1100, "SIE", True, 1000),
    ("SKY-INM-001", "Kit de TSH (Hormona Estimulante de Tiroides)", "Abbott", "Kit x 100 pruebas", "INM", "kit", 2, 8, 1200000, "ABB", True, 750),
    ("SKY-INM-002", "Kit de T4 Libre", "Abbott", "Kit x 100 pruebas", "INM", "kit", 2, 8, 1300000, "ABB", True, 45),
    ("SKY-INM-003", "Kit de PSA Total", "Roche", "Kit x 50 pruebas", "INM", "kit", 1, 5, 950000, "ROC", True, 1200),
    ("SKY-MIC-001", "Agar Sangre", "BioMérieux", "Caja x 10 placas", "MIC", "caja", 20, 100, 65000, "BIO", True, 650),
    ("SKY-MIC-002", "Agar MacConkey", "BioMérieux", "Caja x 10 placas", "MIC", "caja", 15, 80, 58000, "BIO", True, 650),
    ("SKY-MIC-003", "Kit de Coloración Gram", "BioMérieux", "Kit x 4 frascos x 250 mL", "MIC", "kit", 5, 20, 120000, "BIO", False, 20),
    ("SKY-URO-001", "Tiras Reactivas de Orina", "Siemens", "Frasco x 100 tiras", "URO", "fco", 10, 50, 95000, "SIE", False, 900),
    ("SKY-INS-001", "Tubos tapa roja (sin anticoagulante)", "BD Vacutainer", "Caja x 100 tubos", "QUI", "und", 500, 3000, 650, "BD", False, 1400),
    ("SKY-INS-002", "Tubos tapa lila (EDTA)", "BD Vacutainer", "Caja x 100 tubos", "HEM", "und", 500, 3000, 700, "BD", False, 1400),
    ("SKY-INS-003", "Tubos tapa azul (citrato)", "BD Vacutainer", "Caja x 100 tubos", "COA", "und", 300, 2000, 850, "BD", False, 1400),
    ("SKY-INS-004", "Lancetas de punción capilar", "BD", "Caja x 200 unidades", "HEM", "und", 200, 1000, 300, "BD", False, 1400),
]

# Lotes por producto: (letra, días hasta el vencimiento, cantidad, factor de precio, proveedor o None = el del producto)
# Negativo = ya vencido. Algunos productos quedan bajo el mínimo a propósito (alertas de stock).
LOTS = {
    "SKY-QUI-001": [("A", -20, 150, 0.95, None), ("B", 25, 400, 1.00, None), ("C", 360, 1200, 1.05, None)],
    "SKY-QUI-002": [("A", 28, 250, 1.00, None), ("B", 180, 700, 1.04, None)],
    "SKY-QUI-003": [("A", 20, 120, 0.98, None), ("B", 170, 200, 1.03, None)],  # bajo mínimo
    "SKY-QUI-004": [("A", -45, 80, 0.97, None), ("B", 185, 450, 1.00, None), ("C", 365, 300, 1.06, None)],
    "SKY-HEM-001": [("A", 30, 1500, 1.00, None), ("B", 190, 2500, 1.03, None)],
    "SKY-HEM-002": [("A", 175, 15, 1.00, None), ("B", 370, 20, 1.04, None)],
    "SKY-HEM-003": [("A", 22, 1, 1.00, None), ("B", 160, 0.5, 1.05, None)],  # bajo mínimo
    "SKY-COA-001": [("A", -10, 40, 0.96, None), ("B", 27, 150, 1.00, None), ("C", 200, 300, 1.04, None)],
    "SKY-COA-002": [("A", 180, 300, 1.00, None), ("B", 355, 200, 1.05, None)],
    "SKY-INM-001": [("A", 15, 1, 1.00, None), ("B", 175, 3, 1.03, None)],
    "SKY-INM-002": [("A", 190, 2, 1.00, None), ("B", 360, 2, 1.04, None)],
    "SKY-INM-003": [("A", -30, 0.4, 0.95, None), ("B", 165, 0.6, 1.00, None)],  # bajo mínimo
    "SKY-MIC-001": [("A", 12, 10, 1.00, None), ("B", 60, 30, 1.02, None)],
    "SKY-MIC-002": [("A", 18, 8, 1.00, None), ("B", 75, 20, 1.02, None)],
    "SKY-MIC-003": [("A", 200, 6, 1.00, None), ("B", 380, 4, 1.05, None)],
    "SKY-URO-001": [("A", -5, 2, 0.97, None), ("B", 29, 3, 1.00, None), ("C", 210, 4, 1.04, None)],  # bajo mínimo
    "SKY-INS-001": [("A", 340, 800, 1.00, None), ("B", 720, 1000, 1.02, None)],
    "SKY-INS-002": [("A", 330, 700, 1.00, None), ("B", 700, 900, 1.02, None)],
    "SKY-INS-003": [("A", 300, 400, 1.00, None), ("B", 650, 300, 1.03, None)],
    "SKY-INS-004": [("A", 500, 150, 1.00, None)],  # bajo mínimo
}

# CUPS, nombre, sección, minutos, receta [(código referencia, cantidad por examen, obligatorio)]
PROCEDURES = [
    ("903841", "Hemograma completo", "HEM", 15, [("SKY-HEM-001", 2, True), ("SKY-HEM-002", 0.03, True), ("SKY-INS-002", 1, True)]),
    ("903856", "Glucosa en suero", "QUI", 10, [("SKY-QUI-001", 1, True), ("SKY-INS-001", 1, True), ("SKY-INS-004", 1, False)]),
    ("903895", "Creatinina en suero", "QUI", 10, [("SKY-QUI-002", 1, True), ("SKY-INS-001", 1, True)]),
    ("903818", "Perfil lipídico (colesterol total, HDL, LDL, triglicéridos)", "QUI", 20, [("SKY-QUI-003", 4, True), ("SKY-INS-001", 1, True)]),
    ("903830", "TGO (AST)", "QUI", 10, [("SKY-QUI-004", 1, True), ("SKY-INS-001", 1, True)]),
    ("903831", "TGP (ALT)", "QUI", 10, [("SKY-QUI-004", 1, True), ("SKY-INS-001", 1, True)]),
    ("902049", "TSH", "HOR", 25, [("SKY-INM-001", 0.01, True), ("SKY-INS-001", 1, True)]),
    ("902050", "T4 Libre", "HOR", 25, [("SKY-INM-002", 0.01, True), ("SKY-INS-001", 1, True)]),
    ("903809", "Tiempo de Protrombina (PT)", "COA", 15, [("SKY-COA-001", 0.2, True), ("SKY-INS-003", 1, True)]),
    ("903810", "Tiempo de Tromboplastina (PTT)", "COA", 15, [("SKY-COA-002", 0.2, True), ("SKY-INS-003", 1, True)]),
    ("907106", "Uroanálisis completo", "URO", 20, [("SKY-URO-001", 0.01, True)]),
    ("901309", "Coloración Gram", "MIC", 20, [("SKY-MIC-003", 0.005, True)]),
    ("906913", "PSA Total", "MT", 25, [("SKY-INM-003", 0.02, True), ("SKY-INS-001", 1, True)]),
    ("903844", "Hemoglobina Glicosilada", "QUI", 20, [("SKY-HEM-003", 0.02, True), ("SKY-INS-002", 1, True)]),
    ("901304", "Urocultivo", "MIC", 45, [("SKY-MIC-001", 0.1, True), ("SKY-MIC-002", 0.1, True), ("SKY-MIC-003", 0.005, False)]),
]

OVERHEAD = [  # nombre, categoría, monto mensual, cargo, horas al mes
    ("Mano de obra auxiliar", "mano_de_obra", 2_500_000, "Auxiliar de laboratorio", 160),
    ("Mano de obra bacterióloga", "mano_de_obra", 4_500_000, "Bacterióloga", 160),
    ("Servicios públicos (agua, luz, gas)", "servicios_publicos", 1_800_000, None, None),
    ("Depreciación equipos", "depreciacion_equipos", 3_200_000, None, None),
    ("Mantenimiento y calibración", "mantenimiento", 800_000, None, None),
]
MONTHLY_VOLUME = 2000

# Las vigencias pedidas (2024–2025) ya terminaron hoy; se usan las mismas fechas corridas dos
# años para que los contratos estén activos durante los exámenes de los últimos 3 meses.
# Margen objetivo sobre la tarifa por procedimiento: >20 % bueno, 5–15 % justo, negativo = pérdida.
CONTRACTS = [
    {
        "number": "NEPS-2026-0147", "entity": "Nueva EPS", "nit": "900.156.264-2",
        "start": date(2026, 1, 1), "end": date(2027, 12, 31),
        "contact": ("Andrea Ruiz", "602 820 4500", "contratacion.cauca@nuevaeps.com.co"),
        "margins": {"903841": 0.28, "903856": 0.25, "903895": 0.22, "903818": -0.06, "903830": 0.18,
                    "903831": 0.18, "902049": 0.30, "902050": 0.26, "903809": 0.12, "903810": 0.10,
                    "907106": 0.24, "901309": 0.20, "906913": 0.32, "903844": 0.21, "901304": 0.15},
    },
    {
        "number": "COOS-2026-0389", "entity": "Coosalud EPS", "nit": "900.226.715-3",
        "start": date(2026, 6, 1), "end": date(2027, 5, 31),
        "contact": ("Jorge Muñoz", "602 838 1200", "red.prestadores@coosalud.com"),
        "margins": {"903841": 0.14, "903856": 0.12, "903895": 0.09, "903818": 0.07, "903830": 0.10,
                    "903831": 0.10, "902049": -0.09, "902050": 0.08, "903809": 0.06, "907106": 0.11},
    },
    {
        "number": "EMSS-2026-0052", "entity": "Emssanar EPS", "nit": "814.000.337-8",
        "start": date(2026, 3, 1), "end": date(2027, 2, 28),
        "contact": ("Liliana Bolaños", "602 733 0055", "contratos@emssanar.org.co"),
        "margins": {"903841": 0.22, "903856": 0.20, "903895": 0.15, "903818": 0.13, "903830": 0.14,
                    "903831": 0.14, "902049": 0.18, "903809": 0.09, "903810": 0.08, "907106": 0.16,
                    "901309": 0.12, "901304": -0.14},
    },
]

# Peso de cada examen en la demanda (hemograma y glucosa son los más pedidos)
EXAM_WEIGHTS = {"903841": 14, "903856": 12, "903895": 7, "903818": 7, "903830": 4, "903831": 4,
                "902049": 5, "902050": 3, "903809": 3, "903810": 2, "907106": 8, "901309": 2,
                "906913": 2, "903844": 3, "901304": 3}
N_EXAMS = 72

created: dict[str, int] = {}


def count(key: str, n: int = 1) -> None:
    created[key] = created.get(key, 0) + n


def lot_number(sky: str, letra: str) -> str:
    """Siempre el mismo número para el mismo lote (idempotencia)."""
    return f"{sky[4:7]}{random.Random(sky + letra).randint(10000, 99999)}{letra}"


async def seed_users(db) -> dict[str, User]:
    users = {u.email: u for u in (await db.execute(select(User))).scalars()}
    admin = users.get("admin@rehabilitarlab.com")
    if admin is None:
        raise SystemExit("No existe admin@rehabilitarlab.com: crea primero el administrador.")
    for email, name, role in USERS:
        if email in users:
            continue
        user = User(email=email, password_hash=hash_password(PASSWORD), full_name=name, role=role)
        db.add(user)
        await db.flush()
        await registrar_auditoria(db, user_id=admin.id, action="create", entity_type="user",
                                  entity_id=str(user.id), new_values={"email": email, "role": role, "origen": DEMO_NOTE})
        users[email] = user
        count("usuarios")
    # Secciones de los bacteriólogos (idempotente)
    from app.models.lab import BacteriologistSection

    asignadas = {(u, s) for u, s in (await db.execute(
        select(BacteriologistSection.user_id, BacteriologistSection.section_id))).all()}
    for email, codigos in BACT_SECCIONES.items():
        user = users[email]
        for i, code in enumerate(codigos):
            if (user.id, SEC[code]) not in asignadas:
                db.add(BacteriologistSection(user_id=user.id, section_id=SEC[code], is_primary=i == 0))
                count("secciones de bacteriólogos")
    return users


async def seed_suppliers(db) -> dict[str, int]:
    existing = {s.nit: s for s in (await db.execute(select(Supplier))).scalars()}
    ids = {}
    for i, (key, name, nit, contact, phone, _lead) in enumerate(SUPPLIERS, 1):
        s = existing.get(nit)
        if s is None:
            s = Supplier(code=f"PROV-{i:03d}", nit=nit, business_name=name, trade_name=name.replace(" Colombia", ""),
                         city="Bogotá", department="Cundinamarca", payment_terms_days=60)
            db.add(s)
            count("proveedores")
        # Contacto (también completa proveedores creados antes de la migración 005)
        if not s.contact_name:
            s.contact_name, s.phone = contact, phone
            s.email = f"ventas.{key.lower()}@example.com"
        await db.flush()
        ids[key] = s.id
    return ids


async def seed_supplier_products(db, products, suppliers) -> None:
    """Catálogo por proveedor: el proveedor habitual de cada producto (precio de lista) y, si
    algún lote vino de otro proveedor, ese como alternativa (5 % más caro, entrega más lenta)."""
    existing = {(sp.supplier_id, sp.product_id) for sp in (await db.execute(select(SupplierProduct))).scalars()}
    lead = {k: d for k, *_, d in SUPPLIERS}
    alternos = {sky: {o for *_, o in lots if o} for sky, lots in LOTS.items()}
    for sky, _name, _b, _p, _s, _u, _mn, _mx, cost, sup, _c, _i in PRODUCTS:
        ofertas = [(sup, cost, lead[sup])] + [(o, round(cost * 1.05, 2), lead[o] + 3) for o in alternos.get(sky, ()) if o != sup]
        for key, price, days in ofertas:
            pair = (suppliers[key], products[sky])
            if pair in existing:
                continue
            db.add(SupplierProduct(supplier_id=pair[0], product_id=pair[1], unit_price=round(price, 2),
                                   lead_time_days=days, supplier_sku=f"{key}-{sky[4:]}"))
            existing.add(pair)
            count("catálogo proveedores")
    await db.flush()


async def seed_products(db, admin_id) -> dict[str, int]:
    existing = {p.skylab_code: p.id for p in (await db.execute(select(Product))).scalars()}
    for i, (sky, name, brand, pres, sec, unit, mn, mx, _cost, _sup, cold, invima_days) in enumerate(PRODUCTS, 1):
        if sky in existing:
            continue
        reagent = not sky.startswith("SKY-INS")
        data = ProductWrite(
            name=name, internal_code=f"VL-{i:03d}", skylab_code=sky, brand=brand, presentation=pres,
            section_id=SEC[sec], unit_id=UNIT[unit], stock_minimum=mn, stock_maximum=mx,
            invima_registry=f"INVIMA {2019 + i % 5}DM-{20000 + i * 137:07d}",
            invima_expiry_date=HOY + timedelta(days=invima_days),
            is_reagent=reagent, requires_refrigeration=cold,
            storage_temperature_min=2 if cold else 15, storage_temperature_max=8 if cold else 30,
        )
        p = await product_service.crear_producto(db, data, admin_id)
        existing[sky] = p.id
        count("productos")
    return existing


async def seed_lots(db, products, suppliers, admin_id) -> None:
    info = {p[0]: p for p in PRODUCTS}
    existing = {(l.product_id, l.lot_number) for l in (await db.execute(select(Lot))).scalars()}
    for sky, lots in LOTS.items():
        _, _, _, _, _, _, _, _, cost, sup, cold, _ = info[sky]
        for letra, days, qty, factor, other_sup in lots:
            number = lot_number(sky, letra)
            rng = random.Random(number)
            pid = products[sky]
            if (pid, number) in existing:
                continue
            expiry = HOY + timedelta(days=days)
            # Recibido antes del primer examen de demo (hace ~3 meses)
            received = min(HOY - timedelta(days=100 + rng.randint(0, 40)), expiry - timedelta(days=60))
            unit_cost = round(cost * factor, 2)
            values = dict(
                product_id=pid, lot_number=number, supplier_id=suppliers[other_sup or sup],
                warehouse_id=NEVERA if cold else BODEGA_PRINCIPAL, initial_quantity=qty, unit_cost=unit_cost,
                invoice_number=f"FE-{rng.randint(100000, 999999)}", expiry_date=expiry, received_date=received,
                manufacture_date=received - timedelta(days=rng.randint(30, 120)), certificate_of_analysis=True,
            )
            if days > 0:
                lot = await lot_service.crear_lote(db, LotCreate(**values), admin_id)
                lot_id = lot.id
            else:
                # El service no acepta lotes vencidos: se insertan igual que crear_lote (lote + entrada + auditoría)
                lot = Lot(**values, purchase_price=round(qty * unit_cost, 2), current_quantity=qty,
                          status="disponible", created_by=admin_id)
                db.add(lot)
                await db.flush()
                db.add(InventoryMovement(lot_id=lot.id, movement_type="entrada", quantity=qty,
                                         unit_cost_at_movement=unit_cost, reason="Ingreso de lote nuevo",
                                         reference_document=values["invoice_number"],
                                         warehouse_id=values["warehouse_id"], created_by=admin_id))
                await registrar_auditoria(db, user_id=admin_id, action="create", entity_type="lot",
                                          entity_id=lot.id, new_values={**values, "origen": DEMO_NOTE})
                lot_id = lot.id
            # La entrada queda con la fecha en que se recibió el lote
            ts = datetime.combine(received, time(9, 0), tzinfo=LAB_TZ)
            await db.execute(text("UPDATE inventory_movements SET created_at = :ts WHERE lot_id = :id AND movement_type = 'entrada'"),
                             {"ts": ts, "id": lot_id})
            await db.execute(text("UPDATE lots SET created_at = :ts WHERE id = :id"), {"ts": ts, "id": lot_id})
            count("lotes")
            if days <= 0:
                count("lotes vencidos")
    await db.flush()
    vencidos = await lot_service.marcar_lotes_vencidos(db, admin_id)
    await inventory_service.refrescar_stock(db)
    if vencidos:
        print(f"  {len(vencidos)} lotes marcados como vencidos")


async def seed_procedures(db, products, admin_id) -> dict[str, int]:
    existing = {p.cups_code: p.id for p in (await db.execute(select(Procedure))).scalars()}
    recipe = {(r.procedure_id, r.product_id) for r in (await db.execute(select(ProcedureRecipe))).scalars()}
    for cups, name, sec, minutes, items in PROCEDURES:
        if cups not in existing:
            p = await procedure_service.crear_procedimiento(
                db, ProcedureWrite(cups_code=cups, name=name, section_id=SEC[sec], estimated_minutes=minutes,
                                   requires_specialist=sec in ("MIC", "HOR", "MT")), admin_id)
            existing[cups] = p.id
            count("procedimientos")
        for sky, qty, required in items:
            if (existing[cups], products[sky]) in recipe:
                continue
            await recipe_service.agregar_item_receta(
                db, existing[cups], RecipeItemCreate(product_id=products[sky], quantity_per_test=qty, is_required=required), admin_id)
            count("insumos en recetas")
    return existing


async def seed_overhead(db, admin_id) -> None:
    existing = {c.name for c in (await db.execute(select(OverheadCost))).scalars()}
    inicio_mes = HOY.replace(day=1)
    desde = (inicio_mes - timedelta(days=95)).replace(day=1)  # vigentes desde antes de los exámenes
    for name, cat, amount, position, hours in OVERHEAD:
        if name in existing:
            continue
        await costing_service.crear_costo_indirecto(
            db, OverheadWrite(name=name, category=cat, monthly_amount=amount, position=position,
                              monthly_hours=hours, effective_from=desde), admin_id)
        count("costos indirectos")
    if await costing_service.obtener_volumen_mensual(db) != MONTHLY_VOLUME:
        await costing_service.actualizar_volumen_mensual(db, MONTHLY_VOLUME, admin_id)
    else:
        await costing_service.recalcular_asignaciones(db)


async def seed_contracts(db, procedures, admin_id) -> dict[str, int]:
    existing = {c.contract_number: c.id for c in (await db.execute(select(Contract))).scalars()}
    rates = {(r.contract_id, r.procedure_id) for r in (await db.execute(select(ContractProcedureRate))).scalars()}
    cost = {cups: (await costing_service.calcular_costo_total_procedimiento(db, pid)).total_cost
            for cups, pid in procedures.items()}
    for c in CONTRACTS:
        if c["number"] not in existing:
            name, phone, email = c["contact"]
            r = await contract_service.crear_contrato(
                db, ContractWrite(entity_name=c["entity"], entity_nit=c["nit"], contract_number=c["number"],
                                  start_date=c["start"], end_date=c["end"], contact_name=name,
                                  contact_phone=phone, contact_email=email,
                                  notes="Contrato de prestación de servicios de laboratorio clínico (evento)."), admin_id)
            existing[c["number"]] = r.id
            count("contratos")
        cid = existing[c["number"]]
        for cups, margin in c["margins"].items():
            if (cid, procedures[cups]) in rates:
                continue
            # Tarifa = costo estimado / (1 − margen), redondeada a centenas como en un tarifario
            rate = round(cost[cups] / (1 - margin), -2)
            await contract_service.agregar_tarifa(
                db, cid, RateCreate(procedure_id=procedures[cups], agreed_rate=rate, effective_from=c["start"]), admin_id)
            count("tarifas")
    return existing


async def seed_exams(db, procedures, contracts, users) -> None:
    if (await db.execute(text("SELECT 1 FROM procedure_logs WHERE notes = :n LIMIT 1"), {"n": DEMO_NOTE})).first():
        print("  Los exámenes de demo ya existen: no se cargan de nuevo")
        return
    rng = random.Random(3100)
    by_contract = {contracts[c["number"]]: set(c["margins"]) for c in CONTRACTS}
    staff = [users["auxiliar1@rehabilitarlab.com"].id] * 3 + [users["pilar.pabon@rehabilitarlab.com"].id]
    cups_list = list(EXAM_WEIGHTS)
    weights = [EXAM_WEIGHTS[c] for c in cups_list]

    # Fechas: días hábiles de los últimos 90 días, en la mañana (toma de muestras)
    moments = []
    for _ in range(N_EXAMS):
        while True:
            d = HOY - timedelta(days=rng.randint(1, 90))
            if d.weekday() < 6:
                break
        moments.append(datetime.combine(d, time(rng.randint(6, 11), rng.randint(0, 59)), tzinfo=LAB_TZ))
    moments.sort()  # en orden cronológico para que el FEFO descuente como pasó en la realidad

    for ts in moments:
        cups = rng.choices(cups_list, weights)[0]
        options = [cid for cid, procs in by_contract.items() if cups in procs]
        contract_id = rng.choice(options) if options and rng.random() > 0.06 else None  # ~6 % particulares
        exam = await costing_service.registrar_examen_realizado(
            db, ExamCreate(procedure_id=procedures[cups], contract_id=contract_id,
                           patient_identifier=f"CC {rng.randint(1_000_000_000, 1_099_999_999)}", notes=DEMO_NOTE),
            rng.choice(staff))
        await db.execute(text("UPDATE procedure_logs SET performed_at = :ts WHERE id = :id"), {"ts": ts, "id": exam.id})
        await db.execute(text("UPDATE inventory_movements SET created_at = :ts WHERE procedure_log_id = :id"), {"ts": ts, "id": exam.id})
        count("exámenes")
    await inventory_service.refrescar_stock(db)


async def seed_alerts(db) -> None:
    for name in ("generar_alertas_vencimiento", "generar_alertas_stock_minimo", "generar_alertas_invima", "generar_alertas_contratos"):
        try:
            async with db.begin_nested():
                r = await getattr(alert_service, name)(db)
            count("alertas", r.creadas)
        except Exception as exc:  # noqa: BLE001
            print(f"  ⚠ {name}: {str(exc).splitlines()[0][:160]}")


async def main() -> None:
    print(f"Carga demo RehabLab — hoy {HOY:%d/%m/%Y}")
    steps = [
        ("Usuarios", None), ("Proveedores", None), ("Productos", None), ("Lotes", None),
        ("Procedimientos y recetas", None), ("Costos indirectos", None), ("Contratos y tarifas", None),
        ("Exámenes", None), ("Alertas", None),
    ]
    async with AsyncSessionLocal() as db:
        # Cada paso se guarda por separado: si uno falla, al volver a correr se continúa
        users = await seed_users(db); await db.commit(); print("✓", steps[0][0])
        admin_id = users["admin@rehabilitarlab.com"].id
        suppliers = await seed_suppliers(db); await db.commit(); print("✓", steps[1][0])
        products = await seed_products(db, admin_id); await db.commit(); print("✓", steps[2][0])
        await seed_supplier_products(db, products, suppliers); await db.commit(); print("✓ Catálogo de proveedores")
        await seed_lots(db, products, suppliers, admin_id); await db.commit(); print("✓", steps[3][0])
        procedures = await seed_procedures(db, products, admin_id); await db.commit(); print("✓", steps[4][0])
        await seed_overhead(db, admin_id); await db.commit(); print("✓", steps[5][0])
        contracts = await seed_contracts(db, procedures, admin_id); await db.commit(); print("✓", steps[6][0])
        await seed_exams(db, procedures, contracts, users); await db.commit(); print("✓", steps[7][0])
        await seed_alerts(db); await db.commit(); print("✓", steps[8][0])

        print("\nCreado en esta ejecución:")
        if not created:
            print("  nada nuevo (los datos de demo ya estaban cargados)")
        for k, v in created.items():
            print(f"  {k:<20} {v}")

        totals = (await db.execute(text("""
            SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM suppliers), (SELECT count(*) FROM products),
                   (SELECT count(*) FROM lots), (SELECT count(*) FROM lots WHERE status = 'vencido'),
                   (SELECT count(*) FROM procedures), (SELECT count(*) FROM contracts),
                   (SELECT count(*) FROM contract_procedure_rates), (SELECT count(*) FROM procedure_logs),
                   (SELECT count(*) FROM procedure_logs WHERE margin < 0),
                   (SELECT count(*) FROM alerts WHERE status = 'activa')
        """))).one()
        labels = ["usuarios", "proveedores", "productos", "lotes", "  vencidos", "procedimientos", "contratos",
                  "tarifas", "exámenes", "  con pérdida", "alertas activas"]
        print("\nTotal en la base de datos:")
        for label, value in zip(labels, totals):
            print(f"  {label:<20} {value}")
        print(f"\nContraseña de los usuarios nuevos: {PASSWORD}")


if __name__ == "__main__":
    asyncio.run(main())
