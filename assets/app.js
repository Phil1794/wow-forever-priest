/* =========================================================
   WoW Forever · Priest Talent Calculator
   Vanilla JS, no dependencies.
   ========================================================= */
(() => {
  'use strict';

  const STORAGE_KEY = 'wf-priest-build-v1';
  const VERSION_CACHE_KEY = 'wf-priest-version-cache-v1';
  const CHECK_INTERVAL = 24 * 60 * 60 * 1000;
  const TREE_COLORS = {
    discipline: '#C9A227',
    holy: '#E4D6B0',
    shadow: '#9B7EDE',
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const els = {
    buildLabel: $('#buildLabel'),
    footerBuild: $('#footerBuild'),
    pointsSpent: $('#pointsSpent'),
    pointsMax: $('#pointsMax'),
    treeBreakdown: $('#treeBreakdown'),
    trees: $('#trees'),
    loadingCard: $('#loadingCard'),
    versionPill: $('#versionPill'),
    versionText: $('#versionText'),
    lastCheck: $('#lastCheck'),
    versionBanner: $('#versionBanner'),
    bannerTitle: $('#bannerTitle'),
    bannerText: $('#bannerText'),
    bannerRetry: $('#bannerRetry'),
    resetBtn: $('#resetBtn'),
    copyBtn: $('#copyBtn'),
    importBtn: $('#importBtn'),
    helpBtn: $('#helpBtn'),
    tooltip: $('#tooltip'),
    panel: $('#talentPanel'),
    panelBackdrop: $('#panelBackdrop'),
    panelClose: $('#panelClose'),
    panelIcon: $('#panelIcon'),
    panelName: $('#panelName'),
    panelRank: $('#panelRank'),
    panelBody: $('#panelBody'),
    panelMinus: $('#panelMinus'),
    panelPlus: $('#panelPlus'),
    toast: $('#toast'),
    importDialog: $('#importDialog'),
    importForm: $('#importForm'),
    importText: $('#importText'),
    importError: $('#importError'),
    helpDialog: $('#helpDialog'),
    helpBuild: $('#helpBuild'),
    helpGenerated: $('#helpGenerated'),
    versionDialog: $('#versionDialog'),
    vData: $('#vData'),
    vGenerated: $('#vGenerated'),
    vLatest: $('#vLatest'),
    vChecked: $('#vChecked'),
    vIntegrity: $('#vIntegrity'),
    vHint: $('#vHint'),
    recheckBtn: $('#recheckBtn'),
    viewTabs: $$('.view-tab'),
    skillsView: $('#skillsView'),
    skillTabs: $('#skillTabs'),
    skillsSummary: $('#skillsSummary'),
    globalTalents: $('#globalTalents'),
    skillsContent: $('#skillsContent'),
    skillSearch: $('#skillSearch'),
    skillModeButtons: $$('.seg-btn'),
    skillDialog: $('#skillDialog'),
    skillDialogIcon: $('#skillDialogIcon'),
    skillDialogName: $('#skillDialogName'),
    skillDialogMeta: $('#skillDialogMeta'),
    skillDialogBody: $('#skillDialogBody'),
  };

  const state = {
    data: null,
    version: null,
    order: [],
    byId: new Map(),
    ranks: new Map(),
    treePoints: [],
    totalPoints: 0,
    maxPoints: 51,
    selectedId: null,
    isMobile: window.matchMedia('(hover: none), (pointer: coarse)').matches,
    versionStatus: 'checking',
    latestBuild: null,
    lastCheckAt: null,
    checking: false,
    integrity: 'unavailable',
    integrityMessage: '',
    toastTimer: null,
    skills: null,
    view: 'talents',
    skillLine: null,
    skillMode: 'level',
    skillQuery: '',
  };

  /* ---------- helpers ---------- */

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  const hexToRgb = (hex) => {
    const value = String(hex || '#D6B76C').replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const num = parseInt(full, 16);
    return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`;
  };

  const treeColor = (tree) => TREE_COLORS[tree.key] || '#D6B76C';

  const formatDate = (value) => {
    if (!value) return '—';
    const text = String(value);
    return text.slice(0, 10);
  };

  const formatTime = (date) => {
    if (!date) return '';
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  };

  const debounce = (fn, wait) => {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  };

  function showToast(message, type = '') {
    els.toast.textContent = message;
    els.toast.className = `toast is-show${type ? ` is-${type}` : ''}`;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.className = 'toast';
    }, 2400);
  }

  /* ---------- model ---------- */

  function buildModel(data) {
    state.data = data;
    state.maxPoints = Number(data?.rules?.maxPoints) || 51;
    state.order = Array.isArray(data.talents)
      ? data.talents.slice().sort((a, b) => a.tree - b.tree || a.row - b.row || a.col - b.col)
      : [];
    state.byId = new Map(state.order.map((t) => [t.id, t]));
    state.ranks = new Map(state.order.map((t) => [t.id, 0]));
    state.treePoints = data.trees.map(() => 0);
    state.totalPoints = 0;
    state.skills = data.skills && Array.isArray(data.skills.groups) ? data.skills : null;
    state.skillLine = state.skills?.lines?.[0]?.id ?? null;
  }

  function tierName(talent) {
    return state.data?.trees?.[talent.tree]?.name || '本系';
  }

  function requirementBlock(talent) {
    const points = state.treePoints[talent.tree] || 0;
    if (talent.tierReq > 0 && points < talent.tierReq) {
      return `需要 ${talent.tierReq} 点${tierName(talent)}天赋`;
    }
    for (const req of talent.requires || []) {
      const prereq = state.byId.get(req.id);
      const rank = state.ranks.get(req.id) || 0;
      if (rank < req.rank) {
        return `需要「${prereq?.name || '前置天赋'}」点满`;
      }
    }
    return '';
  }

  function addBlockReason(talent) {
    const rank = state.ranks.get(talent.id) || 0;
    if (rank >= talent.maxRank) return '这个天赋已经点满';
    if (state.totalPoints >= state.maxPoints) return '51 点天赋已经用完';
    return requirementBlock(talent);
  }

  function removalBlockReason(talent) {
    const rank = state.ranks.get(talent.id) || 0;
    if (rank <= 0) return '这个天赋还没有加点';

    const newRank = rank - 1;
    const newTreePoints = (state.treePoints[talent.tree] || 0) - 1;

    // If this talent keeps a point, it must still meet its own tier gate.
    if (newRank > 0 && newTreePoints < talent.tierReq) {
      return `需要保留 ${talent.tierReq} 点${tierName(talent)}天赋`;
    }

    for (const other of state.order) {
      if (other.id === talent.id) continue;
      const otherRank = state.ranks.get(other.id) || 0;
      if (!otherRank) continue;

      if (other.tree === talent.tree && other.tierReq > newTreePoints) {
        return `请先移除「${other.name}」等深层天赋`;
      }
      for (const req of other.requires || []) {
        if (req.id === talent.id && newRank < req.rank) {
          return `请先移除「${other.name}」`;
        }
      }
    }
    return '';
  }

  function validateRanks(ranks) {
    let total = 0;
    const treePoints = state.data.trees.map(() => 0);
    for (const talent of state.order) {
      const rank = ranks.get(talent.id) || 0;
      if (!Number.isInteger(rank) || rank < 0 || rank > talent.maxRank) return false;
      total += rank;
      treePoints[talent.tree] += rank;
    }
    if (total > state.maxPoints) return false;
    for (const talent of state.order) {
      const rank = ranks.get(talent.id) || 0;
      if (!rank) continue;
      if (treePoints[talent.tree] < talent.tierReq) return false;
      for (const req of talent.requires || []) {
        if ((ranks.get(req.id) || 0) < req.rank) return false;
      }
    }
    return true;
  }

  /* ---------- rendering ---------- */

  function renderTrees() {
    if (!state.data || !state.order.length) {
      els.trees.innerHTML = '<div class="state-card is-error">没有可用的天赋数据。</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    state.data.trees.forEach((tree, treeIndex) => {
      const talents = state.order.filter((t) => t.tree === treeIndex);
      const color = treeColor(tree);
      const section = document.createElement('section');
      section.className = 'tree';
      section.dataset.tree = String(treeIndex);
      section.style.setProperty('--i', String(treeIndex));
      section.style.setProperty('--tree-accent', color);
      section.style.setProperty('--tree-rgb', hexToRgb(color));

      section.innerHTML = `
        <header class="tree-head">
          <img class="tree-icon" src="assets/icons/${escapeHtml(tree.icon || 'spell_holy_holybolt')}.jpg" alt="" loading="lazy" draggable="false">
          <div class="tree-head-text">
            <h2>${escapeHtml(tree.name)}</h2>
            <p>${talents.length} 个天赋</p>
          </div>
          <div class="tree-points" data-tree-points>0<small> 点</small></div>
        </header>
        <div class="tree-body">
          <div class="tree-grid-wrap">
            <svg class="arrows" aria-hidden="true"></svg>
            <div class="tree-grid" role="group" aria-label="${escapeHtml(tree.name)}天赋">
              ${talents.map(talentTileHtml).join('')}
            </div>
          </div>
        </div>`;
      frag.appendChild(section);
    });

    els.trees.innerHTML = '';
    els.trees.appendChild(frag);

    $$('.talent', els.trees).forEach((tile) => {
      const talent = state.byId.get(Number(tile.dataset.id));
      if (!talent) return;
      bindTile(tile, talent);
    });

    state.data.trees.forEach((_, treeIndex) => {
      const section = $(`.tree[data-tree="${treeIndex}"]`, els.trees);
      if (section) layoutArrows(section);
    });
    requestAnimationFrame(relayoutArrows);
  }

  function talentTileHtml(talent) {
    const icon = talent.icon
      ? `<img src="assets/icons/${escapeHtml(talent.icon)}.jpg" alt="" loading="lazy" draggable="false">`
      : '<span class="talent-fallback" aria-hidden="true">✦</span>';
    return `<button class="talent" type="button" data-id="${talent.id}"
      style="grid-row:${talent.row + 1};grid-column:${talent.col + 1}"
      aria-label="${escapeHtml(talent.name)}">
      ${icon}
      <span class="rank">0/${talent.maxRank}</span>
    </button>`;
  }

  function updateAll({ save = true } = {}) {
    if (!state.data) return;

    const treePoints = state.data.trees.map(() => 0);
    let total = 0;
    for (const talent of state.order) {
      const rank = state.ranks.get(talent.id) || 0;
      treePoints[talent.tree] += rank;
      total += rank;
    }
    state.treePoints = treePoints;
    state.totalPoints = total;

    els.pointsSpent.textContent = String(total);
    els.pointsMax.textContent = String(state.maxPoints);

    els.treeBreakdown.innerHTML = state.data.trees.map((tree, index) => (
      `<span class="tree-chip" style="--chip:${treeColor(tree)}">${escapeHtml(tree.name)} <strong>${treePoints[index]}</strong></span>`
    )).join('');

    state.data.trees.forEach((tree, index) => {
      const section = $(`.tree[data-tree="${index}"]`, els.trees);
      if (!section) return;
      const label = $('[data-tree-points]', section);
      if (label) label.innerHTML = `${treePoints[index]}<small> 点</small>`;
    });

    $$('.talent', els.trees).forEach((tile) => {
      const talent = state.byId.get(Number(tile.dataset.id));
      if (!talent) return;
      const rank = state.ranks.get(talent.id) || 0;
      const locked = rank === 0 && Boolean(requirementBlock(talent));
      const maxed = rank >= talent.maxRank;
      const selected = talent.id === state.selectedId;

      tile.classList.toggle('has-points', rank > 0);
      tile.classList.toggle('is-maxed', maxed);
      tile.classList.toggle('is-locked', locked);
      tile.classList.toggle('is-selected', selected);

      const rankEl = $('.rank', tile);
      if (rankEl) rankEl.textContent = `${rank}/${talent.maxRank}`;

      const treeLabel = state.data.trees[talent.tree]?.name || '';
      const requirement = rank ? '' : requirementBlock(talent);
      tile.setAttribute('aria-label',
        `${talent.name}，${treeLabel}，${rank}/${talent.maxRank}${requirement ? `，${requirement}` : ''}`);
    });

    updateArrowStates();
    if (save) persistBuild();
    updatePanel();
  }

  function updateArrowStates() {
    $$('.arrows path[data-req]', els.trees).forEach((path) => {
      const rank = state.ranks.get(Number(path.dataset.req)) || 0;
      const required = Number(path.dataset.need) || 1;
      path.classList.toggle('is-active', rank >= required);
    });
  }

  function layoutArrows(section) {
    const wrap = $('.tree-grid-wrap', section);
    const svg = $('.arrows', section);
    const grid = $('.tree-grid', section);
    if (!wrap || !svg || !grid) return;

    const wrapRect = wrap.getBoundingClientRect();
    const width = Math.max(1, Math.round(wrapRect.width));
    const height = Math.max(1, Math.round(wrapRect.height));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));

    const treeIndex = section.dataset.tree;
    const markerId = `arrowhead-${treeIndex}`;
    const parts = [`<defs><marker id="${markerId}" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="rgba(214,183,108,0.42)"/></marker></defs>`];

    for (const talent of state.order) {
      if (talent.tree !== Number(treeIndex)) continue;
      if (!talent.requires?.length) continue;
      const target = $(`.talent[data-id="${talent.id}"]`, grid);
      if (!target) continue;
      const targetRect = target.getBoundingClientRect();

      for (const req of talent.requires) {
        const source = $(`.talent[data-id="${req.id}"]`, grid);
        if (!source) continue;
        const sourceRect = source.getBoundingClientRect();

        const x1 = sourceRect.left - wrapRect.left + sourceRect.width / 2;
        const y1 = sourceRect.top - wrapRect.top + sourceRect.height - 1;
        const x2 = targetRect.left - wrapRect.left + targetRect.width / 2;
        const y2 = targetRect.top - wrapRect.top + 1;
        const bend = Math.max(16, Math.min(40, Math.abs(y2 - y1) / 3));
        const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + bend).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - bend).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        parts.push(`<path d="${d}" data-req="${req.id}" data-need="${req.rank}" marker-end="url(#${markerId})"></path>`);
      }
    }

    svg.innerHTML = parts.join('');
    updateArrowStates();
  }

  const relayoutArrows = debounce(() => {
    $$('.tree', els.trees).forEach((section) => layoutArrows(section));
  }, 120);

  /* ---------- tile interaction ---------- */

  function bindTile(tile, talent) {
    let pressTimer = null;
    let pressFired = false;

    const clearPress = () => {
      clearTimeout(pressTimer);
      pressTimer = null;
    };

    tile.addEventListener('click', (event) => {
      if (pressFired) {
        pressFired = false;
        event.preventDefault();
        return;
      }
      if (event.shiftKey) {
        const reason = removalBlockReason(talent);
        if (reason) showToast(reason, 'warn');
        else removePoint(talent, tile);
        return;
      }
      const reason = addBlockReason(talent);
      if (state.isMobile) {
        openPanel(talent);
        if (reason) showToast(reason, 'warn');
        else addPoint(talent, tile);
      } else if (reason) {
        showToast(reason, 'warn');
        showTooltip(talent, tile);
      } else {
        addPoint(talent, tile);
      }
    });

    tile.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      hideTooltip();
      if (state.isMobile) return; // long press handles removal
      const reason = removalBlockReason(talent);
      if (reason) showToast(reason, 'warn');
      else removePoint(talent, tile);
    });

    tile.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch' || state.isMobile) return;
      showTooltip(talent, tile);
    });
    tile.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'touch' || state.isMobile) return;
      hideTooltip();
    });
    tile.addEventListener('focus', () => {
      if (!state.isMobile) showTooltip(talent, tile);
    });
    tile.addEventListener('blur', () => hideTooltip());

    tile.addEventListener('keydown', (event) => {
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        const reason = removalBlockReason(talent);
        if (reason) showToast(reason, 'warn');
        else removePoint(talent, tile);
      }
    });

    tile.addEventListener('touchstart', () => {
      pressFired = false;
      clearPress();
      pressTimer = setTimeout(() => {
        pressFired = true;
        const reason = removalBlockReason(talent);
        if (reason) showToast(reason, 'warn');
        else removePoint(talent, tile);
        if (navigator.vibrate) navigator.vibrate(8);
      }, 560);
    }, { passive: true });

    tile.addEventListener('touchend', clearPress, { passive: true });
    tile.addEventListener('touchcancel', clearPress, { passive: true });
    tile.addEventListener('touchmove', clearPress, { passive: true });
  }

  function flashTile(tile) {
    if (!tile) return;
    tile.classList.remove('is-flash');
    // Force reflow so repeated clicks restart the animation.
    void tile.offsetWidth;
    tile.classList.add('is-flash');
    setTimeout(() => tile.classList.remove('is-flash'), 380);
  }

  function addPoint(talent, tile) {
    const reason = addBlockReason(talent);
    if (reason) {
      showToast(reason, 'warn');
      return false;
    }
    state.ranks.set(talent.id, (state.ranks.get(talent.id) || 0) + 1);
    flashTile(tile);
    updateAll();
    return true;
  }

  function removePoint(talent, tile) {
    const reason = removalBlockReason(talent);
    if (reason) {
      showToast(reason, 'warn');
      return false;
    }
    state.ranks.set(talent.id, (state.ranks.get(talent.id) || 0) - 1);
    flashTile(tile);
    updateAll();
    return true;
  }

  /* ---------- tooltip ---------- */

  function tipHtml(talent) {
    const rank = state.ranks.get(talent.id) || 0;
    const tree = state.data.trees[talent.tree];
    const current = talent.descriptions[Math.max(0, rank - 1)] || talent.descriptions[0] || '';
    const next = rank > 0 && rank < talent.maxRank ? talent.descriptions[rank] : '';
    const treePoints = state.treePoints[talent.tree] || 0;

    const reqLines = [];
    if (talent.tierReq > 0) {
      reqLines.push(`<span class="${treePoints >= talent.tierReq ? 'met' : ''}">需要 ${talent.tierReq} 点${escapeHtml(tree.name)}天赋（当前 ${treePoints}）</span>`);
    }
    for (const req of talent.requires || []) {
      const prereq = state.byId.get(req.id);
      const prereqRank = state.ranks.get(req.id) || 0;
      reqLines.push(`<span class="${prereqRank >= req.rank ? 'met' : ''}">需要「${escapeHtml(prereq?.name || '前置天赋')}」${req.rank}/${prereq?.maxRank || '?'} 满级（当前 ${prereqRank}）</span>`);
    }

    const icon = talent.icon
      ? `<img class="tip-icon" src="assets/icons/${escapeHtml(talent.icon)}.jpg" alt="" draggable="false">`
      : '<span class="tip-icon talent-fallback">✦</span>';

    return `
      <div class="tip-head">
        ${icon}
        <div class="tip-title">
          <div class="tip-name">${escapeHtml(talent.name)}</div>
          <div class="tip-rank">${escapeHtml(tree.name)} · ${rank === 0 ? '未加点' : `等级 ${rank}/${talent.maxRank}`}</div>
        </div>
      </div>
      <p class="tip-desc">${escapeHtml(current)}</p>
      ${next ? `<div class="tip-next"><b>下一级</b>${escapeHtml(next)}</div>` : ''}
      ${reqLines.length ? `<div class="tip-req">${reqLines.join('')}</div>` : ''}
      <div class="tip-hint">${state.isMobile ? '点击加点 · 长按减点' : '左键加点 · 右键减点'}</div>`;
  }

  function showTooltip(talent, anchor) {
    if (state.isMobile || !talent || !anchor) return;
    els.tooltip.innerHTML = tipHtml(talent);
    els.tooltip.hidden = false;

    requestAnimationFrame(() => {
      const rect = anchor.getBoundingClientRect();
      const tip = els.tooltip;
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const gap = 12;
      let left = rect.right + gap;
      let top = rect.top + rect.height / 2 - th / 2;

      if (left + tw > window.innerWidth - 10) left = rect.left - tw - gap;
      if (left < 10) left = Math.min(window.innerWidth - tw - 10, Math.max(10, rect.left));
      top = Math.max(10, Math.min(top, window.innerHeight - th - 10));

      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    });
  }

  function hideTooltip() {
    els.tooltip.hidden = true;
  }

  /* ---------- mobile panel ---------- */

  function openPanel(talent) {
    if (!state.isMobile) return;
    state.selectedId = talent.id;
    els.panel.hidden = false;
    els.panelBackdrop.hidden = true;
    document.body.classList.add('panel-open');
    updatePanel();
    updateSelectedClass();
  }

  function closePanel() {
    state.selectedId = null;
    els.panel.hidden = true;
    els.panelBackdrop.hidden = true;
    document.body.classList.remove('panel-open');
    updateSelectedClass();
  }

  function updateSelectedClass() {
    $$('.talent', els.trees).forEach((tile) => {
      tile.classList.toggle('is-selected', Number(tile.dataset.id) === state.selectedId);
    });
  }

  function updatePanel() {
    if (els.panel.hidden || !state.selectedId) return;
    const talent = state.byId.get(state.selectedId);
    if (!talent) return;

    const rank = state.ranks.get(talent.id) || 0;
    els.panelIcon.src = talent.icon ? `assets/icons/${talent.icon}.jpg` : '';
    els.panelName.textContent = talent.name;
    els.panelRank.textContent = `${state.data.trees[talent.tree].name} · ${rank}/${talent.maxRank}`;
    els.panelBody.innerHTML = tipHtml(talent)
      .replace(/^[\s\S]*?<p class="tip-desc">/, '<p class="tip-desc">')
      .replace(/<div class="tip-hint">[\s\S]*?<\/div>\s*$/, '');

    const addReason = addBlockReason(talent);
    const removeReason = removalBlockReason(talent);
    els.panelPlus.disabled = Boolean(addReason);
    els.panelMinus.disabled = Boolean(removeReason);

    if (rank >= talent.maxRank) els.panelPlus.textContent = '已满级';
    else if (state.totalPoints >= state.maxPoints) els.panelPlus.textContent = '点数已用完';
    else if (requirementBlock(talent)) els.panelPlus.textContent = '未解锁';
    else els.panelPlus.textContent = '加一点';

    els.panelMinus.textContent = '减一点';
    els.panelPlus.title = addReason || '加一点';
    els.panelMinus.title = removeReason || '减一点';
  }

  /* ---------- skills view ---------- */

  const SKILL_KIND_LABEL = {
    trainer: '训练师',
    auto: '自动学习',
    talent: '天赋',
  };

  function skillKindLabel(kind) {
    return SKILL_KIND_LABEL[kind] || '技能';
  }

  function acqKind(acq) {
    if (acq === '2') return 'auto';
    if (acq === '3') return 'talent';
    return 'trainer';
  }

  function skillBadge(kind) {
    return `<span class="badge badge-${kind}">${skillKindLabel(kind)}</span>`;
  }

  const SCHOOL_LABEL = { holy: '神圣系', shadow: '暗影系', physical: '物理' };
  const SKILL_TAG_LABEL = {
    holy: '神圣', shadow: '暗影', physical: '物理',
    heal: '治疗', direct_heal: '直接治疗', damage: '伤害',
    instant: '瞬发', absorb: '吸收',
  };

  function schoolBadge(school) {
    const label = SCHOOL_LABEL[school] || '其他';
    return `<span class="badge badge-${school || 'physical'}">${label}</span>`;
  }

  function talentRelationLabel(talent) {
    const labels = talent.labels || [];
    if (talent.granted || labels.includes('提供')) return '提供';
    const scopes = labels.filter((label) => label !== '描述提及' && label !== '提供');
    if (scopes.length) return scopes.join('/');
    if (labels.includes('描述提及')) return '描述提及';
    return '';
  }

  function talentRelationTitle(talent) {
    const labels = talent.labels || [];
    return labels.length ? labels.join(' / ') : '相关天赋';
  }

  function skillIcon(name, className) {
    return name
      ? `<img class="${className}" src="assets/icons/${escapeHtml(name)}.jpg" alt="" loading="lazy" draggable="false">`
      : `<span class="${className} talent-fallback" aria-hidden="true">✦</span>`;
  }

  function skillLineMeta(lineId) {
    return state.skills?.lines?.find((line) => line.id === lineId)
      || state.data?.trees?.find((tree) => tree.id === lineId)
      || { name: '未知', key: 'unknown', icon: null };
  }

  function matchesSkillQuery(group, query) {
    if (!query) return true;
    const haystack = [
      group.name,
      ...(group.relatedTalents || []).map((talent) => talent.name),
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  }

  function renderSkillTabs() {
    if (!state.skills) {
      els.skillTabs.innerHTML = '';
      return;
    }
    els.skillTabs.innerHTML = state.skills.lines.map((line) => {
      const count = state.skills.groups.filter((group) => group.line === line.id).length;
      const active = line.id === state.skillLine;
      const color = TREE_COLORS[line.key] || '#D6B76C';
      return `<button class="skill-tab${active ? ' is-active' : ''}" type="button"
        role="tab" aria-selected="${active}" data-line-id="${line.id}"
        style="--tree-accent:${color};--tree-rgb:${hexToRgb(color)}">
        ${skillIcon(line.icon, '')}
        ${escapeHtml(line.name)} <strong>${count}</strong>
      </button>`;
    }).join('');
  }

  function renderSkills() {
    if (!state.skills || !state.skills.groups.length) {
      els.skillTabs.innerHTML = '';
      els.skillsSummary.textContent = '';
      els.skillsContent.innerHTML = '<div class="skill-empty">当前数据还没有技能表。请重新运行 <code>tools/sync_data.py</code> 生成数据。</div>';
      return;
    }

    if (state.skillLine == null) state.skillLine = state.skills.lines[0]?.id ?? null;
    renderSkillTabs();

    const query = state.skillQuery.trim().toLowerCase();
    const searchAll = Boolean(query);
    const groups = state.skills.groups.filter((group) => (
      (searchAll || group.line === state.skillLine) && matchesSkillQuery(group, query)
    ));
    const counts = state.skills.lines.map((line) => (
      `${line.name} ${state.skills.groups.filter((group) => group.line === line.id).length}`
    )).join(' · ');

    els.skillsSummary.textContent = `共 ${state.skills.groups.length} 个技能 · ${counts} · 未含种族专属技能`
      + ' · 系别天赋只计入伤害/治疗技能，不挂纯功能技能'
      + (searchAll ? ` · 搜索全部系别，筛出 ${groups.length} 个` : '');
    renderGlobalTalents();

    if (!groups.length) {
      els.skillsContent.innerHTML = '<div class="skill-empty">没有匹配的技能。试试更短的关键词，或切换系别。</div>';
      return;
    }

    if (state.skillMode === 'skill') {
      renderSkillCards(groups);
    } else {
      renderSkillTimeline(groups, searchAll);
    }
  }

  function renderGlobalTalents() {
    const globals = state.skills?.globalTalents || [];
    if (!globals.length) {
      els.globalTalents.hidden = true;
      els.globalTalents.innerHTML = '';
      return;
    }
    els.globalTalents.hidden = false;
    els.globalTalents.innerHTML = `<details class="global-details"${state.isMobile ? '' : ' open'}>
      <summary>
        <span class="related-label">全局天赋</span>
        <span class="skill-note">${globals.length} 项 · 影响所有法术/资源，不逐条挂到技能</span>
      </summary>
      <div class="global-chips">
        ${globals.map((talent) => (
          `<button class="talent-chip" type="button" data-talent-id="${talent.id}" title="${escapeHtml(talent.label)}">${escapeHtml(talent.name)} · ${escapeHtml(talent.label)}</button>`
        )).join('')}
      </div>
    </details>`;
  }

  function renderSkillTimeline(groups, showLine = false) {
    const entries = [];
    for (const group of groups) {
      for (const rank of group.ranks) {
        entries.push({ group, rank });
      }
      // Talent acquisition level can be earlier than the first spell rank.
      if (group.kind === 'talent' && group.talentLevel && !group.levels.includes(group.talentLevel)) {
        entries.push({
          group,
          rank: { level: group.talentLevel, rank: 0, acq: '3', description: '' },
        });
      }
    }

    const byLevel = new Map();
    for (const entry of entries) {
      if (!byLevel.has(entry.rank.level)) byLevel.set(entry.rank.level, []);
      byLevel.get(entry.rank.level).push(entry);
    }

    const levels = Array.from(byLevel.keys()).sort((a, b) => a - b);
    els.skillsContent.innerHTML = levels.map((level) => {
      const items = byLevel.get(level)
        .sort((a, b) => a.group.name.localeCompare(b.group.name, 'zh-CN'))
        .map(({ group, rank }) => skillEntryHtml(group, rank, showLine))
        .join('');
      return `<section class="level-section">
        <div class="level-marker"><small>Lv</small>${level}</div>
        <div class="level-body">${items}</div>
      </section>`;
    }).join('');
  }

  function skillEntryHtml(group, rank, showLine = false) {
    const rankLabel = rank.rank ? `等级 ${rank.rank}` : '天赋';
    const line = skillLineMeta(group.line);
    return `<button class="skill-entry" type="button" data-skill-id="${escapeHtml(group.id)}"
      aria-label="${escapeHtml(group.name)}，${rankLabel}，${escapeHtml(skillKindLabel(group.kind))}">
      ${skillIcon(group.icon, 'entry-icon')}
      <span class="entry-main">
        <span class="entry-name">${escapeHtml(group.name)}</span>
        <span class="entry-meta">${skillBadge(group.kind)} ${schoolBadge(group.school)}${showLine ? ` <span class="entry-line">${escapeHtml(line.name)}</span>` : ''}</span>
      </span>
      <span class="entry-rank">${rankLabel}</span>
    </button>`;
  }

  function renderSkillCards(groups) {
    els.skillsContent.innerHTML = `<div class="skill-cards">${groups.map(skillCardHtml).join('')}</div>`;
  }

  function skillCardHtml(group) {
    const line = skillLineMeta(group.line);
    const levels = group.levels.map((level, index) => (
      `<span class="level-chip${index === 0 ? ' is-learn' : ''}">Lv ${level}</span>`
    )).join('');
    const talentLevel = group.kind === 'talent' && group.talentLevel && !group.levels.includes(group.talentLevel)
      ? `<span class="level-chip is-talent">天赋 Lv ${group.talentLevel}</span>`
      : '';
    const related = group.relatedTalents || [];
    const shownRelated = related.slice(0, state.isMobile ? 4 : 6);
    const extraRelated = related.length - shownRelated.length;
    const relatedHtml = related.length
      ? `<div class="related-chips"><span class="related-label">相关天赋</span>${shownRelated.map((talent) => {
          const label = talentRelationLabel(talent);
          return `<button class="talent-chip${talent.granted ? ' is-granted' : ''}" type="button"
            data-talent-id="${talent.id}" title="${escapeHtml(talentRelationTitle(talent))}">
            ${escapeHtml(talent.name)}${label ? ` · ${escapeHtml(label)}` : ''}
          </button>`;
        }).join('')}${extraRelated > 0
          ? `<button class="talent-chip" type="button" data-skill-id="${escapeHtml(group.id)}">+${extraRelated}</button>`
          : ''}</div>`
      : '<div class="related-chips"><span class="skill-note">暂无匹配天赋</span></div>';

    return `<article class="skill-card">
      <div class="skill-card-head">
        ${skillIcon(group.icon, 'skill-card-icon')}
        <div class="skill-card-title">
          <h3>${escapeHtml(group.name)}</h3>
          <p>${escapeHtml(line.name)} · ${skillBadge(group.kind)} ${schoolBadge(group.school)} · Lv ${group.learnLevel} 起</p>
        </div>
      </div>
      <div class="level-chips">${talentLevel}${levels}</div>
      ${relatedHtml}
      <div class="skill-card-actions">
        <span class="skill-note">${group.ranks.length} 个等级</span>
        <button class="link-btn" type="button" data-skill-id="${escapeHtml(group.id)}">查看等级详情</button>
      </div>
    </article>`;
  }

  function openSkillDialog(group) {
    if (!group) return;
    const line = skillLineMeta(group.line);
    els.skillDialogIcon.src = group.icon ? `assets/icons/${group.icon}.jpg` : '';
    els.skillDialogIcon.alt = '';
    els.skillDialogName.textContent = group.name;
    els.skillDialogMeta.textContent = `${line.name} · ${skillKindLabel(group.kind)} · ${SCHOOL_LABEL[group.school] || '其他'} · ${group.ranks.length} 个等级`;

    const levelChips = group.levels.map((level, index) => (
      `<span class="level-chip${index === 0 ? ' is-learn' : ''}">Lv ${level}</span>`
    )).join('') + (group.kind === 'talent' && group.talentLevel && !group.levels.includes(group.talentLevel)
      ? `<span class="level-chip is-talent">天赋 Lv ${group.talentLevel}</span>`
      : '');

    const tagChips = (group.tags || []).map((tag) => (
      `<span class="level-chip">${SKILL_TAG_LABEL[tag] || tag}</span>`
    )).join('');

    const talentSource = group.talent
      ? `<div class="skill-dialog-section">
          <h3>天赋来源</h3>
          <div class="related-talent-list">
            <button class="talent-chip is-granted" type="button" data-talent-id="${group.talent.id}">
              ${escapeHtml(group.talent.name)} · 提供
            </button>
            <span class="skill-note">天赋树第 ${group.talent.row + 1} 层，需 ${group.talent.tierReq} 点</span>
          </div>
        </div>`
      : '';

    const related = group.relatedTalents || [];
    const relatedSection = `<div class="skill-dialog-section">
      <h3>相关天赋 <span class="skill-note">（系别/分类匹配 + 描述提及）</span></h3>
      <div class="related-talent-list">
        ${related.length ? related.map((talent) => {
          const label = talentRelationLabel(talent);
          return `<button class="talent-chip${talent.granted ? ' is-granted' : ''}" type="button"
            data-talent-id="${talent.id}" title="${escapeHtml(talentRelationTitle(talent))}">
            ${escapeHtml(talent.name)}${label ? ` · ${escapeHtml(label)}` : ''}
          </button>`;
        }).join('') : '<span class="skill-note">暂无</span>'}
      </div>
    </div>`;

    const ranks = group.ranks.map((rank) => `
      <div class="skill-rank">
        <div class="skill-rank-head">
          <span class="rank-lv">Lv ${rank.level}</span>
          <span class="rank-no">等级 ${rank.rank}</span>
          ${skillBadge(group.kind === 'talent' ? 'talent' : acqKind(rank.acq))}
          ${rank.talentName && rank.talentName !== group.name ? `<span class="badge badge-talent">${escapeHtml(rank.talentName)}</span>` : ''}
        </div>
        <p>${escapeHtml(rank.description || '—')}</p>
      </div>`).join('');

    els.skillDialogBody.innerHTML = `
      <div class="skill-dialog-section">
        <h3>可学等级</h3>
        <div class="skill-dialog-levels">${levelChips}</div>
      </div>
      <div class="skill-dialog-section">
        <h3>法术标签</h3>
        <div class="skill-dialog-levels">${tagChips || '<span class="skill-note">—</span>'}</div>
      </div>
      ${talentSource}
      ${relatedSection}
      <div class="skill-dialog-section">
        <h3>等级与效果</h3>
        <div class="skill-rank-list">${ranks}</div>
      </div>
      <p class="skill-dialog-note">数值由客户端数据解析，最终以游戏内为准；系别天赋只计入伤害/治疗技能，不挂纯功能技能；其余为描述文本匹配，仅供参考。</p>`;

    els.skillDialog.showModal();
  }

  function goToTalent(talentId) {
    const talent = state.byId.get(Number(talentId));
    if (!talent) {
      showToast('没有找到对应天赋', 'warn');
      return;
    }
    if (els.skillDialog.open) els.skillDialog.close();
    switchView('talents');
    const tile = $(`.talent[data-id="${talent.id}"]`, els.trees);
    if (!tile) return;

    setTimeout(() => {
      tile.scrollIntoView({ behavior: 'smooth', block: 'center' });
      flashTile(tile);
      if (state.isMobile) {
        openPanel(talent);
      } else {
        setTimeout(() => showTooltip(talent, tile), 420);
      }
    }, 40);
  }

  function switchView(view) {
    state.view = view;
    els.viewTabs.forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.trees.hidden = view !== 'talents';
    els.skillsView.hidden = view !== 'skills';
    hideTooltip();
    if (view === 'skills') {
      if (state.isMobile) closePanel();
      renderSkills();
    } else {
      requestAnimationFrame(relayoutArrows);
    }
  }

  /* ---------- persistence & build code ---------- */

  function encodeBuild() {
    const chars = state.order.map((talent) => {
      const rank = Math.max(0, Math.min(35, state.ranks.get(talent.id) || 0));
      return rank.toString(36);
    }).join('');
    return `WF1-${state.data?.build || 'unknown'}-${chars}`;
  }

  function extractCode(input) {
    let text = String(input || '').trim();
    const marker = text.indexOf('#b=');
    if (marker >= 0) text = text.slice(marker + 3);
    try {
      const url = new URL(text);
      if (url.hash.startsWith('#b=')) text = url.hash.slice(3);
    } catch {
      // Not a URL; use as-is.
    }
    return text;
  }

  function decodeBuild(input) {
    const code = extractCode(input);
    if (!code) return { error: '请输入配点码' };
    const parts = code.split('-');
    if (parts.length < 3 || parts[0] !== 'WF1') {
      return { error: '配点码格式不正确' };
    }
    const build = parts[1];
    const ranksText = parts.slice(2).join('-');
    if (ranksText.length !== state.order.length) {
      return { error: `配点码长度与当前数据不符（${ranksText.length}/${state.order.length}）` };
    }
    const ranks = [];
    for (const ch of ranksText) {
      const value = parseInt(ch, 36);
      if (!Number.isFinite(value) || value < 0) return { error: '配点码包含非法字符' };
      ranks.push(value);
    }
    return { build, ranks };
  }

  function applyBuild(input, { persist = true, announce = true } = {}) {
    const decoded = decodeBuild(input);
    if (decoded.error) return { ok: false, error: decoded.error };

    const next = new Map();
    state.order.forEach((talent, index) => next.set(talent.id, decoded.ranks[index]));

    if (!validateRanks(next)) {
      return { ok: false, error: '这个配点码与当前版本规则不符，可能来自其他版本。' };
    }

    state.ranks = next;
    updateAll({ save: false });
    if (persist) persistBuild();
    if (announce && decoded.build !== state.data.build) {
      showToast(`配点码来自 ${decoded.build}，已按当前数据还原`, 'warn');
    }
    return { ok: true, build: decoded.build };
  }

  function persistBuild() {
    if (!state.data) return;
    const code = encodeBuild();
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // Private mode / storage disabled.
    }
    try {
      history.replaceState(null, '', `${location.pathname}${location.search}#b=${code}`);
    } catch {
      // file:// or restricted history.
    }
  }

  function restoreBuild() {
    let code = '';
    if (location.hash.includes('#b=')) {
      code = location.hash.slice(location.hash.indexOf('#b=') + 3);
    } else {
      try {
        code = localStorage.getItem(STORAGE_KEY) || '';
      } catch {
        code = '';
      }
    }
    if (code) {
      const result = applyBuild(code, { persist: false, announce: false });
      if (!result.ok) showToast(result.error, 'warn');
    }
    updateAll({ save: false });
  }

  /* ---------- version sync ---------- */

  function setVersionStatus(status) {
    state.versionStatus = status;
    updateVersionUI();
  }

  function updateVersionUI() {
    if (!state.data) return;

    const pill = els.versionPill;
    pill.className = 'version-pill';
    let pillText = '版本核对中';

    if (state.integrity === 'fail') {
      pill.classList.add('is-error');
      pillText = '数据校验失败';
    } else if (state.versionStatus === 'ok') {
      pill.classList.add('is-ok');
      pillText = `已同步 · ${state.data.build}`;
    } else if (state.versionStatus === 'warn') {
      pill.classList.add('is-warn');
      pillText = `待更新 · 客户端 ${state.latestBuild?.version || '新版本'}`;
    } else if (state.versionStatus === 'error') {
      pill.classList.add('is-error');
      pillText = '无法核对版本';
    } else {
      pill.classList.add('is-checking');
    }

    els.versionText.textContent = pillText;
    els.lastCheck.textContent = state.lastCheckAt ? `核对 ${formatTime(state.lastCheckAt)}` : '尚未核对';

    // Banner
    let bannerVisible = false;
    let bannerError = false;
    let title = '';
    let text = '';

    if (state.integrity === 'fail') {
      bannerVisible = true;
      bannerError = true;
      title = '数据文件校验失败';
      text = '本页天赋数据可能不完整。请刷新页面；如果仍然失败，请联系维护者重新生成数据。';
    } else if (state.versionStatus === 'warn' && state.latestBuild) {
      bannerVisible = true;
      title = '客户端已更新，本页数据待更新';
      text = `检测到客户端 ${state.latestBuild.version}（${formatDate(state.latestBuild.created_at)}），本页数据为 ${state.data.build}。天赋可能已变更；本页不会自动修改数据，请等待维护者更新。`;
    } else if (state.versionStatus === 'error') {
      bannerVisible = true;
      title = '版本核对失败';
      text = '无法连接 wago.tools（可能是网络或代理问题）。配点功能不受影响，可以稍后重试。';
    }

    els.versionBanner.hidden = !bannerVisible;
    els.versionBanner.classList.toggle('is-error', bannerError);
    if (bannerVisible) {
      els.bannerTitle.textContent = title;
      els.bannerText.textContent = text;
    }

    // Dialog values
    els.vData.textContent = `${state.data.build}（${state.data.talents.length} 个天赋）`;
    els.vGenerated.textContent = state.data.generatedAt || '—';
    els.vLatest.textContent = state.latestBuild
      ? `${state.latestBuild.version}（${formatDate(state.latestBuild.created_at)}）`
      : '—';
    els.vChecked.textContent = state.lastCheckAt
      ? `${state.lastCheckAt.toLocaleString('zh-CN', { hour12: false })}`
      : '尚未核对';
    els.vIntegrity.textContent = state.integrity === 'ok'
      ? '通过（SHA-256 一致）'
      : state.integrity === 'fail'
        ? '失败'
        : '不可用（需要 HTTPS，或未提供 version.json）';

    let hint = '';
    let hintClass = '';
    if (state.integrity === 'fail') {
      hint = '数据校验失败，请刷新或联系维护者。';
      hintClass = 'is-warn';
    } else if (state.versionStatus === 'warn') {
      hint = '客户端 build 与本页数据 build 不一致，请等待维护者更新数据。';
      hintClass = 'is-warn';
    } else if (state.versionStatus === 'error') {
      hint = '无法访问 wago.tools，未能核对最新 build；配点功能仍然可用。';
      hintClass = 'is-warn';
    } else if (state.versionStatus === 'ok') {
      hint = '本页数据与当前客户端 build 一致。';
      hintClass = 'is-ok';
    } else {
      hint = '正在向 wago.tools 核对最新 build…';
    }
    els.vHint.textContent = hint;
    els.vHint.className = `dialog-note ${hintClass}`.trim();
  }

  function localDayKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function readVersionCache() {
    try {
      const raw = localStorage.getItem(VERSION_CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (!cached || typeof cached !== 'object' || !cached.day) return null;
      return cached;
    } catch {
      return null;
    }
  }

  function writeVersionCache(payload) {
    try {
      localStorage.setItem(VERSION_CACHE_KEY, JSON.stringify({
        day: localDayKey(),
        checkedAt: new Date().toISOString(),
        ...payload,
      }));
    } catch {
      // Storage unavailable; the page still works, just checks more often.
    }
  }

  function applyVersionCache() {
    const cached = readVersionCache();
    if (!cached || cached.day !== localDayKey() || !cached.checkedAt) return false;
    const checkedAt = new Date(cached.checkedAt);
    state.lastCheckAt = Number.isNaN(checkedAt.getTime()) ? null : checkedAt;
    state.latestBuild = cached.latest || null;
    if (state.latestBuild?.version) {
      state.versionStatus = state.latestBuild.version === state.data.build ? 'ok' : 'warn';
    } else {
      state.versionStatus = 'error';
    }
    state.lastCheckError = cached.error ? new Error(cached.error) : null;
    updateVersionUI();
    return true;
  }

  function shouldAutoCheckVersion() {
    const cached = readVersionCache();
    return !(cached && cached.day === localDayKey());
  }

  async function checkVersion(force = false) {
    if (!state.data || state.checking) return;
    // Automatic checks run at most once per local calendar day. The dialog's
    // "重新核对" and the banner's retry button force a fresh request.
    if (!force && !shouldAutoCheckVersion()) {
      applyVersionCache();
      return;
    }
    state.checking = true;
    setVersionStatus('checking');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);

    try {
      const response = await fetch('https://wago.tools/api/builds', {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      const builds = (payload.wowf || []).filter((build) => !build.is_bgdl);
      if (!builds.length) throw new Error('没有 wowf 构建数据');
      builds.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      state.latestBuild = builds[0];
      state.lastCheckAt = new Date();
      const status = state.latestBuild.version === state.data.build ? 'ok' : 'warn';
      setVersionStatus(status);
      writeVersionCache({
        latest: {
          version: state.latestBuild.version,
          created_at: state.latestBuild.created_at,
        },
        status,
        error: null,
      });
    } catch (error) {
      state.lastCheckAt = new Date();
      state.lastCheckError = error;
      setVersionStatus('error');
      writeVersionCache({
        latest: null,
        status: 'error',
        error: error?.name === 'AbortError' ? '请求超时' : (error?.message || String(error)),
      });
    } finally {
      clearTimeout(timeout);
      state.checking = false;
      updateVersionUI();
    }
  }

  async function verifyIntegrity(buffer, version) {
    if (!version || !version.dataSha256) {
      state.integrity = 'unavailable';
      state.integrityMessage = '未提供校验文件';
      return;
    }
    if (version.build && state.data.build && version.build !== state.data.build) {
      state.integrity = 'fail';
      state.integrityMessage = 'version.json 与 priest.json 的 build 不一致';
      return;
    }
    if (!globalThis.crypto?.subtle) {
      state.integrity = 'unavailable';
      state.integrityMessage = '当前页面不是安全上下文，无法计算校验值';
      return;
    }
    try {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const hex = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
      state.integrity = hex === String(version.dataSha256).toLowerCase() ? 'ok' : 'fail';
      state.integrityMessage = state.integrity === 'ok' ? 'SHA-256 一致' : 'SHA-256 不一致';
    } catch {
      state.integrity = 'unavailable';
      state.integrityMessage = '校验值计算失败';
    }
  }

  /* ---------- events ---------- */

  function bindStaticEvents() {
    els.viewTabs.forEach((button) => {
      button.addEventListener('click', () => switchView(button.dataset.view));
    });

    els.skillModeButtons.forEach((button) => {
      button.addEventListener('click', () => {
        state.skillMode = button.dataset.skillMode === 'skill' ? 'skill' : 'level';
        els.skillModeButtons.forEach((item) => {
          const active = item === button;
          item.classList.toggle('is-active', active);
          item.setAttribute('aria-pressed', String(active));
        });
        renderSkills();
      });
    });

    els.skillSearch.addEventListener('input', () => {
      state.skillQuery = els.skillSearch.value;
      renderSkills();
    });

    els.skillTabs.addEventListener('click', (event) => {
      const button = event.target.closest('.skill-tab');
      if (!button) return;
      state.skillLine = Number(button.dataset.lineId);
      if (state.skillQuery) {
        state.skillQuery = '';
        els.skillSearch.value = '';
      }
      renderSkills();
    });

    const handleSkillClick = (event) => {
      const talentButton = event.target.closest('[data-talent-id]');
      if (talentButton) {
        goToTalent(Number(talentButton.dataset.talentId));
        return;
      }
      const skillButton = event.target.closest('[data-skill-id]');
      if (!skillButton) return;
      const group = state.skills?.groups?.find((item) => item.id === skillButton.dataset.skillId);
      if (group) openSkillDialog(group);
    };

    els.skillsContent.addEventListener('click', handleSkillClick);
    els.globalTalents.addEventListener('click', handleSkillClick);
    els.skillDialogBody.addEventListener('click', handleSkillClick);

    els.resetBtn.addEventListener('click', () => {
      if (state.totalPoints === 0) {
        showToast('当前还没有加点', 'warn');
        return;
      }
      state.ranks = new Map(state.order.map((talent) => [talent.id, 0]));
      state.selectedId = null;
      closePanel();
      updateAll();
      persistBuild();
      showToast('已重置配点', 'ok');
    });

    els.copyBtn.addEventListener('click', async () => {
      if (!state.data) return;
      const code = encodeBuild();
      const base = location.href.split('#')[0];
      const url = `${base}#b=${code}`;
      const ok = await copyText(url);
      if (ok) showToast('配点码已复制，可直接发给队友', 'ok');
      else window.prompt('复制配点码：', url);
    });

    els.importBtn.addEventListener('click', () => {
      els.importError.hidden = true;
      els.importError.textContent = '';
      els.importText.value = '';
      els.importDialog.showModal();
      setTimeout(() => els.importText.focus(), 30);
    });

    els.helpBtn.addEventListener('click', () => {
      els.helpBuild.textContent = state.data?.build || '—';
      els.helpGenerated.textContent = state.data?.generatedAt || '—';
      els.helpDialog.showModal();
    });

    els.versionPill.addEventListener('click', () => {
      updateVersionUI();
      els.versionDialog.showModal();
    });

    els.recheckBtn.addEventListener('click', () => {
      checkVersion(true);
    });

    els.bannerRetry.addEventListener('click', () => {
      checkVersion(true);
    });

    els.panelClose.addEventListener('click', closePanel);
    els.panelBackdrop.addEventListener('click', closePanel);

    els.panelPlus.addEventListener('click', () => {
      const talent = state.byId.get(state.selectedId);
      if (!talent) return;
      const tile = $(`.talent[data-id="${talent.id}"]`, els.trees);
      addPoint(talent, tile);
    });

    els.panelMinus.addEventListener('click', () => {
      const talent = state.byId.get(state.selectedId);
      if (!talent) return;
      const tile = $(`.talent[data-id="${talent.id}"]`, els.trees);
      removePoint(talent, tile);
    });

    els.importForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const submitter = event.submitter;
      if (submitter && submitter.value === 'cancel') {
        els.importDialog.close();
        return;
      }
      const result = applyBuild(els.importText.value, { persist: true, announce: true });
      if (!result.ok) {
        els.importError.textContent = result.error;
        els.importError.hidden = false;
        return;
      }
      els.importDialog.close();
      showToast('配点已导入', 'ok');
    });

    $$('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });

    $$('[data-close-dialog]').forEach((button) => {
      button.addEventListener('click', () => {
        const dialog = button.closest('dialog');
        if (dialog) dialog.close();
      });
    });

    window.addEventListener('resize', () => {
      hideTooltip();
      relayoutArrows();
    }, { passive: true });

    window.addEventListener('scroll', hideTooltip, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkVersion();
    });

    // If the network comes back after an error, retry once; otherwise the
    // daily cache suppresses redundant automatic requests.
    window.addEventListener('online', () => checkVersion(state.versionStatus === 'error'));

    // bfcache restore (mobile back/forward, tab switch) counts as "opening" the page.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) checkVersion();
    });

    setInterval(() => {
      if (document.visibilityState === 'visible') checkVersion();
    }, CHECK_INTERVAL);

    const mobileQuery = window.matchMedia('(hover: none), (pointer: coarse)');
    const onMobileChange = (event) => {
      state.isMobile = event.matches;
      if (!state.isMobile) closePanel();
    };
    if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onMobileChange);
    else if (mobileQuery.addListener) mobileQuery.addListener(onMobileChange);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      area.style.pointerEvents = 'none';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  }

  /* ---------- boot ---------- */

  async function init() {
    bindStaticEvents();

    try {
      const [dataResponse, versionResponse] = await Promise.all([
        fetch('data/priest.json', { cache: 'no-store' }),
        fetch('data/version.json', { cache: 'no-store' }).catch(() => null),
      ]);

      if (!dataResponse.ok) throw new Error(`HTTP ${dataResponse.status}`);

      const buffer = await dataResponse.arrayBuffer();
      const text = new TextDecoder('utf-8').decode(buffer);
      const data = JSON.parse(text);
      const version = versionResponse && versionResponse.ok
        ? await versionResponse.json().catch(() => null)
        : null;

      buildModel(data);
      state.version = version;

      els.buildLabel.textContent = data.build || '未知 build';
      els.footerBuild.textContent = data.build || '—';
      els.pointsMax.textContent = String(state.maxPoints);

      await verifyIntegrity(buffer, version);
      renderTrees();
      renderSkills();
      restoreBuild();
      if (!applyVersionCache()) checkVersion();
    } catch (error) {
      console.error(error);
      els.trees.innerHTML = `
        <div class="state-card is-error">
          <div>
            <strong>天赋数据载入失败</strong>
            <p>${escapeHtml(error?.message || String(error))}</p>
            <p>请确认 <code>data/priest.json</code> 存在。若你是直接双击 HTML 打开，浏览器会拦截本地 JSON 请求，请用本地服务器预览，例如：<code>python -m http.server</code>。</p>
          </div>
        </div>`;
      els.buildLabel.textContent = '载入失败';
      els.versionText.textContent = '载入失败';
      els.versionPill.className = 'version-pill is-error';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
