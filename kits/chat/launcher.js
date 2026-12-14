/*
 * Built-in chat module: a launcher, not a conversation. Bubbles (heads.js) are the only chat
 * surface, so mounting this module opens a session's bubble full screen and the slot itself only
 * shows a quiet "open chat" target behind it.
 *
 * props: { sessionKey?, title?, full? (default true) }. Without a sessionKey it reopens the last
 * session (`chat.session` pref, written by heads.js), else the primary one.
 */
(function () {
  const E = window.eyrie;
  const P = E.pkg();
  const css = `
  .chatl { height:100%; display:flex; align-items:center; justify-content:center; background:var(--bg); }
  .chatl button { color:var(--muted); border:1px solid var(--line); border-radius:22px; padding:10px 18px; font:inherit; background:transparent; }
  .chatl button:active { background:var(--card); }
  `;
  let styled = false;

  class Chat extends E.Module {
    connectedCallback() {
      if (this._built) return;
      this._built = true;
      if (!styled) { styled = true; P.style(css); }
      const root = document.createElement("div");
      root.className = "chatl";
      root.innerHTML = '<button>Open chat</button>';
      this.appendChild(root);
      root.querySelector("button").addEventListener("click", () => this.launch());
      // On new code after a package update the chat is already up as it was.
      if (!this.resumed) this.launch();
    }

    launch() {
      if (!E.heads) return;
      const p = this.props || {};
      const last = p.sessionKey ? null : E.heads.last();
      const key = p.sessionKey || (last && last.key) || null;
      const title = p.title || (last && last.title) || null;
      E.heads.launch(key, title, { full: p.full !== false });
    }

    // Leaving the chat scene (another scene, a full-screen overlay) must not leave a full-screen bubble
    // covering the new scene: minimise it into its head. Moving to new code is not leaving.
    onUnmount() {
      if (!this.swapped && E.heads && E.heads.isFull() && E.heads.isOpen()) E.heads.close();
      this._built = false;
      this.innerHTML = "";
    }
    render() {}
  }

  E.define("chat", Chat);
})();
