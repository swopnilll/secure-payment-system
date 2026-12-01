import { SectionCards, StartButton } from '@/components/Home';

const HERO_LOGOS = ['stripe', 'visa', 'mastercard', 'postgresql', 'redis', 'paypal'];

export default function HomePage() {
  return (
    <div className="page home">
      <div className="hero">
        <div>
          <p className="eyebrow">Payment system design</p>
          <h1>Learn to build payment systems that never charge twice</h1>
          <p className="lede">
            A practical guide to designing systems that handle money: the failure modes that show up in production, and
            how to design around them. Every lesson starts from a real problem, shows it in a diagram, and ends with
            what to remember.
          </p>
          <StartButton />
        </div>
        <div className="hero-icons" aria-hidden="true">
          {HERO_LOGOS.map((n) => (
            <img key={n} src={`/logos/${n}.svg`} alt="" width={44} height={44} />
          ))}
        </div>
      </div>

      <h2>The path</h2>
      <SectionCards />

      <h2>How each lesson works</h2>
      <ol className="timeline">
        <li>
          <b>Start from the problem.</b>
          <span>A concrete story: what the user did, what the network did, and where the money went wrong.</span>
        </li>
        <li>
          <b>Follow the diagram.</b>
          <span>Sequence diagrams and timelines show every request, in order, so the bug has nowhere to hide.</span>
        </li>
        <li>
          <b>Read the code and the query.</b>
          <span>The SQL and the handler that look correct in review, and the exact line where they are not.</span>
        </li>
        <li>
          <b>Check yourself.</b>
          <span>A short quiz and the key takeaways, then mark the lesson complete and move on.</span>
        </li>
      </ol>

      <footer className="site-foot">
        <span>Built with</span>
        <a href="https://nextjs.org" target="_blank" rel="noreferrer">
          <img src="/logos/nextdotjs.svg" alt="" /> Next.js
        </a>
        <a href="https://vercel.com" target="_blank" rel="noreferrer">
          <img src="/logos/vercel.svg" alt="" /> Vercel
        </a>
        <a href="https://github.com/swopnilll/secure-payment-system" target="_blank" rel="noreferrer">
          <img src="/logos/github.svg" alt="" /> Source
        </a>
      </footer>
    </div>
  );
}
