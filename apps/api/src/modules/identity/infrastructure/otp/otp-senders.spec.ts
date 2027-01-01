import { ResendEmailSender } from './resend-email.sender.js';
import { WhatsAppCloudApiSender } from './whatsapp-cloud-api.sender.js';

function fakeFetch(status = 200) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response('{"error":"x"}', { status }));
}

describe('WhatsAppCloudApiSender', () => {
  const config = {
    accessToken: 'token-123',
    phoneNumberId: '1098765',
    templateName: 'lernova_otp',
    graphVersion: 'v23.0',
  };

  it('sends the authentication template with the code in the body and the copy-code button', async () => {
    const fetchFn = fakeFetch();
    await new WhatsAppCloudApiSender(config, fetchFn).send({
      channel: 'WHATSAPP',
      destination: '+201012345678',
      code: '042137',
      locale: 'ar',
    });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v23.0/1098765/messages');
    expect((init!.headers as Record<string, string>)['Authorization']).toBe('Bearer token-123');
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({
      messaging_product: 'whatsapp',
      to: '201012345678',
      type: 'template',
      template: { name: 'lernova_otp', language: { code: 'ar' } },
    });
    expect(body.template.components[0].parameters[0].text).toBe('042137');
    expect(body.template.components[1]).toMatchObject({
      type: 'button',
      sub_type: 'url',
      index: '0',
    });
  });

  it('fails loudly when Meta rejects the message', async () => {
    const sender = new WhatsAppCloudApiSender(config, fakeFetch(401));
    await expect(
      sender.send({ channel: 'WHATSAPP', destination: '+201012345678', code: '1', locale: 'en' }),
    ).rejects.toThrow(/401/);
  });
});

describe('ResendEmailSender', () => {
  it('sends a localized plain-text email', async () => {
    const fetchFn = fakeFetch();
    await new ResendEmailSender(
      { apiKey: 're_x', from: 'Lernova <no-reply@lernova.app>' },
      fetchFn,
    ).send({
      channel: 'EMAIL',
      destination: 'sara@example.com',
      code: '123456',
      locale: 'en',
    });
    const body = JSON.parse(fetchFn.mock.calls[0][1]!.body as string);
    expect(body).toMatchObject({
      to: ['sara@example.com'],
      subject: '123456 is your Lernova verification code',
    });
  });

  it("names the teacher's platform the code was asked on", async () => {
    const fetchFn = fakeFetch();
    await new ResendEmailSender(
      { apiKey: 're_x', from: 'Lernova <no-reply@lernova.app>' },
      fetchFn,
    ).send({
      channel: 'EMAIL',
      destination: 'sara@example.com',
      code: '123456',
      locale: 'ar',
      brand: 'أكاديمية هاني',
    });
    const body = JSON.parse(fetchFn.mock.calls[0][1]!.body as string);
    expect(body.subject).toBe('123456 هو كود الدخول لمنصة أكاديمية هاني');
  });
});
