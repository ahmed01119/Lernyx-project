import { WhatsAppWeekSender } from './week.senders.js';

const account = { accessToken: 'token-123', phoneNumberId: '1098765', graphVersion: 'v23.0' };
const message = {
  to: '+201012345678',
  locale: 'ar' as const,
  values: ['1', '2', '3', '4', '5', '6'],
  page: 'child/week/2026-12-19',
};

describe('WhatsAppWeekSender', () => {
  it('fills the template and completes the address of its button', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    await new WhatsAppWeekSender(account, 'lernova_week', fetchFn).send(message);
    const body = JSON.parse(fetchFn.mock.calls[0][1]!.body as string);
    expect(body).toMatchObject({
      to: '201012345678',
      template: { name: 'lernova_week', language: { code: 'ar' } },
    });
    const [text, button] = body.template.components;
    expect(text.parameters.map((p: { text: string }) => p.text)).toEqual(message.values);
    expect(button.parameters[0].text).toBe(message.page);
  });

  it('is not ready, and sends nothing, without a template', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const sender = new WhatsAppWeekSender(account, undefined, fetchFn);
    expect(sender.ready).toBe(false);
    await expect(sender.send(message)).rejects.toThrow(/WHATSAPP_WEEK_TEMPLATE/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
