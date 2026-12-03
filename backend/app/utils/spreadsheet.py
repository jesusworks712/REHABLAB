"""Lectura de archivos Excel (.xlsx) y CSV para importaciones y cargas masivas."""

import csv
import io
import re
import unicodedata
from datetime import date, datetime
from typing import Any

from openpyxl import load_workbook

from app.services.exceptions import BusinessRuleError

MAX_BYTES = 15 * 1024 * 1024
MAX_ROWS = 100_000


def normalizar(texto: Any) -> str:
    """Minúsculas, sin tildes ni signos, espacios simples: para comparar encabezados y nombres."""
    if texto is None:
        return ""
    s = unicodedata.normalize("NFKD", str(texto)).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _filas_xlsx(content: bytes) -> list[list[Any]]:
    try:
        wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001
        raise BusinessRuleError("No se pudo leer el archivo Excel. Verifique que sea .xlsx y no esté protegido.") from exc
    ws = wb.worksheets[0]
    filas = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i > MAX_ROWS + 20:
            raise BusinessRuleError(f"El archivo supera {MAX_ROWS:,} filas".replace(",", "."))
        filas.append(list(row))
    wb.close()
    return filas


def _filas_csv(content: bytes) -> list[list[Any]]:
    for enc in ("utf-8-sig", "latin-1"):
        try:
            texto = content.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    muestra = texto[:5000]
    delim = ";" if muestra.count(";") > muestra.count(",") else ","
    return [row for row in csv.reader(io.StringIO(texto), delimiter=delim)]


def leer_tabla(content: bytes, filename: str, sinonimos: dict[str, tuple[str, ...]]) -> tuple[dict[str, int], list[str], list[dict[str, Any]]]:
    """Lee la primera hoja o el CSV y mapea columnas por sinónimos de encabezado.

    Devuelve (mapeo campo → índice de columna, encabezados originales, filas como dict campo → valor).
    El encabezado es la primera fila (de las 15 primeras) que reconoce al menos 2 campos.
    """
    if len(content) > MAX_BYTES:
        raise BusinessRuleError("El archivo supera 15 MB")
    nombre = (filename or "").lower()
    if nombre.endswith(".csv") or nombre.endswith(".txt"):
        filas = _filas_csv(content)
    elif nombre.endswith(".xlsx") or nombre.endswith(".xlsm"):
        filas = _filas_xlsx(content)
    else:
        raise BusinessRuleError("Formato no soportado: use .xlsx o .csv (en Excel: Guardar como → Libro de Excel)")

    sin_norm = {campo: {normalizar(s) for s in syns} for campo, syns in sinonimos.items()}
    mejor: tuple[int, dict[str, int]] | None = None
    for idx, fila in enumerate(filas[:15]):
        mapeo: dict[str, int] = {}
        for col, valor in enumerate(fila):
            n = normalizar(valor)
            if not n:
                continue
            for campo, syns in sin_norm.items():
                if campo not in mapeo and n in syns:
                    mapeo[campo] = col
                    break
        if len(mapeo) >= 2 and (mejor is None or len(mapeo) > len(mejor[1])):
            mejor = (idx, mapeo)
    if mejor is None:
        raise BusinessRuleError(
            "No se encontraron los encabezados esperados en las primeras filas del archivo. "
            "Descargue la plantilla para ver los nombres de columna aceptados."
        )
    fila_enc, mapeo = mejor
    encabezados = [str(v) if v is not None else "" for v in filas[fila_enc]]
    datos = []
    for fila in filas[fila_enc + 1:]:
        if not any(v not in (None, "") and str(v).strip() for v in fila):
            continue
        datos.append({campo: (fila[col] if col < len(fila) else None) for campo, col in mapeo.items()})
    if len(datos) > MAX_ROWS:
        raise BusinessRuleError(f"El archivo supera {MAX_ROWS:,} filas".replace(",", "."))
    return mapeo, encabezados, datos


def texto(v: Any) -> str | None:
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v).strip()
    return s or None


def numero(v: Any) -> float | None:
    """Acepta 1234.5, "1.234,5", "$ 1.234", "1,234.50"."""
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^\d,.\-]", "", str(v))
    if not s:
        return None
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:
        partes = s.split(",")
        s = s.replace(",", ".") if len(partes) == 2 and len(partes[1]) != 3 else s.replace(",", "")
    elif s.count(".") > 1 or (s.count(".") == 1 and len(s.split(".")[1]) == 3):
        s = s.replace(".", "")  # formato colombiano: el punto separa miles ("12.500")
    try:
        return float(s)
    except ValueError:
        return None


def fecha(v: Any) -> date | None:
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = str(v).strip()[:10]
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def booleano(v: Any) -> bool | None:
    n = normalizar(v)
    if n in ("si", "s", "x", "1", "true", "verdadero", "yes"):
        return True
    if n in ("no", "n", "0", "false", "falso"):
        return False
    return None
