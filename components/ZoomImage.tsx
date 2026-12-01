'use client';

// A picture in a note. Click it to see it full size.
import { useEffect, useState } from 'react';

export default function ZoomImage({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <figure className="shot">
      <img src={src} alt={alt} loading="lazy" onClick={() => setOpen(true)} />
      {alt && <figcaption>{alt}</figcaption>}
      {open && (
        <div className="lightbox" onClick={() => setOpen(false)}>
          <img src={src} alt={alt} />
        </div>
      )}
    </figure>
  );
}
