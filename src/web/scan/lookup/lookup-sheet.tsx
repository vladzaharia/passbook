import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { Sheet, SheetContent } from '../../ui/sheet.tsx';
import { LookupBody, type LookupBodyProps } from './lookup-body.tsx';
import { type FindMeProps, LookupFindMe } from './lookup-find-me.tsx';

export type LookupSheetProps = LookupBodyProps &
  Partial<FindMeProps> & {
    /** `staff` is Look up; `find-me` is the public entry: one native field, no people list. */
    mode?: 'staff' | 'find-me';
    onClose: () => void;
  };

/** The one lookup: a bottom sheet under 640 px, a right panel from there up. */
export function LookupSheet({
  onClose,
  mode = 'staff',
  onFindMe,
  busy,
  fieldRef,
  ...props
}: LookupSheetProps) {
  const phone = useMediaQuery(PHONE);
  const findMe = mode === 'find-me';
  return (
    <Sheet open={props.open} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        title={findMe ? 'Find me' : 'Look up'}
        className="scan-lookup-sheet"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (document.querySelector('[data-lookup-editing="true"]')) event.preventDefault();
        }}
      >
        {findMe ? (
          <LookupFindMe
            onFindMe={onFindMe ?? (() => undefined)}
            {...(busy === undefined ? {} : { busy })}
            {...(fieldRef ? { fieldRef } : {})}
          />
        ) : (
          <LookupBody {...props} />
        )}
      </SheetContent>
    </Sheet>
  );
}
