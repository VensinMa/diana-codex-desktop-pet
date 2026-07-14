(() => {
  'use strict';
  const ids = ['mouseTracking','originalInteractions','alwaysOnTop','showStatus','showSpeech','showTaskDetails','usageMonitoring','launchAtLogin'];
  const scale = document.getElementById('scale');
  const output = document.getElementById('scale-value');
  const settingsWindowScale = document.getElementById('settings-window-scale');
  const settingsWindowScaleOutput = document.getElementById('settings-window-scale-value');
  const settingsFontSize = document.getElementById('settings-font-size');
  const settingsFontSizeOutput = document.getElementById('settings-font-size-value');
  const settingsTheme = document.getElementById('settings-theme');
  const settingsAccent = document.getElementById('settings-accent');
  const taskTitleFontSize = document.getElementById('task-title-font-size');
  const taskTitleFontSizeOutput = document.getElementById('task-title-font-size-value');
  const taskProgressFontSize = document.getElementById('task-progress-font-size');
  const taskProgressFontSizeOutput = document.getElementById('task-progress-font-size-value');
  const taskCardTextLines = document.getElementById('task-card-text-lines');
  const taskCardTextLinesOutput = document.getElementById('task-card-text-lines-value');
  const positionControls = [
    ['taskCardOffsetX','task-card-offset-x'], ['taskCardOffsetY','task-card-offset-y'],
    ['statusBubbleOffsetX','status-bubble-offset-x'], ['statusBubbleOffsetY','status-bubble-offset-y'],
  ].map(([key,id]) => ({ key, input:document.getElementById(id), output:document.getElementById(`${id}-value`) }));
  let applying = false;
  let settings = {};
  let snapshot = { sessions: [], daily: {}, models: {}, modelDaily: {}, tools: [], rateLimits: null, resetCards: [] };
  let range = 'month';

  const fmt = value => Intl.NumberFormat('zh-CN',{notation: value >= 1000000 ? 'compact' : 'standard', maximumFractionDigits:1}).format(value || 0);
  const dateTime = value => value ? new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value)) : '未知';
  const duration = ms => { const s=Math.max(0,Math.floor(ms/1000)); const h=Math.floor(s/3600),m=Math.floor(s%3600/60); return h?`${h}小时 ${m}分`:m?`${m}分`:`${s}秒`; };
  const escapeHtml = value => String(value??'').replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));

  function applyDashboardAppearance(value) {
    const root = document.documentElement;
    const shell = document.querySelector('.app-shell');
    const uiScale = Number(value.settingsWindowScale) || 1;
    const requestedTheme = value.settingsTheme || 'light';
    const theme = requestedTheme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : requestedTheme;
    root.dataset.theme = theme;
    root.style.setProperty('--accent', value.settingsAccent || '#df7c9c');
    root.style.setProperty('--font-scale', String((Number(value.settingsFontSize) || 14) / 14));
    shell.style.zoom = String(uiScale);
    shell.style.width = `${100 / uiScale}%`;
    shell.style.minHeight = `${100 / uiScale}vh`;
  }

  function renderSettings(value) {
    settings = value; applying = true; scale.value=String(Math.round(value.scale*100)); output.value=`${scale.value}%`;
    settingsWindowScale.value=String(Math.round((value.settingsWindowScale||1)*100)); settingsWindowScaleOutput.value=`${settingsWindowScale.value}%`;
    settingsFontSize.value=String(value.settingsFontSize||14); settingsFontSizeOutput.value=`${settingsFontSize.value}px`;
    settingsTheme.value=value.settingsTheme||'light'; settingsAccent.value=value.settingsAccent||'#df7c9c';
    taskTitleFontSize.value=String(value.taskTitleFontSize||13); taskTitleFontSizeOutput.value=`${taskTitleFontSize.value}px`;
    taskProgressFontSize.value=String(value.taskProgressFontSize||11); taskProgressFontSizeOutput.value=`${taskProgressFontSize.value}px`;
    taskCardTextLines.value=String(value.taskCardTextLines||2); taskCardTextLinesOutput.value=`${taskCardTextLines.value} 行`;
    positionControls.forEach(control => { control.input.value=String(Number(value[control.key])||0); control.output.value=`${control.input.value}px`; });
    ids.forEach(id => { const el=document.getElementById(id); if(el) el.checked = id==='launchAtLogin' ? value[id]===true : value[id]!==false; });
    applyDashboardAppearance(value); applying = false; renderResetCards();
  }
  async function update(patch) { if(!applying) renderSettings(await window.dianaPet.updateSettings(patch)); }
  scale.addEventListener('input',()=>{output.value=`${scale.value}%`;}); scale.addEventListener('change',()=>update({scale:Number(scale.value)/100}));
  settingsWindowScale.addEventListener('input',()=>{settingsWindowScaleOutput.value=`${settingsWindowScale.value}%`; applyDashboardAppearance({...settings,settingsWindowScale:Number(settingsWindowScale.value)/100});}); settingsWindowScale.addEventListener('change',()=>update({settingsWindowScale:Number(settingsWindowScale.value)/100}));
  settingsFontSize.addEventListener('input',()=>{settingsFontSizeOutput.value=`${settingsFontSize.value}px`; applyDashboardAppearance({...settings,settingsFontSize:Number(settingsFontSize.value)});}); settingsFontSize.addEventListener('change',()=>update({settingsFontSize:Number(settingsFontSize.value)}));
  settingsTheme.addEventListener('change',()=>update({settingsTheme:settingsTheme.value}));
  settingsAccent.addEventListener('input',()=>applyDashboardAppearance({...settings,settingsAccent:settingsAccent.value})); settingsAccent.addEventListener('change',()=>update({settingsAccent:settingsAccent.value}));
  taskTitleFontSize.addEventListener('input',()=>{taskTitleFontSizeOutput.value=`${taskTitleFontSize.value}px`;}); taskTitleFontSize.addEventListener('change',()=>update({taskTitleFontSize:Number(taskTitleFontSize.value)}));
  taskProgressFontSize.addEventListener('input',()=>{taskProgressFontSizeOutput.value=`${taskProgressFontSize.value}px`;}); taskProgressFontSize.addEventListener('change',()=>update({taskProgressFontSize:Number(taskProgressFontSize.value)}));
  taskCardTextLines.addEventListener('input',()=>{taskCardTextLinesOutput.value=`${taskCardTextLines.value} 行`;}); taskCardTextLines.addEventListener('change',()=>update({taskCardTextLines:Number(taskCardTextLines.value)}));
  positionControls.forEach(control => {
    control.input.addEventListener('input',()=>{ control.output.value=`${control.input.value}px`; });
    control.input.addEventListener('change',()=>update({[control.key]:Number(control.input.value)}));
  });
  ids.forEach(id=>document.getElementById(id)?.addEventListener('change',e=>update({[id]:e.target.checked})));
  document.getElementById('reset').addEventListener('click',()=>update({scale:1,mouseTracking:true,originalInteractions:true,alwaysOnTop:true,showStatus:true,showSpeech:true,showTaskDetails:true,usageMonitoring:true,launchAtLogin:false,settingsWindowScale:1,settingsFontSize:14,settingsTheme:'light',settingsAccent:'#df7c9c',taskTitleFontSize:13,taskProgressFontSize:11,taskCardTextLines:2,taskCardOffsetX:0,taskCardOffsetY:0,statusBubbleOffsetX:0,statusBubbleOffsetY:0}));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(settings.settingsTheme==='system')applyDashboardAppearance(settings);});

  document.querySelectorAll('.nav').forEach(button=>button.addEventListener('click',()=>{
    document.querySelectorAll('.nav,.pane').forEach(el=>el.classList.remove('active')); button.classList.add('active'); document.getElementById(`pane-${button.dataset.pane}`).classList.add('active');
  }));
  const requestedPane=new URLSearchParams(location.search).get('pane'); if(requestedPane) document.querySelector(`.nav[data-pane="${CSS.escape(requestedPane)}"]`)?.click();

  function renderTasks() {
    const sessions=snapshot.allTasks||snapshot.sessions||[]; const counts={running:0,'needs-input':0,ready:0,blocked:0}; sessions.forEach(x=>{if(counts[x.state]!==undefined)counts[x.state]++;});
    document.getElementById('active-count').textContent=String(counts.running+counts['needs-input']+counts.blocked);
    document.getElementById('running-count').textContent=counts.running; document.getElementById('input-count').textContent=counts['needs-input']; document.getElementById('ready-count').textContent=counts.ready; document.getElementById('blocked-count').textContent=counts.blocked;
    const labels={running:'运行中','needs-input':'需要输入',ready:'已完成',blocked:'异常',idle:'空闲'}; const list=document.getElementById('task-list');
    if(!sessions.length){list.className='task-list empty';list.textContent='当前没有任务';return;} list.className='task-list';
    list.innerHTML=sessions.slice(0,30).map(item=>`<article class="task-item"><div class="task-top"><div class="task-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title||'Codex 任务')}</div><span class="state ${escapeHtml(item.state)}">${labels[item.state]||item.state}</span></div><div class="task-progress">${escapeHtml(item.progress||item.currentTool||'等待状态更新')}</div><div class="task-meta"><span>${escapeHtml(item.model||'未知模型')}${item.reasoningEffort?` · ${escapeHtml(item.reasoningEffort)}`:''}</span><span>${item.currentTool?`工具：${escapeHtml(item.currentTool)}`:''}</span><span>${item.durationMs?`耗时 ${duration(item.durationMs)}`:''}</span></div></article>`).join('');
  }

  function renderLimits() {
    const limits=snapshot.rateLimits; const stale=document.getElementById('limit-stale');
    if(!limits){stale.classList.remove('hidden');stale.textContent='尚未收到额度数据。完成一次 Codex 模型响应后会自动同步。';return;} stale.classList.toggle('hidden',Date.now()-(limits.updatedAt||0)<10*60*1000);
    if(!stale.classList.contains('hidden')) stale.textContent=`额度快照更新于 ${dateTime(limits.updatedAt)}，可能已过期。`;
    document.getElementById('plan-badge').textContent=(limits.plan_type||'未知').toUpperCase();
    const fill=(prefix,windowData)=>{const remaining=windowData?Math.max(0,100-Number(windowData.used_percent||0)):null;document.getElementById(`${prefix}-remaining`).textContent=remaining===null?'—':`${remaining.toFixed(0)}% 剩余`;document.getElementById(`${prefix}-bar`).style.width=`${remaining||0}%`;document.getElementById(`${prefix}-label`).textContent=windowData?`${duration(windowData.window_minutes*60000)}额度窗口`:(prefix==='primary'?'主要额度':'次要额度');document.getElementById(`${prefix}-reset`).textContent=windowData?.resets_at?`重置：${dateTime(windowData.resets_at*1000)}\n剩余 ${duration(windowData.resets_at*1000-Date.now())}`:'未提供';}; fill('primary',limits.primary);fill('secondary',limits.secondary);
    const credits=limits.credits; const individual=limits.individual_limit; document.getElementById('credits-info').textContent=credits?(credits.unlimited?'无限 Credits':credits.balance!=null?`余额 ${credits.balance}`:credits.has_credits?'可用':'无可用 Credits'):individual?`月度限制 ${individual}`:'当前方案未提供';
    const server=[]; for(const entry of limits.reset_cards||limits.resets||[]){server.push(`<div class="reset-item"><div><strong>${escapeHtml(entry.name||'重置项')}</strong><small>${dateTime((entry.expires_at||entry.expiresAt)*1000)}</small></div></div>`);} document.getElementById('server-resets').innerHTML=server.join('')||'<p class="muted">当前 Codex 数据没有重置卡字段</p>';
  }

  function renderResetCards() {
    const cards=settings.resetCards||[]; const list=document.getElementById('reset-card-list'); if(!list)return;
    list.innerHTML=cards.length?cards.sort((a,b)=>a.expiresAt-b.expiresAt).map(card=>`<div class="reset-item ${card.expiresAt<Date.now()?'expired':''}"><div><strong>${escapeHtml(card.name)}</strong><small>${card.expiresAt<Date.now()?'已到期':'剩余 '+duration(card.expiresAt-Date.now())} · ${dateTime(card.expiresAt)}</small></div><button class="secondary remove-card" data-id="${escapeHtml(card.id)}">删除</button></div>`).join(''):'<p class="muted">尚未登记重置卡</p>';
    list.querySelectorAll('.remove-card').forEach(btn=>btn.addEventListener('click',()=>update({resetCards:cards.filter(card=>card.id!==btn.dataset.id)})));
  }

  const zero=()=>({input:0,cached:0,output:0,reasoning:0,total:0,responses:0}); const add=(a,b)=>{for(const k of ['input','cached','output','reasoning','total','responses'])a[k]+=Number(b?.[k]||0);return a;};
  function dayMatches(day){const now=new Date(),d=new Date(`${day}T00:00:00`);return range==='total'||(range==='day'&&day===now.toISOString().slice(0,10))||(range==='month'&&d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth());}
  function selectedUsage(days){const out=zero();Object.entries(days||{}).forEach(([day,val])=>{if(dayMatches(day))add(out,val);});return out;}
  function renderUsage() {
    const total=selectedUsage(snapshot.daily); const uncached=Math.max(0,total.input-total.cached),rate=total.input?total.cached/total.input*100:0;
    document.getElementById('total-tokens').textContent=fmt(total.total);document.getElementById('cache-rate').textContent=`${rate.toFixed(1)}%`;document.getElementById('uncached-tokens').textContent=fmt(uncached);document.getElementById('output-tokens').textContent=fmt(total.output);
    const entries=Object.entries(snapshot.daily||{}).filter(([day])=>dayMatches(day)).slice(range==='total'?-60:-31); const max=Math.max(1,...entries.map(([,v])=>v.total));document.getElementById('trend-chart').innerHTML=entries.length?entries.map(([day,v])=>`<i class="trend-bar" style="--height:${Math.max(2,v.total/max*100)}%" data-tip="${day} · ${fmt(v.total)}"></i>`).join(''):'<p class="muted">该时间范围暂无数据</p>';
    document.getElementById('range-caption').textContent=range==='day'?'今日':range==='month'?'本月':'累计（图表显示最近 60 个活跃日）';
    const models=Object.entries(snapshot.modelDaily||{}).map(([model,days])=>[model,selectedUsage(days)]).filter(([,v])=>v.total>0).sort((a,b)=>b[1].total-a[1].total);const modelMax=Math.max(1,...models.map(([,v])=>v.total));document.getElementById('model-list').innerHTML=models.length?models.map(([model,v])=>{const hit=v.input?v.cached/v.input*100:0;return `<details><summary><span>${escapeHtml(model)}</span><strong>${fmt(v.total)}</strong></summary><div class="model-bar"><i style="width:${v.total/modelMax*100}%"></i></div><div class="detail-body"><span>输入 <b>${fmt(v.input)}</b></span><span>缓存命中 <b>${fmt(v.cached)}</b></span><span>未命中 <b>${fmt(Math.max(0,v.input-v.cached))}</b></span><span>输出 <b>${fmt(v.output)}</b></span><span>推理输出 <b>${fmt(v.reasoning)}</b></span><span>命中率 <b>${hit.toFixed(1)}%</b></span></div></details>`;}).join(''):'<p class="muted">暂无模型数据</p>';
    document.getElementById('tool-list').innerHTML=(snapshot.tools||[]).slice(0,30).map(tool=>`<div class="tool-row"><span>${escapeHtml(tool.name)}</span><strong>${fmt(tool.calls)} 次</strong></div>`).join('')||'<p class="muted">暂无工具调用</p>';
  }

  function receive(data){snapshot=data;document.getElementById('data-updated').textContent=data.monitorUpdatedAt?`${dateTime(data.monitorUpdatedAt)} 更新`:'等待同步';renderTasks();renderLimits();renderUsage();}
  document.querySelectorAll('[data-range]').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('[data-range]').forEach(x=>x.classList.remove('active'));btn.classList.add('active');range=btn.dataset.range;renderUsage();}));
  document.getElementById('refresh-tasks').addEventListener('click',async()=>receive(await window.dianaPet.getState()));
  const dialog=document.getElementById('card-dialog');document.getElementById('add-card').addEventListener('click',()=>{const d=new Date(Date.now()+7*86400000);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());document.getElementById('card-expiry').value=d.toISOString().slice(0,16);dialog.showModal();});document.getElementById('save-card').addEventListener('click',event=>{const expiresAt=new Date(document.getElementById('card-expiry').value).getTime();if(!expiresAt){event.preventDefault();return;}update({resetCards:[...(settings.resetCards||[]),{id:`${Date.now()}-${Math.random().toString(16).slice(2)}`,name:document.getElementById('card-name').value||'重置卡',expiresAt}]});});
  window.dianaPet.onSettings(renderSettings);window.dianaPet.onState(receive);Promise.all([window.dianaPet.getSettings(),window.dianaPet.getState()]).then(([s,d])=>{renderSettings(s);receive(d);});setInterval(renderResetCards,60000);
})();
