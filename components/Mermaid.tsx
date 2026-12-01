'use client';

// Draws a ```mermaid block. Diagrams are always on white paper, in both themes.
import { useEffect, useId, useState } from 'react';

export default function Mermaid({ chart }: { chart: string }) {
  const id = 'm' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let off = false;
    (async () => {
      const mermaid = (await import('mermaid')).default;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
        themeVariables: {
          background: '#ffffff',
          primaryColor: '#fdeede',
          primaryBorderColor: '#c2410c',
          primaryTextColor: '#231c16',
          lineColor: '#545b64',
          textColor: '#231c16',
          actorBkg: '#fdeede',
          actorBorder: '#c2410c',
          actorTextColor: '#231c16',
          signalColor: '#3a332d',
          signalTextColor: '#231c16',
          labelBoxBkgColor: '#f3eee6',
          labelBoxBorderColor: '#c9bfb0',
          labelTextColor: '#231c16',
          loopTextColor: '#231c16',
          noteBkgColor: '#fff4d6',
          noteBorderColor: '#e0b84d',
          noteTextColor: '#5c4300',
          activationBkgColor: '#f3eee6',
          activationBorderColor: '#c9bfb0',
        },
        sequence: { useMaxWidth: true, mirrorActors: false, messageMargin: 42 },
      });
      const out = await mermaid.render(id, chart);
      if (!off) setSvg(out.svg);
    })().catch(() => {
      if (!off) setFailed(true);
    });
    return () => {
      off = true;
    };
  }, [chart, id]);

  if (!svg) {
    // Until the drawing is ready (or if it cannot be drawn), show the source.
    return (
      <div className="dg">
        <pre className={failed ? 'dg-src failed' : 'dg-src'}>{chart}</pre>
      </div>
    );
  }
  return (
    <div className="dg">
      <div className="dg-scroll" dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  );
}
