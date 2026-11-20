import { useEffect, useState } from "react";

/**
 * The two PNGs are transparent-background artwork whose *content* is the
 * opposite of what their filenames suggest. Measured over their opaque pixels:
 *
 *   sidebar-logo.png  → avg rgb(187, 200, 192) — the LIGHT mark
 *   sidebarr-logo.png → avg rgb(35, 37, 30)    — the DARK mark
 *
 * Each only reads against the opposite background, so the light theme
 * (background #f0eee4) shows the dark mark and the dark theme (#131612) shows
 * the light one. Mapping them the other way paints white on near-white and
 * black on near-black, i.e. an invisible logo.
 */
const ON_LIGHT_LOGO = `${import.meta.env.BASE_URL}sidebarr-logo.png`; // dark mark
const ON_DARK_LOGO = `${import.meta.env.BASE_URL}sidebar-logo.png`; // light mark

interface LogoProps {
  className?: string;
  alt?: string;
  width?: number;
  height?: number;
}

/**
 * Theme-aware Steward logo.
 *
 * Shows the mark that reads against the current surface: the dark mark by
 * default (light theme) and the light mark whenever the `.dark` class is
 * present on <html> — the same mechanism the app's Tailwind theme uses — so
 * the logo always contrasts with the surrounding background.
 */
export function Logo({ className, alt = "Steward logo", width, height }: LogoProps) {
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );

  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains("dark"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return (
    <img
      src={dark ? ON_DARK_LOGO : ON_LIGHT_LOGO}
      alt={alt}
      width={width}
      height={height}
      className={className}
      draggable={false}
    />
  );
}
