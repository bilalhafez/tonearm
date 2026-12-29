import { Queue } from './core.js';

/**
 * Plays the queue through one <audio> element.
 *
 * On a locked iPhone, iOS ends a web app's audio session when a song reaches its
 * natural end, and the next song then stays paused until the app is opened. So
 * while another song is waiting, the element is set to loop: it never "ends", and
 * the jump back to the start is the cue to switch. The next song's file is loaded
 * ahead of time because the switch has to happen at once, inside that event.
 */
export class Player extends EventTarget {
  queue = new Queue();
  audio = document.createElement('audio');
  problem = '';
  sleepAt = 0;
  #library; #loaded; #next; #last = 0; #seeking = false; #ticket = 0; #sleepTimer; #unlocked = false;

  constructor(library) {
    super();
    this.#library = library;
    const audio = this.audio;
    audio.setAttribute('playsinline', '');
    audio.preload = 'auto';
    document.body.append(audio);
    try { navigator.audioSession.type = 'playback'; } catch { /* Not in this browser. */ }

    audio.addEventListener('seeking', () => this.#checkWrap());
    audio.addEventListener('seeked', () => { this.#seeking = false; this.#last = audio.currentTime; this.#position(); });
    audio.addEventListener('timeupdate', () => {
      if (!this.#checkWrap()) this.#last = audio.currentTime;
      if (this.sleepAt && Date.now() >= this.sleepAt) this.#fallAsleep();
      this.#emit('time');
    });
    audio.addEventListener('ended', () => this.#ended());
    audio.addEventListener('playing', () => { this.#controls(); this.#position(); this.#emit('change'); });
    audio.addEventListener('pause', () => this.#emit('change'));
    audio.addEventListener('durationchange', () => this.#emit('time'));
    audio.addEventListener('error', () => {
      if (!this.#loaded || !audio.getAttribute('src')) return;
      this.problem = `“${this.track?.title}” can't be played. The file may be damaged or protected.`;
      this.#emit('change');
    });
  }

  get track() { return this.#library.track(this.queue.current?.trackId); }
  get playing() { return !this.audio.paused; }
  get duration() { return Number.isFinite(this.audio.duration) ? this.audio.duration : this.track?.duration || 0; }

  #emit(name) { this.dispatchEvent(new Event(name)); }

  // --- Controls ---

  play(ids, at = 0) { this.queue.start(ids, at); return this.#load(true); }
  shuffle(ids) { this.queue.start(ids, 0, true, true); return this.#load(true); }
  toggle() { this.playing ? this.audio.pause() : this.resume(); }

  resume() {
    if (!this.track) return;
    return this.audio.play().catch(error => {
      if (error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') this.problem = 'Tap play to start the music.';
      this.#emit('change');
    });
  }

  next() {
    if (this.queue.advance(false)) return this.#load(this.playing);
    this.seek(0);
    this.audio.pause();
  }

  previous() {
    if (this.audio.currentTime > 3) return this.seek(0);
    this.queue.back();
    return this.#load(this.playing);
  }

  jump(id) { this.queue.jump(id); return this.#load(true); }
  seek(to) { this.#seeking = true; this.audio.currentTime = to; }

  /** Call after anything that changes what comes next. */
  async queueChanged() {
    if (!this.queue.current) this.#stop();
    else if (this.queue.current.id !== this.#loaded?.entry.id && this.queue.current.trackId !== this.#loaded?.entry.trackId) await this.#load(this.playing);
    else await this.#prepareNext();
    this.#emit('change');
  }

  async add(ids, next) {
    const wasEmpty = !this.queue.current;
    this.queue.add(ids, next);
    if (wasEmpty) await this.#load(true); else await this.queueChanged();
  }

  async trackRemoved(id) {
    const lost = this.queue.removeTrack(id);
    if (lost && this.queue.current) await this.#load(this.playing);
    else await this.queueChanged();
  }

  /** Takes them all out before loading, so it never tries to play one that is gone. */
  async tracksRemoved(ids) {
    ids.forEach(id => this.queue.removeTrack(id));
    await this.queueChanged();
  }

  sleep(minutes) {
    clearTimeout(this.#sleepTimer);
    this.sleepAt = minutes ? Date.now() + minutes * 60000 : 0;
    // Timers run late on a locked phone, so playback checks the time as well.
    if (minutes) this.#sleepTimer = setTimeout(() => this.#fallAsleep(), minutes * 60000);
    this.#emit('change');
  }
  #fallAsleep() { this.sleep(0); this.audio.pause(); }

  // --- Loading ---

  async #open(entry) {
    const blob = await this.#library.file(entry.trackId);
    if (!blob) throw new Error('missing');
    return { entry, url: URL.createObjectURL(blob) };
  }

  async #load(andPlay) {
    const entry = this.queue.current, ticket = ++this.#ticket;
    this.problem = '';
    if (!entry) return this.#stop();
    if (this.#next?.entry.id === entry.id) {
      this.#switchTo(this.#next, andPlay);
    } else {
      // Reading the file takes a moment. Touching the element now, inside the tap,
      // is what tells iOS that you asked for sound.
      if (andPlay && !this.#unlocked) { this.#unlocked = true; this.audio.load(); }
      try {
        const loaded = await this.#open(entry);
        if (ticket !== this.#ticket) return URL.revokeObjectURL(loaded.url);
        this.#switchTo(loaded, andPlay);
      } catch {
        this.problem = `“${this.track?.title}” couldn't be opened.`;
        this.#emit('change');
        return;
      }
    }
    await this.#prepareNext();
  }

  /** Has no waiting in it, on purpose: see the note at the top. */
  #switchTo(loaded, andPlay) {
    const old = this.#loaded;
    if (this.#next === loaded) this.#next = undefined;
    this.#loaded = loaded;
    this.#last = 0;
    this.#seeking = false;
    this.audio.loop = false;
    this.audio.src = loaded.url;
    if (andPlay) this.resume();
    if (old && old !== loaded) URL.revokeObjectURL(old.url);
    this.#describe();
    this.#emit('change');
  }

  async #prepareNext() {
    const wanted = this.queue.peek();
    if (wanted && wanted.id !== this.#loaded?.entry.id && wanted.id !== this.#next?.entry.id) {
      this.#dropNext();
      const ready = await this.#open(wanted).catch(() => undefined);
      if (ready && this.queue.peek()?.id === wanted.id && !this.#next) this.#next = ready;
      else if (ready) URL.revokeObjectURL(ready.url);
    } else if (!wanted) this.#dropNext();
    this.audio.loop = !!this.queue.peek();
  }

  #dropNext() { if (this.#next) URL.revokeObjectURL(this.#next.url); this.#next = undefined; }

  #stop() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.#loaded) URL.revokeObjectURL(this.#loaded.url);
    this.#loaded = undefined;
    this.#dropNext();
    if (navigator.mediaSession) navigator.mediaSession.metadata = null;
    this.#emit('change');
  }

  /** True if the song just looped back to its start by itself. */
  #checkWrap() {
    const now = this.audio.currentTime;
    if (!this.audio.loop || this.#seeking || now > 1.5 || this.#last - now < Math.min(2, this.duration / 2)) return false;
    this.#last = 0;
    this.#ended();
    return true;
  }

  #ended() {
    if (this.queue.repeat === 'one') {
      if (!this.audio.loop) { this.seek(0); this.resume(); }
      return;
    }
    if (this.queue.advance(true)) this.#load(true);
    else { this.audio.pause(); this.seek(0); this.#emit('change'); }
  }

  // --- Lock screen ---

  #describe() {
    if (!navigator.mediaSession || !this.track) return;
    const { title, artist, album, art } = this.track, cover = this.#library.artURL(art);
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist, album, artwork: cover ? [{ src: cover, sizes: '600x600', type: 'image/jpeg' }] : [] });
  }

  /** Set again on every start: iOS ignores buttons registered before sound plays. */
  #controls() {
    const session = navigator.mediaSession;
    if (!session) return;
    const actions = {
      play: () => this.resume(), pause: () => this.audio.pause(),
      previoustrack: () => this.previous(), nexttrack: () => this.next(),
      seekto: e => this.seek(e.seekTime), seekbackward: null, seekforward: null,
    };
    for (const [name, action] of Object.entries(actions)) try { session.setActionHandler(name, action); } catch { /* Not in this browser. */ }
  }

  #position() {
    const duration = this.duration;
    if (duration > 0) try { navigator.mediaSession.setPositionState({ duration, position: Math.min(this.audio.currentTime, duration), playbackRate: 1 }); } catch { /* Optional. */ }
  }
}
