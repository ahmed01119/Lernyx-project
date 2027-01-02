# WhatsApp OTP Setup (Meta WhatsApp Cloud API)

Lernova sends verification codes as WhatsApp **authentication template** messages through Meta's
Cloud API directly (no reseller), D21. Until this is set up, codes are printed in the API terminal
(`OTP_WHATSAPP_MODE=console`).

## Part 1: try it today with Meta's free test number

1. **Meta Business Portfolio.** At <https://business.facebook.com>, create a portfolio named
   **Lernova**. Set the business **country to Egypt**: Meta charges a much higher
   "authentication-international" rate when the business is registered outside the recipient's
   country.
2. **Developer app.** At <https://developers.facebook.com/apps>, choose *Create app* → use case
   *Connect with customers through WhatsApp* (type **Business**) → select the Lernova portfolio.
3. **WhatsApp → API Setup.** Meta gives you:
   - a **test phone number** and its **Phone number ID**;
   - a **temporary access token** (valid 24 hours);
   - a *To* list: add your own WhatsApp number and confirm it with the code Meta sends. The test
     number can only message numbers on this list (up to 5).
4. **Create the template.** In WhatsApp Manager → *Message templates* → *Create template*:
   - Category: **Authentication**. Type: **Copy code**.
   - Name: `lernova_otp`.
   - Languages: add **Arabic** (`ar`) and **English** (`en`). Choose plain "English", not
     "English (US)": the API sends the user's language code as `ar` or `en`.
   - Turn on *Add security recommendation*, and set the expiry to **5 minutes**.
   - Submit. Authentication templates are usually approved within minutes.
5. **Point your local API at Meta.** In your local `.env` (never in chat, never committed):

   ```env
   OTP_WHATSAPP_MODE=cloud_api
   WHATSAPP_ACCESS_TOKEN=<temporary token>
   WHATSAPP_PHONE_NUMBER_ID=<phone number ID>
   WHATSAPP_OTP_TEMPLATE=lernova_otp
   ```

   Restart `pnpm dev:api` and register with the number you added to the *To* list. The code
   arrives on WhatsApp with a "Copy code" button.

If sending fails, the API answers `502 AUTH_OTP_DELIVERY_FAILED` and logs Meta's reason (for
example an expired token, or a template not approved yet) in the API terminal.

## Part 2: production (before the pilot)

1. **Business verification.** In Business Settings → *Security Center*, verify the business. Use
   the commercial register / tax card documents. This lifts the messaging limits.
2. **Real phone number.** Add a number that is **not** registered on the WhatsApp or WhatsApp
   Business app (or delete that account first). Set the display name **Lernova** and wait for its
   approval.
3. **Permanent token.** Business Settings → *Users* → *System users* → add an admin system user →
   assign the app and the WhatsApp account → *Generate token* with `whatsapp_business_messaging`
   and `whatsapp_business_management`. This token does not expire. Store it only in the
   production secret store.
4. **Payment method.** WhatsApp Manager → *Payment settings*: add a card. Authentication messages
   are paid per delivered message. Egypt's rate was about **US$0.0036 per message + 14 % VAT** in
   2026; check Meta's current rate card.
5. **Production variables:** `OTP_WHATSAPP_MODE=cloud_api`, the permanent token and the real
   number's Phone number ID. The API refuses to start in production with console delivery.

## Part 3: the parents' weekly summary (M6.3)

1. In WhatsApp Manager → *Message templates* → *Create template*: category **Utility**, name
   `lernova_week`, languages **Arabic** (`ar`) and **English** (`en`).
2. Body. Keep the seven values in this order (the seventh, center sessions, came with M5.6c):

   ```text
   ملخص أسبوع {{1}}، {{2}}.
   دقائق المشاهدة: {{3}}
   دروس أنهاها: {{4}}
   ما سلّمه ودرجاته: {{5}}
   لم يُسلَّم: {{6}}
   حصص المركز: {{7}}
   لإيقاف هذه الرسائل افتح صفحة «أبنائي» في ليرنُفا.
   ```

   ```text
   {{1}}'s week, {{2}}.
   Minutes watched: {{3}}
   Lessons finished: {{4}}
   Handed in, with marks: {{5}}
   Missed: {{6}}
   Center sessions: {{7}}
   To stop these messages, open "My children" on Lernova.
   ```

3. One button, *Visit website*, type **Dynamic**: `https://<domain>/family/{{1}}`. Text: «عرض الملخص» /
   "View the week".
4. Once Meta approves both languages, set `WHATSAPP_WEEK_TEMPLATE=lernova_week` for the API and the
   worker, and add the feature to the landing page. Until then parents are not offered it.

Utility messages are paid like codes: one per child and week for each parent who turned them on.
Check Meta's rate card for the price.

## Cost control already built in

- A code is sent only at sign-up, on a new device, and for a password reset. Signing in again on a
  known device costs nothing (W1).
- At most 5 codes per number and 20 per IP address per day, plus a 60-second resend cooldown (D63).
- A 5th device is refused **before** a code is sent.
