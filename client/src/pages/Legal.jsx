import Markdown from '../components/ui/Markdown.jsx';
import riskDisclosure from '../content/legal/risk-disclosure.md?raw';
import terms from '../content/legal/terms.md?raw';
import privacy from '../content/legal/privacy.md?raw';
import refunds from '../content/legal/refunds.md?raw';

const PAGES = { riskDisclosure, terms, privacy, refunds };

/**
 * Policy pages render from Markdown so a super-admin can edit them later without a deploy
 * (Phase 7 swaps this source for the Setting store). The draft banner stays until legal review.
 */
export function LegalPage({ doc }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-8">
      <p className="mb-8 rounded-md border border-gold-500/40 bg-gold-500/10 px-4 py-2 text-xs text-ink-100">
        <strong className="font-medium">Draft.</strong> This text has not been reviewed by a lawyer
        and must be before launch.
      </p>
      <Markdown source={PAGES[doc]} />
    </div>
  );
}

export const RiskDisclosure = () => <LegalPage doc="riskDisclosure" />;
export const Terms = () => <LegalPage doc="terms" />;
export const Privacy = () => <LegalPage doc="privacy" />;
export const Refunds = () => <LegalPage doc="refunds" />;
