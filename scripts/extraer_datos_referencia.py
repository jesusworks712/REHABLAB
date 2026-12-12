"""Extrae datos de los archivos de referencia del laboratorio para carga en RehabLab.

Genera dos CSV listos para revisión y carga masiva:
1. siemens_catalogo.csv — Productos Siemens/Atellica con códigos, presentación, rendimiento y precios
2. kardex_productos.csv — Productos del Kardex Nov 2026 con tipo, clase de riesgo, INVIMA y saldo

Uso:
    cd backend
    python -I ../scripts/extraer_datos_referencia.py
"""

import os
import sys
from pathlib import Path

try:
    import openpyxl
except ImportError:
    print("Instalando openpyxl...")
    os.system(f"{sys.executable} -m pip install openpyxl -q")
    import openpyxl

BASE = Path(__file__).resolve().parent.parent
DATOS = BASE / "datos_referencia" / "03_Inventario_y_Estadisticas"
OUT = BASE / "datos_referencia"

# ---------------------------------------------------------------------------
# 1) FORMATO DE PEDIDOS SIEMENS
# ---------------------------------------------------------------------------
def extraer_siemens():
    path = DATOS / "Formato de Pedidos 2026 (9) (1).xlsx"
    if not path.exists():
        print(f"  ✗ No se encontró {path.name}")
        return

    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb.worksheets[0]  # "Rehabilitar (2)"

    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    productos = []
    area_actual = None

    for row in rows:
        vals = [v for v in row if v is not None]
        if not vals:
            continue

        area = row[0]
        codigo = row[1]
        nombre = row[2]
        presentacion = row[3]
        pruebas = row[4]
        valor = row[5]
        cantidad = row[6]

        # Detectar fila de producto (código numérico)
        if codigo and str(codigo).replace(".", "").replace(",", "").strip().isdigit():
            cod = str(int(float(str(codigo).replace(",", "")))).strip()
            if area and str(area).strip() and str(area).strip() != "NaN":
                area_actual = str(area).strip()

            nom = str(nombre).strip() if nombre else ""
            # Limpiar nombres que empiezan con código
            if nom.startswith(cod + "-"):
                nom = nom[len(cod) + 1:]

            pres = str(presentacion).strip() if presentacion else ""
            rend = None
            if pruebas:
                try:
                    rend = int(float(str(pruebas)))
                except (ValueError, TypeError):
                    pass

            precio = None
            if valor:
                try:
                    precio = round(float(str(valor)))
                except (ValueError, TypeError):
                    pass

            # Clasificar tipo de producto
            tipo = clasificar_siemens(nom, pres, area_actual)

            productos.append({
                "codigo_siemens": cod,
                "nombre": nom,
                "area_equipo": area_actual or "",
                "presentacion": pres,
                "pruebas_por_kit": rend,
                "precio_cop": precio,
                "tipo_producto": tipo,
            })

    # Escribir CSV
    out_path = OUT / "siemens_catalogo.csv"
    with open(out_path, "w", encoding="utf-8-sig") as f:
        f.write("codigo_siemens,nombre,area_equipo,presentacion,pruebas_por_kit,precio_cop,tipo_producto\n")
        for p in productos:
            vals = [
                p["codigo_siemens"],
                f'"{p["nombre"]}"',
                f'"{p["area_equipo"]}"',
                f'"{p["presentacion"]}"',
                str(p["pruebas_por_kit"] or ""),
                str(p["precio_cop"] or ""),
                p["tipo_producto"],
            ]
            f.write(",".join(vals) + "\n")

    # Resumen
    reactivos = [p for p in productos if p["tipo_producto"] == "reactivo"]
    controles = [p for p in productos if p["tipo_producto"] == "control"]
    calibradores = [p for p in productos if p["tipo_producto"] == "calibrador"]
    consumibles = [p for p in productos if p["tipo_producto"] in ("diluyente", "solucion_lavado", "insumo")]
    con_precio = [p for p in productos if p["precio_cop"]]
    con_rendimiento = [p for p in productos if p["pruebas_por_kit"]]

    print(f"\n  CATÁLOGO SIEMENS — {out_path.name}")
    print(f"  Total productos:   {len(productos)}")
    print(f"  Reactivos:         {len(reactivos)}")
    print(f"  Controles/QC:      {len(controles)}")
    print(f"  Calibradores:      {len(calibradores)}")
    print(f"  Consumibles:       {len(consumibles)}")
    print(f"  Con precio:        {len(con_precio)}")
    print(f"  Con rendimiento:   {len(con_rendimiento)}")

    # Áreas
    areas = {}
    for p in productos:
        a = p["area_equipo"]
        areas[a] = areas.get(a, 0) + 1
    print(f"\n  Áreas del equipo:")
    for a, n in sorted(areas.items()):
        print(f"    {a}: {n} productos")

    return productos


