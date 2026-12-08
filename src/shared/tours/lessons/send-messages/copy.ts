import { QUICK_MESSAGES } from '../../../copy/quick-messages.ts';

const doors = QUICK_MESSAGES[0].label;

/** Words of the send-messages lesson. */
export const COPY = {
  title: 'Send messages',
  area: 'Messages',
  rule: 'We miss you. Your next coffee is on us.',
  send: {
    chapter: 'Send now',
    result: 'Your message went out.',
    newTitle: 'New message',
    newBody: 'Press New message.',
    audienceTitle: 'Audience',
    audienceBody:
      'Under Templates, tick your Corner Coffee card marked practice. A message to any other template does not count.',
    quickTitle: 'A quick message',
    quickBody: `Press ${doors} under Content.`,
    sendTitle: 'Send now',
    sendBody: 'Press Send now.',
    confirmTitle: 'Confirm',
    confirmBody: 'Confirm the send.',
  },
  auto: {
    chapter: 'Automatic message',
    result: 'The message shows under Automatic messages.',
    newTitle: 'New automatic message',
    newBody: 'Press New automatic message.',
    passesTitle: 'Passes',
    passesBody: 'Tick Corner Coffee card and press Next.',
    whenTitle: 'When',
    whenBody:
      'Set 30 days after, counting from Last visit. It sends at Send at, in your organization time zone.',
    messageTitle: 'Message',
    messageBody: 'Press Next and type the message.',
    dueTitle: 'Who is due',
    dueBody: 'Press Next. Check who is due counts who would get it now.',
    saveTitle: 'Save',
    saveBody: 'Create the message.',
  },
  later: {
    chapter: 'A scheduled field change',
    result: 'The scheduled message is cancelled.',
    newTitle: 'New message',
    newBody: 'Press New message.',
    audienceTitle: 'Audience',
    audienceBody: 'Tick only your Corner Coffee card.',
    kindTitle: 'Field change',
    kindBody: 'Set Type to Field change, then pick a field and a new value.',
    whenTitle: 'Schedule',
    whenBody: 'Under When, pick Schedule and set Send at to tomorrow 09:00.',
    scheduleTitle: 'Schedule it',
    scheduleBody: 'Press Schedule and confirm.',
    cancelTitle: 'Cancel',
    cancelBody: 'On its page, press Cancel.',
  },
} as const;
