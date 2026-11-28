import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m, useInView } from 'framer-motion';
import Reveal from '../ui/Reveal.jsx';
import MotionProvider from '../ui/MotionProvider.jsx';
import {
  StepLinkIllustration,
  StepChooseIllustration,
  StepTradeIllustration,
} from '../illustrations/index.jsx';

export const STEPS = [
  {
    title: 'Link your broker account',
    body: 'Connect the MetaTrader 4 or 5 account you already own, or open one with our guidance. Your money stays there, in your name.',
    Art: StepLinkIllustration,
  },
  {
    title: 'Choose a strategy',
    body: 'Compare strategies by risk, history and worst case. Set how much of the strategy you want to copy, and see the cost before you pay.',
    Art: StepChooseIllustration,
  },
  {
    title: 'The AI trades, you stay in control',
    body: 'Each trade the strategy makes is copied to your account in real time. Watch it happen, pause whenever you like, or disconnect.',
    Art: StepTradeIllustration,
  },
];

function Step({ index, onActive }) {
  const ref = useRef(null);
  // The step nearest the middle of the screen becomes the active one.
  const inView = useInView(ref, { margin: '-45% 0px -45% 0px', amount: 0 });
  useEffect(() => {
    if (inView) onActive(index);
  }, [inView, index, onActive]);
  const { title, body } = STEPS[index];
  return (
    <div ref={ref} className="flex min-h-[40vh] flex-col justify-center py-8 md:min-h-[70vh]">
      <span className="font-display text-5xl text-gold-500 tabular-nums">0{index + 1}</span>
      <h3 className="mt-3 text-2xl text-ink-100">{title}</h3>
      <p className="mt-3 max-w-md leading-relaxed text-ink-400">{body}</p>
      <div className="mt-6 max-w-xs md:hidden">
        <STEPS_ART i={index} />
      </div>
    </div>
  );
}

function STEPS_ART({ i }) {
  const { Art } = STEPS[i];
  return <Art />;
}

/** Three-step story. On desktop the illustration stays put and cross-fades as you scroll. */
export default function HowItWorksStory() {
  const [active, setActive] = useState(0);
  const { Art } = STEPS[active];
  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:px-8" aria-labelledby="how-title">
      <Reveal>
        <p className="text-sm uppercase tracking-widest text-gold-500">How it works</p>
        <h2 id="how-title" className="mt-3 max-w-xl text-3xl text-ink-100 sm:text-4xl">
          Three steps, and you stay in control of your money.
        </h2>
      </Reveal>
      <div className="mt-8 grid gap-12 md:grid-cols-2">
        <div>
          {STEPS.map((_, i) => (
            <Step key={i} index={i} onActive={setActive} />
          ))}
        </div>
        <MotionProvider>
          <div className="relative hidden md:block">
            <div className="sticky top-32 rounded-xl border border-navy-700 bg-navy-900 p-10">
              <AnimatePresence mode="wait">
                <m.div
                  key={active}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Art />
                </m.div>
              </AnimatePresence>
              <div className="mt-6 flex justify-center gap-2" aria-hidden="true">
                {STEPS.map((_, i) => (
                  <span
                    key={i}
                    className={`h-1 w-8 rounded-full transition-colors duration-base ${i === active ? 'bg-gold-500' : 'bg-navy-700'}`}
                  />
                ))}
              </div>
            </div>
          </div>
        </MotionProvider>
      </div>
    </section>
  );
}
