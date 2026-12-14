/**
 * What a visitor's browser says about itself, read once per page load and sent to /api/v (worker/visitors/), which
 * keeps it in D1 for the dashboard at /visitors. Nothing here asks for a permission: no location, camera, microphone
 * or notifications prompt; permission *states* are only queried. It waits for a real (trusted) pointer, touch, key or
 * scroll from the visitor and for the browser to be idle, so a crawler that never touches the page sends nothing, and
 * the page's own start isn't slowed. It first asks the Worker whether to read at all: visitors in the EU, the EEA, the UK
 * and Switzerland are never read. Obvious automation (webdriver, headless or bot user agents, software-only WebGL)
 * is dropped here and again by the Worker. Every probe is wrapped: one that throws or stalls just comes back empty.
 *
 * `fp` is the hash of the stable readings only (hardware, rendering, fonts, voices, locale), not of anything that
 * moves from visit to visit (window size, network, battery, the address). Browsers that add noise on purpose (Brave
 * per site and session, Safari's private windows) will look like a new visitor each time; `lsid`, a random id kept in
 * localStorage, is stored beside it so those can be told apart later. The fingerprint is also left in sessionStorage so
 * a guestbook signature can say which visitor left it.
 */

const ENDPOINT = "/api/v";
const IGNORE = "avi:v-ignore";
const LSID = "avi:v-id";
/** This page load's fingerprint, for the guestbook to sign with (src/lib/globe/guestbook.ts). */
const FP = "avi:v-fp";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** cyrb53: a quick 53-bit string hash, as hex. Good enough to tell readings apart; not for secrets. */
export function hash(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** A probe's value, or null when it throws or takes longer than `ms`. */
async function probe<T>(fn: () => T | Promise<T>, ms = 1500): Promise<T | null> {
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
    ]);
  } catch {
    return null;
  }
}

// ---- navigator, screen, locale ---------------------------------------------------------------------------------

function navigatorInfo(): Record<string, Json> {
  const n = navigator as Navigator & Record<string, unknown>;
  const conn = n.connection as { effectiveType?: string; rtt?: number; downlink?: number; saveData?: boolean } | undefined;
  return {
    userAgent: n.userAgent,
    platform: n.platform,
    vendor: n.vendor,
    language: n.language,
    languages: [...(n.languages ?? [])],
    hardwareConcurrency: n.hardwareConcurrency ?? null,
    deviceMemory: (n.deviceMemory as number) ?? null,
    maxTouchPoints: n.maxTouchPoints ?? 0,
    cookieEnabled: n.cookieEnabled,
    doNotTrack: n.doNotTrack ?? null,
    globalPrivacyControl: (n.globalPrivacyControl as boolean) ?? null,
    pdfViewerEnabled: (n.pdfViewerEnabled as boolean) ?? null,
    webdriver: !!n.webdriver,
    plugins: [...(n.plugins ?? [])].map((p) => p.name),
    mimeTypes: n.mimeTypes?.length ?? 0,
    connection: conn
      ? { type: conn.effectiveType ?? null, rtt: conn.rtt ?? null, downlink: conn.downlink ?? null, saveData: !!conn.saveData }
      : null,
  };
}

function screenInfo(): Record<string, Json> {
  const s = screen as Screen & { isExtended?: boolean };
  return {
    width: s.width,
    height: s.height,
    availWidth: s.availWidth,
    availHeight: s.availHeight,
    colorDepth: s.colorDepth,
    pixelRatio: devicePixelRatio,
    orientation: s.orientation?.type ?? null,
    extended: s.isExtended ?? null,
    window: [innerWidth, innerHeight, outerWidth, outerHeight],
  };
}

function localeInfo(): Record<string, Json> {
  const o = Intl.DateTimeFormat().resolvedOptions();
  return {
    timeZone: o.timeZone,
    offset: new Date().getTimezoneOffset(),
    locale: o.locale,
    calendar: o.calendar,
    numberingSystem: o.numberingSystem,
    hourCycle: (o as { hourCycle?: string }).hourCycle ?? null,
    number: (1234567.891).toLocaleString(),
    date: new Date(Date.UTC(2020, 0, 31, 13)).toLocaleString(),
  };
}

