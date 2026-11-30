import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { Sheet, SheetContent } from '../../ui/sheet.tsx';
import { LookupBody, type LookupBodyProps } from './lookup-body.tsx';
import { type FindMeProps, LookupFindMe } from './lookup-find-me.tsx';

/** `staff` is Look up; `find-me` is the public entry: one native field, no people list. */
export type LookupSheetProps =
  | (LookupBodyProps & { mode?: 'staff'; onClose: () => void })
  | (Pick<LookupBodyProps, 'open'> & FindMeProps & { mode: 'find-me'; onClose: () => void });

/** The one lookup: a bottom sheet under 640 px, a right panel from there up. */
export function LookupSheet(props: LookupSheetProps) {
  const phone = useMediaQuery(PHONE);
  const L = SCAN_COPY.lookup;
  const { onClose } = props;
  return (
    <Sheet open={props.open} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        title={props.mode === 'find-me' ? L.findMeTitle : L.sheetTitle}
        className="scan-lookup-sheet"
        // Look up focuses its field itself; Find me's field takes focus on mount.
        onOpenAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (document.querySelector('[data-lookup-editing="true"]')) event.preventDefault();
        }}
      >
        {props.mode === 'find-me' ? (
          <LookupFindMe
            onFindMe={props.onFindMe}
            {...(props.busy === undefined ? {} : { busy: props.busy })}
            {...(props.fieldRef ? { fieldRef: props.fieldRef } : {})}
          />
        ) : (
          <LookupBody {...omitMode(props)} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function omitMode({
  mode: _mode,
  onClose: _close,
  ...body
}: LookupBodyProps & {
  mode?: 'staff';
  onClose: () => void;
}): LookupBodyProps {
  return body;
}
