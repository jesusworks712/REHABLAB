"""Mapa del sistema — declaración ÚNICA de roles, módulos y flujos (capa A).

El mapa de roles se genera desde aquí y desde los permisos de app/api/deps.py: los módulos
a los que entra cada rol salen de la constante ROLES_* de cada módulo, así que si cambia un
permiso el mapa cambia solo. tests/unit/test_mapa_flujos.py falla si un flujo usa un rol,
módulo, evento o permiso que no existe, o si el rol de origen no tiene ese permiso.

Para agregar un flujo nuevo: una línea en FLUJOS. Si además debe verse en el mapa de
actividad, la acción debe auditarse con el mismo `event_type` y su destinatario
(`registrar_auditoria(..., event_type=, target_user_id= o target_role=)`).
"""

from dataclasses import dataclass
from typing import Literal

from app.api import deps

ROLES: dict[str, str] = {
    "admin": "Administrador",
    "coordinador": "Coordinación",
    "auxiliar": "Auxiliar de bodega",
    "compras": "Compras",
    "gerencia": "Gerencia",
    "auditor": "Auditoría",
    "bacteriologo": "Bacteriólogo",
    "estadistica": "Estadística",
    "visor_bodega": "Visor de bodega",
}

# Tipos de evento del mapa de actividad (audit_log.event_type)
EVENTOS: dict[str, str] = {
    "solicitud": "Solicitudes",
    "aprobacion": "Aprobaciones",
    "devolucion": "Devoluciones",
    "recepcion": "Recepciones",
    "entrega": "Entregas",
    "incidente": "Incidentes",
    "resolucion": "Resoluciones",
}


@dataclass(frozen=True)
class Modulo:
    etiqueta: str
    permiso: str  # nombre de la constante ROLES_* de deps.py que da acceso


MODULOS: dict[str, Modulo] = {
    "dashboard": Modulo("Dashboard", "ROLES_DASHBOARD"),
    "inventario": Modulo("Inventario y lotes", "ROLES_VER_INVENTARIO"),
    "movimientos": Modulo("Movimientos y entradas", "ROLES_MOVIMIENTOS"),
    "traslados": Modulo("Traslados bodega ↔ neveras", "ROLES_MOVIMIENTOS"),
    "conteo": Modulo("Conteo físico", "ROLES_VER_INVENTARIO"),
    "kardex": Modulo("Kardex personal", "ROLES_KARDEX"),
    "solicitudes": Modulo("Solicitudes a la bodega", "ROLES_VER_SOLICITUDES"),
    "temperaturas": Modulo("Temperaturas de neveras", "ROLES_VER_INVENTARIO"),
    "avisos": Modulo("Avisos de la bodega", "ROLES_VER_AVISOS"),
    "examenes": Modulo("Registro de exámenes", "ROLES_REGISTRO_EXAMENES"),
    "costeo": Modulo("Costeo", "ROLES_FINANZAS"),
    "contratos": Modulo("Contratos y tarifas", "ROLES_VER_CONTRATOS"),
    "produccion": Modulo("Producción y estadística", "ROLES_VER_PRODUCCION"),
    "enterprise": Modulo("Importar Enterprise", "ROLES_IMPORTAR_ENTERPRISE"),
    "pedidos": Modulo("Pedidos de compra", "ROLES_VER_PEDIDOS"),
    "proveedores": Modulo("Proveedores", "ROLES_VER_PROVEEDORES"),
    "reportes": Modulo("Reportes", "ROLES_REPORTES_COMPRAS"),
    "periodos": Modulo("Cierre de períodos", "ROLES_PERIODOS"),
    "auditoria": Modulo("Auditoría", "ROLES_VER_AUDITORIA"),
    "configuracion": Modulo("Configuración", "ROLES_CONFIGURACION"),
    "usuarios": Modulo("Usuarios", "ROLES_GESTION_USUARIOS"),
    "mapa": Modulo("Mapa del sistema", "ROLES_MAPA"),
    "pedido_seccion": Modulo("Pedido mensual por sección", "ROLES_VER_PEDIDO_SECCION"),
    "reactivovigilancia": Modulo("Reactivovigilancia", "ROLES_VER_VIGILANCIA"),
}


