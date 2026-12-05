import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../platform/env.ts';
import { createEmailBindingMailer } from './mailer.ts';

describe('createEmailBindingMailer', () => {
  it('flattens line breaks and controls in subject and sender name', async () => {
    const sent: { subject: string; from: { name: string } }[] = [];
    const env = {
      EMAIL_FROM: 'passes@example.test',
      EMAIL: {
        send: async (m: (typeof sent)[number]) => {
          sent.push(m);
          return { messageId: 'm1' };
        },
      },
    } as unknown as AppEnv;
    await createEmailBindingMailer(env).send({
      to: 'a@example.test',
      subject: 'Your A\nB pass\r\nBcc: x@y.z\u2028\u202E',
      fromName: 'Acme\r\nBcc: x',
      html: '<p>x</p>',
      text: 'x',
    });
    expect(sent[0]?.subject).toBe('Your A B pass Bcc: x@y.z');
    expect(sent[0]?.from.name).toBe('Acme Bcc: x');
  });

  it('maps the provider suppressed-recipient error to the suppressed outcome', async () => {
    const env = {
      EMAIL_FROM: 'passes@example.test',
      EMAIL: {
        send: async () => {
          throw Object.assign(new Error('suppressed'), { code: 'E_RECIPIENT_SUPPRESSED' });
        },
      },
    } as unknown as AppEnv;
    const mail = { to: 'a@example.test', subject: 's', html: 'x', text: 'x' };
    const events: unknown[] = [];
    (env as unknown as { EVENTS: unknown }).EVENTS = {
      writeDataPoint: (p: unknown) => events.push(p),
    };
    expect(await createEmailBindingMailer(env).send(mail)).toEqual({
      messageId: '',
      suppressed: true,
    });
    expect(events).toHaveLength(1);
  });

  it('rethrows any other provider error', async () => {
    const env = {
      EMAIL_FROM: 'passes@example.test',
      EMAIL: {
        send: async () => {
          throw Object.assign(new Error('down'), { code: 'E_INTERNAL' });
        },
      },
    } as unknown as AppEnv;
    await expect(
      createEmailBindingMailer(env).send({
        to: 'a@example.test',
        subject: 's',
        html: 'x',
        text: 'x',
      }),
    ).rejects.toThrow('down');
  });
});
