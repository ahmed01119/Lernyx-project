export interface WhatsAppAccount {
  accessToken: string;
  phoneNumberId: string;
  graphVersion: string;
}

export interface WhatsAppTemplateMessage {
  /** E.164 phone. */
  to: string;
  /** Name of a template Meta approved, in Arabic and English. */
  template: string;
  locale: 'ar' | 'en';
  /** The body's parameters, in order. */
  body: string[];
  /** Completes the address of the template's one button. */
  button: string;
}

/** Sends one template message with Meta's WhatsApp Cloud API (D21); throws when Meta refuses it. */
export async function sendWhatsAppTemplate(
  account: WhatsAppAccount,
  message: WhatsAppTemplateMessage,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const text = (value: string) => ({ type: 'text', text: value });
  const url = `https://graph.facebook.com/${account.graphVersion}/${account.phoneNumberId}/messages`;
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${account.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      // Cloud API expects the number without "+".
      to: message.to.replace(/^\+/, ''),
      type: 'template',
      template: {
        name: message.template,
        language: { code: message.locale },
        components: [
          { type: 'body', parameters: message.body.map(text) },
          { type: 'button', sub_type: 'url', index: '0', parameters: [text(message.button)] },
        ],
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    // Meta's error body names the problem (expired token, template not approved, …).
    throw new Error(`WhatsApp Cloud API ${response.status}: ${await response.text()}`);
  }
}
