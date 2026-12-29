(function () {
  'use strict';

  var DATA = window.QUIZ_DATA;
  if (!DATA || !DATA.bank) {
    document.body.innerHTML = '<p style="padding:40px;text-align:center;color:#eee">题库加载失败，请刷新页面</p>';
    return;
  }

  var META = DATA.meta;
  var BANK = DATA.bank;
  var TOTAL = META.testSize;
  var PER = META.perScore;
  var KEY = 'hangtian_quiz_v1';
  var LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  var DIFF_CLASS = { '易': 'easy', '中': 'mid', '难': 'hard' };
  var RING_C = 2 * Math.PI * 60;

  var $ = function (s) { return document.querySelector(s); };
  var BY_ID = {};
  Object.keys(BANK).forEach(function (z) {
    BANK[z].forEach(function (q) { BY_ID[q.id] = q; });
  });

  var state = null;
  var storageOk = true;
  var advanceTimer = null;
  var toastTimer = null;
  var reviewMode = 'all';

  /* ───────── 工具 ───────── */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function fmtTime(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(s / 60);
    return m > 0 ? (m + '分' + (s % 60) + '秒') : (s + '秒');
  }
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 1900);
  }

  /* ───────── 存档 ───────── */
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || s.v !== 1 || !Array.isArray(s.paper) || s.paper.length !== TOTAL) return null;
      for (var i = 0; i < s.paper.length; i++) {
        var it = s.paper[i];
        if (!it || !BY_ID[it.id] || !Array.isArray(it.order)) return null;
      }
      if (typeof s.answers !== 'object' || s.answers === null) s.answers = {};
      if (typeof s.idx !== 'number' || s.idx < 0 || s.idx >= TOTAL) s.idx = 0;
      return s;
    } catch (e) { return null; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { storageOk = false; }
  }

  /* ───────── 抽题 ───────── */
  function difficultyTargets() {
    var cnt = {}, total = 0;
    Object.keys(BANK).forEach(function (z) {
      BANK[z].forEach(function (q) {
        cnt[q.diff] = (cnt[q.diff] || 0) + 1; total++;
      });
    });
    var target = {}, assigned = 0, fracs = [];
    Object.keys(cnt).forEach(function (d) {
      var raw = cnt[d] / total * TOTAL;
      var base = Math.floor(raw);
      target[d] = base; assigned += base;
      fracs.push([d, raw - base]);
    });
    fracs.sort(function (a, b) { return b[1] - a[1]; });
    for (var i = 0; assigned < TOTAL; i++, assigned++) {
      target[fracs[i % fracs.length][0]]++;
    }
    return target;
  }

  // 从候选里挑一道：优先补最缺的难度档
  function pickFrom(pool, used, targets, diffOf) {
    var bestDiff = null, bestNeed = -Infinity;
    Object.keys(targets).forEach(function (d) {
      var need = targets[d] - (used[d] || 0);
      if (need <= 0) return;
      var has = false;
      for (var i = 0; i < pool.length; i++) {
        if (diffOf(pool[i]) === d) { has = true; break; }
      }
      if (!has) return;
      if (need > bestNeed) { bestNeed = need; bestDiff = d; }
    });
    var idx = -1, i;
    if (bestDiff !== null) {
      var cand = [];
      for (i = 0; i < pool.length; i++) if (diffOf(pool[i]) === bestDiff) cand.push(i);
      idx = cand[Math.floor(Math.random() * cand.length)];
    } else {
      idx = Math.floor(Math.random() * pool.length);
    }
    return idx;
  }

  function buildPaper() {
    var targets = difficultyTargets();
    var used = {};
    Object.keys(targets).forEach(function (d) { used[d] = 0; });
    var diffOfQ = function (q) { return q.diff; };

    var chosen = [];     // {q, zone}
    var taken = {};

    // 1) 每个展区各抽 quota 道（默认 1 道）
    META.zones.forEach(function (zone) {
      var pool = shuffle(BANK[zone.name].slice());
      for (var k = 0; k < zone.quota && pool.length; k++) {
        var q = pool.splice(pickFrom(pool, used, targets, diffOfQ), 1)[0];
        used[q.diff] = (used[q.diff] || 0) + 1;
        taken[q.id] = 1;
        chosen.push({ q: q, zone: zone.name });
      }
    });

    // 2) 再从整个题库随机补 extra 道（不限展区，不重复）
    var extra = META.extra || 0;
    if (extra > 0) {
      var rest = [];
      META.zones.forEach(function (zone) {
        BANK[zone.name].forEach(function (q) {
          if (!taken[q.id]) rest.push({ q: q, zone: zone.name });
        });
      });
      shuffle(rest);
      var diffOfE = function (o) { return o.q.diff; };
      var extraPicked = [];
      for (var n = 0; n < extra && rest.length; n++) {
        var o = rest.splice(pickFrom(rest, used, targets, diffOfE), 1)[0];
        used[o.q.diff] = (used[o.q.diff] || 0) + 1;
        extraPicked.push(o);
      }
      shuffle(extraPicked);
      chosen = chosen.concat(extraPicked);
    }

    // 3) 生成试卷（每题选项顺序打乱，判断题保持 正确/错误）
    var paper = [];
    chosen.forEach(function (it) {
      var order = it.q.opts.map(function (_, i) { return i; });
      if (it.q.type !== '判断') shuffle(order);
      paper.push({ id: it.q.id, zone: it.zone, order: order });
    });
    return paper;
  }

  /* ───────── 题库/答题 ───────── */
  function startQuiz() {
    state = { v: 1, paper: buildPaper(), answers: {}, idx: 0, startedAt: Date.now(), submitted: false };
    save();
    showScreen('quiz');
    renderQuestion();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function answerOf(index) {
    var v = state.answers[index];
    return (v === 0 || v === 1 || v === 2 || v === 3) ? v : null;
  }
  function answeredCount() {
    var n = 0;
    for (var i = 0; i < TOTAL; i++) if (answerOf(i) !== null) n++;
    return n;
  }
  function firstUnanswered() {
    for (var i = 0; i < TOTAL; i++) if (answerOf(i) === null) return i;
    return -1;
  }

  function renderQuestion() {
    var item = state.paper[state.idx];
    var q = BY_ID[item.id];

    $('#q-zone').textContent = item.zone;
    $('#q-index').textContent = state.idx + 1;
    $('#q-total').textContent = TOTAL;
    $('#q-bar').style.width = ((state.idx + 1) / TOTAL * 100).toFixed(2) + '%';

    var typeEl = $('#q-type');
    typeEl.textContent = q.type;
    typeEl.className = 'tag';

    var diffEl = $('#q-diff');
    diffEl.textContent = '难度 ' + q.diff;
    diffEl.className = 'tag diff-' + (DIFF_CLASS[q.diff] || 'mid');

    $('#q-text').textContent = q.q;

    var pickedPos = answerOf(state.idx);
    var html = '';
    for (var pos = 0; pos < item.order.length; pos++) {
      var text = q.opts[item.order[pos]];
      html += '<button type="button" class="opt' + (pickedPos === pos ? ' selected' : '') +
        '" data-pos="' + pos + '">' +
        '<span class="letter">' + LETTERS[pos] + '</span>' +
        '<span class="txt">' + esc(text) + '</span></button>';
    }
    $('#q-opts').innerHTML = html;

    // 重放入场动画
    var card = document.querySelector('.question');
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';

    updateNav();
  }

  function updateNav() {
    $('#btn-prev').disabled = state.idx === 0;
    var last = state.idx === TOTAL - 1;
    $('#btn-next').textContent = last ? '提交试卷' : '下一题';
  }

  function onPick(pos) {
    if (!state || state.submitted) return;
    state.answers[state.idx] = pos;
    save();

    var opts = document.querySelectorAll('#q-opts .opt');
    for (var i = 0; i < opts.length; i++) {
      opts[i].classList.toggle('selected', Number(opts[i].dataset.pos) === pos);
    }

    clearTimeout(advanceTimer);
    var atLast = state.idx === TOTAL - 1;
    advanceTimer = setTimeout(function () {
      if (!state || state.submitted) return;
      if (!atLast) {
        state.idx++;
        save();
        renderQuestion();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        updateNav();
        if (firstUnanswered() === -1) openConfirm(true);
        else toast('还有 ' + (TOTAL - answeredCount()) + ' 题未作答');
      }
    }, 300);
  }

  function goPrev() {
    clearTimeout(advanceTimer);
    if (state.idx === 0) return;
    state.idx--;
    save();
    renderQuestion();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function goNext() {
    clearTimeout(advanceTimer);
    if (state.idx < TOTAL - 1) {
      state.idx++;
      save();
      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    if (firstUnanswered() === -1) {
      openConfirm(true);
    } else {
      var left = TOTAL - answeredCount();
      openConfirm(false, left);
    }
  }

  /* ───────── 提交确认 ───────── */
  function openConfirm(allDone, left) {
    $('#m-title').textContent = allDone ? '确认提交？' : '还有 ' + left + ' 题未作答';
    $('#m-text').textContent = allDone
      ? '提交后不能修改答案，也不能重新作答。'
      : '未作答的题目按 0 分计，提交后不能修改答案，也不能重新作答。';
    $('#modal').hidden = false;
    $('#m-ok').textContent = allDone ? '确认提交' : '仍然提交';
  }
  function closeConfirm() { $('#modal').hidden = true; }

  function submit() {
    var correct = 0;
    for (var i = 0; i < TOTAL; i++) {
      var item = state.paper[i];
      var q = BY_ID[item.id];
      var sel = answerOf(i);
      if (sel !== null && item.order[sel] === q.ans) correct++;
    }
    state.result = {
      correct: correct,
      total: TOTAL,
      score: correct * PER,
      elapsed: Date.now() - state.startedAt,
      submittedAt: Date.now()
    };
    state.submitted = true;
    save();
    closeConfirm();
    showScreen('result');
    renderResult();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ───────── 成绩页 ───────── */
  function gradeOf(score) {
    if (score >= 90) return { t: '航天达人', c: '#3ddc97', sub: '星辰大海，你已了然于胸。' };
    if (score >= 75) return { t: '航天探索者', c: '#4fc3ff', sub: '基础扎实，再逛逛就更稳了。' };
    if (score >= 60) return { t: '航天新兵', c: '#ffb054', sub: '已经入门，回头再看看展板吧。' };
    return { t: '航天预备队', c: '#ff6b6b', sub: '别灰心，把展区再走一遍，再来挑战。' };
  }

  function renderResult() {
    var r = state.result;
    var g = gradeOf(r.score);

    $('#r-score').textContent = r.score;
    $('#r-grade').textContent = g.t;
    $('#r-grade').style.color = g.c;
    $('#r-sub').textContent = g.sub + ' 满分 ' + (TOTAL * PER) + ' 分。';
    $('#r-correct').textContent = r.correct;
    $('#r-wrong').textContent = r.total - r.correct;
    $('#r-time').textContent = fmtTime(r.elapsed);

    var ring = $('#ring-fg');
    ring.style.stroke = g.c;
    ring.style.strokeDasharray = '0 ' + RING_C;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        ring.style.strokeDasharray = (RING_C * r.score / (TOTAL * PER)).toFixed(2) + ' ' + RING_C;
      });
    });

    // 分展区
    var zonesHtml = '';
    META.zones.forEach(function (zone) {
      var items = [];
      for (var i = 0; i < TOTAL; i++) if (state.paper[i].zone === zone.name) items.push(i);
      if (!items.length) return;
      var ok = 0;
      items.forEach(function (i) {
        var q = BY_ID[state.paper[i].id];
        var sel = answerOf(i);
        if (sel !== null && state.paper[i].order[sel] === q.ans) ok++;
      });
      var pct = ok / items.length * 100;
      var cls = ok === 0 ? 'zero' : (ok < items.length ? 'partial' : '');
      zonesHtml += '<div class="zone-row"><span class="zname">' + esc(zone.name) + '</span>' +
        '<span class="zone-bar"><i class="' + cls + '" style="width:' + (pct || 0).toFixed(0) + '%"></i></span>' +
        '<span class="znum">' + ok + '/' + items.length + '</span></div>';
    });
    $('#r-zones').innerHTML = zonesHtml;

    renderReview();
  }

  function renderReview() {
    var html = '';
    var shown = 0;
    for (var i = 0; i < TOTAL; i++) {
      var item = state.paper[i];
      var q = BY_ID[item.id];
      var sel = answerOf(i);
      var correctPos = item.order.indexOf(q.ans);
      var isOk = sel !== null && sel === correctPos;
      if (reviewMode === 'wrong' && isOk) continue;
      shown++;

      var mine = sel === null ? '未作答' : q.opts[item.order[sel]];
      var right = q.opts[q.ans];

      html += '<div class="rv ' + (isOk ? 'ok' : 'bad') + '">' +
        '<div class="rv-top"><span class="rv-no">' + (i + 1) + '</span>' +
        '<span>' + esc(item.zone) + ' · ' + esc(q.type) + '</span>' +
        '<span class="rv-mark">' + (isOk ? '✓ 答对' : '✗ 答错') + '</span></div>' +
        '<p class="rv-q">' + esc(q.q) + '</p>' +
        '<p class="rv-line mine' + (isOk ? '' : ' bad') + '">你的答案：<b>' + esc(mine) + '</b></p>' +
        (isOk ? '' : '<p class="rv-line ans">正确答案：<b>' + esc(right) + '</b></p>') +
        (q.exp ? '<p class="rv-exp">' + esc(q.exp) + '</p>' : '') +
        (q.point ? '<p class="rv-point">展项 · ' + esc(q.point) + '</p>' : '') +
        '</div>';
    }
    if (!shown) {
      html = '<div class="empty">全部答对，没有错题 🎉</div>';
    }
    $('#r-review').innerHTML = html;
  }

  /* ───────── 屏幕切换 ───────── */
  function showScreen(name) {
    ['start', 'quiz', 'result'].forEach(function (n) {
      $('#screen-' + n).hidden = (n !== name);
    });
  }

  /* ───────── 星空背景 ───────── */
  function initStars() {
    var c = $('#stars');
    var ctx = c.getContext('2d');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = 0, h = 0, stars = [];

    function resize() {
      w = c.width = Math.floor(window.innerWidth * dpr);
      h = c.height = Math.floor(window.innerHeight * dpr);
      c.style.width = window.innerWidth + 'px';
      c.style.height = window.innerHeight + 'px';
      var n = Math.min(150, Math.max(45, Math.round(window.innerWidth * window.innerHeight / 12000)));
      stars = [];
      for (var i = 0; i < n; i++) {
        stars.push({
          x: Math.random() * w, y: Math.random() * h,
          r: (Math.random() * 1.2 + 0.35) * dpr,
          a: Math.random() * 0.55 + 0.15,
          sp: Math.random() * 0.9 + 0.35,
          ph: Math.random() * Math.PI * 2
        });
      }
      draw(0);
    }
    function draw(t) {
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < stars.length; i++) {
        var s = stars[i];
        var al = reduce ? s.a : s.a * (0.62 + 0.38 * Math.sin(t / 1000 * s.sp + s.ph));
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, 6.2832);
        ctx.fillStyle = 'rgba(196,222,255,' + al.toFixed(3) + ')';
        ctx.fill();
      }
    }
    function loop(t) {
      draw(t);
      if (!reduce) requestAnimationFrame(loop);
    }
    resize();
    window.addEventListener('resize', resize);
    if (!reduce) requestAnimationFrame(loop);
  }

  /* ───────── 事件绑定 ───────── */
  function bind() {
    $('#btn-start').addEventListener('click', startQuiz);
    $('#btn-prev').addEventListener('click', goPrev);
    $('#btn-next').addEventListener('click', goNext);
    $('#m-cancel').addEventListener('click', closeConfirm);
    $('#m-ok').addEventListener('click', submit);

    $('#q-opts').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.opt') : null;
      if (!btn) return;
      onPick(Number(btn.dataset.pos));
    });

    $('#r-tabs').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      reviewMode = b.dataset.mode;
      Array.prototype.forEach.call(this.querySelectorAll('button'), function (x) {
        x.classList.toggle('on', x === b);
      });
      renderReview();
    });

    document.addEventListener('keydown', function (e) {
      if (!$('#modal').hidden) {
        if (e.key === 'Escape') closeConfirm();
        if (e.key === 'Enter') submit();
        return;
      }
      if ($('#screen-quiz').hidden) return;
      var n = parseInt(e.key, 10);
      if (n >= 1 && n <= 4) {
        var btn = document.querySelector('#q-opts .opt[data-pos="' + (n - 1) + '"]');
        if (btn) onPick(n - 1);
      } else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'Enter') goNext();
    });
  }

  /* ───────── 启动 ───────── */
  function boot() {
    // 工作人员重置本机作答记录：网址后加 ?reset=1
    if (/[?&]reset=1/.test(location.search)) {
      try { localStorage.removeItem(KEY); } catch (e) {}
    }

    initStars();
    bind();

    state = load();
    if (state && state.submitted && state.result) {
      showScreen('result');
      renderResult();
      return;
    }
    if (state && state.paper) {
      var un = firstUnanswered();
      state.idx = un === -1 ? state.idx : un;
      showScreen('quiz');
      renderQuestion();
      if (!storageOk) toast('浏览器禁用了本地存储，刷新后进度可能丢失');
      return;
    }
    showScreen('start');
  }

  boot();
})();
