"""Parser del Kardex de bodega de Jair (AD-LAB-FOK-01).

Formato: 4 hojas (DISPOSITIVOS MEDICOS, INSUMOS, REACTIVOS, MEDICAMENTO).
Cada hoja tiene: encabezados fijos + columnas de días (ENTRADAS y SALIDAS del mes).
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

import openpyxl

MESES_ES = {
    "enero": 1, "febrero": 2, "marzo": 3, "abril": 4,
    "mayo": 5, "junio": 6, "julio": 7, "agosto": 8,
    "septiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12,
}

HOJAS_TIPO = {
    "DISPOSITIVOS MEDICOS": "insumo",
    "INSUMOS":              "insumo",
    "REACTIVOS":            "reactivo",
    "MEDICAMENTO":          "insumo",
}

# Columnas fijas por hoja (0-indexed), derivadas del análisis del archivo real
ESQUEMA_HOJA: dict[str, dict[str, int]] = {
    "DISPOSITIVOS MEDICOS": {
        "nombre": 1, "invima": 6, "fabricante": 9,
        "lote": 10, "vencimiento": 11, "proveedor": 12,
    },
    "INSUMOS": {
        "nombre": 1, "invima": 3, "fabricante": 4,
        "lote": 5, "vencimiento": 6, "proveedor": 7,
    },
    "REACTIVOS": {
        "nombre": 1, "invima": 4, "fabricante": 7,
        "lote": 8, "vencimiento": 9, "proveedor": 10,
    },
    "MEDICAMENTO": {
        "nombre": 1, "invima": 7, "fabricante": 8,
        "lote": 10, "vencimiento": 11, "proveedor": 12,
    },
}


@dataclass
class FilaKardex:
    numero_fila: int
    hoja: str
    product_type: str
    nombre: str
    lote: str
    vencimiento: date | None
    invima: str | None
    fabricante: str | None
    proveedor: str | None
    saldo_anterior: float
    total_entradas: float
    total_salidas: float
    saldo_final: float
    entradas_por_dia: dict[int, float] = field(default_factory=dict)
    salidas_por_dia: dict[int, float] = field(default_factory=dict)


@dataclass
class ResultadoParser:
    anio: int
    mes: int
    filas: list[FilaKardex]
    advertencias: list[str]


def _celda(row: tuple[Any, ...], col: int) -> Any:
    return row[col] if col < len(row) else None


def _str(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    return s if s.lower() not in ("none", "n/a", "na", "-", "") else ""


def _float(val: Any) -> float:
    if val is None:
        return 0.0
    try:
        if isinstance(val, str) and val.startswith("="):
            return 0.0  # fórmula sin evaluar
        return float(val)
    except (ValueError, TypeError):
        return 0.0


def _fecha(val: Any) -> date | None:
    if isinstance(val, (datetime, date)):
        return val.date() if isinstance(val, datetime) else val
    if isinstance(val, str):
        val = val.strip()
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
            try:
                return datetime.strptime(val, fmt).date()
            except ValueError:
                pass
    return None


def _parsear_mes_anio(ws) -> tuple[int, int]:
    """Busca 'MES AÑO ENTRADAS' en las primeras 5 filas."""
    for row in ws.iter_rows(min_row=1, max_row=6, values_only=True):
        for cell in row:
            if not isinstance(cell, str):
                continue
            upper = cell.upper()
            for mes_es, mes_num in MESES_ES.items():
                if mes_es.upper() in upper:
                    # buscar año de 4 dígitos
                    import re
                    m = re.search(r"\b(20\d{2})\b", upper)
                    if m:
                        return int(m.group(1)), mes_num
    return 0, 0


def _hallar_foro(rows: list[tuple]) -> int | None:
    """Busca la columna que contiene 'FORO' en las filas de encabezado."""
    for row in rows[:8]:
        for i, val in enumerate(row):
            if isinstance(val, str) and "FORO" in val.upper():
                return i
    return None


def _parsear_hoja(ws, nombre_hoja: str, anio: int, mes: int, advertencias: list[str]) -> list[FilaKardex]:
    rows = [tuple(r) for r in ws.iter_rows(values_only=True)]
    esquema = ESQUEMA_HOJA.get(nombre_hoja)
    if not esquema:
        return []

    foro_col = _hallar_foro(rows)
    if foro_col is None:
        advertencias.append(f"Hoja '{nombre_hoja}': no se encontró la columna FORO (días). Hoja omitida.")
        return []

    saldo_ant_col = foro_col + 1
    entradas_inicio = foro_col + 2       # día 1 de entradas
    entradas_fin    = foro_col + 32      # día 31 de entradas
    salidas_inicio  = foro_col + 34      # día 1 de salidas
    salidas_fin     = foro_col + 64      # día 31 de salidas

    # La fila de datos empieza después de los 7 encabezados
    DATA_START = 7
    filas: list[FilaKardex] = []
    product_type = HOJAS_TIPO.get(nombre_hoja, "insumo")

    for idx in range(DATA_START, len(rows)):
        row = rows[idx]
        nombre = _str(_celda(row, esquema["nombre"]))
        if not nombre:
            continue

        lote_raw = _celda(row, esquema["lote"])
        lote = _str(lote_raw) or "S/L"
        venc = _fecha(_celda(row, esquema["vencimiento"]))
        invima = _str(_celda(row, esquema["invima"])) or None
        fabricante = _str(_celda(row, esquema["fabricante"])) or None
        proveedor = _str(_celda(row, esquema["proveedor"])) or None
        saldo_ant = _float(_celda(row, saldo_ant_col))

        # entradas y salidas diarias
        entradas_dia: dict[int, float] = {}
        salidas_dia: dict[int, float] = {}
        for d in range(31):
            v_e = _float(_celda(row, entradas_inicio + d))
            if v_e > 0:
                entradas_dia[d + 1] = v_e
            v_s = _float(_celda(row, salidas_inicio + d))
            if v_s > 0:
                salidas_dia[d + 1] = v_s

        total_e = sum(entradas_dia.values())
        total_s = sum(salidas_dia.values())
        saldo_final = saldo_ant + total_e - total_s

        filas.append(FilaKardex(
            numero_fila=idx + 1,
            hoja=nombre_hoja,
            product_type=product_type,
            nombre=nombre,
            lote=lote,
            vencimiento=venc if venc else date(2099, 12, 31),
            invima=invima,
            fabricante=fabricante,
            proveedor=proveedor,
            saldo_anterior=saldo_ant,
            total_entradas=total_e,
            total_salidas=total_s,
            saldo_final=saldo_final,
            entradas_por_dia=entradas_dia,
            salidas_por_dia=salidas_dia,
        ))

    return filas


def parsear(contenido: bytes) -> ResultadoParser:
    advertencias: list[str] = []
    wb = openpyxl.load_workbook(io.BytesIO(contenido), data_only=True)

    anio, mes = 0, 0
    for nombre_hoja in HOJAS_TIPO:
        if nombre_hoja in wb.sheetnames:
            a, m = _parsear_mes_anio(wb[nombre_hoja])
            if a and m:
                anio, mes = a, m
                break

    if not anio or not mes:
        advertencias.append(
            "No se detectó el mes/año en el encabezado. Usa el parámetro 'period' (AAAA-MM)."
        )

    filas: list[FilaKardex] = []
    for nombre_hoja in HOJAS_TIPO:
        if nombre_hoja in wb.sheetnames:
            filas += _parsear_hoja(wb[nombre_hoja], nombre_hoja, anio, mes, advertencias)
        else:
            advertencias.append(f"Hoja '{nombre_hoja}' no encontrada en el archivo.")

    return ResultadoParser(anio=anio, mes=mes, filas=filas, advertencias=advertencias)
