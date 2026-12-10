import { Link, useLocation } from "react-router-dom";
import { APP_TITLE } from "../../lib/brand";
import { navigationHref, type NavigationPath } from "../../lib/navigation";

type NavKey = "brief" | "map" | "matrix" | "scoreboard" | "about";

const NAV: { key: NavKey; label: string; path: NavigationPath; reload?: boolean }[] = [
  { key: "brief", label: "Brief", path: "/" },
  { key: "map", label: "Map", path: "/map" },
  { key: "matrix", label: "Matrix", path: "/matrix" },
  { key: "scoreboard", label: "Scoreboard", path: "/scoreboard", reload: true },
  { key: "about", label: "About", path: "/about" },
];

export default function HeaderNav({ active }: { active: NavKey }) {
  const { search } = useLocation();
  return (
    <div className="brand-nav">
      <Link className="brand-nav__brand" to="/" aria-label={APP_TITLE + " home"}>
        <span className="brand-nav__logo">⚡</span>
        <span className="brand-nav__title">{APP_TITLE}</span>
      </Link>
      <nav className="brand-nav__links" aria-label="Primary">
        {NAV.map(({ key, label, path, reload }) => (
          <Link
            key={key}
            to={navigationHref(path, search)}
            reloadDocument={reload}
            className={active === key ? "brand-nav__link active" : "brand-nav__link"}
            aria-current={active === key ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      <style>{`
        .brand-nav { display: flex; align-items: center; gap: 8px; }
        .brand-nav__brand {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          color: inherit;
          text-decoration: none;
          border-radius: 3px;
        }
        .brand-nav__brand:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: 3px;
        }
        .brand-nav__logo { font-size: var(--fs-xl); }
        .brand-nav__title {
          font-family: var(--font-label);
          font-weight: 700;
          font-size: var(--fs-xl);
          letter-spacing: var(--track-title);
          text-transform: uppercase;
          color: var(--accent);
        }
        .brand-nav__links {
          display: flex;
          align-items: center;
          gap: 2px;
          margin-left: 14px;
        }
        .brand-nav__link {
          font-family: var(--font-label);
          font-weight: var(--fw-label);
          font-size: var(--fs-md);
          letter-spacing: var(--track-label);
          color: var(--text-secondary);
          text-decoration: none;
          padding: 4px 8px;
          border-radius: 3px;
        }
        .brand-nav__link:hover {
          color: var(--text-primary);
          background: var(--bg-hover);
        }
        .brand-nav__link.active { color: var(--accent); }
        @media (max-width: 767px) {
          .brand-nav { min-width: 0; gap: 5px; }
          .brand-nav__brand { gap: 5px; }
          .brand-nav__logo { font-size: var(--fs-lg); }
          .brand-nav__title {
            font-size: var(--fs-lg);
            white-space: nowrap;
          }
          .brand-nav__links { display: none; }
        }
      `}</style>
    </div>
  );
}
