import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import { DataTable, PageHeader, Panel, ReasonConfirm, when } from '../../components/admin/ui.jsx';

const TYPE = {
  national_id: 'National ID',
  passport: 'Passport',
  drivers_licence: "Driver's licence",
  voters_card: "Voter's card",
};

function Submission({ id, onClose }) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  // Opening a submission shows personal documents, and is written to the audit log.
  const { data, error } = useQuery({
    queryKey: ['admin', 'kyc', id],
    queryFn: () => get(`/admin/kyc/${id}`).then((d) => d.submission),
    staleTime: 0,
    gcTime: 0,
  });
  const approve = useMutation({
    mutationFn: () => post(`/admin/kyc/${id}/review`, { approve: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'kyc'] });
      onClose();
    },
  });
  if (error) return <p className="text-loss">{error.message}</p>;
  if (!data) return <p className="text-ink-400">Opening…</p>;
  return (
    <Panel title={`${data.user.name} · ${TYPE[data.idType]}`}>
      <p className="mb-3 text-sm text-ink-400">
        {data.user.email} · {data.user.country} · sent {when(data.createdAt)}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {data.files.map((f) =>
          f.mime === 'application/pdf' ? (
            <a
              key={f.id}
              href={f.dataUrl}
              download={f.name}
              className="rounded-lg border border-navy-700 p-4 text-sm text-gold-400 underline"
            >
              Download {f.name}
            </a>
          ) : (
            <img
              key={f.id}
              src={f.dataUrl}
              alt={f.name}
              className="max-h-96 w-full rounded-lg border border-navy-700 object-contain"
            />
          ),
        )}
      </div>
      {data.status === 'pending' && (
        <div className="mt-4 space-y-3">
          {rejecting ? (
            <ReasonConfirm
              prompt="Reject these documents. The customer sees your reason."
              label="Reject"
              action={(reason) => post(`/admin/kyc/${id}/review`, { approve: false, reason })}
              onDone={() => {
                qc.invalidateQueries({ queryKey: ['admin', 'kyc'] });
                onClose();
              }}
              onCancel={() => setRejecting(false)}
            />
          ) : (
            <div className="flex gap-2">
              <Button loading={approve.isPending} onClick={() => approve.mutate()}>
                Approve
              </Button>
              <Button variant="danger" onClick={() => setRejecting(true)}>
                Reject
              </Button>
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            </div>
          )}
          {approve.error && (
            <p role="alert" className="text-loss">
              {approve.error.message}
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}

export default function Review() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending');
  const [open, setOpen] = useState(null);
  useSocketEvent('kyc:new', () => qc.invalidateQueries({ queryKey: ['admin', 'kyc'] }));
  const { data } = useQuery({
    queryKey: ['admin', 'kyc', status],
    queryFn: () => get(`/admin/kyc?status=${status}`),
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title="Identity review"
        hint="Opening a submission shows personal documents and is recorded in the audit log."
      >
        {['pending', 'approved', 'rejected'].map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? 'primary' : 'secondary'}
            onClick={() => setStatus(s)}
          >
            {s}
          </Button>
        ))}
      </PageHeader>
      {open && <Submission id={open} onClose={() => setOpen(null)} />}
      <DataTable
        rows={data?.submissions}
        onRow={(s) => setOpen(s.id)}
        empty={`Nothing ${status}.`}
        columns={[
          {
            key: 'user',
            label: 'Customer',
            render: (s) => (
              <span>
                {s.user.name}
                <span className="block text-xs text-ink-400">{s.user.email}</span>
              </span>
            ),
          },
          { key: 'idType', label: 'Document', render: (s) => TYPE[s.idType] },
          { key: 'files', label: 'Files', align: 'right' },
          { key: 'createdAt', label: 'Sent', render: (s) => when(s.createdAt) },
          { key: 'reason', label: 'Note' },
        ]}
      />
    </div>
  );
}