async function clientHints(): Promise<Json> {
  const uad = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<Json> } })
    .userAgentData;
  if (!uad) return null;
  return uad.getHighEntropyValues([
    "architecture", "bitness", "model", "platform", "platformVersion", "fullVersionList", "wow64", "formFactors",
  ]);
}

// ---- rendering ---------------------------------------------------------------------------------------------------

function canvasHash(): Json {
  const c = document.createElement("canvas");
  c.width = 280;
  c.height = 60;
  const g = c.getContext("2d");
  if (!g) return null;
  g.textBaseline = "top";
  const grad = g.createLinearGradient(0, 0, 280, 0);
  grad.addColorStop(0, "#f60");
  grad.addColorStop(1, "#069");
  g.fillStyle = grad;
  g.fillRect(0, 0, 280, 60);
  g.font = "16px 'Times New Roman', serif";
  g.fillStyle = "rgba(255,255,255,0.8)";
  g.fillText("Cwm fjordbank glyphs vext quiz, 😃🌍", 4, 6);
  g.font = "bold 14px Arial, sans-serif";
  g.fillStyle = "rgba(0,40,120,0.7)";
  g.fillText("aviyadava.com ✦ 1.0472", 8, 32);
  g.globalCompositeOperation = "multiply";
  g.beginPath();
  g.arc(240, 30, 22, 0, Math.PI * 2);
  g.fillStyle = "#c0f";
  g.fill();
  return hash(c.toDataURL());
}

function webglInfo(): Json {
  const c = document.createElement("canvas");
  const gl = (c.getContext("webgl") ?? c.getContext("experimental-webgl")) as WebGLRenderingContext | null;
  if (!gl) return null;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const p = (k: number) => {
    const v = gl.getParameter(k);
    return v && typeof v === "object" ? Array.from(v as ArrayLike<number>) : v;
  };
  const params: Record<string, Json> = {
    maxTexture: p(gl.MAX_TEXTURE_SIZE),
    maxViewport: p(gl.MAX_VIEWPORT_DIMS),
    maxRenderbuffer: p(gl.MAX_RENDERBUFFER_SIZE),
    maxCubeMap: p(gl.MAX_CUBE_MAP_TEXTURE_SIZE),
    maxVertexAttribs: p(gl.MAX_VERTEX_ATTRIBS),
    maxVertexUniforms: p(gl.MAX_VERTEX_UNIFORM_VECTORS),
    maxFragmentUniforms: p(gl.MAX_FRAGMENT_UNIFORM_VECTORS),
    maxVaryings: p(gl.MAX_VARYING_VECTORS),
    maxTextureUnits: p(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
    lineWidth: p(gl.ALIASED_LINE_WIDTH_RANGE),
    pointSize: p(gl.ALIASED_POINT_SIZE_RANGE),
    shading: p(gl.SHADING_LANGUAGE_VERSION),
    version: p(gl.VERSION),
  };
  const extensions = gl.getSupportedExtensions() ?? [];
  const out: Json = {
    vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    webgl2: !!document.createElement("canvas").getContext("webgl2"),
    params,
    extensions: extensions.length,
    extensionsHash: hash(extensions.join(",")),
  };
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return out;
}

async function webgpuInfo(): Promise<Json> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return null;
  const adapter = (await gpu.requestAdapter()) as { info?: Record<string, string>; features?: Set<string> } | null;
  if (!adapter) return { adapter: false };
  const i = adapter.info ?? {};
  return {
    vendor: i.vendor ?? "",
    architecture: i.architecture ?? "",
    device: i.device ?? "",
    description: i.description ?? "",
    features: adapter.features ? adapter.features.size : null,
  };
}

async function audioHash(): Promise<Json> {
  const Offline =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Offline) return null;
  const ctx = new Offline(1, 5000, 44100);
  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -50;
  comp.knee.value = 40;
  comp.ratio.value = 12;
  comp.attack.value = 0;
  comp.release.value = 0.25;
  osc.connect(comp);
  comp.connect(ctx.destination);
  osc.start(0);
  const buf = await ctx.startRendering();
  const data = buf.getChannelData(0);
  let sum = 0;
  for (let i = 4500; i < 5000; i++) sum += Math.abs(data[i]);
  return sum.toFixed(10);
}

