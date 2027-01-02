import { X } from 'lucide-react';
import type { SavedForm } from '@/lib/saved-forms';
import { getCampWeekLabel } from '@shared/camp-week-labels';
import { properName } from '@shared/names';

const weeksOf = (f: SavedForm) => f.items.map((i) => `${getCampWeekLabel(i.weekId).replace(/, \d{4}$/, '')}${i.paymentType === 'deposit' ? ' (deposit)' : ''}`).join(' and ');

/** Forms they already filled out but didn't pay for. One button carries on from there. */
export function LastForm({ forms, onUse, onRemove, className = '' }: { forms: SavedForm[]; onUse: (form: SavedForm) => void; onRemove: (form: SavedForm) => void; className?: string }) {
  if (!forms.length) return null;
  return (
    <section aria-labelledby="last-form" className={`rounded-xl bg-mist px-5 py-4 sm:px-6 sm:py-5 ${className}`}>
      <h2 id="last-form" className="text-xl font-black text-brand">{forms.length > 1 ? 'Use a form you already filled out' : 'Use your last form'}</h2>
      <ul className="divide-y divide-line">
        {forms.map((f) => {
          const name = properName(f.contact.childName);
          return (
            <li key={name} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 last:pb-0">
              <p className="min-w-0 flex-1 basis-40 break-words"><strong className="block text-lg leading-snug">{name}</strong>{weeksOf(f)}</p>
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <button type="button" onClick={() => onUse(f)} aria-label={`Use ${name}'s form`} className="btn min-h-12 flex-1 !px-6 !py-3 sm:flex-none">Use this form</button>
                <button type="button" onClick={() => onRemove(f)} aria-label={`Remove ${name}'s form`} className="grid h-12 w-12 shrink-0 place-items-center rounded-lg text-brand transition-colors hover:bg-white"><X size={22} aria-hidden /></button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
