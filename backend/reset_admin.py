"""Restablece la contraseña de un administrador desde la máquina del laboratorio.

Para cuando nadie puede entrar como admin (contraseña olvidada o usuario desactivado).
Lo ejecuta scripts\\reset_admin.bat; también:  .venv\\Scripts\\python.exe reset_admin.py [correo]

- Sin correo, lista los administradores y pregunta cuál.
- Pide la contraseña nueva dos veces (no se muestra en pantalla).
- Reactiva la cuenta y deja el cambio en la auditoría.
"""

import asyncio
import getpass
import sys

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.models.user import User
from app.services import audit_service


async def main() -> int:
    async with AsyncSessionLocal() as db:
        admins = (await db.execute(select(User).where(User.role == "admin").order_by(User.email))).scalars().all()
        if not admins:
            print("No hay usuarios administradores. Inicie la API y registre el primero (queda como admin).")
            return 1

        email = sys.argv[1].strip().lower() if len(sys.argv) > 1 else ""
        if not email:
            print("Administradores:")
            for i, u in enumerate(admins, 1):
                print(f"  {i}. {u.email} - {u.full_name}{'' if u.is_active else ' (DESACTIVADO)'}")
            choice = input("Numero o correo del administrador: ").strip()
            if choice.isdigit() and 1 <= int(choice) <= len(admins):
                email = admins[int(choice) - 1].email
            else:
                email = choice.lower()

        user = next((u for u in admins if u.email.lower() == email), None)
        if user is None:
            print(f"No existe un administrador con el correo '{email}'.")
            return 1

        password = getpass.getpass("Contrasena nueva (minimo 8 caracteres): ")
        if len(password) < 8:
            print("La contrasena debe tener al menos 8 caracteres. No se cambio nada.")
            return 1
        if getpass.getpass("Repita la contrasena: ") != password:
            print("Las contrasenas no coinciden. No se cambio nada.")
            return 1

        was_active = user.is_active
        user.password_hash = hash_password(password)
        user.is_active = True
        await audit_service.registrar_auditoria(
            db,
            user_id=None,
            action="reset_password",
            entity_type="user",
            entity_id=str(user.id),
            old_values={"is_active": was_active},
            new_values={"is_active": True},
            description=f"Contraseña de {user.full_name} ({user.email}) restablecida desde la consola del servidor (reset_admin)",
        )
        await db.commit()
        print(f"Listo: {user.email} ya puede iniciar sesion con la contrasena nueva.")
        return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
