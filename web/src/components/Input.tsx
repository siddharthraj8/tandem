import { useId, type ComponentProps } from 'react';

export interface InputProps extends ComponentProps<'input'> {
  label: string;
  error?: string | null;
}

export function Input({ label, error, id, className = '', ...rest }: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;

  return (
    <div className="tandem-field">
      <label className="tandem-field__label" htmlFor={inputId}>
        {label}
      </label>
      <input
        id={inputId}
        className={`tandem-input ${className}`.trim()}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? errorId : undefined}
        {...rest}
      />
      {error ? (
        <span id={errorId} className="tandem-field__error">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export interface TextAreaProps extends ComponentProps<'textarea'> {
  label: string;
  error?: string | null;
}

export function TextArea({ label, error, id, className = '', ...rest }: TextAreaProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;

  return (
    <div className="tandem-field">
      <label className="tandem-field__label" htmlFor={inputId}>
        {label}
      </label>
      <textarea
        id={inputId}
        className={`tandem-textarea ${className}`.trim()}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? errorId : undefined}
        {...rest}
      />
      {error ? (
        <span id={errorId} className="tandem-field__error">
          {error}
        </span>
      ) : null}
    </div>
  );
}