const FONTS = [
  // macOS
  "Helvetica Neue", "Avenir", "Avenir Next", "Futura", "Gill Sans", "Menlo", "Monaco", "SF Pro", "SF Mono", "Optima",
  "Baskerville", "Didot", "Hoefler Text", "American Typewriter", "Chalkboard", "Copperplate", "Papyrus", "Skia",
  "PingFang SC", "Hiragino Sans", "Apple Color Emoji",
  // Windows
  "Segoe UI", "Calibri", "Cambria", "Candara", "Consolas", "Constantia", "Corbel", "Franklin Gothic Medium",
  "Lucida Console", "Segoe Print", "Segoe Script", "MS Gothic", "MS PGothic", "Microsoft YaHei", "SimSun",
  "Malgun Gothic", "Bahnschrift", "Ebrima", "Gadugi", "Sitka Text", "Segoe UI Emoji",
  // Linux, Android
  "DejaVu Sans", "Liberation Sans", "Ubuntu", "Cantarell", "Noto Sans", "Noto Color Emoji", "Roboto", "Droid Sans",
  // Office, Adobe and other apps that install fonts
  "Garamond", "Book Antiqua", "Century Gothic", "Bookman Old Style", "Wingdings", "Myriad Pro", "Minion Pro",
  "Source Sans Pro", "Fira Code", "JetBrains Mono", "Inter", "Open Sans", "Lato", "Montserrat", "Comic Sans MS",
  "Impact", "Arial Narrow", "Tahoma", "Verdana", "Trebuchet MS", "Georgia", "Palatino", "Courier New",
];

function fonts(): string[] {
  const g = document.createElement("canvas").getContext("2d");
  if (!g) return [];
  const text = "mmmmmmmmmmlli WQ@#0 ñ";
  const bases = ["monospace", "serif", "sans-serif"];
  const width = (font: string) => {
    g.font = `72px ${font}`;
    return g.measureText(text).width;
  };
  const base = bases.map(width);
  return FONTS.filter((f) => bases.some((b, i) => width(`'${f}', ${b}`) !== base[i]));
}

function mediaQueries(): Record<string, Json> {
  const m = (q: string) => matchMedia(q).matches;
  const pick = (name: string, values: string[]) => values.find((v) => m(`(${name}: ${v})`)) ?? null;
  return {
    colorScheme: pick("prefers-color-scheme", ["dark", "light"]),
    reducedMotion: pick("prefers-reduced-motion", ["reduce", "no-preference"]),
    reducedTransparency: pick("prefers-reduced-transparency", ["reduce", "no-preference"]),
    contrast: pick("prefers-contrast", ["more", "less", "custom", "no-preference"]),
    forcedColors: pick("forced-colors", ["active", "none"]),
    invertedColors: pick("inverted-colors", ["inverted", "none"]),
    colorGamut: pick("color-gamut", ["rec2020", "p3", "srgb"]),
    dynamicRange: pick("dynamic-range", ["high", "standard"]),
    pointer: pick("pointer", ["fine", "coarse", "none"]),
    anyPointer: pick("any-pointer", ["fine", "coarse", "none"]),
    hover: pick("hover", ["hover", "none"]),
    displayMode: pick("display-mode", ["standalone", "fullscreen", "minimal-ui", "browser"]),
  };
}

function mathInfo(): Json {
  return hash(
    [Math.tan(-1e300), Math.sinh(1), Math.cosh(10), Math.expm1(1), Math.log1p(10), Math.atanh(0.5), Math.cbrt(100),
      Math.exp(10), Math.pow(Math.PI, -100)].join(","),
  );
}

// ---- devices, media, storage -------------------------------------------------------------------------------------

async function voices(): Promise<Json> {
  if (!("speechSynthesis" in window)) return null;
  let list = speechSynthesis.getVoices();
  if (!list.length) {
    await new Promise<void>((resolve) => {
      speechSynthesis.addEventListener("voiceschanged", () => resolve(), { once: true });
      setTimeout(resolve, 1200);
    });
    list = speechSynthesis.getVoices();
  }
  const names = list.map((v) => `${v.name}|${v.lang}${v.localService ? "" : "|remote"}`);
  return { count: names.length, hash: hash(names.join(",")), list: names.slice(0, 400) };
}

