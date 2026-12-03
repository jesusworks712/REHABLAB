/** Helpers para formularios controlados con valores de texto. */

/** "" → null; "1,5" o "1.5" → 1.5; texto inválido → NaN */
export function parseDecimal(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return Number(trimmed.replace(',', '.'));
}

export function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function numberToText(value: number | null | undefined): string {
  return value == null ? '' : String(value);
}

export type FieldErrors<K extends string> = Partial<Record<K, string>>;
