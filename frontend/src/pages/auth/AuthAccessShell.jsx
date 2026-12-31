import React, { useId } from "react";
import { AccessVisual } from "./AccessVisual.jsx";

function joinClasses(...classes) {
  return classes.filter(Boolean).join(" ");
}

export function AuthAccessField({
  label,
  icon: Icon,
  action,
  error,
  hint,
  required = false,
  onChange,
  className = "",
  ...props
}) {
  const id = useId();
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  return (
    <div className={joinClasses("grid gap-1.5 text-charcoal", className)}>
      <label htmlFor={id} className="flex items-center gap-1 text-[14px] font-semibold leading-5 text-charcoal">
        {label}
        {required ? <span className="text-alert" aria-label="required">*</span> : null}
      </label>
      <span
        className={joinClasses(
          "grid min-h-12 items-center gap-3 rounded-[12px] border border-solid bg-white px-3.5 text-forest transition focus-within:border-emerald focus-within:shadow-[0_0_0_3px_rgba(18,122,90,0.12)] sm:min-h-[52px]",
          action ? "grid-cols-[22px_minmax(0,1fr)_40px]" : "grid-cols-[22px_minmax(0,1fr)]",
          error ? "border-alert" : "border-charcoal/20",
        )}
      >
        {Icon ? <Icon size={19} strokeWidth={1.9} aria-hidden="true" /> : <span aria-hidden="true" />}
        <input
          id={id}
          className="h-full min-w-0 border-0 bg-transparent text-base font-normal text-charcoal outline-none placeholder:text-muted"
          aria-invalid={error ? "true" : undefined}
          aria-describedby={errorId || hintId}
          required={required || undefined}
          onChange={(event) => onChange?.(event.target.value, event)}
          {...props}
        />
        {action}
      </span>
      {error ? <small role="alert" id={errorId} className="text-[13px] font-semibold leading-4 text-alert">{error}</small> : null}
      {hint && !error ? <small id={hintId} className="text-[13px] font-medium leading-4 text-charcoal/60">{hint}</small> : null}
    </div>
  );
}

export function AccessSteps({ labels, current }) {
  return <ol className="access-steps" aria-label="Progress">
    {labels.map((label,index) => <li key={label} aria-current={index === current ? "step" : undefined}>{index+1}. {label}</li>)}
  </ol>;
}

export function AuthAccessShell({ eyebrow, title, description, note, onBackToWelcome, children }) {
  return <main className="signin-page access-page" aria-label={title + " account access screen"}>
    <AccessVisual onBack={onBackToWelcome} />
    <section className="access-panel">
      <header>
        <small>{eyebrow}</small>
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      {note && <p className="auth-mobile-summary">{note}</p>}
      {children}
    </section>
  </main>;
}
