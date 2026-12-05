"""Excepciones de dominio de la capa de services.

Los services no conocen HTTP: lanzan estas excepciones y `app.main` las
traduce a respuestas HTTP con un mensaje claro en español.
"""


class ServiceError(Exception):
    """Error base de la capa de services."""

    status_code = 400

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFoundError(ServiceError):
    """El recurso solicitado no existe."""

    status_code = 404


class ConflictError(ServiceError):
    """La operación choca con el estado actual (duplicados, dependencias)."""

    status_code = 409


class BusinessRuleError(ServiceError):
    """La operación viola una regla de negocio (stock insuficiente, fechas...)."""

    status_code = 422


class PermissionDeniedError(ServiceError):
    """El rol o el usuario no puede hacer esto con este registro (además del control por rol del endpoint)."""

    status_code = 403
