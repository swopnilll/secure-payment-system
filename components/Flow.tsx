'use client';

// An animated walk-through, written in a note as a ```flow block (JSON).
// Actors stand in a row; each step sends a packet from one to another,
// changes what an actor believes, and can move a running counter.
//
//   {
//     "title": "...",
//     "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
//     "actors": [{ "id": "phone", "label": "Mobile app", "icon": "phone" }, ...],
//     "steps": [{
//       "title": "...", "text": "...",
//       "from": "phone", "to": "api", "label": "POST /payments",
//       "lost": true,                          the packet never arrives
//       "focus": "phone",                      for a step with no packet
//       "status": { "api": { "text": "Processing", "tone": "info" } },
//       "count": 50
//     }]
//   }
//
// icon: phone, server, bank, database, user, cloud, log.   tone: ok, bad, warn, info.
import { useEffect, useState } from 'react';

type Tone = 'ok' | 'bad' | 'warn' | 'info';
type Status = string | { text: string; tone?: Tone };
type Step = {
  title: string;
  text?: string;
  from?: string;
  to?: string;
  label?: string;
  lost?: boolean;
  focus?: string | string[];
  status?: Record<string, Status>;
  count?: number;
};
export type FlowSpec = {
  title?: string;
  counter?: { label: string; prefix?: string; expected?: number };
  actors: { id: string; label: string; icon?: string }[];
  steps: Step[];
};

const STEP_MS = 3000;

function Icon({ name }: { name?: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <svg viewBox="0 0 32 32" width="36" height="36" aria-hidden="true" {...p}>
      {name === 'phone' && (<><rect x="9" y="3" width="14" height="26" rx="3" /><path d="M14 25h4" /></>)}
      {name === 'server' && (<><rect x="5" y="5" width="22" height="9" rx="2" /><rect x="5" y="18" width="22" height="9" rx="2" /><path d="M9.500 9.500h.01M9.500 22.500h.01M14 9.500h8M14 22.500h8" /></>)}
      {name === 'bank' && (<><rect x="4" y="8" width="24" height="16" rx="3" /><path d="M4 13h24M8 19h6" /></>)}
      {name === 'database' && (<><ellipse cx="16" cy="8" rx="10" ry="4" /><path d="M6 8v16c0 2.200 4.500 4 10 4s10-1.800 10-4V8M6 16c0 2.200 4.500 4 10 4s10-1.800 10-4" /></>)}
      {name === 'user' && (<><circle cx="16" cy="11" r="5" /><path d="M6 27c1.500-5 5.500-7 10-7s8.500 2 10 7" /></>)}
      {name === 'cloud' && <path d="M9.500 25h14a5.500 5.500 0 0 0 .8-10.900 8 8 0 0 0-15.400 1.500A4.800 4.800 0 0 0 9.500 25z" />}
      {name === 'log' && (<><path d="M9 4h10l5 5v19H9z" /><path d="M19 4v5h5M13 15h7M13 19h7M13 23h4" /></>)}
      {!['phone', 'server', 'bank', 'database', 'user', 'cloud', 'log'].includes(name ?? '') && <rect x="6" y="6" width="20" height="20" rx="4" />}
    </svg>
  );
}

