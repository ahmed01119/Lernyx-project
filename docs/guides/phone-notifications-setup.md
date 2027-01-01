# Notifications on the phone: setup

The app and the server are ready (M11.3, requirements 10.83). What is missing is a Firebase project, which is free. Until it is set up the app works as before and does not offer notifications.

## 1. The Firebase project

1. Open <https://console.firebase.google.com> with a Google account that belongs to Lernova, not to one person.
2. Add a project named `Lernova`. Google Analytics is not needed: leave it off.
3. **Android:** add an Android app with the package name `app.lernova.mobile`. Download `google-services.json` and put it in `apps/mobile/android/app/`.
4. **iPhone** (with M11.5, on the Mac): add an Apple app with the bundle id `app.lernova.mobile`. Put `GoogleService-Info.plist` in `apps/mobile/ios/App/App/` and add it to the `App` target in Xcode; the file in the folder alone is not enough.
5. iPhone only: in the Apple developer account make a key for Apple Push Notifications (`.p8`), and upload it in Firebase under Project settings → Cloud Messaging. For the store build, `aps-environment` in `App.entitlements` is set to `production` by Xcode's signing.

The two files name the project and are inside every installed app, so they are not secret and can be committed.

## 2. The server

1. In Firebase: Project settings → Service accounts → Generate new private key. **This file is a secret:** never in chat, never in a commit.
2. Turn it into one line: `base64 -w0 file.json`, or in PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes('file.json'))`.
3. In the server's `.env` (or `.env` on this computer):

```
PUSH_MODE=firebase
FIREBASE_SERVICE_ACCOUNT=<the line>
```

4. Restart the API and the worker. The worker is what sends.

`PUSH_MODE=console` prints them in the worker's log instead, for development.

## 3. Trying it

1. `pnpm --filter mobile sync`, then build and install the app. The command says which phone has no Firebase file.
2. Sign in as a student and allow notifications. The account page shows «إشعارات الهاتف».
3. Close the app, and mark a hand-in of theirs from the website. It comes within about 10 seconds, with the teacher's name only.
4. Press it: the app opens on the hand-in.

If nothing comes, look in the worker's log. `Firebase refused a notification` with `SENDER_ID_MISMATCH` means that the app and the server use two different projects; `THIRD_PARTY_AUTH_ERROR` means Apple's key is missing or wrong in Firebase.
