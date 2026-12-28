import { useEffect, useRef, useState } from 'react';
import {
  type CardOnlyNotice,
  type CardOutput,
  type CardValues,
  CardValuesSchema,
} from '../../../shared/contracts/scan-card-only.ts';
import { formatFullIn } from '../../lib/format.ts';
import { localZone } from '../../lib/timezones.ts';
import { Button, CheckboxField, Select } from '../../ui/index.ts';
import './card-only.css';

const fields: Record<CardOutput, string> = {
  full_name: 'Name',
  age_range: 'Age band',
  city: 'City',
};
const bands: Record<string, string> = {
  under_18: 'Under 18',
  '18_24': '18–24',
  '25_34': '25–34',
  '35_44': '35–44',
  '45_54': '45–54',
  '55_64': '55–64',
  '65_plus': '65+',
};
export function cardDisplay(value: string) {
  return bands[value] ?? value;
}

interface Props {
  notice: CardOnlyNotice;
  onSave: (values: CardValues) => Promise<void>;
  onCancel: () => void;
}

export function CardOnlyForm({ notice, onSave, onCancel }: Props) {
  return <Entry key={notice.presentation} notice={notice} onSave={onSave} onCancel={onCancel} />;
}

function Entry({ notice, onSave, onCancel }: Props) {
  const [values, setValues] = useState<CardValues>({});
  const [volunteered, setVolunteered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = useRef(onCancel);
  close.current = onCancel;
  const until = notice.reviewUntil ?? notice.expiresAt;
  useEffect(() => {
    const clear = () => {
      setValues({});
      setVolunteered(false);
      close.current();
    };
    const hide = () => {
      if (document.hidden) clear();
    };
    const timer = setTimeout(clear, Math.max(0, until - Date.now()));
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', clear);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', clear);
    };
  }, [until]);
  const ready = volunteered && notice.outputs.every((field) => values[field]) && !notice.existing;
  async function submit() {
    if (!ready || busy || Date.now() >= until) return;
    setBusy(true);
    try {
      await onSave(values);
    } catch {
      setValues({});
      setVolunteered(false);
      setFailed(true);
    }
  }
  return (
    <section className="card-only" aria-label="Card only">
      <h3>Card only · Test</h3>
      <dl>
        <div>
          <dt>Recipient</dt>
          <dd>{notice.recipient}</dd>
        </div>
        <div>
          <dt>Use</dt>
          <dd>Day pass eligibility</dd>
        </div>
        <div>
          <dt>Expires</dt>
          <dd>{formatFullIn(notice.expiresAt, localZone())}</dd>
        </div>
      </dl>
      {notice.outputs.map((field) => (
        <Select
          key={field}
          label={fields[field]}
          value={values[field] ?? ''}
          disabled={busy}
          options={CardValuesSchema.shape[field]
            .unwrap()
            .options.map((value) => ({ value, label: cardDisplay(value) }))}
          onValueChange={(value) => setValues({ ...values, [field]: value })}
        />
      ))}
      <CheckboxField
        label="Customer volunteered these details"
        checked={volunteered}
        disabled={busy}
        onCheckedChange={(checked) => setVolunteered(checked === true)}
      />
      {failed ? <p role="alert">Check the card again.</p> : null}
      <div className="card-only-actions">
        <Button disabled={!ready || busy} onClick={() => void submit()}>
          Save for card {notice.hint}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
