(() => {
  function bindKeys(tablist, tabs, activate) {
    tablist.addEventListener('keydown', event => {
      const index = tabs.indexOf(event.target);
      if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      let next;
      switch (event.key) {
        case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
        case 'ArrowRight': next = (index + 1) % tabs.length; break;
        case 'Home': next = 0; break;
        case 'End': next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      activate(tabs[next]);
      tabs[next].focus();
    });
  }

  function setupTabs(list, { media, onSelect } = {}) {
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const panelFor = tab => document.getElementById(tab.getAttribute('aria-controls'));
    let selected = tabs.find(tab => tab.getAttribute('aria-selected') === 'true') || tabs[0];
    const render = () => {
      const active = !media || media.matches;
      const previousFocus = document.activeElement;
      list.hidden = !active;
      for (const tab of tabs) {
        const panel = panelFor(tab);
        const current = tab === selected;
        tab.setAttribute('aria-selected', String(current));
        tab.tabIndex = current ? 0 : -1;
        panel.hidden = active && !current;
        if (active) {
          panel.setAttribute('role', 'tabpanel');
          panel.setAttribute('aria-labelledby', tab.id);
          panel.tabIndex = 0;
        } else {
          panel.removeAttribute('role');
          panel.removeAttribute('aria-labelledby');
          panel.removeAttribute('tabindex');
        }
      }
      if (active && tabs.some(tab => panelFor(tab).hidden && panelFor(tab).contains(previousFocus))) selected.focus();
      if (!active && list.contains(previousFocus)) {
        const panel = panelFor(selected);
        panel.tabIndex = -1;
        panel.focus({ preventScroll: true });
      }
      onSelect?.(selected);
    };
    const select = tab => { selected = tab; render(); };
    tabs.forEach(tab => tab.addEventListener('click', () => select(tab)));
    bindKeys(list, tabs, select);
    media?.addEventListener('change', render);
    render();
  }

  const viewer = document.querySelector('.product-viewer');
  setupTabs(viewer.querySelector('.viewer-tabs'), {
    onSelect(tab) {
      viewer.dataset.view = tab.getAttribute('aria-controls').slice('preview-'.length);
      viewer.dispatchEvent(new Event('lungsight:previewchange'));
    }
  });
  setupTabs(document.querySelector('.guide-tabs'));
  setupTabs(document.querySelector('.source-switch'), { media: matchMedia('(max-width: 760px)') });
  for (const list of document.querySelectorAll('.workflow-list[role="tablist"], .platform-tabs[role="tablist"]')) {
    bindKeys(list, [...list.querySelectorAll('[role="tab"]')], tab => tab.click());
  }

  const menu = document.querySelector('.nav-more');
  document.addEventListener('click', event => {
    if (menu.open && (!menu.contains(event.target) || event.target.closest('a'))) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (menu.open && event.key === 'Escape') {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
})();
