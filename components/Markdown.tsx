// Turns a note's markdown into tutorial blocks: code figures, diagrams,
// callouts, zoomable pictures and scrollable tables.
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import rehypeSlug from 'rehype-slug';
import CopyButton from './CopyButton';
import Flow from './Flow';
import Mermaid from './Mermaid';
import ZoomImage from './ZoomImage';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "> [!TIP] ..." style markers pick the kind of callout. A plain "> ..." is a quote.
const CALLOUTS: Record<string, { cls: string; tag: string }> = {
  note: { cls: '', tag: 'Note' },
  tip: { cls: 'proof', tag: 'Tip' },
  important: { cls: 'why', tag: 'Key idea' },
  warning: { cls: 'gotcha', tag: 'Careful' },
  caution: { cls: 'gotcha', tag: 'Careful' },
  analogy: { cls: 'analogy', tag: 'Analogy' },
};

function remarkCallouts() {
  return (tree: any) => {
    const walk = (node: any) => {
      if (node.type === 'blockquote') {
        const first = node.children?.[0]?.children?.[0];
        let kind = 'quote';
        if (first?.type === 'text') {
          const m = first.value.match(/^\[!(\w+)\]\s*/);
          if (m) {
            kind = m[1].toLowerCase();
            first.value = first.value.slice(m[0].length);
          }
        }
        node.data = { ...node.data, hProperties: { dataCallout: kind } };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

const toText = (node: any): string =>
  !node ? '' : node.type === 'text' ? node.value : (node.children ?? []).map(toText).join('');

const LANGS: Record<string, { label: string; logo?: string }> = {
  js: { label: 'JavaScript', logo: 'javascript' },
  javascript: { label: 'JavaScript', logo: 'javascript' },
  ts: { label: 'TypeScript', logo: 'typescript' },
  typescript: { label: 'TypeScript', logo: 'typescript' },
  tsx: { label: 'TypeScript', logo: 'typescript' },
  jsx: { label: 'JavaScript', logo: 'javascript' },
  sql: { label: 'SQL', logo: 'postgresql' },
  json: { label: 'JSON' },
  bash: { label: 'Terminal' },
  sh: { label: 'Terminal' },
  http: { label: 'HTTP' },
};

type Props = {
  children: string;
  /** Folder of the note inside content/, used to find its pictures. */
  assetBase: string;
  /** Other notes in the same folder: file name -> page address. */
  links: Record<string, string>;
};

export default function Markdown({ children, assetBase, links }: Props) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkCallouts]}
      rehypePlugins={[rehypeSlug, [rehypeHighlight, { plainText: ['mermaid', 'flow', 'text'] }]]}
      components={{
        pre({ node, children }) {
          const code: any = node?.children?.[0];
          const classes: string[] = code?.properties?.className ?? [];
          const lang = classes.find((c) => String(c).startsWith('language-'))?.slice(9) ?? '';
          const text = toText(code).replace(/\n$/, '');
          if (lang === 'mermaid') return <Mermaid chart={text} />;
          if (lang === 'flow') {
            try {
              return <Flow spec={JSON.parse(text)} />;
            } catch (e) {
              return <div className="callout gotcha plain"><div>This flow block is not valid JSON: {String(e)}</div></div>;
            }
          }
          const info = LANGS[lang] ?? { label: lang || 'Code' };
          return (
            <figure className="code">
              <figcaption>
                {info.logo && <img src={`/logos/${info.logo}.svg`} alt="" />}
                <span>{info.label}</span>
                <CopyButton text={text} />
              </figcaption>
              <pre>{children}</pre>
            </figure>
          );
        },
        p({ node, children }) {
          // A picture on its own line becomes a figure, which cannot sit inside <p>.
          const kids = (node?.children ?? []).filter((c: any) => !(c.type === 'text' && !c.value.trim()));
          if (kids.length === 1 && (kids[0] as any).tagName === 'img') return <>{children}</>;
          return <p>{children}</p>;
        },
        img({ src, alt }) {
          const s = typeof src === 'string' ? src : '';
          const url = /^(https?:)?\/\//.test(s) || s.startsWith('/') ? s : `/content-assets/${assetBase}/${s.replace(/^\.\//, '')}`;
          const caption = alt && alt.toLowerCase() !== 'alt text' ? alt : '';
          return <ZoomImage src={url} alt={caption} />;
        },
        table({ children }) {
          return (
            <div className="table-wrap">
              <table>{children}</table>
            </div>
          );
        },
        blockquote({ node, children }) {
          const kind = String((node as any)?.properties?.dataCallout ?? 'quote');
          const c = CALLOUTS[kind];
          if (!c) return <div className="callout why plain"><div>{children}</div></div>;
          return (
            <div className={`callout ${c.cls}`.trim()}>
              <span className="callout-tag">{c.tag}</span>
              <div>{children}</div>
            </div>
          );
        },
        a({ href, children }) {
          const h = href ?? '';
          if (/^https?:\/\//.test(h)) {
            return (
              <a href={h} target="_blank" rel="noreferrer">
                {children}
              </a>
            );
          }
          // A link to another note in the same folder goes to that lesson.
          const [file, hash] = h.replace(/^\.\//, '').split('#');
          if (links[file]) return <Link href={links[file] + (hash ? `#${hash}` : '')}>{children}</Link>;
          return <a href={h}>{children}</a>;
        },
      }}
    >
      {children}
    </ReactMarkdown>
  );
}
