import { FileDown } from 'lucide-react';
import { useState } from 'react';
import type { BackBlock } from '@/passkit/template/paper-extras.ts';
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
  paper,
}: {
  orgId: string | undefined;
  design: string | undefined;
  size: PaperSize;
  look: PrintLook;
  /** The `paper` block: its back blocks go with the sample. */
  paper: Record<string, unknown>;
}) {
  const { printSample, saveBlob } = useDesignerHost();
  const [busy, setBusy] = useState(false);
  if (!printSample || !saveBlob || !orgId) return null;
  return (
    <Button
      variant="outline"
      disabled={!design || busy}
      loading={busy}
      onClick={async () => {
        if (!design) return;
        setBusy(true);
        try {
          const back = (Array.isArray(paper.back) ? paper.back : []) as BackBlock[];
          saveBlob(
            await printSample(orgId, sampleBody(design, size, look, back)),
            'print-sample.pdf',
          );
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
