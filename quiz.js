/* NISHLAB CRM — Academic Counsellor training: flashcards + 50-question quiz + marks.
   Loaded after crm.js. crm.js calls NLQUIZ.page(ctx) for the #/quiz route.
   Data: quizAttempts/{auto}  { uid, name, vis, ver, a:{questionId: chosenOptionIndex | -1}, secs, month, createdAt }
   Marks are always recomputed from the bank, so a stored score can never be edited by the student.
   Who can read: the student (own), the admin (all), a team leader (only attempts with vis == true). See FIRESTORE-RULES-QUIZ.md. */
(function () {
  "use strict";
  var BANK = window.NLQUIZ_BANK;
  if (!BANK) { window.NLQUIZ = { page: function (c) { c.view.innerHTML = '<div class="err-box">The quiz question bank did not load. Refresh the page.</div>'; } }; return; }

  var Q = BANK.questions, BY = {}, N = { course: 0, calls: 0 }, LET = "ABCD";
  Q.forEach(function (q) { BY[q.id] = q; N[q.sec]++; });
  var TOTAL = Q.length;
  var SEC = { course: "Course knowledge", calls: "Call situations", facts: "Quick facts", terms: "Engineering terms", scripts: "Call scripts" };
  /* study deck = the 50 quiz questions + extra study-only cards (never marked) */
  var CARDS = {}, DECK_ALL = [], DN = { course: 0, calls: 0, facts: 0, terms: 0, scripts: 0 };
  Q.forEach(function (q) { CARDS[q.id] = { id: q.id, sec: q.sec, ctx: q.ctx, f: q.q, b: q.o[q.a], why: q.why, src: q.src, call: q.sec === "calls" }; });
  (BANK.cards || []).forEach(function (c) { CARDS[c.id] = { id: c.id, sec: c.sec, f: c.f, b: c.b, src: c.src, call: c.sec === "scripts", term: c.sec === "terms" }; });
  Object.keys(CARDS).forEach(function (k) { DECK_ALL.push(k); DN[CARDS[k].sec]++; });
  var DTOTAL = DECK_ALL.length;
  var C = null, view = null, TIMER = null, KEYS = false;
  var ST = { tab: "home", mine: null, team: null, who: "", run: null, result: null, fc: null, rf: "all" };

  /* ---------- helpers ---------- */
  function esc(s) { return C.esc(s); }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function ids(sec) { return Q.filter(function (q) { return !sec || sec === "all" || q.sec === sec; }).map(function (q) { return q.id; }); }
  function mmss(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }
  function score(a) {
    var r = { course: 0, calls: 0, total: 0, answered: 0 };
    Q.forEach(function (q) { var v = a && a[q.id]; if (typeof v === "number" && v >= 0) { r.answered++; if (v === q.a) { r[q.sec]++; r.total++; } } });
    return r;
  }
  function pct(s) { return Math.round((s.total / TOTAL) * 100); }
  function band(p) { return p >= 80 ? { t: "Call-ready", c: "ok" } : p >= 60 ? { t: "Needs practice", c: "warn" } : { t: "Study again", c: "bad" }; }
  function chip(b) { return '<span class="chip ' + b.c + '">' + b.t + "</span>"; }
  function kp(n, t, c) { return '<div class="kpi ' + (c || "") + '"><b>' + n + "</b><small>" + t + "</small></div>"; }
  function srcLinks(q) { return q.src && q.src.length ? '<p class="small muted" style="margin-top:8px">Source: ' + q.src.map(function (s) { return '<a href="' + esc(s.u) + '" target="_blank" rel="noopener noreferrer"><u>' + esc(s.t) + "</u></a>"; }).join(" · ") + "</p>" : ""; }
  function ctxBlock(q) { return q.ctx ? '<p class="qz-ctx">' + esc(q.ctx) + "</p>" : ""; }
  function stop() { if (TIMER) { clearInterval(TIMER); TIMER = null; } }

  /* run progress survives an accidental refresh (this browser tab only) */
  function skey() { return "nlq-run-" + C.ME.uid; }
  function saveRun() { try { if (ST.run) sessionStorage.setItem(skey(), JSON.stringify(ST.run)); else sessionStorage.removeItem(skey()); } catch (e) {} }
  function loadRun() {
    try {
      var r = JSON.parse(sessionStorage.getItem(skey()) || "null");
      if (r && r.ver === BANK.version && r.order && r.order.length === TOTAL && r.order.every(function (id) { return BY[id]; })) return r;
    } catch (e) {}
    return null;
  }

  /* ---------- entry point (called by crm.js) ---------- */
  function page(ctx) {
    C = ctx; view = ctx.view; stop();
    if (!ST.run) ST.run = loadRun();
    if (ST.tab === "marks" && !C.MON) ST.tab = "home";
    render();
  }
  function render() {
    stop();
    var t = ST.tab;
    if (t === "study") return pageStudy();
    if (t === "guide") return pageGuide();
    if (t === "res") return pageRes();
    if (t === "quiz") return ST.run ? pageQuestion() : pageIntro();
    if (t === "result") return ST.result ? pageResult() : (ST.tab = "home", render());
    if (t === "marks" && C.MON) return pageMarks();
    return pageHome();
  }
  function go(t) { ST.tab = t; render(); window.scrollTo(0, 0); }
  function tabs() {
    var items = [["home", "Overview"], ["study", "Flashcards"], ["guide", "Sales guide"], ["res", "Resources"], ["quiz", "Take the quiz"]];
    if (C.MON) items.push(["marks", "Team marks"]);
    var cur = ST.tab === "result" ? "quiz" : ST.tab;
    return '<div class="stage-tabs" style="margin-bottom:14px" role="tablist">' + items.map(function (i) { return '<button type="button" data-tab="' + i[0] + '" aria-pressed="' + (cur === i[0]) + '">' + i[1] + "</button>"; }).join("") + "</div>";
  }
  function wireTabs() { Array.prototype.forEach.call(view.querySelectorAll("[data-tab]"), function (b) { b.onclick = function () { go(b.getAttribute("data-tab")); }; }); }
  function head(title, sub) { return '<div class="phead"><div><h1>' + title + "</h1><p>" + sub + "</p></div></div>" + tabs(); }
  function privacyLine() {
    return C.ADMIN ? "You can see every team member's marks under Team marks." :
      C.LEAD ? "Your marks are visible to you and the admin. You can see your Academic Counsellors' marks under Team marks." :
        "Your marks are visible to you, your team leader and the admin. Other interns cannot see them.";
  }

  /* ---------- Overview ---------- */
  async function loadMine() {
    var s = await C.db.collection("quizAttempts").where("uid", "==", C.ME.uid).get();
    ST.mine = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }).sort(function (a, b) { return ms(b) - ms(a); });
    return ST.mine;
  }
  function ms(x) { var d = C.toDate(x.createdAt); return d ? d.getTime() : Date.now(); }
  async function pageHome() {
    var resume = !!ST.run;
    view.innerHTML = head("Counsellor training quiz", "Learn the courses, then prove you can handle real calls. " + privacyLine()) +
      '<div class="kpis"><div class="kpi"><b>' + TOTAL + "</b><small>Questions</small></div>" +
      '<div class="kpi"><b>' + N.course + "</b><small>Course knowledge</small></div>" +
      '<div class="kpi"><b>' + N.calls + "</b><small>Call situations</small></div>" +
      '<div class="kpi"><b>' + DTOTAL + "</b><small>Flashcards to study</small></div></div>" +
      '<div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:18px"><button class="btn line" type="button" data-tab="study">Study the flashcards</button><button class="btn" type="button" data-tab="quiz">' + (resume ? "Resume your quiz" : "Take the quiz") + "</button></div>" +
      '<div class="card" id="mine"><h3 style="margin-bottom:10px">Your marks</h3><div class="spinner"></div></div>';
    wireTabs();
    try {
      var list = ST.mine || await loadMine();
      if (ST.tab !== "home" || !document.getElementById("mine")) return;
      document.getElementById("mine").innerHTML = '<h3 style="margin-bottom:10px">Your marks</h3>' + mineTable(list);
      Array.prototype.forEach.call(view.querySelectorAll("[data-att]"), function (b) {
        b.onclick = function () { var a = list.filter(function (x) { return x.id === b.getAttribute("data-att"); })[0]; if (a) { ST.result = { att: a, fresh: false }; ST.rf = "all"; go("result"); } };
      });
    } catch (e) { var el = document.getElementById("mine"); if (el) el.innerHTML = '<h3 style="margin-bottom:10px">Your marks</h3><div class="err-box">' + esc(C.friendly(e)) + "</div>"; }
  }
  function mineTable(list) {
    if (!list.length) return '<div class="empty">You have not taken the quiz yet. Study the flashcards first, then take it — your marks will show here.</div>';
    var sc = list.map(function (a) { return score(a.a); }), best = Math.max.apply(null, sc.map(function (s) { return s.total; })), latest = sc[0];
    return '<div class="kpis" style="margin-bottom:14px">' + kp(latest.total + "/" + TOTAL, "Latest score", pct(latest) >= 80 ? "ok" : pct(latest) >= 60 ? "warn" : "bad") + kp(best + "/" + TOTAL, "Best score", "ok") + kp(list.length, "Attempts") + kp(latest.course + " · " + latest.calls, "Latest: course · calls (of " + N.course + " each)") + "</div>" +
      '<div class="scroll-x"><table class="t"><tr><th>#</th><th>Date</th><th>Course /' + N.course + "</th><th>Calls /" + N.calls + "</th><th>Total /" + TOTAL + "</th><th>%</th><th>Time</th><th></th></tr>" +
      list.map(function (a, i) {
        var s = sc[i], p = pct(s);
        return "<tr><td>" + (list.length - i) + "</td><td>" + esc(C.when(a.createdAt)) + "</td><td>" + s.course + "</td><td>" + s.calls + "</td><td><b>" + s.total + "</b></td><td>" + p + "% " + chip(band(p)) + "</td><td>" + (a.secs ? mmss(a.secs) : "—") + '</td><td><button class="btn line sm" type="button" data-att="' + esc(a.id) + '">Review</button></td></tr>';
      }).join("") + "</table></div>";
  }

  /* ---------- Resources ---------- */
  function pageRes() {
    var R = BANK.resources || {}, cfg = (C.cfg && C.cfg()) || {}, seen = {}, refs = [];
    function a(u, t) { return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer"><u>' + esc(t) + "</u></a>"; }
    function list(rows) { return '<ul style="list-style:none;margin:0;padding:0">' + rows.map(function (r) { return '<li style="padding:9px 0;border-top:1px solid var(--line,#2a2a2a)"><b>' + a(r.u, r.t) + "</b>" + (r.v ? '<span class="small muted"> · ' + esc(r.v) + "</span>" : "") + (r.d ? '<p class="small muted" style="margin:3px 0 0">' + esc(r.d) + "</p>" : "") + "</li>"; }).join("") + "</ul>"; }
    var syl = (cfg.courses || []).filter(function (c) { return c.syl; }).map(function (c) { return { t: c.name, u: c.syl, d: "Syllabus PDF" }; });
    (BANK.questions || []).concat(BANK.cards || []).forEach(function (x) { (x.src || []).forEach(function (s) { if (!seen[s.u]) { seen[s.u] = 1; refs.push({ t: s.t, u: s.u }); } }); });
    var enrol = cfg.enrollLink ? [{ t: "Enrollment & payment page", u: cfg.enrollLink }] : null;
    var tools = (R.tools || []).map(function (x) { return enrol && x.u.indexOf("payments.") > -1 ? { t: x.t, u: cfg.enrollLink, d: x.d } : x; });
    function card(h, sub, body) { return '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:4px">' + h + "</h3>" + (sub ? '<p class="small muted" style="margin-bottom:8px">' + sub + "</p>" : "") + body + "</div>"; }
    view.innerHTML = head("Resources", "Saare links jo aapko calls me chahiye.") +
      ((R.demos || []).length ? card("Demo recordings", "Lead ko demo bhejna ho to yahan se link lo.", list(R.demos)) : "") +
      card("Tools", "Roz ke kaam ke links.", list(tools)) +
      card("Course pages", "Lead ko course ka page bhejna ho to yahan se link lo.", list(R.courses || [])) +
      (syl.length ? card("Syllabus PDFs", "CRM Settings ke Courses list se. Admin badle to yahan bhi badal jata hai.", list(syl)) : "") +
      card("Contact", esc(R.address || ""), list(R.contact || [])) +
      (refs.length ? card("Technical references", "Course ke terms samajhne ke liye (flashcards me bhi inhi ka source hai).", list(refs)) : "") +
      '<div class="row" style="gap:10px;flex-wrap:wrap"><button class="btn line" type="button" data-tab="guide">Sales guide</button><button class="btn" type="button" data-tab="study">Flashcards</button></div>';
    wireTabs();
  }

  /* ---------- Sales guide ---------- */
  function pageGuide() {
    var G = BANK.guide;
    if (!G) { view.innerHTML = head("Sales guide", "") + '<div class="empty">The sales guide did not load. Refresh the page.</div>'; wireTabs(); return; }
    function ol(a) { return '<ol class="small" style="margin:0 0 0 18px;line-height:1.85">' + a.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ol>"; }
    function ul(a, raw) { return '<ul class="small" style="margin:0 0 0 18px;line-height:1.85">' + a.map(function (x) { return "<li>" + (raw ? x : esc(x)) + "</li>"; }).join("") + "</ul>"; }
    view.innerHTML = head("Sales guide", "Course kaise sell karna hai: call flow, objections, closing. Fees as of " + esc(BANK.factsAsOf) + ".") +
      '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Golden rule: sahi course do, dabao mat</h3><p class="small" style="margin-bottom:10px">' + esc(G.rule) + "</p>" + ol(G.steps) + "</div>" +
      '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Kaun sa course kis lead ko</h3><p class="small muted" style="margin-bottom:10px">Quote karne se pehle current website fee list check karo.</p>' +
      '<div class="scroll-x"><table class="t"><tr><th>Course</th><th>Hours</th><th>Fee</th><th>Isme kya hai</th></tr>' +
      G.courses.map(function (r) { return "<tr><td><b>" + esc(r[0]) + "</b></td><td>" + esc(r[1]) + "</td><td>" + esc(r[2]) + "</td><td>" + esc(r[3]) + "</td></tr>"; }).join("") +
      '</table></div><p class="small muted" style="margin-top:10px">' + esc(G.courseNote) + "</p></div>" +
      '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Objection handling: kya bolna hai</h3><p class="small muted" style="margin-bottom:10px">Har objection me pehle acknowledge karo, phir jawab do. Behas mat karo.</p>' +
      '<div class="scroll-x"><table class="t"><tr><th>Lead bolta hai</th><th>Aap bolo</th></tr>' +
      G.objections.map(function (r) { return "<tr><td><b>" + esc(r[0]) + "</b></td><td>" + esc(r[1]) + "</td></tr>"; }).join("") + "</table></div></div>" +
      '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Close aur follow-up</h3>' + ul(G.close, true) + "</div>" +
      '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Kabhi mat bolo, kabhi mat karo</h3>' + ul(G.never) + "</div>" +
      '<div class="row" style="gap:10px;flex-wrap:wrap"><button class="btn line" type="button" data-tab="study">Practise with flashcards</button><button class="btn" type="button" data-tab="quiz">Take the quiz</button></div>';
    wireTabs();
  }

  /* ---------- Flashcards ---------- */
  function fcDeck(filter) { return DECK_ALL.filter(function (id) { return !filter || filter === "all" || CARDS[id].sec === filter; }); }
  function pageStudy() {
    if (!ST.fc) ST.fc = { filter: "all", deck: fcDeck("all"), i: 0, flip: false };
    var f = ST.fc, id = f.deck[f.i], q = CARDS[id];
    var filters = [["all", "All " + DTOTAL], ["course", "Course " + DN.course], ["calls", "Call situations " + DN.calls], ["facts", "Quick facts " + DN.facts], ["terms", "Engineering terms " + DN.terms], ["scripts", "Call scripts " + DN.scripts]];
    view.innerHTML = head("Flashcards", "Read the question, think of your answer, then flip the card. Use ← → keys and Space on a computer.") +
      '<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px">' + filters.map(function (x) { return '<button type="button" class="chip' + (f.filter === x[0] ? " hot" : "") + '" data-fcf="' + x[0] + '" style="cursor:pointer">' + x[1] + "</button>"; }).join("") + '<button type="button" class="chip" id="fcShuffle" style="cursor:pointer">🔀 Shuffle</button></div>' +
      '<p class="small muted" style="margin-bottom:8px">Card ' + (f.i + 1) + " of " + f.deck.length + " · " + SEC[q.sec] + "</p>" +
      '<button type="button" class="fc-card' + (f.flip ? " back" : "") + '" id="fcCard" aria-label="Flip card">' +
      (f.flip ?
        '<span class="mono">Answer</span><div class="fc-body">' + ctxBlock(q) + "<p><b>" + esc(q.b) + "</b></p>" + (q.why ? "<p class=\"muted\" style=\"margin-top:10px\">" + esc(q.why) + "</p>" : "") + srcLinks(q) + "</div>" :
        '<span class="mono">' + (q.call ? "What do you say?" : q.term ? "Term" : q.sec === "facts" ? "Fact" : "Question") + '</span><div class="fc-body">' + ctxBlock(q) + "<p><b>" + esc(q.f) + '</b></p><p class="small muted" style="margin-top:14px">Tap to flip</p></div>') +
      "</button>" +
      '<div class="row" style="gap:10px;margin-top:14px;justify-content:center"><button class="btn line" type="button" id="fcPrev"' + (f.i === 0 ? " disabled" : "") + '>← Previous</button><button class="btn line" type="button" id="fcFlip">Flip</button><button class="btn" type="button" id="fcNext"' + (f.i >= f.deck.length - 1 ? " disabled" : "") + ">Next →</button></div>";
    wireTabs();
    function again() { pageStudy(); var c = document.getElementById("fcCard"); if (c) c.focus({ preventScroll: true }); }
    Array.prototype.forEach.call(view.querySelectorAll("[data-fcf]"), function (b) { b.onclick = function () { var k = b.getAttribute("data-fcf"); ST.fc = { filter: k, deck: fcDeck(k), i: 0, flip: false }; pageStudy(); }; });
    document.getElementById("fcShuffle").onclick = function () { f.deck = shuffle(f.deck); f.i = 0; f.flip = false; pageStudy(); };
    document.getElementById("fcCard").onclick = document.getElementById("fcFlip").onclick = function () { f.flip = !f.flip; again(); };
    document.getElementById("fcPrev").onclick = function () { if (f.i > 0) { f.i--; f.flip = false; again(); } };
    document.getElementById("fcNext").onclick = function () { if (f.i < f.deck.length - 1) { f.i++; f.flip = false; again(); } };
    if (!KEYS) {
      KEYS = true;
      document.addEventListener("keydown", function (e) {
        if (ST.tab !== "study" || !document.getElementById("fcCard") || /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "")) return;
        var b = e.key === "ArrowRight" ? "fcNext" : e.key === "ArrowLeft" ? "fcPrev" : null;
        if (b) { e.preventDefault(); var el = document.getElementById(b); if (el && !el.disabled) el.click(); }
        else if (e.key === " " && document.activeElement !== document.getElementById("fcCard")) { e.preventDefault(); document.getElementById("fcFlip").click(); }
      });
    }
  }

  /* ---------- Quiz ---------- */
  function pageIntro() {
    view.innerHTML = head("Take the quiz", "No hints and no answers until you finish. " + privacyLine()) +
      '<div class="card"><h3 style="margin-bottom:10px">How it works</h3><ul class="small" style="margin:0 0 16px 18px;line-height:1.8">' +
      "<li><b>" + TOTAL + " questions</b>: " + N.course + " on the courses, then " + N.calls + " call situations (objections and closing).</li>" +
      "<li>One correct answer for each. You can go back and change an answer before you submit.</li>" +
      "<li>1 mark per correct answer, no negative marking. You get " + N.course + " + " + N.calls + " = " + TOTAL + " marks.</li>" +
      "<li>You see your marks and every correct answer straight after you submit. Every attempt is saved.</li>" +
      "<li>80% and above is <b>Call-ready</b>, 60–79% is <b>Needs practice</b>, below 60% is <b>Study again</b>.</li></ul>" +
      '<button class="btn" type="button" id="qzStart">Start the quiz</button></div>';
    wireTabs();
    document.getElementById("qzStart").onclick = function () { startRun(); };
  }
  function startRun() {
    var opt = {};
    Q.forEach(function (q) { opt[q.id] = shuffle([0, 1, 2, 3]); });
    ST.run = { ver: BANK.version, order: shuffle(ids("course")).concat(shuffle(ids("calls"))), opt: opt, ans: {}, i: 0, t0: Date.now() };
    saveRun(); ST.tab = "quiz"; render(); window.scrollTo(0, 0);
  }
  function pageQuestion() {
    var r = ST.run;
    if (r.i >= TOTAL) return pageReview();
    var id = r.order[r.i], q = BY[id], opts = r.opt[id], answered = Object.keys(r.ans).length;
    view.innerHTML = head("Quiz", SEC[q.sec] + " · answer all " + TOTAL + " questions, then submit.") +
      '<div class="card qz-card"><div class="qz-top"><span class="chip hot">' + SEC[q.sec] + "</span><b>Question " + (r.i + 1) + " of " + TOTAL + '</b><span class="mono" id="qzT" title="Time since you started">⏱ ' + mmss((Date.now() - r.t0) / 1000) + "</span></div>" +
      '<div class="qz-bar" aria-hidden="true"><i style="width:' + Math.round((answered / TOTAL) * 100) + '%"></i></div>' +
      ctxBlock(q) + '<h2 class="qz-q">' + esc(q.q) + '</h2><div class="qz-opts" role="radiogroup" aria-label="Answers">' +
      opts.map(function (oi, pos) {
        var on = r.ans[id] === oi;
        return '<button type="button" class="qz-opt' + (on ? " on" : "") + '" role="radio" aria-checked="' + on + '" data-o="' + oi + '"><span class="qz-l">' + LET[pos] + "</span><span>" + esc(q.o[oi]) + "</span></button>";
      }).join("") + "</div>" +
      '<div class="row" style="gap:10px;margin-top:16px;justify-content:space-between"><button class="btn line" type="button" id="qzPrev"' + (r.i === 0 ? " disabled" : "") + '>← Previous</button><button class="btn" type="button" id="qzNext">' + (r.i === TOTAL - 1 ? "Review &amp; submit" : "Next →") + "</button></div></div>" +
      '<div class="card" style="margin-top:14px"><p class="small muted" style="margin-bottom:8px">Jump to a question — filled = answered</p><div class="qz-map">' +
      r.order.map(function (x, i) { return '<button type="button" data-j="' + i + '" class="' + (i === r.i ? "cur " : "") + (r.ans[x] != null ? "done" : "") + '" aria-label="Question ' + (i + 1) + '">' + (i + 1) + "</button>"; }).join("") + "</div></div>";
    wireTabs();
    Array.prototype.forEach.call(view.querySelectorAll("[data-o]"), function (b) {
      b.onclick = function () { r.ans[id] = +b.getAttribute("data-o"); saveRun(); pageQuestion(); };
    });
    Array.prototype.forEach.call(view.querySelectorAll("[data-j]"), function (b) { b.onclick = function () { r.i = +b.getAttribute("data-j"); saveRun(); pageQuestion(); window.scrollTo(0, 0); }; });
    document.getElementById("qzPrev").onclick = function () { if (r.i > 0) { r.i--; saveRun(); pageQuestion(); window.scrollTo(0, 0); } };
    document.getElementById("qzNext").onclick = function () { r.i++; saveRun(); pageQuestion(); window.scrollTo(0, 0); };
    TIMER = setInterval(function () { var t = document.getElementById("qzT"); if (!t) { stop(); return; } t.textContent = "⏱ " + mmss((Date.now() - r.t0) / 1000); }, 1000);
  }
  function pageReview() {
    var r = ST.run, missing = r.order.map(function (x, i) { return r.ans[x] == null ? i : -1; }).filter(function (i) { return i >= 0; });
    view.innerHTML = head("Review and submit", "Check for blanks. After you submit you cannot change this attempt.") +
      '<div class="card"><h3>' + (TOTAL - missing.length) + " of " + TOTAL + " answered</h3>" +
      (missing.length ? '<p class="muted" style="margin:8px 0 10px">Not answered yet — tap a number to go to it:</p><div class="qz-map">' + missing.map(function (i) { return '<button type="button" data-j="' + i + '">' + (i + 1) + "</button>"; }).join("") + "</div>" : '<p class="muted" style="margin-top:8px">Every question is answered.</p>') +
      '<div id="qzMsg"></div><div class="row" style="gap:10px;margin-top:16px"><button class="btn line" type="button" id="qzBack">← Back to questions</button><button class="btn" type="button" id="qzSubmit">Submit my answers</button></div></div>';
    wireTabs();
    Array.prototype.forEach.call(view.querySelectorAll("[data-j]"), function (b) { b.onclick = function () { r.i = +b.getAttribute("data-j"); saveRun(); pageQuestion(); window.scrollTo(0, 0); }; });
    document.getElementById("qzBack").onclick = function () { r.i = TOTAL - 1; saveRun(); pageQuestion(); };
    document.getElementById("qzSubmit").onclick = async function () {
      var b = this;
      if (missing.length && !confirm(missing.length + " question" + (missing.length > 1 ? "s are" : " is") + " blank and will score 0. Submit anyway?")) return;
      b.disabled = true; b.textContent = "Saving…";
      var a = {}; Q.forEach(function (q) { a[q.id] = typeof r.ans[q.id] === "number" ? r.ans[q.id] : -1; });
      var doc = { uid: C.ME.uid, name: C.ME.name || C.ME.email || "", vis: C.ME.leadVisible === true, ver: BANK.version, a: a, secs: Math.round((Date.now() - r.t0) / 1000), month: C.month, createdAt: C.FV.serverTimestamp() };
      try {
        var ref = await C.db.collection("quizAttempts").add(doc);
        ST.run = null; saveRun(); ST.mine = null; ST.team = null; ST.rf = "all";
        ST.result = { att: Object.assign({ id: ref.id }, doc, { createdAt: new Date() }), fresh: true };
        go("result");
      } catch (e) {
        b.disabled = false; b.textContent = "Submit my answers";
        var m = document.getElementById("qzMsg");
        if (m) m.innerHTML = '<div class="err-box" style="margin-top:12px">Could not save your marks: ' + esc(C.friendly(e)) + ". Your answers are still here — tap Submit again. If it keeps failing, tell the admin to publish the quiz rules.</div>";
      }
    };
  }

  /* ---------- Result / review ---------- */
  function reviewList(a, filter) {
    var rows = Q.filter(function (q) {
      var v = a[q.id], ok = v === q.a, blank = !(typeof v === "number" && v >= 0);
      return filter === "wrong" ? (!ok && !blank) : filter === "blank" ? blank : filter === "right" ? ok : true;
    });
    if (!rows.length) return '<div class="empty">Nothing to show for this filter.</div>';
    return rows.map(function (q) {
      var v = a[q.id], ok = v === q.a, blank = !(typeof v === "number" && v >= 0), n = Q.indexOf(q) + 1;
      return '<div class="card qz-rev ' + (ok ? "ok" : "bad") + '"><p class="small muted">' + SEC[q.sec] + " · #" + n + " · " + (ok ? "✔ Correct" : blank ? "✖ Not answered" : "✖ Wrong") + "</p>" + ctxBlock(q) + "<p><b>" + esc(q.q) + "</b></p>" +
        (ok ? "" : '<p class="small" style="margin-top:8px"><span class="muted">Your answer:</span> ' + (blank ? "—" : esc(q.o[v])) + "</p>") +
        '<p class="small" style="margin-top:4px"><span class="muted">Correct answer:</span> <b>' + esc(q.o[q.a]) + "</b></p><p class=\"small muted\" style=\"margin-top:6px\">" + esc(q.why) + "</p>" + srcLinks(q) + "</div>";
    }).join("");
  }
  function pageResult() {
    var R = ST.result, a = R.att, s = score(a.a), p = pct(s), b = band(p);
    var f = [["all", "All"], ["wrong", "Wrong"], ["blank", "Not answered"], ["right", "Correct"]];
    view.innerHTML = head(R.fresh ? "Your marks" : "Attempt review", (R.fresh ? "Saved. " : esc(C.when(a.createdAt)) + " · ") + privacyLine()) +
      '<div class="kpis">' + kp(s.total + "/" + TOTAL, "Total marks · " + p + "%", b.c) + kp(s.course + "/" + N.course, "Course knowledge") + kp(s.calls + "/" + N.calls, "Call situations") + kp(a.secs ? mmss(a.secs) : "—", "Time taken") + "</div>" +
      '<div class="card" style="margin-bottom:14px"><p>' + chip(b) + ' <span class="muted">' +
      (p >= 80 ? "Strong result. You are ready for live calls — keep your objection answers sharp." : p >= 60 ? "Good start. Re-study the flashcards for the questions you missed below and retake." : "Study the flashcards again, focus on the questions you missed, then retake.") + '</span></p></div>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px">' + f.map(function (x) { return '<button type="button" class="chip' + (ST.rf === x[0] ? " hot" : "") + '" data-rf="' + x[0] + '" style="cursor:pointer">' + x[1] + "</button>"; }).join("") + '<button class="btn sm" type="button" id="rtStudy" style="margin-left:auto">Study flashcards</button><button class="btn sm" type="button" id="rtRetake">Retake the quiz</button></div>' +
      '<div id="rv">' + reviewList(a.a, ST.rf) + "</div>";
    wireTabs();
    Array.prototype.forEach.call(view.querySelectorAll("[data-rf]"), function (x) { x.onclick = function () { ST.rf = x.getAttribute("data-rf"); pageResult(); }; });
    document.getElementById("rtStudy").onclick = function () { go("study"); };
    document.getElementById("rtRetake").onclick = function () { ST.tab = "quiz"; ST.run = null; saveRun(); startRun(); };
  }

  /* ---------- Team marks (admin + team leaders) ---------- */
  async function loadTeam() {
    if (!C.MON) throw new Error("Only the admin and team leaders can see team marks.");
    var q = C.db.collection("quizAttempts"); if (!C.ADMIN) q = q.where("vis", "==", true);
    var s = await q.get(); ST.team = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    return ST.team;
  }
  async function pageMarks() {
    view.innerHTML = head("Team marks", C.ADMIN ? "Marks of every team member. Interns cannot see each other's marks." : "Marks of your Academic Counsellors. Interns cannot see each other's marks.") + '<div class="spinner"></div>';
    wireTabs();
    var list;
    try { list = ST.team || await loadTeam(); } catch (e) { if (ST.tab === "marks") view.innerHTML = head("Team marks", "") + '<div class="err-box">' + esc(C.friendly(e)) + "</div>"; wireTabs(); return; }
    if (ST.tab !== "marks") return;
    if (ST.who) return pageMember(ST.who, list);
    var by = {}; list.forEach(function (a) { (by[a.uid] = by[a.uid] || []).push(a); });
    var people = C.members().filter(function (u) { return C.ADMIN || u.id !== C.ME.uid; });
    Object.keys(by).forEach(function (uid) { if (!people.some(function (u) { return u.id === uid; }) && C.ADMIN) people.push({ id: uid, name: by[uid][0].name || "Unknown" }); });
    var rows = people.map(function (u) {
      var at = (by[u.id] || []).sort(function (x, y) { return ms(y) - ms(x); }), sc = at.map(function (x) { return score(x.a); });
      var best = sc.length ? sc.reduce(function (m, s) { return s.total > m.total ? s : m; }, sc[0]) : null;
      return { u: u, n: at.length, latest: sc[0] || null, best: best, last: at[0] ? at[0].createdAt : null };
    }).sort(function (x, y) { return (y.best ? y.best.total : -1) - (x.best ? x.best.total : -1) || String(x.u.name).localeCompare(String(y.u.name)); });
    var taken = rows.filter(function (r) { return r.n; }), avg = taken.length ? Math.round(taken.reduce(function (a, r) { return a + pct(r.best); }, 0) / taken.length) : 0;
    var weak = missed(by, people);
    view.innerHTML = head("Team marks", C.ADMIN ? "Marks of every team member. Interns cannot see each other's marks." : "Marks of your Academic Counsellors. Interns cannot see each other's marks.") +
      '<div class="kpis">' + kp(taken.length + "/" + rows.length, "Have taken the quiz") + kp(rows.length - taken.length, "Not attempted yet", rows.length - taken.length ? "warn" : "ok") + kp(taken.length ? avg + "%" : "—", "Average of best scores") + kp(taken.filter(function (r) { return pct(r.best) >= 80; }).length, "Call-ready (80%+)", "ok") + "</div>" +
      '<div class="card"><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Attempts</th><th>Latest</th><th>Best</th><th>Best: course /' + N.course + "</th><th>Best: calls /" + N.calls + "</th><th>Level</th><th>Last taken</th></tr>" +
      (rows.map(function (r) {
        return '<tr><td><a href="#" data-who="' + esc(r.u.id) + '"><b>' + esc(r.u.name) + "</b></a>" + (r.u.isLead ? ' <span class="chip">leader</span>' : "") + "</td><td>" + r.n + "</td>" +
          (r.n ? "<td>" + r.latest.total + "/" + TOTAL + "</td><td><b>" + r.best.total + "/" + TOTAL + "</b> (" + pct(r.best) + "%)</td><td>" + r.best.course + "</td><td>" + r.best.calls + "</td><td>" + chip(band(pct(r.best))) + "</td><td>" + esc(C.when(r.last)) + "</td>" : '<td colspan="6" class="muted">Not attempted</td>') + "</tr>";
      }).join("") || '<tr><td colspan="8" class="muted">No team members to show yet.</td></tr>') + "</table></div>" +
      '<p class="small muted" style="margin-top:10px">Open a name to see which questions that person missed. Only people marked as Academic Counsellors on the Team page appear for team leaders.</p></div>' +
      (weak.length ? '<div class="card" style="margin-top:14px"><h3 style="margin-bottom:4px">Most-missed questions</h3><p class="small muted" style="margin-bottom:10px">Based on each person\'s latest attempt. Train on these first.</p><ol style="margin:0 0 0 18px;line-height:1.7">' + weak.map(function (w) { return "<li><b>" + esc(w.q.q) + '</b> <span class="muted small">— ' + w.miss + " of " + w.of + " got it wrong · " + SEC[w.q.sec] + "</span></li>"; }).join("") + "</ol></div>" : "");
    wireTabs();
    Array.prototype.forEach.call(view.querySelectorAll("[data-who]"), function (x) { x.onclick = function (e) { e.preventDefault(); ST.who = x.getAttribute("data-who"); ST.rf = "wrong"; pageMarks(); window.scrollTo(0, 0); }; });
  }
  function missed(by, people) {
    var count = {}, of = 0;
    people.forEach(function (u) {
      var at = (by[u.id] || []).sort(function (x, y) { return ms(y) - ms(x); })[0]; if (!at) return; of++;
      Q.forEach(function (q) { if (at.a[q.id] !== q.a) count[q.id] = (count[q.id] || 0) + 1; });
    });
    return Object.keys(count).map(function (id) { return { q: BY[id], miss: count[id], of: of }; }).filter(function (w) { return w.miss >= 2; }).sort(function (x, y) { return y.miss - x.miss; }).slice(0, 8);
  }
  function pageMember(uid, list) {
    var u = C.members().filter(function (x) { return x.id === uid; })[0] || { name: "", id: uid };
    var at = list.filter(function (a) { return a.uid === uid; }).sort(function (x, y) { return ms(y) - ms(x); });
    var name = u.name || (at[0] && at[0].name) || "Team member";
    var f = [["wrong", "Wrong"], ["blank", "Not answered"], ["right", "Correct"], ["all", "All"]];
    view.innerHTML = head(esc(name), "Every attempt, and the questions missed in the latest one.") +
      '<p style="margin-bottom:14px"><button class="btn line sm" type="button" id="mBack">← All team marks</button></p>' +
      (at.length ? '<div class="card" style="margin-bottom:14px"><div class="scroll-x"><table class="t"><tr><th>#</th><th>Date</th><th>Course</th><th>Calls</th><th>Total</th><th>Time</th></tr>' + at.map(function (a, i) { var s = score(a.a); return "<tr><td>" + (at.length - i) + "</td><td>" + esc(C.when(a.createdAt)) + "</td><td>" + s.course + "/" + N.course + "</td><td>" + s.calls + "/" + N.calls + "</td><td><b>" + s.total + "/" + TOTAL + "</b> (" + pct(s) + "%)</td><td>" + (a.secs ? mmss(a.secs) : "—") + "</td></tr>"; }).join("") + "</table></div></div>" +
        '<h3 style="margin-bottom:8px">Latest attempt</h3><div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">' + f.map(function (x) { return '<button type="button" class="chip' + (ST.rf === x[0] ? " hot" : "") + '" data-rf="' + x[0] + '" style="cursor:pointer">' + x[1] + "</button>"; }).join("") + "</div>" + reviewList(at[0].a, ST.rf) :
        '<div class="empty">' + esc(name) + " has not taken the quiz yet.</div>");
    wireTabs();
    document.getElementById("mBack").onclick = function () { ST.who = ""; pageMarks(); };
    Array.prototype.forEach.call(view.querySelectorAll("[data-rf]"), function (x) { x.onclick = function () { ST.rf = x.getAttribute("data-rf"); pageMember(uid, list); }; });
  }

  window.NLQUIZ = { page: page, bank: BANK, score: score };
})();
