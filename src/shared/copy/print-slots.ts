/** Names of a print design's fixed slots, by slot id first, then by slot type. */
const BY_ID: Record<string, string> = {
  code: 'Code',
  typed: 'Pass code',
  meta: 'Footer',
  credit: 'Footer',
  title: 'Title',
  terms: 'Terms',
  url: 'Website',
  site: 'Website',
  web: 'Website',
  website: 'Website',
  venue: 'Venue',
  date: 'Date',
  time: 'Time',
  holder: 'Holder',
  contact: 'Contact',
  address: 'Address',
  photo: 'Photo',
  logo: 'Logo',
};

const BY_TYPE: Record<string, string> = {
  code: 'Code',
  typed: 'Pass code',
  credit: 'Footer',
  meta: 'Footer',
  photo: 'Photo',
  logo: 'Logo',
  text: 'Text',
  stack: 'Text',
  lines: 'Lines',
  facts: 'Details',
  seat: 'Seat',
  list: 'List',
  grid: 'Grid',
  chips: 'Chips',
  barcode: 'Second code',
  fill: 'Background',
  art: 'Art',
  motif: 'Motif',
  perf: 'Perforation',
  fold: 'Fold',
  rule: 'Rule',
  buddy: 'Buddy',
  gauge: 'Gauge',
  region: 'Blocks',
  back: 'Back',
};

/** Every slot gets a name; an unknown type reads `Slot`, never its raw id. */
export const printSlotLabel = (id: string, type: string): string =>
  BY_ID[id] ?? BY_TYPE[type] ?? 'Slot';
