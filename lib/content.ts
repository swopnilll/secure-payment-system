// Reads the course from the content/ folder.
//
//   content/
//     01-some-section/          a section; the number sets its place
//       section.json            { "title", "blurb", "icon" }   (optional)
//       01-first-note.md        a lesson; the number sets its place
//       image.png               pictures sit next to the notes that use them
//
// Nothing else has to be registered: add a .md file and it is a lesson.
import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

export const CONTENT_DIR = path.join(process.cwd(), 'content');

export type QuizItem = { q: string; options: string[]; answer: number; why?: string };
export type Status = 'draft' | 'planned';

export type Lesson = {
  id: string; // "section/lesson", also the key used for progress
  href: string;
  slug: string;
  file: string; // file name inside the section folder
  sectionId: string;
  sectionDir: string;
  title: string;
  lede?: string;
  mins: number;
  status?: Status;
  body: string;
  quiz?: QuizItem[];
  index: number; // place in the whole course
};

export type Section = {
  id: string;
  dir: string;
  title: string;
  blurb: string;
  icon: string;
  lessons: Lesson[];
};

const stripOrder = (name: string) => name.replace(/^\d+[-_. ]*/, '');
const slugify = (name: string) =>
  stripOrder(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || name.toLowerCase();
const titleCase = (slug: string) => slug.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function readSection(dir: string): Section {
  const full = path.join(CONTENT_DIR, dir);
  const id = slugify(dir);
  let meta: { title?: string; blurb?: string; icon?: string } = {};
  const metaFile = path.join(full, 'section.json');
  if (fs.existsSync(metaFile)) meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));

  const lessons = fs
    .readdirSync(full)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_') && f.toLowerCase() !== 'readme.md')
    .sort(byName)
    .map((file): Lesson => {
      const { data, content } = matter(fs.readFileSync(path.join(full, file), 'utf8'));
      const slug = slugify(file.replace(/\.md$/, ''));
      // The first "# Heading" is the lesson title; it is shown in the page head.
      const h1 = content.match(/^\s*#\s+(.+?)\s*$/m);
      const body = h1 ? content.replace(h1[0], '') : content;
      // Diagram and animation blocks are watched, not read: leave them out of the reading time.
      const words = body.replace(/```(flow|mermaid)[\s\S]*?```/g, '').split(/\s+/).length;
      return {
        id: `${id}/${slug}`,
        href: `/learn/${id}/${slug}`,
        slug,
        file,
        sectionId: id,
        sectionDir: dir,
        title: data.title ?? h1?.[1] ?? titleCase(slug),
        lede: data.lede,
        mins: data.mins ?? Math.max(1, Math.round(words / 200)),
        status: data.status,
        body: body.trim(),
        quiz: Array.isArray(data.quiz) ? data.quiz : undefined,
        index: 0,
      };
    });

  return {
    id,
    dir,
    title: meta.title ?? titleCase(id),
    blurb: meta.blurb ?? '',
    icon: meta.icon ?? 'brand',
    lessons,
  };
}

export function getSections(): Section[] {
  if (!fs.existsSync(CONTENT_DIR)) return [];
  const sections = fs
    .readdirSync(CONTENT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort(byName)
    .map(readSection);
  let i = 0;
  sections.forEach((s) => s.lessons.forEach((l) => { l.index = i++; }));
  return sections;
}

export function getLessons(): Lesson[] {
  return getSections().flatMap((s) => s.lessons);
}

/** Every picture (or other non-note file) under content/, as path segments. */
export function getAssets(): string[][] {
  const out: string[][] = [];
  const walk = (dir: string, parts: string[]) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name), [...parts, e.name]);
      else if (!/\.(md|json)$/i.test(e.name)) out.push([...parts, e.name]);
    }
  };
  if (fs.existsSync(CONTENT_DIR)) walk(CONTENT_DIR, []);
  return out;
}

/** The icon for a section: a file in public/icons or public/logos. */
export function iconSrc(name: string): string {
  for (const folder of ['icons', 'logos']) {
    if (fs.existsSync(path.join(process.cwd(), 'public', folder, `${name}.svg`))) return `/${folder}/${name}.svg`;
  }
  return '/icons/brand.svg';
}

/** What the sidebar and the progress bar need: no lesson bodies. */
export type Outline = {
  id: string;
  title: string;
  blurb: string;
  icon: string;
  lessons: { id: string; href: string; title: string; mins: number; status?: Status }[];
}[];

export function getOutline(): Outline {
  return getSections().map((s) => ({
    id: s.id,
    title: s.title,
    blurb: s.blurb,
    icon: iconSrc(s.icon),
    lessons: s.lessons.map(({ id, href, title, mins, status }) => ({ id, href, title, mins, status })),
  }));
}
