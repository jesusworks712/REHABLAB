import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

interface SearchInputProps {
  value: string;
  /** Se llama 300 ms después de que el usuario deja de escribir */
  onChange: (value: string) => void;
  placeholder?: string;
  delayMs?: number;
  label?: string;
}

export default function SearchInput({
  value,
  onChange,
  placeholder = 'Buscar…',
  delayMs = 300,
  label = 'Buscar',
}: SearchInputProps) {
  const [text, setText] = useState(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  // Sincronizar si el valor externo cambia (p. ej. al limpiar filtros)
  useEffect(() => setText(value), [value]);

  useEffect(() => {
    if (text === value) return;
    const id = window.setTimeout(() => onChangeRef.current(text), delayMs);
    return () => window.clearTimeout(id);
  }, [text, value, delayMs]);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <input
        type="search"
        aria-label={label}
        className="input pl-9 pr-9"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text && (
        <button
          type="button"
          onClick={() => {
            setText('');
            onChangeRef.current('');
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
          aria-label="Limpiar búsqueda"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
