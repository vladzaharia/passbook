import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanningSessions.saveTrainingSetup('0193a1b2-7c00-7000-8000-0000000000e1', {
  setup: {
    roles: [
      'scanner',
      'desk',
    ],
    preset: 'gym',
    modulesOn: [
      'ins_outs',
      'offline',
    ],
    modulesOff: [
      'capacity',
    ],
    houseRules: [
      'Wristbands on every guest',
      'Kids under 12 climb with an adult',
    ],
    contacts: [
      'Front desk: ext 21',
      'Manager on duty: ext 40',
    ],
    replacedRows: {
      scanner: [
        'no_phone',
      ],
      desk: [
        'no_phone',
      ],
    },
    requirePractice: 'offer',
  },
  controls: {
    pieces: [
      'door_guide',
      'pocket_cards',
    ],
    stations: {
      door: 2,
      desk: 1,
    },
    cards: {
      scanner: 5,
      desk: 2,
    },
    paper: 'letter',
    cardStock: 'badge_insert',
    cover: 'panel',
    size: 'standard',
    motif: 'template_art',
  },
  printed: true,
});
console.log(result);