@dataclass(frozen=True)
class Flujo:
    origen: str  # rol que actúa
    destino: str  # rol que recibe
    modulo: str
    accion: str
    descripcion: str
    permiso: str  # constante ROLES_* que el origen necesita para hacerlo
    evento: str | None = None  # event_type en la auditoría (None = no se mide en la actividad)
    estado: Literal["activo", "planeado"] = "activo"


FLUJOS: list[Flujo] = [
    # Pedidos de compra
    Flujo("estadistica", "coordinador", "pedidos", "Envía a aprobación",
          "Arma el pedido desde la estadística y lo envía a coordinación", "ROLES_EDITAR_PEDIDOS", "solicitud"),
    Flujo("compras", "coordinador", "pedidos", "Envía a aprobación",
          "Arma el pedido y lo envía a coordinación", "ROLES_EDITAR_PEDIDOS", "solicitud"),
    Flujo("coordinador", "estadistica", "pedidos", "Aprueba o devuelve",
          "Aprueba el pedido o lo devuelve a borrador con motivo", "ROLES_APROBAR_PEDIDOS", "aprobacion"),
    Flujo("coordinador", "compras", "pedidos", "Aprueba o devuelve",
          "Aprueba el pedido o lo devuelve a borrador con motivo", "ROLES_APROBAR_PEDIDOS", "aprobacion"),
    Flujo("auxiliar", "coordinador", "pedidos", "Recibe el pedido",
          "Revisa cantidad, lote y vencimiento y registra la recepción", "ROLES_RECIBIR_PEDIDOS", "recepcion"),
    # Proveedores
    Flujo("auxiliar", "coordinador", "proveedores", "Reporta incidente",
          "Pedido incompleto, dañado o fuera de tiempo", "ROLES_REGISTRAR_INCIDENTES", "incidente"),
    Flujo("coordinador", "auxiliar", "proveedores", "Resuelve el incidente",
          "Cierra el incidente con la respuesta del proveedor", "ROLES_RESOLVER_INCIDENTES", "resolucion"),
    # Bodega y neveras
    Flujo("coordinador", "auxiliar", "traslados", "Solicita traslado",
          "Pide mover un lote entre bodega y neveras", "ROLES_MOVIMIENTOS", "solicitud"),
    Flujo("auxiliar", "coordinador", "traslados", "Confirma el traslado",
          "Quien recibe confirma y el inventario cambia de ubicación", "ROLES_MOVIMIENTOS", "entrega"),
    Flujo("auxiliar", "coordinador", "conteo", "Conteo físico mensual",
          "Cuenta bodega y neveras el último día del mes y justifica diferencias", "ROLES_CONTEO_FISICO"),
    Flujo("coordinador", "auxiliar", "conteo", "Aplica ajustes",
          "Corrige el inventario por cada diferencia del conteo, con motivo", "ROLES_AJUSTAR_CONTEO"),
    # Kardex
    Flujo("bacteriologo", "coordinador", "kardex", "Registra su Kardex",
          "Ingresos, salidas y devoluciones del día; coordinación lo supervisa", "ROLES_KARDEX"),
    # Producción y estadística
    Flujo("estadistica", "coordinador", "enterprise", "Importa producción",
          "Sube el informe de Enterprise y calcula la estadística de pedido", "ROLES_IMPORTAR_ENTERPRISE"),
    # Control y gerencia
    Flujo("coordinador", "gerencia", "reportes", "Reportes gerenciales",
          "Costo, consumo, rentabilidad por EPS y comparativos", "ROLES_REPORTES"),
    Flujo("auditor", "coordinador", "auditoria", "Revisa la trazabilidad",
          "Consulta el log de auditoría y la trazabilidad por examen", "ROLES_VER_AUDITORIA"),
    Flujo("admin", "coordinador", "usuarios", "Administra usuarios",
          "Crea usuarios, asigna roles y restablece contraseñas", "ROLES_GESTION_USUARIOS"),
    # Pedido mensual por sección y reactivovigilancia (Dra. Pilar, dic. 2026; migración 016)
    Flujo("bacteriologo", "coordinador", "pedido_seccion", "Envía el pedido de su sección",
          "Arma el formato de pedido del mes con la estadística y lo envía a revisión",
          "ROLES_PEDIDO_SECCION", "solicitud"),
    Flujo("coordinador", "bacteriologo", "pedido_seccion", "Revisa o devuelve",
          "Fija lo aprobado después del inventario, o lo devuelve con motivo",
          "ROLES_REVISAR_PEDIDO_SECCION", "aprobacion"),
    Flujo("estadistica", "coordinador", "pedido_seccion", "Consolida en compras",
          "Convierte lo aprobado de las secciones en pedidos de compra en borrador",
          "ROLES_CONSOLIDAR_PEDIDO_SECCION"),
    Flujo("bacteriologo", "coordinador", "reactivovigilancia", "Reporta un evento",
          "Falla de calidad, incidente o evento adverso con un reactivo; la responsable lo analiza y reporta",
          "ROLES_REGISTRAR_VIGILANCIA", "incidente"),
    # Solicitudes a la bodega (entrevista con Jair, dic. 2026)
    Flujo("bacteriologo", "auxiliar", "solicitudes", "Solicita reactivos",
          "Pide a la bodega lo que necesita para el proceso, en vez de sacarlo de la nevera sin avisar",
          "ROLES_SOLICITAR_REACTIVOS", "solicitud"),
    Flujo("auxiliar", "bacteriologo", "solicitudes", "Entrega por caja",
          "Jair entrega la caja del lote que vence primero; sale del inventario y entra al Kardex del bacteriólogo",
          "ROLES_ENTREGAR_REACTIVOS", "entrega"),
    Flujo("auxiliar", "coordinador", "temperaturas", "Temperaturas de neveras",
          "Registra la temperatura de cada nevera a las 7 a. m. y a las 2 p. m.; fuera de rango anota la acción",
          "ROLES_TEMPERATURAS"),
    # Avisos y facturas (entrevista a Jair actualizada, dic. 2026; migración 015)
    Flujo("bacteriologo", "auxiliar", "avisos", "Avisa que se acaba",
          "El bacteriólogo avisa a la bodega que un reactivo o insumo se está acabando (antes era de palabra)",
          "ROLES_AVISAR_AGOTARSE"),
    Flujo("auxiliar", "coordinador", "avisos", "Hace falta pedir",
          "Jair avisa a la Dra. Pilar (y a Elizabeth) que algo hace falta, o escala el aviso del bacteriólogo",
          "ROLES_AVISAR_FALTANTE"),
    Flujo("auxiliar", "estadistica", "avisos", "Hace falta pedir",
          "El mismo aviso le llega a Elizabeth para tenerlo en la estadística y el pedido", "ROLES_AVISAR_FALTANTE"),
    Flujo("auxiliar", "estadistica", "pedidos", "Sube la factura",
          "Jair sube la factura del pedido recibido con una nota; Elizabeth la descarga", "ROLES_SUBIR_FACTURAS"),
    # Planeado (pendiente de la Dra. Pilar)
    Flujo("bacteriologo", "coordinador", "kardex", "Pide reactivos",
          "Pedido del bacteriólogo que coordinación ajusta tras el conteo según la estadística", "ROLES_KARDEX",
          "solicitud", estado="planeado"),
]


def roles_de(permiso: str) -> tuple[str, ...]:
    return tuple(getattr(deps, permiso))


def mapa_roles() -> dict:
    """Capa A: roles, módulos por rol (desde los permisos) y flujos declarados."""
    return {
        "roles": [
            {"id": r, "etiqueta": etiqueta,
             "modulos": [k for k, m in MODULOS.items() if r in roles_de(m.permiso)]}
            for r, etiqueta in ROLES.items()
        ],
        "modulos": [{"id": k, "etiqueta": m.etiqueta, "roles": list(roles_de(m.permiso))} for k, m in MODULOS.items()],
        "flujos": [
            {"origen": f.origen, "destino": f.destino, "modulo": f.modulo, "accion": f.accion,
             "descripcion": f.descripcion, "evento": f.evento, "estado": f.estado}
            for f in FLUJOS
        ],
        "eventos": [{"id": k, "etiqueta": v} for k, v in EVENTOS.items()],
    }