export default function Flow({ spec }: { spec: FlowSpec }) {
  const { actors, steps, counter } = spec;
  const [i, setI] = useState(-1); // -1: nothing has happened yet
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (i >= steps.length - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setI((n) => n + 1), i < 0 ? 300 : STEP_MS);
    return () => clearTimeout(t);
  }, [playing, i, steps.length]);

  // What each actor believes, and the counter, after step i.
  const status: Record<string, { text: string; tone?: Tone }> = {};
  let count = 0;
  steps.slice(0, i + 1).forEach((s) => {
    Object.entries(s.status ?? {}).forEach(([id, v]) => {
      status[id] = typeof v === 'string' ? { text: v } : v;
    });
    if (s.count !== undefined) count = s.count;
  });

  const step = i >= 0 ? steps[i] : undefined;
  const pos = (id?: string) => {
    const n = actors.findIndex((a) => a.id === id);
    return n < 0 ? null : ((n + 0.5) / actors.length) * 100;
  };
  const x0 = pos(step?.from);
  const x1 = pos(step?.to);
  const moving = step && x0 !== null && x1 !== null;
  const end = moving ? (step.lost ? x0 + (x1 - x0) * 0.58 : x1) : 0;
  const active = new Set<string>(
    [step?.from, step?.to, ...(Array.isArray(step?.focus) ? step.focus : [step?.focus])].filter(Boolean) as string[],
  );
  const atEnd = i >= steps.length - 1;
  const counterTone =
    counter?.expected === undefined || count === 0 ? '' : count > counter.expected ? 'bad' : 'ok';

  function play() {
    if (playing) return setPlaying(false);
    if (atEnd) setI(-1);
    setPlaying(true);
  }
  function go(n: number) {
    setPlaying(false);
    setI(Math.max(-1, Math.min(steps.length - 1, n)));
  }

  return (
    <div className="dg fl">
      <div className="fl-head">
        <b>{spec.title}</b>
        {counter && (
          <span className={`fl-counter ${counterTone}`} key={count}>
            {counter.label} <strong>{counter.prefix}{count}</strong>
          </span>
        )}
      </div>

      <div className="fl-stage" style={{ gridTemplateColumns: `repeat(${actors.length}, 1fr)` }}>
        <i className="fl-track" style={{ left: `${pos(actors[0].id)}%`, right: `${pos(actors[0].id)}%` }} />
        {moving && (
          <>
            <i
              className={step.lost ? 'fl-live bad' : 'fl-live'}
              style={{ left: `${Math.min(x0, end)}%`, width: `${Math.abs(end - x0)}%` }}
            />
            <span className={step.lost ? 'fl-label bad' : 'fl-label'} style={{ left: `${(x0 + x1) / 2}%` }} key={`l${i}`}>
              {x1 < x0 && '← '}
              {step.label}
              {x1 > x0 && ' →'}
            </span>
            <i
              key={`p${i}`}
              className={step.lost ? 'fl-pkt lost' : 'fl-pkt'}
              style={{ left: `${end}%`, ['--x0' as string]: `${x0}%` }}
            />
          </>
        )}
        {actors.map((a) => {
          const s = status[a.id];
          return (
            <div className={active.has(a.id) ? 'fl-actor on' : 'fl-actor'} key={a.id}>
              <span className="fl-tile">
                <Icon name={a.icon} />
              </span>
              <b>{a.label}</b>
              <span className={`fl-status ${s?.tone ?? ''}`} key={s?.text}>
                {s?.text ?? '—'}
              </span>
            </div>
          );
        })}
      </div>

      <div className="fl-ui">
        <div className="fl-bar">
          <button type="button" className={playing ? 'fl-play playing' : 'fl-play'} onClick={play}>
            {playing ? '❚❚ Pause' : atEnd ? '↻ Play again' : i < 0 ? '▶ Play' : '▶ Continue'}
          </button>
          <button type="button" className="fl-btn" aria-label="Previous step" onClick={() => go(i - 1)} disabled={i < 0}>
            ‹
          </button>
          <span className="fl-count">
            {Math.max(i + 1, 0)} / {steps.length}
          </span>
          <button type="button" className="fl-btn" aria-label="Next step" onClick={() => go(i + 1)} disabled={atEnd}>
            ›
          </button>
        </div>
        <ol className="fl-steps">
          {steps.map((s, n) => (
            <li key={n} className={n === i ? 'on' : n < i ? 'past' : undefined} onClick={() => go(n)}>
              <span className="num">{n + 1}</span>
              <span>
                <b>{s.title}</b> {n === i && s.text}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
