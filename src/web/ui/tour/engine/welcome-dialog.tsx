import { Buddy } from '../../art/buddy.tsx';
import { Button } from '../../button.tsx';
import { Dialog, DialogContent } from '../../dialog.tsx';

/** The first-run offer of the console tour. Closing it counts as Not now. */
export function WelcomeDialog({ onStart, onLater }: { onStart: () => void; onLater: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onLater())}>
      <DialogContent
        data-tour-own
        size="sm"
        title="Welcome to PassBook"
        crest={<Buddy size="lg" scene="wave" />}
        footer={
          <>
            <Button variant="outline" onClick={onLater}>
              Not now
            </Button>
            <Button onClick={onStart}>Start tour</Button>
          </>
        }
      >
        <p className="m-0 text-sm text-fg">A one-minute tour of the console.</p>
      </DialogContent>
    </Dialog>
  );
}
