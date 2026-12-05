import { ShieldCheck } from 'lucide-react';
import { Button } from '../../../ui/index.ts';
import { Troubleshoot, verifyTrouble } from '../../../ui/webhook-setup/index.ts';
import { useEndpointActions } from './api.ts';

/** Asks the receiver to answer a signed challenge now; held events go out once it does. */
export function VerifyReceiver({ endpointId }: { endpointId: string }) {
  const { verify } = useEndpointActions(endpointId);
  return (
    <div className="flex flex-col gap-3">
      <Button
        variant="outline"
        className="self-start"
        loading={verify.isPending}
        iconStart={<ShieldCheck aria-hidden />}
        onClick={() => verify.mutate()}
      >
        Verify receiver
      </Button>
      {verify.data ? <Troubleshoot trouble={verifyTrouble(verify.data.reason)} /> : null}
    </div>
  );
}