async function mediaDevices(): Promise<Json> {
  const md = navigator.mediaDevices;
  if (!md?.enumerateDevices) return null;
  const list = await md.enumerateDevices();
  const count = (kind: string) => list.filter((d) => d.kind === kind).length;
  return { audioinput: count("audioinput"), audiooutput: count("audiooutput"), videoinput: count("videoinput") };
}

const CODECS = [
  'video/mp4; codecs="avc1.42E01E"', 'video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="av01.0.05M.08"',
  'video/webm; codecs="vp8"', 'video/webm; codecs="vp9"', 'video/ogg; codecs="theora"', "application/vnd.apple.mpegurl",
  'audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="flac"', 'audio/mp4; codecs="ec-3"', 'audio/webm; codecs="opus"',
  'audio/ogg; codecs="vorbis"', "audio/wav", "audio/mpeg",
];

function codecs(): Record<string, string> {
  const v = document.createElement("video");
  return Object.fromEntries(CODECS.map((c) => [c, v.canPlayType(c)]));
}

async function storage(): Promise<Json> {
  const est = await navigator.storage?.estimate?.();
  return est ? { quota: est.quota ?? null, usage: est.usage ?? null } : null;
}

async function keyboard(): Promise<Json> {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
  if (!kb?.getLayoutMap) return null;
  const map = await kb.getLayoutMap();
  return ["KeyQ", "KeyW", "KeyY", "KeyZ", "KeyA", "KeyM", "Semicolon", "BracketLeft", "Quote", "Backquote"]
    .map((k) => map.get(k) ?? "?")
    .join("");
}

async function battery(): Promise<Json> {
  const get = (navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> }).getBattery;
  if (!get) return null;
  const b = await get.call(navigator);
  return { level: b.level, charging: b.charging };
}

async function permissions(): Promise<Json> {
  if (!navigator.permissions?.query) return null;
  const names = ["geolocation", "notifications", "camera", "microphone", "clipboard-read", "persistent-storage", "midi"];
  const out: Record<string, string> = {};
  await Promise.all(
    names.map(async (name) => {
      try {
        out[name] = (await navigator.permissions.query({ name: name as PermissionName })).state;
      } catch {
        out[name] = "n/a";
      }
    }),
  );
  return out;
}

/** Which newer APIs exist: a cheap read of the engine and its version. */
function features(): string {
  const w = window as unknown as Record<string, unknown>;
  const n = navigator as unknown as Record<string, unknown>;
  const has: [string, boolean][] = [
    ["gpu", "gpu" in n], ["usb", "usb" in n], ["serial", "serial" in n], ["hid", "hid" in n],
    ["bluetooth", "bluetooth" in n], ["share", "share" in n], ["wakeLock", "wakeLock" in n],
    ["contacts", "contacts" in n], ["xr", "xr" in n], ["scheduling", "scheduling" in n],
    ["viewTransition", "startViewTransition" in document], ["navigation", "navigation" in w],
    ["sharedStorage", "sharedStorage" in w], ["documentPictureInPicture", "documentPictureInPicture" in w],
    ["EyeDropper", "EyeDropper" in w], ["OffscreenCanvas", "OffscreenCanvas" in w], ["WebTransport", "WebTransport" in w],
    ["CSS.anchor", CSS.supports?.("anchor-name: --a") ?? false], ["css:has", CSS.supports?.("selector(:has(a))") ?? false],
    ["Intl.Segmenter", "Segmenter" in Intl], ["structuredClone", "structuredClone" in w],
    ["Array.fromAsync", "fromAsync" in Array], ["Promise.withResolvers", "withResolvers" in Promise],
  ];
  return has.filter(([, v]) => v).map(([k]) => k).join(",");
}

// ---- bots and the visitor's first touch ----------------------------------------------------------------------------

const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|puppeteer|playwright|phantom|selenium|preview|facebookexternalhit|embedly|python|curl|wget|httpclient/i;

/** Reasons to think this isn't a person; empty when none. */
function botSigns(gl: Json): string[] {
  const signs: string[] = [];
  if (navigator.webdriver) signs.push("webdriver");
  if (BOT_UA.test(navigator.userAgent)) signs.push("user-agent");
  if (!navigator.languages?.length) signs.push("no-languages");
  if (outerWidth === 0 && outerHeight === 0) signs.push("no-window");
  const renderer = gl && typeof gl === "object" && !Array.isArray(gl) ? String(gl.renderer ?? "") : "";
  if (/swiftshader|llvmpipe|softpipe|software/i.test(renderer)) signs.push("software-gl");
  return signs;
}

