// header-actions / nav-mobile a11y polish. The OPEN/CLOSE reveal is pure CSS (a hidden
// checkbox flipped by a <label>, revealed via body:has(#…:checked) — the age-gate primitive).
// This island adds ONLY the things CSS can't: Escape-to-close, Enter/Space activation for the
// role="button" <label>s (a <label> toggles its checkbox on click, but the keyboard "click" a
// screen-reader user expects from role="button" needs this shim), and closing when the visitor
// has gone somewhere (a link followed, a history step) — and tells the open nav menu where the header
// ends on this screen and whether the theme's own layout leaves every row in reach, neither of which
// a stylesheet can read. Self-gating: if no toggle checkbox exists
// on the page it no-ops, so a non-opted site pays nothing.
(function () {
  const toggles = [].slice.call(document.querySelectorAll('[data-ha-toggle]'));
  if (!toggles.length) return;
  // The ONE close: every open drawer / nav dropdown. No `change` is dispatched — blog-search.js
  // only listens for the drawer OPENING, and Escape has never sent one.
  const closeAll = function () { toggles.forEach(function (cb) { cb.checked = false; }); };

  // Escape closes every open drawer / nav dropdown (unless the user is typing in a field).
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
      if (t.getAttribute && t.getAttribute('data-ha-toggle') == null) return;
    }
    closeAll();
  });

  // A link followed IN THIS TAB closes the drawers. A link to an anchor on the same page only
  // scrolls — the document stays, so the checkbox stayed checked and the panel and its overlay sat
  // over the section the visitor asked for. Enter on a focused link fires this same click. Closed
  // during the click, before the browser scrolls, so the scroll lands against the closed layout.
  // Not closed when this tab does not follow the link: a modifier click / target=_blank / download
  // (the visitor keeps this page, menu included), a click some other handler cancelled (that link
  // is acting as a control), and any click that is not on a link (a field, a button, a toggle).
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('download')) return;
    const target = (a.getAttribute('target') || '').trim().toLowerCase();
    if (target && target !== '_self') return;
    closeAll();
  });

  // Back/forward onto a same-page anchor scrolls the page like a tap does, and fires no click.
  window.addEventListener('hashchange', closeAll);
  // A page the visitor returns to must not come back with a drawer still open: restored whole from
  // the back/forward cache (`pageshow` persisted), or re-loaded by a history step with the checkbox
  // state the browser restores into form controls — which Chromium does AFTER `load`, just before
  // this `pageshow` (WebKit before this script runs). A tap that opened a drawer while the page was
  // still loading fires `change` (a restore does not), and is left alone.
  let tapped = false;
  toggles.forEach(function (cb) { cb.addEventListener('change', function () { tapped = true; }); });
  const nav = window.performance && performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  window.addEventListener('pageshow', function (e) {
    if (e.persisted || (nav && nav.type === 'back_forward' && !tapped)) closeAll();
  });

  // Where the header ends on screen, for the open nav menu's height (`--rf-header-end`, site.css).
  // What sits above the header is not a constant: the language bar, an announcement band, a preview
  // bar, each as tall as its text wraps to, and gone once dismissed or scrolled past. So the header's
  // own box is read — when the menu opens, and again while it is open if anything above it, a row or
  // the window changes size. Without this script the stylesheet's own estimate stands.
  const navToggle = document.getElementById('rf-nav-toggle');
  const header = navToggle && document.querySelector('.rf-header');
  const menu = navToggle && document.querySelector('.rf-nav');
  const headerEnd = function () { return Math.max(0, header.getBoundingClientRect().bottom); };
  // Reads the layout the menu comes to REST in. A theme may slide the panel or its rows in, and in the
  // first frame of that every row can still be beside the screen. So whatever is moving in the header is
  // put at its end, read, and put back where it was, all before anything is painted: the visitor sees the
  // whole movement. What never ends, is paused, or follows a scroll has no such end and is read as it is.
  const atRest = function (read) {
    const moving = header.getAnimations({ subtree: true }).filter(function (a) {
      return a.playState === 'running' && a.timeline === document.timeline && a.effect.getComputedTiming().endTime !== Infinity;
    });
    const at = moving.map(function (a) { return a.currentTime; });
    moving.forEach(function (a) { a.currentTime = a.effect.getComputedTiming().endTime; });
    const got = read();
    moving.forEach(function (a, i) { a.currentTime = at[i]; });
    return got;
  };
  // How many rows can a visitor NOT bring into view, as the menu is laid out now? Asked of the menu under
  // the theme's own rules (`data-nav-own`) first; if there are any the mark goes, and site.css sets the limits.
  const outOfReach = function () {
    const css = getComputedStyle(menu), box = menu.getBoundingClientRect();
    const boxes = function (els) {
      return [].map.call(els, function (el) { return el.getBoundingClientRect(); }).filter(function (b) { return b.height; });
    };
    const rows = boxes(menu.querySelectorAll('a, button, .rf-nav-link'));
    // A panel fixed over the screen lies under the header's logo and controls; any other lies over them.
    const lids = css.position === 'fixed' ? boxes([].filter.call(header.children, function (el) { return el !== menu; })) : [];
    // What shows of the panel: `overflow: visible` shows rows outside its box too, any other clips them at
    // the inner edge of its border (in the fullscreen limits the top border is the header's whole row).
    const cut = css.overflowY !== 'visible';
    const top = Math.max(0, cut ? box.top + menu.clientTop : 0);
    const end = Math.min(window.innerHeight, cut ? box.bottom : Infinity);
    const travel = /auto|scroll/.test(css.overflowY) ? menu.scrollHeight - menu.clientHeight : 0;
    return rows.filter(function (row) {
      const middle = (row.left + row.right) / 2, first = row.top + menu.scrollTop;
      return !(row.height <= end - top + 1 && first >= top - 1 && first + row.height - travel <= end + 1
        && middle >= 0 && middle <= window.innerWidth
        && !lids.some(function (lid) { return first < lid.bottom && first + row.height > lid.top && row.left < lid.right && row.right > lid.left; }));
    }).length;
  };
  if (header && menu) {
    let sizes = null;
    const lost = function () {
      // Two readings: under a theme's `transition: all` the new value itself sets the panel moving.
      header.style.setProperty('--rf-header-end', atRest(headerEnd) + 'px');
      return atRest(outOfReach);
    };
    const measure = function () {
      if (!navToggle.checked) return;
      const at = menu.scrollTop;
      menu.setAttribute('data-nav-own', '');
      const own = lost();
      if (own) {
        menu.removeAttribute('data-nav-own');
        // The header is measured again too: a menu its theme puts INSIDE it made it as tall as the menu.
        // And the limits must not do harm: they hang a panel under the header, so under one docked at
        // the bottom of the screen there is no room, and they would lose rows the theme does show.
        if (lost() > own) menu.setAttribute('data-nav-own', '');
      }
      if (menu.scrollTop !== at) menu.scrollTop = at;
    };
    // Watched from each opening on, because a bar may be added to the page after this script ran.
    const watch = function () {
      if (sizes) sizes.disconnect();
      // 🔴 Before anything reads the layout. The limits hold for an open menu without the mark, and one
      // reading under them takes away the place a `@starting-style` movement was to start from.
      menu.setAttribute('data-nav-own', '');
      measure();
      if (!navToggle.checked || !window.ResizeObserver) return;
      sizes = new window.ResizeObserver(measure);
      for (let el = header; el; el = el.previousElementSibling) sizes.observe(el);
      for (let i = 0; i < menu.children.length; i++) sizes.observe(menu.children[i]); // a late font
    };
    navToggle.addEventListener('change', watch);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    watch(); // a menu opened while the page was still loading
  }

  // Enter/Space on a role="button" <label> toggles its associated checkbox.
  const labels = document.querySelectorAll('label[data-ha-key]');
  for (let i = 0; i < labels.length; i++) {
    labels[i].addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      e.preventDefault();
      const cb = document.getElementById(this.getAttribute('for'));
      if (!cb) return;
      cb.checked = !cb.checked;
      // A programmatic flip fires no `change`, a tap does. Anything keyed off the checkbox's
      // state (the blog-search overlay closes when the nav drawer OPENS — reef#2161) must see the
      // keyboard open as the same event as the tap, so emit the one the tap would have.
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
})();
