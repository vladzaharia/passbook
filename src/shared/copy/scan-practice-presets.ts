import type { TrainingPresetId } from '../contracts/scan-practice.ts';
import type { BriefingId } from '../staff-training/situations.ts';

export interface PresetCopy {
  name: string;
  /** Your call scenario for the Scanner (Riley) and the Desk (Avery). */
  scanner: string;
  desk: string;
  /** When Riley's pass opens, as the Scanner's Not open yet line reads it: agrees with `scanner`. */
  opens: { day: string; time: string };
}

/** Use-type presets (spec §7.1). */
export const PRESET_COPY: Record<TrainingPresetId, PresetCopy> = {
  gym: {
    name: 'Gym and membership',
    scanner: 'Membership starts tomorrow.',
    desk: 'Stepped out to the car. Re-entry allowed.',
    opens: { day: 'tomorrow', time: '6:00 AM' },
  },
  events: {
    name: 'Events and ticketing',
    scanner: 'Doors open at 7. It is 6:50.',
    desk: 'Tonight: no re-entry.',
    opens: { day: 'today', time: '7:00 PM' },
  },
  festivals: {
    name: 'Ticket gates and festivals',
    scanner: 'Day 2 pass on day 1.',
    desk: 'Re-entry until 9 PM.',
    opens: { day: 'tomorrow', time: '10:00 AM' },
  },
  clubs: {
    name: 'Clubs and nightlife',
    scanner: 'Doors at 10. It is 9:55.',
    desk: 'Re-entry before midnight only.',
    opens: { day: 'today', time: '10:00 PM' },
  },
  conferences: {
    name: 'Conferences',
    scanner: 'Day 2 pass on day 1.',
    desk: 'Left the hall for a call.',
    opens: { day: 'tomorrow', time: '8:00 AM' },
  },
  attractions: {
    name: 'Attractions and museums',
    scanner: '2 PM slot. It is 1:40.',
    desk: 'Back from the café. Re-entry allowed.',
    opens: { day: 'today', time: '2:00 PM' },
  },
  building: {
    name: 'Building security and workplace',
    scanner: 'Contractor pass starts tomorrow.',
    desk: 'Badged out at lunch.',
    opens: { day: 'tomorrow', time: '7:00 AM' },
  },
  campus: {
    name: 'Campus',
    scanner: 'Building opens at 7 AM.',
    desk: 'Stepped out for a moment.',
    opens: { day: 'today', time: '7:00 AM' },
  },
  coworking: {
    name: 'Visitors and coworking',
    scanner: 'Visit booked for 3 PM.',
    desk: 'Member back from lunch.',
    opens: { day: 'today', time: '3:00 PM' },
  },
  counter: {
    name: 'Counter, rewards and pickup',
    scanner: 'Pickup opens at noon. It is 11:45.',
    desk: 'Already collected, they say no.',
    opens: { day: 'today', time: '12:00 PM' },
  },
  custom: {
    name: 'Custom',
    scanner: 'Tonight: no early entry.',
    desk: 'Re-entry allowed.',
    opens: { day: 'today', time: '7:00 PM' },
  },
};

/** Briefing questions a preset adds (spec §7.1). */
export const BRIEFING_COPY: Record<BriefingId, string> = {
  too_early: 'Too early.',
  photo_not_them: 'Photo not them.',
  guest_yesterday: 'A guest pass from yesterday.',
  already_in_stepped_out: 'Already in. "I stepped out."',
  voided_paid: 'Voided. "But I paid."',
  screenshot: 'A screenshot.',
  wrong_day: 'A pass for the wrong day.',
  network_down_queue: 'The network is down with a queue.',
  full_queue: 'Full, with a queue.',
  voided_upset: 'Voided, and upset.',
  session_full: 'The session is full.',
  name_no_phone: 'A name, no phone.',
  early_for_slot: 'Early for the slot.',
  family_bigger: 'A family bigger than the pass.',
  full: 'Full.',
  visitor_no_host: 'A visitor without a host.',
  fire_alarm: 'The fire alarm goes.',
  guest_ended: 'A guest pass that ended.',
  tag_wont_read: "The tag won't read.",
  visitor_early: 'A visitor, early.',
  guest_no_member: 'A guest without the member.',
  no_visits_left: 'No visits left.',
  not_enough_balance: 'Not enough balance.',
  someone_else_collecting: 'Someone else is collecting.',
  card_full: 'The card is full.',
  already_in: 'Already in.',
  voided: 'Voided.',
  grey: 'Grey.',
};
