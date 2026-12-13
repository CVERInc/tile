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
// Links and :target still handle shared URLs and work before this script loads. Once loaded,
// a tile opens its panel locally. Dismissing it never competes with the browser's Back button.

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

    var active = null, opener = null, onKey = null, dismissed = null;
    function focusables(el) {
      return el.querySelectorAll('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])');
    }

    function release() {
      if (onKey) { document.removeEventListener('keydown', onKey, true); onKey = null; }
      if (opener) active.classList.remove('dc-open');
      opener = null;
      active = null;
    }

    function hashPanel() {
      var id = location.hash.slice(1);
      try { id = decodeURIComponent(id); } catch (e) {}
      return id && panelFor(id);
    }

    // replaceState can leave :target in effect even across same-URL traversals.
    // Keep it hidden until a drawer is selected by fragment navigation again.
    function hideTarget(panel) {
      dismissed = panel;
      panel.classList.add('dc-dismissed');
    }

    function dismiss(ev) {
      ev.preventDefault();
      // A tile can be activated again while its panel is still the target.
      // The opener tells us where to return focus, not which URL to clear.
      var target = hashPanel();
      if (target) {
        history.replaceState(history.state, '', location.href.split('#')[0]);
        hideTarget(target);
      }
      // Only an explicit dismissal returns focus. Moving it during navigation
      // would send an Enter meant for Close to the tile and reopen the drawer.
      var trigger = opener;
      release();
      if (trigger) {
        try { trigger.focus({ preventScroll: true }); } catch (e) {}
      }
    }

    function show(panel, trigger) {
      if (active === panel && opener === trigger) return;
      release();
      active = panel;
      opener = trigger;
      if (opener) {
        var target = hashPanel();
        if (target && target !== panel) hideTarget(target);
        panel.classList.add('dc-open');
      }
      var btn = panel.querySelector('.dc-drawer-close');
      if (btn) setTimeout(function () { if (active === panel) btn.focus({ preventScroll: true }); }, 120);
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
    // back leaves the tile and returns to it. Measure the tile before showing the panel.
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

    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      if (layer.contains(e.target) && e.target.closest('.dc-drawer-close,.dc-drawer-scrim')) {
        dismiss(e);
        return;
      }
      var t = e.target.closest('[data-drawer]');
      if (!t || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var panel = panelFor(t.getAttribute('data-drawer'));
      if (!panel) return;
      e.preventDefault();
      launch(t, panel);
      wayOut(t, panel);
      show(panel, t);
    }, true);

    // Local openings belong only to the current entry. Back and Forward can
    // visit another entry with the very same URL after a shared link closes.
    function sync() {
      var panel = hashPanel();
      if (panel && dismissed) { dismissed.classList.remove('dc-dismissed'); dismissed = null; }
      if (panel) show(panel, null);
      else release();
    }
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    sync();
  });
})();
