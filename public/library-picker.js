/*
 * Member library picker: the checkbox tile grid shared by the share-link
 * setup (share.html) and the member dashboard. Presentation only; the server
 * decides which libraries a member may pick.
 *
 * Library titles come from the media server, so they are always written with
 * textContent. The SVG markup below is static.
 */
(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Lucide icon paths (ISC licence), drawn at 24x24 with a 2px stroke.
  const ICONS = {
    film:
      '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
    tv: '<rect width="20" height="15" x="2" y="7" rx="2" ry="2"/><polyline points="17 2 12 7 7 2"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    image:
      '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
  };

  function iconFor(type) {
    const value = String(type || '').toLowerCase();
    if (value === 'movie' || value === 'movies') return 'film';
    if (value === 'show' || value === 'shows' || value === 'tvshows' || value === 'tv') return 'tv';
    if (value === 'artist' || value === 'music') return 'music';
    if (value === 'photo' || value === 'photos') return 'image';
    return 'library';
  }

  function createIcon(name, className) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    if (className) svg.setAttribute('class', className);
    svg.innerHTML = ICONS[name] || ICONS.library;
    return svg;
  }

  function createTileContent(option) {
    const icon = document.createElement('span');
    icon.className = 'member-library-icon';
    icon.appendChild(createIcon(iconFor(option.type)));

    const body = document.createElement('span');
    body.className = 'member-library-body';
    const title = document.createElement('span');
    title.className = 'member-library-title';
    title.textContent = option.title ? String(option.title) : 'Untitled library';
    body.appendChild(title);
    if (option.grantedByAdmin) {
      const tag = document.createElement('span');
      tag.className = 'member-library-tag';
      tag.textContent = 'Added by your admin';
      body.appendChild(tag);
    }
    return [icon, body];
  }

  /**
   * Renders the tiles into `grid`. Editable grids get one real checkbox per
   * library, pre-ticked from `selected`; read-only grids list only the
   * selected libraries. Returns the number of tiles rendered.
   */
  function render(grid, options, { readOnly = false, onChange = null } = {}) {
    if (!grid) return 0;
    const list = (Array.isArray(options) ? options : []).filter(
      (option) => option && option.id !== undefined && (!readOnly || option.selected)
    );
    grid.replaceChildren();
    grid.classList.add('member-library-grid');
    grid.classList.toggle('is-readonly', readOnly);
    // Keep server-provided titles out of the Plex -> Silo relabelling.
    grid.setAttribute('data-keep-plex', '');
    if (readOnly) grid.setAttribute('role', 'list');
    else grid.setAttribute('role', 'group');

    list.forEach((option) => {
      if (readOnly) {
        const item = document.createElement('div');
        item.className = 'member-library-tile is-static';
        item.setAttribute('role', 'listitem');
        item.append(...createTileContent(option));
        grid.appendChild(item);
        return;
      }
      const tile = document.createElement('label');
      tile.className = 'member-library-tile';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'member-library-input';
      input.value = String(option.id);
      input.checked = Boolean(option.selected);
      const check = document.createElement('span');
      check.className = 'member-library-check';
      check.appendChild(createIcon('check'));
      tile.append(input, ...createTileContent(option), check);
      grid.appendChild(tile);
    });

    if (!readOnly && typeof onChange === 'function') {
      grid.onchange = () => onChange(selectedIds(grid));
    } else {
      grid.onchange = null;
    }
    return list.length;
  }

  function selectedIds(grid) {
    if (!grid) return [];
    return Array.from(grid.querySelectorAll('input.member-library-input:checked')).map(
      (input) => input.value
    );
  }

  function setBusy(grid, busy) {
    if (!grid) return;
    grid.setAttribute('aria-busy', busy ? 'true' : 'false');
    grid.querySelectorAll('input.member-library-input').forEach((input) => {
      input.disabled = Boolean(busy);
    });
  }

  /** Lede copy for the setup step, by whether picks can change later. */
  function setupCopy(canChangeLater) {
    return canChangeLater
      ? 'Pick what shows up on your home screen. You can change this anytime from your member portal.'
      : 'Libraries are set when your invite is created. Ask us if you need changes later.';
  }

  root.MemberHubLibraryPicker = { render, selectedIds, setBusy, setupCopy, iconFor };
})(typeof window === 'undefined' ? globalThis : window);
