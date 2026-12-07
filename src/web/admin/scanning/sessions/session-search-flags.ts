import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';

/** Clears ?addDevice once read; ?pair stays while its sheet is open so a step-up redirect returns to it. */
export function useDropSearchFlags(addDevice: boolean, pair: boolean, dialog: string | undefined) {
  const navigate = useNavigate();
  useEffect(() => {
    const dropPair = pair && dialog !== 'pair';
    if (addDevice || dropPair)
      void navigate({
        to: '.',
        search: (prev) => ({
          ...prev,
          addDevice: undefined,
          ...(dropPair ? { pair: undefined } : {}),
        }),
        replace: true,
      });
  }, [addDevice, pair, dialog, navigate]);
}
