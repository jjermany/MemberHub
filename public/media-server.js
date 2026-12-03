/*
 * Media server presentation for member-facing pages.
 *
 * Markup and copy were written for Plex. When the admin selects another media
 * server (Silo), the API includes `mediaServer: { id, label, appUrl }` and
 * this helper:
 *   - rewrites the visible word "Plex" to the selected server's name,
 *   - points "Open Plex" links (app.plex.tv) at the server's own URL,
 *   - hides elements marked `data-plex-only` (account linking, plex.tv links),
 *   - shows elements marked `data-silo-only` (start them `hidden`).
 * Originals are remembered so the page can switch back without a reload.
 */
(function () {
  'use strict';

  const textCache = new WeakMap();
  const PLEX_APP_PREFIX = 'https://app.plex.tv';
  let current = { id: 'plex', label: 'Plex', appUrl: 'https://app.plex.tv/' };

  function normalize(info) {
    if (!info || typeof info !== 'object') {
      return current;
    }
    const id = info.id === 'silo' ? 'silo' : 'plex';
    return {
      id,
      label: info.label ? String(info.label) : id === 'silo' ? 'Silo' : 'Plex',
      appUrl: info.appUrl ? String(info.appUrl) : '',
    };
  }

  function relabelText(root, label) {
    if (!root || typeof document.createTreeWalker !== 'function') {
      return;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      if (parent && !parent.closest('script, style, [data-keep-plex]')) {
        let entry = textCache.get(node);
        if (!entry || node.nodeValue !== entry.written) {
          entry = /\bPlex\b/.test(node.nodeValue)
            ? { original: node.nodeValue, written: node.nodeValue }
            : null;
        }
        if (entry) {
          const next = entry.original.replace(/\bPlex\b/g, label);
          entry.written = next;
          textCache.set(node, entry);
          if (node.nodeValue !== next) {
            node.nodeValue = next;
          }
        }
      }
      node = walker.nextNode();
    }
  }

  function updateLinks(info) {
    document.querySelectorAll('a[href]').forEach((link) => {
      const original = link.dataset.plexHref || link.getAttribute('href') || '';
      if (!original.startsWith(PLEX_APP_PREFIX)) {
        return;
      }
      link.dataset.plexHref = original;
      if (info.id === 'plex') {
        link.setAttribute('href', original);
        link.hidden = false;
      } else if (info.appUrl) {
        link.setAttribute('href', info.appUrl);
        link.hidden = false;
      } else {
        link.hidden = true;
      }
    });
  }

  function apply(info) {
    current = normalize(info);
    document.documentElement.dataset.mediaServer = current.id;
    document.querySelectorAll('[data-plex-only]').forEach((element) => {
      element.hidden = current.id !== 'plex';
    });
    document.querySelectorAll('[data-silo-only]').forEach((element) => {
      element.hidden = current.id !== 'silo';
    });
    updateLinks(current);
    if (current.id !== 'plex' || document.documentElement.dataset.mediaServerRelabelled) {
      relabelText(document.body, current.label);
      document.documentElement.dataset.mediaServerRelabelled = 'true';
    }
    return current;
  }

  window.MemberHubMediaServer = {
    apply,
    get: () => ({ ...current }),
    label: () => current.label,
  };
})();
