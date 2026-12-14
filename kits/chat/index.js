/*
 * The chat feature package: the top bar, chat bubbles (heads), the conversation widget, the session list,
 * and the `chat` (launcher) and `head` modules. Bundled in the APK as a fallback; an installed
 * package named `chat` with this same layout replaces all of it, no rebuild needed.
 *
 * The shell knows nothing about chat. This package uses its generic hooks: `eyrie.overlay()`
 * for the bubbles layer and the top bar, `eyrie.reserve` so scenes sit below that bar,
 * `setOverlayBack` for hardware back, and `eyrie.ready` to start once the bridge is up. Each file
 * registers through its package scope (`eyrie.pkg()`), so an update swaps in place: the running
 * version stops and hands what is on screen to the new one.
 */
(function () {
  const E = window.eyrie;
  E.include(document.currentScript, ["who.js", "chatview.js", "swipe.js", "sessions.js", "shake.js", "heads.js", "launcher.js", "head.js", "topbar.js", "question.js", "links.js"]);
})();
