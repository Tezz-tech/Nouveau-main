import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 focus:border-gold-500 focus:outline-none';
const MAX = 2 * 1024 * 1024;
const TYPES = {
  national_id: 'National ID card',
  passport: 'International passport',
  drivers_licence: "Driver's licence",
  voters_card: "Voter's card",
};

/** Read a file as base64 (without the "data:...;base64," prefix). */
const toBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    r.readAsDataURL(file);
  });

/** Identity check: a photo of an ID, reviewed by a person. Documents are encrypted on our side. */
export default function Verify() {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['kyc'], queryFn: () => get('/kyc') });
  const send = useMutation({
    mutationFn: (body) => post('/kyc', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['kyc'] }),
  });
  if (isLoading) return <p className="text-ink-400">Loading…</p>;

  async function submit(e) {
    e.preventDefault();
    setError('');
    const form = new FormData(e.currentTarget);
    const files = [...e.currentTarget.elements.files.files];
    if (!files.length || files.length > 3) return setError('Choose one to three files.');
    const big = files.find((f) => f.size > MAX);
    if (big) return setError(`${big.name} is over 2 MB. Take a smaller photo.`);
    try {
      send.mutate({
        idType: form.get('idType'),
        files: await Promise.all(
          files.map(async (f) => ({ name: f.name, mime: f.type, data: await toBase64(f) })),
        ),
      });
    } catch (err) {
      setError(err.message);
    }
  }

  const status = data.status;
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link to="/app/me" className="text-sm text-ink-400 hover:text-ink-100">
        ← Me
      </Link>
      <h1 className="text-3xl text-ink-100">Verify your identity</h1>
      {status === 'verified' && (
        <p
          role="status"
          className="rounded-xl border border-profit/40 bg-navy-900 p-5 text-ink-100"
        >
          You are verified. Nothing else is needed.
        </p>
      )}
      {status === 'pending' && (
        <p role="status" className="rounded-xl border border-navy-700 bg-navy-900 p-5 text-ink-100">
          Your documents are with our team. We usually reply within a day, and we will email you.
        </p>
      )}
      {status === 'rejected' && (
        <p role="alert" className="rounded-xl border border-loss/40 bg-navy-900 p-5 text-ink-100">
          We could not verify your last documents. {data.reason ? `Reason: ${data.reason}.` : ''}{' '}
          You can send them again below.
        </p>
      )}
      {(status === 'none' || status === 'rejected') && (
        <form
          onSubmit={submit}
          className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6"
        >
          <p className="text-sm text-ink-400">
            A clear photo or scan of one government ID, JPG, PNG or PDF, under 2 MB each. A person
            reviews it, and the files are encrypted where we keep them. We only use them to confirm
            who you are.
          </p>
          <label className="block text-sm text-ink-400">
            Document type
            <select name="idType" className={field}>
              {Object.entries(TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm text-ink-400">
            Files (front and back if the ID has two sides)
            <input
              name="files"
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              multiple
              required
              className={`${field} py-2`}
            />
          </label>
          {(error || send.error) && (
            <p role="alert" className="text-sm text-loss">
              {error || send.error.details?.[0]?.message || send.error.message}
            </p>
          )}
          <Button type="submit" loading={send.isPending}>
            Send for review
          </Button>
        </form>
      )}
    </div>
  );
}
