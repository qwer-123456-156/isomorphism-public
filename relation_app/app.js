/* 两句话关系拆解卡 — offline, no backend, no model call. */
(function () {
  'use strict';

  const VERDICTS = {
    same_angle_paraphrase: {
      label: '同角度 · 近义改写',
      desc: '同一问题、同一角度，结论方向一致。可以把它当作同一说法的不同表述。',
      next: ['可归并、去重，或当作同一条观点。', '合并前核对限定词：对象、范围、程度、时间是否真的相同。', '同义表述不是独立证据，不能因为“两句话都这么说”就加分。']
    },
    same_issue_different_angle: {
      label: '同题 · 异角',
      desc: '两句话围绕同一件事，但回答的是不同角度或子问题。它们可以互补，不能互相替代。',
      next: ['把各自的角度并列写清楚，不要丢掉任何一边。', '它们不是同一个结论，也不是互相反驳。', '问一句：要统一角度，还是让它们各司其职？']
    },
    same_angle_conflict: {
      label: '同角度 · 结论冲突',
      desc: '同一问题、同一角度，但方向相反。这不是“不同角度”，而是同一个位置上的相反主张。',
      next: ['不能归并；需要证据、条件或人工复核来裁决。', '再检查是否在说同一个对象/范围——有时看似冲突，其实是条件不同。', '若只是“程度不同”，请回到第3问重新判断方向是否真的相反。']
    },
    different_issue: {
      label: '不同问题',
      desc: '两句话不是在谈同一个问题或同一个对象。先别把它们放在一起比较。',
      next: ['确认它们各自在回答什么问题。', '若要放在一起，先补出共同的“问题”是什么。', '不要用“都提到某个词”当作同一问题。']
    },
    uncertain: {
      label: '还判不了',
      desc: '有前置问题说不清：同一问题或同一角度未定，或者同一角度下的方向不清。',
      next: ['补充上下文、对方原话或各自的角度。', '不要硬判为同义、异角或冲突。', '可以请别人或读原文来复核。']
    }
  };

  const ANSWER_LABELS = {
    sameIssue: { yes: '是，同一问题', no: '不是', unsure: '说不清' },
    sameAngle: { yes: '是，同一角度', no: '不是，不同角度', unsure: '说不清' },
    stance: { same: '方向一致', opposite: '方向相反', unsure: '说不清' }
  };

  const SAMPLES = [
    { a: '这项政策让更多农村学生获得了上大学的机会。', b: '该政策扩大了农村学生进入大学的机会。' },
    { a: '远程办公提高了员工的工作效率。', b: '远程办公削弱了同事之间的信任。' },
    { a: '每天喝两杯咖啡对睡眠没有影响。', b: '每天喝两杯咖啡会明显破坏睡眠。' },
    { a: '人每天都需要喝水。', b: '这座桥的最大承重是十吨。' }
  ];

  // Pure logic (also exercised by logic_test.cjs).
  function classifyRelation(answers) {
    const { sameIssue, sameAngle, stance } = answers || {};
    if (sameIssue === 'no') return 'different_issue';
    if (sameIssue !== 'yes') return 'uncertain';
    if (sameAngle === 'no') return 'same_issue_different_angle';
    if (sameAngle !== 'yes') return 'uncertain';
    if (stance === 'same') return 'same_angle_paraphrase';
    if (stance === 'opposite') return 'same_angle_conflict';
    return 'uncertain';
  }

  function basisItems(answers) {
    const a = answers || {};
    const out = [
      '① 同一问题：' + (ANSWER_LABELS.sameIssue[a.sameIssue] || '未答'),
      '② 同一角度：' + (ANSWER_LABELS.sameAngle[a.sameAngle] || '未答')
    ];
    if (a.sameIssue === 'yes' && a.sameAngle === 'yes') {
      out.push('③ 结论方向：' + (ANSWER_LABELS.stance[a.stance] || '未答'));
    } else {
      out.push('③ 结论方向：不适用（前两问未全为“是”）');
    }
    return out;
  }

  function make(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function shortText(s, n) {
    s = (s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  const STORE_KEY = 'relation_cards_v1';

  function init() {
    const $ = (id) => document.getElementById(id);
    const textA = $('textA'), textB = $('textB'), notes = $('notes');
    const resultArea = $('resultArea');
    const formMessage = $('formMessage'), saveNote = $('saveNote');
    const stanceQuestion = $('stanceQuestion'), stanceHint = $('stanceHint');
    const historyList = $('historyList');

    const state = { answers: { sameIssue: null, sameAngle: null, stance: null }, lastRecord: null };

    function readHistory() {
      try {
        const raw = localStorage.getItem(STORE_KEY);
        const data = raw ? JSON.parse(raw) : [];
        return Array.isArray(data) ? data : [];
      } catch (_) { return []; }
    }
    function writeHistory(arr) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(arr.slice(0, 30))); return true; }
      catch (_) { return false; }
    }
    function isStanceApplicable() {
      return state.answers.sameIssue === 'yes' && state.answers.sameAngle === 'yes';
    }
    function syncControls() {
      document.querySelectorAll('.seg-btn').forEach(function (btn) {
        const q = btn.dataset.q;
        btn.setAttribute('aria-pressed', String(state.answers[q] === btn.dataset.value));
      });
      const applicable = isStanceApplicable();
      stanceQuestion.disabled = !applicable;
      stanceHint.textContent = applicable
        ? '只问方向，不问谁对：一致、相反，还是说不清？'
        : '只有前两问都为“是”时才需要回答；现在不适用。';
      if (!applicable) state.answers.stance = null;
    }
    function hideResultIfAny() {
      resultArea.hidden = true;
      resultArea.removeAttribute('data-verdict');
      formMessage.textContent = '';
      saveNote.textContent = '';
    }
    function answer(q, v) {
      state.answers[q] = state.answers[q] === v ? null : v;
      syncControls();
      hideResultIfAny();
    }
    function fillSample(i) {
      const s = SAMPLES[i];
      textA.value = s.a; textB.value = s.b; notes.value = '';
      state.answers = { sameIssue: null, sameAngle: null, stance: null };
      syncControls(); hideResultIfAny();
      formMessage.textContent = '示例已填入。请你自己回答下面三问——本页不会替你回答。';
      $('questions-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    function recordText(rec) {
      const v = VERDICTS[rec.verdict];
      const b = basisItems(rec.answers);
      return [
        '【两句话关系卡】' + v.label,
        'A：' + rec.textA,
        'B：' + rec.textB,
        b.join('；'),
        rec.notes ? ('备注：' + rec.notes) : '',
        '提示：' + v.next.join(' ')
      ].filter(Boolean).join('\n');
    }
    function renderVerdict(rec) {
      const v = VERDICTS[rec.verdict];
      resultArea.dataset.verdict = rec.verdict;
      $('verdictLabel').textContent = v.label;
      $('verdictCode').textContent = 'verdict = ' + rec.verdict;
      $('verdictDesc').textContent = v.desc;
      const ul = $('verdictNext'); ul.replaceChildren();
      v.next.forEach(function (line) { ul.appendChild(make('li', '', line)); });
      const bl = $('basisList'); bl.replaceChildren();
      basisItems(rec.answers).forEach(function (line) { bl.appendChild(make('li', '', line)); });
      resultArea.hidden = false;
    }
    function generate(noSave) {
      const a = textA.value.trim(), b = textB.value.trim();
      if (!a || !b) { formMessage.textContent = '请先写好两段文本。'; return; }
      if (!state.answers.sameIssue || !state.answers.sameAngle) { formMessage.textContent = '请先回答第 1、2 问。'; return; }
      if (isStanceApplicable() && !state.answers.stance) { formMessage.textContent = '前两问都是“是”，请再回答第 3 问的方向。'; return; }
      if (a.length > 2000 || b.length > 2000) { formMessage.textContent = '每段文本最多 2000 个字符。'; return; }
      formMessage.textContent = '';
      const rec = {
        id: 'rc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
        createdAt: new Date().toISOString(),
        textA: a, textB: b, notes: notes.value.trim(),
        answers: Object.assign({}, state.answers),
        verdict: classifyRelation(state.answers)
      };
      renderVerdict(rec);
      if (!noSave) {
        const arr = readHistory(); arr.unshift(rec);
        if (!writeHistory(arr)) { saveNote.textContent = '本机存储不可用，未保存。'; }
        else { saveNote.textContent = '已自动存到本机；不上传。'; }
        renderHistory();
      }
      state.lastRecord = rec;
      resultArea.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    function renderHistory() {
      const arr = readHistory();
      $('history-title').textContent = '最近的判断' + (arr.length ? '（' + arr.length + '）' : '');
      historyList.replaceChildren();
      if (!arr.length) { historyList.appendChild(make('p', 'history-empty', '还没有记录。生成一张关系卡后会自动留在这里。')); return; }
      arr.forEach(function (rec) {
        const v = VERDICTS[rec.verdict] || VERDICTS.uncertain;
        const item = make('div', 'history-item');
        const left = make('div', '');
        const h4 = make('h4', '', shortText(rec.textA, 32) + '  ↔  ' + shortText(rec.textB, 32));
        h4.appendChild(make('span', 'verdict-pill', v.label));
        item.dataset.verdict = rec.verdict;
        const p = make('p', '', new Date(rec.createdAt).toLocaleString() + '  ·  ' + (rec.notes ? shortText(rec.notes, 48) : '无备注'));
        left.appendChild(h4); left.appendChild(p);
        const actions = make('div', 'history-actions');
        const load = make('button', 'tiny-btn', '载入'); load.dataset.action = 'load'; load.dataset.id = rec.id;
        const copy = make('button', 'tiny-btn', '复制'); copy.dataset.action = 'copy'; copy.dataset.id = rec.id;
        const del = make('button', 'tiny-btn', '删除'); del.dataset.action = 'delete'; del.dataset.id = rec.id;
        actions.appendChild(load); actions.appendChild(copy); actions.appendChild(del);
        item.appendChild(left); item.appendChild(actions);
        historyList.appendChild(item);
      });
    }
    function copyText(text) {
      if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } finally { document.body.removeChild(ta); }
      return Promise.resolve();
    }
    function clearResult() {
      state.answers = { sameIssue: null, sameAngle: null, stance: null };
      notes.value = ''; syncControls(); hideResultIfAny();
      formMessage.textContent = '';
    }
    function loadRecord(rec) {
      textA.value = rec.textA; textB.value = rec.textB; notes.value = rec.notes || '';
      state.answers = Object.assign({ sameIssue: null, sameAngle: null, stance: null }, rec.answers);
      syncControls();
      // rec.answers may have stance even if not applicable from old data; normalize
      if (!isStanceApplicable()) state.answers.stance = null;
      renderVerdict(rec); state.lastRecord = rec;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      saveNote.textContent = '已载入本机记录。';
    }
    function downloadJSON() {
      const arr = readHistory();
      const payload = { schema: 'isomorphism.relation_card.v1', exported_at: new Date().toISOString(), records: arr };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = 'relation_cards.json'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    document.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { answer(btn.dataset.q, btn.dataset.value); });
    });
    document.querySelectorAll('.sample-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { fillSample(Number(btn.dataset.sample)); });
    });
    $('generateBtn').addEventListener('click', function () { generate(false); });
    $('resetBtn').addEventListener('click', clearResult);
    $('copyBtn').addEventListener('click', function () {
      if (!state.lastRecord) return;
      copyText(recordText(state.lastRecord)).then(function () { saveNote.textContent = '已复制到剪贴板。'; })
        .catch(function () { saveNote.textContent = '复制失败；可手动选择结果文字。'; });
    });
    $('clearHistoryBtn').addEventListener('click', function () {
      if (!window.confirm('清空本浏览器的全部关系卡记录？')) return;
      writeHistory([]); renderHistory();
    });
    $('exportBtn').addEventListener('click', downloadJSON);
    historyList.addEventListener('click', function (ev) {
      const btn = ev.target.closest('button[data-action]'); if (!btn) return;
      const rec = readHistory().find(function (r) { return r.id === btn.dataset.id; }); if (!rec) return;
      if (btn.dataset.action === 'load') loadRecord(rec);
      if (btn.dataset.action === 'copy') copyText(recordText(rec)).then(function () { btn.textContent = '已复制'; setTimeout(function () { btn.textContent = '复制'; }, 1000); });
      if (btn.dataset.action === 'delete') {
        writeHistory(readHistory().filter(function (r) { return r.id !== rec.id; })); renderHistory();
      }
    });
    [textA, textB, notes].forEach(function (ta) { ta.addEventListener('input', hideResultIfAny); });

    syncControls(); renderHistory();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { classifyRelation: classifyRelation, basisItems: basisItems, VERDICTS: VERDICTS };
  }
})();
