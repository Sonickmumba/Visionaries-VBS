import React from "react";
import { ArrowRight } from "lucide-react";
import splashArtwork from "../assets/auth/background-image-splash.webp";
import { BrandMark } from "./BrandMark.jsx";

export function SplashScreen({ onContinue, loadingLabel = "Checking secure session" }) {
  return <main className="access-welcome" aria-label="Visionaries Village Banking splash screen"
    style={onContinue ? {backgroundImage: `url(${splashArtwork})`} : undefined}>
    <BrandMark showText />
    {onContinue ? <>
      <h1>Saving together.<br /><span>Growing together.</span></h1>
      <button type="button" onClick={onContinue}>Get Started <ArrowRight aria-hidden="true" /></button>
    </> : <div role="status">
      {loadingLabel}
      <div className="splash-progress" aria-hidden="true"><span /></div>
    </div>}
  </main>;
}
