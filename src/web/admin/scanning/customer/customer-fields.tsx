import { ModulesFields, VerdictFields } from './customer-editors.tsx';
import { ScreenFields } from './customer-editors-screen.tsx';
import { RoutesFields, TimingFields, WordsFields } from './customer-editors-text.tsx';

interface CustomerFieldsProps {
  field: string;
  value: unknown;
  parent: unknown;
  inherited: boolean;
  session: boolean;
  /** The verdict style now in force, which the words follow. */
  style: string;
  /** Whether the screen shows Buddy, which the Buddy switch reads. */
  buddy: boolean;
  timeZone: string;
  onChange: (value: unknown) => void;
  onInvalid: (invalid: boolean) => void;
}

/** The fields of one customer group, by key. */
export function CustomerFields({
  field,
  value,
  parent,
  inherited,
  session,
  style,
  buddy,
  timeZone,
  onChange,
  onInvalid,
}: CustomerFieldsProps) {
  switch (field) {
    case 'modules':
      return <ModulesFields value={value} onChange={onChange} />;
    case 'verdict':
      return (
        <VerdictFields value={value} onChange={onChange} parent={parent} inherited={inherited} />
      );
    case 'words':
      return (
        <WordsFields
          value={value}
          onChange={onChange}
          session={session}
          parent={parent}
          style={style}
        />
      );
    case 'routes':
      return <RoutesFields value={value} onChange={onChange} />;
    case 'timing':
      return <TimingFields value={value} onChange={onChange} />;
    default:
      return (
        <ScreenFields
          field={field}
          value={value}
          buddy={buddy}
          onChange={onChange}
          timeZone={timeZone}
          onInvalid={onInvalid}
        />
      );
  }
}
