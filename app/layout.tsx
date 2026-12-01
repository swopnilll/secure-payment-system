import type { Metadata } from 'next';
import { getOutline } from '@/lib/content';
import { ProgressProvider } from '@/components/Progress';
import Shell from '@/components/Shell';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Secure Payment System', template: '%s · Secure Payment System' },
  description:
    'A practical, lesson-by-lesson guide to designing systems that handle money: the failure modes that show up in production, and how to design around them.',
};

// Apply the saved theme before the first paint.
const themeScript = `try{var t=localStorage.getItem('secure-payment-system-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <ProgressProvider outline={getOutline()}>
          <Shell>{children}</Shell>
        </ProgressProvider>
      </body>
    </html>
  );
}
