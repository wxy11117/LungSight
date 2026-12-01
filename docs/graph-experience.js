(() => {
  const section = document.getElementById('tech-graph');
  const canvas = section?.querySelector('.tech-graph-canvas');
  if (!canvas) return;

  const center = canvas.querySelector('.tech-center');
  const tabs = [...canvas.querySelectorAll('[data-tech-index]')];
  const tones = ['data', 'paper', 'model', 'agent', 'governance'];
  let selected = tabs.find(tab => tab.getAttribute('aria-selected') === 'true');
  if (!center || !selected) return;

  let hovered = null;
  let focused = null;
  let traced = null;
  const updateTrace = () => {
    const tab = hovered || focused || selected;
    if (traced === tab) return;
    traced?.parentElement.removeAttribute('data-traced');
    traced = tab;
    traced.parentElement.setAttribute('data-traced', '');
    center.dataset.graphTone = traced.parentElement.dataset.graphTone;
  };

  for (const [index, tab] of tabs.entries()) {
    const key = tab.dataset.techIndex;
    const panel = section.querySelector(`[data-tech-panel="${key}"]`);
    const tone = tones.find(name => tab.classList.contains(name));
    if (!panel || !tone) continue;
    tab.parentElement.dataset.graphTone = panel.dataset.graphTone = tone;
    tab.id ||= `tech-node-${key}`;
    panel.id ||= `tech-detail-${key}`;
    tab.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.tabIndex = 0;
    tab.tabIndex = tab === selected ? 0 : -1;

    tab.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      hovered = tab;
      updateTrace();
    });
    tab.addEventListener('pointerleave', () => {
      if (hovered === tab) hovered = null;
      updateTrace();
    });
    tab.addEventListener('focus', () => {
      hovered = null;
      focused = tab;
      updateTrace();
    });
    tab.addEventListener('blur', () => {
      focused = null;
      updateTrace();
    });
    // client.js owns selection and panel visibility. All input paths reuse its click handler.
    tab.addEventListener('click', () => {
      selected.tabIndex = -1;
      selected = tab;
      selected.tabIndex = 0;
      hovered = null;
      focused = document.activeElement === tab ? tab : null;
      updateTrace();
    });
    tab.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      let next;
      switch (event.key) {
        case 'ArrowLeft': next = index - 1; break;
        case 'ArrowRight': next = index + 1; break;
        case 'ArrowUp':
        case 'ArrowDown': {
          const layout = getComputedStyle(canvas);
          const columns = layout.display === 'grid' ? layout.gridTemplateColumns.split(' ').length : 1;
          next = index + (event.key === 'ArrowDown' ? columns : -columns);
          break;
        }
        case 'Home': next = 0; break;
        case 'End': next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      target.focus();
      target.click();
    });
  }
  updateTrace();

  // Inline routes were exported at a single aspect ratio. Use the current canvas geometry.
  const positionLinks = () => {
    if (!center.offsetWidth) return;
    const cx = center.offsetLeft;
    const cy = center.offsetTop;
    const routes = tabs.map(tab => {
      const wrap = tab.parentElement;
      const dx = cx - wrap.offsetLeft;
      const dy = cy - wrap.offsetTop;
      return { link: wrap.querySelector('.tech-link'), width: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
    });
    for (const { link, width, angle } of routes) {
      link.style.width = `${width}px`;
      link.style.transform = `rotate(${angle}rad)`;
    }
  };
  if ('ResizeObserver' in window) new ResizeObserver(positionLinks).observe(canvas);
  else window.addEventListener('resize', positionLinks);
  positionLinks();
})();
