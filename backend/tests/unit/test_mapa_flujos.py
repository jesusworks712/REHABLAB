"""Consistencia del mapa de roles (capa A) con los permisos reales de app/api/deps.py."""

import pytest

from app.api import deps
from app.mapa import flujos
from app.mapa.flujos import EVENTOS, FLUJOS, MODULOS, ROLES, Flujo, mapa_roles
from app.models.user import User


def _errores(lista: list[Flujo]) -> list[str]:
    errores = []
    for f in lista:
        for rol in (f.origen, f.destino):
            if rol not in ROLES:
                errores.append(f"rol inexistente «{rol}» en {f}")
        if f.modulo not in MODULOS:
            errores.append(f"módulo inexistente «{f.modulo}» en {f}")
        if f.evento is not None and f.evento not in EVENTOS:
            errores.append(f"evento inexistente «{f.evento}» en {f}")
        if not hasattr(deps, f.permiso):
            errores.append(f"permiso inexistente «{f.permiso}» en {f}")
        elif f.estado == "activo" and f.origen not in getattr(deps, f.permiso):
            errores.append(f"«{f.origen}» no tiene {f.permiso} y no puede hacer «{f.accion}»")
    return errores


def test_roles_iguales_al_enum_de_la_bd():
    assert tuple(ROLES) == tuple(User.__table__.c.role.type.enums) == deps.TODOS_LOS_ROLES


def test_permisos_de_modulos_existen_y_usan_roles_validos():
    for clave, m in MODULOS.items():
        assert hasattr(deps, m.permiso), f"{clave}: {m.permiso} no existe en deps.py"
        assert set(getattr(deps, m.permiso)) <= set(ROLES), f"{clave}: rol desconocido en {m.permiso}"


def test_flujos_declarados_son_consistentes():
    assert _errores(FLUJOS) == []


@pytest.mark.parametrize("malo", [
    Flujo("recepcionista", "coordinador", "pedidos", "x", "x", "ROLES_EDITAR_PEDIDOS"),
    Flujo("compras", "coordinador", "pacientes", "x", "x", "ROLES_EDITAR_PEDIDOS"),
    Flujo("compras", "coordinador", "pedidos", "x", "x", "ROLES_NO_EXISTE"),
    Flujo("compras", "coordinador", "pedidos", "x", "x", "ROLES_EDITAR_PEDIDOS", evento="saludo"),
    Flujo("gerencia", "coordinador", "pedidos", "x", "x", "ROLES_APROBAR_PEDIDOS"),
])
def test_un_flujo_invalido_se_detecta(malo):
    assert _errores([malo]), f"no se detectó el error en {malo}"


def test_modulos_por_rol_salen_de_los_permisos(monkeypatch):
    m = {r["id"]: r for r in mapa_roles()["roles"]}
    assert m["bacteriologo"]["modulos"] == ["kardex", "solicitudes", "avisos", "pedidos", "pedido_seccion", "reactivovigilancia"]
    assert "usuarios" in m["admin"]["modulos"] and "usuarios" not in m["coordinador"]["modulos"]
    # Si cambia un permiso, el mapa cambia solo
    monkeypatch.setattr(deps, "ROLES_GESTION_USUARIOS", ("admin", "coordinador"))
    m = {r["id"]: r for r in flujos.mapa_roles()["roles"]}
    assert "usuarios" in m["coordinador"]["modulos"]
