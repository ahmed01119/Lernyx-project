# Building the iPhone app

The iPhone app is the same pages as Android's (requirements 10.81). Apple lets it be built only on a Mac with Xcode 27.

## Without a Mac: a simulator on GitHub

`.github/workflows/iphone.yml` builds the app on GitHub's Mac, when something of the phone app changes, or by hand from the Actions tab. It is free while the repository is public; in a private one, a minute on a Mac costs about ten times a Linux one. Its pictures and logs are kept for 7 days under "iphone".

Then it walks through the app in a simulator (`apps/mobile/walk`), against a new server of its own on the same Mac:

- `simulator.sh` starts the simulator, before the app is built: a new one keeps the Mac busy for minutes.
- `server.sh` starts PostgreSQL, Redis, LiveKit and the API.
- `host.mjs` makes a teacher with a course, a book and a class that is on, and a student who has them; it also takes the pictures.
- `page.js` runs inside the app: it signs the student in, opens the pages, plays the lesson's video, and joins the class and speaks. Then the app is started again, and must still be signed in. `inject.mjs` puts it into the copied pages of that build only.

An error in a page's console fails the walk. It cannot show what needs a real iPhone: the camera, how a class sounds, notifications, a swipe back.

The same walk runs on an Android emulator: `node apps/mobile/walk/host.mjs android <folder>`.

## On a Mac

1. Install Xcode 27, Node (the version in `.nvmrc`) and pnpm, then run `pnpm install` and `pnpm --filter @edu/shared build`.
2. Prepare the pages for the server the phone will use:
   `APP_API_ORIGIN=https://<server> APP_ENV=staging pnpm --filter mobile sync`.
   Without these it is `http://localhost:3000`, which only a simulator on the same Mac can reach.
3. Open `apps/mobile/ios/App/App.xcodeproj`, choose the `App` target, then **Signing & Capabilities**, and pick your team.
4. Connect the iPhone, choose it at the top and press Run. The phone asks once to trust the developer, in Settings > General > VPN & Device Management.

`sync` writes paths of this computer into `ios/App/CapApp-SPM/Package.swift`; do not commit that.

**The Apple account:** a free Apple ID can put the app on your own iPhone for 7 days, but not with notifications: remove "Push Notifications" from the capabilities on that Mac, without committing it. TestFlight, notifications and the App Store need the paid Apple Developer Program.

## What to try on a real iPhone

| Try | Expect |
|---|---|
| Sign in, close the app, open it | Still signed in |
| Swipe from the edge | Goes back |
| A lesson video, full screen, turned | The whole picture, with the watermark on it |
| A book | Pages open, and the watermark is there |
| A class: listen, raise a hand, speak | Sound both ways; the phone asks about the microphone once |
| A class, not touching the phone for 5 minutes | The screen stays on |
| Leave the app during a class, and come back | The class goes on, or says that it was cut and can be entered again |
| A hand-in: choose "Take Photo" in the phone's own list | The picture is added and sent |
| Aeroplane mode, then open the app | It says there is no internet, and stays signed in |
