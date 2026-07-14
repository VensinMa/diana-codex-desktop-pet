(async () => {
  'use strict';
  const WIDTH = 420;
  const HEIGHT = 520;
  const ALPHA_HIT_THRESHOLD = 40;
  const canvas = document.getElementById('live2d');
  const statusText = document.getElementById('status-text');
  const speech = document.getElementById('speech');
  const panel = document.getElementById('activity-panel');
  const activityList = document.getElementById('activity-list');
  const taskStatus = document.getElementById('task-status');
  const taskTitle = document.getElementById('task-title');
  const taskProgress = document.getElementById('task-progress');
  let speechTimer = null;
  let actionTimer = null;
  let stateRepeatTimer = null;
  let currentState = 'idle';
  let mouseTracking = true;
  let originalInteractions = true;
  let showTaskDetails = true;
  let taskOffsetY = 0;
  let statusOffsetY = 0;
  let lastPassthrough = null;
  let lastPointer = { x: -1, y: -1 };

  const renderResolution = Math.max(2, Math.min(3, (window.devicePixelRatio || 1) * 1.5));
  const app = new PIXI.Application({
    view: canvas, width: WIDTH, height: HEIGHT,
    transparent: true, backgroundAlpha: 0, antialias: true, autoStart: true,
    preserveDrawingBuffer: true, autoDensity: true, resolution: renderResolution,
  });
  const model = await PIXI.live2d.Live2DModel.from('assets/live2d/Diana/Diana.model3.json', { autoInteract: false });
  app.stage.addChild(model);
  const bounds = model.getLocalBounds();
  const scale = Math.min((WIDTH * .95) / bounds.width, (HEIGHT * .93) / bounds.height) * .88;
  model.pivot.set(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  model.scale.set(scale);
  model.position.set(WIDTH / 2, HEIGHT * .44);
  model.interactive = false;

  const stateMotion = { idle: 'Idle', running: 'Shake', 'needs-input': 'Tap= =  左蝴蝶结', ready: 'Tap耳朵-发卡', blocked: 'Tap哭 -眼角' };
  const labels = { idle: 'Idle', running: 'Running', 'needs-input': 'Needs input', ready: 'Ready', blocked: 'Blocked' };
  const messages = {
    idle: '然然陪你等一会儿~', running: 'Codex 正在努力工作！',
    'needs-input': '这里需要你决定一下哦', ready: '任务完成啦！快来看看~', blocked: '呜呜……任务遇到问题了',
  };
  // The original mawenxin.cn Diana touch list, in the same order and wording.
  const clickActions = [
    ['Tap生气 -领结', '嘉心糖屁用没有', 4300],
    ['Tap= =  左蝴蝶结', '有人急了，但我不说是谁~', 5000],
    ['Tap哭 -眼角', '呜呜...呜呜呜....', 7000],
    ['Tap害羞-中间刘海', '想然然了没有呀~', 4500],
    ['Tap抱阿草-左手', '阿草好软呀~', 5500],
    ['Tap摇头- 身体', '不要再戳啦！好痒！', 3500],
    ['Tap耳朵-发卡', '嗷呜~~~', 4500],
    ['Leave', 'zzZ。。。', 8000],
    ['Tap右头发', '哇！好吃的！', 3500],
  ];

  function setPassthrough(ignore) {
    if (lastPassthrough === ignore) return;
    lastPassthrough = ignore;
    window.dianaPet.setPassthrough(ignore);
  }

  function isUiPoint(x, y) {
    const element = document.elementFromPoint(x, y);
    return Boolean(element?.closest?.('#status-bubble, #task-status, #activity-panel, button'));
  }

  function alphaAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) return 0;
    const x = Math.floor((clientX - rect.left) * canvas.width / rect.width);
    const y = Math.floor((rect.bottom - clientY) * canvas.height / rect.height) - 1;
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return 0;
    const gl = app.renderer.gl;
    const pixel = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3];
  }

  function updateHitTest(x, y) {
    lastPointer = { x, y };
    if (dragging) { setPassthrough(false); return; }
    const ui = isUiPoint(x, y);
    const alpha = alphaAt(x, y);
    const ignore = !(ui || alpha > ALPHA_HIT_THRESHOLD);
    setPassthrough(ignore);
  }

  function say(text, duration = 2600) {
    if (speechTimer) clearTimeout(speechTimer);
    speech.textContent = text;
    speech.classList.add('show');
    speechTimer = setTimeout(() => speech.classList.remove('show'), duration);
  }

  function play(group) {
    const manager = model.internalModel.motionManager;
    if (manager && typeof manager.stopAllMotions === 'function') manager.stopAllMotions();
    Promise.resolve(model.motion(group, 0, 3)).catch(error => console.error('motion failed', group, error));
  }

  function applyState(state, announce = true) {
    currentState = stateMotion[state] ? state : 'idle';
    document.body.dataset.state = currentState;
    statusText.textContent = labels[currentState];
    if (actionTimer) clearTimeout(actionTimer);
    if (stateRepeatTimer) clearTimeout(stateRepeatTimer);
    play(stateMotion[currentState]);
    if (announce) say(messages[currentState]);
    if (currentState === 'running' || currentState === 'needs-input') {
      stateRepeatTimer = setTimeout(() => applyState(currentState, false), currentState === 'running' ? 9000 : 13000);
    }
  }

  function randomAction() {
    if (!originalInteractions) return;
    const [motion, text, duration] = clickActions[Math.floor(Math.random() * clickActions.length)];
    if (actionTimer) clearTimeout(actionTimer);
    play(motion);
    say(text, Math.min(duration, 3300));
    actionTimer = setTimeout(() => applyState(currentState, false), duration);
  }

  function namedAction(motion) {
    const known = clickActions.find(item => item[0] === motion);
    const textByMotion = {
      'Tap哭 -眼角': '呜呜...呜呜呜....', 'Shake': '别摇啦！', 'Tap摇头- 身体': '不要再戳啦！好痒！',
      'Tap打瞌睡- 呆毛': '啊~', 'Tap左头发': '嘿嘿~', 'Tap= =  左蝴蝶结': '有人急了，但我不说是谁~',
    };
    if (actionTimer) clearTimeout(actionTimer);
    play(motion);
    say(known?.[1] || textByMotion[motion] || '嘉然来啦~', 3000);
    actionTimer = setTimeout(() => applyState(currentState, false), known?.[2] || 4500);
  }

  function receive(snapshot) {
    const sessions = snapshot.sessions || [];
    activityList.innerHTML = sessions.length ? sessions.map(item => {
      const name = item.sessionId === '_manual' ? '手动测试' : `任务 ${String(item.sessionId).slice(0, 8)}`;
      const detail = item.cwd ? item.cwd.replace(/^.*[\\/]/, '') : item.event;
      return `<div class="activity"><strong>${name} · ${labels[item.state] || item.state}</strong><small>${detail || ''}</small></div>`;
    }).join('') : '<div class="activity"><strong>当前没有活动任务</strong><small>嘉然正在待机</small></div>';
    const current = snapshot.current || {};
    const state = current.state || 'idle';
    taskTitle.textContent = current.title || 'Codex 任务';
    const stateProgress = state === 'ready' ? '已完成' : state === 'blocked' ? '任务遇到问题' : state === 'needs-input' ? '等待你的输入' : state === 'idle' ? '当前会话空闲' : '正在运行…';
    const extra = (snapshot.sessions?.length || 0) > 1 ? ` · 另有 ${snapshot.sessions.length - 1} 个任务` : '';
    taskProgress.textContent = `${current.taskText || current.progress || (current.currentTool ? `正在使用 ${current.currentTool}` : stateProgress)}${extra}`;
    const hasSelectedThread = current.isForegroundThread || (current.sessionId && current.sessionId !== 'desktop');
    taskStatus.classList.toggle('hidden', !showTaskDetails || (!hasSelectedThread && state === 'idle'));
    if (state !== currentState) applyState(state, true);
  }

  function updateUiAnchor() {
    const rect = canvas.getBoundingClientRect();
    const visible = model.getBounds();
    const modelTop = rect.top + (visible.y / HEIGHT) * rect.height;
    const cardHeight = Math.max(54, taskStatus.offsetHeight || 54);
    const statusDelta = document.body.classList.contains('compact-pet') ? cardHeight + 6 : 11;
    const minimumForTask = 12 - Math.min(0, taskOffsetY);
    const minimumForStatus = 12 - statusDelta - Math.min(0, statusOffsetY);
    const anchorTop = Math.max(12, minimumForTask, minimumForStatus, Math.round(modelTop - cardHeight - 18));
    document.body.style.setProperty('--task-card-height', `${cardHeight}px`);
    document.body.style.setProperty('--ui-anchor-top', `${anchorTop}px`);
  }

  function applySettings(value) {
    mouseTracking = value.mouseTracking !== false;
    originalInteractions = value.originalInteractions !== false;
    showTaskDetails = value.showTaskDetails !== false;
    document.body.classList.toggle('hide-task-details', !showTaskDetails);
    document.body.classList.toggle('hide-status', value.showStatus === false);
    document.body.classList.toggle('hide-speech', value.showSpeech === false);
    document.body.classList.toggle('compact-pet', Number(value.scale || 1) < 0.9);
    document.body.style.setProperty('--pet-scale', String(value.scale || 1));
    document.body.style.setProperty('--task-title-size', `${value.taskTitleFontSize || 13}px`);
    document.body.style.setProperty('--task-progress-size', `${value.taskProgressFontSize || 11}px`);
    document.body.style.setProperty('--task-text-lines', String(value.taskCardTextLines || 2));
    taskOffsetY = Number(value.taskCardOffsetY) || 0;
    statusOffsetY = Number(value.statusBubbleOffsetY) || 0;
    document.body.style.setProperty('--task-offset-x', `${Number(value.taskCardOffsetX) || 0}px`);
    document.body.style.setProperty('--task-offset-y', `${Number(value.taskCardOffsetY) || 0}px`);
    document.body.style.setProperty('--status-offset-x', `${Number(value.statusBubbleOffsetX) || 0}px`);
    document.body.style.setProperty('--status-offset-y', `${Number(value.statusBubbleOffsetY) || 0}px`);
    updateUiAnchor();
    requestAnimationFrame(updateUiAnchor);
    updateHitTest(lastPointer.x, lastPointer.y);
  }

  let pressTimer = null;
  let dragging = false;
  let pressedPointer = null;
  let lastScreenX = 0;
  let lastScreenY = 0;

  async function finishPress(event, openOnShortPress) {
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = null;
    const wasDragging = dragging;
    dragging = false;
    document.body.classList.remove('dragging');
    if (pressedPointer !== null && canvas.hasPointerCapture(pressedPointer)) canvas.releasePointerCapture(pressedPointer);
    pressedPointer = null;
    if (openOnShortPress && !wasDragging) {
      const result = await window.dianaPet.primaryAction();
      if (!result?.restored) randomAction();
    }
    updateHitTest(event?.clientX ?? lastPointer.x, event?.clientY ?? lastPointer.y);
    event?.preventDefault();
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || alphaAt(event.clientX, event.clientY) <= ALPHA_HIT_THRESHOLD) return;
    event.preventDefault();
    setPassthrough(false);
    pressedPointer = event.pointerId;
    lastScreenX = event.screenX;
    lastScreenY = event.screenY;
    canvas.setPointerCapture(event.pointerId);
    pressTimer = setTimeout(() => { dragging = true; document.body.classList.add('dragging'); say('拖动然然吧~', 1200); }, 320);
  });
  canvas.addEventListener('pointermove', event => {
    if (!dragging || event.pointerId !== pressedPointer) return;
    const deltaX = event.screenX - lastScreenX;
    const deltaY = event.screenY - lastScreenY;
    lastScreenX = event.screenX;
    lastScreenY = event.screenY;
    if (deltaX || deltaY) window.dianaPet.moveBy(deltaX, deltaY);
  });
  canvas.addEventListener('pointerup', event => { if (event.pointerId === pressedPointer) finishPress(event, true); });
  canvas.addEventListener('pointercancel', event => finishPress(event, false));
  document.addEventListener('mousemove', event => updateHitTest(event.clientX, event.clientY), { passive: true });
  document.addEventListener('mouseleave', () => setPassthrough(true));
  document.addEventListener('contextmenu', event => {
    if (!isUiPoint(event.clientX, event.clientY) && alphaAt(event.clientX, event.clientY) <= ALPHA_HIT_THRESHOLD) return;
    event.preventDefault();
    setPassthrough(false);
    window.dianaPet.showContextMenu();
  });

  document.getElementById('status-bubble').addEventListener('click', () => panel.classList.toggle('hidden'));
  taskStatus.addEventListener('click', () => panel.classList.toggle('hidden'));
  document.getElementById('close-panel').addEventListener('click', () => panel.classList.add('hidden'));
  document.getElementById('open-codex').addEventListener('click', () => window.dianaPet.openCodex());
  document.getElementById('pet-settings').addEventListener('click', () => window.dianaPet.openSettings());
  document.getElementById('hide-pet').addEventListener('click', () => window.dianaPet.hide());

  window.dianaPet.onState(receive);
  window.dianaPet.onSettings(applySettings);
  window.dianaPet.onRandomAction(randomAction);
  window.dianaPet.onPlayAction(namedAction);
  window.dianaPet.onCursor(point => {
    if (!dragging && Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
      // Global cursor polling also restores hit testing after Windows has routed
      // transparent pixels to the window underneath.
      updateHitTest(point.x, point.y);
      const rect = canvas.getBoundingClientRect();
      const logicalX = (point.x - rect.left) * WIDTH / rect.width;
      const logicalY = (point.y - rect.top) * HEIGHT / rect.height;
      if (mouseTracking) model.focus(logicalX, logicalY);
    }
  });
  receive(await window.dianaPet.getState());
  applySettings(await window.dianaPet.getSettings());
  setTimeout(() => updateHitTest(lastPointer.x, lastPointer.y), 100);
  // Match the website entrance animation.
  setTimeout(() => namedAction('Tap抱阿草-左手'), 450);
  window.__DIANA_DESKTOP_READY__ = true;
  window.__DIANA_RENDER_RESOLUTION__ = renderResolution;
})().catch(error => {
  document.body.dataset.state = 'blocked';
  document.getElementById('status-text').textContent = '加载失败';
  document.getElementById('speech').textContent = String(error.message || error);
  document.getElementById('speech').classList.add('show');
  window.__DIANA_DESKTOP_ERROR__ = String(error.stack || error);
});
