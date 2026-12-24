/* Isomorphism Collapse · interactive model laboratory
   Everything below runs locally in the browser. No fetch, no CDN, no ML training.
   V1: live synthetic cost/call model ported from the V1-style simulator.
   V2: lightweight re-simulation of the contaminated model (independent stream;
       analytic LSH hit probability instead of explicit bit signatures).
   V3: readout of already-measured curves; this is not a generative model. */
(function () {
  'use strict';

  const D = window.DASHBOARD;
  if (!D) return;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function pct(x, d = 2) {
    return x === null || x === undefined || Number.isNaN(Number(x))
      ? '—' : (Number(x) * 100).toFixed(d) + '%';
  }
  function sec(x) {
    if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
    const n = Number(x);
    if (n >= 1) return n.toFixed(3) + ' s';
    return (n * 1000).toFixed(3) + ' ms';
  }
  function fnum(x) {
    if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
    const n = Number(x);
    if (Math.abs(n) >= 1e15) return n.toExponential(3);
    if (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 1e-9) {
      return Math.round(n).toLocaleString('en-US');
    }
    if (Math.abs(n) >= 10000) return Math.round(n).toLocaleString('en-US');
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function avg(a) {
    if (!a.length) return null;
    let s = 0; for (let i = 0; i < a.length; i++) s += a[i];
    return s / a.length;
  }
  function median(values) {
    if (!values.length) return null;
    const a = Array.from(values).sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function quantile(values, q) {
    if (!values.length) return null;
    const a = Array.from(values).sort((x, y) => x - y);
    const pos = (a.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (pos - lo);
  }
  function roundNum(x) { return String(x); }

  /* ------------------------------------------------------------------ */
  /* deterministic PRNG / normal / beta / gamma                         */
  /* ------------------------------------------------------------------ */
  function makeRng(seed) {
    let s = (Number(seed) >>> 0) || 1;
    return function () {
      s += 0x6D2B79F5;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeNormal(rng) {
    let spare = null;
    return function () {
      if (spare !== null) { const v = spare; spare = null; return v; }
      let u = 0; while (u === 0) u = rng();
      const v = rng();
      const mag = Math.sqrt(-2 * Math.log(u));
      spare = mag * Math.sin(2 * Math.PI * v);
      return mag * Math.cos(2 * Math.PI * v);
    };
  }
  function makeGammaSampler(normal) {
    return function gamma(shape) {
      if (shape < 1) {
        return gamma(shape + 1) * Math.pow(rngForGamma(), 1 / shape);
      }
      const d = shape - 1 / 3;
      const c = 1 / Math.sqrt(9 * d);
      while (true) {
        let x, v;
        do { x = normal(); v = 1 + c * x; } while (v <= 0);
        v = v * v * v;
        const u = rngForGamma();
        if (u < 1 - 0.0331 * x * x * x * x) return d * v;
        if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
      }
    };
  }
  let rngForGamma = () => 0.5;
  function sampleBeta(a, b, rng, normal) {
    rngForGamma = rng;
    const gamma = makeGammaSampler(normal);
    const g1 = gamma(a), g2 = gamma(b);
    return g1 / (g1 + g2);
  }

  /* ------------------------------------------------------------------ */
  /* V1 live model                                                       */
  /* ------------------------------------------------------------------ */
  const V1_MAIN = {
    baseline: { N: 64, h: 0.50, noise: 0, pseudo: 0, replicas: 64, k: 4 },
    wall: { N: 192, h: 0.50, noise: 0, pseudo: 0, replicas: 64, k: 4 },
    reverse: { N: 16, h: 0.99, noise: 0, pseudo: 0, replicas: 64, k: 4 },
    negative: { N: 64, h: 0.50, noise: 0, pseudo: 0.05, replicas: 64, k: 4 }
  };
  const V1_ADV = {
    timeout: 60, stepsPerSec: 1000000, checkCost: 128,
    pTrue: 0.998, pPseudo: 0.80, c0: 32, c1: 4, kappa: 0.25, H0: 0.35,
    dim: 96, seed: 20261216
  };
  const V1_FIELDS = {
    N: 'labN', h: 'labH', noise: 'labNoise', pseudo: 'labPseudo',
    replicas: 'labReplicas', k: 'labK',
    timeout: 'labTimeout', stepsPerSec: 'labStepsPerSec', checkCost: 'labCheckCost',
    pTrue: 'labPTrue', pPseudo: 'labPPseudo', c0: 'labC0', c1: 'labC1',
    kappa: 'labKappa', H0: 'labH0', dim: 'labDim', seed: 'labSeed'
  };
  const v1Defaults = Object.assign({}, V1_MAIN.baseline, V1_ADV);
  const v1Form = $('#v1LabForm');
  const v1State = { last: null };

  function setV1Fields(p) {
    Object.keys(V1_FIELDS).forEach((k) => {
      if (p[k] !== undefined) {
        const el = v1Form.elements.namedItem(V1_FIELDS[k]);
        if (el) el.value = String(p[k]);
      }
    });
  }
  function readV1Form() {
    const p = {};
    Object.keys(V1_FIELDS).forEach((k) => {
      const el = v1Form.elements.namedItem(V1_FIELDS[k]);
      p[k] = Number(el && el.value);
    });
    return p;
  }
  function validateV1(p) {
    const ints = ['N', 'replicas', 'k', 'dim', 'seed'];
    for (const k of ints) if (!Number.isInteger(p[k])) return '请检查整数输入：N、复制组数 R、k、D、随机种子。';
    if (p.N < 1 || p.N > 512) return 'N 需在 1–512。';
    if (p.replicas < 1 || p.replicas > 128) return '复制组数 R 需在 1–128。';
    if (p.k < 0 || p.k > 64) return '挑战次数 k 需在 0–64。';
    if (!(p.h > 0 && p.h <= 0.999)) return 'h 需在 0.05–0.999。';
    if (!(p.noise >= 0 && p.noise <= 0.5)) return '噪声 σ 需在 0–0.5。';
    if (!(p.pseudo >= 0 && p.pseudo <= 1)) return '伪同构率需在 0–1。';
    if (!(p.timeout > 0 && p.timeout <= 3600)) return '超时需在 1–3600 合成秒。';
    if (!(p.stepsPerSec > 0 && p.stepsPerSec <= 1e8)) return '合成时钟需在 1–100,000,000 步/秒。';
    if (!(p.checkCost >= 0 && p.checkCost <= 1e6)) return '每次挑战成本需在 0–1,000,000 步。';
    if (!(p.pTrue > 0 && p.pTrue <= 1)) return '真实映射通过率需在 0–1。';
    if (!(p.pPseudo > 0 && p.pPseudo <= 1)) return '伪同构通过率需在 0–1。';
    if (!(p.c0 >= 0 && p.c0 <= 1e5)) return 'c₀ 需在 0–100,000。';
    if (!(p.c1 >= 0 && p.c1 <= 1e5)) return 'c₁ 需在 0–100,000。';
    if (!(p.kappa >= 0 && p.kappa <= 10)) return 'κ 需在 0–10。';
    if (!(p.H0 >= 0 && p.H0 <= 10)) return 'H₀ 需在 0–10。';
    if (p.dim < 2 || p.dim > 512) return '特征维度 D 需在 2–512。';
    if (p.seed < 1 || p.seed > 4294967295) return '随机种子需在 1–4,294,967,295。';
    if (p.N * p.replicas > 32768) return '计算量保护：N × 复制组数 R 请控制在 32768 以内。';
    if (p.N * p.replicas * p.dim > 8000000) return '计算量保护：N × R × D 请控制在 8,000,000 以内。';
    return null;
  }
  function isOriginalV1Grid(p) {
    const near = (a, b) => Math.abs(a - b) < 1e-12;
    return [16, 32, 64, 192].includes(p.N) &&
      [0.5, 0.8, 0.95, 0.99].some((x) => near(x, p.h)) &&
      [0, 0.05].some((x) => near(x, p.noise)) &&
      [0, 0.05].some((x) => near(x, p.pseudo)) &&
      p.replicas === 64 && p.k === 4 &&
      near(p.pTrue, 0.998) && near(p.pPseudo, 0.8) && near(p.checkCost, 128) &&
      near(p.c0, 32) && near(p.c1, 4) && near(p.kappa, 0.25) && near(p.H0, 0.35) &&
      p.dim === 96 && near(p.timeout, 60) && near(p.stepsPerSec, 1e6);
  }

  // Closed-form / one-dimensional analytic diagnostics. These use s=h (clean,
  // zero-noise) so they explain the deterministic cost formulas separately from
  // the Monte Carlo node stream. They are NOT measured results.
  function bisectV1(fn, lo, hi) {
    let flo = fn(lo), fhi = fn(hi);
    if (!Number.isFinite(flo) || !Number.isFinite(fhi)) return null;
    if (flo === 0) return lo;
    if (fhi === 0) return hi;
    if (flo * fhi > 0) return null;
    for (let i = 0; i < 90; i++) {
      const mid = (lo + hi) / 2;
      const fm = fn(mid);
      if (flo * fm <= 0) { hi = mid; fhi = fm; }
      else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }
  function computeV1Analytic(p) {
    const tBrute = (s) => v1BruteValues(p.N, s, p).steps;
    const tVerify = (s) => v1VerifierSteps(p.N, s, p);
    const crossover = bisectV1((s) => tBrute(s) - tVerify(s), 0, 1);
    const timeoutSteps = p.timeout * p.stepsPerSec;
    const timeoutBoundary = bisectV1((s) => tBrute(s) - timeoutSteps, 0, 1);
    const pTruePass = Math.pow(p.pTrue, p.k);
    const pPseudoPass = Math.pow(p.pPseudo, p.k);
    let kMin = null;
    for (let k = 0; k <= 64; k++) {
      if (Math.pow(p.pPseudo, k) <= 0.05) { kMin = k; break; }
    }
    const expFalse = p.pseudo * pPseudoPass;
    const expTrue = (1 - p.pseudo) * pTruePass;
    return {
      noiseless_cost_crossover_s: crossover,
      noiseless_bruteforce_timeout_s: timeoutBoundary,
      theory_true_pass_rate: pTruePass,
      theory_pseudo_pass_rate: pPseudoPass,
      theory_false_reject_rate: 1 - pTruePass,
      expected_false_accept_rate_overall: expFalse,
      expected_conditional_false_accept_rate: expFalse ? expFalse / (expFalse + expTrue) : 0,
      expected_false_accept_rate_among_invalid: pPseudoPass,
      min_k_for_negative_pass_le_5pct: kMin,
      analytic_scope: 's=h, no noise, no stopping; independent-check expectations, not measured'
    };
  }

  function generateV1Nodes(p) {
    const rng = makeRng(p.seed);
    const normal = makeNormal(rng);
    const total = p.N * p.replicas;
    const sArr = new Float64Array(total);
    const pseudo = new Uint8Array(total);
    const dir = new Float64Array(p.dim - 1);
    const sqrtOneMinusH2 = Math.sqrt(Math.max(0, 1 - p.h * p.h));
    let idx = 0;
    for (let rep = 0; rep < p.replicas; rep++) {
      for (let i = 0; i < p.N; i++) {
        let sq = 0;
        for (let j = 0; j < p.dim - 1; j++) {
          const g = normal(); dir[j] = g; sq += g * g;
        }
        const scale = sqrtOneMinusH2 / Math.sqrt(Math.max(sq, 1e-300));
        const n0 = p.h + (p.noise > 0 ? p.noise * normal() : 0);
        let norm2 = n0 * n0;
        for (let j = 0; j < p.dim - 1; j++) {
          const o = dir[j] * scale + (p.noise > 0 ? p.noise * normal() : 0);
          norm2 += o * o;
        }
        let s = n0 / Math.sqrt(Math.max(norm2, 1e-300));
        if (s < 0.05) s = 0.05;
        if (s > 1) s = 1;
        sArr[idx] = s;
        pseudo[idx] = rng() < p.pseudo ? 1 : 0;
        idx++;
      }
    }
    return { sArr, pseudo, total };
  }

  function v1Q(s) { return Math.min(Math.max(1 - s, 0), 1.5); }
  function v1BruteValues(N, s, p) {
    const q = v1Q(s);
    const exp = Math.min(p.H0 * N * q, 60);
    const pow = Math.pow(2, exp);
    return {
      steps: p.c0 + p.c1 * N + N * N * pow,
      calls: Math.max(1, Math.ceil(pow))
    };
  }
  function v1VerifierSteps(N, s, p) {
    const q = v1Q(s);
    return p.c0 + p.c1 * N + N * N * (1 + p.kappa * q) + p.k * p.checkCost;
  }
  function wilsonInterval(successes, n, z = 1.96) {
    if (!n || n <= 0) return null;
    const phat = successes / n;
    const z2 = z * z;
    const den = 1 + z2 / n;
    const center = (phat + z2 / (2 * n)) / den;
    const half = z * Math.sqrt(phat * (1 - phat) / n + z2 / (4 * n * n)) / den;
    return [Math.max(0, center - half), Math.min(1, center + half)];
  }
  function zeroUpper95OneSided(n) {
    // Exact binomial upper bound when zero events were observed in n trials.
    // 1 - alpha^(1/n) with alpha=.05 (one-sided 95%).
    return n > 0 ? 1 - Math.pow(0.05, 1 / n) : null;
  }

  function runV1Method(sArr, pseudoArr, p, method) {
    const total = sArr.length;
    const secondsStats = [];
    const completedSeconds = [];
    const stepsArr = [];
    const callsArr = [];
    const rngC = makeRng((p.seed + 1003) >>> 0);
    const pAcceptTrue = Math.pow(p.pTrue, p.k);
    const pAcceptPseudo = Math.pow(p.pPseudo, p.k);
    let attempts = 0, accepted = 0, falseAccept = 0, timeouts = 0;
    let invalidAttempts = 0, validAttempts = 0, falseReject = 0;
    let totalSeconds = 0, totalSteps = 0;
    let stop = null;

    for (let idx = 0; idx < total; idx++) {
      const s = sArr[idx];
      const isPseudo = pseudoArr[idx] === 1;
      let steps, calls, acceptOutcome;
      if (method === 'brute_force') {
        const v = v1BruteValues(p.N, s, p);
        steps = v.steps; calls = v.calls;
        acceptOutcome = !isPseudo;
      } else {
        steps = v1VerifierSteps(p.N, s, p);
        calls = 1 + p.k;
        acceptOutcome = rngC() < (isPseudo ? pAcceptPseudo : pAcceptTrue);
      }
      const seconds = steps / p.stepsPerSec;
      const isTimeout = seconds > p.timeout;
      const isAccepted = (!isTimeout) && acceptOutcome;
      const isFalse = isAccepted && isPseudo;
      const statSeconds = Math.min(seconds, p.timeout);
      attempts++;
      secondsStats.push(statSeconds);
      stepsArr.push(steps);
      callsArr.push(calls);
      totalSeconds += statSeconds;
      totalSteps += steps;
      if (isTimeout) timeouts++; else completedSeconds.push(statSeconds);
      if (isPseudo) invalidAttempts++; else validAttempts++;
      if (isAccepted) accepted++;
      if (isFalse) falseAccept++;
      if (isPseudo) { /* counted above */ }
      if ((!isPseudo) && (!isTimeout) && !isAccepted) falseReject++;
      if (isTimeout) { stop = 'single_timeout_gt_60s'; break; }
      if (attempts >= 200 && attempts % 20 === 0 && falseAccept / attempts > 0.05) {
        stop = 'false_accept_rate_gt_5pct'; break;
      }
    }
    if (!stop && attempts >= 200 && falseAccept / attempts > 0.05) {
      stop = 'false_accept_rate_gt_5pct';
    }
    const far = attempts ? falseAccept / attempts : 0;
    const cfar = accepted ? falseAccept / accepted : 0;
    const farInvalid = invalidAttempts ? falseAccept / invalidAttempts : 0;
    const falseRejectRate = validAttempts ? falseReject / validAttempts : 0;
    return {
      attempted: attempts,
      completed: attempts - timeouts,
      timeouts,
      timeout_rate: attempts ? timeouts / attempts : 0,
      accepted,
      true_accepts: accepted - falseAccept,
      false_accepts: falseAccept,
      valid_attempts: validAttempts,
      invalid_attempts: invalidAttempts,
      false_accept_rate: far,
      conditional_false_accept_rate: cfar,
      false_accept_rate_among_invalid: farInvalid,
      false_reject_rate: falseRejectRate,
      false_rejects: falseReject,
      false_accept_rate_wilson_95: wilsonInterval(falseAccept, attempts),
      conditional_false_accept_rate_wilson_95: wilsonInterval(falseAccept, accepted),
      false_accept_rate_among_invalid_wilson_95: wilsonInterval(falseAccept, invalidAttempts),
      false_reject_rate_wilson_95: wilsonInterval(falseReject, validAttempts),
      seconds_median: median(secondsStats),
      seconds_mean: avg(secondsStats),
      seconds_p95: quantile(secondsStats, 0.95),
      time_average_seconds: avg(secondsStats),
      seconds_median_completed: median(completedSeconds),
      seconds_mean_completed: avg(completedSeconds),
      calls_median: median(callsArr),
      calls_mean: avg(callsArr),
      total_seconds: totalSeconds,
      total_steps: totalSteps,
      stop_reason: stop
    };
  }

  function simulateV1(p) {
    const t0 = performance.now();
    const { sArr, pseudo } = generateV1Nodes(p);
    const brute = runV1Method(sArr, pseudo, p, 'brute_force');
    const verifier = runV1Method(sArr, pseudo, p, 'verifier_challenge');
    const result = {
      kind: 'v1_live_model', generatedAt: new Date().toISOString(), inputs: p,
      inOriginalGrid: isOriginalV1Grid(p),
      result: { brute_force: brute, verifier_challenge: verifier },
      analytic: computeV1Analytic(p),
      local_compute_ms: performance.now() - t0
    };
    v1State.last = result;
    return result;
  }

  function statusFor(reason) {
    if (!reason) return { label: '完成', cls: 'status-ok' };
    if (reason === 'single_timeout_gt_60s') return { label: '超时停止', cls: 'status-danger' };
    if (reason === 'false_accept_rate_gt_5pct') return { label: '误接受率停止', cls: 'status-danger' };
    return { label: String(reason), cls: 'status-muted' };
  }
  function labMetric(label, value, warn) {
    return `<div class="metric${warn ? ' warn-metric' : ''}"><span class="metric-label">${label}</span><span class="metric-value">${value}</span></div>`;
  }

  function v1Card(method, m, p) {
    const st = statusFor(m.stop_reason);
    const isBrute = method === 'brute_force';
    const ciText = (ci) => ci ? `${pct(ci[0], 3)}–${pct(ci[1], 3)}` : '—';
    const ciBits = [
      `主口径 FAR ${ciText(m.false_accept_rate_wilson_95)}`,
      `条件 FAR ${ciText(m.conditional_false_accept_rate_wilson_95)}`,
      `真同构未接受率（非超时）${ciText(m.false_reject_rate_wilson_95)}`
    ];
    if ((m.invalid_attempts || 0) > 0) ciBits.push(`负例内部 ${ciText(m.false_accept_rate_among_invalid_wilson_95)}`);
    const extra = (m.invalid_attempts > 0)
      ? labMetric('负例内部接受率（诊断）', pct(m.false_accept_rate_among_invalid, 2), true) : '';
    return `<article class="method-card${m.stop_reason ? ' is-stopped' : ''}">
      <div class="method-head">
        <div><span class="method-kicker">${isBrute ? 'BRUTE FORCE · 指数搜索' : 'CONSTRAINT + CHALLENGE · 多项式校验'}</span>
        <h4>${isBrute ? '暴力枚举' : '同构约束校验器 + 挑战检查'}</h4></div>
        <span class="status-badge ${st.cls}">${st.label}</span>
      </div>
      <p class="method-desc">${isBrute
        ? '同一节点流；模型按精确枚举假定：真实映射接受、伪同构拒绝。现场按当前输入重算。'
        : '1 次完整同构约束检查 + k 次独立挑战；真实 / 伪同构单次通过率用高级字段中的 p。'}</p>
      <div class="method-metrics">
        ${labMetric('中位验证时间', sec(m.seconds_median))}
        ${labMetric('时间平均', sec(m.time_average_seconds))}
        ${labMetric('调用次数 · 中位', fnum(m.calls_median))}
        ${labMetric('超时率', pct(m.timeout_rate, 2))}
        ${labMetric('误接受率（全部尝试）', pct(m.false_accept_rate, 4))}
        ${labMetric('条件误接受率', pct(m.conditional_false_accept_rate, 4))}
        ${labMetric('真同构未接受率（非超时）', pct(m.false_reject_rate, 2))}
        ${extra}
      </div>
      <p class="method-foot">已尝试 <b>${fnum(m.attempted)}</b> 次 · 接受 ${fnum(m.accepted)} · 误接受 ${fnum(m.false_accepts)} · 超时 ${fnum(m.timeouts)} · ${m.stop_reason ? '记录后停止' : '完成'}。<br><span class="ci-note">Wilson 95% CI：${ciBits.join('；')}。</span><br><span class="fine-print">“真同构未接受率（非超时）”= 真同构且未超时但未被接受 ÷ 真同构已尝试样本；超时另计在超时率。字段仍沿用 false_reject_rate 以兼容数据。</span></p>
    </article>`;
  }

  const V1_PHASE_NS = [16, 32, 64, 96, 128, 192, 256, 512];
  const V1_PHASE_HS = [0.50, 0.60, 0.70, 0.80, 0.85, 0.90, 0.95, 0.98, 0.99, 0.995, 0.999];
  function phaseTimeText(seconds) {
    if (seconds >= 10) return seconds.toFixed(1) + 's';
    if (seconds >= 1) return seconds.toFixed(2) + 's';
    const ms = seconds * 1000;
    return ms.toFixed(ms < 10 ? 2 : 1) + 'ms';
  }
  function renderV1PhaseMap(p) {
    const el = $('#v1PhaseMap');
    if (!el) return;
    let html = '<thead><tr><th scope="col">h ↓ / N →</th>' +
      V1_PHASE_NS.map((N) => `<th scope="col">${N}</th>`).join('') + '</tr></thead><tbody>';
    V1_PHASE_HS.forEach((h) => {
      html += `<tr><th scope="row">${h.toFixed(3)}</th>`;
      V1_PHASE_NS.forEach((N) => {
        const bs = v1BruteValues(N, h, p).steps / p.stepsPerSec;
        const vs = v1VerifierSteps(N, h, p) / p.stepsPerSec;
        let cls, text, kind;
        if (bs > p.timeout) { cls = 'phase-timeout'; text = 'T >' + p.timeout + 's'; kind = '暴力超时'; }
        else if (bs > vs) { cls = 'phase-verifier'; text = 'V ' + phaseTimeText(vs); kind = '校验器更省时'; }
        else { cls = 'phase-brute'; text = 'B ' + phaseTimeText(bs); kind = '暴力更省时'; }
        const current = N === p.N && Math.abs(h - p.h) < 1e-12 ? ' is-current' : '';
        html += `<td class="phase-cell ${cls}${current}" title="N=${N}, h=${h.toFixed(3)}；${kind}；暴力 ${sec(bs)}，校验器 ${sec(vs)}。模型推算，不是实测。">${text}</td>`;
      });
      html += '</tr>';
    });
    el.innerHTML = html + '</tbody>';
  }

  function renderV1Lab(run) {
    const m = run.result;
    const b = m.brute_force, v = m.verifier_challenge;
    $('#v1LabMethods').innerHTML = v1Card('brute_force', b, run.inputs) + v1Card('verifier_challenge', v, run.inputs);
    const tag = $('#v1LabTag');
    tag.textContent = run.inOriginalGrid ? '原始参数网格 · 现场推演' : '自定义参数 · 模型外推';
    tag.className = 'badge ' + (run.inOriginalGrid ? 'badge-lab-ok' : 'badge-lab-warn');
    const parts = [];
    if (b.stop_reason === 'single_timeout_gt_60s') parts.push(`暴力枚举在尝试 ${fnum(b.attempted)} 次后超时停止（中位显示为超时上限 ${sec(b.seconds_median)}）。`);
    else parts.push(`暴力枚举中位 ${sec(b.seconds_median)}，调用中位 ${fnum(b.calls_median)}。`);
    if (v.stop_reason === 'single_timeout_gt_60s') parts.push('校验器也触发超时停止。');
    else parts.push(`校验器中位 ${sec(v.seconds_median)}，调用中位 ${fnum(v.calls_median)}。`);
    if (!b.stop_reason && !v.stop_reason && v.seconds_median > 0) {
      parts.push(`时间比（暴力 / 校验器）≈ ${(b.seconds_median / v.seconds_median).toFixed(2)}×。`);
    }
    parts.push(`挑战检查导致真同构未接受的理论值（仅挑战失败，不含超时）1−p_true^k=${pct(1 - Math.pow(run.inputs.pTrue, run.inputs.k), 2)}；本次观察为 ${pct(v.false_reject_rate, 2)}（随机抽样有波动）。`);
    parts.push(run.inOriginalGrid ? '输入落在原始 64 组网格的同一离散化点；随机流仍为本次独立抽取。' : '注意：该组输入超出原 64 组实验网格，这是模型外推，不是已跑过的记录。');
    $('#v1LabSummary').textContent = parts.join(' ');
    const a = run.analytic, h = run.inputs.h;
    const cross = a.noiseless_cost_crossover_s;
    const timeoutS = a.noiseless_bruteforce_timeout_s;
    const crossNote = cross === null
      ? '当前常数与 k 下，s=h 洁净曲线无成本交叉'
      : (Math.abs(h - cross) < 5e-4 ? '当前 h 接近交叉点'
        : (h < cross ? '当前 h 低于交叉点：洁净下校验器更省时' : '当前 h 高于交叉点：洁净下暴力更省时'));
    let timeoutNote = '';
    if (timeoutS === null) {
      const tZero = v1BruteValues(run.inputs.N, 0, run.inputs).steps;
      timeoutNote = tZero <= run.inputs.timeout * run.inputs.stepsPerSec
        ? '洁净下 s=0 时也未达超时线' : '洁净下 s=1 时已超过超时线';
    } else {
      timeoutNote = h < timeoutS
        ? '当前 h 低于超时阈值：洁净下暴力会超时' : '当前 h 高于超时阈值：洁净下暴力不超时';
    }
    const kMin = a.min_k_for_negative_pass_le_5pct;
    $('#v1LabDiagnostics').innerHTML =
      `<div class="lab-kpi diag-kpi"><span>洁净成本交叉 h*（s=h）</span><strong>${cross === null ? '无交点' : cross.toFixed(4)}</strong><small>${crossNote}</small></div>` +
      `<div class="lab-kpi diag-kpi"><span>洁净暴力超时阈值 h_to（s=h）</span><strong>${timeoutS === null ? '无交点' : timeoutS.toFixed(4)}</strong><small>${timeoutNote}；噪声下以现场 s 分布为准</small></div>` +
      `<div class="lab-kpi diag-kpi"><span>理论负例通过率 p_pseudo^k</span><strong>${pct(a.theory_pseudo_pass_rate, 2)}</strong><small>当前 k=${run.inputs.k} 的独立挑战解析期望</small></div>` +
      `<div class="lab-kpi diag-kpi"><span>负例口径 ≤5% 所需最小 k</span><strong>${kMin === null ? '≥65（超出范围）' : 'k ≥ ' + kMin}</strong><small>2026-12-24新版已把“伪同构内部通过率”设为5%停止门（至少20个伪同构尝试）；当前 k=${run.inputs.k}</small></div>`;
    renderV1PhaseMap(run.inputs);
    $('#v1LabCompute').textContent = `浏览器本次现场计算 ${run.local_compute_ms.toFixed(1)} ms（仅为计算耗时，不是模型验证时间）。输入 N=${run.inputs.N} · h=${run.inputs.h} · noise=${run.inputs.noise} · pseudo=${run.inputs.pseudo} · R=${run.inputs.replicas} · k=${run.inputs.k}。`;
    $('#v1LabDownload').disabled = false;
  }

  function runV1FromForm() {
    const form = $('#v1LabForm');
    if (!form.checkValidity()) {
      $('#v1LabError').textContent = '请检查字段范围：所有输入都必须为有效数值且在允许范围内。';
      form.reportValidity();
      return;
    }
    const p = readV1Form();
    const err = validateV1(p);
    $('#v1LabError').textContent = err || '';
    if (err) return;
    const btn = $('#v1LabRun');
    btn.disabled = true;
    $('#v1LabTag').textContent = '计算中…';
    $('#v1LabTag').className = 'badge';
    setTimeout(() => {
      try {
        const run = simulateV1(p);
        renderV1Lab(run);
      } catch (e) {
        $('#v1LabError').textContent = '本地计算失败：' + e.message;
        $('#v1LabTag').textContent = '计算失败';
      } finally {
        btn.disabled = false;
      }
    }, 20);
  }

  if (v1Form) {
    v1Form.addEventListener('submit', (e) => { e.preventDefault(); runV1FromForm(); });
    $('#v1LabReset').addEventListener('click', () => {
      setV1Fields(v1Defaults);
      $('#v1LabError').textContent = '';
      runV1FromForm();
    });
    $$('[data-v1-preset]').forEach((btn) => btn.addEventListener('click', () => {
      const p = Object.assign({}, v1Defaults, V1_MAIN[btn.dataset.v1Preset] || {});
      setV1Fields(p);
      $('#v1LabError').textContent = '';
      runV1FromForm();
    }));
    $('#v1LabDownload').addEventListener('click', () => {
      if (!v1State.last) return;
      downloadJson('v1_live_model_result.json', v1State.last);
    });
  }

  /* ------------------------------------------------------------------ */
  /* V2 lightweight browser re-simulation                               */
  /* ------------------------------------------------------------------ */
  const V2_PRESETS = {
    clean: { heavy: false, sigma: 0, m: 1, k: 4, adv: 0, tailAlpha: 2.5, etaA: 0.55, etaB: 2.5, threshold: 0.85, nMin: 64, nMax: 192, budget: 2000000, obsCost: 256, checkCost: 128, pTrue: 0.998, pAdv: 0.8, pRandom: 0.5 },
    tail_adv: { heavy: true, sigma: 0, m: 1, k: 4, adv: 0.05, tailAlpha: 2.5, etaA: 0.55, etaB: 2.5, threshold: 0.85, nMin: 64, nMax: 192, budget: 2000000, obsCost: 256, checkCost: 128, pTrue: 0.998, pAdv: 0.8, pRandom: 0.5 },
    naive: { heavy: true, sigma: 0.05, m: 1, k: 4, adv: 0.05, tailAlpha: 2.5, etaA: 0.55, etaB: 2.5, threshold: 0.85, nMin: 64, nMax: 192, budget: 2000000, obsCost: 256, checkCost: 128, pTrue: 0.998, pAdv: 0.8, pRandom: 0.5 },
    avg_only: { heavy: true, sigma: 0.05, m: 8, k: 4, adv: 0.05, tailAlpha: 2.5, etaA: 0.55, etaB: 2.5, threshold: 0.85, nMin: 64, nMax: 192, budget: 2000000, obsCost: 256, checkCost: 128, pTrue: 0.998, pAdv: 0.8, pRandom: 0.5 },
    robust: { heavy: true, sigma: 0.05, m: 8, k: 12, adv: 0.05, tailAlpha: 2.5, etaA: 0.55, etaB: 2.5, threshold: 0.85, nMin: 64, nMax: 192, budget: 2000000, obsCost: 256, checkCost: 128, pTrue: 0.998, pAdv: 0.8, pRandom: 0.5 }
  };
  // All five presets use the archived group-B sample size and seed; only the
  // contamination fields differ between them.
  Object.values(V2_PRESETS).forEach((p) => { p.groupB = 1200; p.seed = 20261211; });
  const V2_FIELD_MAP = {
    sigma: 'v2Sigma', m: 'v2M', k: 'v2K', adv: 'v2Adv', groupB: 'v2GroupB', seed: 'v2Seed',
    tailAlpha: 'v2TailAlpha', etaA: 'v2EtaA', etaB: 'v2EtaB', threshold: 'v2Threshold',
    nMin: 'v2NMin', nMax: 'v2NMax', budget: 'v2Budget', obsCost: 'v2ObsCost', checkCost: 'v2CheckCost',
    pTrue: 'v2PTrue', pAdv: 'v2PAdv', pRandom: 'v2PRandom'
  };
  const v2Form = $('#v2LabForm');
  const v2State = { last: null, busy: false, replicates: null };

  function setV2Fields(p) {
    Object.keys(V2_FIELD_MAP).forEach((k) => {
      const el = v2Form.elements.namedItem(V2_FIELD_MAP[k]);
      if (el && p[k] !== undefined) el.value = String(p[k]);
    });
    if (p.heavy !== undefined) {
      const h = v2Form.elements.namedItem('v2Heavy');
      if (h) h.checked = !!p.heavy;
    }
  }
  function readV2Form() {
    const get = (id) => Number(v2Form.elements.namedItem(id).value);
    const heavyTail = v2Form.elements.namedItem('v2Heavy').checked;
    // Source fidelity: the original script uses base CFG.eta_low/high
    // (0.12–0.65) in the non-heavy branch, and the beta-tail spec range
    // (0.08–1.20) only in the heavy-tailed branch.
    const etaLow = heavyTail ? 0.08 : 0.12;
    const etaHigh = heavyTail ? 1.20 : 0.65;
    return {
      seed: get('v2Seed'), nAgents: 1000, dim: 96, nArchetypes: 40,
      heavyTail,
      tailAlpha: get('v2TailAlpha'), etaLow, etaHigh,
      etaBetaA: get('v2EtaA'), etaBetaB: get('v2EtaB'),
      advFraction: get('v2Adv'), advSimilarity: 0.9,
      lshTables: 128, lshBandBits: 20, nGroupB: get('v2GroupB'),
      nMin: get('v2NMin'), nMax: get('v2NMax'), entropyBits: 0.35,
      budget: get('v2Budget'), fixedCost: 32, perConstraintCost: 4, polyPenalty: 0.25,
      threshold: get('v2Threshold'), jitterSigma: get('v2Sigma'), m: get('v2M'), k: get('v2K'),
      pGenuine: get('v2PTrue'), pAdversarial: get('v2PAdv'), pRandom: get('v2PRandom'),
      observationCost: get('v2ObsCost'), checkCost: get('v2CheckCost')
    };
  }
  function validateV2(p) {
    if (!Number.isInteger(p.seed) || p.seed < 1 || p.seed > 4294967295) return '随机种子需为 1–4,294,967,295 的整数。';
    const ints = ['nGroupB', 'm', 'k', 'nMin', 'nMax'];
    for (const key of ints) if (!Number.isInteger(p[key])) return '请检查整数输入：m、k、组 B 样本数、任务规模上下限。';
    if (p.nGroupB < 100 || p.nGroupB > 1500) return '组 B 样本对数需在 100–1500。';
    if (p.m < 1 || p.m > 64) return 'm 需在 1–64。';
    if (p.k < 1 || p.k > 32) return 'k 需在 1–32。';
    if (!(p.jitterSigma >= 0 && p.jitterSigma <= 0.3)) return '抖动 σ 需在 0–0.3。';
    if (!(p.advFraction >= 0 && p.advFraction <= 0.3)) return '伪同构比例需在 0–0.3。';
    if (!(p.threshold > 0.5 && p.threshold < 1)) return '组 B 阈值需在 0.5–0.99。';
    if (!(p.nMin >= 8 && p.nMax <= 512 && p.nMin <= p.nMax)) return '任务规模需满足 8 ≤ 下限 ≤ 上限 ≤ 512。';
    if (!(p.budget >= 1000 && p.budget <= 1e9)) return '超时预算需在 1,000–1,000,000,000 步。';
    if (!(p.tailAlpha > 1 && p.tailAlpha <= 10)) return 'Pareto α 需在 1.1–10。';
    if (!(p.etaBetaA > 0 && p.etaBetaB > 0)) return 'Beta 参数需大于 0。';
    if (!(p.pGenuine > 0 && p.pGenuine <= 1 && p.pAdversarial > 0 && p.pAdversarial <= 1 && p.pRandom > 0 && p.pRandom <= 1)) return '通过率概率需在 0–1。';
    if (!(p.observationCost >= 0 && p.checkCost >= 0)) return '成本常数需非负。';
    return null;
  }

  function normVec(a) {
    let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i];
    const inv = 1 / Math.sqrt(Math.max(s, 1e-24));
    for (let i = 0; i < a.length; i++) a[i] *= inv;
    return a;
  }
  function sampleWithoutReplacement(arr, count, rng) {
    const a = Array.from(arr);
    const n = a.length, take = Math.min(count, n);
    for (let q = 0; q < take; q++) {
      const j = q + Math.floor(rng() * (n - q));
      const t = a[q]; a[q] = a[j]; a[j] = t;
    }
    return a.slice(0, take);
  }

  function buildV2Population(cfg) {
    const n = cfg.nAgents, d = cfg.dim, k = cfg.nArchetypes;
    const rng = makeRng(cfg.seed);
    const normal = makeNormal(rng);
    const centroids = Array.from({ length: k }, () => normVec(Float64Array.from({ length: d }, () => normal())));
    const weights = new Float64Array(k);
    for (let i = 0; i < k; i++) {
      weights[i] = cfg.heavyTail ? Math.pow(1 - rng(), -1 / cfg.tailAlpha) : 1;
    }
    let totalW = 0; for (let i = 0; i < k; i++) totalW += weights[i];
    const cum = new Float64Array(k); let acc = 0;
    for (let i = 0; i < k; i++) { acc += weights[i]; cum[i] = acc / totalW; }
    const chooseFamily = () => {
      const u = rng(); let lo = 0, hi = k - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < u) lo = mid + 1; else hi = mid; }
      return lo;
    };
    const family = new Int16Array(n);
    const etas = new Float64Array(n);
    const features = new Array(n);
    for (let i = 0; i < n; i++) {
      family[i] = chooseFamily();
      const eta = cfg.heavyTail
        ? cfg.etaLow + (cfg.etaHigh - cfg.etaLow) * sampleBeta(cfg.etaBetaA, cfg.etaBetaB, rng, normal)
        : cfg.etaLow + (cfg.etaHigh - cfg.etaLow) * rng();
      etas[i] = eta;
      const a = new Float64Array(d); const c = centroids[family[i]];
      for (let j = 0; j < d; j++) {
        let v = c[j] + (eta / Math.sqrt(d)) * normal();
        if (v > 1) v = 1; else if (v < -1) v = -1;
        a[j] = v;
      }
      features[i] = normVec(a);
    }
    const adversarial = new Uint8Array(n);
    const nAdv = Math.round(cfg.advFraction * n);
    const allIdx = Uint32Array.from({ length: n }, (_, i) => i);
    for (let q = 0; q < nAdv; q++) {
      const j = q + Math.floor(rng() * (n - q));
      const tmp = allIdx[j]; allIdx[j] = allIdx[q]; allIdx[q] = tmp;
    }
    const delta = Math.sqrt(Math.max(1 / (cfg.advSimilarity * cfg.advSimilarity) - 1, 0));
    for (let q = 0; q < nAdv; q++) {
      const a = allIdx[q];
      const target = family[Math.floor(rng() * n)];
      const c = centroids[target];
      const v = new Float64Array(d); let dot = 0;
      for (let j = 0; j < d; j++) { v[j] = normal(); dot += v[j] * c[j]; }
      for (let j = 0; j < d; j++) v[j] -= dot * c[j];
      normVec(v);
      const f = new Float64Array(d);
      for (let j = 0; j < d; j++) {
        let z = c[j] + delta * v[j];
        if (z > 1) z = 1; else if (z < -1) z = -1;
        f[j] = z;
      }
      features[a] = normVec(f);
      family[a] = (target + 1 + Math.floor(rng() * (k - 1))) % k;
      adversarial[a] = 1;
    }
    // Keep the pairwise-matrix precision at float64 to match the source
    // NumPy implementation; float32 rounding near the 0.85 threshold can
    // change which pairs enter group B.
    const sim = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      sim[i * n + i] = 1;
      const fi = features[i];
      for (let j = i + 1; j < n; j++) {
        const fj = features[j]; let dot = 0;
        for (let t = 0; t < d; t++) dot += fi[t] * fj[t];
        sim[i * n + j] = dot; sim[j * n + i] = dot;
      }
    }
    return { features, family, adversarial, sim, rng, eta: etas };
  }

  function simulateV2(cfg) {
    const t0 = performance.now();
    const pop = buildV2Population(cfg);
    const n = cfg.nAgents, d = cfg.dim, sim = pop.sim;
    const high = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (sim[i * n + j] >= cfg.threshold) high.push(i * n + j);
      }
    }
    let chosen = [];
    if (high.length >= cfg.nGroupB) {
      chosen = sampleWithoutReplacement(high, cfg.nGroupB, makeRng(cfg.seed + 1));
    } else {
      // Same fallback idea as the source: if fewer high pairs exist, use all
      // available high pairs. The summary reports the actual n.
      chosen = high;
    }
    const rngE = makeRng((cfg.seed + 100) >>> 0);
    const normalE = makeNormal(rngE);
    const p = chosen.length;
    const costs = new Float64Array(p);
    let sumCost = 0, sumSClean = 0, sumSObs = 0;
    let timeouts = 0, fa = 0, acc = 0, correct = 0, candidates = 0, falseRej = 0;
    const sigmaEff = cfg.jitterSigma / Math.sqrt(Math.max(1, cfg.m));
    const overhead = cfg.m * cfg.observationCost + cfg.k * cfg.checkCost;
    const boundaryUpper = cfg.threshold + 0.05;
    const newStratum = (id, lower, upper) => ({ id, lower, upper, n: 0, same: 0, invalid: 0, candidates: 0,
      accepted: 0, correct: 0, falseAccepted: 0, falseRejectedCandidate: 0, timeouts: 0, sumCost: 0 });
    const strata = [newStratum('boundary', cfg.threshold, boundaryUpper), newStratum('high_margin', boundaryUpper, 1)];
    const obsA = new Float64Array(d), obsB = new Float64Array(d);
    for (let q = 0; q < p; q++) {
      const pair = chosen[q];
      const i = Math.floor(pair / n), j = pair - i * n;
      const cleanS = sim[pair];
      sumSClean += cleanS;
      let so = cleanS;
      if (cfg.jitterSigma > 0) {
        const fi = pop.features[i], fj = pop.features[j];
        let ni = 0, nj = 0, dot = 0;
        for (let z = 0; z < d; z++) {
          obsA[z] = fi[z] + sigmaEff * normalE();
          obsB[z] = fj[z] + sigmaEff * normalE();
          ni += obsA[z] * obsA[z]; nj += obsB[z] * obsB[z];
        }
        for (let z = 0; z < d; z++) dot += obsA[z] * obsB[z];
        so = dot / Math.sqrt(Math.max(ni * nj, 1e-300));
      }
      sumSObs += so;
      const sClip = Math.max(-1, Math.min(1, so));
      const pBit = Math.max(0, Math.min(1, 1 - Math.acos(sClip) / Math.PI));
      const pHit = 1 - Math.pow(1 - Math.pow(pBit, cfg.lshBandBits), cfg.lshTables);
      const candidate = rngE() < pHit;
      const same = pop.family[i] === pop.family[j];
      const st = cleanS < boundaryUpper ? strata[0] : strata[1];
      st.n++;
      if (same) st.same++; else st.invalid++;
      const advPair = (pop.adversarial[i] || pop.adversarial[j]) && !same;
      const pPass = same ? cfg.pGenuine : (advPair ? cfg.pAdversarial : cfg.pRandom);
      const accepted = candidate && rngE() < Math.pow(pPass, cfg.k);
      const good = accepted && same;
      const bad = accepted && !same;
      const fr = candidate && same && !accepted;
      const nTask = cfg.nMin + Math.floor(rngE() * (cfg.nMax - cfg.nMin + 1));
      const qval = Math.max(0, Math.min(1.5, 1 - so));
      let cost;
      let timeoutHere = false;
      if (accepted) {
        cost = cfg.fixedCost + cfg.perConstraintCost * nTask +
          nTask * nTask * (1 + cfg.polyPenalty * qval) + overhead;
      } else {
        const tSearch = cfg.fixedCost + cfg.perConstraintCost * nTask +
          nTask * nTask * Math.pow(2, Math.min(cfg.entropyBits * nTask * qval, 60)) + overhead;
        cost = Math.min(tSearch, cfg.budget);
        timeoutHere = tSearch >= cfg.budget;
      }
      costs[q] = cost; sumCost += cost;
      if (candidate) candidates++;
      if (accepted) acc++;
      if (good) correct++;
      if (bad) fa++;
      if (fr) falseRej++;
      if (timeoutHere) timeouts++;
      if (candidate) st.candidates++;
      if (accepted) st.accepted++;
      if (good) st.correct++;
      if (bad) st.falseAccepted++;
      if (fr) st.falseRejectedCandidate++;
      if (timeoutHere) st.timeouts++;
      st.sumCost += cost;
    }
    const sortedCosts = Array.from(costs).sort((a, b) => a - b);
    const meanCost = p ? sumCost / p : null;
    const med = sortedCosts.length
      ? (sortedCosts.length % 2 ? sortedCosts[(sortedCosts.length - 1) / 2] : (sortedCosts[sortedCosts.length / 2 - 1] + sortedCosts[sortedCosts.length / 2]) / 2)
      : null;
    const stratumOut = (s) => {
      const out = {
        id: s.id, lower: s.lower, upper: s.upper, n: s.n, same_count: s.same, invalid_count: s.invalid,
        candidates: s.candidates, accepted: s.accepted, correct: s.correct, false_accepts: s.falseAccepted,
        false_reject_candidates: s.falseRejectedCandidate, timeouts: s.timeouts,
        candidate_rate: s.n ? s.candidates / s.n : null,
        same_accept_rate: s.same ? s.correct / s.same : null,
        same_not_accepted_rate: s.same ? (s.same - s.correct) / s.same : null,
        false_accept_rate_among_invalid: s.invalid ? s.falseAccepted / s.invalid : null,
        false_accept_rate_overall: s.n ? s.falseAccepted / s.n : null,
        timeout_rate: s.n ? s.timeouts / s.n : null,
        mean_cost: s.n ? s.sumCost / s.n : null
      };
      out.false_accept_rate_among_invalid_upper95_one_sided = (s.invalid > 0 && s.falseAccepted === 0)
        ? zeroUpper95OneSided(s.invalid) : null;
      out.false_accept_rate_overall_upper95_one_sided = (s.n > 0 && s.falseAccepted === 0)
        ? zeroUpper95OneSided(s.n) : null;
      return out;
    };
    const totalStratum = { id: 'overall', lower: cfg.threshold, upper: null, n: p,
      same: strata[0].same + strata[1].same, invalid: strata[0].invalid + strata[1].invalid,
      candidates, accepted: acc, correct, falseAccepted: fa, falseRejectedCandidate: falseRej,
      timeouts, sumCost };
    const strataGroups = [stratumOut(strata[0]), stratumOut(strata[1]), stratumOut(totalStratum)];
    const famCounts = new Uint32Array(cfg.nArchetypes);
    for (let i = 0; i < n; i++) famCounts[pop.family[i]]++;
    let maxFamilyShare = 0, familyHhi = 0;
    for (let i = 0; i < cfg.nArchetypes; i++) {
      const share = famCounts[i] / n;
      maxFamilyShare = Math.max(maxFamilyShare, share);
      familyHhi += share * share;
    }
    let meanEta = 0, etaSq = 0;
    const etaArr = pop.eta;
    for (let i = 0; i < n; i++) { meanEta += etaArr[i]; etaSq += etaArr[i] * etaArr[i]; }
    meanEta /= n;
    const etaSd = Math.sqrt(Math.max(0, etaSq / n - meanEta * meanEta));
    const zeroUpper = {
      false_accept_rate: (p > 0 && fa === 0) ? zeroUpper95OneSided(p) : null,
      conditional_false_accept_rate: (acc > 0 && fa === 0) ? zeroUpper95OneSided(acc) : null,
      false_reject_rate: (p > 0 && falseRej === 0) ? zeroUpper95OneSided(p) : null
    };
    return {
      kind: 'v2_browser_resimulation', generatedAt: new Date().toISOString(),
      inputs: cfg, n: p, high_pair_count: high.length,
      mean_cost: meanCost, median_cost: med, p99_cost: quantile(costs, 0.99),
      candidate_rate: p ? candidates / p : 0,
      accept_rate: p ? acc / p : 0,
      correct_accept_rate: p ? correct / p : 0,
      timeout_rate: p ? timeouts / p : 0,
      false_accept_rate: p ? fa / p : 0,
      false_accept_conditional: acc ? fa / acc : 0,
      false_reject_rate: p ? falseRej / p : 0,
      invalid_count: totalStratum.invalid,
      false_accept_rate_among_invalid: totalStratum.invalid ? fa / totalStratum.invalid : null,
      zero_upper95_one_sided: zeroUpper,
      precision: acc ? correct / acc : 0,
      cost_per_correct: correct ? sumCost / correct : null,
      mean_s_clean: p ? sumSClean / p : 0, mean_s_obs: p ? sumSObs / p : 0,
      population_diagnostics: { mean_eta: meanEta, eta_sd: etaSd, max_family_share: maxFamilyShare, family_hhi: familyHhi, n_adversarial: pop.adversarial.reduce((a, b) => a + b, 0) },
      strata: { boundary_upper: boundaryUpper, bands: [cfg.threshold, boundaryUpper], groups: strataGroups,
        note: 'Synthetic clean-similarity margin strata at the threshold boundary; not demographic or job-seniority labels.' },
      local_compute_ms: performance.now() - t0
    };
  }

  function v2Archive() {
    const name = $('#v2Preset') ? $('#v2Preset').value : 'custom';
    const row = D.v2.scenarios.find((s) => s.scenario === name);
    return (name !== 'custom' && row) ? row : null;
  }
  function fmtCompareRow(label, archive, live, formatter) {
    return `<div class="compare-row"><span>${label}</span><strong>${archive === null || archive === undefined ? '—' : formatter(archive)}</strong><strong>${live === null || live === undefined ? '—' : formatter(live)}</strong></div>`;
  }
  function rateWithZeroUpper(rate, upper, digits = 2) {
    if (rate === 0 && upper !== null && upper !== undefined) return `0% (≤${pct(upper, digits)}*)`;
    return pct(rate, digits);
  }
  function renderV2Strata(r) {
    const el = $('#v2StrataTable');
    if (!el) return;
    const groups = r.strata && r.strata.groups;
    if (!groups) { el.innerHTML = ''; $('#v2StrataSummary').textContent = '本次结果没有分层数据。'; return; }
    const labels = { boundary: '边界低余量', high_margin: '高余量', overall: '整组（对照）' };
    const order = ['boundary', 'high_margin', 'overall'];
    const head = '<thead><tr><th>分层（s_clean）</th><th>n</th><th>候选率</th><th>同构对接受率</th><th>同构对未接受率</th><th>非同类误接受率</th><th>超时率</th><th>平均成本（步）</th></tr></thead>';
    const body = order.map((id) => {
      const g = groups.find((x) => x.id === id);
      if (!g) return '';
      const note = `同构对 ${fnum(g.same_count)} / 异类 ${fnum(g.invalid_count)} / 候选 ${fnum(g.candidates)}`;
      return `<tr class="strata-${id}" title="${note}"><td><b>${labels[id]}</b></td><td>${fnum(g.n)}</td><td>${pct(g.candidate_rate, 1)}</td><td>${pct(g.same_accept_rate, 2)}</td><td><b>${pct(g.same_not_accepted_rate, 2)}</b></td><td>${rateWithZeroUpper(g.false_accept_rate_among_invalid, g.false_accept_rate_among_invalid_upper95_one_sided, 2)}</td><td>${pct(g.timeout_rate, 1)}</td><td>${g.mean_cost === null ? '—' : fnum(Math.round(g.mean_cost))}</td></tr>`;
    }).join('');
    el.innerHTML = head + '<tbody>' + body + '</tbody>';
    const b = groups.find((x) => x.id === 'boundary'), h = groups.find((x) => x.id === 'high_margin');
    const rateDisplay = (g, key) => g ? rateWithZeroUpper(g[key], g[key + '_upper95_one_sided'], 2) : '—';
    $('#v2StrataSummary').textContent = `θ=${r.inputs.threshold}，边界窗 [${r.strata.bands[0]}, ${r.strata.bands[1]})。边界低余量组 n=${fnum(b ? b.n : null)}（同构对 ${fnum(b ? b.same_count : null)}）：同构对未接受率 ${pct(b ? b.same_not_accepted_rate : null, 2)}、非同类误接受率 ${rateDisplay(b, 'false_accept_rate_among_invalid')}；高余量组 n=${fnum(h ? h.n : null)}（同构对 ${fnum(h ? h.same_count : null)}）：同构对未接受率 ${pct(h ? h.same_not_accepted_rate : null, 2)}、非同类误接受率 ${rateDisplay(h, 'false_accept_rate_among_invalid')}。带 * 的 0% 上限是精确二项 95% 单侧上限。`;
  }
  function renderV2Lab(run) {
    const r = run;
    const archive = (function () {
      const name = $('#v2Preset').value;
      return D.v2.scenarios.find((s) => s.scenario === name) || null;
    })();
    const zero = r.zero_upper95_one_sided || {};
    const compareWrap = $('#v2LabCompareWrap');
    if (archive) {
      compareWrap.hidden = false;
      $('#v2LabPresetName').textContent = archive.scenario;
      $('#v2LabCompare').innerHTML =
        `<div class="compare-row compare-head"><span>指标</span><strong>已存档</strong><strong>本次复算</strong></div>` +
        fmtCompareRow('超时率', archive.timeout_rate, r.timeout_rate, (v) => pct(v, 2)) +
        fmtCompareRow('错误接受率', rateWithZeroUpper(archive.false_accept_rate, archive.false_accept_rate === 0 ? zeroUpper95OneSided(archive.n) : null, 2), rateWithZeroUpper(r.false_accept_rate, zero.false_accept_rate, 2), (v) => v) +
        fmtCompareRow('条件误接受率', rateWithZeroUpper(archive.false_accept_conditional, archive.false_accept_conditional === 0 ? zeroUpper95OneSided(Math.round(archive.accept_rate * archive.n)) : null, 2), rateWithZeroUpper(r.false_accept_conditional, zero.conditional_false_accept_rate, 2), (v) => v) +
        fmtCompareRow('中位成本（步）', archive.median_cost, r.median_cost, (v) => fnum(Math.round(v))) +
        fmtCompareRow('平均成本（步）', archive.mean_cost, r.mean_cost, (v) => fnum(Math.round(v))) +
        fmtCompareRow('每次正确验证成本（步）', archive.cost_per_correct, r.cost_per_correct, (v) => fnum(Math.round(v))) +
        fmtCompareRow('LSH 候选率', archive.candidate_rate, r.candidate_rate, (v) => pct(v, 1));
      compareWrap.querySelectorAll('.compare-head').forEach((el) => el.setAttribute('aria-hidden', 'true'));
    } else {
      compareWrap.hidden = true;
    }
    const kpis = [
      ['超时率', pct(r.timeout_rate, 2)],
      ['错误接受率', rateWithZeroUpper(r.false_accept_rate, zero.false_accept_rate, 2)],
      ['条件误接受率', rateWithZeroUpper(r.false_accept_conditional, zero.conditional_false_accept_rate, 2)],
      ['中位成本（步）', fnum(Math.round(r.median_cost))],
      ['平均成本（步）', fnum(Math.round(r.mean_cost))],
      ['每次正确验证成本', fnum(r.cost_per_correct === null ? null : Math.round(r.cost_per_correct))],
      ['LSH 候选率', pct(r.candidate_rate, 1)],
      ['平均观测相似度', r.mean_s_obs.toFixed(4)]
    ];
    $('#v2LabKpis').innerHTML = kpis.map(([k, v]) => `<div class="lab-kpi"><span>${k}</span><strong>${v}</strong></div>`).join('');
    $('#v2LabTag').textContent = archive ? '轻量复算 · 独立随机流' : '自定义参数 · 轻量复算';
    $('#v2LabTag').className = 'badge ' + (archive ? 'badge-lab-ok' : 'badge-lab-warn');
    $('#v2LabSummary').textContent = `本次 n=${fnum(r.n)}（高相似候选对 ${fnum(r.high_pair_count)}）；超时率 ${pct(r.timeout_rate, 2)}，条件误接受率 ${rateWithZeroUpper(r.false_accept_conditional, zero.conditional_false_accept_rate, 2)}，每次正确验证成本 ${r.cost_per_correct === null ? '—' : fnum(Math.round(r.cost_per_correct)) + ' 步'}。` + (archive ? '存档值是种子 20261211 的单次实现；网页轻量复算不逐位相同，解析 LSH 还会压低种子间方差，见下方 1000-seed 诊断。' : '当前是自定义参数，没有存档对照；轻量复算用解析 LSH，不逐位相同。') + ' 标 * 的 0% 为精确二项 95% 单侧上限。';
    $('#v2LabCompute').textContent = `浏览器本次计算 ${r.local_compute_ms.toFixed(1)} ms（仅为计算耗时，不是验证时间或模型步数）。sigma=${r.inputs.jitterSigma}, m=${r.inputs.m}, k=${r.inputs.k}, adv=${r.inputs.advFraction}, heavyTail=${r.inputs.heavyTail}。`;
    renderV2Strata(r);
    $('#v2LabDownload').disabled = false;
  }

  const V2_REPEAT_METRICS = [
    ['timeout_rate', '超时率', (v) => pct(v, 2)],
    ['false_accept_rate', '误接受率（全部尝试）', (v) => pct(v, 2)],
    ['false_accept_conditional', '条件误接受率', (v) => pct(v, 2)],
    ['median_cost', '中位成本（步）', (v) => fnum(Math.round(v))],
    ['mean_cost', '平均成本（步）', (v) => fnum(Math.round(v))],
    ['cost_per_correct', '每次正确验证成本（步）', (v) => fnum(v === null ? null : Math.round(v))],
    ['candidate_rate', 'LSH 候选率', (v) => pct(v, 2)],
    ['mean_s_obs', '平均观测相似度', (v) => v === null || v === undefined ? '—' : Number(v).toFixed(4)]
  ];
  function v2ReplicateStats(values) {
    const xs = values.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
    const n = xs.length;
    if (!n) return { mean: null, sd: null, min: null, max: null };
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const variance = n > 1 ? xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1) : 0;
    return { mean, sd: Math.sqrt(variance), min: Math.min(...xs), max: Math.max(...xs) };
  }
  function clearV2Replicates() {
    v2State.replicates = null;
    if (!$('#v2RepeatSummary')) return;
    $('#v2RepeatSummary').textContent = '设置种子数 B（3–10）后点击；将用当前 V2 表单参数连续跑 B 个种子，展示均值、种子间 SD 与全距。';
    $('#v2RepeatError').textContent = '';
    $('#v2RepeatTable').innerHTML = '';
    $('#v2RepeatDownload').disabled = true;
  }
  async function runV2Replicates() {
    if (v2State.busy) return;
    const b = Number($('#v2RepeatB').value);
    if (!Number.isInteger(b) || b < 3 || b > 10) {
      $('#v2RepeatError').textContent = '种子数 B 需为 3–10 的整数。';
      return;
    }
    const cfg = readV2Form();
    const err = validateV2(cfg);
    if (err) { $('#v2RepeatError').textContent = err; return; }
    $('#v2RepeatError').textContent = '';
    v2State.busy = true;
    $('#v2LabRun').disabled = true;
    $('#v2RepeatRun').disabled = true;
    $('#v2RepeatSummary').textContent = `正在用种子 ${cfg.seed} 起的 ${b} 个连续种子复跑…`;
    await sleep(25);
    try {
      const runs = [], seeds = [];
      for (let i = 0; i < b; i++) {
        const seed = ((cfg.seed - 1 + i) % 4294967295) + 1;
        runs.push(simulateV2(Object.assign({}, cfg, { seed })));
        seeds.push(seed);
      }
      const summary = {};
      V2_REPEAT_METRICS.forEach(([key]) => { summary[key] = v2ReplicateStats(runs.map((r) => r[key])); });
      const rep = {
        kind: 'v2_multi_seed', generatedAt: new Date().toISOString(), B: b, seeds,
        note: 'Repeated lightweight V2 simulations with consecutive seeds; empirical mean/SD/range only, not real-world confidence bounds.',
        summary, runs
      };
      v2State.replicates = rep;
      v2State.last = runs[0];
      renderV2Lab(runs[0]);
      const presetName = $('#v2Preset').value;
      const archive = presetName !== 'custom' ? D.v2.scenarios.find((s) => s.scenario === presetName) : null;
      const head = `<thead><tr><th>指标</th><th>存档（单种子）</th><th>首跑 seed ${seeds[0]}</th><th>${b} 个种子的均值 ± SD</th><th>最小–最大</th></tr></thead>`;
      let rows = '';
      V2_REPEAT_METRICS.forEach(([key, label, fmt]) => {
        const st = summary[key], a = archive ? archive[key] : null;
        rows += `<tr><td>${label}</td><td class="is-archive">${a === null || a === undefined ? '—' : fmt(a)}</td><td>${fmt(runs[0][key])}</td><td><b>${fmt(st.mean)}</b> ± ${fmt(st.sd)}</td><td>${fmt(st.min)}–${fmt(st.max)}</td></tr>`;
      });
      $('#v2RepeatTable').innerHTML = head + '<tbody>' + rows + '</tbody>';
      $('#v2RepeatSummary').textContent = `已用第一个种子 ${seeds[0]} 起连续 ${b} 个种子复跑；每颗种子 n=${fnum(runs[0].n)} 对，组 B 重新抽样。上表是这些运行的均值、种子间 SD 与全距；上方单次卡片显示首跑，存档仍是原单种子结果。`;
      $('#v2RepeatDownload').disabled = false;
    } catch (e) {
      $('#v2RepeatError').textContent = '多种子复算失败：' + e.message;
      $('#v2RepeatSummary').textContent = '多种子复算未完成。';
    } finally {
      v2State.busy = false;
      $('#v2LabRun').disabled = false;
      $('#v2RepeatRun').disabled = false;
    }
  }

  async function runV2FromForm() {
    if (v2State.busy) return;
    if (!v2Form.checkValidity()) {
      $('#v2LabError').textContent = '请检查字段范围：所有输入都必须为有效数值且在允许范围内。';
      v2Form.reportValidity();
      return;
    }
    const cfg = readV2Form();
    const err = validateV2(cfg);
    $('#v2LabError').textContent = err || '';
    if (err) return;
    clearV2Replicates();
    v2State.busy = true;
    $('#v2LabRun').disabled = true;
    $('#v2RepeatRun').disabled = true;
    $('#v2LabTag').textContent = '计算中…';
    $('#v2LabTag').className = 'badge';
    await sleep(25);
    try {
      const run = simulateV2(cfg);
      v2State.last = run;
      renderV2Lab(run);
    } catch (e) {
      $('#v2LabError').textContent = '本地复算失败：' + e.message;
      $('#v2LabTag').textContent = '计算失败';
    } finally {
      v2State.busy = false;
      $('#v2LabRun').disabled = false;
      $('#v2RepeatRun').disabled = false;
    }
  }

  function applyV2Preset(name, shouldRun = true) {
    if (name === 'custom') { if (shouldRun) runV2FromForm(); return; }
    const p = V2_PRESETS[name];
    if (!p) return;
    setV2Fields(p);
    $('#v2Preset').value = name;
    mappingState.lastTransfer = null;
    $('#mappingLedgerStatus').textContent = '默认没有 V3→V1/V2 数值拟合；点击“填入”只会改变 V2 的 threshold 并标为自定义情景。真实数据里能直接映射到 V1/V2 的参数目前不存在。';
    if (shouldRun) { $('#v2LabError').textContent = ''; runV2FromForm(); }
  }

  if (v2Form) {
    v2Form.addEventListener('submit', (e) => { e.preventDefault(); runV2FromForm(); });
    $('#v2Preset').addEventListener('change', (e) => applyV2Preset(e.target.value));
    v2Form.addEventListener('input', (e) => {
      if (e.target.id !== 'v2Preset' && $('#v2Preset').value !== 'custom') $('#v2Preset').value = 'custom';
      if (!v2State.busy && v2State.replicates) clearV2Replicates();
    });
    $('#v2LabReset').addEventListener('click', () => {
      const cur = $('#v2Preset').value;
      applyV2Preset(cur === 'custom' || !V2_PRESETS[cur] ? 'naive' : cur);
    });
    $('#v2LabDownload').addEventListener('click', () => {
      if (v2State.last) downloadJson('v2_live_model_result.json', v2State.last);
    });
    $('#v2RepeatRun').addEventListener('click', runV2Replicates);
    $('#v2RepeatDownload').addEventListener('click', () => {
      if (v2State.replicates) downloadJson('v2_multi_seed_result.json', v2State.replicates);
    });
  }

  /* ------------------------------------------------------------------ */
  /* V3 empirical curve readout                                         */
  /* ------------------------------------------------------------------ */
  const v3State = { threshold: null, walk: null, percolation: null, cross: null, cost: null };
  function clampNum(value, lo, hi, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, n));
  }
  function nearestIndex(arr, getKey, target) {
    let best = 0, bestDiff = Infinity;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(getKey(arr[i]) - target);
      if (d < bestDiff) { bestDiff = d; best = i; }
    }
    return best;
  }
  function updateV3Threshold() {
    const el = $('#v3LabThreshold');
    if (el.value === '') return;
    const val = clampNum(el.value, 0.05, 0.90, 0.685);
    el.value = String(Math.round(val * 1000) / 1000);
    const rows = D.v3.threshold.train_curve;
    const i = nearestIndex(rows, (r) => r.threshold, val);
    const r = rows[i];
    const cond = 1 - r.precision;
    const nPos = Math.round(r.tp / Math.max(r.recall, 1e-300));
    const nPred = r.tp + r.fp;
    const precCi = wilsonInterval(r.tp, nPred);
    const recallCi = wilsonInterval(r.tp, nPos);
    const tm = D.v3.threshold.test_metrics;
    const testPrecCi = wilsonInterval(tm.tp, tm.tp + tm.fp);
    const testRecallCi = wilsonInterval(tm.tp, tm.tp + tm.fn);
    const ciText = (ci, d) => ci ? `${pct(ci[0], d)}–${pct(ci[1], d)}` : '—';
    v3State.threshold = {
      threshold: r.threshold, coverage: r.recall, precision: r.precision, conditional_false_accept: cond, tp: r.tp, fp: r.fp,
      conditional_false_accept_count: r.fp, conditional_false_accept_denominator: nPred,
      conditional_false_accept_definition: 'FP / (TP + FP)',
      train_n_pos: nPos, train_n_pred: nPred,
      train_precision_wilson_95: precCi, train_recall_wilson_95: recallCi,
      test_at_chosen_0685: { threshold: tm.threshold, tp: tm.tp, fp: tm.fp, fn: tm.fn, predictions: tm.predictions, precision: tm.precision, coverage: tm.recall_coverage },
      test_precision_wilson_95: testPrecCi, test_recall_wilson_95: testRecallCi,
      test_conditional_false_accept: tm.fp / Math.max(1, tm.tp + tm.fp),
      test_conditional_false_accept_count: tm.fp,
      test_conditional_false_accept_denominator: tm.tp + tm.fp
    };
    $('#v3LabThresholdOut').innerHTML =
      `<div class="query-row"><span>吸附到已测阈值</span><strong>${r.threshold.toFixed(3)}</strong></div>` +
      `<div class="query-row"><span>覆盖率（recall）</span><strong>${pct(r.recall, 4)}</strong></div>` +
      `<div class="query-row"><span>主 FAR = FP / (TP+FP)（条件误接受）</span><strong>${pct(cond, 2)}（${fnum(r.fp)} / ${fnum(nPred)}）</strong></div>` +
      `<div class="query-row"><span>精度（precision）</span><strong>${pct(r.precision, 2)}</strong></div>` +
      `<div class="query-row"><span>训练集混淆计数</span><strong>tp ${fnum(r.tp)} · fp ${fnum(r.fp)}</strong></div>` +
      `<div class="query-row"><span>训练集精度 Wilson 95% CI</span><strong>${ciText(precCi, 2)}</strong></div>` +
      `<div class="query-row"><span>训练集覆盖率 Wilson 95% CI</span><strong>${ciText(recallCi, 4)}</strong></div>` +
      `<div class="query-divider"></div>` +
      `<div class="query-note"><strong>存档留出集 θ=.685（固定，不随输入滑动）</strong>：精度 ${pct(tm.precision, 2)}（${tm.tp}/${tm.tp + tm.fp}），Wilson 95% CI ${ciText(testPrecCi, 2)}；主 FAR = FP/(TP+FP) = ${pct(tm.fp / Math.max(1, tm.tp + tm.fp), 2)}（${tm.fp}/${tm.tp + tm.fp}）；覆盖率 ${pct(tm.recall_coverage, 4)}，Wilson 95% CI ${ciText(testRecallCi, 4)}。</div>`;
  }
  function updateV3Walk() {
    const el = $('#v3LabT');
    if (el.value === '') return;
    const val = clampNum(el.value, 1, 10, 10);
    el.value = String(Math.round(val));
    const t = Math.round(val);
    const dyn = D.v3.dynamic;
    const i = t - 1;
    const nEdge = dyn.indexed_edges;
    const invalidCount = Math.round(dyn.invalidation[i] * nEdge);
    const invalidCi = wilsonInterval(invalidCount, nEdge);
    // Source: dynamic_index uses N=2000 agents × 32 tables × 8 bits = 512,000 bits.
    const nBits = D.v3.meta.n * 32 * 8;
    const bitCount = Math.round(dyn.bit_change[i] * nBits);
    const bitCi = wilsonInterval(bitCount, nBits);
    const ciText = (ci, d) => ci ? `${pct(ci[0], d)}–${pct(ci[1], d)}` : '—';
    v3State.walk = {
      t, invalidation: dyn.invalidation[i], bit_change: dyn.bit_change[i],
      mean_cosine: dyn.mean_cosine_to_original[i], mean_similarity_indexed_edges: dyn.mean_similarity_of_indexed_edges[i],
      invalid_count: invalidCount, indexed_edges_n: nEdge, invalidation_wilson_95: invalidCi,
      bit_change_count: bitCount, signature_bits_n: nBits, bit_change_wilson_95: bitCi
    };
    $('#v3LabWalkOut').innerHTML =
      `<div class="query-row"><span>边级索引失效率</span><strong>${pct(dyn.invalidation[i], 2)}</strong></div>` +
      `<div class="query-row"><span>边级失效 Wilson 95% CI（${fnum(invalidCount)}/${fnum(nEdge)}）</span><strong>${ciText(invalidCi, 2)}</strong></div>` +
      `<div class="query-row"><span>签名位翻转率</span><strong>${pct(dyn.bit_change[i], 2)}</strong></div>` +
      `<div class="query-row"><span>位翻转 Wilson 95% CI（${fnum(bitCount)}/${fnum(nBits)} 位）</span><strong>${ciText(bitCi, 2)}</strong></div>` +
      `<div class="query-row"><span>平均余弦（对原始向量）</span><strong>${dyn.mean_cosine_to_original[i].toFixed(4)}</strong></div>` +
      `<div class="query-row"><span>可索引边的平均相似度</span><strong>${dyn.mean_similarity_of_indexed_edges[i].toFixed(4)}</strong></div>` +
      `<div class="query-note">边级失效按 ${fnum(nEdge)} 条被索引边、位翻转按 ${fnum(nBits)} 个签名位计 Wilson 近似区间；平均余弦/平均相似度没有逐节点分布存档，不报区间。</div>`;
  }
  function updateV3Percolation() {
    const el = $('#v3LabQ');
    if (el.value === '') return;
    const val = clampNum(el.value, 0, 100, 73);
    el.value = String(val);
    const rows = D.v3.percolation.curve;
    const frac = val / 100;
    const trials = D.v3.percolation.trials;
    const qc = D.v3.percolation.critical_translator_density;
    const exactRow = rows.find((r) => Math.abs(r.q - frac) < 1e-12);
    let lo = null, hi = null;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].q < frac && (!lo || rows[i].q > lo.q)) lo = rows[i];
      if (rows[i].q > frac && (!hi || rows[i].q < hi.q)) hi = rows[i];
    }
    let gcc, gccStd, weight = 0, estimate = '实测点';
    let extraRows = '';
    if (exactRow) {
      gcc = exactRow.gcc_fraction; gccStd = exactRow.gcc_std;
      extraRows = `<div class="query-row"><span>最大连通分量 GCC</span><strong>${pct(gcc, 2)}</strong></div>`;
    } else {
      weight = (frac - lo.q) / (hi.q - lo.q);
      gcc = lo.gcc_fraction + weight * (hi.gcc_fraction - lo.gcc_fraction);
      gccStd = Math.sqrt((1 - weight) * (1 - weight) * lo.gcc_std * lo.gcc_std + weight * weight * hi.gcc_std * hi.gcc_std);
      estimate = '非网格：线性插值（不是新实测）';
      extraRows =
        `<div class="query-row"><span>插值 GCC</span><strong>${pct(gcc, 2)}（非实测）</strong></div>` +
        `<div class="query-row"><span>线性插值权重 / 两侧已测 GCC</span><strong>${pct(weight, 1)} · ${(lo.q * 100).toFixed(0)}%→${pct(lo.gcc_fraction, 2)}；${(hi.q * 100).toFixed(0)}%→${pct(hi.gcc_fraction, 2)}</strong></div>`;
    }
    const mcSe = gccStd / Math.sqrt(trials);
    const mcLo = Math.max(0, gcc - 1.96 * mcSe);
    const mcHi = Math.min(1, gcc + 1.96 * mcSe);
    v3State.percolation = {
      input_q_percent: val, q: frac, is_measured: !!exactRow, estimate,
      gcc_fraction: gcc, gcc_std: gccStd, trials, gcc_mc_se: mcSe, gcc_mc95: [mcLo, mcHi],
      lower_measured: exactRow ? null : { q: lo.q, gcc_fraction: lo.gcc_fraction, gcc_std: lo.gcc_std },
      upper_measured: exactRow ? null : { q: hi.q, gcc_fraction: hi.gcc_fraction, gcc_std: hi.gcc_std },
      interpolation_weight: exactRow ? null : weight,
      q_c_stored: qc,
      distance_to_qc_pp: (frac - qc) * 100
    };
    $('#v3LabPercOut').innerHTML =
      `<div class="query-row"><span>查询 q</span><strong>${val.toFixed(2)}% · ${exactRow ? '已测 5% 网格点' : '非网格，线性插值'}</strong></div>` +
      extraRows +
      `<div class="query-row"><span>GCC 近似 95% MC 区间（${trials} 次 trial）</span><strong>${pct(mcLo, 2)}–${pct(mcHi, 2)}</strong></div>` +
      `<div class="query-row"><span>存档 GCC 达到80% 的临界 q_c</span><strong>${pct(qc, 4)}</strong></div>` +
      `<div class="query-row"><span>边缘数 / 平均度</span><strong>${fnum(D.v3.percolation.edges)} · ${D.v3.percolation.mean_degree.toFixed(2)}</strong></div>` +
      `<div class="query-note">${exactRow ? '这是已测 5% 网格点；GCC 区间为 50 次 trial 均值的近似正态区间（均值 ± 1.96·trial SD/√50）。' : '查询值未吸附到 75%：GCC 是在两侧已测点（' + (lo.q * 100).toFixed(0) + '% 与 ' + (hi.q * 100).toFixed(0) + '%）之间做线性插值；不是新测量，也不含插值模型误差。'} q_c 是由均值曲线过 80% 线插值得到的临界值，不是直接实测点。</div>`;
  }
  function updateV3Cross() {
    const sel = $('#v3LabCross');
    const isTight = sel.value === '0.685';
    const m = isTight ? D.v3.cross_dimension.metrics_at_threshold : D.v3.cross_dimension.metrics_at_loose_threshold;
    const t = isTight ? 0.685 : 0.45;
    const tp = Math.round(m.predictions * m.precision);
    const fp = m.predictions - tp;
    const nSame = Math.round(tp / Math.max(m.coverage, 1e-300));
    const nDiff = Math.round(fp / Math.max(m.conflict_all, 1e-300));
    const precCi = wilsonInterval(tp, m.predictions);
    const covCi = wilsonInterval(tp, nSame);
    const conflictAllCi = wilsonInterval(fp, nDiff);
    const ciText = (ci, d) => ci ? `${pct(ci[0], d)}–${pct(ci[1], d)}` : '—';
    v3State.cross = {
      threshold: t, metrics: m,
      derived_counts: { tp, fp, n_same: nSame, n_diff: nDiff },
      uncertainty: { precision_wilson_95: precCi, coverage_wilson_95: covCi, conflict_all_wilson_95: conflictAllCi }
    };
    $('#v3LabCrossOut').innerHTML =
      `<div class="query-row"><span>阈值</span><strong>${t}</strong></div>` +
      `<div class="query-row"><span>覆盖率</span><strong>${pct(m.coverage, 4)}</strong></div>` +
      `<div class="query-row"><span>覆盖率 Wilson 95% CI（${fnum(tp)}/${fnum(nSame)}）</span><strong>${ciText(covCi, 4)}</strong></div>` +
      `<div class="query-row"><span>精度</span><strong>${pct(m.precision, 2)}</strong></div>` +
      `<div class="query-row"><span>精度 Wilson 95% CI（${fnum(tp)}/${fnum(m.predictions)}）</span><strong>${ciText(precCi, 2)}</strong></div>` +
      `<div class="query-row"><span>条件冲突率</span><strong>${pct(m.false_accept_conditional, 2)}</strong></div>` +
      `<div class="query-row"><span>预测数</span><strong>${fnum(m.predictions)}</strong></div>` +
      `<div class="query-note">Wilson 区间由存档计数反算：${fnum(tp)} 个同类命中，共 ${fnum(m.predictions)} 个预测；覆盖率分母 ${fnum(nSame)} 个同类对。小样本阈值预测少，精度区间会明显很宽。</div>`;
  }
  function updateV3Cost() {
    const el = $('#v3CostRatio');
    if (!el || el.value === '') return;
    const lam = clampNum(el.value, 0.1, 20, 1);
    const rows = D.v3.threshold.train_curve;
    const base0 = rows[0];
    const nPos = Math.round(base0.tp / base0.recall);
    const currentRow = rows[nearestIndex(rows, (r) => r.threshold, D.v3.threshold.chosen)];
    let best = null, bestLoss = Infinity;
    for (const r of rows) {
      const fn = nPos - r.tp;
      const loss = fn + lam * r.fp;
      if (loss < bestLoss) { best = r; bestLoss = loss; }
    }
    const curFn = nPos - currentRow.tp;
    const curLoss = curFn + lam * currentRow.fp;
    const savings = curLoss - bestLoss;
    const relSaving = curLoss > 0 ? savings / curLoss : 0;
    const same = Math.abs(best.threshold - currentRow.threshold) < 1e-9;
    const opt = { threshold: best.threshold, tp: best.tp, fp: best.fp, fn: nPos - best.tp, precision: best.precision, recall: best.recall, loss: bestLoss };
    const cur = { threshold: currentRow.threshold, tp: currentRow.tp, fp: currentRow.fp, fn: curFn, precision: currentRow.precision, recall: currentRow.recall, loss: curLoss };
    v3State.cost = {
      lambda: lam, definition: 'lambda = C_FP / C_FN; cost index J(theta) = FN + lambda * FP on the training curve',
      train_n_pos: nPos, optimum: opt, baseline: cur,
      relative_loss_reduction_vs_baseline: relSaving,
      scope: 'training-set grid re-ranking only; test metrics exist only at the stored threshold .685'
    };
    const kpis = [
      ['成本比 λ（误接受越贵越大）', `${lam.toFixed(1)} : 1`],
      ['训练网格最优 θ', best.threshold.toFixed(3)],
      ['最优处 精度 / 覆盖率', `${pct(best.precision, 2)} / ${pct(best.recall, 3)}`],
      ['相对现行 .685 的代价指数', savings > 1e-9 ? '−' + pct(relSaving, 1) : '0.0%（现行已最优）']
    ];
    $('#v3CostKpis').innerHTML = kpis.map(([label, value]) => `<div class="lab-kpi"><span>${label}</span><strong>${value}</strong></div>`).join('');
    const tableRows = [
      ['训练网格最优', opt, 'cost-best'],
      ['现行存档 .685', cur, 'cost-current']
    ].map(([label, r, cls]) => `<tr class="${cls}"><td>${label}</td><td>${r.threshold.toFixed(3)}</td><td>${fnum(r.tp)}</td><td>${fnum(r.fp)}</td><td>${fnum(r.fn)}</td><td>${pct(r.precision, 2)}</td><td>${pct(r.recall, 3)}</td><td>${fnum(Math.round(r.loss))}</td></tr>`).join('');
    $('#v3CostTable').innerHTML = `<thead><tr><th>方案</th><th>θ</th><th>TP</th><th>FP</th><th>FN</th><th>精确率</th><th>覆盖率</th><th>J(θ) = FN + ${lam.toFixed(1)}·FP</th></tr></thead><tbody>${tableRows}</tbody>`;
    $('#v3CostSummary').textContent = same
      ? `λ=${lam.toFixed(1)} 时，训练网格最优点就是现行 θ=.685（J=${fnum(Math.round(curLoss))}）。这是按代价权重重排，不是对真实社会成本的估计。`
      : `λ=${lam.toFixed(1)} 时，训练网格最优 θ=${best.threshold.toFixed(3)}，代价指数从 ${fnum(Math.round(curLoss))} 降到 ${fnum(Math.round(bestLoss))}（${pct(relSaving, 1)}）；精确率 ${pct(best.precision, 2)}、覆盖率 ${pct(best.recall, 3)}。仅训练集重排；测试集只有 θ=.685 的存档读数。`;
  }
  function updateV3All() { updateV3Threshold(); updateV3Walk(); updateV3Percolation(); updateV3Cross(); updateV3Cost(); }

  if ($('#v3LabThreshold')) {
    ['#v3LabThreshold', '#v3LabT', '#v3LabQ', '#v3LabCross', '#v3CostRatio'].forEach((sel) => {
      const el = $(sel);
      el.addEventListener('input', updateV3All);
      el.addEventListener('change', updateV3All);
    });
    $('#v3LabReset').addEventListener('click', () => {
      $('#v3LabThreshold').value = '0.685'; $('#v3LabT').value = '10';
      $('#v3LabQ').value = '73'; $('#v3LabCross').value = '0.685';
      $('#v3CostRatio').value = '1';
      updateV3All();
    });
    $('#v3LabQCrit').addEventListener('click', () => {
      $('#v3LabQ').value = (D.v3.percolation.critical_translator_density * 100).toFixed(4);
      updateV3All();
    });
    $$('[data-v3-cost]').forEach((btn) => btn.addEventListener('click', () => {
      $('#v3CostRatio').value = btn.dataset.v3Cost;
      updateV3Cost();
    }));
    $('#v3LabDownload').addEventListener('click', () => {
      updateV3All();
      downloadJson('v3_curve_readout.json', { kind: 'v3_empirical_readout', generatedAt: new Date().toISOString(), readouts: v3State, note: 'Reads already-measured curves; not new experiments.' });
    });
  }

  const mappingState = { lastTransfer: null };
  if ($('#v2ApplyV3Theta')) {
    $('#v2ApplyV3Theta').addEventListener('click', () => {
      const theta = v3State.threshold ? v3State.threshold.threshold : D.v3.threshold.test_metrics.threshold;
      $('#v2Preset').value = 'custom';
      $('#v2Threshold').value = String(theta);
      document.querySelector('.lab-tab[data-lab-tab="v2"]').click();
      clearV2Replicates();
      runV2FromForm();
      mappingState.lastTransfer = { from: 'V3 calibrated threshold', to: 'V2 threshold', value: theta, at: new Date().toISOString() };
      $('#mappingLedgerStatus').textContent = `已把 V3 θ=${theta} 填入 V2 threshold，并切到 V2 重算（标为自定义情景，存档对照隐藏）。这是同名参数的类比，不是把 V3 的 precision/coverage 当成 V2 的真实表现。`;
    });
  }

  /* ------------------------------------------------------------------ */
  /* downloads and lab tab switching                                    */
  /* ------------------------------------------------------------------ */
  function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  $$('.lab-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const key = tab.dataset.labTab;
      $$('.lab-tab').forEach((t) => {
        const on = t === tab;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      $$('[data-lab-panel]').forEach((p) => { p.hidden = p.dataset.labPanel !== key; });
    });
  });

  /* initial state: run the clean V1 baseline and the naive V2 preset once */
  if (v1Form) {
    setV1Fields(v1Defaults);
    runV1FromForm();
  }
  if (v2Form) {
    applyV2Preset('naive', false);
    runV2FromForm();
  }
  updateV3All();

  // small public surface for automated self-check / console exploration
  window.LAB_MODEL = {
    simulateV1, simulateV2, get v1State() { return v1State; }, get v2State() { return v2State; }, get v3State() { return v3State; }, get mappingState() { return mappingState; },
    _debug: { makeRng, makeNormal, sampleBeta }
  };
})();
