'use client';

// The parts of the overview page that depend on the reader's progress.
import Link from 'next/link';
import { useProgress } from './Progress';

export function StartButton() {
  const { outline, done, pct } = useProgress();
  const lessons = outline.flatMap((s) => s.lessons);
  if (!lessons.length) return null;
  const next = lessons.find((l) => !done.has(l.id)) ?? lessons[0];
  const mins = lessons.reduce((a, l) => a + l.mins, 0);
  return (
    <div className="hero-cta">
      <Link className="btn primary" href={next.href}>
        {done.size > 0 ? `Continue: ${next.title}` : 'Start the course'}
      </Link>
      <span className="meta">
        {lessons.length} lessons &middot; about {mins} minutes &middot; {pct}% done
      </span>
    </div>
  );
}

export function SectionCards() {
  const { outline, done } = useProgress();
  return (
    <div className="sec-cards">
      {outline.map((s, si) => {
        const n = s.lessons.filter((l) => done.has(l.id)).length;
        const inner = (
          <>
            <img src={s.icon} alt="" width={44} height={44} />
            <div>
              <span className="eyebrow">Section {si + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.blurb}</p>
              {s.lessons.length ? (
                <>
                  <div className="mini-bar">
                    <i style={{ width: `${(n / s.lessons.length) * 100}%` }} />
                  </div>
                  <small>
                    {n} of {s.lessons.length} lessons done
                  </small>
                </>
              ) : (
                <small className="soon">Coming soon</small>
              )}
            </div>
          </>
        );
        return s.lessons.length ? (
          <Link className="sec-card" href={s.lessons[0].href} key={s.id}>
            {inner}
          </Link>
        ) : (
          <div className="sec-card empty" key={s.id}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
