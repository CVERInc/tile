// REEF — the drawer coral, CLIENT source. Built into drawer.js by dynamic-corals/build.mjs.
//
// WHY A CORAL. A drawer is already coral-shaped: a self-contained overlay that assumes nothing
// about its host, brings its own styles, and owns its whole interaction. Making it one means Card
// needs no namespace of its own — Card becomes sitetile's cells plus a few corals plus a byte
// budget — and it means someone who bought a Site can have drawers too, which is the same argument
// that made the QR popup a coral. It also settles admissibility the right way: a drawer renders its
// own content with no external fetch and costs a couple of KB, so it fits on a Card that must live
// in one store row.
//
// 🔴 THE STYLES ARE NOT IN THIS FILE. They live in drawer-style.mjs and reach the page as a
// <style> the renderer emits. That is not tidiness — it is the whole no-JS promise. The first
// version injected its own stylesheet from script, so with JavaScript off there was no :target
// rule, no panel, nothing: the drawer's "works without JS" was true of the mechanism and false of
// the page. A coral that styles itself from JS can only ever enhance; one whose CSS arrives with
// the document can degrade gracefully.
//
// 🔴 OPENING IS THE BROWSER'S JOB, NOT OURS. A drawer is `:target` — a panel whose id is in the URL.
// That means a plain `<a href="#stockists">` opens it, `<a href="#">` closes it, Back closes it,
// the URL is shareable, and every one of those works with JavaScript switched off or still loading.
// Even the scroll lock is CSS (`body:has(.dc-drawer:target)`).
//
// The first version of this used a hidden checkbox and `:has(:checked)`, and its no-JS test passed
// by setting `checked` in script — which is exactly the thing a reader without JS cannot do. The
// test was measuring the mechanism instead of the promise. `:target` needs no mechanism.
//
// So this file adds only what CSS genuinely cannot: the focus trap, Escape, and returning focus to
// whatever opened the drawer. Those are refinements on content that is already reachable — which
// is the difference between progressive enhancement and a dependency.
//
// WHAT STAYS BEHIND. Parsing `## back: <id> | <title>` (or the older `## drawer:`) is cardtile-md's model and stays in
// card-core. The renderer emits panels and triggers; this coral makes them behave. Structure is the
// substrate's, performance is the coral's.

(function () {
  var layers = document.querySelectorAll('[data-dynamic-coral="drawer"]');
  if (!layers.length) return;

  Array.prototype.forEach.call(layers, function (layer) {
    // More tiles and their backs can join a long wall as the reader scrolls.
    function panelFor(id) {
      return Array.prototype.find.call(layer.querySelectorAll('[data-drawer-panel]'), function (p) {
        return p.getAttribute('data-drawer-panel') === id;
      });
    }

    var openId = null, pending = null, opener = null, onKey = null, closing = false;
    function focusables(el) {
      return el.querySelectorAll('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])');
    }

    function release() {
      if (onKey) { document.removeEventListener('keydown', onKey, true); onKey = null; }
      if (opener) { try { opener.focus({ preventScroll: true }); } catch (e) {} opener = null; }
      openId = null;
      closing = false;
    }

    function dismiss(ev) {
      ev.preventDefault();
      if (closing) return;
      closing = true;
      // Undo the tile's fragment entry, including its original scroll position.
      // Following the fallback href="#" would jump to the top instead.
      if (opener) { history.back(); return; }
      // A shared link has no opener. Stay on this page. replaceState alone
      // leaves :target active, so first target a nonexistent, nonempty fragment.
      var unused = '!';
      while (document.getElementById(unused)) unused += '!';
      location.replace('#' + unused);
      history.replaceState(history.state, '', location.href.split('#')[0]);
    }

    function trap(id, panel) {
      if (openId === id) return;
      release();
      openId = id;
      if (pending && pending.getAttribute('data-drawer') === id) opener = pending;
      var btn = panel.querySelector('.dc-drawer-close');
      if (btn) setTimeout(function () { if (openId === id) btn.focus({ preventScroll: true }); }, 120);
      onKey = function (ev) {
        if (ev.key === 'Escape') { dismiss(ev); return; }
        if (ev.key !== 'Tab') return;
        var f = focusables(panel);
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
        else if (!panel.contains(document.activeElement)) { ev.preventDefault(); first.focus(); }
      };
      document.addEventListener('keydown', onKey, true);
    }

    // where the back turns from: the tile that was tapped. The CSS turns it in place without this; with it, the
    // back leaves the tile and returns to it. Measured on the click, before the hash changes and :target applies.
    function launch(t, panel) {
      var tile = t.closest('.st-cell') || t, r = tile.getBoundingClientRect();
      if (!r.width) return;
      var w = panel.offsetWidth || Math.min(440, window.innerWidth - 32);
      panel.style.setProperty('--dc-fx', Math.round(r.left + r.width / 2 - window.innerWidth / 2) + 'px');
      panel.style.setProperty('--dc-fy', Math.round(r.top + r.height / 2 - window.innerHeight / 2) + 'px');
      panel.style.setProperty('--dc-fs', Math.max(.2, Math.min(1, r.width / w)).toFixed(3));
    }
    // a link that has a back AND goes somewhere opens its back first; the way out is added to that back
    function wayOut(t, panel) {
      var old = panel.querySelector('.dc-back-go');
      if (old) old.remove();
      var url = t.getAttribute('data-back-url');
      if (!url) return;
      var a = document.createElement('a');
      a.className = 'dc-back-go'; a.href = url; a.target = '_blank'; a.rel = t.getAttribute('data-back-rel') || 'noopener noreferrer';
      var host = url; try { host = new URL(url, location.href).host.replace(/^www\./, '') || url; } catch (e) {}
      a.textContent = host + ' \u2197';
      (panel.querySelector('.dc-drawer-body') || panel).appendChild(a);
    }

    // remember what opened it, so focus can go home afterwards
    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      if (layer.contains(e.target) && e.target.closest('.dc-drawer-close,.dc-drawer-scrim')) {
        if (openId) dismiss(e);
        else e.preventDefault(); // a second click while the layer fades out
        return;
      }
      var t = e.target.closest('[data-drawer]');
      if (!t || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var panel = panelFor(t.getAttribute('data-drawer'));
      if (panel) { pending = t; launch(t, panel); wayOut(t, panel); }
    }, true);

    function sync() {
      var id = (location.hash || '').replace(/^#/, '');
      // The browser encodes the fragment even when the panel id is plain text.
      try { id = decodeURIComponent(id); } catch (e) {}
      var panel = id && panelFor(id);
      if (panel) trap(id, panel);
      else release();
      pending = null;
    }
    window.addEventListener('hashchange', sync);
    sync();
  });
})();
