import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { spring, useMovingRows } from '../../src/lib/movingRows';

const LOOK = {
  enter: { opacity: 0, transform: 'translateY(6px)' },
  exit: { opacity: 0, transform: 'scale(0.96)' },
  timing: spring(420, 14),
};

function List() {
  const [rows, setRows] = useState(['a', 'b', 'c']);
  const ref = useMovingRows<HTMLDivElement>(LOOK);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {rows.map((row) => (
        <button key={row} data-row="" style={{ display: 'block', height: 40 }}>
          {row}
        </button>
      ))}
      <input aria-label="rows" onInput={(e) => setRows(e.currentTarget.value.split(' '))} />
    </div>
  );
}

const box = document.getElementById('root');
if (box) flushSync(() => createRoot(box).render(<List />));
