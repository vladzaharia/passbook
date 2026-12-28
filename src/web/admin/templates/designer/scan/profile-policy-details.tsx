import type { ProfileSharingPolicy } from '@/shared/contracts/profile-sharing.ts';
import { CheckboxField, FormField, Input } from '../../../../ui/index.ts';

type Output = ProfileSharingPolicy['outputs'][number];
export const fields = [
  ['full_name', 'Full name'],
  ['portrait', 'Photo'],
  ['city', 'City'],
  ['address', 'Address'],
  ['age_range', 'Age range'],
  ['age_threshold', 'Minimum age'],
  ['age', 'Exact age'],
  ['birth_date', 'Date of birth'],
] as const;

export function PolicyDetails({
  outputs,
  setOutputs,
  card,
  age,
  setAge,
  necessity,
  setNecessity,
}: {
  outputs: Output[];
  setOutputs: (value: Output[]) => void;
  card: boolean;
  age: string;
  setAge: (value: string) => void;
  necessity: string;
  setNecessity: (value: string) => void;
}) {
  const ageFields = ['age_range', 'age_threshold', 'age', 'birth_date'];
  return (
    <>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Details</legend>
        {fields.map(([value, label]) => (
          <CheckboxField
            key={value}
            label={label}
            checked={outputs.includes(value)}
            disabled={
              !outputs.includes(value) &&
              ((card && !['full_name', 'city', 'age_range'].includes(value)) ||
                (value === 'birth_date' ? outputs.length > 0 : outputs.includes('birth_date')) ||
                (value === 'city' && outputs.includes('address')) ||
                (value === 'address' && outputs.includes('city')) ||
                (ageFields.includes(value) && outputs.some((item) => ageFields.includes(item))))
            }
            onCheckedChange={(checked) =>
              setOutputs(checked ? [...outputs, value] : outputs.filter((item) => item !== value))
            }
          />
        ))}
      </fieldset>
      {outputs.includes('birth_date') ? (
        <FormField label="Date of birth necessity">
          {(props) => (
            <Input
              {...props}
              required
              maxLength={240}
              value={necessity}
              onChange={(event) => setNecessity(event.target.value)}
            />
          )}
        </FormField>
      ) : null}
      {outputs.includes('age_threshold') ? (
        <FormField label="Minimum age in years">
          {(props) => (
            <Input
              {...props}
              required
              type="number"
              min={0}
              max={120}
              value={age}
              onChange={(event) => setAge(event.target.value)}
            />
          )}
        </FormField>
      ) : null}
    </>
  );
}
