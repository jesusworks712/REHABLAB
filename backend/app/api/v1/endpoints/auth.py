"""Endpoints de autenticación."""

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import exists, select, text

from app.api.deps import get_current_user, get_optional_user
from app.core.database import get_db
from app.core.rate_limit import check_rate_limit, record_attempt, clear_attempts
from app.core.security import verify_password, create_access_token, hash_password
from app.models.user import User
from app.utils.dates import ahora_utc
from app.schemas.auth import PasswordChange, TokenResponse, UserResponse, UserCreate
from app.services.audit_service import registrar_auditoria

router = APIRouter()


@router.post("/login", response_model=TokenResponse)
async def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db),
):
    check_rate_limit(request)

    result = await db.execute(select(User).where(User.email == form_data.username))
    user = result.scalar_one_or_none()

    if not user or not verify_password(form_data.password, user.password_hash):
        record_attempt(request)
        await registrar_auditoria(
            db, user_id=user.id if user else None, action="login_failed", entity_type="user",
            entity_id=None, new_values={"email": form_data.username},
            description=f"Intento fallido de inicio de sesión con el correo {form_data.username[:200]}.",
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email o contraseña incorrectos",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Usuario desactivado",
        )

    clear_attempts(request)
    user.last_login = ahora_utc()
    await registrar_auditoria(db, user_id=user.id, action="login", entity_type="user", entity_id=str(user.id))
    token = create_access_token(data={"sub": str(user.id), "role": user.role})
    return {"access_token": token, "token_type": "bearer", "user": user}


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """Deja el cierre de sesión en la auditoría (el token lo descarta el navegador)."""
    await registrar_auditoria(db, user_id=user.id, action="logout", entity_type="user", entity_id=str(user.id))


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(data: PasswordChange, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """El usuario cambia su propia contraseña (debe confirmar la actual)."""
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La contraseña actual no es correcta")
    user.password_hash = hash_password(data.new_password)
    await registrar_auditoria(db, user_id=user.id, action="change_password", entity_type="user", entity_id=str(user.id))


@router.get("/me", response_model=UserResponse)
async def me(user: User = Depends(get_current_user)):
    """Usuario dueño del token (el frontend lo usa para validar la sesión)."""
    return user


@router.post("/register", response_model=UserResponse, status_code=201)
async def register(
    user_data: UserCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User | None = Depends(get_optional_user),
):
    """Crear un usuario. Solo un admin puede hacerlo, salvo el setup inicial:
    si la BD no tiene usuarios, se permite crear el primero sin token y queda como admin.
    """
    # Serializa los registros concurrentes para que no se creen dos "primeros admin"
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext('vitalab_register'))"))
    has_users = (await db.execute(select(exists().select_from(User)))).scalar_one()

    if has_users:
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Debes iniciar sesión como administrador para crear usuarios",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if current_user.role != "admin":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Solo un administrador puede crear usuarios")
        role = user_data.role
    else:
        role = "admin"  # setup inicial

    # Verificar que no exista
    existing = await db.execute(select(User).where(User.email == user_data.email))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="El email ya está registrado")

    user = User(
        email=user_data.email,
        password_hash=hash_password(user_data.password),
        full_name=user_data.full_name,
        role=role,
    )
    db.add(user)
    await db.flush()
    await registrar_auditoria(
        db, user_id=current_user.id if current_user else None, action="create", entity_type="user",
        entity_id=str(user.id), new_values={"email": user.email, "role": role, "setup_inicial": current_user is None},
        description=f"{current_user.full_name if current_user else 'Configuración inicial'} creó el usuario "
                    f"{user.full_name} ({user.email}) con rol {role}.",
    )
    await db.refresh(user)
    return user
