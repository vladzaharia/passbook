import { useState } from 'react';
import { ScreenNetworkSchema } from '@/shared/contracts/scan-screen-network.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { Button, FormField, Input, toast } from '@/web/ui/index.ts';
import { useSetScreenNetwork } from './api.ts';

const toList = (text: string) =>
  text
    .split(/[,\s]+/)
    .map((v) => v.trim())
    .filter(Boolean);

/** The ranges a customer or monitor screen may attach from. Empty: any network. */
export function DeviceNetwork({
  sessionId,
  deviceId,
  cidrs,
  canManage,
}: {
  sessionId: string;
  deviceId: string;
  cidrs: string[];
  canManage: boolean;
}) {
  const stored = cidrs.join(', ');
  const [text, setText] = useState(stored);
  const [error, setError] = useState('');
  const save = useSetScreenNetwork(sessionId, deviceId);
  const parsed = ScreenNetworkSchema.safeParse({ cidrs: toList(text) });
  async function submit() {
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Use a range like 203.0.113.0/24.');
      return;
    }
    setError('');
    try {
      await save.mutateAsync(parsed.data.cidrs);
      toast.success('Networks saved');
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  return (
    <section className="grid gap-2 border-t border-border pt-4">
      <FormField label="Allowed networks" error={error || undefined}>
        {(p) => (
          <Input
            {...p}
            value={text}
            placeholder="Any network"
            disabled={!canManage}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </FormField>
      {canManage ? (
        <Button
          variant="outline"
          loading={save.isPending}
          disabled={text.trim() === stored}
          onClick={() => void submit()}
        >
          Save networks
        </Button>
      ) : null}
    </section>
  );
}
