import { isAxiosError } from 'axios';

interface ValidationIssue {
  loc?: (string | number)[];
  msg?: string;
}

/** Mensaje legible a partir de un error de la API (FastAPI devuelve `detail`). */
export function getErrorMessage(error: unknown, fallback = 'Ocurrió un error inesperado'): string {
  if (isAxiosError(error)) {
    if (!error.response) return 'No hay conexión con el servidor. Verifica tu red e inténtalo de nuevo.';
    const detail: unknown = error.response.data?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as ValidationIssue;
      // Pydantic antepone "Value error, " a los errores de validadores propios
      return (first.msg ?? fallback).replace(/^Value error, /, '');
    }
    if (error.response.status === 403) return 'Tu rol no tiene permiso para esta acción';
  }
  return fallback;
}

/** Mensaje legible cuando el error viene como Blob (descargas con responseType: 'blob'). */
export async function blobErrorMessage(error: unknown, fallback = 'No se pudo generar el reporte'): Promise<string> {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob) {
    try {
      const json = JSON.parse(await data.text()) as { detail?: unknown };
      if (typeof json.detail === 'string') return json.detail;
      if (Array.isArray(json.detail)) return String((json.detail[0] as { msg?: string })?.msg ?? '').replace(/^Value error, /, '');
    } catch {
      /* no era JSON */
    }
  }
  return getErrorMessage(error, fallback);
}
