(() => {
  'use strict';

  const STORAGE_KEY = 'memento_pwa_v1';
  const MS_PER_DAY = 86400000;
  const MS_PER_WEEK = MS_PER_DAY * 7;

  // --- State ---
  let state = {
    cards: [],
    filter: 'active', // 'active' | 'archived'
    activeDetailId: null,
  };

  let deferredInstallPrompt = null;

  // --- Date Helpers (Local Timezone Safe) ---
  function parseLocalDate(isoStr) {
    if (!isoStr) return new Date();
    const [y, m, d] = isoStr.split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }

  function toISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getTodayStart() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  }

  function addDays(date, days) {
    const d = new Date(date.getTime());
    d.setDate(d.getDate() + days);
    return d;
  }

  function addYears(date, years) {
    const d = new Date(date.getTime());
    d.setFullYear(d.getFullYear() + years);
    return d;
  }

  function formatShortDate(date) {
    return date.toLocaleDateString('es-AR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function formatDurationDiff(fromDate, toDate) {
    let start = new Date(fromDate.getTime());
    let end = new Date(toDate.getTime());
    if (start > end) [start, end] = [end, start];

    let years = end.getFullYear() - start.getFullYear();
    let months = end.getMonth() - start.getMonth();
    let days = end.getDate() - start.getDate();

    if (days < 0) {
      const prevMonth = new Date(end.getFullYear(), end.getMonth(), 0);
      days += prevMonth.getDate();
      months -= 1;
    }
    if (months < 0) {
      months += 12;
      years -= 1;
    }

    const parts = [];
    if (years > 0) parts.push(`${years} ${years === 1 ? 'año' : 'años'}`);
    if (months > 0) parts.push(`${months} ${months === 1 ? 'mes' : 'meses'}`);
    if (years === 0 && (days > 0 || parts.length === 0)) {
      parts.push(`${days} ${days === 1 ? 'día' : 'días'}`);
    }
    return parts.slice(0, 2).join(', ');
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // --- Persistence & Defaults ---
  function createDefaultCards() {
    const now = Date.now();
    return [
      {
        id: 'default-life',
        type: 'life',
        title: 'Tiempo de vida',
        emoji: '⏳',
        color: '#f59e0b',
        birthDate: '',
        lifeExpectancy: 80,
        isConfigured: false,
        archived: false,
        createdAt: now,
      },
      {
        id: 'default-year',
        type: 'year',
        title: `Fin del año ${new Date().getFullYear()}`,
        emoji: '📅',
        color: '#38bdf8',
        archived: false,
        createdAt: now + 1,
      },
    ];
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.cards) && parsed.cards.length > 0) {
          state.cards = parsed.cards;
          ensureDefaultsExist();
          return;
        }
      }
    } catch (e) {
      console.warn('No se pudo leer localStorage:', e);
    }
    state.cards = createDefaultCards();
    saveState();
  }

  function ensureDefaultsExist() {
    const hasLife = state.cards.some((c) => c.type === 'life');
    const hasYear = state.cards.some((c) => c.type === 'year');
    const defaults = createDefaultCards();
    if (!hasLife) state.cards.unshift(defaults[0]);
    if (!hasYear) state.cards.splice(1, 0, defaults[1]);
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          cards: state.cards,
        })
      );
    } catch (e) {
      console.warn('Error guardando estado:', e);
    }
  }

  // --- Card Metrics Calculation ---
  function computeCardMetrics(card) {
    const today = getTodayStart();
    const currentYear = today.getFullYear();

    if (card.type === 'life') {
      if (!card.isConfigured || !card.birthDate) {
        return {
          configured: false,
          title: card.title,
          emoji: card.emoji || '⏳',
          color: card.color || '#f59e0b',
          percent: 0,
          remainingLabel: 'Sin configurar',
          totalWeeks: (card.lifeExpectancy || 80) * 52,
          passedWeeks: 0,
          currentWeekIdx: -1,
          isCompleted: false,
        };
      }

      const birth = parseLocalDate(card.birthDate);
      const expectancy = Math.max(1, Math.min(120, Number(card.lifeExpectancy) || 80));
      const target = addYears(birth, expectancy);
      const totalWeeks = expectancy * 52;

      // Calculate exact age in years + week within current age year
      let ageYears = today.getFullYear() - birth.getFullYear();
      const birthdayThisYear = new Date(
        today.getFullYear(),
        birth.getMonth(),
        birth.getDate()
      );
      if (today < birthdayThisYear) ageYears -= 1;

      let passedWeeks = 0;
      let currentWeekIdx = -1;

      if (today >= target) {
        passedWeeks = totalWeeks;
      } else if (today >= birth) {
        const lastBirthday = new Date(
          birth.getFullYear() + ageYears,
          birth.getMonth(),
          birth.getDate()
        );
        const daysSinceBday = Math.floor((today - lastBirthday) / MS_PER_DAY);
        const weekInYear = Math.min(51, Math.floor(daysSinceBday / 7));
        passedWeeks = Math.max(0, Math.min(totalWeeks, ageYears * 52 + weekInYear));
        currentWeekIdx = Math.min(totalWeeks - 1, passedWeeks);
      }

      const totalDays = Math.max(1, Math.round((target - birth) / MS_PER_DAY));
      const elapsedDays = Math.max(0, Math.min(totalDays, Math.round((today - birth) / MS_PER_DAY)));
      const remainingDays = Math.max(0, totalDays - elapsedDays);
      const percent = Math.min(100, Math.max(0, (elapsedDays / totalDays) * 100));
      const isCompleted = today >= target;

      return {
        configured: true,
        title: card.title,
        emoji: card.emoji || '⏳',
        color: card.color || '#f59e0b',
        startDate: birth,
        targetDate: target,
        expectancy,
        totalWeeks,
        passedWeeks,
        remainingWeeks: Math.max(0, totalWeeks - passedWeeks),
        currentWeekIdx,
        totalDays,
        elapsedDays,
        remainingDays,
        percent,
        isCompleted,
        remainingLabel: isCompleted
          ? 'Expectativa alcanzada'
          : formatDurationDiff(today, target),
      };
    }

    if (card.type === 'year') {
      const start = new Date(currentYear, 0, 1);
      const target = new Date(currentYear, 11, 31);
      const totalDays = Math.round((target - start) / MS_PER_DAY) + 1;
      const elapsedDays = Math.max(0, Math.min(totalDays, Math.round((today - start) / MS_PER_DAY) + 1));
      const remainingDays = Math.max(0, Math.round((target - today) / MS_PER_DAY));
      const totalWeeks = 52;
      const dayOfYear = Math.round((today - start) / MS_PER_DAY);
      const currentWeekIdx = Math.min(51, Math.max(0, Math.floor(dayOfYear / 7)));
      const passedWeeks = currentWeekIdx;
      const percent = Math.min(100, Math.max(0, (elapsedDays / totalDays) * 100));

      return {
        configured: true,
        title: `Fin del año ${currentYear}`,
        emoji: card.emoji || '📅',
        color: card.color || '#38bdf8',
        startDate: start,
        targetDate: target,
        totalWeeks,
        passedWeeks,
        remainingWeeks: Math.max(0, totalWeeks - passedWeeks),
        currentWeekIdx,
        totalDays,
        elapsedDays,
        remainingDays,
        percent,
        isCompleted: remainingDays === 0 && today > target,
        remainingLabel:
          remainingDays === 0 ? 'Último día del año' : formatDurationDiff(today, target),
      };
    }

    // Custom card
    const start = parseLocalDate(card.startDate);
    const target = parseLocalDate(card.targetDate);
    const totalDays = Math.max(1, Math.round((target - start) / MS_PER_DAY));
    const totalWeeks = Math.max(1, Math.ceil(totalDays / 7));

    const isCompleted = today >= target;
    const elapsedDays = Math.max(0, Math.round((today - start) / MS_PER_DAY));
    const remainingDays = Math.max(0, Math.round((target - today) / MS_PER_DAY));
    const percent = isCompleted
      ? 100
      : Math.min(99.9, Math.max(0, (elapsedDays / totalDays) * 100));

    let passedWeeks = 0;
    let currentWeekIdx = -1;
    if (isCompleted) {
      passedWeeks = totalWeeks;
    } else if (today >= start) {
      const wk = Math.floor(elapsedDays / 7);
      passedWeeks = Math.min(totalWeeks, wk);
      currentWeekIdx = Math.min(totalWeeks - 1, wk);
    }

    let remainingLabel = '';
    if (isCompleted) {
      if (card.countUpWhenDone) {
        const diff = formatDurationDiff(target, today);
        remainingLabel = diff === '0 días' ? '¡Es hoy!' : `+ ${diff} desde el evento`;
      } else {
        remainingLabel = remainingDays === 0 && toISODate(today) === card.targetDate
          ? '¡Es hoy!'
          : 'Completado';
      }
    } else {
      remainingLabel = formatDurationDiff(today, target);
    }

    return {
      configured: true,
      title: card.title,
      emoji: card.emoji || '🎯',
      color: card.color || '#10b981',
      startDate: start,
      targetDate: target,
      totalWeeks,
      passedWeeks,
      remainingWeeks: Math.max(0, totalWeeks - passedWeeks),
      currentWeekIdx,
      totalDays,
      elapsedDays: Math.min(totalDays, elapsedDays),
      remainingDays,
      percent,
      isCompleted,
      remainingLabel,
    };
  }

  // --- DOM References ---
  const els = {
    todayLabel: document.getElementById('today-label'),
    cardsGrid: document.getElementById('cards-grid'),
    emptyState: document.getElementById('empty-state'),
    archivedCount: document.getElementById('archived-count'),
    filterPills: document.querySelectorAll('.filter-pill'),
    newCardBtn: document.getElementById('new-card-btn'),
    backupBtn: document.getElementById('backup-btn'),
    installBtn: document.getElementById('install-btn'),

    // Detail modal
    detailModal: document.getElementById('detail-modal'),
    detailCloseBtn: document.getElementById('detail-close-btn'),
    detailEditBtn: document.getElementById('detail-edit-btn'),
    detailEmoji: document.getElementById('detail-emoji'),
    detailTitle: document.getElementById('detail-title'),
    detailDates: document.getElementById('detail-dates'),
    detailCountdown: document.getElementById('detail-countdown'),
    detailSubstats: document.getElementById('detail-substats'),
    completedBanner: document.getElementById('completed-banner'),
    toggleCountupBtn: document.getElementById('toggle-countup-btn'),
    archiveCardBtn: document.getElementById('archive-card-btn'),
    weekInspector: document.getElementById('week-inspector'),
    inspectorDot: document.getElementById('inspector-dot'),
    inspectorText: document.getElementById('inspector-text'),
    legendPast: document.getElementById('legend-past'),
    legendCurrent: document.getElementById('legend-current'),
    weekGridContainer: document.getElementById('week-grid-container'),

    // Card Form Modal
    cardFormModal: document.getElementById('card-form-modal'),
    formModalTitle: document.getElementById('form-modal-title'),
    cardForm: document.getElementById('card-form'),
    formCardId: document.getElementById('form-card-id'),
    formEmoji: document.getElementById('form-emoji'),
    formTitle: document.getElementById('form-title'),
    formStartDate: document.getElementById('form-start-date'),
    formTargetDate: document.getElementById('form-target-date'),
    colorPicker: document.getElementById('color-picker'),
    formError: document.getElementById('form-error'),
    formDeleteBtn: document.getElementById('form-delete-btn'),
    formCloseBtn: document.getElementById('form-close-btn'),
    formCancelBtn: document.getElementById('form-cancel-btn'),

    // Life Modal
    lifeModal: document.getElementById('life-modal'),
    lifeForm: document.getElementById('life-form'),
    lifeBirthDate: document.getElementById('life-birth-date'),
    lifeExpectancy: document.getElementById('life-expectancy'),
    lifeColorPicker: document.getElementById('life-color-picker'),
    lifeFormError: document.getElementById('life-form-error'),
    lifeCloseBtn: document.getElementById('life-close-btn'),
    lifeCancelBtn: document.getElementById('life-cancel-btn'),

    // Backup Modal
    backupModal: document.getElementById('backup-modal'),
    backupCloseBtn: document.getElementById('backup-close-btn'),
    exportJsonBtn: document.getElementById('export-json-btn'),
    importJsonInput: document.getElementById('import-json-input'),
    backupStatus: document.getElementById('backup-status'),
  };

  // --- Rendering Overview ---
  function renderOverview() {
    const now = new Date();
    els.todayLabel.textContent = now.toLocaleDateString('es-AR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });

    const archivedCards = state.cards.filter((c) => c.archived);
    els.archivedCount.textContent = archivedCards.length;

    const visibleCards = state.cards.filter((c) =>
      state.filter === 'archived' ? c.archived : !c.archived
    );

    els.cardsGrid.innerHTML = '';
    if (visibleCards.length === 0) {
      els.emptyState.classList.remove('hidden');
      return;
    }
    els.emptyState.classList.add('hidden');

    const fragment = document.createDocumentFragment();
    visibleCards.forEach((card) => {
      const m = computeCardMetrics(card);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'countdown-card';
      btn.style.setProperty('--card-accent', m.color);

      const badgeText =
        card.type === 'life'
          ? 'Vida'
          : card.type === 'year'
          ? 'Año'
          : m.isCompleted
          ? 'Completado'
          : 'Evento';
      const badgeClass = m.isCompleted && card.type === 'custom' ? 'card-badge done' : 'card-badge';

      if (!m.configured) {
        btn.innerHTML = `
          <div class="card-top">
            <div class="card-title-group">
              <span class="card-emoji">${escapeHtml(m.emoji)}</span>
              <h2 class="card-title">${escapeHtml(m.title)}</h2>
            </div>
            <span class="card-badge">Predeterminada</span>
          </div>
          <div class="card-setup-cta">Tocá para configurar tu fecha de nacimiento →</div>
          <div class="card-mini-matrix">${renderMiniMatrix(0, false)}</div>
        `;
      } else {
        const footerLeft =
          card.type === 'custom'
            ? `${m.remainingWeeks} ${m.remainingWeeks === 1 ? 'semana' : 'semanas'} rest.`
            : `${m.passedWeeks.toLocaleString('es-AR')} / ${m.totalWeeks.toLocaleString('es-AR')} sem.`;
        const footerRight = formatShortDate(m.targetDate);

        btn.innerHTML = `
          <div class="card-top">
            <div class="card-title-group">
              <span class="card-emoji">${escapeHtml(m.emoji)}</span>
              <h2 class="card-title">${escapeHtml(m.title)}</h2>
            </div>
            <span class="${badgeClass}">${badgeText}</span>
          </div>
          <div class="card-main">
            <span class="card-remaining">${escapeHtml(m.remainingLabel)}</span>
            <span class="card-percent">${m.percent.toFixed(1)}%</span>
          </div>
          <div class="card-mini-matrix">${renderMiniMatrix(m.percent, m.isCompleted)}</div>
          <div class="card-footer-meta">
            <span>${footerLeft}</span>
            <span>${footerRight}</span>
          </div>
        `;
      }

      btn.addEventListener('click', () => {
        if (card.type === 'life' && !m.configured) {
          openLifeModal(card);
        } else {
          openDetailModal(card.id);
        }
      });

      fragment.appendChild(btn);
    });

    els.cardsGrid.appendChild(fragment);
  }

  function renderMiniMatrix(percent, isCompleted) {
    const totalDots = 20;
    const filledCount = isCompleted
      ? totalDots
      : Math.min(totalDots, Math.floor((percent / 100) * totalDots));
    let html = '';
    for (let i = 0; i < totalDots; i++) {
      let cls = 'mini-dot';
      if (i < filledCount) cls += ' filled';
      else if (i === filledCount && !isCompleted && percent > 0) cls += ' current';
      html += `<span class="${cls}"></span>`;
    }
    return html;
  }

  // --- Detail View & Week Grid ---
  function openDetailModal(cardId) {
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    state.activeDetailId = cardId;

    const m = computeCardMetrics(card);
    els.detailEmoji.textContent = m.emoji;
    els.detailTitle.textContent = m.title;
    els.detailDates.textContent = `${formatShortDate(m.startDate)} → ${formatShortDate(m.targetDate)}`;
    els.detailCountdown.textContent = m.remainingLabel;

    // Show/hide edit button (Year card is automatic, no edit needed)
    if (card.type === 'year') {
      els.detailEditBtn.classList.add('hidden');
    } else {
      els.detailEditBtn.classList.remove('hidden');
    }

    // Accent colors for inspector & legend
    els.inspectorDot.style.background = m.color;
    els.legendPast.style.background = m.color;
    els.legendCurrent.style.background = m.color;
    els.weekGridContainer.style.setProperty('--grid-accent', m.color);

    // Substats
    els.detailSubstats.innerHTML = `
      <div class="substat-item">
        <span class="substat-value">${m.percent.toFixed(1)}%</span>
        <span class="substat-label">Completado</span>
      </div>
      <div class="substat-item">
        <span class="substat-value">${m.passedWeeks.toLocaleString('es-AR')} / ${m.totalWeeks.toLocaleString('es-AR')}</span>
        <span class="substat-label">Semanas</span>
      </div>
      <div class="substat-item">
        <span class="substat-value">${m.remainingDays.toLocaleString('es-AR')}</span>
        <span class="substat-label">Días restantes</span>
      </div>
    `;

    // Completed banner (for custom cards)
    if (card.type === 'custom' && m.isCompleted) {
      els.completedBanner.classList.remove('hidden');
      els.toggleCountupBtn.textContent = card.countUpWhenDone
        ? 'Mostrar "Completado"'
        : 'Contar días transcurridos';
      els.archiveCardBtn.textContent = card.archived ? 'Desarchivar' : 'Archivar tarjeta';
    } else {
      els.completedBanner.classList.add('hidden');
    }

    els.inspectorText.textContent = 'Tocá cualquier cuadrado para ver qué semana representa';
    renderWeekGrid(card, m);

    els.detailModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeDetailModal() {
    state.activeDetailId = null;
    els.detailModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function renderWeekGrid(card, m) {
    const container = els.weekGridContainer;
    container.innerHTML = '';

    if (card.type === 'life') {
      const wrap = document.createElement('div');
      wrap.className = 'life-grid-wrap';

      for (let year = 0; year < m.expectancy; year++) {
        const row = document.createElement('div');
        row.className = 'life-row';

        const label = document.createElement('span');
        const isMajor = year % 10 === 0 || year % 5 === 0;
        label.className = isMajor ? 'life-year-label major' : 'life-year-label';
        label.textContent = isMajor ? String(year) : '';
        row.appendChild(label);

        const cellsWrap = document.createElement('div');
        cellsWrap.className = 'life-row-cells';

        for (let wk = 0; wk < 52; wk++) {
          const idx = year * 52 + wk;
          const cell = document.createElement('div');
          let cls = 'week-cell';
          if (idx < m.passedWeeks) cls += ' past';
          else if (idx === m.currentWeekIdx) cls += ' current';
          cell.className = cls;
          cell.dataset.idx = String(idx);
          cellsWrap.appendChild(cell);
        }

        row.appendChild(cellsWrap);
        wrap.appendChild(row);
      }
      container.appendChild(wrap);
    } else {
      const grid = document.createElement('div');
      let colClass = 'cols-13';
      if (card.type === 'custom') {
        if (m.totalWeeks <= 30) colClass = 'cols-10';
        else if (m.totalWeeks <= 104) colClass = 'cols-13';
        else colClass = 'cols-26';
      }
      grid.className = `week-grid-standard ${colClass}`;

      const frag = document.createDocumentFragment();
      for (let i = 0; i < m.totalWeeks; i++) {
        const cell = document.createElement('div');
        let cls = 'week-cell';
        if (i < m.passedWeeks) cls += ' past';
        else if (i === m.currentWeekIdx) cls += ' current';
        cell.className = cls;
        cell.dataset.idx = String(i);
        frag.appendChild(cell);
      }
      grid.appendChild(frag);
      container.appendChild(grid);
    }
  }

  function inspectWeekCell(cell) {
    const card = state.cards.find((c) => c.id === state.activeDetailId);
    if (!card || !cell || !cell.dataset.idx) return;

    const prevSelected = els.weekGridContainer.querySelector('.week-cell.selected');
    if (prevSelected) prevSelected.classList.remove('selected');
    cell.classList.add('selected');

    const idx = Number(cell.dataset.idx);
    const m = computeCardMetrics(card);

    let statusText = 'Restante';
    if (idx < m.passedWeeks) statusText = 'Pasada';
    else if (idx === m.currentWeekIdx) statusText = 'Semana actual';

    if (card.type === 'life') {
      const ageYear = Math.floor(idx / 52);
      const weekInYear = (idx % 52) + 1;
      const yearStart = new Date(
        m.startDate.getFullYear() + ageYear,
        m.startDate.getMonth(),
        m.startDate.getDate()
      );
      const weekDate = addDays(yearStart, (weekInYear - 1) * 7);
      els.inspectorText.textContent = `Año ${ageYear} · Sem ${weekInYear} (${formatShortDate(weekDate)}) — ${statusText}`;
    } else {
      const weekStart = addDays(m.startDate, idx * 7);
      const weekEnd = addDays(weekStart, 6);
      els.inspectorText.textContent = `Semana ${idx + 1} de ${m.totalWeeks} (${formatShortDate(weekStart)} – ${formatShortDate(weekEnd)}) — ${statusText}`;
    }
  }

  // --- Color Picker Helper ---
  function setupColorPicker(pickerEl, defaultColor) {
    const swatches = pickerEl.querySelectorAll('.color-swatch');
    let selected = defaultColor;
    swatches.forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.color === selected);
      btn.onclick = () => {
        selected = btn.dataset.color;
        swatches.forEach((s) => s.classList.toggle('selected', s === btn));
      };
    });
    return () => pickerEl.querySelector('.color-swatch.selected')?.dataset.color || defaultColor;
  }

  let getCustomColor = () => '#10b981';
  let getLifeColor = () => '#f59e0b';

  // --- Custom Card Modal ---
  function openCardFormModal(card = null) {
    els.formError.classList.add('hidden');
    if (card) {
      els.formModalTitle.textContent = 'Editar tarjeta';
      els.formCardId.value = card.id;
      els.formEmoji.value = card.emoji || '🎯';
      els.formTitle.value = card.title;
      els.formStartDate.value = card.startDate;
      els.formTargetDate.value = card.targetDate;
      els.formDeleteBtn.classList.remove('hidden');
      getCustomColor = setupColorPicker(els.colorPicker, card.color || '#10b981');
    } else {
      els.formModalTitle.textContent = 'Nueva tarjeta';
      els.formCardId.value = '';
      els.formEmoji.value = '🎯';
      els.formTitle.value = '';
      els.formStartDate.value = toISODate(getTodayStart());
      els.formTargetDate.value = '';
      els.formDeleteBtn.classList.add('hidden');
      getCustomColor = setupColorPicker(els.colorPicker, '#10b981');
    }
    els.cardFormModal.classList.remove('hidden');
  }

  function closeCardFormModal() {
    els.cardFormModal.classList.add('hidden');
  }

  // --- Life Config Modal ---
  function openLifeModal(card) {
    els.lifeFormError.classList.add('hidden');
    els.lifeBirthDate.value = card.birthDate || '';
    els.lifeExpectancy.value = card.lifeExpectancy || 80;
    getLifeColor = setupColorPicker(els.lifeColorPicker, card.color || '#f59e0b');
    els.lifeModal.classList.remove('hidden');
  }

  function closeLifeModal() {
    els.lifeModal.classList.add('hidden');
  }

  // --- Event Listeners ---
  function bindEvents() {
    // Filter pills
    els.filterPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        state.filter = pill.dataset.filter;
        els.filterPills.forEach((p) => p.classList.toggle('active', p === pill));
        renderOverview();
      });
    });

    // Top bar actions
    els.newCardBtn.addEventListener('click', () => openCardFormModal(null));
    els.backupBtn.addEventListener('click', () => {
      els.backupStatus.classList.add('hidden');
      els.backupModal.classList.remove('hidden');
    });

    // Detail modal
    els.detailCloseBtn.addEventListener('click', closeDetailModal);
    els.detailModal.addEventListener('click', (e) => {
      if (e.target === els.detailModal) closeDetailModal();
    });
    els.detailEditBtn.addEventListener('click', () => {
      const card = state.cards.find((c) => c.id === state.activeDetailId);
      if (!card) return;
      if (card.type === 'life') openLifeModal(card);
      else if (card.type === 'custom') openCardFormModal(card);
    });

    // Week grid delegation (tap & mouseover)
    els.weekGridContainer.addEventListener('click', (e) => {
      const cell = e.target.closest('.week-cell');
      if (cell) inspectWeekCell(cell);
    });
    els.weekGridContainer.addEventListener('mouseover', (e) => {
      const cell = e.target.closest('.week-cell');
      if (cell) inspectWeekCell(cell);
    });

    // Completed event actions
    els.toggleCountupBtn.addEventListener('click', () => {
      const card = state.cards.find((c) => c.id === state.activeDetailId);
      if (!card) return;
      card.countUpWhenDone = !card.countUpWhenDone;
      saveState();
      renderOverview();
      openDetailModal(card.id);
    });

    els.archiveCardBtn.addEventListener('click', () => {
      const card = state.cards.find((c) => c.id === state.activeDetailId);
      if (!card) return;
      card.archived = !card.archived;
      saveState();
      renderOverview();
      closeDetailModal();
    });

    // Custom card form
    els.formCloseBtn.addEventListener('click', closeCardFormModal);
    els.formCancelBtn.addEventListener('click', closeCardFormModal);
    els.cardFormModal.addEventListener('click', (e) => {
      if (e.target === els.cardFormModal) closeCardFormModal();
    });

    els.cardForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const id = els.formCardId.value;
      const emoji = els.formEmoji.value.trim() || '🎯';
      const title = els.formTitle.value.trim();
      const startDate = els.formStartDate.value;
      const targetDate = els.formTargetDate.value;
      const color = getCustomColor();

      if (!title || !startDate || !targetDate) {
        els.formError.textContent = 'Completá todos los campos.';
        els.formError.classList.remove('hidden');
        return;
      }

      if (parseLocalDate(targetDate) <= parseLocalDate(startDate)) {
        els.formError.textContent = 'La fecha objetivo debe ser posterior a la fecha de inicio.';
        els.formError.classList.remove('hidden');
        return;
      }

      if (id) {
        const card = state.cards.find((c) => c.id === id);
        if (card) {
          card.emoji = emoji;
          card.title = title;
          card.startDate = startDate;
          card.targetDate = targetDate;
          card.color = color;
        }
      } else {
        state.cards.push({
          id: `custom-${Date.now()}`,
          type: 'custom',
          emoji,
          title,
          startDate,
          targetDate,
          color,
          countUpWhenDone: false,
          archived: false,
          createdAt: Date.now(),
        });
      }

      saveState();
      closeCardFormModal();
      renderOverview();
      if (state.activeDetailId && state.activeDetailId === id) {
        openDetailModal(id);
      }
    });

    els.formDeleteBtn.addEventListener('click', () => {
      const id = els.formCardId.value;
      if (!id) return;
      state.cards = state.cards.filter((c) => c.id !== id);
      saveState();
      closeCardFormModal();
      if (state.activeDetailId === id) closeDetailModal();
      renderOverview();
    });

    // Life config form
    els.lifeCloseBtn.addEventListener('click', closeLifeModal);
    els.lifeCancelBtn.addEventListener('click', closeLifeModal);
    els.lifeModal.addEventListener('click', (e) => {
      if (e.target === els.lifeModal) closeLifeModal();
    });

    els.lifeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const birthDate = els.lifeBirthDate.value;
      const expectancy = Number(els.lifeExpectancy.value);
      const color = getLifeColor();

      if (!birthDate || !expectancy || expectancy < 1 || expectancy > 120) {
        els.lifeFormError.textContent = 'Ingresá una fecha válida y expectativa entre 1 y 120 años.';
        els.lifeFormError.classList.remove('hidden');
        return;
      }

      if (parseLocalDate(birthDate) > getTodayStart()) {
        els.lifeFormError.textContent = 'La fecha de nacimiento no puede ser futura.';
        els.lifeFormError.classList.remove('hidden');
        return;
      }

      const lifeCard = state.cards.find((c) => c.type === 'life');
      if (lifeCard) {
        lifeCard.birthDate = birthDate;
        lifeCard.lifeExpectancy = expectancy;
        lifeCard.color = color;
        lifeCard.isConfigured = true;
      }

      saveState();
      closeLifeModal();
      renderOverview();
      if (state.activeDetailId === lifeCard?.id) {
        openDetailModal(lifeCard.id);
      }
    });

    // Backup Export / Import
    els.backupCloseBtn.addEventListener('click', () => els.backupModal.classList.add('hidden'));
    els.backupModal.addEventListener('click', (e) => {
      if (e.target === els.backupModal) els.backupModal.classList.add('hidden');
    });

    els.exportJsonBtn.addEventListener('click', () => {
      const payload = {
        app: 'Memento',
        version: 1,
        exportedAt: new Date().toISOString(),
        cards: state.cards,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `memento-respaldo-${toISODate(new Date())}.json`;
      a.click();
      URL.revokeObjectURL(url);
      els.backupStatus.textContent = 'Respaldo descargado correctamente.';
      els.backupStatus.classList.remove('hidden');
    });

    els.importJsonInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          if (!Array.isArray(data.cards)) throw new Error('Formato inválido');
          state.cards = data.cards;
          ensureDefaultsExist();
          saveState();
          renderOverview();
          els.backupStatus.textContent = `Se importaron ${state.cards.length} tarjetas.`;
          els.backupStatus.classList.remove('hidden');
        } catch {
          els.backupStatus.textContent = 'El archivo seleccionado no es un respaldo válido.';
          els.backupStatus.classList.remove('hidden');
        }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    // PWA Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      els.installBtn.classList.remove('hidden');
    });

    els.installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      els.installBtn.classList.add('hidden');
    });
  }

  // --- Service Worker Registration ---
  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('Service Worker no registrado:', err);
        });
      });
    }
  }

  // --- Init ---
  loadState();
  bindEvents();
  renderOverview();
  registerServiceWorker();
})();
