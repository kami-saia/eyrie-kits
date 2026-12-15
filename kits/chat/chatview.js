/*
 * ChatView: one conversation with one session, reused by the chat module and by chat heads.
 *
 * History always comes from the gateway (`history`, paged back with `olderCursor`). The primary
 * session paints the native cache (`loadHistory`) first and falls back to it offline; it streams
 * through `chat.delta` / `chat.final`. Any other session streams through `session.chat`, filtered
 * by sessionKey. Sends go through `sendChat {text, sessionKey}`; the stop button calls `abort`.
 * Attachments (paperclip, up to 4) are read in the page, images downscaled, and sent as
 * `sendChat {text, sessionKey, attachments:[{mimeType, fileName, content}]}` through `rpc` so a
 * rejection shows on the bubble. History images load as thumbnails via `mediaPreview`.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  // Shell motion helpers; an older shell without them just applies end states.
  const M = E.motion || { enter: () => Promise.resolve(), exit: (el, k, o) => { if (o && o.keep) el.hidden = true; else el.remove(); return Promise.resolve(); }, show: (el, on) => { el.hidden = !on; return Promise.resolve(); } };

  const css = `
  .cv [hidden], .cv-viewer[hidden] { display:none !important; }
  .cv { display:flex; flex-direction:column; height:100%; min-height:0; min-width:0; width:100%; background:var(--bg); position:relative; }
  .cv .list { flex:1; min-height:0; min-width:0; overflow-y:auto; overflow-x:hidden; padding:10px 12px 6px; display:flex; flex-direction:column; gap:6px; overscroll-behavior:contain; }
  .cv .row { display:flex; min-width:0; }
  .cv .row.hl .b { animation:cvHl 2.6s ease-out; }
  @keyframes cvHl { 0%,40% { box-shadow:0 0 0 2px var(--accent); } 100% { box-shadow:0 0 0 0 transparent; } }
  .cv .row.user { justify-content:flex-end; }
  .cv .row.hh { flex-direction:column; align-items:flex-start; }
  .cv .row.user.hh:not(.from) { align-items:flex-end; }
  .cv .row.user.from { justify-content:flex-start; }
  .cv .row.from .b { background:var(--bot); border-radius:16px; border-bottom-left-radius:5px; box-shadow:inset 2px 0 0 var(--accent); }
  .cv .who { display:flex; align-items:center; gap:6px; font-size:12px; font-weight:600; color:var(--muted); margin:8px 4px 3px; max-width:84%; }
  .cv .who span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .cv .who .av { width:22px; height:22px; border-radius:50%; flex:none; display:flex; align-items:center; justify-content:center; font-size:11px; color:var(--on-accent); background:radial-gradient(circle at 40% 35%, var(--accent), var(--accent-deep)); }
  .cv .who .av.img { background:var(--card) center/cover no-repeat; }
  .cv .b { max-width:84%; min-width:0; padding:9px 13px; border-radius:16px; white-space:pre-wrap; word-wrap:break-word; overflow-wrap:anywhere; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
  .cv ::highlight(cv-sel) { background-color:color-mix(in srgb, var(--accent) 42%, transparent); }
  .cv .sh { position:absolute; z-index:19; width:34px; height:34px; touch-action:none; }
  .cv .sh.s { margin-left:-34px; }
  .cv .sh::after { content:""; position:absolute; top:0; width:20px; height:20px; background:var(--accent); }
  .cv .sh.s::after { right:0; border-radius:50% 0 50% 50%; }
  .cv .sh.e::after { left:0; border-radius:0 50% 50% 50%; }
  .cv .sel-measure { position:absolute; left:-9999px; top:0; max-width:none; }
  .cv .user .b { background:var(--user); border-bottom-right-radius:5px; }
  .cv .user .b.pending { opacity:.6; }
  .cv .user .b.failed { box-shadow: inset 0 0 0 1px var(--danger); }
  .cv .assistant .b { background:var(--bot); border-bottom-left-radius:5px; }
  .cv .system { justify-content:center; }
  .cv .b .nt { display:flex; flex-direction:column; gap:8px; white-space:normal; min-width:min(260px, 70vw); }
  .cv .b .nt-h { display:flex; align-items:center; gap:6px; font-size:11px; font-weight:600; color:var(--muted); text-transform:uppercase; letter-spacing:.06em; }
  .cv .b .nt-h::before { content:""; width:6px; height:6px; border-radius:50%; background:var(--accent); }
  .cv .b .nt-s { display:flex; align-items:center; gap:10px; width:100%; padding:10px 12px; border:1px solid var(--line); border-radius:12px; background:var(--raise); color:var(--text); font:inherit; text-align:left; }
  .cv .b .nt-s:active { background:var(--press); }
  .cv .b .nt-t { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
  .cv .b .nt-n { display:flex; align-items:baseline; gap:8px; min-width:0; }
  .cv .b .nt-n b { min-width:0; font-weight:600; font-size:14.5px; overflow-wrap:anywhere; }
  .cv .b .nt-n i { flex:none; font-style:normal; font-size:11px; font-weight:600; color:var(--accent); }
  .cv .b .nt-d { font-size:13px; line-height:1.35; color:var(--muted); overflow-wrap:anywhere; }
  .cv .b .nt-c { flex:none; color:var(--muted); font-size:18px; }
  .cv .chip { font-size:12px; color:var(--muted); border:1px solid var(--line); border-radius:999px; padding:2px 10px; max-width:90%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .cv .row.system:not(.ev) .chip { border-radius:12px; padding:6px 12px; white-space:pre-wrap; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; word-break:break-word; text-align:left; line-height:1.4; cursor:pointer; }
  .cv .row.system.err .chip { color:var(--danger); border-color:color-mix(in srgb, var(--danger) 40%, var(--line)); background:color-mix(in srgb, var(--danger) 8%, var(--card)); }
  .cv .row.system:not(.ev) .chip.clamp { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
  .cv .b pre { background:var(--sunk); border:1px solid var(--line); border-radius:8px; padding:8px; max-width:100%; white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px; margin:6px 0; }
  .cv .b img, .cv .b table { max-width:100%; }
  .cv .b table { display:block; overflow-x:auto; max-width:100%; border-collapse:collapse; margin:6px 0; font-size:13.5px; line-height:1.35; white-space:normal; }
  .cv .b th, .cv .b td { padding:5px 10px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; overflow-wrap:break-word; word-break:normal; min-width:4.5em; }
  .cv .b th { font-weight:600; color:var(--muted); font-size:12px; border-bottom-color:var(--muted); white-space:nowrap; }
  .cv .b tr:last-child td { border-bottom:0; }
  .cv .b th[data-a=c], .cv .b td[data-a=c] { text-align:center; }
  .cv .b th[data-a=r], .cv .b td[data-a=r] { text-align:right; }
  .cv .b code { font-family: ui-monospace, "Roboto Mono", monospace; font-size:13px; background:var(--sunk); border-radius:4px; padding:0 4px; }
  .cv .b pre code { background:none; padding:0; }
  .cv .b a { color:var(--accent); }
  .cv .b ul, .cv .b ol { margin:2px 0; padding-left:20px; white-space:normal; }
  .cv .b li { margin:1px 0; white-space:pre-wrap; }
  .cv .b li > ul, .cv .b li > ol { margin:0; }
  .cv .b blockquote { margin:4px 0; padding:0 0 0 10px; border-left:3px solid var(--line); color:var(--muted); }
  .cv .b .h { font-weight:600; margin:4px 0 2px; }
  .cv .b .h1 { font-size:1.25em; } .cv .b .h2 { font-size:1.15em; } .cv .b .h3 { font-size:1.05em; }
  .cv .b .gap { height:.6em; }
  .cv .b hr { border:0; border-top:1px solid var(--line); margin:6px 0; }
  .cv .b.stream::after { content:"\\2026"; color:var(--muted); }
  .cv .meta { font-size:11px; color:var(--muted); margin-top:3px; }
  .cv .user .b.failed { cursor:pointer; }
  .cv .user .b.failed .meta:last-child { color:var(--danger); }
  .cv .b.held { filter:brightness(1.25); }
  .cv .menu { position:absolute; z-index:20; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:4px; display:flex; gap:2px; box-shadow:0 6px 24px rgba(0,0,0,.5); }
  .cv .menu button { background:none; border:0; color:var(--text); padding:9px; border-radius:8px; display:flex; }
  .cv .menu button svg { width:20px; height:20px; }
  .cv .menu button:active { background:var(--line); }
  .cv .toast { position:absolute; left:50%; bottom:76px; transform:translateX(-50%); background:var(--card); border:1px solid var(--line); color:var(--muted); font-size:13px; padding:6px 12px; border-radius:14px; z-index:21; pointer-events:none; }
  .cv .play { color:var(--accent); font-size:12px; margin-top:4px; display:inline-block; }
  .cv .bar { display:flex; align-items:flex-end; gap:8px; padding:8px 12px 10px; background:var(--panel); border-top:1px solid var(--line); }
  .cv textarea { flex:1; min-width:0; resize:none; max-height:min(120px, calc((100vh - var(--ime, 0px)) * .22)); min-height:42px; background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:21px; padding:10px 16px; font:inherit; outline:none; }
  .cv textarea:focus { border-color:var(--focus); }
  .cv textarea:placeholder-shown { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .cv textarea::placeholder { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .cv .act { width:42px; height:42px; border-radius:50%; display:flex; align-items:center; justify-content:center; background:var(--accent); color:var(--on-accent); flex:none; }
  .cv .act svg { width:22px; height:22px; }
  /* The visible circle is 38-42px; the touch target reaches out to the bar's edges (>=54px). */
  .cv .act { position:relative; }
  .cv .act::after { content:""; position:absolute; inset:-8px; border-radius:12px; }
  .cv .jump { position:absolute; right:14px; bottom:72px; width:36px; height:36px; border-radius:50%; background:var(--card); border:1px solid var(--line); color:var(--accent); display:flex; align-items:center; justify-content:center; }
  .cv .busy { display:flex; align-items:center; gap:8px; padding:4px 16px 6px; font-size:12px; color:var(--muted); }
  .cv .busy i { display:inline-flex; gap:3px; }
  .cv .busy i b { width:5px; height:5px; border-radius:50%; background:var(--accent); opacity:.3; animation:cvdot 1.2s infinite; }
  .cv .busy i b:nth-child(2) { animation-delay:.2s; } .cv .busy i b:nth-child(3) { animation-delay:.4s; }
  @keyframes cvdot { 0%,80%,100% { opacity:.3; transform:translateY(0); } 40% { opacity:1; transform:translateY(-2px); } }
  .cv .act.stop { background:var(--card); color:var(--accent); border:1px solid var(--line); overflow:hidden; }
  .cv .act.stop::before { content:""; position:absolute; inset:0; border-radius:50%; background:var(--accent); opacity:.25; transform:scale(0); }
  .cv .act.stop.holding::before { transform:scale(1); transition:transform var(--hold) linear; }
  .cv .older { align-self:center; font-size:12px; color:var(--muted); padding:4px 10px; }
  .cv .empty { margin:auto; color:var(--muted); text-align:center; padding:24px; }
  .cv .clip { width:34px; height:42px; display:flex; align-items:center; justify-content:center; color:var(--muted); flex:none; background:none; border:0; }
  .cv .clip svg { width:22px; height:22px; }
  .cv .tray { display:flex; gap:8px; padding:8px 12px 0; background:var(--panel); border-top:1px solid var(--line); overflow-x:auto; }
  .cv .tray:not([hidden]) + .bar { border-top:0; }
  .cv .reply { display:flex; align-items:center; gap:8px; padding:8px 12px 0; background:var(--panel); border-top:1px solid var(--line); }
  .cv .reply:not([hidden]) ~ .bar, .cv .tray:not([hidden]) + .reply { border-top:0; }
  .cv .reply .rq { flex:1; min-width:0; border-left:3px solid var(--accent); padding:2px 0 2px 8px; font-size:13px; }
  .cv .reply .rq b { display:block; color:var(--accent); font-weight:600; font-size:12px; }
  .cv .reply .rq span { display:block; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .cv .reply .rx { background:none; border:0; color:var(--muted); font-size:18px; line-height:1; padding:4px 6px; }
  .cv .b .fw { font-size:12px; opacity:.7; font-style:italic; margin:0 0 4px; }
  .cv .b .q { border-left:3px solid var(--accent); background:rgba(0,0,0,.18); border-radius:6px; padding:4px 8px; margin:0 0 6px; font-size:13px; white-space:normal; }
  .cv .b .q b { display:block; color:var(--accent); font-weight:600; font-size:12px; }
  .cv .b .q span { color:var(--muted); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; white-space:pre-wrap; }
  .cv .att { position:relative; flex:none; width:60px; height:60px; border-radius:10px; overflow:hidden; background:var(--card); border:1px solid var(--line); display:flex; align-items:center; justify-content:center; font-size:10px; color:var(--muted); text-align:center; word-break:break-all; padding:2px; }
  .cv .att img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
  .cv .att .x { position:absolute; top:2px; right:2px; width:20px; height:20px; border-radius:50%; background:rgba(0,0,0,.7); color:#fff; font-size:13px; line-height:20px; text-align:center; border:0; padding:0; }
  .cv .imgs { display:flex; flex-wrap:wrap; gap:4px; margin:-3px -7px 4px; }
  .cv .imgs img { max-width:100%; max-height:260px; border-radius:11px; display:block; background:var(--sunk); min-width:60px; min-height:60px; object-fit:cover; }
  .cv .imgs img.multi { width:calc(50% - 2px); height:120px; }
  .cv .imgs img.ld { width:220px; height:160px; background:var(--raise); animation:cvShim 1.3s ease-in-out infinite alternate; }
  .cv .imgs img.multi.ld { width:calc(50% - 2px); height:120px; }
  /* A pulse in opacity runs on the compositor; a sweeping background-position repainted every frame. */
  @keyframes cvShim { from { opacity:.45; } to { opacity:1; } }
  .cv .imgs .ph { font-size:12px; color:var(--muted); padding:4px 8px; border:1px dashed var(--line); border-radius:8px; }
  .cv .b.only-img { padding:7px 7px 5px; }
  .cv .b.only-img .imgs { margin:0 0 2px; }
  .cv .b.only-img .meta { padding:0 4px; }
  .cv-viewer { position:fixed; inset:0; background:rgba(0,0,0,.92); z-index:var(--z-viewer, 9999); display:flex; align-items:center; justify-content:center; touch-action:none; overflow:hidden; }
  .cv-viewer img { max-width:100%; max-height:100%; object-fit:contain; transform-origin:0 0; will-change:transform; user-select:none; -webkit-user-drag:none; }
  .cv-viewer img.ease { transition:transform .22s cubic-bezier(.2,.8,.2,1); }
  .cv-viewer .vbar { position:absolute; right:12px; top:calc(env(safe-area-inset-top,0px) + 12px); display:flex; gap:8px; align-items:center; z-index:1; }
  .cv-viewer .vbar button { width:42px; height:42px; border-radius:21px; border:0; background:rgba(0,0,0,.5); color:#fff; display:flex; align-items:center; justify-content:center; padding:0; }
  .cv-viewer .vbar button:active { background:rgba(255,255,255,.2); }
  .cv-viewer .vbar button[disabled] { opacity:.4; }
  .cv-viewer .vbar svg { width:22px; height:22px; }
  .cv-viewer .vmsg { color:#fff; font-size:13px; background:rgba(0,0,0,.5); padding:6px 10px; border-radius:14px; }
  .cv.ro .bar, .cv.ro .tray, .cv.ro .reply { display:none !important; }
  .cv.compact .clip { width:30px; height:38px; }
  .cv.compact .list { padding:8px; gap:5px; }
  .cv.compact .b { font-size:14px; padding:7px 11px; max-width:90%; }
  .cv.compact .bar { padding:6px 8px 8px; }
  /* Keyboard up: the bar sits on the keys, not a gesture-bar's breath above them. */
  html.kb .cv .bar { padding-bottom:4px; }
  html.kb .cv.compact .bar { padding-bottom:4px; }
  .cv.compact textarea { min-height:38px; padding:8px 14px; }
  .cv.compact .act { width:38px; height:38px; }
  .cv.compact .jump { bottom:60px; }
  `;
  const ICON_SEND = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z"/></svg>';
  const ICON_MIC = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z"/></svg>';
  const STOP_HOLD = 500; // ms the stop button must be held; a tap only hints
  const ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  // Message menu (long-press). Stroke icons, labelled via aria-label.
  const MI = (d) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
  const MENU_ICONS = {
    Retry: MI('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
    Discard: MI('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'),
    Reply: MI('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    Copy: MI('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    Forward: MI('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
    "Copy link": MI('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
    Open: MI('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
    "Open with": MI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/>'),
    Select: MI('<path d="M5 7V5a1 1 0 0 1 1-1h2M16 4h2a1 1 0 0 1 1 1v2M19 17v2a1 1 0 0 1-1 1h-2M8 20H6a1 1 0 0 1-1-1v-2"/><path d="M9 9h6M9 12h6M9 15h4"/>'),
  };
  const ICON_CLIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5 12.4 20a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2"/></svg>';
  const EVENT_PREFIX = "[eyrie.event]";
  // Pages fillUp may pull on its own per load; the reader's scroll is unbounded.
  const AUTO_PAGES = 4;
  // A forwarded message travels as plain text, so the receiving agent reads where it came from and
  // history keeps it: a first line "↪ Forwarded from <chat>", a blank line, then the text.
  const FWD = "\u21aa Forwarded from ";
  function fwdText(from, text) { return FWD + String(from || "chat").replace(/\s+/g, " ").trim() + "\n\n" + text; }
  function fwdSplit(content) {
    if (!content.startsWith(FWD)) return null;
    const i = content.indexOf("\n\n");
    return i > 0 ? { from: content.slice(FWD.length, i), body: content.slice(i + 2) } : null;
  }
  const MAX_ATTACH = 4;
  const IMG_MAX_SIDE = 2048;          // longer side after downscale
  const IMG_KEEP_BYTES = 1500000;     // smaller images within IMG_MAX_SIDE are sent untouched
  const FILE_MAX_BYTES = 9000000;     // non-image cap (native caps base64 too)
  const ACCEPT = "image/*,application/pdf,text/*,application/json";

  // History images. Bubbles take a THUMB_W rendition, cached by artifact id and bounded so a long
  // scroll does not hoard memory. The harness may hand back fewer pixels than asked (it trades
  // resolution for bytes), so a bubble whose rendition is too coarse for its on-screen size, and
  // the viewer, load the original (width 0), which is never cached here.
  const THUMB_W = 960;
  const thumbs = new Map();
  const thumbSrc = new Map(); // resolved ones: a redraw sets them at once, no shimmer frame
  // ref: {artifactId} or {ref: gateway media URI}; native resolves either.
  function media(sessionKey, im, width) {
    const args = im.artifactId ? { sessionKey, artifactId: im.artifactId, width } : { sessionKey, url: im.ref, width };
    return E.rpc("mediaPreview", args, 60000).then((d) => "data:" + d.mimeType + ";base64," + d.data);
  }
  function thumb(sessionKey, im) {
    const k = sessionKey + "\u0000" + (im.artifactId || im.ref);
    if (thumbs.has(k)) return thumbs.get(k);
    const p = media(sessionKey, im, THUMB_W);
    p.then((src) => { if (thumbs.get(k) === p) thumbSrc.set(k, src); }, () => thumbs.delete(k));
    thumbs.set(k, p);
    if (thumbs.size > 80) { const old = thumbs.keys().next().value; thumbs.delete(old); thumbSrc.delete(old); }
    return p;
  }
  function thumbNow(sessionKey, im) { return thumbSrc.get(sessionKey + "\u0000" + (im.artifactId || im.ref)); }
  // Swap the original into a bubble image once its rendition shows under-resolved on screen.
  function sharpen(el, load) {
    if (el._sharp) return;
    const need = el.clientWidth * (window.devicePixelRatio || 1);
    if (!need || el.naturalWidth >= need * 0.8) return;
    el._sharp = true;
    load().then((src) => {
      const pre = new Image();
      pre.onload = () => { if (el.isConnected && pre.naturalWidth > el.naturalWidth) el.src = src; };
      pre.src = src;
    }, () => {});
  }

  function readAsDataUrl(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error || new Error("read"));
      r.readAsDataURL(blob);
    });
  }

  // File -> {mimeType, fileName, content(base64)}. Large or huge-dimension images are re-encoded as JPEG.
  async function encodeFile(f) {
    let blob = f, mime = f.type || "application/octet-stream", name = f.name || "file";
    if (/^image\//.test(mime) && !/svg|gif/.test(mime)) {
      const bmp = await createImageBitmap(f).catch(() => null);
      if (bmp) {
        const scale = Math.min(1, IMG_MAX_SIDE / Math.max(bmp.width, bmp.height));
        if (scale < 1 || f.size > IMG_KEEP_BYTES || !/png|jpe?g|webp/.test(mime)) {
          const c = document.createElement("canvas");
          c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
          c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
          blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
          mime = "image/jpeg";
          name = name.replace(/\.[^.]*$/, "") + ".jpg";
        }
        bmp.close && bmp.close();
      }
    } else if (f.size > FILE_MAX_BYTES) {
      throw new Error(name + " is over " + Math.round(FILE_MAX_BYTES / 1e6) + " MB");
    }
    const url = await readAsDataUrl(blob);
    return { mimeType: mime, fileName: name, content: url.slice(url.indexOf(",") + 1) };
  }

  let styled = false;
  function ensureStyle() {
    if (styled) return;
    styled = true;
    P.style(css);
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Small, safe markdown: fenced code, headings, quotes, lists, inline code, bold, italics,
  // strikethrough, links. Everything is escaped first; only these tags are ever produced.
  // Code spans and links are stashed first so emphasis never reaches inside them (URLs keep their
  // underscores) and a bare-URL pass never re-links an anchor.
  function inline(h) {
    const stash = [];
    const put = html => "\uE100" + (stash.push(html) - 1) + "\uE101";
    const a = (href, label) => put('<a href="' + href + '" target="_blank" rel="noopener">' + label + "</a>");
    h = h.replace(/`([^`\n]+)`/g, (_, c) => put("<code>" + c + "</code>"));
    h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, l, u) => a(u, l));
    h = h.replace(/&lt;(https?:\/\/[^\s<>]+?)&gt;/g, (_, u) => a(u, u));
    // Setup links (`eyrie-pair://`, `oc-pair://`): the app confirms before it pairs.
    h = h.replace(/(^|[^\w\/=\uE101-])((?:eyrie|oc)-pair:\/\/[A-Za-z0-9_-]+)/gi, (m, pre, u) => pre + a(u, u.length > 48 ? u.slice(0, 40) + "\u2026" : u));
    h = h.replace(/(^|[^\w\/=\uE101-])(https?:\/\/[^\s<"\uE100]+)/g, (m, pre, u) => {
      let tail = "";
      const t = u.match(/(?:&quot;|&#39;|&gt;|[.,!?:;*_~\]])+$/);
      if (t) { tail = t[0]; u = u.slice(0, -tail.length); }
      while (u.endsWith(")") && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) { tail = ")" + tail; u = u.slice(0, -1); }
      return pre + a(u, u) + tail;
    });
    h = h.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
    h = h.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>");
    h = h.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>");
    h = h.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
    return h.replace(/\uE100(\d+)\uE101/g, (_, k) => stash[k]);
  }

  // CommonMark backslash escapes: "\\" before ASCII punctuation is a literal character that never
  // triggers markup. Escaped chars become private-use placeholders (outside code spans) and are
  // restored after rendering.
  function hideEscapes(t) {
    return t.replace(/(`[^`\n]+`)|\\([!-\/:-@\[-`{-~])/g, (m, code, c) => code || String.fromCharCode(0xE000 + c.charCodeAt(0)));
  }
  function showEscapes(h) {
    return h.replace(/[\uE000-\uE07F]/g, c => esc(String.fromCharCode(c.charCodeAt(0) - 0xE000)));
  }

  // Block pass over one non-code segment. Lines are grouped into paragraphs, headings, quotes and
  // (nested) lists; plain text keeps its line breaks.
  function blocks(text) {
    const lines = text.split("\n");
    const out = [];
    let para = [];
    const flush = () => { if (para.length) { out.push(inline(esc(para.join("\n")))); para = []; } };
    let i = 0;
    while (i < lines.length) {
      const ln = lines[i];
      let m;
      if ((m = ln.match(/^\s{0,3}(#{1,6})\s+(.*)$/))) {
        flush();
        out.push('<div class="h h' + m[1].length + '">' + inline(esc(m[2].replace(/\s#+\s*$/, ""))) + "</div>");
        i++;
      } else if (ln.includes("|") && i + 1 < lines.length && TSEP.test(lines[i + 1])) {
        // GFM table: header row, |---|:-:| separator, body rows until a blank or pipe-less line.
        flush();
        const al = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "c" : /-:$/.test(c) ? "r" : ""));
        const row = (l, tag) => "<tr>" + al.map((a, k) => "<" + tag + (a ? ' data-a="' + a + '"' : "") + ">" + inline(esc(cells(l)[k] || "")) + "</" + tag + ">").join("") + "</tr>";
        let h = "<table><thead>" + row(ln, "th") + "</thead><tbody>";
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) h += row(lines[i++], "td");
        out.push(h + "</tbody></table>");
      } else if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(ln)) {
        flush(); out.push("<hr>"); i++;
      } else if (/^\s{0,3}>/.test(ln)) {
        flush();
        const q = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) q.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
        out.push("<blockquote>" + blocks(q.join("\n")) + "</blockquote>");
      } else if (/^\s*([-*+]|\d+[.)])\s+/.test(ln)) {
        flush();
        const items = [];
        while (i < lines.length) {
          const l = lines[i];
          const im = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (im && items.length && im[1].replace(/\t/g, "  ").length <= items[0].ind && /\d/.test(im[2]) !== items[0].ol) break;
          if (im) { items.push({ ind: im[1].replace(/\t/g, "  ").length, ol: /\d/.test(im[2]), n: parseInt(im[2], 10), text: im[3] }); i++; }
          else if (items.length && /^\s{2,}\S/.test(l)) { items[items.length - 1].text += "\n" + l.trim(); i++; }
          else break;
        }
        out.push(list(items, 0, items.length));
      } else if (!ln.trim()) {
        flush();
        if (out.length && i + 1 < lines.length && lines[i + 1].trim()) out.push('<div class="gap"></div>');
        i++;
      } else {
        para.push(ln); i++;
      }
    }
    flush();
    // Plain paragraphs sit next to each other: join them with a line break.
    return out.reduce((acc, h, k) => {
      const prevBlock = k > 0 && /^<(div|blockquote|ul|ol|hr|table)/.test(out[k - 1]);
      const curBlock = /^<(div|blockquote|ul|ol|hr|table)/.test(h);
      return acc + (k > 0 && !prevBlock && !curBlock ? "\n" : "") + h;
    }, "");
  }

  const TSEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  // Split a table row on pipes outside `code` spans; outer pipes optional.
  function cells(l) {
    const out = []; let cur = "", code = false;
    for (const c of l.trim().replace(/^\|/, "").replace(/\|$/, "")) {
      if (c === "`") code = !code;
      if (c === "|" && !code) { out.push(cur.trim()); cur = ""; } else cur += c;
    }
    out.push(cur.trim());
    return out;
  }

  function list(items, from, to) {
    if (from >= to) return "";
    const base = items[from].ind;
    const ol = items[from].ol;
    const start = ol && items[from].n > 1 ? ' start="' + items[from].n + '"' : "";
    let h = (ol ? "<ol" + start + ">" : "<ul>");
    let k = from;
    while (k < to) {
      let j = k + 1;
      while (j < to && items[j].ind > base) j++;
      const t = items[k].text;
      const task = t.match(/^\[([ xX])\]\s+(.*)$/s);
      const body = task ? (task[1] === " " ? "\u2610 " : "\u2611 ") + inline(esc(task[2])) : inline(esc(t));
      h += "<li>" + body + list(items, k + 1, j) + "</li>";
      k = j;
    }
    return h + (ol ? "</ol>" : "</ul>");
  }

  function md(src) {
    const parts = String(src).split(/```/);
    return parts.map((p, i) => {
      if (i % 2 === 1) {
        const body = p.replace(/^[\w+-]*\n/, "");
        return "<pre><code>" + esc(body.replace(/\n$/, "")) + "</code></pre>";
      }
      return showEscapes(blocks(hideEscapes(p.replace(/^\n+|\n+$/g, ""))));
    }).join("");
  }

  // Plugin notices (`m.notice {source, type, data}`) with a renderer here; anything else stays text.
  // skill-workshop/skills-changed: each skill opens the `files` viewer on its diff; the viewer
  // carries the Undo (reverts the whole run, two taps), kept off the chat against stray presses.
  const undone = new Map(); // runId -> status text, so a reopened file shows it spent
  const VERB = { created: "learned", updated: "updated", archived: "archived", restored: "restored" };
  function can(cap) {
    const st = E.call("state") || {};
    return Array.isArray(st.capabilities) && st.capabilities.includes(cap);
  }
  function notice(m) {
    const n = m.notice;
    if (!n || n.source !== "skill-workshop" || n.type !== "skills-changed") return null;
    const d = n.data || {};
    const skills = Array.isArray(d.skills) ? d.skills.filter((k) => k && k.name) : [];
    if (!skills.length || !d.agentId || !can("skills")) return null;
    const box = document.createElement("div");
    box.className = "nt";
    const h = document.createElement("div");
    h.className = "nt-h";
    h.textContent = skills.length > 1 ? "Skills" : "Skill";
    box.appendChild(h);
    for (const k of skills) {
      const row = document.createElement("button");
      row.className = "nt-s";
      const t = document.createElement("span");
      t.className = "nt-t";
      const name = document.createElement("span");
      name.className = "nt-n";
      const b = document.createElement("b");
      b.textContent = k.name;
      const v = document.createElement("i");
      v.textContent = VERB[k.action] || k.action || "changed";
      name.append(b, v);
      t.appendChild(name);
      if (k.summary) { const d2 = document.createElement("span"); d2.className = "nt-d"; d2.textContent = k.summary; t.appendChild(d2); }
      const c = document.createElement("span");
      c.className = "nt-c";
      c.textContent = "\u203a";
      row.append(t, c);
      row.addEventListener("click", () => { E.call("haptic", { kind: "tap" }); showSkill(d.agentId, d.runId, k); });
      box.appendChild(row);
    }
    return box;
  }
  // Diff = the version before this run's first change to the skill vs the live file. A skill the
  // run created has no earlier version (all added); one no longer live shows its last version.
  function showSkill(agentId, runId, k) {
    const fv = E.service("files");
    if (!fv) return;
    const read = (version) => E.rpc("skillRead", version ? { agentId, name: k.name, version } : { agentId, name: k.name });
    const live = read(null).catch(() => null);
    const before = E.rpc("skillChanges", { agentId, limit: 500 }).then((r) => {
      const mine = ((r && r.changes) || []).filter((c) => c.skill === k.name && c.run === runId);
      const first = mine[mine.length - 1];
      if (!first) return null;
      if (!first.version) return { content: "" };
      return read(first.version).catch(() => null);
    }, () => null);
    Promise.all([live, before]).then(([now, was]) => {
      const sub = (VERB[k.action] || k.action || "changed") + (now ? "" : " \u00b7 not live");
      const content = now ? now.content : was ? was.content : "";
      const path = (now && now.file) || (was && was.file) || "SKILL.md";
      const opts = { title: k.name, path, sub, content };
      if (now && was) opts.before = was.content;
      if (runId) opts.actions = [{
        icon: "undo", label: "Undo run", confirm: "Undo run?", done: undone.get(runId),
        run: () => E.rpc("skillUndo", { agentId, run: runId }).then((r) => {
          const t = r && r.status === "already-undone" ? "Already undone" : "Undone";
          undone.set(runId, t);
          return t;
        }),
      }];
      if (fv) fv.open(opts);
    });
  }

  function time(ts) {
    return new Date(ts || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  const TOOL_LABELS = {
    exec: "running a command", process: "checking a process", read: "reading", write: "writing", edit: "editing",
    apply_patch: "editing", ls: "looking around", web_search: "searching the web", web_fetch: "reading the web",
    browser: "browsing", message: "messaging", memory_search: "remembering", memory_get: "remembering",
    sessions_send: "messaging a session", sessions_spawn: "delegating", view_image: "looking at an image",
    tool_search: "finding a tool", dispatch_action: "using a tool", tts: "speaking", nodes: "talking to a device",
  };
  function toolLabel(name) {
    return TOOL_LABELS[name] || ("using " + String(name || "a tool").replace(/_/g, " "));
  }

  function primaryKey() {
    const st = E.call("state") || {};
    return st.sessionKey || "";
  }

  // Every live view, so a send from one shows up at once in any other view of the same session
  // (the gateway does not echo this client's user turns back to it).
  const views = new Set();
  const RUN_GRACE_MS = 4000; // a fresh send may not show as active yet
  // The gateway sends each tool event under two ids: the provider's ("toolu_X") and its own
  // wrapper ("tool_call:toolu_X:<hash>:exec:1"). One call is one busy entry.
  const toolKey = (id) => { const m = /^tool_call:([^:]+):/.exec(id); return m ? m[1] : id; };

  // Persisted outbox & system/error notices (survives chat close/reopen and app restarts).
  // Kept bounded well under ShellBridge's 16 KB pref cap.
  const SENT_TTL_MS = 15 * 60000;
  const FAIL_TTL_MS = 7 * 86400000;
  const NOTICE_TTL_MS = 24 * 3600000;
  const PREF_MAX_CHARS = 12000;
  let outboxCache = null;
  let noticeCache = null;
  let outboxSeq = 0;

  const readPrefArr = (k) => {
    try {
      const r = E.call("prefGet", { key: k });
      return r && Array.isArray(r.value) ? r.value : [];
    } catch (_) { return []; }
  };
  const savePrefArr = (k, arr) => {
    const trimmed = arr.slice(-40);
    while (trimmed.length && JSON.stringify(trimmed).length > PREF_MAX_CHARS) trimmed.shift();
    try { E.call("prefSet", { key: k, value: trimmed }); } catch (_) {}
    return trimmed;
  };

  const loadOutbox = () => {
    const now = Date.now();
    const raw = outboxCache || readPrefArr("chat.outbox");
    const kept = raw.filter((e) => e && e.key && (e.status === "sent" ? now - e.at < SENT_TTL_MS : now - e.at < FAIL_TTL_MS));
    const dirty = outboxCache !== null && kept.length !== raw.length;
    outboxCache = kept;
    if (dirty) outboxCache = savePrefArr("chat.outbox", kept);
    return outboxCache;
  };
  const saveOutbox = () => { if (outboxCache) outboxCache = savePrefArr("chat.outbox", outboxCache); };
  const addOutbox = (key, entry) => {
    if (!key) return null;
    const list = loadOutbox();
    const now = Date.now();
    // Deduplicate rapid duplicate notes (e.g. primary send + native echo).
    if (entry.status === "sent" && list.some((e) => e.key === key && e.text === entry.text && now - e.at < 10000)) return null;
    const id = "ob_" + now + "_" + (++outboxSeq);
    const rec = {
      id, key, text: String(entry.text || "").slice(0, 4000),
      at: entry.at || now, status: entry.status || "pending",
      replyToId: entry.replyToId || undefined,
      replyTo: entry.replyTo ? { role: entry.replyTo.role || "", content: String(entry.replyTo.content || "").slice(0, 200) } : undefined,
      err: entry.err ? String(entry.err).slice(0, 240) : undefined,
      offline: entry.offline ? true : undefined,
      files: Array.isArray(entry.files) && entry.files.length ? entry.files.slice(0, 4) : undefined,
    };
    list.push(rec);
    saveOutbox();
    return rec;
  };
  const updateOutbox = (id, patch) => {
    if (!id) return;
    const rec = loadOutbox().find((e) => e.id === id);
    if (!rec) return;
    Object.assign(rec, patch);
    saveOutbox();
  };
  const removeOutbox = (id) => {
    if (!id) return;
    const list = loadOutbox();
    const next = list.filter((e) => e.id !== id);
    if (next.length !== list.length) { outboxCache = next; saveOutbox(); }
  };
  const noteSent = (key, msg) => {
    if (!key || !msg || msg.role !== "user") return null;
    return addOutbox(key, { text: msg.content || "", at: msg.timestamp || Date.now(), status: "sent", files: msg.files });
  };
  const dropSent = (key, text) => {
    const list = loadOutbox();
    const next = list.filter((e) => !(e.key === key && e.status === "sent" && String(e.text || "") === String(text || "")));
    if (next.length !== list.length) { outboxCache = next; saveOutbox(); }
  };
  // Drops outbox entries that history now contains (matched by user row text & timestamp window).
  const settleOutbox = (key, rows) => {
    const list = loadOutbox();
    const users = rows.filter((r) => r.role === "user");
    let changed = false;
    const next = list.filter((e) => {
      if (e.key !== key) return true;
      const text = String(e.text || "").trim();
      const matched = users.some((r) => (r.timestamp || 0) >= e.at - 120000 && (text ? String(r.content || "").trim() === text : r.images && r.images.length));
      if (matched) { changed = true; return false; }
      return true;
    });
    if (changed) { outboxCache = next; saveOutbox(); }
    return next.filter((e) => e.key === key);
  };

  // Persisted system/error notices so warnings/errors survive resync and chat close/reopen.
  const loadNotices = () => {
    const now = Date.now();
    const raw = noticeCache || readPrefArr("chat.notices");
    const kept = raw.filter((n) => n && n.key && n.content && now - n.at < NOTICE_TTL_MS);
    const dirty = noticeCache !== null && kept.length !== raw.length;
    noticeCache = kept;
    if (dirty) noticeCache = savePrefArr("chat.notices", kept);
    return noticeCache;
  };
  const noteNotice = (key, content, at) => {
    if (!key || !content) return;
    const text = String(content).slice(0, 1200);
    const list = loadNotices();
    const ts = at || Date.now();
    if (list.some((n) => n.key === key && n.content === text && Math.abs(ts - n.at) < 10000)) return;
    list.push({ key, content: text, at: ts });
    noticeCache = savePrefArr("chat.notices", list.slice(-30));
  };
  const settleNotices = (key, rows) => {
    const list = loadNotices();
    const sys = rows.filter((r) => r.role === "system");
    let changed = false;
    const next = list.filter((n) => {
      if (n.key !== key) return true;
      const inHist = sys.some((r) => String(r.content || "").trim() === n.content.trim() && (!r.timestamp || Math.abs(r.timestamp - n.at) < 120000));
      if (inHist) { changed = true; return false; }
      return true;
    });
    if (changed) noticeCache = savePrefArr("chat.notices", next);
    return next.filter((n) => n.key === key);
  };

  // What this app's bridge offers beyond its protocol (`state.device`, e.g. `openWith`).
  function device() {
    const st = E.call("state") || {};
    return Array.isArray(st.device) ? st.device : [];
  }

  // A row's speaker when it is not this session's own user: {id, key, name}. `sender` comes from
  // history (forwarded turns, automations, other agents); assistant rows speak for the session.
  function speakerOf(sender) {
    const key = sender.session || "";
    const label = String(sender.label || "").replace(/^Forwarded from\s+/i, "");
    const kind = sender.kind || "";
    const fallback = label || (kind ? kind.replace(/_/g, " ") : "") || (key ? E.Who.name(key) : "Other");
    return { id: key || "kind:" + kind + ":" + label, key, name: key ? E.Who.name(key, fallback) : fallback };
  }

  // Quote block for a reply: who it answers and a two-line snippet.
  function quote(r) {
    const q = document.createElement("div");
    q.className = "q";
    const who = document.createElement("b");
    who.textContent = r.sender ? speakerOf(r.sender).name : r.role === "user" ? "You" : r.role ? "Assistant" : "Reply";
    const t = document.createElement("span");
    t.textContent = String(r.content || "").trim() || "original message";
    q.appendChild(who); q.appendChild(t);
    return q;
  }

  class ChatView {
    /**
     * opts: { sessionKey?: string (default primary), compact?: bool, voice?: bool,
     *         placeholder?: string, limit?: number, onActivity?(kind),
     *         readOnly?: bool (no composer, no read marks),
     *         fetch?(cursor) -> Promise<{messages, olderCursor}> (rows from elsewhere than `history`) }
     */
    constructor(host, opts) {
      ensureStyle();
      this.opts = opts || {};
      this.host = host;
      this.offs = [];
      this.unsent = new Set(); // own rows the harness has not accepted yet; kept across redraws
      this.stream = null;
      this.gen = 0;
      views.add(this);
      const root = document.createElement("div");
      root.className = "cv" + (this.opts.compact ? " compact" : "") + (this.opts.readOnly ? " ro" : "");
      root.innerHTML = '<div class="list"></div><button class="jump" hidden aria-label="Jump to latest">&#8595;</button>' +
        '<div class="busy" hidden><i><b></b><b></b><b></b></i><span></span></div>' +
        '<div class="tray" hidden></div>' +
        '<div class="reply" hidden><div class="rq"><b></b><span></span></div><button class="rx" aria-label="Cancel reply">\u2715</button></div>' +
        '<div class="bar"><button class="clip" aria-label="Attach">' + ICON_CLIP + '</button>' +
        '<input type="file" multiple hidden accept="' + ACCEPT + '"><textarea rows="1"></textarea><button class="act"></button></div>';
      host.appendChild(root);
      this.root = root;
      this.list = root.querySelector(".list");
      this.input = root.querySelector("textarea");
      this.act = root.querySelector(".act");
      this.jump = root.querySelector(".jump");
      this.busy = root.querySelector(".busy");
      this.busyText = this.busy.querySelector("span");
      this.tools = new Map(); // toolCallId -> name, for the run in flight
      this.tray = root.querySelector(".tray");
      this.file = root.querySelector("input[type=file]");
      this.pending = []; // [{file, url}]
      this.replyEl = root.querySelector(".reply");
      this.replyTo = null; // {id, role, text}
      root.querySelector(".rx").addEventListener("click", () => this.clearReply());
      const pickFiles = () => { this.file.value = ""; this.file.click(); };
      // Attach sheet from the `picker` package (camera, gallery, files). Without it, the system
      // file picker alone.
      root.querySelector(".clip").addEventListener("click", () => {
        const room = MAX_ATTACH - this.pending.length;
        if (room <= 0) { E.call("haptic", { kind: "long" }); return; }
        const pk = E.service && E.service("picker");
        if (!pk) { pickFiles(); return; }
        if (this.input === document.activeElement) this.input.blur();
        pk.open({ max: room, add: (fs) => this.addFiles(fs) });
      });
      this.file.addEventListener("change", () => this.addFiles(Array.from(this.file.files || [])));
      this.input.addEventListener("paste", (e) => {
        const fs = Array.from((e.clipboardData && e.clipboardData.files) || []);
        if (fs.length) { e.preventDefault(); this.addFiles(fs); }
      });

      this.input.addEventListener("input", () => { this.autosize(); this.syncAct(); });
      this.input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && this.opts.enterToSend) { e.preventDefault(); this.send(); }
      });
      // Tapping send mustn't take focus from the input: the keyboard drops, the view resizes
      // under the finger and the tap only dismisses the keyboard. Same trick as the bubble menu.
      this.act.addEventListener("mousedown", (e) => { if (this.input === document.activeElement) e.preventDefault(); });
      this.act.addEventListener("click", () => {
        if (this.input.value.trim() || this.pending.length) this.send();
        else if (!this.running) this.startVoice();
      });
      // Stop is a hold, so a stray tap (the send under the same finger) can't kill the run.
      this.act.style.setProperty("--hold", STOP_HOLD + "ms");
      const release = () => {
        if (!this.holdT) return;
        clearTimeout(this.holdT); this.holdT = null;
        this.act.classList.remove("holding");
        this.toast("Hold to stop");
      };
      this.act.addEventListener("pointerdown", () => {
        if (!this.act.classList.contains("stop")) return;
        this.act.classList.add("holding");
        this.holdT = setTimeout(() => { this.holdT = null; this.act.classList.remove("holding"); this.abort(); }, STOP_HOLD);
      });
      for (const t of ["pointerup", "pointercancel", "pointerleave"]) this.act.addEventListener(t, release);
      this.act.addEventListener("contextmenu", (e) => { if (this.act.classList.contains("stop")) e.preventDefault(); });
      // Pinned = the reader is at the bottom. Any size change (panel resize, full screen, keyboard,
      // a row reflowing) keeps a pinned list on the latest message.
      this.pinned = true;
      // Only the reader scrolling up unpins: a pane shrinking under a pinned list (the composer
      // coming up mid-switch) also fires a scroll and used to drop the pin a few px from the end.
      let lastTop = 0;
      this.list.addEventListener("scroll", () => {
        const top = this.list.scrollTop, up = top < lastTop - 1;
        lastTop = top;
        if (!this.pinned || up) this.pinned = this.list.scrollHeight - top - this.list.clientHeight <= 2;
        this.syncJump();
        if (up) this.autoPages = 0;
        // A hidden list sits at 0 and re-fires here after every page: same loop as fillUp's.
        if (this.list.scrollTop < 200 && !document.hidden && this.list.clientHeight >= 40) this.loadOlder();
      });
      this.ro = new ResizeObserver(() => {
        if (this.hold != null) this.keepFrom(this.hold);
        else if (this.pinned) this.toBottom(true);
        else this.syncJump();
        if (this.selPlace) this.selPlace();
      });
      this.ro.observe(this.list);
      // Live events can be missed (app backgrounded, socket reconnect, turns sent from another
      // client), so every view re-syncs from history when it matters.
      this.syncT = null;
      this.onVis = () => { if (document.visibilityState === "visible") { this.resync(300); this.markRead(); if (this.running) this.askRun(); } };
      document.addEventListener("visibilitychange", this.onVis);
      this.offs.push(E.on("status", (p) => { if (p && p.state === "connected") { this.resync(800); this.flushUnsent(); if (this.running) this.askRun(); } }));
      this.jump.addEventListener("click", () => this.toBottom(true));
      this.list.addEventListener("click", (e) => {
        const link = e.target.closest && e.target.closest("a[href]");
        if (link && !this.selecting()) { e.preventDefault(); E.links.open(link.href); return; }
        const a = e.target.closest && e.target.closest("[data-audio]");
        if (a) { E.call("playAudio", { url: a.getAttribute("data-audio") }); return; }
        if (this.menuEl) { this.closeMenu(); return; }
        const img = e.target.closest && e.target.closest(".imgs img");
        if (img && img.src) { this.view(img.src, img._full); return; }
        const failed = e.target.closest && e.target.closest(".row.user .b.failed");
        if (failed && !this.selecting()) this.retry(failed.parentNode);
      });
      this.bindHold();

      this.offs.push(E.on("chat.delta", (p) => { if (this.isPrimary()) this.onDelta(p.text, p.runId); }));
      this.offs.push(E.on("chat.final", (p) => { if (this.isPrimary()) this.onFinal(p); }));
      this.offs.push(E.on("chat.reload", () => { if (this.isPrimary()) this.load(); }));
      this.offs.push(E.on("session.chat", (p) => this.onSession(p)));
      this.offs.push(E.on("session.tool", (p) => this.onTool(p)));
      // Rows written outside a chat run (background results, mirrored sends) only arrive this way.
      // Tool results and custom records never show as rows: a long run is mostly those, and each
      // would refetch the page. No role (older core) still counts.
      this.offs.push(E.on("session.message", (p) => { if (p && p.sessionKey === this.key && (!p.role || p.role === "user" || p.role === "assistant")) this.resync(400); }));
      this.offs.push(E.Who.onChange(() => { for (const r of this.list.children) if (r._spk && r._spk.key) r._spk.name = E.Who.name(r._spk.key, r._spk.name); this.relabel(); }));
      this.setSession(this.opts.sessionKey || null, this.opts.placeholder, this.opts.seed);
    }

    isPrimary() { return this.key === primaryKey(); }
    voiceAllowed() { return this.opts.voice !== false && this.isPrimary(); }
    startVoice() {
      if (!this.voiceAllowed()) return;
      E.call("haptic", { kind: "long" });
      E.call("call", { action: "start" });
    }

    // seed: a snapshot() of a view on this session (the same chat on a previous package
    // version); it paints at once and only a resync follows.
    setSession(key, placeholder, seed) {
      if ((key || primaryKey()) !== this.key) this.unsent.clear();
      this.key = key || primaryKey();
      this.input.placeholder = placeholder || "Message";
      this.syncAct();
      if (seed && seed.key === this.key) this.resume(seed);
      else this.load();
      this.markRead();
    }

    // What is on screen, enough for another view to pick up where this one is.
    snapshot() {
      const s = this.shown || { rows: [], pending: [] };
      // At the bottom counts as pinned: a panel resize mid-switch can clear the flag for a frame, and
      // a seed restored by distance would then sit a composer's height up from the latest message.
      return { key: this.key, rows: s.rows, pending: s.pending, older: this.older, pinned: this.pinned || this.atBottom(),
        fromBottom: this.list.scrollHeight - this.list.scrollTop, running: this.running, runId: this.runId };
    }
    resume(seed) {
      this.gen++;
      this.older = seed.older || null;
      this.paged = true; // the seed's cursor already points past what it shows
      this.fill(seed.rows || [], seed.pinned ? null : seed.fromBottom, seed.pending);
      // A snapshot's busy line is only as fresh as the moment it was taken: the run may have
      // ended while no view of this chat was listening. Show it, then take the gateway's word.
      if (seed.running) { this.setRunning(true, seed.runId); this.runAt = 0; this.askRun(); }
      this.resync(0);
    }

    // Tell the gateway this chat was seen. Throttled; skipped while the app is backgrounded.
    markRead() {
      if (document.hidden || !this.key || this.opts.readOnly) return;
      const now = Date.now();
      if (this.readAt && now - this.readAt < 2000) return;
      this.readAt = now;
      E.rpc("markRead", { sessionKey: this.key }).catch(() => { this.readAt = 0; });
    }

    // The panel is animating in (`done` settles when it ends). Whatever is on screen animates as is;
    // refetching, redrawing and paging back wait for the end, so no DOM rebuild, markdown pass or
    // forced layout lands mid-animation. A later call for the same job replaces the earlier one.
    settle(done) {
      const t = this.settling = {};
      this.deferred = this.deferred || new Map(); // a second settle keeps what the first parked
      const go = () => {
        if (this.settling !== t || !views.has(this)) return;
        this.settling = null;
        const jobs = this.deferred; this.deferred = null;
        // The first page before its sync, the sync before paging back on top of it.
        for (const k of ["load", "sync", "up"]) if (jobs.has(k)) jobs.get(k)();
      };
      Promise.resolve(done).then(go, go);
    }
    // True when the job was held for the end of the animation.
    later(name, fn) {
      if (!this.settling) return false;
      this.deferred.set(name, fn);
      return true;
    }

    destroy() {
      views.delete(this);
      this.dropDelta();
      if (this.unselect) this.unselect();
      clearTimeout(this.syncT);
      if (this.ro) this.ro.disconnect();
      document.removeEventListener("visibilitychange", this.onVis);
      for (const off of this.offs) off();
      this.offs = [];
      this.clearPending();
      this.root.remove();
    }

    addFiles(files) {
      for (const f of files) {
        if (this.pending.length >= MAX_ATTACH) { E.call("haptic", { kind: "long" }); break; }
        this.pending.push({ file: f, url: /^image\//.test(f.type) ? URL.createObjectURL(f) : null });
      }
      this.renderTray();
    }

    clearPending(keepUrls) {
      if (!keepUrls) for (const p of this.pending) if (p.url) URL.revokeObjectURL(p.url);
      this.pending = [];
      this.renderTray();
    }

    renderTray() {
      this.tray.innerHTML = "";
      this.pending.forEach((p, i) => {
        const d = document.createElement("div");
        d.className = "att";
        if (p.url) { const im = document.createElement("img"); im.src = p.url; d.appendChild(im); }
        else d.textContent = p.file.name || p.file.type;
        const x = document.createElement("button");
        x.className = "x"; x.textContent = "\u00d7"; x.setAttribute("aria-label", "Remove");
        x.addEventListener("click", () => {
          const [gone] = this.pending.splice(i, 1);
          if (gone && gone.url) URL.revokeObjectURL(gone.url);
          this.renderTray();
        });
        d.appendChild(x);
        this.tray.appendChild(d);
      });
      M.show(this.tray, this.pending.length > 0, "collapse");
      this.syncAct();
      if (this.pinned) this.toBottom(true);
    }

    // Full-screen image: pinch to zoom, drag to pan, double-tap toggles 2.5x at the tap point,
    // a plain tap (or back) closes it. full: optional () => Promise<src> of a sharper rendition,
    // swapped in once loaded while the thumbnail shows meanwhile.
    view(src, full) {
      const v = document.createElement("div");
      v.className = "cv-viewer";
      const im = document.createElement("img");
      im.src = src;
      im.draggable = false;
      if (full) full().then((hi) => {
        if (!v.isConnected || hi === src) return;
        const pre = new Image();
        pre.onload = () => { if (v.isConnected) im.src = hi; };
        pre.src = hi;
      }, () => {});
      v.appendChild(im);
      // Save / share the original. The bar swallows its own pointers so they never pan or close.
      const st = E.call("state") || {};
      if (Array.isArray(st.device) && st.device.includes("mediaExport")) {
        const bar = document.createElement("div");
        bar.className = "vbar";
        const msg = document.createElement("span");
        msg.className = "vmsg"; msg.hidden = true;
        let msgT = null;
        const say = (t) => { msg.textContent = t; msg.hidden = false; clearTimeout(msgT); msgT = setTimeout(() => { msg.hidden = true; }, 1800); };
        const btn = (icon, label, action) => {
          const b = document.createElement("button");
          b.innerHTML = MI(icon); b.setAttribute("aria-label", label);
          b.addEventListener("click", () => {
            b.disabled = true;
            Promise.resolve(full ? full().catch(() => src) : src).then((u) => {
              const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(u || ""));
              if (!m) throw new Error("no data");
              return E.rpc("mediaExport", { action, data: m[2], mimeType: m[1], name: "eyrie_" + new Date().toISOString().replace(/\D/g, "").slice(0, 14) }, 60000);
            }).then(() => { if (action === "save") say("Saved to Pictures/Eyrie"); }, (e) => say((label) + " failed" + (e && e.message ? ": " + e.message : "")))
              .finally(() => { b.disabled = false; });
          });
          return b;
        };
        bar.append(msg,
          btn('<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>', "Save", "save"),
          btn('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>', "Share", "share"));
        for (const t of ["pointerdown", "pointerup", "pointercancel"]) bar.addEventListener(t, (e) => e.stopPropagation());
        v.appendChild(bar);
      }
      document.body.appendChild(v);
      M.enter(v, "fade", { duration: 200 });
      let k = 1, tx = 0, ty = 0;
      const pts = new Map();
      let g = null, moved = false, lastTap = 0, tapT = null;
      // The untransformed layout box. Not a rect minus tx: the rect shows the transform last
      // applied (or mid-ease), so once tx moves ahead of it the clamp re-centres off a stale
      // origin and the picture shakes under the finger.
      const base = () => ({ x: im.offsetLeft, y: im.offsetTop, w: im.offsetWidth, h: im.offsetHeight });
      const apply = (ease) => { im.classList.toggle("ease", !!ease); im.style.transform = `translate(${tx}px,${ty}px) scale(${k})`; };
      // Keep the image covering the screen where it can; centre it on an axis where it can't.
      const clampPan = () => {
        const b = base(), W = window.innerWidth, H = window.innerHeight;
        const w = b.w * k, h = b.h * k;
        tx = w <= W ? (W - w) / 2 - b.x : Math.min(-b.x, Math.max(W - w - b.x, tx));
        ty = h <= H ? (H - h) / 2 - b.y : Math.min(-b.y, Math.max(H - h - b.y, ty));
      };
      // Scale to k2 keeping screen point (px,py) fixed.
      const zoomAt = (k2, px, py) => {
        const b = base();
        k2 = Math.max(1, Math.min(6, k2));
        const ix = (px - b.x - tx) / k, iy = (py - b.y - ty) / k;
        k = k2; tx = px - b.x - ix * k; ty = py - b.y - iy * k;
      };
      const mid = () => { const a = [...pts.values()]; return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1 }; };
      const start = () => {
        if (pts.size >= 2) { const m = mid(); g = { pinch: true, d: m.d, k, mx: m.x, my: m.y }; }
        else if (pts.size === 1) { const p = [...pts.values()][0]; g = { pinch: false, x: p.x, y: p.y, tx, ty }; }
        else g = null;
      };
      v.addEventListener("pointerdown", (e) => {
        try { v.setPointerCapture(e.pointerId); } catch (_) {}
        if (pts.size === 0) moved = false;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
        start();
      });
      v.addEventListener("pointermove", (e) => {
        const p = pts.get(e.pointerId);
        if (!p || !g) return;
        p.x = e.clientX; p.y = e.clientY;
        if (Math.hypot(p.x - p.sx, p.y - p.sy) > 8) moved = true;
        if (g.pinch && pts.size >= 2) {
          const m = mid();
          zoomAt(g.k * m.d / g.d, m.x, m.y);
          tx += m.x - g.mx; ty += m.y - g.my; g.mx = m.x; g.my = m.y;
          apply(false);
        } else if (!g.pinch && k > 1) {
          tx = g.tx + p.x - g.x; ty = g.ty + p.y - g.y;
          clampPan(); apply(false);
        }
      });
      const up = (e) => {
        if (!pts.delete(e.pointerId)) return;
        if (pts.size === 0) {
          if (k < 1.05) { k = 1; tx = 0; ty = 0; } else clampPan();
          apply(true);
          if (!moved && e.type === "pointerup") {
            const now = Date.now();
            if (now - lastTap < 300) {
              clearTimeout(tapT); lastTap = 0;
              if (k > 1) { k = 1; tx = 0; ty = 0; } else { zoomAt(2.5, e.clientX, e.clientY); clampPan(); }
              apply(true);
            } else {
              lastTap = now;
              tapT = setTimeout(() => { if (k === 1) close(); }, 300);
            }
          }
        }
        start();
      };
      v.addEventListener("pointerup", up);
      v.addEventListener("pointercancel", up);
      // .closing: it lingers while fading out, but back handling must not see it any more.
      const close = () => { v.classList.add("closing"); M.exit(v, "fade"); if (E.syncBack) E.syncBack(); };
      v._close = close;
      if (E.syncBack) E.syncBack();
    }

    autosize() {
      this.input.style.height = "auto";
      if (!this.input.value) return; // empty: placeholder must not drive height
      this.input.style.height = Math.min(120, (window.innerHeight - (parseFloat(getComputedStyle(this.input).getPropertyValue("--ime")) || 0)) * 0.22, this.input.scrollHeight + 2) + "px";
    }

    syncAct() {
      const has = !!this.input.value.trim() || !!(this.pending && this.pending.length);
      const stop = !has && !!this.running;
      const mic = !has && !stop && this.voiceAllowed();
      if (!stop && this.holdT) { clearTimeout(this.holdT); this.holdT = null; this.act.classList.remove("holding"); }
      // The button's look changes with its mode only: no rewrite (and repaint) per keystroke.
      const sig = (stop ? "s" : mic ? "m" : "t") + (has ? 1 : 0);
      if (sig !== this.actSig) {
        this.actSig = sig;
        this.act.innerHTML = stop ? ICON_STOP : mic ? ICON_MIC : ICON_SEND;
        this.act.classList.toggle("stop", stop);
        this.act.setAttribute("aria-label", stop ? "Hold to stop" : mic ? "Voice" : "Send");
        this.act.style.opacity = !has && !mic && !stop ? ".45" : "";
      }
    }

    // Keep the latest message in view across a layout change (full screen, font/padding switch):
    // content reflow does not resize the list box, so the ResizeObserver alone can miss it.
    holdBottom(ms) {
      if (!this.pinned && !this.atBottom()) return;
      const end = performance.now() + (ms || 400);
      const tick = () => { this.list.scrollTop = this.list.scrollHeight; this.pinned = true; if (performance.now() < end) requestAnimationFrame(tick); else this.syncJump(); };
      tick();
    }

    // Scroll to one stored message (`id`, else the newest containing `text`), paging back until it
    // is loaded, and flash it. Without either in reach, the first row at or after `ts` stands in.
    // Gives up after ~20 pages.
    reveal(at, tries) {
      if (!at || (!at.id && !at.ts && !at.text)) return;
      tries = tries || 0;
      if (!tries) this._revealPages = 0;
      const key = this.key;
      const again = (ms) => setTimeout(() => { if (this.key === key) this.reveal(at, tries + 1); }, ms);
      if (!this.shown || this.loadingOlder) { if (tries < 400) again(100); return; }
      const rows = Array.from(this.list.children).filter((r) => r.classList.contains("row"));
      let hit = at.id ? rows.find((r) => r._id === at.id) : null;
      const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!hit && at.text) { const want = norm(at.text); for (let i = rows.length - 1; i >= 0 && !hit; i--) if (norm(rows[i]._text).includes(want)) hit = rows[i]; }
      const oldest = rows.find((r) => r._ts);
      const passed = at.ts && oldest && oldest._ts <= at.ts;
      if (!hit && this.older && !passed && this._revealPages++ < 20) { this.loadOlder(); again(100); return; }
      // Painted from cache, cursor not in yet: wait for the sync rather than settle for this page.
      if (!hit && !this.older && this.synced === false && tries < 400) { again(100); return; }
      if (!hit && at.ts) hit = rows.find((r) => r._ts >= at.ts) || rows[rows.length - 1];
      if (!hit) return;
      this.pinned = false;
      hit.scrollIntoView({ block: "center" });
      hit.classList.add("hl");
      setTimeout(() => hit.classList.remove("hl"), 2600);
      this.syncJump();
    }

    atBottom() { return this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 60; }
    toBottom(force) {
      if (force || this.atBottom()) { this.list.scrollTop = this.list.scrollHeight; this.pinned = true; }
      this.syncJump();
    }
    syncJump() { M.show(this.jump, !this.atBottom(), "pop"); }
    // Place the reader `fromBottom` px above the end. A list not laid out yet (its panel still
    // hidden) can't hold a scroll offset, so the anchor waits for the first real size.
    keepFrom(fromBottom) {
      if (!this.list.clientHeight) { this.hold = fromBottom; return; }
      this.hold = null;
      this.list.scrollTop = this.list.scrollHeight - fromBottom;
      this.syncJump();
      this.fillUp();
    }

    placeholderRow(text) {
      if (this.unselect) this.unselect();
      this.list.innerHTML = "";
      const e = document.createElement("div");
      e.className = "empty";
      e.textContent = text;
      this.list.appendChild(e);
    }

    cachedRows() {
      return this.isPrimary() ? (E.call("loadHistory", { limit: this.opts.limit || 200 }) || []) : [];
    }

    // What to show without the harness: the primary session's own store (it also holds turns
    // queued offline), else the last latest page native kept for this session. Null = nothing
    // kept, so the caller says it couldn't load rather than showing an empty chat.
    cachedPage() {
      if (this.isPrimary()) return { rows: this.cachedRows(), pending: [] };
      if (this.opts.fetch || ((E.call("state") || {}).protocol || 0) < 5) return null;
      const p = (E.call("historyCached", { sessionKey: this.key }) || {}).page;
      return p ? { rows: p.messages || [], pending: p.pending || [] } : null;
    }

    // The gateway is the source of truth. The native cache only lends voice clips (audioUrl)
    // to matching primary rows; offline, the latest page falls back to the cached one.
    fetchRows(cursor, hops) {
      const args = { sessionKey: this.key, limit: this.opts.limit || 60 };
      if (cursor) args.cursor = cursor;
      return (this.opts.fetch ? this.opts.fetch(cursor) : E.rpc("history", args)).then((d) => {
        const rows = (d && d.messages) || [];
        if (this.isPrimary()) {
          const clips = new Map();
          for (const c of this.cachedRows()) if (c.audioUrl) clips.set(c.role + "\u0000" + c.content, c.audioUrl);
          for (const r of rows) { const u = clips.get(r.role + "\u0000" + r.content); if (u) r.audioUrl = u; }
        }
        // Accepted input still waiting for a turn; only the latest page carries it.
        const pending = cursor ? [] : ((d && d.pending) || []);
        const older = (d && d.olderCursor) || null;
        // Under textOnly, a long tool burst at the tail can shrink the latest raw page to 0 rows.
        // Walk back up to 6 pages so an active run never hides its own triggering turn.
        const left = hops == null ? (cursor ? 0 : 6) : hops;
        if (rows.length === 0 && older && left > 0) {
          return this.fetchRows(older, left - 1).then((n) => ({ rows: n.rows, pending, older: n.older, offline: n.offline }));
        }
        return { rows, pending, older };
      }, (e) => {
        const c = cursor ? null : this.cachedPage();
        if (c) return { rows: c.rows, pending: c.pending, older: null, offline: true };
        throw e;
      });
    }

    load() {
      const gen = ++this.gen;
      this.dropDelta();
      this.stream = null;
      this.setRunning(false);
      this.older = null;
      this.loadingOlder = false;
      this.paged = false;
      this.autoPages = 0;
      this.pinned = true;
      // False until the gateway's latest page has answered: a cache paint has no paging cursor yet.
      this.synced = false;
      const cached = this.cachedPage();
      // Cache on screen: the fresh page goes through resync's diff, so an unchanged chat isn't
      // torn down and rebuilt under the reader.
      if (cached) { this.fill(cached.rows, null, cached.pending); this.resync(0); return; }
      this.placeholderRow("Loading\u2026");
      const key = this.key;
      this.fetchRows()
        .then((r) => {
          const show = () => { if (gen === this.gen && key === this.key && !this.stream) { this.older = r.older; this.synced = true; this.fill(r.rows, null, r.pending); } };
          if (!this.later("load", show)) show();
        })
        .catch((e) => { if (gen === this.gen) this.placeholderRow("Couldn\u2019t load: " + e.message); });
    }

    // Scrolled near the top: fetch the page before the oldest shown row and keep the reader in place.
    loadOlder() {
      if (!this.older || this.loadingOlder) return;
      const gen = this.gen, key = this.key, cursor = this.older;
      this.loadingOlder = true;
      const spin = document.createElement("div");
      spin.className = "older";
      spin.textContent = "Loading earlier\u2026";
      this.list.insertBefore(spin, this.list.firstChild);
      this.fetchRows(cursor).then((r) => {
        spin.remove();
        if (gen !== this.gen || key !== this.key) return;
        this.older = r.older;
        this.paged = true;
        const fromBottom = this.list.scrollHeight - this.list.scrollTop;
        // append() drops the placeholder; take it out first so `first` stays a live anchor.
        const empty = this.list.querySelector(".empty");
        if (empty) empty.remove();
        const first = this.list.firstChild;
        for (const m of r.rows) this.list.insertBefore(this.append(m), first);
        if (this.shown) this.shown.rows = r.rows.concat(this.shown.rows);
        this.dropCarried();
        this.list.scrollTop = this.list.scrollHeight - fromBottom;
        requestAnimationFrame(() => { if (gen === this.gen) this.fillUp(); });
      }).catch(() => { spin.remove(); }).finally(() => { if (gen === this.gen) this.loadingOlder = false; });
    }

    setRunning(on, runId) {
      this.running = !!on;
      this.runId = on ? (runId || this.runId || null) : null;
      if (on) this.runAt = Date.now(); else this.tools.clear();
      this.syncAct();
      this.syncBusy();
    }

    // Moments a run's end can have passed unheard (a restored view, a reconnect, back from the
    // background): ask the gateway whether the run shown is still live.
    async askRun() {
      if (!this.running) return;
      const key = this.key;
      let hit;
      try {
        // Session search matches raw keys (no `@gateway/` prefix); its row carries hasActiveRun.
        const d = await E.rpc("sessions", { search: key.replace(/^@[^/]+\//, ""), limit: 5, subagents: true });
        hit = ((d && d.sessions) || []).find((s) => s.key === key);
      } catch (_) {}
      if (key !== this.key || !this.running) return;
      if (hit && typeof hit.running === "boolean") this.settleRun(hit.running);
    }
    settleRun(live) {
      if (!this.running) return;
      if (live || Date.now() - (this.runAt || 0) < RUN_GRACE_MS) return;
      // The run is over and its end never came: settle what is shown, then take the record's word.
      if (this.deltaRaf) { this.dropDelta(); this.paintDelta(); }
      if (this.stream) { this.stream.querySelector(".b").classList.remove("stream"); this.stream = null; }
      this.setRunning(false);
      this.resync(0);
    }

    // Tool activity for this session (any client's run): drives the "using …" line.
    onTool(p) {
      if (!p || p.sessionKey !== this.key) return;
      const id = toolKey(String(p.toolCallId || p.name || "?"));
      if (this.running) this.runAt = Date.now();
      if (p.phase === "start") {
        if (!this.running) this.setRunning(true, p.runId);
        this.tools.set(id, p.name || "tool");
      } else if (p.phase === "result" || p.phase === "error" || p.phase === "end") {
        this.tools.delete(id);
      } else return;
      this.syncBusy();
    }

    syncBusy() {
      const names = Array.from(this.tools.values());
      const show = this.running && (names.length > 0 || !this.stream);
      if (show) this.busyText.textContent = names.length ? toolLabel(names[names.length - 1]) + (names.length > 1 ? " +" + (names.length - 1) : "") : "thinking";
      const was = !this.busy.hidden && !this.busy._mExit;
      M.show(this.busy, show, "collapse");
      if (show !== was && this.pinned) this.toBottom(true);
    }

    abort() {
      const runId = this.runId;
      E.call("haptic", {});
      E.rpc("abort", Object.assign({ sessionKey: this.key }, runId ? { runId } : {}))
        .then(() => this.resync(1200))
        .catch((e) => this.append({ role: "system", content: "\u26a0 stop failed: " + e.message }));
      // The gateway answers with an `aborted` chat event; clear locally too in case it is missed.
      setTimeout(() => {
        if (this.runId !== runId && runId) return;
        // The stopped reply stays as it stands: paint its last text first.
        if (this.deltaRaf) { this.dropDelta(); this.paintDelta(); }
        if (this.stream) { this.stream.querySelector(".b").classList.remove("stream"); this.stream = null; }
        this.setRunning(false);
      }, 2500);
    }

    // Re-read history and redraw only if it differs from what is shown. Mid-stream, rows the run
    // has already recorded (sends from inside a long turn) still land; the live row stays last.
    resync(delay) {
      clearTimeout(this.syncT);
      this.syncT = setTimeout(() => {
        if (this.later("sync", () => this.resync(0))) return;
        // A redraw would drop an open selection: catch up once it ends.
        if (this.unselect) { this.syncLater = true; return; }
        const gen = this.gen, key = this.key;
        this.fetchRows().then(({ rows, pending = [], older, offline }) => {
          if (gen !== this.gen || key !== this.key) return;
          this.synced = true;
          // A row shown live (streamed final, own send) lacks only its record id: that alone is
          // patched onto it below rather than redrawing the whole list.
          const vis = rows.filter((r) => String(r.content || "").trim() || (r.images && r.images.length));
          const want = vis.map((r) => r.role + "\u0000" + String(r.content || "") + "\u0000" + ((r.images && r.images.length) || 0) + "\u0000" + (r.replyTo ? 1 : 0) + "\u0000" + (r.sender ? speakerOf(r.sender).id : ""));
          const live = Array.from(this.list.querySelectorAll(".row.user, .row.assistant, .row.system"))
            .filter((r) => r !== this.stream && !r.classList.contains("carried") && !r.querySelector(".b.pending, .b.failed"));
          const have = live.map((r) => (r.classList.contains("assistant") ? "assistant" : r.classList.contains("ev") ? "user" : r.classList.contains("system") ? "system" : "user") + "\u0000" + r._text + "\u0000" + (r._imgs || 0) + "\u0000" + (r._q || 0) + "\u0000" + (r._from || ""));
          // Older pages may be loaded above the latest one: compare only the tail.
          const off = Math.max(0, have.length - want.length);
          const tail = have.slice(off);
          const queued = Array.from(this.list.querySelectorAll(".row.queued")).map((r) => r._text);
          const sameQueue = queued.length === pending.length && pending.every((p, i) => String(p.content || "") === queued[i]);
          if (sameQueue && (want.length > 0 || have.length === 0) && want.length === tail.length && want.every((w, i) => w === tail[i])) {
            vis.forEach((r, i) => { const row = live[off + i]; if (r.id) row._id = r.id; if (r.timestamp) row._ts = r.timestamp; });
            this.dropCarried();
            // A cache paint has no cursor yet: take the latest page's and page back if short.
            if (!this.paged && !offline && older && !this.older) { this.older = older; this.fillUp(); }
            return;
          }
          // The cache is never newer than the screen: offline, only fill a view that shows nothing.
          if (offline && (!this.pinned || this.list.querySelector(".row.user, .row.assistant"))) return;
          const keep = this.hold != null ? this.hold : this.pinned ? null : this.list.scrollHeight - this.list.scrollTop;
          this.older = older;
          this.fill(rows, keep, pending);
        }).catch(() => { if (gen === this.gen && key === this.key) this.synced = true; });
      }, delay || 0);
    }

    // A carried send stands in for a turn the record lacks. History pages count raw records, so
    // after a tool-heavy run the turn sits on an older page: once any page on screen shows it,
    // the stand-in goes (else it reads as the latest message, twice).
    dropCarried() {
      const carried = this.list.querySelectorAll(".row.carried");
      if (!carried.length) return;
      const real = Array.from(this.list.querySelectorAll(".row.user:not(.carried)"));
      for (const c of carried) {
        if (!real.some((r) => r._text === c._text && r._ts >= c._ts - 120000)) continue;
        dropSent(this.key, c._text);
        c.remove();
      }
    }

    // keepFromBottom: restore the reader's distance from the bottom instead of jumping down.
    // pending: accepted input not yet in the record, shown dimmed after it in accepted order.
    fill(rows, keepFromBottom, pending) {
      this.shown = { rows, pending: pending || [] };
      if (this.unselect) this.unselect();
      this.list.innerHTML = "";
      // A latest page of only tool records has nothing to show, but older pages may: no "empty" then.
      if (!rows.length && !(pending && pending.length) && !this.older) this.placeholderRow(this.opts.emptyText || "No messages yet.");
      for (const r of rows) this.append(r);
      for (const p of pending || []) {
        const row = this.append(p);
        row.classList.add("queued");
        const b = row.querySelector(".b");
        if (b) b.classList.add("pending");
      }
      // Render persisted system/error notices not yet in history, in chronological order.
      for (const n of settleNotices(this.key, rows)) {
        const row = this.append({ role: "system", content: n.content, timestamp: n.at, error: n.content.startsWith("\u26a0") });
        row.classList.add("carried");
        const after = Array.from(this.list.querySelectorAll(".row.user, .row.assistant, .row.system")).find((r) => r !== row && !r.classList.contains("carried") && r._ts > n.at);
        if (after) this.list.insertBefore(row, after);
      }
      const ownIds = new Set(Array.from(this.unsent).map((r) => r._outboxId).filter(Boolean));
      const ownTexts = new Set(Array.from(this.unsent).map((r) => r._text));
      const queuedText = new Set((pending || []).map((p) => String(p.content || "")));
      for (const e of settleOutbox(this.key, rows)) {
        if (ownIds.has(e.id)) continue;
        const text = String(e.text || "");
        if (e.status === "sent") {
          if (ownTexts.has(text) || queuedText.has(text)) continue;
          const row = this.append({ role: "user", content: text, timestamp: e.at, files: e.files });
          row.classList.add("carried"); // outside resync's diff until the record has it
          const after = Array.from(this.list.querySelectorAll(".row.user, .row.assistant")).find((r) => r !== row && !r.classList.contains("carried") && r._ts > e.at);
          if (after) this.list.insertBefore(row, after);
        } else if (e.status === "pending" && !queuedText.has(text)) {
          const row = this.append({ role: "user", content: text, timestamp: e.at, replyTo: e.replyTo, files: e.files });
          row._outboxId = e.id;
          row._send = { id: e.id, text, replyToId: e.replyToId };
          const b = row.querySelector(".b");
          if (b) b.classList.add("pending");
        } else if (e.status === "failed") {
          const row = this.append({ role: "user", content: text, timestamp: e.at, replyTo: e.replyTo, files: e.files });
          row._outboxId = e.id;
          row._send = { id: e.id, text, replyToId: e.replyToId };
          row._offline = !!e.offline;
          this.unsent.add(row);
          const b = row.querySelector(".b");
          if (b) {
            b.classList.add("failed");
            const meta = b.querySelector(".meta:last-child");
            if (meta) meta.textContent = e.offline ? "not sent \u00b7 sends when back online" : "not sent \u00b7 " + (e.err || "failed") + " \u00b7 tap to retry";
          }
        }
      }
      for (const row of this.unsent) if (!row.isConnected) this.list.appendChild(row);
      if (this.stream) this.list.appendChild(this.stream);
      if (keepFromBottom != null) { this.pinned = false; this.keepFrom(keepFromBottom); return; }
      this.pinned = true;
      // Layout may still be settling (panel animating in, fonts); stay pinned through it.
      this.toBottom(true);
      requestAnimationFrame(() => { if (this.pinned) this.toBottom(true); this.fillUp(); });
    }

    // A page of records can hold few visible rows (a long run is mostly tool records). With nothing
    // to scroll, the near-top trigger never fires, so keep paging back until the list overflows.
    // Same at the top: a page with no visible rows leaves scrollTop at 0, and a list already at 0
    // fires no further scroll event, so paging would stall there with older history left.
    // Only for a list that is laid out and on screen: a hidden one (collapsed head, page in the
    // background, screen off) measures 0 tall, always looks short, and would page back through
    // the whole history after every redraw (12-12: ~1 GB over mobile data in an evening). Capped
    // too: past AUTO_PAGES only the reader's own scroll asks for more.
    fillUp() {
      if (this.later("up", () => this.fillUp())) return;
      if (!this.older || document.hidden || !this.list.isConnected || this.list.clientHeight < 40) return;
      if ((this.autoPages || 0) >= AUTO_PAGES) return;
      if (this.list.scrollHeight <= this.list.clientHeight + 200 || this.list.scrollTop < 200) { this.autoPages = (this.autoPages || 0) + 1; this.loadOlder(); }
    }

    append(m) {
      const empty = this.list.querySelector(".empty");
      if (empty) empty.remove();
      const content = String(m.content || "");
      const row = document.createElement("div");
      if (m.role === "user" && content.startsWith(EVENT_PREFIX)) {
        // Still a user record: resync's diff counts it like one (ev), or every page holding it redraws.
        row.className = "row system ev";
        row._text = content;
        let label = "event";
        try { const j = JSON.parse(content.slice(EVENT_PREFIX.length)); label = (j.instance || j.module) + " \u00b7 " + j.event; } catch (_) {}
        row.innerHTML = '<span class="chip"></span>';
        row.firstChild.textContent = "\u26a1 " + label;
      } else if (m.role === "system") {
        const isErr = !!m.error || content.startsWith("\u26a0");
        row.className = "row system" + (isErr ? " err" : "");
        row._text = content;
        row._ts = m.timestamp || 0;
        if (m.id) row._id = m.id;
        row.innerHTML = '<span class="chip"></span>';
        const chip = row.firstChild;
        chip.textContent = content;
        if (content.length > 200) chip.classList.add("clamp");
        chip.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (chip.classList.contains("clamp")) { chip.classList.remove("clamp"); return; }
          this.copy(content);
        });
      } else {
        row.className = "row " + (m.role === "user" ? "user" : "assistant");
        const b = document.createElement("div");
        b.className = "b";
        const fw = m.role === "user" ? fwdSplit(content) : null;
        const card = !fw && notice(m);
        if (card) b.appendChild(card); else b.innerHTML = md(fw ? fw.body : content);
        if (fw) { const l = document.createElement("div"); l.className = "fw"; l.textContent = "\u21aa Forwarded from " + fw.from; b.insertBefore(l, b.firstChild); }
        if (m.replyTo) b.insertBefore(quote(m.replyTo), b.firstChild);
        const imgs = m.images || [];
        if (imgs.length) {
          const box = document.createElement("div");
          box.className = "imgs";
          for (const im of imgs) {
            const el = document.createElement("img");
            if (imgs.length > 1) el.className = "multi";
            // Loading: an empty alt keeps the broken-image glyph away; the shimmer holds the slot.
            el.alt = "";
            el.classList.add("ld");
            // A pinned list stays at the end as the image takes its real height.
            el.addEventListener("load", () => { el.classList.remove("ld"); el.alt = "image"; if (this.pinned && el.isConnected) this.toBottom(true); }, { once: true });
            el.addEventListener("error", () => { if (el.classList.contains("ld")) { const ph = document.createElement("span"); ph.className = "ph"; ph.textContent = "\ud83d\uddbc image"; el.replaceWith(ph); } }, { once: true });
            if (im.src) el.src = im.src;
            else if (im.url) el.src = im.url;
            else if (im.artifactId || im.ref) {
              const key = this.key;
              let orig = null;
              el._full = () => orig || (orig = media(key, im, 0).catch((e) => { orig = null; throw e; }));
              el.addEventListener("load", () => sharpen(el, el._full), { once: true });
              const now = thumbNow(key, im);
              if (now) el.src = now;
              else thumb(key, im).then((src) => { el.src = src; }, () => {
                const ph = document.createElement("span"); ph.className = "ph"; ph.textContent = "\ud83d\uddbc image"; el.replaceWith(ph);
              });
            } else { const ph = document.createElement("span"); ph.className = "ph"; ph.textContent = "\ud83d\uddbc image"; box.appendChild(ph); continue; }
            box.appendChild(el);
          }
          b.insertBefore(box, b.firstChild);
          if (!content.trim()) b.classList.add("only-img");
        }
        for (const f of m.files || []) {
          const chip = document.createElement("div");
          chip.className = "meta";
          chip.textContent = "\ud83d\udcce " + f;
          b.appendChild(chip);
        }
        if (m.audioUrl) {
          const p = document.createElement("span");
          p.className = "play";
          p.setAttribute("data-audio", m.audioUrl);
          p.textContent = "\u25b6 play";
          b.appendChild(document.createElement("br"));
          b.appendChild(p);
        }
        const meta = document.createElement("div");
        meta.className = "meta";
        meta.textContent = time(m.timestamp);
        b.appendChild(meta);
        row.appendChild(b);
        row._text = content;
        row._body = fw ? fw.body : content;
        row._imgs = imgs.length;
        row._id = m.id || null;
        row._ts = m.timestamp || 0;
        row._q = m.replyTo ? 1 : 0;
        // Any row with a sender speaks for it (forwarded input, automations, other agents), whatever
        // its role; only a sender naming this very session is the session itself.
        if (m.sender && m.sender.session !== this.key) {
          const sp = speakerOf(m.sender);
          row._from = sp.id;
          row._spk = sp;
          row.classList.add("from");
        } else if (m.role !== "user") row._spk = { id: "self", key: this.key, name: null };
      }
      this.list.appendChild(row);
      this.relabelSoon();
      return row;
    }

    // Speaker headers: a row whose speaker differs from the last other-than-you speaker above it
    // gets the speaker's avatar and name. One pass after a batch of appends/prepends.
    relabelSoon() {
      if (this._relabel) return;
      this._relabel = true;
      Promise.resolve().then(() => { this._relabel = false; this.relabel(); });
    }
    // The session got its real name after mounting (a key-only open, a rename).
    retitle(title) {
      if (!title || this.opts.title === title) return;
      const ph = this.input && this.input.placeholder === "Message " + this.opts.title + "\u2026";
      this.opts.title = title;
      if (ph) this.input.placeholder = "Message " + title + "\u2026";
      this.relabel();
    }
    relabel() {
      let last = null;
      const title = this.opts.title || "";
      for (const row of this.list.children) {
        const sp = row._spk;
        let want = null;
        if (sp && sp.id !== last) want = sp;
        if (sp) last = sp.id;
        const cur = row.firstChild && row.firstChild.classList && row.firstChild.classList.contains("who") ? row.firstChild : null;
        if (!want) { if (cur) cur.remove(); row.classList.remove("hh"); continue; }
        const key = want.key || this.key;
        const name = want.name || E.Who.name(key, title || "Assistant");
        if (cur && cur._sig === want.id + "\u0000" + name) continue;
        const h = cur || document.createElement("div");
        h.className = "who";
        h.innerHTML = '<div class="av"></div><span></span>';
        h.lastChild.textContent = name;
        E.Who.avatar(h.firstChild, want.key || (want.id === "self" ? this.key : ""), name);
        h._sig = want.id + "\u0000" + name;
        if (!cur) row.insertBefore(h, row.firstChild);
        row.classList.add("hh");
      }
    }

    // Deltas can outrun frames: the bubble renders the latest text once per frame.
    onDelta(text, runId) {
      if (!this.running || (runId && runId !== this.runId)) this.setRunning(true, runId);
      else this.runAt = Date.now();
      if (!this.stream) {
        this.stream = this.append({ role: "assistant", content: "" });
        this.stream.hidden = true;
        this.stream.querySelector(".b").classList.add("stream");
        this.syncBusy();
      }
      this.deltaText = String(text || "");
      if (!this.deltaRaf) this.deltaRaf = requestAnimationFrame(() => { this.deltaRaf = 0; this.paintDelta(); });
      if (this.opts.onActivity) this.opts.onActivity("delta");
    }
    paintDelta() {
      if (!this.stream) return;
      const follow = this.atBottom();
      this.stream.querySelector(".b").innerHTML = md(this.deltaText);
      this.stream.hidden = !this.deltaText.trim(); // a turn that so far only ran tools
      if (follow) this.toBottom(true); else this.syncJump();
    }
    dropDelta() { if (this.deltaRaf) { cancelAnimationFrame(this.deltaRaf); this.deltaRaf = 0; } }

    onFinal(p) {
      const follow = this.atBottom();
      // `MEDIA:` reply lines become images when history reloads (resync below); keep them out of the text.
      const content = p.role === "user" ? String(p.content || "") : String(p.content || "").replace(/^[ \t]*MEDIA:[^\n]*\n?/gim, "");
      const streamed = p.role !== "user" && this.stream;
      if (streamed) { this.dropDelta(); this.stream.remove(); this.stream = null; }
      if (p.role !== "user") this.setRunning(false);
      if (!content.trim()) return;
      if (p.role === "user") {
        // A send we already showed optimistically comes back as a final: settle it instead.
        const mine = Array.from(this.list.querySelectorAll(".row.user .b.pending")).find(b => b.parentNode._text === content);
        if (mine) { mine.classList.remove("pending"); mine.parentNode.classList.remove("queued"); return; }
      }
      if (p.role === "system") noteNotice(this.key, content, p.timestamp || Date.now());
      const row = this.append(p);
      if (!streamed) M.enter(row, "up");
      if (follow || p.role === "user") this.toBottom(true); else this.syncJump();
      if (this.opts.onActivity) this.opts.onActivity(p.role === "user" ? "user" : "final");
      if (p.role !== "user") { this.resync(1500); this.markRead(); }
    }

    onSession(p) {
      if (!p || p.sessionKey !== this.key || this.isPrimary()) return;
      if (p.state === "delta") this.onDelta(p.text, p.runId);
      else if (p.state === "final") this.onFinal({ role: p.role || "assistant", content: p.text, timestamp: p.timestamp });
      else if (p.state === "error") {
        this.dropDelta();
        if (this.stream) { this.stream.remove(); this.stream = null; }
        this.setRunning(false);
        this.resync(1500);
        if (p.text) { const msg = "\u26a0 " + p.text; noteNotice(this.key, msg, p.timestamp || Date.now()); M.enter(this.append({ role: "system", content: msg, timestamp: p.timestamp || Date.now(), error: true }), "up"); }
        if (this.opts.onActivity) this.opts.onActivity("final");
      }
    }

    send() {
      const text = this.input.value.trim();
      const files = this.pending;
      if (!text && !files.length) return;
      this.input.value = "";
      this.input.dispatchEvent(new Event("input")); // lets the host drop its saved draft
      const rt = this.replyTo;
      this.clearReply();
      const replyToId = rt ? rt.id : undefined;
      const replyTo = rt ? { role: rt.role, content: rt.text } : undefined;
      if (files.length) { this.sendWithFiles(text, files, replyToId, replyTo); return; }
      this.sendText(text, replyToId, replyTo);
    }

    // Forward lands as a sent turn carrying its origin (see fwdText).
    sendForward(from, text) { if (String(text || "").trim()) this.sendText(fwdText(from, String(text).trim())); }

    // A text turn straight to the harness, composer untouched (send(), Forward).
    sendText(text, replyToId, replyTo) {
      const st = E.call("state") || {};
      if (this.isPrimary() && st.connected !== false) {
        this.setRunning(true, null);
        // Native echoes the user row through chat.final for the primary session (without the
        // quote; the resync after the reply redraws it from history).
        const res = E.call("sendChat", { text, replyToId });
        if (res && res.ok === false) {
          const { row, b } = this.showOwn({ role: "user", content: text, timestamp: Date.now(), replyTo }, true);
          row._send = { id: row._outboxId, text, replyToId };
          this.failOwn(b, res.error || "failed");
          return;
        }
        noteSent(this.key, { role: "user", content: text, timestamp: Date.now() });
        return;
      }
      const { row, b } = this.showOwn({ role: "user", content: text, timestamp: Date.now(), replyTo }, true);
      row._send = { id: row._outboxId, text, replyToId };
      if (this.isPrimary()) { this.failOwn(b, "offline"); return; }
      this.setRunning(true, null);
      this.deliverText(row, b);
    }

    // Hands an own text row to the harness. Bridge 3+ answers once the harness accepted (or
    // refused) it; older builds only say whether it was handed over.
    deliverText(row, b) {
      const job = row._send;
      this.unsent.add(row);
      const done = () => {
        this.unsent.delete(row);
        b.classList.remove("pending");
        if (row._outboxId) updateOutbox(row._outboxId, { status: "sent", err: undefined, offline: undefined });
      };
      if (this.isPrimary()) {
        const st = E.call("state") || {};
        if (st.connected === false) { this.failOwn(b, "offline"); return; }
        const res = E.call("sendChat", { text: job.text, replyToId: job.replyToId });
        if (res && res.ok === false) { this.failOwn(b, res.error || "failed"); return; }
        done();
        this.resync(4000);
        return;
      }
      if (((E.call("state") || {}).protocol || 0) >= 3) {
        E.rpc("sendChat", { text: job.text, sessionKey: this.key, replyToId: job.replyToId }, 30000)
          .then(() => { done(); this.resync(4000); }, (e) => this.failOwn(b, e.message || "failed"));
        return;
      }
      const res = E.call("sendChat", { text: job.text, sessionKey: this.key, replyToId: job.replyToId });
      if (!res || res.ok === false) this.failOwn(b, (res && res.error) || "offline");
      else setTimeout(done, 1500); // the gateway does not echo our user turns
    }

    // Back online: resend what failed for lack of a connection, oldest first. Other failures
    // (a timeout, a refusal) wait for a tap: the harness may have taken it, or will refuse again.
    flushUnsent() {
      const rows = Array.from(this.unsent).filter((r) => r._offline);
      rows.forEach((r, i) => setTimeout(() => { if (this.unsent.has(r)) this.retry(r); }, 600 + i * 400));
    }

    setReply(row) {
      if (!row || !row._id) return;
      const role = row.classList.contains("user") ? "user" : "assistant";
      this.replyTo = { id: row._id, role, text: row._text || "" };
      this.replyEl.querySelector("b").textContent = role === "user" ? "You" : "Assistant";
      this.replyEl.querySelector("span").textContent = (row._text || "").replace(/\s+/g, " ").slice(0, 200) || "\ud83d\uddbc image";
      M.show(this.replyEl, true, "collapse");
      this.input.focus();
      this.syncAct();
    }

    clearReply() {
      this.replyTo = null;
      M.show(this.replyEl, false, "collapse");
    }

    // Optimistic user row here and in every other view of the session.
    showOwn(msg, persistPending) {
      const rec = persistPending
        ? addOutbox(this.key, { text: msg.content || "", at: msg.timestamp || Date.now(), status: "pending", replyTo: msg.replyTo, files: msg.files })
        : noteSent(this.key, msg);
      for (const v of views) {
        if (v !== this && v.key === this.key) { M.enter(v.append(msg), "up"); if (v.pinned) v.toBottom(true); v.resync(4000); }
      }
      const row = this.append(msg);
      if (rec) row._outboxId = rec.id;
      M.enter(row, "up");
      const b = row.querySelector(".b");
      b.classList.add("pending");
      this.toBottom(true);
      return { row, b };
    }

    // Long-press a bubble: Copy / Forward / Select (and Retry when it failed). Forward hands the
    // text to opts.onForward; the host picks the target chat. The native text-selection
    // long-press is suppressed on bubbles; "Select" opens our own selection for partial copies.
    bindHold() {
      let t = null, x0 = 0, y0 = 0, opened = false, kb = false;
      const cancel = () => { if (t) { clearTimeout(t); t = null; } };
      // Focus alone doesn't mean the keyboard is up: Android's back/swipe hides the IME and the
      // input keeps focus. Both hosts shrink the page above the IME, so a height well under the
      // tallest seen at this width means it's showing.
      let fullW = 0, fullH = 0;
      const height = () => (window.visualViewport ? window.visualViewport.height : window.innerHeight);
      const track = () => {
        const w = window.innerWidth, h = height();
        if (w !== fullW) { fullW = w; fullH = h; } else if (h > fullH) fullH = h;
      };
      // Neither host shrinks the page any more: both feed --ime (app and floating window).
      const ime = () => parseFloat(getComputedStyle(this.root).getPropertyValue("--ime")) || 0;
      const kbUp = () => { track(); return ime() > 0 || fullH - height() > 120; };
      // Keyboard dismissed (back) with the input still focused: drop the focus too. Otherwise the
      // WebView re-raises the IME for it whenever its window regains focus (the overlay window
      // turns focusable again on the next touch, a hold included).
      let was = kbUp(), wasW = window.innerWidth;
      const onResize = () => {
        const up = kbUp(), w = window.innerWidth;
        // Same width only: a rotation or a host swap resets the baseline, that's not a dismiss.
        if (was && !up && w === wasW && document.activeElement === this.input) this.input.blur();
        was = up; wasW = w;
      };
      window.addEventListener("resize", onResize);
      this.offs.push(() => window.removeEventListener("resize", onResize));
      this.offs.push(E.on("insets", (p) => { if (!p || !p.moving) onResize(); }));
      this.list.addEventListener("touchstart", (e) => {
        const b = e.target.closest && e.target.closest(".row.user .b, .row.assistant .b");
        cancel(); opened = false; kb = document.activeElement === this.input && kbUp();
        if (!b || e.touches.length !== 1 || e.target.closest(".play, .imgs img")) return;
        const link = e.target.closest("a[href]");
        x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
        t = setTimeout(() => { t = null; opened = true; this.openMenu(b.parentNode, x0, y0, link && link.href); }, 480);
      }, { passive: true });
      this.list.addEventListener("touchmove", (e) => {
        if (t && Math.hypot(e.touches[0].clientX - x0, e.touches[0].clientY - y0) > 10) cancel();
      }, { passive: true });
      // The release that ends a hold mustn't tap: that moves focus off the input, drops the
      // keyboard, and the resize then closes the menu it just opened.
      this.list.addEventListener("touchend", (e) => { if (opened) { opened = false; e.preventDefault(); } cancel(); });
      this.list.addEventListener("touchcancel", cancel);
      // A tap on the chat (not a scroll, not a hold, not a link) lets go of the composer and the keyboard.
      this.list.addEventListener("click", (e) => {
        if (e.target.closest && e.target.closest("a, button, input, textarea, .play, .imgs img, .menu")) return;
        const s = window.getSelection && window.getSelection();
        if (s && !s.isCollapsed) return;
        if (document.activeElement === this.input) this.input.blur();
      });
      this.list.addEventListener("scroll", () => this.closeMenu(), { passive: true });
      // The system long-press fires ~100ms after our menu and clears focus natively (no
      // mousedown, nothing cancellable) before raising contextmenu. If the input had the keyboard
      // when the hold began, hand focus straight back so the keyboard and the menu both stay.
      this.input.addEventListener("focusout", (e) => {
        if (opened && kb && !e.relatedTarget) queueMicrotask(() => this.input.focus({ preventScroll: true }));
      });
      this.list.addEventListener("contextmenu", (e) => {
        const b = e.target.closest && e.target.closest(".row .b");
        if (b) e.preventDefault();
      });
    }

    selecting() {
      if (this.unselect) return true;
      const sel = window.getSelection && window.getSelection();
      return !!(sel && !sel.isCollapsed);
    }

    openMenu(row, x, y, href) {
      this.closeMenu();
      const b = row.querySelector(".b");
      if (!b) return;
      E.call("haptic", { kind: "long" });
      b.classList.add("held");
      const m = document.createElement("div");
      m.className = "menu";
      m.addEventListener("mousedown", (e) => e.preventDefault()); // tapping an item keeps the keyboard up
      const add = (label, fn) => {
        const btn = document.createElement("button");
        btn.innerHTML = MENU_ICONS[label] || label;
        btn.setAttribute("aria-label", label);
        btn.title = label;
        btn.addEventListener("click", (e) => { e.stopPropagation(); this.closeMenu(); fn(); });
        m.appendChild(btn);
      };
      if (href) {
        add("Copy link", () => this.copy(href));
        add(device().includes("openWith") ? "Open with" : "Open", () => E.links.open(href, { chooser: true }));
      }
      if (b.classList.contains("failed")) {
        add("Retry", () => this.retry(row));
        add("Discard", () => this.discardFailed(row));
      }
      if (row._id && !this.opts.readOnly) add("Reply", () => this.setReply(row));
      if ((row._text || "").trim()) {
        add("Copy", () => this.copy(row._body || row._text));
        if (this.opts.onForward) add("Forward", () => this.opts.onForward(row._body || row._text, this.opts.title || E.Who.name(this.key, "chat")));
        if (row !== this.stream && window.CSS && CSS.highlights) add("Select", () => this.selectIn(b, x, y));
      }
      if (!m.children.length) { b.classList.remove("held"); return; }
      this.root.appendChild(m);
      const box = this.root.getBoundingClientRect();
      const w = m.offsetWidth, h = m.offsetHeight;
      const left = Math.max(8, Math.min(x - box.left - w / 2, box.width - w - 8));
      let top = y - box.top - h - 14;
      if (top < 8) top = y - box.top + 18;
      m.style.left = left + "px";
      m.style.top = top + "px";
      this.menuEl = m;
      this.menuB = b;
      m.style.transformOrigin = (x - box.left - left) + "px " + (top < y - box.top ? "100%" : "0");
      M.enter(m, "pop", { duration: 180 });
    }

    closeMenu() {
      if (this.menuB) this.menuB.classList.remove("held");
      if (this.menuEl) M.exit(this.menuEl, "pop");
      this.menuEl = null; this.menuB = null;
    }

    // "Select" starts on the sentence under the long-press (the whole bubble when it wasn't on
    // text); two handles adjust it, the bar copies it or widens it to everything. Blink
    // shows its own handles and toolbar only for a selection made by touch, never one set from
    // script, so the selection is ours: a Range painted as a CSS highlight, kept inside the
    // bubble's text (not its quote, file chips, play link or time). A tap anywhere else ends it.
    selectIn(b, px, py) {
      for (const v of views) if (v.unselect) v.unselect();
      const SKIP = ".q, .meta, .play, .imgs";
      const ok = (n) => n && n.nodeType === 3 && b.contains(n) && !n.parentElement.closest(SKIP);
      const texts = [];
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (ok(n) && n.data.trim()) texts.push(n);
      if (!texts.length) return;
      const r = document.createRange();
      const all = () => { r.setStart(texts[0], 0); const z = texts[texts.length - 1]; r.setEnd(z, z.length); };
      // The sentence at the press point, segmented within its block (paragraph, list item, cell)
      // so a sentence never runs across a line the bubble shows as separate.
      const sentence = () => {
        if (px == null || !window.Intl || !Intl.Segmenter || !document.caretRangeFromPoint) return false;
        const c = document.caretRangeFromPoint(px, py);
        if (!c || !ok(c.startContainer)) return false;
        const hit = c.startContainer;
        const blk = hit.parentElement.closest("p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote") || b;
        const ns = texts.filter((n) => blk.contains(n));
        let s = "", at = -1;
        const starts = ns.map((n) => { const o = s.length; if (n === hit) at = o + c.startOffset; s += n.data; return o; });
        if (at < 0) return false;
        let seg = null;
        for (const g of new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(s)) {
          if (at >= g.index && at < g.index + g.segment.length) { seg = g; break; }
          seg = g; // past the end (press after the last character): the last sentence
        }
        if (!seg) return false;
        let a = seg.index, z = seg.index + seg.segment.length;
        while (a < z && /\s/.test(s[a])) a++;
        while (z > a && /\s/.test(s[z - 1])) z--;
        if (z <= a) return false;
        const pos = (k, end) => {
          for (let i = ns.length - 1; i >= 0; i--) if (end ? starts[i] < k : starts[i] <= k) return [ns[i], k - starts[i]];
          return [ns[0], 0];
        };
        const [sn, so] = pos(a, false), [en, eo] = pos(z, true);
        r.setStart(sn, so); r.setEnd(en, eo);
        return true;
      };
      if (!sentence()) all();
      const paint = () => CSS.highlights.set("cv-sel", new Highlight(r));
      paint();
      E.call("haptic", { kind: "tap" });

      const handle = (cls) => { const h = document.createElement("div"); h.className = "sh " + cls; this.root.appendChild(h); return h; };
      const hs = handle("s"), he = handle("e");
      const bar = document.createElement("div");
      bar.className = "menu sbar";
      bar.addEventListener("mousedown", (e) => e.preventDefault());
      const btn = (label, fn) => {
        const x = document.createElement("button");
        x.textContent = label;
        x.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
        bar.appendChild(x);
      };
      // The text as shown (line breaks of lists, headings, code), not the raw markdown.
      const text = () => {
        const m = document.createElement("div");
        m.className = "b sel-measure";
        m.appendChild(r.cloneContents());
        this.root.appendChild(m);
        const t = m.innerText;
        m.remove();
        return t.trim();
      };
      btn("Copy", () => { const t = text(); off(); if (t) this.copy(t); });
      btn("Select all", () => { all(); paint(); place(); });
      this.root.appendChild(bar);

      // A boundary's line box: the character right after the start, right before the end.
      const edge = (n, o, end) => {
        const c = document.createRange();
        if (end) c.setStart(n, Math.max(0, o - 1)), c.setEnd(n, o);
        else c.setStart(n, o), c.setEnd(n, Math.min(n.length, o + 1));
        const rs = Array.from(c.getClientRects());
        return rs.length ? rs[end ? rs.length - 1 : 0] : c.getBoundingClientRect();
      };
      const place = () => {
        const box = this.root.getBoundingClientRect(), lr = this.list.getBoundingClientRect();
        const a = edge(r.startContainer, r.startOffset, false), z = edge(r.endContainer, r.endOffset, true);
        const put = (h, x, y, mid) => {
          h.style.left = (x - box.left) + "px"; h.style.top = (y - box.top) + "px";
          h.style.visibility = y > lr.top && y < lr.bottom ? "" : "hidden";
          h._x = x; h._y = mid;
        };
        put(hs, a.left, a.bottom, (a.top + a.bottom) / 2);
        put(he, z.right, z.bottom, (z.top + z.bottom) / 2);
        const br = b.getBoundingClientRect(), bw = bar.offsetWidth, bh = bar.offsetHeight;
        const left = Math.max(8, Math.min((br.left + br.right) / 2 - box.left - bw / 2, box.width - bw - 8));
        // Above the start, else below the end handle, else wherever in view it covers neither end.
        const H = 34, ends = [[a.top, a.bottom + H], [z.top, z.bottom + H]];
        const fits = (y) => y >= lr.top + 4 && y + bh <= lr.bottom - 4 && ends.every(([t, u]) => y + bh + 4 < t || y - 4 > u);
        const y = [a.top - bh - 10, z.bottom + H + 8, lr.top + 8, lr.bottom - bh - 8, (lr.top + lr.bottom - bh) / 2].find(fits);
        bar.style.left = left + "px"; bar.style.top = ((y ?? lr.top + 8) - box.top) + "px";
      };
      place();
      M.enter(bar, "pop", { duration: 180 });

      // Drag a handle: the caret follows the finger at the offset it was grabbed with, clamped to
      // the bubble, and never past the other handle. Near the list's edge the list scrolls.
      const drag = (h, start) => h.addEventListener("pointerdown", (e) => {
        e.preventDefault(); e.stopPropagation();
        try { h.setPointerCapture(e.pointerId); } catch (_) {}
        bar.style.visibility = "hidden"; // out of the finger's way while dragging, back on lift
        const dx = h._x - e.clientX, dy = h._y - e.clientY;
        const mv = (ev) => {
          const lr = this.list.getBoundingClientRect(), br = b.getBoundingClientRect();
          let x = ev.clientX + dx, y = ev.clientY + dy;
          if (ev.clientY < lr.top + 28) this.list.scrollTop -= 14;
          else if (ev.clientY > lr.bottom - 28) this.list.scrollTop += 14;
          x = Math.min(Math.max(x, br.left + 1), br.right - 1);
          y = Math.min(Math.max(y, br.top + 1), br.bottom - 1);
          const c = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y);
          if (!c || !ok(c.startContainer)) return;
          const n = c.startContainer, o = c.startOffset, t = document.createRange();
          if (start) { t.setStart(n, o); t.setEnd(r.endContainer, r.endOffset); }
          else { t.setStart(r.startContainer, r.startOffset); t.setEnd(n, o); }
          if (t.collapsed || !t.toString().trim()) return;
          if (start) r.setStart(n, o); else r.setEnd(n, o);
          paint(); place();
        };
        const up = () => { bar.style.visibility = ""; h.removeEventListener("pointermove", mv); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); };
        h.addEventListener("pointermove", mv);
        h.addEventListener("pointerup", up);
        h.addEventListener("pointercancel", up);
      });
      drag(hs, true); drag(he, false);

      // A tap (not a scroll) outside the handles and bar ends it, and does nothing else.
      let p = null;
      const down = (e) => { p = e.target.closest && e.target.closest(".sh, .sbar") ? null : { x: e.clientX, y: e.clientY }; };
      const lift = (e) => {
        const q = p; p = null;
        if (!q || Math.hypot(e.clientX - q.x, e.clientY - q.y) > 10) return;
        off();
        e.stopPropagation(); // no pane focus switch either
        const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        document.addEventListener("click", eat, true);
        setTimeout(() => document.removeEventListener("click", eat, true), 400);
      };
      const onScroll = () => place();
      // The bubble can go (the live reply settles into its final row) or reflow (images load).
      // Coalesced to a frame: a streaming reply mutates the list on every delta.
      let moRaf = 0;
      const mo = new MutationObserver(() => {
        if (!b.isConnected || !texts.every((n) => n.isConnected)) { off(); return; }
        if (!moRaf) moRaf = requestAnimationFrame(() => { moRaf = 0; if (this.unselect === off) place(); });
      });
      mo.observe(this.list, { childList: true, subtree: true });
      const off = () => {
        mo.disconnect(); cancelAnimationFrame(moRaf);
        CSS.highlights.delete("cv-sel");
        hs.remove(); he.remove(); M.exit(bar, "pop");
        document.removeEventListener("pointerdown", down, true);
        document.removeEventListener("pointerup", lift, true);
        this.list.removeEventListener("scroll", onScroll);
        this.unselect = null; this.selPlace = null;
        if (this.syncLater) { this.syncLater = false; this.resync(0); }
      };
      this.unselect = off;
      this.selPlace = place;
      document.addEventListener("pointerdown", down, true);
      document.addEventListener("pointerup", lift, true);
      this.list.addEventListener("scroll", onScroll, { passive: true });
    }

    copy(text) {
      const ok = () => this.toast("Copied");
      const fallback = () => {
        const ta = document.createElement("textarea");
        ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        let good = false;
        try { good = document.execCommand("copy"); } catch (_) {}
        ta.remove();
        if (good) ok(); else this.toast("Copy failed");
      };
      const res = E.call("copyText", { text });
      if (res && res.ok) { ok(); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
      else fallback();
    }

    toast(text) {
      if (this.toastEl) M.exit(this.toastEl, "fade");
      const t = document.createElement("div");
      t.className = "toast";
      t.textContent = text;
      this.root.appendChild(t);
      this.toastEl = t;
      M.enter(t, [{ opacity: 0, transform: "translate(-50%,8px)" }, { opacity: 1, transform: "translate(-50%,0)" }]);
      setTimeout(() => { if (this.toastEl === t) { M.exit(t, "fade"); this.toastEl = null; } }, 1400);
    }

    // Resend a failed own message in place.
    retry(row) {
      const job = row && row._send;
      const b = row && row.querySelector(".b");
      if (!job || !b || !b.classList.contains("failed")) return;
      b.classList.remove("failed");
      b.classList.add("pending");
      const meta = b.querySelector(".meta:last-child");
      if (meta) meta.textContent = time(Date.now());
      this.setRunning(true, null);
      row._offline = false;
      if (row._outboxId) updateOutbox(row._outboxId, { status: "pending", err: undefined, offline: undefined });
      if (job.files && job.files.length) {
        this.deliverFiles(b, job.text, job.files, job.replyToId);
        return;
      }
      this.deliverText(row, b);
    }

    discardFailed(row) {
      if (!row) return;
      this.unsent.delete(row);
      if (row._outboxId) removeOutbox(row._outboxId);
      row.remove();
    }

    failOwn(b, err) {
      this.setRunning(false);
      b.classList.remove("pending");
      b.classList.add("failed");
      const row = b.parentNode;
      const offline = /^(offline|disconnected)$/.test(err);
      if (row && row._send) {
        row._offline = offline;
        this.unsent.add(row);
        if (row._outboxId) updateOutbox(row._outboxId, { status: "failed", err: String(err || "failed"), offline });
        else {
          const rec = addOutbox(this.key, { text: row._send.text || row._text || "", at: row._ts || Date.now(), status: "failed", err: String(err || "failed"), offline, replyToId: row._send.replyToId });
          if (rec) row._outboxId = rec.id;
        }
      }
      const meta = b.querySelector(".meta:last-child");
      if (meta) meta.textContent = offline ? "not sent \u00b7 sends when back online" : "not sent \u00b7 " + err + " \u00b7 tap to retry";
    }

    sendWithFiles(text, files, replyToId, replyTo) {
      const images = files.filter((p) => p.url).map((p) => ({ src: p.url }));
      const others = files.filter((p) => !p.url).map((p) => p.file.name || p.file.type);
      this.clearPending(true); // object URLs live on in the bubble
      this.setRunning(true, null);
      const { row, b } = this.showOwn({ role: "user", content: text, timestamp: Date.now(), images, files: others, replyTo });
      row._send = { text, files: files.map((p) => p.file), replyToId };
      this.deliverFiles(b, text, row._send.files, replyToId);
    }

    deliverFiles(b, text, fileList, replyToId) {
      const row = b.parentNode;
      this.unsent.add(row);
      Promise.all(fileList.map((f) => encodeFile(f)))
        .then((attachments) => E.rpc("sendChat", { text, sessionKey: this.key, attachments, replyToId }, 120000))
        .then(() => { this.unsent.delete(row); b.classList.remove("pending"); this.resync(6000); })
        .catch((e) => this.failOwn(b, e.message || "failed"));
    }
  }

  ChatView.md = md;
  ChatView.esc = esc;
  ChatView.primaryKey = primaryKey;
  P.expose("ChatView", ChatView);
  // The chat's markdown renderer, for other packages (the `files` viewer).
  P.expose("md", md);
})();
