// Draws a view again with the captures of a running scope, which live in its io: a few times a second are enough to read.
import { useEffect, useState } from 'react';

const LOOK_MS = 300;
export function useLook(run: boolean) {
  const [, look] = useState(0);
  useEffect(() => {
    if (!run) return;
    const id = setInterval(() => look((n) => n + 1), LOOK_MS);
    return () => clearInterval(id);
  }, [run]);
}
