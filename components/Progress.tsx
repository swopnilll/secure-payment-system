'use client';

// Which lessons are done. Kept in this browser only (localStorage).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Outline } from '@/lib/content';

const KEY = 'secure-payment-system-progress-v1';

type Ctx = {
  outline: Outline;
  done: Set<string>;
  pct: number;
  markDone: (id: string) => void;
  reset: () => void;
};

const ProgressContext = createContext<Ctx | null>(null);

export function ProgressProvider({ outline, children }: { outline: Outline; children: React.ReactNode }) {
  const [done, setDone] = useState<Set<string>>(new Set());

  useEffect(() => {
    try {
      setDone(new Set(JSON.parse(localStorage.getItem(KEY) || '[]')));
    } catch {}
  }, []);

  const save = (next: Set<string>) => {
    try {
      localStorage.setItem(KEY, JSON.stringify([...next]));
    } catch {}
  };

  const markDone = useCallback((id: string) => {
    setDone((prev) => {
      const next = new Set(prev).add(id);
      save(next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    const next = new Set<string>();
    save(next);
    setDone(next);
  }, []);

  const value = useMemo(() => {
    const ids = outline.flatMap((s) => s.lessons.map((l) => l.id));
    const n = ids.filter((id) => done.has(id)).length;
    return { outline, done, pct: ids.length ? Math.round((n / ids.length) * 100) : 0, markDone, reset };
  }, [outline, done, markDone, reset]);

  return <ProgressContext.Provider value={value}>{children}</ProgressContext.Provider>;
}

export function useProgress(): Ctx {
  const ctx = useContext(ProgressContext);
  if (!ctx) throw new Error('useProgress must be used inside ProgressProvider');
  return ctx;
}