def clasificar_siemens(nombre: str, presentacion: str, area: str) -> str:
    """Clasifica un producto Siemens según su nombre/presentación."""
    n = nombre.upper()
    p = presentacion.upper() if presentacion else ""

    if "CAL " in n or "CAL " in f" {n}" or " CAL" in n or n.endswith(" CAL") or "CALIBRAT" in n:
        return "calibrador"
    if "QC" in n or "CONTROL" in n or "CTRL" in n or "LYPHOCHEK" in n or "LIQUICHEK" in n or "CI-TROL" in n:
        return "control"
    if "WASH" in n or "CLEAN" in n or "RINSE" in n or "WBA" in n:
        return "solucion_lavado"
    if "DILUENT" in n or "DIL " in n or " DIL" in n or "DILUT" in n:
        return "diluyente"
    if "ACID" in n or "BASE" in n or "CONDITION" in n or "LC" == n.split("-")[-1].strip():
        return "reactivo_auxiliar"
    if "CUVETTE" in n or "TIP" in n or "SEGMENT" in n or "LABEL" in n or "CUP" in n or "BARCODE" in n:
        return "insumo"
    if "CASSETTE" in n:
        return "insumo"
    if "TUBE" in n or "REACTION" in n:
        if "HEMOSTASIS" in (area or "").upper():
            return "insumo"
    # Reactivos con pruebas (Assay, test kits)
    return "reactivo"


