// The public Iris site: a front page, the real gallery and a live editor, running
// the same views as the plugin with bb's SDK swapped for site/sdk-shim.tsx.
import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { IrisMark } from "../ui/brand";
import { Glyph, cn } from "../ui/views/kit";
import { parseRoute, routeTitle, type Route } from "./route";
import { Toasts } from "./sdk-shim";
import { REPO, copyInstall, store } from "./share";
import { THEMES, defaultTheme, type ThemeName } from "./themes";

// Each page loads on its own, so the front page never waits for the gallery or the editor.
const Landing = lazy(() => import("./landing").then((m) => ({ default: m.Landing })));
const Playground = lazy(() => import("./playground"));
const GalleryRoute = lazy(() => import("./gallery-route"));

/** A page whose code didn't arrive (a dropped connection, or a tab left open across a release) offers a reload instead of a blank page. */
class PageLoad extends Component<{ page: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(prev: { page: string }) {
    if (prev.page !== this.props.page && this.state.failed) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="site-load-failed" role="alert">
        <p>This page didn't load. The site may have just been updated.</p>
        <button type="button" className="site-button site-button-primary" onClick={() => location.reload()}>
          <Glyph name="refresh-cw" size={15} />
          Reload
        </button>
      </div>
    );
  }
}

function useHash(): string {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function useTheme(): [ThemeName, (t: ThemeName) => void] {
  const [theme, setTheme] = useState<ThemeName>(() => {
    const saved = store.get("local", "iris-site-theme");
    return saved && Object.hasOwn(THEMES, saved) ? (saved as ThemeName) : defaultTheme();
  });
  useEffect(() => {
    const t = THEMES[theme];
    const el = document.getElementById("bb-app-theme");
    if (el && el.textContent !== t.css) el.textContent = t.css;
    document.documentElement.classList.toggle("dark", t.dark);
    document.documentElement.style.colorScheme = t.dark ? "dark" : "light";
    document.documentElement.style.removeProperty("background");
    store.set("local", "iris-site-theme", theme);
  }, [theme]);
  return [theme, setTheme];
}

function Swatch({ theme }: { theme: ThemeName }) {
  return (
    <span className="site-swatch" style={{ background: THEMES[theme].swatch[0] }}>
      <span style={{ background: THEMES[theme].swatch[1] }} />
    </span>
  );
}

/** A disclosure with a list of theme buttons: focus moves into it, arrows move between them, Escape returns to the trigger. */
function ThemeMenu({ theme, setTheme }: { theme: ThemeName; setTheme: (t: ThemeName) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const names = Object.keys(THEMES) as ThemeName[];
  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLButtonElement>("[aria-pressed='true']")?.focus();
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", outside);
    return () => removeEventListener("pointerdown", outside);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  return (
    <div
      className="site-menu"
      ref={box}
      onKeyDown={open ? onKeyDown : undefined}
      onBlur={(e) => {
        // Safari and Firefox don't focus a clicked button, so a blur with nowhere to go is a click
        // in progress; the outside pointerdown above closes the menu for clicks elsewhere.
        if (open && e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button ref={trigger} type="button" className="site-icon-button site-theme-trigger" aria-expanded={open} aria-controls="site-theme-list" aria-label={`Theme: ${theme}`} onClick={() => setOpen((o) => !o)}>
        <Swatch theme={theme} />
        <span className="site-theme-name">{theme}</span>
        <Glyph name="chevron-down" size={14} />
      </button>
      {open ? (
        <div className="site-menu-list" id="site-theme-list" ref={list} role="group" aria-label="Theme">
          {names.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={t === theme}
              onClick={() => {
                setTheme(t);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <Swatch theme={t} />
              {t}
              {t === theme ? <Glyph name="check" size={14} className="ml-auto" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const GitHubMark = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

function Header({ page, theme, setTheme }: { page: Route["page"]; theme: ThemeName; setTheme: (t: ThemeName) => void }) {
  const tabs = [
    { label: "Overview", to: "#/", on: page === "home" },
    { label: "Components", to: "#/components", on: page === "components" },
    { label: "Playground", to: "#/play", on: page === "play" },
  ];
  return (
    <header className="site-header">
      <a href="#/" className="site-brand" aria-label="Iris, home">
        <IrisMark size={24} />
        <span>Iris</span>
      </a>
      <nav className="site-nav" aria-label="Sections">
        {tabs.map((t) => (
          <a key={t.label} href={t.to} aria-current={t.on ? "page" : undefined} className={cn(t.label === "Overview" && "site-nav-overview")}>
            {t.label}
          </a>
        ))}
      </nav>
      <div className="site-header-end">
        <ThemeMenu theme={theme} setTheme={setTheme} />
        <a href={REPO} className="site-icon-button" aria-label="Iris on GitHub">
          <GitHubMark />
        </a>
        <button type="button" className="site-button site-button-primary site-button-sm site-header-install" onClick={() => void copyInstall()}>
          <Glyph name="download" size={14} />
          Install
        </button>
      </div>
    </header>
  );
}

function App() {
  const route = parseRoute(useHash());
  const [theme, setTheme] = useTheme();
  useEffect(() => {
    document.getElementById("site-main")?.scrollTo({ top: 0 });
  }, [route.page]);
  const title = routeTitle(route);
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <div className="site-shell">
      <button type="button" className="site-skip" onClick={() => document.getElementById("site-main")?.focus()}>
        Skip to content
      </button>
      <Header page={route.page} theme={theme} setTheme={setTheme} />
      <main id="site-main" tabIndex={-1} className={cn("site-main", route.page === "home" && "site-main-scroll")}>
        <PageLoad page={route.page}>
          <Suspense fallback={null}>
            {route.page === "home" ? <Landing theme={theme} setTheme={setTheme} /> : route.page === "play" ? <Playground shared={route.shared} badLink={route.badLink} /> : <GalleryRoute name={route.name} />}
          </Suspense>
        </PageLoad>
      </main>
      <Toasts />
    </div>
  );
}

// Iris's own sample feed (plugin:iris/example), answered here as the plugin's server would.
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/v1/plugins/iris/http/iris/example")) {
    const t = Date.now();
    const minute = Math.floor(t / 60_000);
    const points = Array.from({ length: 12 }, (_, k) => ({ t: new Date((minute - 11 + k) * 60_000).toISOString(), value: Math.round(50 + 30 * Math.sin((minute - 11 + k) / 3)) }));
    return Promise.resolve(new Response(JSON.stringify({ source: "iris", updated: new Date(t).toISOString(), seconds: new Date(t).getSeconds(), points }), { headers: { "content-type": "application/json" } }));
  }
  return realFetch(input, init);
};

createRoot(document.getElementById("root") as HTMLElement).render(<App />);
