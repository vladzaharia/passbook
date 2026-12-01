import {
  type FocusEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

/**
 * An uncommitted text field: commits on blur, on Enter and when it unmounts (a step change that
 * Enter or Next causes drops the field before it blurs). `commit` returns false to refuse the
 * value, which resets the field. `nonce` goes in the field's `key`.
 */
export function useCommit(commit: (value: string) => boolean | undefined) {
  const draft = useRef<string | null>(null);
  const latest = useRef(commit);
  latest.current = commit;
  const [nonce, setNonce] = useState(0);
  const flush = useCallback(() => {
    const value = draft.current;
    if (value === null) return;
    draft.current = null;
    if (latest.current(value) === false) setNonce((n) => n + 1);
  }, []);
  useEffect(() => flush, [flush]);
  return {
    nonce,
    props: {
      onChange: (e: { target: { value: string } }) => {
        draft.current = e.target.value;
      },
      onBlur: (_: FocusEvent) => flush(),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) flush();
      },
    },
  };
}
