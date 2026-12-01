import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLessons, getSections } from '@/lib/content';
import LessonFoot from '@/components/LessonFoot';
import Markdown from '@/components/Markdown';
import Quiz from '@/components/Quiz';

type Params = Promise<{ section: string; lesson: string }>;

export const dynamicParams = false;

export function generateStaticParams() {
  return getLessons().map((l) => ({ section: l.sectionId, lesson: l.slug }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { section, lesson } = await params;
  const l = getLessons().find((x) => x.id === `${section}/${lesson}`);
  return l ? { title: l.title, description: l.lede } : {};
}

export default async function LessonPage({ params }: { params: Params }) {
  const { section, lesson } = await params;
  const sections = getSections();
  const lessons = sections.flatMap((s) => s.lessons);
  const l = lessons.find((x) => x.id === `${section}/${lesson}`);
  if (!l) notFound();
  const sec = sections.find((s) => s.id === l.sectionId)!;
  const prev = lessons[l.index - 1];
  const next = lessons[l.index + 1];
  const links = Object.fromEntries(sec.lessons.map((x) => [x.file, x.href]));

  return (
    <article className="page lesson">
      <header className="lesson-head">
        <p className="eyebrow">
          {sec.title} &middot; lesson {l.index + 1} of {lessons.length}
        </p>
        <h1>{l.title}</h1>
        <p className="lesson-meta">
          {l.status && <span className={`tag ${l.status}`}>{l.status === 'draft' ? 'Draft' : 'Planned'}</span>}
          <span>{l.mins} min read</span>
        </p>
        {l.lede && <p className="lede">{l.lede}</p>}
      </header>

      <div className="prose">
        <Markdown assetBase={l.sectionDir} links={links}>
          {l.body}
        </Markdown>
      </div>

      {l.quiz && <Quiz items={l.quiz} />}

      <LessonFoot
        id={l.id}
        prev={prev ? { href: prev.href, title: prev.title } : null}
        next={next ? { href: next.href, title: next.title } : null}
      />
    </article>
  );
}
