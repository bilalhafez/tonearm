# Your own music server

Keeps all your music on an old Mac at home and streams it to your iPhone and iPad anywhere.

## Now, on the iPhone and iPad

1. Install **Tailscale** and **Amperfy** from the App Store.
2. Open Tailscale and sign in. Use the same account on every device.

## When the Mac is on

You need macOS 12 or newer: Apple menu > **About This Mac**.

1. Plug it in, connect it to Wi-Fi and keep the lid open.
2. Open **Terminal** (press Command and Space, type `Terminal`, press Return).
3. Paste this and press Return:

   ```
   curl -fsSL https://raw.githubusercontent.com/bilalhafez/tonearm/claude/busy-keller-phi28e/home-server/setup-mac.sh -o /tmp/setup-mac.sh && bash /tmp/setup-mac.sh
   ```

4. When Tailscale opens, allow what it asks for and sign in. Then paste the same line again.
5. When it says **DONE**, make your username and password in the page that opened, and copy your MP3s into the folder that opened.

## Last, on the iPhone and iPad

With Tailscale switched on, open Amperfy and enter the `https://….ts.net` address the Mac showed, with the username and password you made.

## Good to know

- The Mac must be on, awake and online. After a restart, log in to it so Tailscale starts.
- Only devices signed in to your Tailscale account can reach it.
- macOS 12 no longer gets security updates from Apple, so use that Mac only as the music server, not for browsing or email.
- On macOS 12 the setup installs the last versions of Navidrome (0.63.2) and Tailscale (1.102.4) that run on it. Don't update them.
- Keep another copy of your music. An old disk can fail.
