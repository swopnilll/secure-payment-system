// Serves the pictures that sit next to the notes in content/.
// Built once, as static files: only the paths listed below exist.
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT_DIR, getAssets } from '@/lib/content';

export const dynamic = 'force-static';
export const dynamicParams = false;

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

export function generateStaticParams() {
  return getAssets().map((parts) => ({ path: parts }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await params;
  const file = path.join(CONTENT_DIR, ...parts);
  if (!file.startsWith(CONTENT_DIR + path.sep) || !fs.existsSync(file)) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(new Uint8Array(fs.readFileSync(file)), {
    headers: {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
