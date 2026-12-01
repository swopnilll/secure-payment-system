'use client';

import { useState } from 'react';
import type { QuizItem } from '@/lib/content';

export default function Quiz({ items }: { items: QuizItem[] }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  return (
    <section className="quiz">
      <h2>Check yourself</h2>
      {items.map((q, qi) => {
        const choice = picked[qi];
        const right = choice === q.answer;
        return (
          <div className="q" key={qi}>
            <p className="q-text">
              <span>{qi + 1}</span>
              {q.q}
            </p>
            <div className="opts">
              {q.options.map((o, oi) => (
                <button
                  type="button"
                  key={oi}
                  className={choice === oi ? (right ? 'right' : 'wrong') : undefined}
                  onClick={() => setPicked((p) => ({ ...p, [qi]: oi }))}
                >
                  {o}
                </button>
              ))}
            </div>
            {choice !== undefined && (
              <p className={`why ${right ? 'right' : 'wrong'}`}>
                {right ? (
                  <>
                    <b>Correct.</b> {q.why}
                  </>
                ) : (
                  <>
                    <b>Not quite.</b> Try another answer.
                  </>
                )}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
