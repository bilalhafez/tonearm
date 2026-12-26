# Tonearm

A music player that runs in the browser and installs on an iPhone or iPad Home
Screen. It plays your own files and downloads free, openly licensed albums from
the Internet Archive. Songs are stored only on the device you add them to.

## Put it online

The repository has to be public for GitHub to host it for free. Turn the site on under
**Settings > Pages > Deploy from a branch**, choose `main` and `/ (root)`, then **Save**.

After a minute or two the app is at `https://<your GitHub name>.github.io/tonearm/`.

## Put it on your iPhone and iPad

1. Open that address in Safari.
2. Tap Share, then **Add to Home Screen**, then **Add**.
3. Open Tonearm from the new icon before you add any music. The installed app
   keeps its own songs, separate from Safari.

## Keep both devices the same

Tap the two arrows at the top of Home. One device makes a file with your songs,
playlists and favourites; send it by AirDrop, OneDrive or iCloud Drive and open it in Tonearm on
the other. Your music never goes into this repository.

Keep your original music files: deleting the app deletes the songs inside it.

## For developers

There is no build step. Serve the folder with any web server.
`npm test` runs the tests for `core.js` and `sync.js`.

- `core.js`: the queue, sorting and the Internet Archive's formats
- `tags.js`: reads titles and covers from music files
- `db.js`, `library.js`: storage, importing and downloads
- `player.js`: playback, including the lock screen
- `sync.js`: matching two devices, and the file that goes between them
- `app.js`, `style.css`: the screens
- `sw.js`: lets the app open offline