# ---------------------------------------------------------------------------
# 2) KARDEX NOVIEMBRE 2026
# ---------------------------------------------------------------------------
def extraer_kardex():
    path = DATOS / "KARDEX LABORATORIO NOVIEMBRE 2026.xlsx"
    if not path.exists():
        print(f"  ✗ No se encontró {path.name}")
        return

    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    productos = []

    # Mapeo de hojas a product_type
    hoja_tipo = {
        "DISPOSITIVOS MEDICOS": "insumo",  # DM son insumos en RehabLab
        "INSUMOS": "insumo",
        "REACTIVOS": "reactivo",
        "MEDICAMENTO": "insumo",
    }

    for nombre_hoja, tipo_default in hoja_tipo.items():
        ws = None
        for s in wb.sheetnames:
            if s.strip().upper() == nombre_hoja:
                ws = wb[s]
                break
        if not ws:
            continue

        rows = list(ws.iter_rows(values_only=True))

        # Buscar la fila de encabezado (tiene "NOMBRE" o "No.")
        header_idx = None
        es_dm = nombre_hoja == "DISPOSITIVOS MEDICOS"

        for i, row in enumerate(rows):
            vals_str = " ".join(str(v) for v in row if v)
            if "NOMBRE" in vals_str.upper() and ("No." in vals_str or "LOTE" in vals_str.upper()):
                header_idx = i
                break

        if header_idx is None:
            # Buscar la fila con días (1, 2, 3...)
            for i, row in enumerate(rows):
                vals_str = " ".join(str(v) for v in row if v)
                if "FORO" in vals_str.upper() or "SEMAFORO" in vals_str.upper():
                    header_idx = i - 2  # headers están 2 filas arriba
                    break

        if header_idx is None:
            continue

        # Parsear productos (empiezan después del encabezado + subencabezados)
        data_start = header_idx + 1
        # Buscar la fila de los días (1, 2, 3...) para saber dónde empiezan los datos
        for i in range(header_idx, min(header_idx + 5, len(rows))):
            row = rows[i]
            vals_str = " ".join(str(v) for v in row if v)
            if "FORO" in vals_str.upper() or "SEMAFORO" in vals_str.upper():
                data_start = i + 1
                break

        seen = set()
        for row in rows[data_start:]:
            # Columnas DM: 0=No, 1=Nombre, 2=Desc, 3=Marca, 4=Serie, 5=Presentación,
            #              6=Reg INVIMA, 7=Clasif Riesgo, 8=Vida útil, 9=Fabricante,
            #              10=Lote, 11=Vencimiento, 12=Proveedor, 13=Semáforo, 14=Saldo anterior
            # Columnas INSUMOS: 0=No, 1=Nombre, 2=Presentación, 3=RS, 4=Fabricante,
            #                   5=Lote, 6=Vencimiento, 7=Proveedor, 8=Semáforo, 9=Saldo anterior

            if es_dm:
                nombre = row[1] if len(row) > 1 else None
                presentacion = row[5] if len(row) > 5 else None
                invima = row[6] if len(row) > 6 else None
                riesgo = row[7] if len(row) > 7 else None
                marca = row[3] if len(row) > 3 else None
                fabricante = row[9] if len(row) > 9 else None
                lote = row[10] if len(row) > 10 else None
                vencimiento = row[11] if len(row) > 11 else None
                proveedor = row[12] if len(row) > 12 else None
            else:
                nombre = row[1] if len(row) > 1 else None
                presentacion = row[2] if len(row) > 2 else None
                invima = row[3] if len(row) > 3 else None
                riesgo = None
                marca = None
                fabricante = row[4] if len(row) > 4 else None
                lote = row[5] if len(row) > 5 else None
                vencimiento = row[6] if len(row) > 6 else None
                proveedor = row[7] if len(row) > 7 else None

            if not nombre or str(nombre).strip() == "" or str(nombre).strip() == "NaN":
                continue

            nombre_str = str(nombre).strip().upper()
            if nombre_str in seen:
                continue
            seen.add(nombre_str)

            # Buscar saldo — última columna numérica significativa
            saldo = None
            # El saldo está en la penúltima columna con datos
            for j in range(len(row) - 1, max(0, len(row) - 10), -1):
                v = row[j]
                if v is not None and str(v).strip() not in ("", "NaN", "0", "00:00:00"):
                    try:
                        saldo = int(float(str(v)))
                        break
                    except (ValueError, TypeError):
                        continue

            # Limpiar clase de riesgo
            riesgo_limpio = ""
            if riesgo:
                r = str(riesgo).strip().upper()
                if r in ("I", "II", "IIA", "IIB", "III", "IV"):
                    riesgo_limpio = r
                elif r.startswith("I") and r.endswith("A"):
                    riesgo_limpio = "IIa"

            # Limpiar INVIMA
            invima_str = ""
            if invima:
                inv = str(invima).strip()
                if inv not in ("NaN", "NO REGISTRA", ""):
                    invima_str = inv

            proveedor_str = ""
            if proveedor:
                p = str(proveedor).strip()
                if p not in ("NaN", "NO REGISTRA", "00:00:00", ""):
                    proveedor_str = p

            tipo = tipo_default
            if nombre_hoja == "REACTIVOS":
                tipo = clasificar_reactivo_kardex(nombre_str)

            productos.append({
                "nombre": str(nombre).strip(),
                "hoja": nombre_hoja,
                "tipo_producto": tipo,
                "clase_riesgo": riesgo_limpio,
                "registro_invima": invima_str,
                "presentacion": str(presentacion).strip() if presentacion and str(presentacion) != "NaN" else "",
                "fabricante": str(fabricante).strip() if fabricante and str(fabricante) != "NaN" else "",
                "proveedor": proveedor_str,
                "saldo_nov_2026": saldo,
            })

    wb.close()

    # Escribir CSV
    out_path = OUT / "kardex_productos.csv"
    with open(out_path, "w", encoding="utf-8-sig") as f:
        f.write("nombre,hoja_origen,tipo_producto,clase_riesgo,registro_invima,presentacion,fabricante,proveedor,saldo_nov_2026\n")
        for p in productos:
            vals = [
                f'"{p["nombre"]}"',
                p["hoja"],
                p["tipo_producto"],
                p["clase_riesgo"],
                f'"{p["registro_invima"]}"',
                f'"{p["presentacion"]}"',
                f'"{p["fabricante"]}"',
                f'"{p["proveedor"]}"',
                str(p["saldo_nov_2026"] or ""),
            ]
            f.write(",".join(vals) + "\n")

    # Resumen
    por_hoja = {}
    for p in productos:
        h = p["hoja"]
        por_hoja[h] = por_hoja.get(h, 0) + 1

    por_tipo = {}
    for p in productos:
        t = p["tipo_producto"]
        por_tipo[t] = por_tipo.get(t, 0) + 1

    con_invima = [p for p in productos if p["registro_invima"]]
    con_riesgo = [p for p in productos if p["clase_riesgo"]]
    con_saldo = [p for p in productos if p["saldo_nov_2026"] and p["saldo_nov_2026"] > 0]

    print(f"\n  KARDEX NOV 2026 — {out_path.name}")
    print(f"  Total productos únicos: {len(productos)}")
    for h, n in sorted(por_hoja.items()):
        print(f"    {h}: {n}")
    print(f"\n  Clasificación:")
    for t, n in sorted(por_tipo.items()):
        print(f"    {t}: {n}")
    print(f"\n  Con registro INVIMA:  {len(con_invima)}")
    print(f"  Con clase de riesgo: {len(con_riesgo)}")
    print(f"  Con saldo > 0:       {len(con_saldo)}")

    return productos


def clasificar_reactivo_kardex(nombre: str) -> str:
    """Clasifica reactivos del Kardex según su nombre."""
    n = nombre.upper()
    if "CONTROL" in n or "QC" in n or "LYPHOCHEK" in n or "LIQUICHEK" in n:
        return "control"
    if "CALIBRAD" in n or " CAL " in n or "CALIBRAT" in n:
        return "calibrador"
    if "WASH" in n or "LAVADO" in n or "CLEAN" in n or "RINSE" in n:
        return "solucion_lavado"
    if "DILUYEN" in n or "DILUY" in n:
        return "diluyente"
    return "reactivo"


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

    print("=" * 60)
    print("  Extraccion de datos de referencia - RehabLab")
    print("=" * 60)

    print("\n-- Catalogo Siemens (Formato de Pedidos) --")
    siemens = extraer_siemens()

    print("\n-- Kardex Laboratorio Noviembre 2026 --")
    kardex = extraer_kardex()

    print("\n" + "=" * 60)
    print("  Archivos generados en:", OUT)
    print("  -> siemens_catalogo.csv")
    print("  -> kardex_productos.csv")
    print("=" * 60)
