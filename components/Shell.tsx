'use client';

// The frame around every page: top bar, course menu, progress.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useProgress } from './Progress';

export default function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { outline, done, pct, reset } = useProgress();
  const [menuOpen, setMenuOpen] = useState(false);
  // Sections the reader opened or closed by hand.
  const [folded, setFolded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const current = outline.find((s) => s.lessons.some((l) => l.href === pathname));
  const onHome = pathname === '/';

  function toggleTheme() {
    const root = document.documentElement;
    const dark = root.dataset.theme
      ? root.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try {
      localStorage.setItem('secure-payment-system-theme', root.dataset.theme);
    } catch {}
  }

  return (
    <div className={menuOpen ? 'menu-open' : undefined}>
      <header className="topbar">
        <button className="menu-btn" type="button" aria-label="Open course menu" onClick={() => setMenuOpen((v) => !v)}>
          &#9776;
        </button>
        <Link className="brand" href="/">
          <img src="/icons/brand.svg" alt="" />
          <span>
            <b>Secure Payment System</b>
            <small>designing systems that handle money</small>
          </span>
        </Link>
        <div className="top-progress" title="Course progress">
          <div className="bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          <span>{pct}%</span>
        </div>
        <button className="theme-btn" type="button" aria-label="Switch between light and dark" onClick={toggleTheme}>
          &#9680;
        </button>
      </header>

      <nav className="sidebar" aria-label="Course contents">
        <Link className={`side-home${onHome ? ' on' : ''}`} href="/">
          Course overview
        </Link>
        {outline.map((s, si) => {
          const natural = current ? current.id === s.id : si === 0;
          const open = s.id in folded ? folded[s.id] : natural;
          const n = s.lessons.filter((l) => done.has(l.id)).length;
          return (
            <section key={s.id} className={open ? 'open' : undefined}>
              <button
                type="button"
                className="sec-h"
                aria-expanded={open}
                onClick={() => setFolded((f) => ({ ...f, [s.id]: !open }))}
              >
                <span className="sec-n">{si + 1}</span>
                <span className="sec-t">{s.title}</span>
                <small>{s.lessons.length ? `${n}/${s.lessons.length}` : 'soon'}</small>
                <i className="chev" />
              </button>
              {open &&
                (s.lessons.length ? (
                  <ul>
                    {s.lessons.map((l) => (
                      <li key={l.id}>
                        <Link
                          href={l.href}
                          className={[l.href === pathname ? 'on' : '', done.has(l.id) ? 'done' : ''].join(' ').trim() || undefined}
                          aria-current={l.href === pathname ? 'page' : undefined}
                        >
                          <i className="dot" />
                          <span>{l.title}</span>
                          {l.status && <em>{l.status}</em>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="side-empty">Notes for this section are not written yet.</p>
                ))}
            </section>
          );
        })}
        <button
          className="reset"
          type="button"
          onClick={() => {
            if (window.confirm('Clear the completed marks on every lesson?')) reset();
          }}
        >
          Reset my progress
        </button>
      </nav>
      <div className="scrim" onClick={() => setMenuOpen(false)} />

      <main id="main">{children}</main>
    </div>
  );
}
