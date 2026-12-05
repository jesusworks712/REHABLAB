/**
 * Las alertas del backend (alert_service.py) marcan el estado con palabras en MAYÚSCULAS
 * ("— SIN STOCK ÚTIL", "lote X VENCIDO", "URGENTE: …", "vence HOY"). En pantalla se bajan a
 * minúscula para que la alerta no "grite": la severidad ya la dan el ícono y el color.
 * Solo se tocan esas frases conocidas, nunca nombres (NUEVA EPS) ni códigos (INM49115A).
 */
const PHRASES: [RegExp, string][] = [
  [/\bSIN STOCK ÚTIL\b/g, 'sin stock útil'],
  [/\bVENCIDO\b/g, 'vencido'],
  [/\bURGENTE\b/g, 'urgente'],
  [/\bHOY\b/g, 'hoy'],
];

export function softenCaps(text: string | null | undefined): string {
  if (!text) return '';
  let out = text;
  for (const [re, lower] of PHRASES) out = out.replace(re, lower);
  // Si la frase empezaba con la palabra en mayúsculas ("VENCIDO: El lote…"), conserva la inicial
  return out.replace(/^(\s*)(\p{Ll})/u, (_, s: string, c: string) => s + c.toUpperCase());
}
