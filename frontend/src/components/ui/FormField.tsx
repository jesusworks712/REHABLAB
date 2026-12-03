import { useId } from 'react';
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';
import clsx from 'clsx';

interface BaseProps {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
}

type InputProps = BaseProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className'> & {
    value: string;
    onChange: (value: string) => void;
    multiline?: false;
  };

type TextareaProps = BaseProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value' | 'className'> & {
    value: string;
    onChange: (value: string) => void;
    multiline: true;
  };

/** Campo con label, mensaje de ayuda y error en rojo debajo. */
export default function FormField(props: InputProps | TextareaProps) {
  const autoId = useId();
  const { label, error, hint, required, className } = props;
  const fieldId = props.id ?? autoId;
  const errorId = `${fieldId}-error`;
  const common = {
    id: fieldId,
    'aria-invalid': !!error,
    'aria-describedby': error ? errorId : undefined,
    className: clsx('input', error && 'input-error'),
  };

  let control;
  if (props.multiline) {
    const { label: _l, error: _e, hint: _h, required: _r, className: _c, onChange, multiline: _m, ...rest } = props;
    control = <textarea rows={3} {...rest} {...common} onChange={(e) => onChange(e.target.value)} />;
  } else {
    const { label: _l, error: _e, hint: _h, required: _r, className: _c, onChange, multiline: _m, ...rest } = props;
    control = <input {...rest} {...common} onChange={(e) => onChange(e.target.value)} />;
  }

  return (
    <div className={className}>
      <label htmlFor={fieldId} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
        {required && <span className="ml-0.5 text-danger-500">*</span>}
      </label>
      {control}
      {error ? (
        <p id={errorId} className="mt-1 text-xs text-danger-700">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>
      )}
    </div>
  );
}
