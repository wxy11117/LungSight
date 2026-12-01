(() => {
  'use strict';
  const demo = document.querySelector('#demo .demo-app');
  if (!demo) return;

  const sidebar = demo.querySelector('.case-sidebar');
  const buttons = [...sidebar.querySelectorAll('.case-button')];
  const viewer = demo.querySelector('.viewer-panel');
  const stage = viewer.querySelector('.demo-image');
  const image = stage.querySelector('img');
  const label = viewer.querySelector('.viewer-toolbar > div:first-child span');
  const fullButton = viewer.querySelector('.toolbar-actions button');
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let displayed = image.complete && image.naturalWidth ? image.currentSrc : '';
  let selection = 0;

  viewer.id = 'demo-ct-viewport';
  label.setAttribute('aria-live', 'polite');
  label.setAttribute('aria-atomic', 'true');
  const syncSelection = () => {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
    }
  };
  buttons.forEach(button => button.setAttribute('aria-controls', viewer.id));
  syncSelection();

  const removeBackdrop = () => stage.style.removeProperty('--previous-slice');
  // Capture before client.js selects the next case. Only a decoded slice can serve as the backdrop.
  sidebar.addEventListener('click', event => {
    if (!event.target.closest('.case-button')) return;
    selection += 1;
    stage.setAttribute('aria-busy', 'true');
    delete stage.dataset.loadError;
    if (displayed && document.documentElement.dataset.motion === 'full' && !preference.matches) {
      stage.style.setProperty('--previous-slice', `url(${JSON.stringify(displayed)})`);
    }
  }, true);
  sidebar.addEventListener('click', syncSelection);
  sidebar.addEventListener('keydown', event => {
    const index = buttons.indexOf(event.target.closest('.case-button'));
    if (index < 0) return;
    let next;
    switch (event.key) {
      case 'ArrowDown': case 'ArrowRight': next = (index + 1) % buttons.length; break;
      case 'ArrowUp': case 'ArrowLeft': next = (index + buttons.length - 1) % buttons.length; break;
      case 'Home': next = 0; break;
      case 'End': next = buttons.length - 1; break;
      default: return;
    }
    event.preventDefault();
    buttons[next].focus();
    buttons[next].click();
  });

  image.addEventListener('load', () => {
    displayed = image.currentSrc;
    stage.setAttribute('aria-busy', 'false');
    if (!stage.style.getPropertyValue('--previous-slice')) return;
    const current = selection;
    // motion.js owns the incoming image animation and its pause/cancel lifecycle.
    const fade = image.getAnimations?.().find(animation =>
      animation.effect?.getKeyframes().some(frame => 'opacity' in frame)
    );
    if (!fade) {
      removeBackdrop();
      return;
    }
    fade.effect.setKeyframes([{ opacity: 0 }, { opacity: 1 }]);
    const finish = () => {
      if (current === selection) removeBackdrop();
    };
    fade.finished.then(finish, finish);
  });
  image.addEventListener('error', () => {
    displayed = '';
    stage.setAttribute('aria-busy', 'false');
    stage.dataset.loadError = '';
    removeBackdrop();
  });
  window.addEventListener('lungsight:motionchange', () => {
    if (document.documentElement.dataset.motion === 'reduced') removeBackdrop();
  });

  const syncFullscreen = () => {
    const expanded = document.fullscreenElement === viewer;
    fullButton.setAttribute('aria-pressed', String(expanded));
    fullButton.title = expanded ? '退出全屏' : '全屏预览';
  };
  if (document.fullscreenEnabled && viewer.requestFullscreen) {
    syncFullscreen();
    document.addEventListener('fullscreenchange', syncFullscreen);
    fullButton.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement === viewer) await document.exitFullscreen();
        else await viewer.requestFullscreen();
      } catch {
        // The hosting browser can revoke fullscreen permission between clicks.
        syncFullscreen();
      }
    });
  } else {
    fullButton.disabled = true;
    fullButton.title = '当前浏览器不支持全屏预览';
  }
})();
