# Videos on Bunny Stream

For whoever sets up the server (M12.3c, D18). Without this, videos play from our own files, in one
quality, through our server.

## Setting it up

1. Open an account at [bunny.net](https://bunny.net) and add a **Stream library**. Use one library
   for staging and another for production.
2. Choose the qualities: 240p, 360p, 480p, 720p. Add 1080p only if teachers ask for it.
3. In the library's **Security** page:
   - turn **on** CDN token authentication. Without it, an address that leaks opens for ever;
   - leave **Allowed domains** empty and **Block direct URL file access** off. iPhones do not say
     which site they come from, and would be refused. The signed address is what protects a video;
   - leave MediaCage (DRM) off: our player does not support it.
4. Leave **MP4 fallback** and **Keep original files** off. We keep the original ourselves.
5. Put these in the server's `.env` and nowhere else, then deploy:

   | Setting | Where it is |
   |---|---|
   | `BUNNY_STREAM_LIBRARY_ID` | The library's number, in its **API** page |
   | `BUNNY_STREAM_API_KEY` | The same page. Not the account's key, and not the read-only one |
   | `BUNNY_STREAM_HOST` | The same page, "CDN hostname": `vz-....b-cdn.net`, without `https://` |
   | `BUNNY_STREAM_TOKEN_KEY` | The token authentication key in the **Security** page. Not the API key |

6. Upload a short video to a lesson. Within a few minutes the library shows it as finished. Play it
   in Chrome and on an iPhone. In the browser's network list its pieces must come from `b-cdn.net`.
   If they come from our own address, look for `VideoSender` in the worker's log.
   If the browser shows 403 for them, the token key is the wrong one: try the URL token
   authentication key of the library's CDN zone. Bunny's documents name both places.

## What it costs

Read on 2027-01-01 from [Bunny's price page](https://bunny.net/docs/stream/pricing.md): making the
qualities is free, keeping them is $0.01 a GB each month, and sending them in the Middle East and
Africa is $0.06 a GB ($0.01 in Europe). An hour at 480p is around 0.4 GB, so about 2.5 cents for each
student who watches it. Its "volume" network is $0.005 a GB from fewer places: try it from Egypt
before choosing it.

## If it stops

Videos play from our own files, without anyone doing anything. To stop using it, empty the four
settings and deploy. Videos already there stay until you delete the library.
