'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useProgress } from './Progress';

type Ref = { href: string; title: string } | null;

export default function LessonFoot({ id, prev, next }: { id: string; prev: Ref; next: Ref }) {
  const router = useRouter();
  const { done, markDone } = useProgress();
  return (
    <footer className="lesson-foot">
      {prev ? (
        <Link className="btn ghost" href={prev.href}>
          &larr; {prev.title}
        </Link>
      ) : (
        <span />
      )}
      <button
        className="btn primary"
        type="button"
        onClick={() => {
          markDone(id);
          router.push(next ? next.href : '/');
        }}
      >
        {done.has(id) ? '✓ Done. ' : 'Mark complete. '}
        {next ? `Next: ${next.title} →` : 'Back to overview'}
      </button>
    </footer>
  );
}
