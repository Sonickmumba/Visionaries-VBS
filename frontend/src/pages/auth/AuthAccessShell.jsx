import React, { useId } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import splashArtwork from "../../assets/auth/background-image-splash.webp";
import { BrandMark } from "../../components/BrandMark.jsx";
import { AuthLayout } from "../../layouts/AppLayouts.jsx";

const visualStyle = {
  backgroundImage: `linear-gradient(180deg, rgba(6,47,36,0.86) 0%, rgba(13,59,46,0.7) 48%, rgba(13,59,46,0.42) 100%), url(${splashArtwork})`,
  backgroundPosition: "center bottom",
  backgroundSize: "cover",
  backgroundRepeat: "no-repeat",
};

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
    <label className={joinClasses("grid gap-1.5 text-charcoal", className)}>
      <span className="flex items-center gap-1 text-[13px] font-semibold leading-5 text-charcoal">
        {label}
        {required ? <span className="text-alert" aria-label="required">*</span> : null}
      </span>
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
          className="h-full min-w-0 border-0 bg-transparent text-[14px] font-medium text-charcoal outline-none placeholder:font-normal placeholder:text-charcoal/45 sm:text-[15px]"
          aria-invalid={error ? "true" : undefined}
          aria-describedby={errorId || hintId}
          required={required || undefined}
          onChange={(event) => onChange?.(event.target.value, event)}
          {...props}
        />
        {action}
      </span>
      {error ? <small id={errorId} className="text-[11px] font-semibold leading-4 text-alert">{error}</small> : null}
      {hint && !error ? <small id={hintId} className="text-[11px] font-medium leading-4 text-charcoal/60">{hint}</small> : null}
    </label>
  );
}

export function AuthAccessShell({
  eyebrow,
  title,
  description,
  note,
  icon: Icon,
  onBackToWelcome,
  compact = false,
  children,
}) {
  return (
    <AuthLayout>
      <section className="relative grid min-h-[100svh] w-full overflow-hidden bg-forest font-sans md:grid-cols-[minmax(320px,0.9fr)_minmax(448px,1.1fr)]" aria-label={`${title} account access screen`}>
        <aside className={joinClasses(
          "relative flex flex-col overflow-hidden px-6 text-cream md:min-h-[100svh] md:justify-between md:px-[clamp(34px,5vw,72px)] md:py-12",
          compact ? "min-h-[218px] pb-5 pt-5" : "min-h-[278px] pb-10 pt-7",
        )} style={visualStyle}>
          <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full border border-gold/70 bg-gold/10 shadow-[0_0_70px_rgba(217,162,39,0.2)]" aria-hidden="true" />
          {onBackToWelcome ? (
            <button
              type="button"
              className="absolute left-5 top-5 z-[3] grid h-11 w-11 place-items-center rounded-full border border-cream/25 bg-forest/25 text-cream shadow-[0_10px_24px_rgba(0,0,0,0.16)] backdrop-blur transition hover:border-gold hover:bg-forest/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold md:left-8 md:top-8"
              onClick={onBackToWelcome}
              aria-label="Back to welcome"
              title="Back to welcome"
            >
              <ArrowLeft size={19} aria-hidden="true" />
            </button>
          ) : null}

          <div className={joinClasses("relative z-[2] mx-auto flex w-full max-w-[560px] flex-col items-center text-center md:mx-0 md:mt-16 md:items-start md:text-left", compact ? "mt-2" : "mt-7")}>
            <BrandMark size="lg" className={joinClasses("auth-access-mark text-cream md:[&_.brand-mark]:!h-24 md:[&_.brand-mark]:!w-24", compact ? "[&_.brand-mark]:!h-14 [&_.brand-mark]:!w-14" : "[&_.brand-mark]:!h-[74px] [&_.brand-mark]:!w-[74px]")} />
            <p className={joinClasses("mb-0 text-[11px] font-semibold uppercase tracking-normal text-gold md:mt-7 md:text-xs", compact ? "mt-1.5" : "mt-3")}>Visionaries Village Banking</p>
            <h1 className={joinClasses("mb-0 max-w-[560px] font-extrabold leading-[1.15] text-cream md:mt-3 md:text-[clamp(36px,4vw,54px)]", compact ? "mt-0.5 text-[21px]" : "mt-1 text-[25px]")}>
              Secure access to your community finances.
            </h1>
            <p className="mb-0 mt-3 hidden max-w-[500px] text-[14px] font-medium leading-6 text-cream/82 md:block">
              Stronger Together. Saving Today, Building Tomorrow.
            </p>
          </div>

          <div className="relative z-[2] hidden max-w-[560px] items-center gap-3 border-t border-cream/20 pt-5 text-[12px] font-medium leading-5 text-cream/82 md:flex">
            <ShieldCheck className="shrink-0 text-gold" size={22} aria-hidden="true" />
            Protected account access for members and administrators.
          </div>
        </aside>

        <div className="relative z-[4] -mt-9 flex min-h-0 items-start justify-center rounded-t-[28px] bg-cream px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-4 md:mt-0 md:min-h-[100svh] md:items-center md:rounded-none md:px-[clamp(32px,7vw,96px)] md:py-10">
          <section className="auth-access-surface w-full max-w-[500px] rounded-[14px] border border-mist bg-white px-5 pb-6 pt-5 text-charcoal shadow-[0_20px_55px_rgba(31,41,51,0.12)] sm:px-7 sm:pb-7 sm:pt-6 md:max-h-[calc(100svh-48px)] md:overflow-y-auto md:px-8 md:pb-8 md:pt-8" aria-label={`${title} form surface`}>
            <header className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-[12px] bg-emerald/10 text-emerald">
                {Icon ? <Icon size={21} strokeWidth={1.9} aria-hidden="true" /> : <ShieldCheck size={21} aria-hidden="true" />}
              </span>
              <div className="min-w-0">
                <p className="m-0 text-[10px] font-bold uppercase tracking-normal text-emerald sm:text-[11px]">{eyebrow}</p>
                <h2 className="mb-0 mt-1 text-[23px] font-extrabold leading-tight text-charcoal sm:text-[26px]">{title}</h2>
                <p className="mb-0 mt-1.5 text-[12px] font-normal leading-5 text-charcoal/70 sm:text-[13px] sm:leading-[1.6]">{description}</p>
              </div>
            </header>

            {note ? (
              <div className="auth-mobile-summary mt-5 flex items-start gap-2.5 rounded-[10px] border border-emerald/15 bg-emerald/5 px-3 py-2.5 text-[11px] font-medium leading-[1.55] text-forest sm:text-xs" aria-label="Account security note">
                <ShieldCheck className="mt-0.5 shrink-0 text-emerald" size={17} aria-hidden="true" />
                <span>{note}</span>
              </div>
            ) : null}

            <div className="mt-5">{children}</div>

            <p className="mb-0 mt-6 hidden items-center justify-center gap-2 border-t border-mist pt-4 text-center text-[10px] font-medium text-charcoal/55 sm:text-[11px] md:flex">
              <ShieldCheck className="text-emerald" size={15} aria-hidden="true" />
              Secure. Reliable. Community Focused.
            </p>
          </section>
        </div>
      </section>
    </AuthLayout>
  );
}
