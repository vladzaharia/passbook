import { FileDown } from 'lucide-react';
import { useState } from 'react';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Button, toast } from '../../../ui/index.ts';
import { useDesignerHost } from './host.tsx';
import type { PrintLook } from './print-look.ts';
import { sampleBody } from './print-sample-body.ts';

/** Downloads a sample print of the chosen design, drawn by the server with the draft's choices. */
export function PrintSampleButton({
  orgId,
  design,
  size,
  look,
}: {
  orgId: string | undefined;
  design: string | undefined;
  size: PaperSize;
  look: PrintLook;
}) {
  const { printSample } = useDesignerHost();
  const [busy, setBusy] = useState(false);
  if (!printSample || !orgId) return null;
  return (
    <Button
      variant="outline"
      disabled={!design || busy}
      loading={busy}
      onClick={async () => {
        if (!design) return;
        setBusy(true);
        try {
          const blob = await printSample(orgId, sampleBody(design, size, look));
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'print-sample.pdf';
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        } catch (error) {
          toast.error(error, COPY.sampleFailed);
        } finally {
          setBusy(false);
        }
      }}
    >
      <FileDown aria-hidden />
      {COPY.samplePdf}
    </Button>
  );
}
