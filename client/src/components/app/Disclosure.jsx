import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '../../lib/api.js';
import Button from '../ui/Button.jsx';
import Markdown from '../ui/Markdown.jsx';
import riskDisclosure from '../../content/legal/risk-disclosure.md?raw';
import { useContent } from '../../lib/policy.js';

/** The versioned risk disclosure. Accepting records the exact version that was shown. */
export default function Disclosure({ version, onAccepted, cta = 'I understand and accept' }) {
  const qc = useQueryClient();
  const text = useContent('risk-disclosure', riskDisclosure);
  const [checked, setChecked] = useState(false);
  const accept = useMutation({
    mutationFn: () => post('/me/disclosures', { doc: 'risk', version }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      onAccepted?.(d.user);
    },
  });
  return (
    <div className="space-y-4">
      <div
        tabIndex={0}
        role="region"
        aria-label="Risk disclosure"
        className="max-h-80 overflow-y-auto rounded-lg border border-navy-700 bg-navy-900 p-5 text-sm"
      >
        <Markdown source={text} />
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm text-ink-100">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-1 h-5 w-5 accent-[rgb(var(--gold-500))]"
        />
        I have read the risk disclosure. I understand I can lose money, and that past results do not
        predict future ones.
      </label>
      {accept.error && (
        <p role="alert" className="text-sm text-loss">
          {accept.error.message}
        </p>
      )}
      <Button disabled={!checked} loading={accept.isPending} onClick={() => accept.mutate()}>
        {cta}
      </Button>
    </div>
  );
}
