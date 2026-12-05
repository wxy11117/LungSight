(() => {
  const atlas = document.getElementById('pathology-atlas');
  if (!atlas) return;

  const tabs = [...atlas.querySelectorAll('[data-path-tab]')];
  const panels = new Map([...atlas.querySelectorAll('[data-path-panel]')].map(panel => [panel.dataset.pathPanel, panel]));
  const choices = document.querySelectorAll('[data-lung-choice]');
  const markers = document.querySelectorAll('[data-lung-marker]');
  const jump = document.querySelector('[data-lung-jump]');
  const readout = document.querySelector('[data-lung-readout]');
  const tablist = atlas.querySelector('.pathology-tabs');

  function selectedFromHash() {
    const id = location.hash.slice('#pathology-'.length);
    return location.hash.startsWith('#pathology-') && panels.has(id) ? id : null;
  }

  function select(id, notify = true) {
    const selected = panels.get(id);
    if (!selected) return;
    for (const tab of tabs) {
      const active = tab.dataset.pathTab === id;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      const panel = panels.get(tab.dataset.pathTab);
      panel.hidden = !active;
      panel.tabIndex = 0;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
    }
    const name = selected.querySelector('h4').textContent;
    for (const choice of choices) {
      const current = choice.dataset.lungChoice === id;
      choice.setAttribute('aria-pressed', String(current));
      if (current && readout && choice.dataset.observation && readout.dataset.topic !== id) {
        readout.dataset.topic = id;
        readout.querySelector('[data-lung-readout-name]').textContent = name;
        readout.querySelector('[data-lung-readout-text]').textContent = choice.dataset.observation;
        readout.hidden = false;
      }
    }
    for (const marker of markers) marker.setAttribute('aria-pressed', String(marker.dataset.lungMarker === id));
    if (jump) {
      jump.href = '#' + selected.id;
      jump.querySelector('[data-lung-jump-title]').textContent = '细看' + name + '的病理变化';
      const thumbnail = jump.querySelector('[data-lung-thumbnail]');
      const plate = selected.querySelector('.pathology-plate');
      const src = plate.querySelector('img').getAttribute('src');
      if (thumbnail.getAttribute('src') !== src) thumbnail.src = src;
      jump.querySelector('[data-lung-plate-view]').textContent = plate.querySelector('.pathology-view-label').textContent;
      const labels = plate.querySelectorAll('figcaption span');
      jump.querySelectorAll('.atlas-plate-labels span').forEach((label, i) => { label.textContent = labels[i].textContent; });
      jump.querySelector('.atlas-comparison').hidden = false;
    }
    if (notify) document.dispatchEvent(new CustomEvent('lung-topic', { detail: { id } }));
  }

  function choose(id, notify = true) {
    select(id, notify);
    if (selectedFromHash()) history.replaceState(history.state, '', '#pathology-' + id);
  }
  document.addEventListener('lung-filter-topic', event => choose(event.detail.id, false));

  for (const choice of choices) choice.addEventListener('click', () => choose(choice.dataset.lungChoice));
  for (const marker of markers) marker.addEventListener('click', () => {
    document.getElementById('tab-guide-pathology')?.click();
    choose(marker.dataset.lungMarker);
  });
  for (const tab of tabs) tab.addEventListener('click', () => choose(tab.dataset.pathTab));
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
    tabs[next].focus();
    choose(tabs[next].dataset.pathTab);
  });

  function openHash() {
    const id = selectedFromHash();
    if (!id) return;
    // A fragment pointing to a hidden panel cannot be scrolled to by the browser.
    const panel = panels.get(id);
    const wasHidden = panel.hidden;
    select(id);
    if (wasHidden) panel.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  const initialId = selectedFromHash();
  select(initialId || tabs[0].dataset.pathTab, Boolean(initialId));
  tablist.hidden = false;
  const upperChoices = document.querySelector('.atlas-choices');
  if (upperChoices) upperChoices.hidden = false;
  window.addEventListener('hashchange', openHash);
})();