type Touch = { kind: string; pointer: string | null; after: number };

/** Resolves on the first trusted interaction: pointer movement, a touch, a key or a scroll. */
function firstTouch(start: number): Promise<Touch> {
  return new Promise((resolve) => {
    const events = ["pointermove", "pointerdown", "touchstart", "keydown", "wheel", "scroll"] as const;
    let moves = 0;
    const done = (e: Event) => {
      if (!e.isTrusted) return;
      // A single synthetic-looking pointermove (some tools fire one on load) isn't enough: wait for a few.
      if (e.type === "pointermove" && ++moves < 3) return;
      for (const t of events) removeEventListener(t, done, true);
      const pointer = "pointerType" in e ? (e as PointerEvent).pointerType : e.type === "touchstart" ? "touch" : null;
      resolve({ kind: e.type, pointer, after: Math.round(performance.now() - start) });
    };
    for (const t of events) addEventListener(t, done, { capture: true, passive: true });
  });
}

function idle(): Promise<void> {
  return new Promise((resolve) =>
    "requestIdleCallback" in window ? requestIdleCallback(() => resolve(), { timeout: 3000 }) : setTimeout(resolve, 200),
  );
}

function localId(): string | null {
  try {
    let id = localStorage.getItem(LSID);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(LSID, id);
    }
    return id;
  } catch {
    return null;
  }
}

function ignored(): boolean {
  try {
    return localStorage.getItem(IGNORE) === "1";
  } catch {
    return false;
  }
}

/** Waits for a person, reads everything, and sends it. Call once per page load. */
export async function collect(): Promise<void> {
  if (ignored()) return;
  // The Worker says whether this visitor may be read at all (not in the EU, EEA, UK or Switzerland).
  const ok = await fetch(ENDPOINT, { credentials: "omit" })
    .then((r) => r.json())
    .then((b) => b?.collect === true)
    .catch(() => false);
  if (!ok) return;
  const start = performance.now();
  const path = location.pathname;
  const referrer = document.referrer;
  const touch = await firstTouch(start);
  await idle();

  const gl = await probe(webglInfo);
  const bot = botSigns(gl);
  if (bot.length) return;

  const [hints, gpu, audio, voiceList, devices, store, kb, batt, perms] = await Promise.all([
    probe(clientHints), probe(webgpuInfo), probe(audioHash), probe(voices, 2000), probe(mediaDevices), probe(storage),
    probe(keyboard), probe(battery), probe(permissions),
  ]);
  const nav = navigatorInfo();
  const scr = screenInfo();
  const locale = localeInfo();
  const canvas = await probe(canvasHash);
  const fontList = (await probe(fonts)) ?? [];
  const media = mediaQueries();
  const math = await probe(mathInfo);

  const v = voiceList as { hash?: string } | null;
  const g = gl as { vendor?: string; renderer?: string; params?: Json; extensionsHash?: string } | null;
  const stable = [
    nav.userAgent, nav.platform, nav.hardwareConcurrency, nav.deviceMemory, nav.maxTouchPoints,
    (nav.languages as string[]).join(","), locale.timeZone, locale.locale, scr.width, scr.height, scr.colorDepth,
    scr.pixelRatio, canvas, g?.vendor, g?.renderer, JSON.stringify(g?.params ?? null), g?.extensionsHash, audio,
    fontList.join(","), v?.hash, math, media.colorGamut, media.dynamicRange, media.pointer, media.hover,
  ];
  const fp = hash(JSON.stringify(stable)) + hash(JSON.stringify(stable), 7);

  try {
    sessionStorage.setItem(FP, fp);
  } catch {}
  const body = {
    fp,
    lsid: localId(),
    path,
    referrer,
    touch,
    tookMs: Math.round(performance.now() - start),
    data: {
      navigator: nav, clientHints: hints, screen: scr, locale, canvas, webgl: gl, webgpu: gpu, audio, fonts: fontList,
      media, math, voices: voiceList, mediaDevices: devices, codecs: codecs(), storage: store, keyboard: kb,
      battery: batt, permissions: perms, features: features(), historyLength: history.length,
    },
  };
  await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
  }).catch(() => {});
}
