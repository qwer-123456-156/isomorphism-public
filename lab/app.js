/* Isomorphism Collapse · V1–V3 local evidence board
   Native JS only. No network calls, no external chart libraries, no CDN. */
(function () {
  'use strict';

  const D = window.DASHBOARD;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const pct = (x, d = 2) => (
    x === null || x === undefined || Number.isNaN(Number(x))
      ? '—'
      : (Number(x) * 100).toFixed(d) + '%'
  );

  const fnum = (x) => {
    if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
    const n = Number(x);
    if (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 1e-9) {
      return Math.round(n).toLocaleString('en-US');
    }
    if (Math.abs(n) >= 10000) return Math.round(n).toLocaleString('en-US');
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  };

  const fsec = (x) => {
    if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
    const n = Number(x);
    if (n >= 1) return n.toFixed(3) + ' s';
    return (n * 1000).toFixed(3) + ' ms';
  };

  const statusInfo = (reason) => {
    if (!reason) return { label: '完成', cls: 'status-ok' };
    if (reason === 'single_timeout_gt_60s') return { label: '超时停止', cls: 'status-danger' };
    if (reason === 'false_accept_rate_gt_5pct') return { label: '误接受率停止', cls: 'status-danger' };
    if (reason === 'false_accept_rate_among_invalid_gt_5pct') return { label: '内部FAR停止（2026-12-24）', cls: 'status-danger' };
    return { label: String(reason), cls: 'status-muted' };
  };

  if (!D) {
    document.body.insertAdjacentHTML('afterbegin',
      '<div style="padding:24px;background:#fbe8df;color:#702c1a">数据包 data/bundle.js 未加载。</div>');
    return;
  }

  /* ------------------------------------------------------------------ */
  /* view switching                                                      */
  /* ------------------------------------------------------------------ */
  const VIEWS = ['lab', 'overview', 'v1', 'v2', 'v3'];

  function setView(view, opts = {}) {
    if (!VIEWS.includes(view)) view = 'overview';
    document.body.dataset.view = view;
    $$('.view-tab').forEach((tab) => {
      const on = tab.dataset.view === view;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('[data-module]').forEach((el) => {
      el.hidden = view === 'overview' ? false : el.dataset.module !== view;
    });
    if (opts.updateHash !== false) {
      try { history.replaceState(null, '', '#' + view); } catch (e) { /* file:// edge case */ }
    }
    if (opts.scroll !== false) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $$('.view-tab').forEach((tab) => {
    tab.addEventListener('click', () => setView(tab.dataset.view));
  });
  $$('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.jump));
  });

  /* ------------------------------------------------------------------ */
  /* V1: parameter explorer                                              */
  /* ------------------------------------------------------------------ */
  const V1 = D.v1;
  const v1Groups = V1.groups;
  const v1Selects = {
    N: $('#v1N'), h: $('#v1h'), noise: $('#v1noise'), pseudo: $('#v1pseudo')
  };

  const labelFor = {
    N: (v) => 'N = ' + v,
    h: (v) => Number(v).toFixed(2),
    noise: (v) => (Number(v) === 0 ? '0%' : (Number(v) * 100).toFixed(0) + '%'),
    pseudo: (v) => (Number(v) === 0 ? '0%' : (Number(v) * 100).toFixed(0) + '%')
  };

  function fillSelect(sel, vals, kind) {
    sel.innerHTML = '';
    vals.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = String(v);
      opt.textContent = labelFor[kind](v);
      sel.appendChild(opt);
    });
  }

  fillSelect(v1Selects.N, [...new Set(v1Groups.map((g) => g.N))].sort((a, b) => a - b), 'N');
  fillSelect(v1Selects.h, [...new Set(v1Groups.map((g) => g.h))].sort((a, b) => a - b), 'h');
  fillSelect(v1Selects.noise, [...new Set(v1Groups.map((g) => g.noise))].sort((a, b) => a - b), 'noise');
  fillSelect(v1Selects.pseudo, [...new Set(v1Groups.map((g) => g.pseudo))].sort((a, b) => a - b), 'pseudo');

  function setSelects(group) {
    Object.keys(v1Selects).forEach((k) => { v1Selects[k].value = String(group[k]); });
  }

  function currentV1Group() {
    const N = Number(v1Selects.N.value);
    const h = Number(v1Selects.h.value);
    const noise = Number(v1Selects.noise.value);
    const pseudo = Number(v1Selects.pseudo.value);
    return v1Groups.find((g) =>
      g.N === N && g.h === h && g.noise === noise && g.pseudo === pseudo
    ) || v1Groups[0];
  }

  function metricHtml(label, value, warn) {
    return `<div class="metric${warn ? ' warn-metric' : ''}">
      <span class="metric-label">${esc(label)}</span>
      <span class="metric-value">${esc(value)}</span>
    </div>`;
  }

  function renderV1() {
    const g = currentV1Group();
    $('#v1GroupId').textContent = g.group_id;
    const b = g.methods.brute_force;
    const v = g.methods.verifier_challenge;
    const sb = statusInfo(b.stop_reason);
    const sv = statusInfo(v.stop_reason);
    const noteBits = [];
    if (b.stop_reason === 'single_timeout_gt_60s') noteBits.push('暴力枚举触发单次超时停止，60 s 是上限值。');
    if (v.stop_reason === 'single_timeout_gt_60s') noteBits.push('校验器触发单次超时停止。');
    if (g.pseudo > 0) noteBits.push('当前含伪同构 5%：新版把内部通过率作为5%停止门；也请并列看主口径与条件口径，不要只看总体。');
    if (g.noise > 0) noteBits.push('当前含 5% 逐坐标噪声：观测相似度 s_obs 会下降，暴力枚举更易撞墙。');

    function card(method, m, status) {
      const isBrute = method === 'brute_force';
      const isStopped = !!m.stop_reason;
      const medianLabel = m.seconds_median === null ? '—' : fsec(m.seconds_median);
      const avgLabel = m.time_average_seconds === null ? '—' : fsec(m.time_average_seconds);
      const extraInvalid = (m.invalid_attempts || 0) > 0
        ? metricHtml('负例内部接受率（停止门判据）', pct(m.false_accept_rate_among_invalid, 2), true)
        : '';
      return `<article class="method-card${isStopped ? ' is-stopped' : ''}">
        <div class="method-head">
          <div>
            <span class="method-kicker">${isBrute ? 'BRUTE FORCE · 指数搜索' : 'CONSTRAINT + CHALLENGE · 多项式校验'}</span>
            <h4>${isBrute ? '暴力枚举' : '同构约束校验器 + 挑战检查'}</h4>
          </div>
          <span class="status-badge ${status.cls}">${esc(status.label)}</span>
        </div>
        <p class="method-desc">${isBrute
          ? '逐个枚举候选映射；精确枚举假定：真映射接受、伪同构拒绝。误接受率按定义为 0。'
          : '1 次完整同构约束检查 + k=4 次挑战检查；p_true=0.998，p_pseudo=0.80。固定 5 次调用。'}</p>
        <div class="method-metrics">
          ${metricHtml('中位验证时间', medianLabel)}
          ${metricHtml('时间平均', avgLabel)}
          ${metricHtml('调用次数 · 中位', fnum(m.calls_median))}
          ${metricHtml('超时率', pct(m.timeout_rate, 2))}
          ${metricHtml('误接受率（全部尝试）', pct(m.false_accept_rate, 4))}
          ${metricHtml('条件误接受率', pct(m.conditional_false_accept_rate, 4))}
          ${extraInvalid}
        </div>
        <p class="method-foot">已尝试 <b>${fnum(m.attempted)}</b> 次 · 计划 ${fnum(g.planned_verifications)} 次 · 组内复制 ${g.replicates} × ${g.n_nodes} 节点。${isStopped ? '记录后停止，未继续硬跑。' : ''}</p>
      </article>`;
    }

    $('#v1MethodCards').innerHTML =
      card('brute_force', b, sb) + card('verifier_challenge', v, sv);

    const noteEl = $('#v1ExplorerNote');
    if (noteBits.length) {
      noteEl.textContent = noteBits.join(' ');
    } else if (b.stop_reason === null && v.stop_reason === null) {
      noteEl.textContent = '该组完整完成：暴力枚举中位 ' + fsec(b.seconds_median) +
        '；校验器中位 ' + fsec(v.seconds_median) +
        '。调用次数中位：' + fnum(b.calls_median) + ' vs ' + fnum(v.calls_median) + '。';
    } else {
      noteEl.textContent = '该组有停止事件；详情见状态徽标与 JSON。';
    }
  }

  ['input', 'change'].forEach((evt) => {
    Object.values(v1Selects).forEach((sel) => sel.addEventListener(evt, renderV1));
  });

  // full V1 method table
  const v1Rows = [];
  v1Groups.forEach((g) => {
    ['brute_force', 'verifier_challenge'].forEach((mKey) => {
      const m = g.methods[mKey];
      const si = statusInfo(m.stop_reason);
      const cls = mKey === 'brute_force' ? 'method-name' : 'method-name method-name-b';
      v1Rows.push(`<tr>
        <td>${g.N}</td><td>${Number(g.h).toFixed(2)}</td>
        <td>${g.noise === 0 ? '0%' : '5%'}</td><td>${g.pseudo === 0 ? '0%' : '5%'}</td>
        <td class="${cls}">${mKey === 'brute_force' ? '暴力枚举' : '校验器+挑战'}</td>
        <td><span class="status-badge ${si.cls}">${esc(si.label)}</span></td>
        <td class="num">${m.seconds_median === null ? '—' : Number(m.seconds_median).toFixed(3)}</td>
        <td class="num">${m.time_average_seconds === null ? '—' : Number(m.time_average_seconds).toFixed(3)}</td>
        <td class="num">${fnum(m.calls_median)}</td>
        <td class="num">${pct(m.timeout_rate, 2)}</td>
        <td class="num">${pct(m.false_accept_rate, 4)}</td>
        <td class="num">${pct(m.conditional_false_accept_rate, 4)}</td>
      </tr>`);
    });
  });
  $('#v1AllBody').innerHTML = v1Rows.join('');

  // V1 summary counts from data
  const bCounts = V1.summary.method_stop_counts.brute_force || {};
  const vCounts = V1.summary.method_stop_counts.verifier_challenge || {};
  const v1TimeoutAll = (bCounts.single_timeout_gt_60s || 0) + (vCounts.single_timeout_gt_60s || 0);
  const v1FarAll = (bCounts.false_accept_rate_gt_5pct || 0) + (vCounts.false_accept_rate_gt_5pct || 0);
  const v1InternalFarAll = (bCounts.false_accept_rate_among_invalid_gt_5pct || 0) + (vCounts.false_accept_rate_among_invalid_gt_5pct || 0);
  $('#v1StopCount').textContent = String(v1TimeoutAll);
  $('#v1VerifierDone').textContent = `${vCounts.completed || 0}/64`;
  $('#v1FarStopCount').textContent = String(v1InternalFarAll);
  $('#v1StopSummary').textContent =
    `暴力枚举 ${bCounts.completed || 0} 组完成 / ${bCounts.single_timeout_gt_60s || 0} 组超时停止；` +
    `校验器 ${vCounts.completed || 0} 组完成 / ${vCounts.single_timeout_gt_60s || 0} 超时 / ${vCounts.false_accept_rate_gt_5pct || 0} 旧主FAR停止 / ${v1InternalFarAll} 内部FAR停止。` +
    `2026-12-24 新版内部FAR门（5%，至少20个伪同构尝试）触发 ${v1InternalFarAll}/32 个 pseudo=5% verifier组；旧全尝试门0次。早停不是风险下降。`;

  // default view group: current headline group (clean, N=64, h=0.50)
  const defaultV1 = v1Groups.find((g) => g.N === 64 && g.h === 0.5 && g.noise === 0 && g.pseudo === 0) || v1Groups[0];
  setSelects(defaultV1);
  renderV1();

  /* ------------------------------------------------------------------ */
  /* V2: scenario table                                                  */
  /* ------------------------------------------------------------------ */
  const v2Names = {
    clean: 'clean · 干净基线', tail_adv: 'tail_adv · 重尾+伪同构',
    naive: 'naive · 朴素抖动', avg_only: 'avg_only · 仅时间平均', robust: 'robust · 时间平均+挑战'
  };
  $('#v2ScenarioBody').innerHTML = D.v2.scenarios.map((s) => {
    return `<tr>
      <td><strong>${esc(v2Names[s.scenario] || s.scenario)}</strong><br><span class="mini">${esc(s.label || '')}</span></td>
      <td class="num">${pct(s.timeout_rate, 2)}</td>
      <td class="num">${pct(s.false_accept_rate, 2)}</td>
      <td class="num">${pct(s.false_accept_conditional, 2)}</td>
      <td class="num">${fnum(Math.round(s.median_cost))}</td>
      <td class="num">${fnum(Math.round(s.mean_cost))}</td>
      <td class="num">${fnum(Math.round(s.cost_per_correct))}</td>
    </tr>`;
  }).join('');

  /* ------------------------------------------------------------------ */
  /* tiny native SVG line chart helper                                  */
  /* ------------------------------------------------------------------ */
  function lineChart(el, o) {
    if (!el || !o.series || !o.series.length) return;
    const W = o.width || 760, H = o.height || 340;
    const m = { l: o.marginLeft || 68, r: 22, t: o.legend ? 45 : 24, b: 48 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x0 = o.xDomain[0], x1 = o.xDomain[1];
    const y0 = o.yDomain[0], y1 = o.yDomain[1];
    const yLog = !!o.yLog;
    const log0 = yLog ? Math.log10(y0) : 0, log1 = yLog ? Math.log10(y1) : 1;
    const X = (v) => m.l + ((v - x0) / (x1 - x0)) * iw;
    const Y = (v) => {
      if (yLog) return m.t + ih - ((Math.log10(v) - log0) / (log1 - log0)) * ih;
      return m.t + ih - ((v - y0) / (y1 - y0)) * ih;
    };
    const attr = (name) => esc(name);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${attr(o.ariaLabel || '')}" preserveAspectRatio="xMidYMid meet">`;
    s += `<rect x="0" y="0" width="${W}" height="${H}" fill="#fffefb"/>`;

    // y grid + ticks
    (o.yTicks || []).forEach((tick, i) => {
      const yy = Y(tick);
      s += `<line x1="${m.l}" y1="${yy.toFixed(1)}" x2="${W - m.r}" y2="${yy.toFixed(1)}" stroke="#e1e9e1" stroke-width="1"/>`;
      const label = o.yTickLabels ? o.yTickLabels[i] : (o.yTickFormat ? o.yTickFormat(tick) : String(tick));
      s += `<text x="${m.l - 10}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#65766c">${esc(label)}</text>`;
    });
    // x grid + ticks
    (o.xTicks || []).forEach((tick) => {
      const xx = X(tick);
      s += `<line x1="${xx.toFixed(1)}" y1="${m.t}" x2="${xx.toFixed(1)}" y2="${m.t + ih}" stroke="#edf2ed" stroke-width="1"/>`;
      const label = o.xTickFormat ? o.xTickFormat(tick) : String(tick);
      s += `<text x="${xx.toFixed(1)}" y="${H - m.b + 18}" text-anchor="middle" font-size="10.5" fill="#65766c">${esc(label)}</text>`;
    });
    // axes
    s += `<line x1="${m.l}" y1="${m.t + ih}" x2="${W - m.r}" y2="${m.t + ih}" stroke="#a9b9ad" stroke-width="1.2"/>`;
    s += `<line x1="${m.l}" y1="${m.t}" x2="${m.l}" y2="${m.t + ih}" stroke="#a9b9ad" stroke-width="1.2"/>`;
    s += `<text x="${m.l + iw / 2}" y="${H - 9}" text-anchor="middle" font-size="11" fill="#405448">${esc(o.xLabel || '')}</text>`;
    s += `<text transform="translate(17 ${m.t + ih / 2}) rotate(-90)" text-anchor="middle" font-size="11" fill="#405448">${esc(o.yLabel || '')}</text>`;

    // horizontal / vertical guide lines
    (o.hLines || []).forEach((h) => {
      const yy = Y(h.y);
      s += `<line x1="${m.l}" y1="${yy.toFixed(1)}" x2="${W - m.r}" y2="${yy.toFixed(1)}" stroke="${h.color || '#9b8a57'}" stroke-width="1.1" stroke-dasharray="5 5"/>`;
      if (h.label) s += `<text x="${W - m.r - 3}" y="${(yy - 6).toFixed(1)}" text-anchor="end" font-size="10" fill="${h.color || '#766737'}">${esc(h.label)}</text>`;
    });
    (o.vLines || []).forEach((v) => {
      const xx = X(v.x);
      s += `<line x1="${xx.toFixed(1)}" y1="${m.t}" x2="${xx.toFixed(1)}" y2="${m.t + ih}" stroke="${v.color || '#b78b3b'}" stroke-width="1.2" stroke-dasharray="5 5"/>`;
      if (v.label) s += `<text x="${(xx + 5).toFixed(1)}" y="${m.t + 13}" font-size="10" font-weight="700" fill="${v.color || '#896427'}" paint-order="stroke" stroke="#fffefb" stroke-width="3">${esc(v.label)}</text>`;
    });

    // series
    o.series.forEach((ser) => {
      const pts = ser.points.map((p) => [X(p[0]), Y(p[1])]);
      const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
      s += `<path d="${d}" fill="none" stroke="${ser.color}" stroke-width="${ser.width || 2.2}" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (o.dots) {
        pts.forEach((p, i) => {
          const raw = ser.points[i];
          s += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="${ser.color}" stroke="#fffefb" stroke-width="1"><title>${esc(ser.name)}：x=${raw[0]}, y=${raw[1]}</title></circle>`;
        });
      }
    });

    // legend
    if (o.legend) {
      let lx = m.l;
      o.series.forEach((ser) => {
        s += `<line x1="${lx}" y1="18" x2="${lx + 22}" y2="18" stroke="${ser.color}" stroke-width="2.6"/>`;
        s += `<text x="${lx + 28}" y="22" font-size="10.5" fill="#405448">${esc(ser.name)}</text>`;
        lx += Math.max(92, String(ser.name).length * 12 + 52);
      });
    }
    s += '</svg>';
    el.innerHTML = s;
  }

  // V3 threshold chart data: train_curve, never fabricated.
  const tc = D.v3.threshold.train_curve;
  const chosen = D.v3.threshold.chosen;
  lineChart($('#chart-threshold-coverage'), {
    series: [{ name: '覆盖率 recall', color: '#0b7c72', points: tc.map((r) => [r.threshold, r.recall]) }],
    xDomain: [0.05, 0.90], yDomain: [0.00025, 0.8], yLog: true,
    xTicks: [0.05, 0.2, 0.4, 0.6, 0.8, 0.9],
    xTickFormat: (v) => v.toFixed(2).replace(/0$/, ''),
    yTicks: [0.0003, 0.001, 0.01, 0.1, 0.8],
    yTickLabels: ['0.03%', '0.1%', '1%', '10%', '80%'],
    xLabel: '余弦阈值', yLabel: '覆盖率（recall）',
    vLines: [{ x: chosen, label: '0.685', color: '#b48632' }],
    ariaLabel: 'AG News 训练集阈值—覆盖率曲线：阈值0.685处覆盖率很低。'
  });
  lineChart($('#chart-threshold-far'), {
    series: [{ name: '条件误接受 1−precision', color: '#b35137', points: tc.map((r) => [r.threshold, 1 - r.precision]) }],
    xDomain: [0.05, 0.90], yDomain: [0, 0.7],
    xTicks: [0.05, 0.2, 0.4, 0.6, 0.8, 0.9],
    xTickFormat: (v) => v.toFixed(2).replace(/0$/, ''),
    yTicks: [0, 0.2, 0.4, 0.6],
    yTickFormat: (v) => Math.round(v * 100) + '%',
    xLabel: '余弦阈值', yLabel: '条件误接受率（1 − precision）',
    vLines: [{ x: chosen, label: '0.685', color: '#b48632' }],
    ariaLabel: 'AG News 训练集阈值—条件误接受曲线：阈值越高，条件误接受一般越低。'
  });

  // dynamic index chart
  const dyn = D.v3.dynamic;
  lineChart($('#chart-walk'), {
    series: [
      { name: '边级索引失效率', color: '#b6533a', points: dyn.invalidation.map((v, i) => [i + 1, v * 100]) },
      { name: '签名位翻转率', color: '#497b88', points: dyn.bit_change.map((v, i) => [i + 1, v * 100]) }
    ],
    xDomain: [1, 10], yDomain: [0, 14], legend: true, dots: true,
    xTicks: [1, 2, 4, 6, 8, 10], yTicks: [0, 2, 4, 6, 8, 10, 12, 14],
    yTickFormat: (v) => v + '%', xLabel: '随机游走时间步 t', yLabel: '百分比（%）',
    ariaLabel: 'AG News 随机游走：边级索引失效率从第1步约2.27%升至第10步12.64%；位翻转从1.58%升至5.02%。'
  });

  // cross-dimension chart as CSS/SVG-free native bars.
  const cross = D.v3.cross_dimension;
  const crossRows = [
    { label: '0.685', m: cross.metrics_at_threshold },
    { label: '0.45', m: cross.metrics_at_loose_threshold }
  ];
  const covMax = Math.max(...crossRows.map((r) => r.m.coverage), 1e-12);
  const logWidth = (v) => {
    // log scale from a floor below the smallest existing point; purely a display aid.
    const floor = covMax / 20;
    return Math.max(2.2, Math.min(100, (Math.log10(v) - Math.log10(floor)) / (Math.log10(covMax) - Math.log10(floor)) * 100));
  };
  const conflictMax = 0.25;
  const crossHtml = `<div class="cross-panels" role="img" aria-label="跨维翻译覆盖率与条件冲突：0.685 覆盖率0.0079%、条件冲突4.35%；0.45 覆盖率0.153%、条件冲突19.92%；零填充覆盖率0%。">
    <div class="cross-panel">
      <div class="cross-panel-title">覆盖率（%）<span>· 对数条长示意</span></div>
      ${crossRows.map((r) => `<div class="bar-row">
        <span class="bar-label">${r.label}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${logWidth(r.m.coverage).toFixed(1)}%"></div></div>
        <span class="bar-value">${pct(r.m.coverage, 4)}</span>
      </div>`).join('')}
      <div class="bar-row">
        <span class="bar-label">零填充</span>
        <div class="bar-track"><div class="bar-fill" style="width:0%"></div></div>
        <span class="bar-value">0%</span>
      </div>
      <p class="cross-foot">覆盖率：0.685 → 0.0079% · 0.45 → 0.153% · 零填充 → 0%</p>
    </div>
    <div class="cross-panel">
      <div class="cross-panel-title">条件冲突率（%）<span>· 线性条长</span></div>
      ${crossRows.map((r) => `<div class="bar-row">
        <span class="bar-label">${r.label}</span>
        <div class="bar-track"><div class="bar-fill rust" style="width:${Math.min(100, r.m.false_accept_conditional / conflictMax * 100).toFixed(1)}%"></div></div>
        <span class="bar-value">${pct(r.m.false_accept_conditional, 2)}</span>
      </div>`).join('')}
      <p class="cross-foot">0.685 → 4.35% · 0.45 → 19.92%；阈值放宽以覆盖率换来更高冲突。</p>
    </div>
  </div>`;
  $('#chart-cross').innerHTML = crossHtml;

  // real percolation chart
  const perc = D.v3.percolation;
  lineChart($('#chart-percolation'), {
    series: [{
      name: '真实 AG News GCC', color: '#0a786e', points: perc.curve.map((r) => [r.q * 100, r.gcc_fraction * 100])
    }],
    xDomain: [0, 100], yDomain: [0, 100], dots: true,
    xTicks: [0, 20, 40, 60, 80, 100], yTicks: [0, 20, 40, 60, 80, 100],
    yTickFormat: (v) => v + '%', xLabel: '翻译节点密度 q（%）', yLabel: '最大连通分量 GCC（%）',
    hLines: [{ y: 80, label: '80% GCC 阈值', color: '#8d7c4c' }],
    vLines: [{ x: perc.critical_translator_density * 100, label: 'q_c≈73.0%', color: '#ad4b32' }],
    ariaLabel: '真实渗流曲线：阈值0.685、2107条边、基础GCC2.50%，GCC达到80%需要约73.0%翻译节点。'
  });

  /* ------------------------------------------------------------------ */
  /* provenance + hash audit                                             */
  /* ------------------------------------------------------------------ */
  const prov = D.provenance;
  const mf = prov.manifest;
  const manifestEl = $('#manifestSummary');
  if (manifestEl) {
    manifestEl.innerHTML =
      `现有 <span class="mono">manifest.json</span>：${esc(mf.file_count)} 个文件 · generated ${esc(mf.generated_utc)}<br>` +
      `条目哈希与当前文件：${mf.entries_checked} 个已检查，缺失 ${mf.entries_missing}，不一致 ${mf.entries_mismatch}。`;
  }
  const manifestNote = $('#manifestNote');
  if (manifestNote) {
    manifestNote.innerHTML =
      `<span class="mono">manifest.json.sha256</span> 期望 ${esc(mf.sidecar_sha256_expected)}<br>` +
      `当前 manifest.json 实际 SHA-256 ${esc(mf.manifest_sha256_actual)}<br>` +
      (mf.sidecar_matches ? 'sidecar 与当前文件一致。' : 'sidecar 与当前文件不一致；这是既有审计发现，本次未修改仓库。') +
      '<br>' + esc('EVIDENCE_LEDGER：当前公开版本 v0.3.1；软著状态为申请中/审核中，证书或注册号未验证。');
  }
  const hc = prov.hash_check;
  const hashEl = $('#hashCheckSummary');
  if (hashEl) {
    if (hc) {
      const ok = hc.unchanged === true;
      hashEl.innerHTML = ok
        ? `<span class="audit-ok">一致：${hc.files_checked}/${hc.files_checked}</span> 个核心文件在制作前后 SHA-256 未变（changed=${(hc.changed_files || []).length}）。`
        : `<span style="color:#8b371f;font-weight:700">发现差异：</span> changed=${(hc.changed_files || []).length}；请查看 data/core_hash_check.json。`;
    } else {
      hashEl.textContent = '页面制作前已存档 before；制作后比对结果见 data/core_hash_check.json。';
    }
  }
  const sourceEl = $('#sourceList');
  if (sourceEl) {
    sourceEl.innerHTML = prov.sources.map((s) => `<tr>
      <td><code>${esc(s.path)}</code></td>
      <td class="num">${fnum(s.bytes)}</td>
      <td class="num" title="${esc(s.sha256)}">${esc(s.sha256.slice(0, 16))}…</td>
    </tr>`).join('');
  }

  /* ------------------------------------------------------------------ */
  /* initial view                                                        */
  /* ------------------------------------------------------------------ */
  const hashView = (location.hash || '').replace('#', '');
  setView(VIEWS.includes(hashView) ? hashView : 'lab', { updateHash: false, scroll: false });
})();
