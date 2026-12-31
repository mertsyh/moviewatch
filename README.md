<p align="center">
  <img src="docs/hero.svg" width="100%" alt="Moviewatch: same film, same second, two homes.">
</p>

Moviewatch is a Chrome extension and a website that lets two people in different places watch the same film together. When one of you pauses, it pauses for the other too. You talk and chat while you watch, and pick the next film from a shared list. There is no sign-up, you just enter the same room code.

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#web-version">Web version</a> ·
  <a href="#how-syncing-works">How it works</a> ·
  <a href="#privacy">Privacy</a>
</p>

<img src="docs/sync.svg" width="100%" alt="Two players side by side: when the left one pauses, so does the right one; when the right one jumps to 48:20, the left one follows.">

## What it does

- **Sync:** Play, pause, seek and speed change on both sides at once. If one of you gets an ad or has to buffer, the other waits.
- **Voice chat:** Your voices go straight to each other. The film gets quieter while your partner talks and comes back up when they stop.
- **Text chat:** Opens at the bottom right of the film page. You can also write to each other without ever turning the microphone on.
- **Wish list:** Hover over a poster on a film site and press <kbd>+</kbd> to add the film. Your lists merge when you meet in a room.

The extension works on YouTube, Netflix, Prime Video, Disney+, HBO Max, MUBI, tabii, Exxen, GAİN and Crunchyroll. On paid sites, each of you needs an account that can open the film.

## Install

Both of you do this, and it takes about a minute. You need Chrome 116 or newer.

1. On this page, choose **Code → Download ZIP** and extract the project to a permanent folder. The extension runs from there, so don't delete the folder later.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** at the top right.
4. Click **Load unpacked** and select the `extension` folder inside the project.
5. Pin Moviewatch to the toolbar from the puzzle icon.

**To update,** copy the new files over the old ones, press the reload icon on Moviewatch in `chrome://extensions`, then reload the film tab. Don't remove and reinstall the extension, that erases your wish list. You should both be on the same version.

## Usage

<img src="docs/extension.png" align="right" width="290" alt="The extension popup: both people are in their seats, watching Metropolis together.">

1. One of you clicks the Moviewatch icon, copies the code and sends it to the other.
2. The other pastes the code into their own Moviewatch popup.
3. Both of you press **Enter room**. The first time, Chrome asks for the microphone.
4. Open the same film and it syncs by itself.

The code is saved. Next time you only need to press **Enter room**.

| Shortcut | What it does |
| --- | --- |
| <kbd>Alt</kbd> + <kbd>M</kbd> | Mutes and unmutes the microphone |
| <kbd>Alt</kbd> + <kbd>Y</kbd> | Opens the chat |

With headphones, the film's sound doesn't leak into the microphone.

<br clear="right">

### Wish list

<img src="docs/wishlist.png" width="100%" alt="The wish list page, with films you both want and films only your partner wants in separate groups.">

You can add films without being in a room, and the list stays when you close the browser. The button on the poster shows who added the film: purple means it isn't on the list, orange means you added it, green means your partner did.

## Web version

<img src="docs/room.gif" width="100%" alt="Screen recording of the web version: entering the room, the partner arriving and taking their seat, chatting, and the 3, 2, 1 countdown starting.">

The `web/` folder is the same room with nothing to install. You send an invite link, your partner clicks it and they're in. One of you can use the extension while the other uses the site.

- **YouTube** videos open inside the page and stay in sync.
- **Sites like Netflix and Prime** can't be embedded in another page. For these, a small window floats over the film: you talk, chat, and use **Start together** to count down from 3 and press play at the same moment. The small window needs Chrome or Edge on a computer.

There is no build step, just serve the files:

```bash
python -m http.server 8000 -d web
```

Then open `http://localhost:8000`. For your partner to join, put the folder on any static host with HTTPS. Browsers don't allow the microphone on sites without it.

## How syncing works

```mermaid
flowchart LR
  A["You"] <-->|"voice, chat, sync (WebRTC)"| B["Your partner"]
  A -.->|"only to find each other"| P(["PeerJS server"])
  B -.-> P
```

Both sides agree on one shared state: is it playing, at which second, at what speed. When you press something, the state's version number goes up and is sent across, and the higher number wins. If you both press at once, there is a fixed rule for whose choice counts, so the two videos never fight.

- **Latency:** The round trip is measured and half of it is added to the film clock.
- **Drift:** Positions are compared every 1.5 seconds. If the gap is over roughly 0.4 seconds twice in a row, the side that is ahead waits it out, so nobody misses a scene.
- **Ads and buffering:** The other side waits up to 4 minutes for an ad and up to 30 seconds for buffering. Press play if you don't want to wait.
- **Dropped connection:** After 9 seconds without a reply the connection counts as lost and is set up again by itself.

### If you can't connect

Some networks block direct connections between two computers. First, one of you can try mobile data. If that doesn't help, enter the details of a TURN server under **If you can't connect** in the extension popup. Only one of you needs to. In the web version, the TURN setting is at the top of `web/room.js`.

## Privacy

- Voice and messages travel encrypted over WebRTC. Unless you add a TURN server, no other server sits in between.
- The public PeerJS server only helps the two sides find each other, and the STUN servers of Google and Cloudflare are used to discover your network address.
- The chat isn't saved anywhere and is erased when you leave the room.
- The wish list stays in your browser and is only sent to your partner.
- A room has two places. While you are both in, a third person can't enter even with the code.

## Folders

```
extension/     Chrome extension (Manifest V3)
  content.js     finds the video on the page and syncs it
  offscreen.js   the room: connection, microphone, voice
  background.js  badge, shortcut, wish list
  wish.js        the + button on posters
web/           web version, nothing to install
  watch.js       YouTube player and syncing
  room.js        the room; speaks the same language as offscreen.js
docs/          the images on this page
```

There is no package manager and no build step, it is all plain JavaScript. If you change the message format, update `extension/offscreen.js` and `web/room.js` together.

## Credits

[PeerJS](https://peerjs.com) (MIT) and [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (OFL). The license texts are in the `vendor/` folders.
