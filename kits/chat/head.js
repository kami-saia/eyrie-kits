/*
 * Built-in head module: lets an agent put a chat head for a session into a scene.
 * props: { sessionKey?, title? }. On mount it registers the session with the shell's heads
 * layer (floating, draggable, tap for a mini chat) and renders nothing itself, so the scene
 * slot can be any size. Sessions default to the app's primary one.
 */
(function () {
  const E = window.eyrie;
  class Head extends E.Module {
    connectedCallback() { this.sync(); }
    sync() {
      const p = this.props || {};
      const key = p.sessionKey || E.ChatView.primaryKey();
      const title = p.title || p.label || (key === E.ChatView.primaryKey() ? E.SessionList.primaryTitle() : E.Who.name(key));
      if (E.heads) { E.heads.start(); E.heads.add(key, title); }
      this.style.display = "none";
    }
    render() { if (this.isConnected) this.sync(); }
  }
  E.define("head", Head);
})();
