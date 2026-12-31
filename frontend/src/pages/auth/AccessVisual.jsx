import React from "react";
import { BrandMark } from "../../components/BrandMark.jsx";
import artwork from "../../assets/auth/background-image-splash.webp";
import "../../styles/sign-in.css";

export function AccessVisual({ onBack, disabled }) {
  const brand = <BrandMark showText />;
  return <aside className="signin-visual" style={{backgroundImage: `url(${artwork})`}}>
    <div className="signin-brand">
      {onBack ? <button type="button" disabled={disabled} aria-label="Back to welcome" onClick={onBack}>{brand}</button> : brand}
    </div>
    <div className="signin-intro">
      <strong>Saving together.<br /><span>Growing together.</span></strong>
      <p>A clear view of your savings, your loans and your group’s progress.</p>
    </div>
  </aside>;
}
