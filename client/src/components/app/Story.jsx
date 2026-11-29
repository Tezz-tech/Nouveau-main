import { useMoney } from '../../lib/me.js';
import { storyText } from '../../lib/story.js';
import PnlBadge from '../ui/PnlBadge.jsx';
import StatusPill from '../ui/StatusPill.jsx';

export function StoryItem({ t }) {
  const { money } = useMoney();
  return (
    <li className="flex items-center justify-between gap-4 border-b border-navy-700 py-3 text-sm last:border-0">
      <div>
        <p className="text-ink-100">{storyText(t)}</p>
        <p className="text-xs text-ink-400">{t.strategy?.name}</p>
      </div>
      {t.status === 'open' ? (
        <StatusPill tone="pending">Open</StatusPill>
      ) : (
        <PnlBadge value={t.netDisplay}>{money(t.netDisplay, { signed: true })}</PnlBadge>
      )}
    </li>
  );
}
