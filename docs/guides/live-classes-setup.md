# Live Classes Setup (LiveKit)

Live classes (M7, D108) run in the platform's own meeting room; LiveKit carries the sound and
picture. Until the three `LIVEKIT_*` variables are set, teachers cannot add a live class.

## On your machine (free, no account)

1. Download `livekit-server` for your system from <https://github.com/livekit/livekit/releases>.
2. Run it: `livekit-server --dev`. It answers at `ws://localhost:7880` with the key `devkey` and the
   secret `secret`. These are for local use only.
3. In your local `.env`:

   ```env
   LIVEKIT_URL=ws://localhost:7880
   LIVEKIT_API_KEY=devkey
   LIVEKIT_API_SECRET=secret
   ```

4. Restart the API, and the worker (`pnpm dev:worker`), which takes attendance, reminds students and
   ends classes left open. In a course, press **Add live class**, set a time within the next hour, start it,
   then join from another browser as a student who holds the course.

Browsers give the camera and microphone only to `https://` pages and to `localhost`, so a phone on
the same network cannot join a local class.

## On a server (LiveKit Cloud)

1. Create an account and a project at <https://cloud.livekit.io>.
2. In the project's settings, create an API key. Copy the project's `wss://` address, the key and the
   secret to the server's environment (`infra/deploy/compose.yml` passes them to the API and the
   worker), never to chat or to a commit.
3. Restart the API and the worker, and give a short class with two devices.

Recording needs nothing here: it is made in the teacher's browser (Chrome or Edge on a computer) and
kept with the lesson videos.

Use a separate project for staging, so a test does not use up the real one's minutes. Every person in
a class uses minutes for as long as they stay, the teacher included; check the current prices on
LiveKit's pricing page before launch.
