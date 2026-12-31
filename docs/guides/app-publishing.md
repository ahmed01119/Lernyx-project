# Publishing the phone app (M11.6)

What each store asks, and where our answer is. Requirements were read on 2026-12-31; look at the linked pages again on the day.

## Before anything is sent

- [ ] The server is live on its domain, over HTTPS, and the app points to it.
- [ ] `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `SUPPORT_EMAIL` are set on the web server, so `/privacy` and `/terms` are there (requirements 10.85). Somebody read both pages against what the platform does today.
- [ ] The worker runs on the server: it does the deleting by age that the policy promises.
- [ ] Somebody reads what comes to `SUPPORT_EMAIL`.
- [ ] The app was tried on a real Android phone (requirements 10.84) and a real iPhone (`iphone-build.md`).
- [ ] The reviewers' accounts are ready (below).
- [ ] The app's id, `app.lernova.mobile`: it can never change after the first publishing.

## The reviewers' accounts

1. In a workspace of Lernova's own, a made-up course with a lesson, a book, an exam and an assignment.
2. Sign up a student and a parent with addresses of ours, enter the codes sent to them, give the student the course, and link the parent.
3. On the server, `REVIEW_ACCOUNTS` is both addresses and `REVIEW_CODE` six digits that are not easy to guess. Restart the API.
4. Give the store the addresses, the password, and the code under "other instructions": "When the app asks for a code, enter this one. Nothing is sent."
5. An account takes 4 devices, for reviewers too. Before each review, and if a reviewer says there is no room, remove the old ones. There is no page for that yet, only the API: `DELETE /workspace/students/:studentId/devices/:deviceId`.
6. **When the review ends, empty both settings and restart.** Fill them again for the next one, with another code.

## The version

Written once, in `apps/mobile/package.json`. 1.2.3 is build 10203 on both phones, and **every file sent to a store needs a higher one**, also when the last was refused.

## Google Play

**The key.** Google signs what phones install; we sign what we send to Google with an "upload key". Make it once, and keep it and its password in a password manager, never in git:

```bash
keytool -genkeypair -keystore lernova-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

If it is lost, Play Console can replace it ([app signing](https://developer.android.com/studio/publish/app-signing)).

**The file:**

```bash
APP_API_ORIGIN=https://<domain> SUPPORT_EMAIL=<address> \
OPERATOR_NAME='<name>' OPERATOR_ADDRESS='<address>' \
ANDROID_KEYSTORE=<full path to lernova-upload.jks> ANDROID_KEYSTORE_PASSWORD=<password> \
pnpm --filter mobile release:android
```

It writes `apps/mobile/release/lernova-<version>.aab`. Without `google-services.json` it has no notifications (`phone-notifications-setup.md`).

**The steps in Play Console**

1. Open the account. A **personal** one must first run a closed test with [12 people for 14 days in a row](https://support.google.com/googleplay/android-developer/answer/14151465); the rule is written for personal accounts, so one in a company's name is better.
2. Create the app, then "Internal testing", and send the file there first.
3. Fill in "App content": the answers are below.
4. Fill in the listing, send for review, and publish to a part of the people first.

**Data safety.** The answers follow from what the app sends today; look again when a feature is added.

| Question                                    | Answer                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Is data collected?                          | Yes                                                                                                                                                          |
| Is it encrypted on the way?                 | Yes                                                                                                                                                          |
| Can people ask for deletion?                | Yes, in the app (My account) and at `https://<domain>/delete-account`                                                                                        |
| Name, email, phone number                   | Collected, for the account. Email or phone is needed, not both                                                                                               |
| Photos and files                            | Collected when the student sends them: hand-ins, questions. Optional                                                                                         |
| Voice                                       | In a live class when the student opens the microphone; kept only if the teacher records the class. Optional                                                  |
| Messages in the app                         | Collected: questions, complaints and their replies                                                                                                           |
| What is done in the app                     | Collected: lessons watched, pages read, marks                                                                                                                |
| Device or other ids                         | Collected: an id of our own for the device limit, and Firebase's installation id for notifications                                                           |
| Crash logs                                  | Collected if Sentry is on, without personal data                                                                                                             |
| Location, contacts, advertising id, payment | Not collected in the app                                                                                                                                     |
| Shared with others?                         | Read Google's definition on the day: companies that work for us (LiveKit, Firebase, WhatsApp, Resend, hosting) are normally not "sharing"; the student's teacher or center sees their work |

**Other answers.** Ads: none. App access: restricted, with the reviewers' account. Target ages: requirements 10.85, rule 6. Category: Education.

## The App Store

Needs the paid Apple Developer Program and a Mac with Xcode 27 (`iphone-build.md`).

1. Create the app in App Store Connect with the same id.
2. On the Mac: `APP_ENV=production APP_API_ORIGIN=https://<domain> SUPPORT_EMAIL=<address> OPERATOR_NAME='<name>' OPERATOR_ADDRESS='<address>' pnpm --filter mobile sync`, then in Xcode: Product > Archive > Distribute.
3. Try it through TestFlight first.
4. "App Privacy" takes the same answers as Data safety above; "Tracking" is no. The privacy policy's address, `https://<domain>/privacy`, is a field of its own, at Google too.
5. In the notes to the reviewer: the account; that courses are opened by the student's own teacher or center; and that nothing is sold in the app or linked to. **Apple may still refuse it** (requirements 10.80).

Not in "Made for Kids": that category allows no links out of the app and [no data to other companies](https://developer.apple.com/app-store/review/guidelines/).

## The listing

Pictures: `docs/store/google-icon-512.png` and `google-feature-1024x500.png` (Google); Apple takes its icon from the app. Screenshots are still to be made, from the finished app with a made-up course and never a real student: for Google 4 or more at 1080 px wide or more, the long side at most 2.3 times the short one; for Apple [1206x2622, and 2064x2752 for the iPad](https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/). Pages with lessons, books, exams and classes are black in Android's own screenshots (10.84).

**Name** (30 at most)

- Arabic: `ليرنُفا - Lernova`
- English: `Lernova`

**Short description** (80 at most; also Apple's promotional text)

- Arabic: `دروسك وامتحاناتك وحصصك المباشرة مع مدرسك في مكان واحد.`
- English: `Your lessons, exams and live classes with your teacher, in one place.`

**Full description, Arabic**

> ليرنُفا تطبيق الطالب وولي الأمر لمتابعة الدراسة مع المدرس أو السنتر.
>
> للطالب:
>
> - شاهد دروسك واقرأ مذكراتك، وأكمل من حيث توقفت.
> - حل الامتحانات والواجبات، وصوّر حلك وأرسله، وتابع درجاتك.
> - ادخل الحصص المباشرة، وارفع يدك لتتكلم مع المدرس.
> - اسأل مدرسك عن أي درس، ويصلك الرد في التطبيق.
>
> لولي الأمر:
>
> - تابع حضور أبنائك ودروسهم ودرجاتهم، مع ملخص كل أسبوع.
>
> يظهر في التطبيق ما فتحه لك مدرسك أو السنتر الذي تدرس فيه.

**Full description, English**

> Lernova is where students and parents follow their studies with a teacher or a center.
>
> For students:
>
> - Watch lessons and read your books, and go on from where you stopped.
> - Take exams and assignments, send a photo of your solution, and follow your marks.
> - Join live classes, and raise your hand to speak with the teacher.
> - Ask your teacher about any lesson, and get the answer in the app.
>
> For parents:
>
> - Follow your children's lessons and marks, with a summary every week.
>
> The app shows what your teacher or center has opened for you.
