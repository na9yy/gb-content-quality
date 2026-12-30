'use client';
import { useState } from 'react';
import s from './DeletableRow.module.css';

// Wraps a list row with a delete button. First click asks, second click deletes.
export default function DeletableRow({ label, onDelete, children }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  async function click() {
    if (!ask) return setAsk(true);
    setBusy(true);
    await onDelete();
    setBusy(false); setAsk(false);
  }
  return (
    <div className={`${s.row} ${ask ? s.asking : ''}`} onMouseLeave={() => !busy && setAsk(false)}>
      {children}
      <button type="button" className={s.del} disabled={busy} onClick={click} onBlur={() => !busy && setAsk(false)}
        aria-label={`${ask ? 'Confirm delete' : 'Delete'} ${label}`} title={ask ? 'Click again to delete for good' : 'Delete'}>
        {busy ? 'Deleting…' : ask ? 'Delete?' : '×'}
      </button>
    </div>
  );
}
