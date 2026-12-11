/* NISHLAB CRM — counsellor + admin lead desk
   Firebase project: nishlab-lms (same logins as the LMS)
   Collections: leads/{phoneDigits}, leads/{id}/activity/{auto}, crm/config, users/{uid}  */
(function () {
  "use strict";
  var auth = firebase.auth(), db = firebase.firestore(), FV = firebase.firestore.FieldValue;
  var view = document.getElementById("view");
  var ME = null, ADMIN = false, LEADS = [], TEAM = [], CFG = null, OPEN_ID = null, LIMIT = 150;
  var F = { q: "", stage: "open", source: "", course: "", who: "", sort: "due" };
  /* clean URLs: /crm/leads, /crm/team ... (no # and no .html). BASE is "/crm/" on the LMS host and "/" on a dedicated CRM host. */
  var BASE = location.pathname.indexOf("/crm/") === 0 ? "/crm/" : "/";
  var ROUTES = ["today", "leads", "add", "import", "team", "settings", "interns", "performance", "attendance", "assign", "payouts", "report", "member", "quiz", "workshop"];
  var ALL = [], INTERNS = [], PEOPLE = [], PMAP = {}, EMAP = {};
  var LEAD = false, MON = false, ALLLEADS = [], MEMBER = "", SESS = [], ASESS = [], PM = "", TICK = null, PAY = { stipend: 0, commission: 0, pct: 0 };
  var IF = { q: "", st: "all", role: "" };
  var HIRE = [{ k: "applied", t: "Applied" }, { k: "screening", t: "Interview" }, { k: "selected", t: "Selected" }, { k: "joined", t: "Joined" }, { k: "rejected", t: "Rejected" }];
  function isIntern(l) { return l.kind ? l.kind === "intern" : l.course === "Intern / Counsellor applicant"; }
  /* students and trainers (from the LMS users list) are not leads */
  function isPerson(l) { return l.kind === "student" || l.kind === "trainer"; }
  function last10(s) { return String(s || "").replace(/\D/g, "").slice(-10); }
  function knownPerson(id, email) { return PMAP[last10(id)] || (email && EMAP[String(email).toLowerCase()]) || ""; }
  /* Admin: match every lead against LMS students/trainers and move matches out of Leads. Runs on each admin load. */
  async function syncPeople() {
    try {
      var us = await db.collection("users").where("role", "in", ["student", "trainer"]).get();
      PMAP = {}; EMAP = {};
      us.docs.forEach(function (d) { var u = d.data(); if (u.phone) PMAP[last10(u.phone)] = u.role; if (u.email) EMAP[String(u.email).toLowerCase()] = u.role; });
      var hits = ALL.filter(function (l) { var k = knownPerson(l.id, l.email); return k && l.kind !== k; });
      if (!hits.length) return;
      for (var i = 0; i < hits.length; i += 400) {
        var b = db.batch();
        hits.slice(i, i + 400).forEach(function (l) { b.update(db.doc("leads/" + l.id), { kind: knownPerson(l.id, l.email), prevKind: l.kind || "lead", updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: ME.uid }); });
        await b.commit();
      }
      toast(hits.length + " student/trainer" + (hits.length > 1 ? "s" : "") + " moved out of Leads");
    } catch (e) {}
  }
  function toPath(r) { var k = String(r).replace(/^#\/?/, ""), mm = k.match(/^member\/([\w-]+)$/); if (mm) return BASE + "member/" + mm[1]; return BASE + (ROUTES.indexOf(k) >= 0 ? k : "today"); }
  function curKey() {
    var p = location.pathname; if (p.indexOf(BASE) === 0) p = p.slice(BASE.length);
    p = p.replace(/\/+$/, "").replace(/\.html$/, "");
    var mm = p.match(/^member\/([\w-]+)$/); if (mm) { MEMBER = mm[1]; return "member"; }
    return ROUTES.indexOf(p) >= 0 ? p : "today";
  }
  function curHash() { var k = curKey(); return k === "today" ? "#/" : "#/" + k; }
  function normalizeUrl() {
    var h = location.hash;
    if (h && h.indexOf("#/") === 0) history.replaceState(null, "", toPath(h));
    else if (curKey() === "member") return;
    else { var want = toPath("#/" + (curKey() === "today" ? "" : curKey())); if (location.pathname !== want) history.replaceState(null, "", want + location.search); }
  }
  function fixLinks(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('a[href^="#/"]'), function (a) {
      var r = a.getAttribute("href"); a.setAttribute("data-r", r); a.setAttribute("href", toPath(r));
    });
  }
  function nav(r) { history.pushState(null, "", toPath(r)); route(); }
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[data-r]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault(); nav(a.getAttribute("data-r"));
  });

  var STAGES = [
    { k: "new", t: "New" }, { k: "noanswer", t: "No answer" }, { k: "interested", t: "Interested" },
    { k: "demo", t: "Demo booked" }, { k: "followup", t: "Follow-up" }, { k: "converted", t: "Converted" }, { k: "lost", t: "Lost" }
  ];
  var SOURCES = ["WhatsApp ad", "Instagram", "Facebook", "Website", "Enrollment form", "UrbanPro", "Workshop page", "Referral", "College / TPO", "Walk-in", "Other"];
  var LOST = ["Fees too high", "Not interested", "Joined another institute", "Wrong number", "Not reachable (many tries)", "Timing doesn't suit", "Other"];
  var DEFAULT_CFG = {
    enrollLink: "https://payments.nishlabcreations.online",
    workshopLink: "https://workshop.nishlabcreations.online",
    incentive: 0,
    courses: [
      { name: "AutoCAD Complete", fee: 5999, syl: "https://drive.google.com/file/d/1HU46gsEoBagHzHntvGwjmJasJbWcudo8/view?usp=sharing" }, { name: "SolidWorks Complete", fee: 7999, syl: "https://drive.google.com/file/d/1uFQBOYIgMBx5kQAQkJNtor7cQ6oUddMt/view?usp=sharing" },
      { name: "Advanced SolidWorks – SPM Design Engineering", fee: 15000, syl: "https://drive.google.com/file/d/1UmmQQiuUoVZDHx9VuQEC6KZeqj_Ym5LH/view?usp=sharing" }, { name: "ANSYS Complete", fee: 11999, syl: "https://drive.google.com/file/d/1x1W4J-pq3jaGF3mhKsJwqvT3ct70yQdv/view?usp=sharing" },
      { name: "CATIA V5", fee: 7999, syl: "https://drive.google.com/file/d/1YofvzZepHbEbgvFY7-jlsLGO1sjYCmlG/view?usp=sharing" }, { name: "Creo Parametric", fee: 9999 }, { name: "Fusion 360", fee: 5999 },
      { name: "AutoCAD + SolidWorks Workshop (19–20 Dec)", fee: 750 }, { name: "KeyShot", fee: 3999 }, { name: "Python for Engineers", fee: 3999 }, { name: "Advanced Excel / VBA", fee: 3999 }
    ],
    templates: [
      { t: "Pehla message", b: "Hi {name} 👋 Main {me}, NISHLAB CREATIONS se. Aapne {course} course ke baare me enquiry ki thi. Kya abhi 5 minute baat kar sakte hain? Course, timing aur fees sab samjha denge." },
      { t: "Call nahi laga", b: "Hi {name}, humne aapko {course} course ke liye call kiya tha par baat nahi ho payi. Aapko kab call karein? Ya koi sawaal ho to yahin WhatsApp pe pooch lijiye 🙂" },
      { t: "Fees + enroll link", b: "Hi {name}, {course} ki fees {fee} hai (one-time). Live online classes, recordings, daily assignments aur certificate included hain.\nEnroll karne ke liye: {link}" },
      { t: "Demo reminder", b: "Hi {name}, aapka NISHLAB free demo aaj hai. Apna time confirm kar dijiye, hum Google Meet link bhej denge." },
      { t: "Follow-up", b: "Hi {name}, {course} ke baare me kuch socha? Nayi batch jald start ho rahi hai aur seats limited hain. Koi sawaal ho to bataiye 🙂" },
      { t: "Workshop: opening", b: "Hello {name}, thank you for enquiring about the Nishlab Creations 2-Day Practical AutoCAD & SolidWorks Workshop. May I know your engineering branch, college and current year of study?" },
      { t: "Workshop: details", b: "Hi {name}, the live online workshop gives practical exposure to 2D drafting, 3D modelling, part modelling, assemblies, drawings and professional CAD workflows. The workshop fee is ₹750. The schedule, inclusions and certificate eligibility are shared before payment." },
      { t: "Workshop: payment link", b: "Hi {name}, here is the official registration and secure payment link: {wslink}\nYour seat is confirmed only after the payment is successfully verified." },
      { t: "Payment reminder", b: "Hi {name}, aapki {course} seat hold pe hai. Payment complete karne ke liye: {link}\nPayment ke baad screenshot form me upload kar dijiye." }
    ]
  };

  /* ---------- helpers ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function addDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return ymd(d); }
  function month() { return today().slice(0, 7); }
  function money(n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); }
  function toDate(t) { return !t ? null : t.toDate ? t.toDate() : t.seconds ? new Date(t.seconds * 1000) : new Date(t); }
  function when(t) {
    var d = toDate(t); if (!d) return "";
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }
  function dayLabel(s) {
    if (!s) return "";
    var t = today();
    if (s < t) return '<span class="due-bad">Overdue · ' + esc(shortDate(s)) + "</span>";
    if (s === t) return '<span class="due-today">Today</span>';
    if (s === addDays(1)) return "Tomorrow";
    return esc(shortDate(s));
  }
  function shortDate(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString("en-IN", { day: "numeric", month: "short" }); }
  function digits(p) {
    var d = String(p || "").replace(/\D/g, "");
    if (d.length === 11 && d[0] === "0") d = "91" + d.slice(1);
    if (d.length === 10) d = "91" + d;
    return d.length >= 11 && d.length <= 15 ? d : "";
  }
  function prettyPhone(d) { return d && d.indexOf("91") === 0 && d.length === 12 ? "+91 " + d.slice(2, 7) + " " + d.slice(7) : "+" + d; }
  function stageName(k) { var s = STAGES.filter(function (x) { return x.k === k; })[0]; return s ? s.t : k; }
  function isOpen(l) { return l.stage !== "converted" && l.stage !== "lost" && !(l.ws === true && l.wsPay === "verified"); }
  function first(n) { return String(n || "").trim().split(/\s+/)[0] || ""; }
  function sylOf(course) { var c = (CFG.courses || []).filter(function (x) { return x.name === course; })[0]; return c && c.syl ? c.syl : ""; }
  function sylMsg(l, course) {
    return "Hi " + (first(l.name) || "") + ", " + course + " ka detailed syllabus yahan hai:\n" + sylOf(course) + "\n\nKoi bhi doubt ho toh pooch sakte ho. – " + first(ME.name) + ", NISHLAB CREATIONS";
  }
  function sendSyllabus(id, course) {
    var l = ALL.filter(function (x) { return x.id === id; })[0]; if (!l || !course || !sylOf(course)) return false;
    window.open(waLink(l, sylMsg(l, course)), "_blank", "noopener");
    patch(id, contactData(l)).catch(function () {});
    log(id, "whatsapp", "Sent syllabus: " + course).catch(function () {});
    return true;
  }
  function feeOf(course) { var c = (CFG.courses || []).filter(function (x) { return x.name === course; })[0]; return c ? money(c.fee) : ""; }
  function toast(t, bad) {
    var el = document.createElement("div"); el.className = "toast" + (bad ? " err" : ""); el.textContent = t;
    document.body.appendChild(el); setTimeout(function () { el.remove(); }, bad ? 5000 : 2600);
  }
  function friendly(e) {
    var c = (e && e.code) || "";
    if (/permission-denied/.test(c)) return "Permission denied. If you are the admin, publish the latest Firestore rules (firestore.rules in the LMS repo).";
    if (/unavailable|network/.test(c)) return "No internet connection. Try again.";
    return (e && e.message) || "Something went wrong.";
  }
  function teamName(uid) { if (!uid) return "Unassigned"; if (uid === ME.uid) return ME.name || "Me"; var u = TEAM.filter(function (x) { return x.id === uid; })[0]; return u ? u.name : "Unknown"; }
  function fill(tpl, l) {
    return tpl.replace(/\{name\}/g, first(l.name) || "")
      .replace(/\{course\}/g, l.course || "CAD/CAE")
      .replace(/\{fee\}/g, feeOf(l.course) || "")
      .replace(/\{link\}/g, CFG.enrollLink || "")
      .replace(/\{wslink\}/g, CFG.workshopLink || DEFAULT_CFG.workshopLink)
      .replace(/\{syllabus\}/g, sylOf(l.course))
      .replace(/\{me\}/g, first(ME.name));
  }
  function waLink(l, text) { return "https://wa.me/" + l.id + (text ? "?text=" + encodeURIComponent(text) : ""); }
  function activeTeam() { return TEAM.filter(function (u) { return u.role === "counsellor" && u.isApproved && u.crmActive !== false; }); }
  function openCounts() {
    var m = {}; activeTeam().forEach(function (u) { m[u.id] = 0; });
    ALLLEADS.forEach(function (l) { if (isOpen(l) && m[l.assignedTo] != null) m[l.assignedTo]++; });
    return m;
  }
  function pickLeastLoaded(m) {
    var best = "", n = Infinity;
    Object.keys(m).forEach(function (k) { if (m[k] < n) { n = m[k]; best = k; } });
    if (best) m[best]++;
    return best;
  }
  function courseOptions(sel, withBlank) {
    return (withBlank ? '<option value="">Not decided</option>' : "") + (CFG.courses || []).map(function (c) {
      return '<option' + (c.name === sel ? " selected" : "") + ">" + esc(c.name) + "</option>";
    }).join("") + (sel && !(CFG.courses || []).some(function (c) { return c.name === sel; }) ? "<option selected>" + esc(sel) + "</option>" : "");
  }
  function opts(list, sel) { return list.map(function (x) { return "<option" + (x === sel ? " selected" : "") + ">" + esc(x) + "</option>"; }).join(""); }
  function log(id, type, text) {
    return db.collection("leads/" + id + "/activity").add({ type: type, text: text, by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
  }
  function contactData(l) {
    var d = { lastContactAt: FV.serverTimestamp(), contactCount: FV.increment(1) };
    if (l && !l.firstContactAt && !(l.contactCount > 0)) d.firstContactAt = FV.serverTimestamp();
    return d;
  }
  function patch(id, data) {
    data.updatedAt = FV.serverTimestamp(); data.updatedBy = ME.uid;
    return db.doc("leads/" + id).update(data);
  }

  /* ---------- boot ---------- */
  auth.onAuthStateChanged(async function (u) {
    if (!u) { location.href = BASE; return; }
    try {
      var s = await db.doc("users/" + u.uid).get();
      var p = s.exists ? s.data() : null;
      ME = Object.assign({ uid: u.uid, email: u.email }, p || {});
      showWho();
      if (!p) return gate("No profile found", "Your login works but there is no team profile for " + u.email + ". Ask the admin.");
      ADMIN = p.role === "admin"; LEAD = !ADMIN && p.role === "counsellor" && p.isLead === true; MON = ADMIN || LEAD;
      if (LEAD) F.who = ME.uid; /* a team leader starts on her own leads and can switch to anyone's */
      if (!ADMIN && p.role !== "counsellor") return gate("CRM is for the NISHLAB team", 'This account is a ' + esc(p.role) + ' account. Students and trainers use the <a href="https://lms.nishlabcreations.online/app.html">LMS</a>.');
      if (!ADMIN && !p.isApproved) return gate("Waiting for approval", "Your counsellor account is created. The admin will approve it shortly, then refresh this page.");
      if (!ADMIN && p.crmActive === false) return gate("Access paused", "Your CRM access is paused. Talk to the admin.");
      var c = await db.doc("crm/config").get();
      CFG = Object.assign({}, DEFAULT_CFG, c.exists ? c.data() : {});
      /* config saved before the workshop existed: add the workshop offer and its SOP-approved messages without touching anything else */
      CFG.courses = CFG.courses || []; CFG.templates = CFG.templates || [];
      DEFAULT_CFG.courses.concat([]).filter(function (d) { return /Workshop/.test(d.name); }).forEach(function (d) { if (!CFG.courses.some(function (x) { return x.name === d.name; })) CFG.courses.push(d); });
      DEFAULT_CFG.templates.filter(function (d) { return /^Workshop/.test(d.t); }).forEach(function (d) { if (!CFG.templates.some(function (x) { return x.t === d.t; })) CFG.templates.push(d); });
      if (!CFG.workshopLink) CFG.workshopLink = DEFAULT_CFG.workshopLink;
      (CFG.courses || []).forEach(function (x) { if (!x.syl) { var d = DEFAULT_CFG.courses.filter(function (y) { return y.name === x.name; })[0]; if (d && d.syl) x.syl = d.syl; } });
      if (MON) {
        var us = ADMIN ? await db.collection("users").where("role", "in", ["counsellor", "admin"]).get() : await db.collection("users").where("role", "==", "counsellor").where("leadVisible", "==", true).get();
        TEAM = us.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      }
      if (ADMIN && !c.exists) db.doc("crm/config").set(DEFAULT_CFG).catch(function () {});
      PM = month(); PAY = { stipend: 0, commission: Number(CFG.incentive) || 0, pct: 0 };
      if (ADMIN) { try { var pd = await db.doc("crmAdmin/payout").get(); if (pd.exists) PAY = Object.assign(PAY, pd.data()); } catch (e) {} listenAdminSessions(); }
      else listenMine();
      normalizeUrl();
      buildNav();
      listen();
      window.addEventListener("popstate", route);
    } catch (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; }
  });
  function gate(t, html) { view.innerHTML = '<div class="card" style="max-width:560px;margin:30px auto"><h2>' + esc(t) + '</h2><p class="muted" style="margin-top:8px">' + html + "</p></div>"; }
  function showWho() {
    $("#who").hidden = false;
    $("#userName").textContent = ME.name || ME.email;
    $("#roleChip").textContent = ME.role === "admin" ? "Admin" : ME.isLead ? "Team leader" : "Counsellor";
    $("#avatar").textContent = String(ME.name || ME.email || "?").trim().split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    $("#signOut").onclick = function () { auth.signOut().then(function () { location.href = BASE; }); };
  }
  function buildNav() {
    var items = [["#/", "🏠", "Today"], ["#/leads", "📋", "Leads"], ["#/add", "➕", "Add"], ["#/quiz", "🧠", "Quiz"], ["#/workshop", "🛠", "Workshop"]];
    if (ADMIN) items.push(["#/interns", "🎓", "Interns"], ["#/import", "📥", "Import"], ["#/team", "👥", "Team"], ["#/performance", "📊", "Performance"], ["#/report", "📝", "Report"], ["#/attendance", "🕒", "Attendance"], ["#/payouts", "💰", "Payouts"], ["#/settings", "⚙️", "Settings"]);
    else if (LEAD) items.push(["#/interns", "🎓", "Interns"], ["#/assign", "🔀", "Assign"], ["#/report", "📝", "Report"], ["#/performance", "📊", "Performance"], ["#/attendance", "🕒", "Attendance"]);
    $("#nav").innerHTML = items.map(function (i) { return '<a href="' + i[0] + '">' + i[2] + "</a>"; }).join("");
    $("#bnav").innerHTML = items.map(function (i) { return '<a href="' + i[0] + '"><span aria-hidden="true">' + i[1] + "</span>" + i[2] + "</a>"; }).join("");
    fixLinks(document);
  }
  /* what the workshop module (workshop.js) may use */
  function wsCtx() {
    return { view: view, db: db, FV: FV, ME: ME, ADMIN: ADMIN, MON: MON, esc: esc, when: when, toDate: toDate, toast: toast, friendly: friendly, money: money, teamName: teamName, prettyPhone: prettyPhone, today: today,
      pool: pool, allLeads: function () { return ALLLEADS; }, byId: byId, openCounts: openCounts, pickLeastLoaded: pickLeastLoaded, knownPerson: knownPerson, patch: patch, log: log, openLead: openLead };
  }
  /* what the quiz module (quiz.js) may use; marks visibility is enforced by Firestore rules, not by this object */
  function quizCtx() {
    return { view: view, db: db, FV: FV, ME: ME, ADMIN: ADMIN, LEAD: LEAD, MON: MON, esc: esc, when: when, toDate: toDate, toast: toast, friendly: friendly, month: month(), members: members, cfg: function () { return CFG || {}; } };
  }
  /* clock at the top middle of every page (India time) */
  (function () {
    var t = document.getElementById("clkT"), d = document.getElementById("clkD");
    if (!t) return;
    function tick() {
      var n = new Date();
      t.textContent = n.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();
      d.textContent = n.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) + " · IST";
    }
    tick(); setInterval(tick, 1000);
  })();
  var firstLoad = true;
  function listen() {
    var q = MON ? db.collection("leads") : db.collection("leads").where("assignedTo", "==", ME.uid);
    q.onSnapshot(function (s) {
      ALL = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      ALLLEADS = ALL.filter(function (l) { return !isIntern(l) && !isPerson(l); });
      if (LEAD) { var okIds = {}; TEAM.forEach(function (u) { okIds[u.id] = 1; }); okIds[ME.uid] = 1; ALLLEADS = ALLLEADS.filter(function (l) { return !l.assignedTo || okIds[l.assignedTo]; }); }
      LEADS = ADMIN ? ALLLEADS : ALLLEADS.filter(function (l) { return l.assignedTo === ME.uid; });
      INTERNS = ALL.filter(isIntern);
      PEOPLE = ALL.filter(isPerson);
      if (firstLoad) { firstLoad = false; route(); if (ADMIN) { syncPeople(); if (window.NLWS) NLWS.sync(wsCtx()); } return; }
      var h = curHash();
      var typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && view.contains(document.activeElement);
      if ((h === "#/" || h === "#/leads" || h === "#/team" || h === "#/interns" || h === "#/performance" || h === "#/payouts" || h === "#/assign") && !typing) route(true);
    }, function (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; });
  }
  function route(keepScroll) {
    var h = curHash();
    $$(".cnav a, .cbottom a").forEach(function (a) { a.setAttribute("aria-current", a.getAttribute("data-r") === h ? "page" : "false"); });
    var y = window.scrollY;
    if (TICK) { clearInterval(TICK); TICK = null; }
    try {
      if (h === "#/performance" && MON) pagePerformance();
      else if (h === "#/attendance" && MON) pageAttendance();
      else if (h === "#/assign" && MON) pageAssign();
      else if (h === "#/report" && MON) pageReport();
      else if (h === "#/payouts" && ADMIN) pagePayouts();
      else if (h === "#/member" && MON) pageMember(MEMBER);
      else if (h === "#/quiz") { if (window.NLQUIZ) NLQUIZ.page(quizCtx()); else view.innerHTML = '<div class="err-box">The quiz did not load. Refresh the page.</div>'; }
      else if (h === "#/workshop") { if (window.NLWS) NLWS.page(wsCtx()); else view.innerHTML = '<div class="err-box">The workshop module did not load. Refresh the page.</div>'; }
      else if (h === "#/leads") pageLeads();
      else if (h === "#/add") pageAdd();
      else if (h === "#/interns" && MON) pageInterns();
      else if (h === "#/import" && ADMIN) pageImport();
      else if (h === "#/team" && ADMIN) pageTeam();
      else if (h === "#/settings" && ADMIN) pageSettings();
      else pageToday();
    } catch (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; }
    fixLinks(view);
    if (keepScroll === true) window.scrollTo(0, y); else window.scrollTo(0, 0);
  }

  function sylBlock(l) {
    var cs = (CFG.courses || []).filter(function (c) { return c.syl; });
    if (!cs.length) return "";
    var sel = cs.some(function (c) { return c.name === l.course; }) ? l.course : cs[0].name;
    return '<div class="card" style="margin-bottom:16px;padding:12px"><label class="lbl" for="syc">📄 Share syllabus</label><div class="row" style="gap:8px;flex-wrap:wrap"><select id="syc" style="flex:1 1 180px;width:auto">' + cs.map(function (c) { return "<option" + (c.name === sel ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + '</select><button class="btn sm" id="sysend" type="button">Send on WhatsApp</button><button class="btn line sm" id="sycopy" type="button">Copy link</button></div></div>';
  }
  /* ---------- lead card ---------- */
  function card(l) {
    var meta = ['<span class="st st-' + esc(l.stage) + '">' + esc(stageName(l.stage)) + "</span>"];
    if (l.course) meta.push(esc(l.course));
    if (l.source) meta.push("· " + esc(l.source));
    if (l.ws === true && l.wsPay === "verified") meta.push("· ✅ Workshop enrolled");
    if (l.nextFollowUp && isOpen(l)) meta.push("· 📅 " + dayLabel(l.nextFollowUp));
    if (MON) meta.push("· 👤 " + esc(teamName(l.assignedTo)));
    return '<div class="lead" role="button" tabindex="0" data-id="' + esc(l.id) + '">' +
      '<div><div class="nm">' + esc(l.name || "No name") + '</div><div class="small muted">' + esc(prettyPhone(l.id)) + "</div></div>" +
      '<div class="acts"><a class="icon-btn call" data-call="' + esc(l.id) + '" href="tel:+' + esc(l.id) + '" aria-label="Call">📞</a>' +
      '<a class="icon-btn" data-syl="' + esc(l.id) + '" href="#" aria-label="Send syllabus" title="Send syllabus">📄</a><a class="icon-btn wa" data-wa="' + esc(l.id) + '" href="' + esc(waLink(l)) + '" target="_blank" rel="noopener" aria-label="WhatsApp">💬</a></div>' +
      '<div class="meta">' + meta.join(" ") + "</div></div>";
  }
  function list(arr, emptyText) {
    if (!arr.length) return '<div class="empty">' + esc(emptyText) + "</div>";
    return '<div class="leads">' + arr.map(card).join("") + "</div>";
  }
  function wireCards(root) {
    $$(".lead", root).forEach(function (el) {
      el.onclick = function () { openLead(el.dataset.id); };
      el.onkeydown = function (e) { if (e.key === "Enter") openLead(el.dataset.id); };
    });
    $$("[data-syl]", root).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); e.stopPropagation(); var l = ALL.filter(function (x) { return x.id === a.dataset.syl; })[0]; if (!l || !sendSyllabus(l.id, l.course)) openLead(a.dataset.syl); }; });
    $$("[data-call]", root).forEach(function (a) { a.onclick = function (e) { e.stopPropagation(); quickContact(a.dataset.call, "call"); }; });
    $$("[data-wa]", root).forEach(function (a) { a.onclick = function (e) { e.stopPropagation(); quickContact(a.dataset.wa, "whatsapp"); }; });
  }
  function quickContact(id, type) {
    var l = byId(id); if (!l) return;
    patch(id, contactData(l)).catch(function () {});
    log(id, type, type === "call" ? "Called" : "Opened WhatsApp chat").catch(function () {});
  }
  function byId(id) { return ALL.filter(function (l) { return l.id === id; })[0]; }

  /* ---------- Today ---------- */
  function pageToday() {
    var t = today(), m = month();
    var open = LEADS.filter(isOpen);
    var mine = ADMIN ? open : open;
    var overdue = mine.filter(function (l) { return l.nextFollowUp && l.nextFollowUp < t; }).sort(byDue);
    var due = mine.filter(function (l) { return l.nextFollowUp === t; });
    var fresh = mine.filter(function (l) { return l.stage === "new"; }).sort(byNewest);
    var freshRest = fresh.filter(function (l) { return !(l.nextFollowUp && l.nextFollowUp <= t); });
    var conv = LEADS.filter(function (l) { return l.stage === "converted" && l.convertedMonth === m; });
    var myConv = ADMIN ? conv : conv;
    var revenue = myConv.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0);
    var html = (ADMIN ? "" : shiftCard() + claimCard()) + '<div class="phead"><div><h1>Hi ' + esc(first(ME.name) || "there") + ' 👋</h1><p>' +
      (ADMIN ? "All leads across the team." : "Your leads and follow-ups for today.") + '</p></div><a class="btn" href="#/add">+ Add lead</a></div>' +
      '<form id="tsf" class="row" style="gap:8px;margin-bottom:14px" role="search"><input id="tq" type="search" style="flex:1;min-width:0" placeholder="Search leads by name or phone number" autocomplete="off"><button class="btn" type="submit">🔍 Search</button></form>' +
      '<div class="kpis">' +
      '<a class="kpi bad" href="#/leads" data-f="overdue"><b>' + overdue.length + "</b><small>Overdue follow-ups</small></a>" +
      '<a class="kpi warn" href="#/leads" data-f="today"><b>' + due.length + "</b><small>Due today</small></a>" +
      '<a class="kpi" href="#/leads" data-f="new"><b>' + fresh.length + "</b><small>New, not contacted</small></a>" +
      '<div class="kpi ok"><b>' + myConv.length + "</b><small>Admissions this month" + (revenue ? " · " + money(revenue) : "") +
      (!ADMIN && CFG.incentive ? "<br>Incentive: " + money(myConv.length * CFG.incentive) : "") + "</small></div></div>";
    if (ADMIN) {
      var un = open.filter(function (l) { return !l.assignedTo; }).length;
      if (un) html += '<div class="warn-box" style="margin-bottom:14px">' + un + ' open leads are not assigned to anyone. <a href="#/import">Assign them</a> from Import → "Assign unassigned leads".</div>';
      html += adminTodayCards() + teamTable(true);
    }
    html += '<div class="sec-t"><h3>Overdue</h3></div>' + list(overdue, "Nothing overdue. 👍") +
      '<div class="sec-t"><h3>Today</h3></div>' + list(due, "No follow-ups planned for today.") +
      '<div class="sec-t"><h3>New leads to contact</h3></div>' + list(freshRest.slice(0, 30), fresh.length ? "All new leads are in the lists above." : "No new leads waiting.");
    view.innerHTML = html;
    wireCards(view); wireShift();
    $("#tsf").onsubmit = function (e) { e.preventDefault(); F.q = $("#tq").value; F.stage = "all"; F.who = ""; nav("#/leads"); };
    $$("[data-f]", view).forEach(function (a) { a.onclick = function () { F.stage = a.dataset.f; }; });
  }
  function byDue(a, b) { return (a.nextFollowUp || "9999") < (b.nextFollowUp || "9999") ? -1 : 1; }
  function byNewest(a, b) { return (toDate(b.createdAt) || 0) - (toDate(a.createdAt) || 0); }
  function byUpdated(a, b) { return (toDate(b.updatedAt) || 0) - (toDate(a.updatedAt) || 0); }

  /* ---------- Leads ---------- */
  /* admin and team leaders can look at anyone's leads (pick a person); counsellors only see their own */
  function pool() { return MON ? ALLLEADS : LEADS; }
  function scoped() { return pool().filter(function (l) { return !F.who || (l.assignedTo || "none") === F.who; }); }
  function filtered() {
    var t = today(), q = F.q.toLowerCase().trim(), qd = q.replace(/\D/g, "");
    var arr = scoped().filter(function (l) {
      if (!q) {   // while searching, look through every stage (converted and lost too)
        if (F.stage === "open" && !isOpen(l)) return false;
        if (F.stage === "overdue" && !(isOpen(l) && l.nextFollowUp && l.nextFollowUp < t)) return false;
        if (F.stage === "today" && !(isOpen(l) && l.nextFollowUp === t)) return false;
        if (STAGES.some(function (s) { return s.k === F.stage; }) && l.stage !== F.stage) return false;
      }
      if (F.source && l.source !== F.source) return false;
      if (F.course === "__none") { if (l.course) return false; }
      else if (F.course && l.course !== F.course) return false;
      if (q) {
        var hay = [l.name, l.course, l.city, l.email, l.lastNote, l.source].join(" ").toLowerCase();
        if (hay.indexOf(q) < 0 && !(qd.length >= 4 && l.id.indexOf(qd) >= 0)) return false;
      }
      return true;
    });
    arr.sort(F.sort === "new" ? byNewest : F.sort === "updated" ? byUpdated : function (a, b) {
      var x = isOpen(a) && a.nextFollowUp ? a.nextFollowUp : "9999", y = isOpen(b) && b.nextFollowUp ? b.nextFollowUp : "9999";
      return x === y ? byNewest(a, b) : x < y ? -1 : 1;
    });
    return arr;
  }
  function pageLeads() {
    var t = today();
    var base = scoped(), count = function (fn) { return base.filter(fn).length; };
    var tabs = [["open", "Open", count(isOpen)], ["overdue", "Overdue", count(function (l) { return isOpen(l) && l.nextFollowUp && l.nextFollowUp < t; })],
      ["today", "Today", count(function (l) { return isOpen(l) && l.nextFollowUp === t; })]]
      .concat(STAGES.map(function (s) { return [s.k, s.t, count(function (l) { return l.stage === s.k; })]; }))
      .concat([["all", "All", base.length]]);
    var arr = filtered();
    var keep = F.course; F.course = ""; var cbase = filtered(); F.course = keep;
    var cc = {}; cbase.forEach(function (l) { var k = l.course || "__none"; cc[k] = (cc[k] || 0) + 1; });
    var cnames = (CFG.courses || []).map(function (c) { return c.name; }); Object.keys(cc).forEach(function (k) { if (k !== "__none" && cnames.indexOf(k) < 0) cnames.push(k); });
    var chips = '<div class="stage-tabs" aria-label="Courses"><button type="button" data-c="" aria-pressed="' + (!F.course) + '">All courses · ' + cbase.length + "</button>" +
      cnames.filter(function (n) { return cc[n]; }).sort(function (a, b) { return cc[b] - cc[a]; }).map(function (n) { return '<button type="button" data-c="' + esc(n) + '" aria-pressed="' + (F.course === n) + '">' + esc(n) + " · " + cc[n] + "</button>"; }).join("") +
      (cc.__none ? '<button type="button" data-c="__none" aria-pressed="' + (F.course === "__none") + '">No course yet · ' + cc.__none + "</button>" : "") + "</div>";
    var srcs = SOURCES.concat(pool().map(function (l) { return l.source; })).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    view.innerHTML = '<div class="phead"><div><h1>Leads</h1><p>' + arr.length + " shown" + (F.q.trim() ? " · searching all stages" : "") + "</p></div>" +
      '<div class="row"><a class="btn" href="#/add">+ Add lead</a>' + (MON ? '<button class="btn line" id="shr" type="button">Share these leads…</button>' : "") + (ADMIN ? '<button class="btn line" id="csv" type="button">Export CSV</button>' : "") + "</div></div>" +
      '<div class="stage-tabs">' + tabs.map(function (x) { return '<button type="button" data-s="' + x[0] + '" aria-pressed="' + (F.stage === x[0]) + '">' + esc(x[1]) + " · " + x[2] + "</button>"; }).join("") + "</div>" + chips +
      '<form id="sf" class="row" style="gap:8px;margin-bottom:10px" role="search"><input id="q" type="search" style="flex:1;min-width:0" placeholder="Search name, phone number, course, city, note" value="' + esc(F.q) + '" autocomplete="off"><button class="btn" type="submit">🔍 Search</button>' + (F.q ? '<button class="btn line" id="qx" type="button">Clear</button>' : "") + '</form><div class="filters">' +
      '<select id="fsrc"><option value="">All sources</option>' + opts(srcs, F.source) + "</select>" +
      '<select id="fcourse"><option value="">All courses</option><option value="__none"' + (F.course === "__none" ? " selected" : "") + ">No course yet</option>" + courseOptions(F.course === "__none" ? "" : F.course) + "</select>" +
      (MON ? '<select id="fwho"><option value="">Everyone</option><option value="none"' + (F.who === "none" ? " selected" : "") + ">Unassigned</option>" +
        TEAM.map(function (u) { return '<option value="' + esc(u.id) + '"' + (F.who === u.id ? " selected" : "") + ">" + esc(u.name) + (u.id === ME.uid ? " (me)" : "") + "</option>"; }).join("") + "</select>" : "") +
      '<select id="fsort"><option value="due"' + (F.sort === "due" ? " selected" : "") + '>Follow-up date</option><option value="new"' + (F.sort === "new" ? " selected" : "") + '>Newest</option><option value="updated"' + (F.sort === "updated" ? " selected" : "") + ">Recently updated</option></select></div>" +
      '<div id="lst">' + list(arr.slice(0, LIMIT), "No leads match.") + "</div>" +
      (arr.length > LIMIT ? '<p style="text-align:center;margin-top:14px"><button class="btn line" id="more" type="button">Show more</button></p>' : "");
    // if a filter was set from code to a value that is not a course, keep the page usable
    if (F.course && !$("#fcourse").value) F.course = "";
    $$("[data-c]", view).forEach(function (b) { b.onclick = function () { F.course = b.dataset.c; LIMIT = 150; pageLeads(); }; });
    wireCards(view);
    $$(".stage-tabs button", view).forEach(function (b) { b.onclick = function () { F.stage = b.dataset.s; LIMIT = 150; pageLeads(); }; });
    var qT;
    $("#q").oninput = function (e) { clearTimeout(qT); qT = setTimeout(function () { F.q = e.target.value; refreshList(); }, 200); };
    $("#sf").onsubmit = function (e) { e.preventDefault(); F.q = $("#q").value; LIMIT = 150; pageLeads(); };
    if ($("#qx")) $("#qx").onclick = function () { F.q = ""; pageLeads(); };
    $("#fsrc").onchange = function (e) { F.source = e.target.value; pageLeads(); };
    $("#fcourse").onchange = function (e) { F.course = e.target.value; pageLeads(); };
    $("#fsort").onchange = function (e) { F.sort = e.target.value; pageLeads(); };
    if ($("#fwho")) $("#fwho").onchange = function (e) { F.who = e.target.value; pageLeads(); };
    if ($("#more")) $("#more").onclick = function () { LIMIT += 150; pageLeads(); };
    if ($("#csv")) $("#csv").onclick = function () { exportCsv(arr); };
    if ($("#shr")) $("#shr").onclick = function () { shareDialog(filtered().filter(isOpen), "the " + filtered().filter(isOpen).length + " open leads shown here"); };
  }
  function refreshList() { var arr = filtered(); $("#lst").innerHTML = list(arr.slice(0, LIMIT), "No leads match."); $(".phead p", view).textContent = arr.length + " shown" + (F.q.trim() ? " · searching all stages" : ""); wireCards($("#lst")); }
  function exportCsv(arr) {
    var cols = ["Name", "Phone", "Course", "Source", "City", "Email", "Stage", "Follow-up", "Assigned to", "Amount", "Lost reason", "Last note", "Created"];
    var rows = arr.map(function (l) {
      return [l.name, "+" + l.id, l.course, l.source, l.city, l.email, stageName(l.stage), l.nextFollowUp, teamName(l.assignedTo), l.amount || "", l.lostReason || "", l.lastNote || "", toDate(l.createdAt) ? ymd(toDate(l.createdAt)) : ""];
    });
    var csv = [cols].concat(rows).map(function (r) { return r.map(function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(","); }).join("\n");
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    a.download = "nishlab-leads-" + today() + ".csv"; a.click();
  }


  /* ---------- Interns (admin only): job applicants kept apart from students ---------- */
  var PLAN = [
    { r: "Team Leadership", n: 2, seats: ["Lead Counsellor A", "Lead Counsellor B"], d: "Team allocation, targets and performance management" },
    { r: "Digital Marketing", n: 2, d: "Leads, campaigns, social media and advertisements" },
    { r: "Academic Counsellor", t: "Academic Counsellors", n: 7, d: "Enquiries, counselling and admissions" },
    { r: "Student Coordinator", n: 1, d: "Student onboarding, batch allocation, attendance and support" }
  ];
  var PLAN_TOTAL = PLAN.reduce(function (a, p) { return a + p.n; }, 0);
  function planCount(role, st) { return INTERNS.filter(function (l) { return roleOf(l) === role && st.indexOf(hireOf(l)) >= 0; }).length; }
  function planCards(click) {
    return '<div class="plan" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin:0 0 14px">' + PLAN.map(function (p) {
      var j = planCount(p.r, ["joined"]), s = planCount(p.r, ["selected"]), open = Math.max(0, p.n - j - s), pct = Math.min(100, Math.round((j + s) / p.n * 100));
      return '<div class="card"' + (click ? ' data-prole="' + esc(p.r) + '" style="cursor:pointer"' : "") + '><div class="small muted">' + esc(p.t || p.r) + '</div><div style="font-size:26px;font-weight:800;margin:2px 0">' + (j + s) + ' / ' + p.n + '</div>' +
        '<div style="height:6px;border-radius:3px;background:var(--line);overflow:hidden"><div style="height:100%;width:' + pct + '%;background:var(--ok,#16a34a)"></div></div>' +
        '<div class="small muted" style="margin-top:6px">Joined ' + j + ' · Selected ' + s + ' · Open ' + open + '</div>' +
        '<div class="small" style="margin-top:6px;white-space:normal">' + esc(p.d) + '</div>' + (p.seats ? '<div class="small muted" style="margin-top:4px">' + p.seats.map(esc).join(" · ") + '</div>' : "") + '</div>';
    }).join("") + '</div>';
  }
  function roleOf(l) {
    if (l.internRole) return l.internRole === "Student Management" ? "Student Coordinator" : l.internRole;
    var t = String(l.lastNote || "");
    if (/digital marketing/i.test(t)) return "Digital Marketing";
    if (/student (management|coordinator)/i.test(t)) return "Student Coordinator";
    if (/counsell?or/i.test(t)) return "Academic Counsellor";
    return "Not specified";
  }
  function hireOf(l) { return l.hireStage || "applied"; }
  function internsFiltered() {
    var q = IF.q.toLowerCase().trim(), qd = q.replace(/\D/g, "");
    return INTERNS.filter(function (l) {
      if (IF.st !== "all" && hireOf(l) !== IF.st) return false;
      if (IF.role && roleOf(l) !== IF.role) return false;
      if (q) { var hay = [l.name, l.lastNote, roleOf(l)].join(" ").toLowerCase(); if (hay.indexOf(q) < 0 && !(qd.length >= 4 && l.id.indexOf(qd) >= 0)) return false; }
      return true;
    }).sort(byNewest);
  }
  function internCard(l) {
    return '<div class="lead" data-iid="' + esc(l.id) + '"><div><div class="nm">' + esc(l.name || "No name") + '</div><div class="small muted">' + esc(prettyPhone(l.id)) + "</div></div>" +
      '<div class="acts"><a class="icon-btn call" href="tel:+' + esc(l.id) + '" aria-label="Call">📞</a>' +
      '<a class="icon-btn wa" href="' + esc(waLink(l)) + '" target="_blank" rel="noopener" aria-label="WhatsApp">💬</a></div>' +
      '<div class="meta"><select class="irl" data-rid="' + esc(l.id) + '" aria-label="Role" style="margin:0 6px 0 0">' + PLAN.map(function (p) { return p.r; }).concat(["Not specified"]).map(function (r) { return '<option' + (roleOf(l) === r ? " selected" : "") + ">" + esc(r) + "</option>"; }).join("") + "</select>" +
      '<select class="hire" data-hid="' + esc(l.id) + '" aria-label="Status" style="margin:0 6px">' + HIRE.map(function (h) { return '<option value="' + h.k + '"' + (hireOf(l) === h.k ? " selected" : "") + ">" + h.t + "</option>"; }).join("") + "</select>" +
      (l.lastContact ? "· last contact " + esc(l.lastContact) : "") +
      '<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center"><span class="small muted">🎤 Interview</span><input type="datetime-local" class="iint" data-nid="' + esc(l.id) + '" value="' + esc(l.interviewAt || "") + '" style="width:auto;margin:0"><button class="btn line sm inote" data-nid="' + esc(l.id) + '" type="button">' + (l.interviewNote ? "Edit feedback" : "Add feedback") + "</button></div>" +
      (l.interviewNote ? '<div class="small" style="margin-top:6px;white-space:normal">📝 ' + esc(String(l.interviewNote).slice(0, 300)) + (l.interviewBy ? ' <span class="muted">— ' + esc(l.interviewBy) + "</span>" : "") + "</div>" : "") +
      (l.lastNote ? '<div class="small muted" style="margin-top:6px;white-space:normal">' + esc(String(l.lastNote).slice(0, 160)) + "</div>" : "") + "</div></div>";
  }
  function pageInterns() {
    var count = function (k) { return INTERNS.filter(function (l) { return hireOf(l) === k; }).length; };
    var roles = PLAN.map(function (p) { return p.r; }).concat(["Not specified"]);
    var arr = internsFiltered();
    view.innerHTML = '<div class="phead"><div><h1>Interns</h1><p>Job applicants — kept separate from students and leads. ' + arr.length + " shown · team plan " + PLAN_TOTAL + " people</p></div></div>" + planCards(true) +
      '<div class="stage-tabs">' + [["all", "All", INTERNS.length]].concat(HIRE.map(function (h) { return [h.k, h.t, count(h.k)]; })).map(function (x) {
        return '<button type="button" data-hs="' + x[0] + '" aria-pressed="' + (IF.st === x[0]) + '">' + esc(x[1]) + " · " + x[2] + "</button>"; }).join("") + "</div>" +
      '<div class="filters"><input id="iq" type="search" placeholder="Search name, number, note" value="' + esc(IF.q) + '">' +
      '<select id="irole"><option value="">All roles</option>' + opts(roles, IF.role) + "</select></div>" +
      '<div id="ilst">' + (arr.length ? '<div class="leads">' + arr.slice(0, 200).map(internCard).join("") + "</div>" : '<div class="empty">No applicants match.</div>') + "</div>";
    $$(".stage-tabs button", view).forEach(function (b) { b.onclick = function () { IF.st = b.dataset.hs; pageInterns(); }; });
    $$("[data-prole]", view).forEach(function (c) { c.onclick = function () { IF.role = IF.role === c.dataset.prole ? "" : c.dataset.prole; pageInterns(); }; });
    $("#irole").onchange = function (e) { IF.role = e.target.value; pageInterns(); };
    var qT; $("#iq").oninput = function (e) { clearTimeout(qT); qT = setTimeout(function () { IF.q = e.target.value; pageInterns(); $("#iq").focus(); }, 250); };
    $$(".irl", view).forEach(function (sel) {
      sel.onchange = function () {
        var id = sel.dataset.rid, v = sel.value;
        patch(id, { internRole: v }).then(function () { toast("Saved"); pageInterns(); }).catch(function (e) { toast(friendly(e), true); });
        log(id, "note", "Intern role → " + v).catch(function () {});
      };
    });
    $$(".iint", view).forEach(function (inp) {
      inp.onchange = function () {
        var id = inp.dataset.nid;
        patch(id, { interviewAt: inp.value, interviewBy: ME.name || ME.email, hireStage: hireOf(INTERNS.filter(function (x) { return x.id === id; })[0] || {}) === "applied" ? "screening" : hireOf(INTERNS.filter(function (x) { return x.id === id; })[0] || {}) }).then(function () { toast("Interview time saved"); }).catch(function (e) { toast(friendly(e), true); });
        log(id, "note", "Interview set for " + inp.value).catch(function () {});
      };
    });
    $$(".inote", view).forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.nid, l = INTERNS.filter(function (x) { return x.id === id; })[0] || {};
        var t = prompt("Interview feedback for " + (l.name || id), l.interviewNote || ""); if (t == null) return;
        patch(id, { interviewNote: t.trim(), interviewBy: ME.name || ME.email }).then(function () { toast("Feedback saved"); pageInterns(); }).catch(function (e) { toast(friendly(e), true); });
        log(id, "note", "Interview feedback: " + t.trim()).catch(function () {});
      };
    });
    $$(".hire", view).forEach(function (sel) {
      sel.onclick = function (e) { e.stopPropagation(); };
      sel.onchange = function () {
        var id = sel.dataset.hid, v = sel.value, lead = INTERNS.filter(function (x) { return x.id === id; })[0] || {}, role = roleOf(lead), plan = PLAN.filter(function (p) { return p.r === role; })[0];
        if ((v === "selected" || v === "joined") && plan && hireOf(lead) !== "selected" && hireOf(lead) !== "joined" && planCount(role, ["selected", "joined"]) >= plan.n && !confirm(role + " already has all " + plan.n + " seats filled. Select anyway?")) { sel.value = hireOf(lead); return; }
        patch(id, { hireStage: v }).then(function () { toast("Saved"); }).catch(function (e) { toast(friendly(e), true); });
        log(id, "note", "Intern status → " + v).catch(function () {});
      };
    });
  }


  /* ---------- Shifts: clock in / out (9 hours a day, any time, any number of sessions) ---------- */
  var SHIFT_MS = 9 * 3600000, STALE_MS = 16 * 3600000;
  function sessMs(s) { var a = toDate(s.inAt); if (!a) return 0; var b = s.outAt ? toDate(s.outAt) : new Date(); return b ? Math.max(0, b - a) : 0; }
  function hrs(ms) { var m = Math.floor(ms / 60000); return Math.floor(m / 60) + "h " + pad(m % 60) + "m"; }
  function clk(t) { var d = toDate(t); return d ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "…"; }
  function dayMap(list) {
    var m = {};
    list.forEach(function (s) {
      var o = m[s.date] = m[s.date] || { ms: 0, sess: [], open: false, auto: 0 };
      o.ms += sessMs(s); o.sess.push(s); if (!s.outAt) o.open = true; if (s.autoClosed) o.auto++;
    });
    Object.keys(m).forEach(function (k) { m[k].sess.sort(function (a, b) { return (toDate(a.inAt) || 0) - (toDate(b.inAt) || 0); }); });
    return m;
  }
  function doneDays(map) { return Object.keys(map).filter(function (k) { return map[k].ms >= SHIFT_MS; }).length; }
  function sessLine(s) { return "In " + clk(s.inAt) + " → " + (s.outAt ? "Out " + clk(s.outAt) + " · " + hrs(sessMs(s)) : "<b>running</b>") + (s.autoClosed ? ' <span class="chip warn">no logout</span>' : ""); }
  function listenMine() {
    db.collection("sessions").where("uid", "==", ME.uid).where("month", "==", month()).onSnapshot(function (sn) {
      SESS = sn.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      SESS.forEach(function (x) { if (!x.outAt && x.inAt && (Date.now() - toDate(x.inAt)) > STALE_MS) db.doc("sessions/" + x.id).update({ outAt: x.inAt, autoClosed: true }).catch(function () {}); });
      var c = $("#shiftCard"); if (c && curHash() === "#/") { c.outerHTML = shiftCard(); wireShift(); }
    }, function () {});
  }
  function listenAdminSessions() {
    db.collection("sessions").where("month", "==", month()).onSnapshot(function (sn) {
      ASESS = sn.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      if (curHash() === "#/" && !(document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName))) route(true);
    }, function () {});
  }
  function shiftCard() {
    var d = today(), days = dayMap(SESS), td = days[d] || { ms: 0, sess: [], open: false };
    var running = SESS.filter(function (s) { return !s.outAt; })[0];
    var pct = Math.min(100, Math.round(td.ms / SHIFT_MS * 100)), tot = Object.keys(days).reduce(function (a, k) { return a + days[k].ms; }, 0);
    var done = td.ms >= SHIFT_MS;
    return '<div class="card" id="shiftCard" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
      '<div><h3>My shift</h3><div class="small muted">Log in any time. A shift is complete at 9 hours in total.</div></div>' +
      '<button class="btn' + (running ? " danger" : "") + '" id="shBtn" type="button">' + (running ? "Clock out" : "Clock in") + "</button></div>" +
      '<div style="font-size:30px;font-weight:800;margin:10px 0 6px">' + hrs(td.ms) + ' <small class="muted" style="font-size:14px">of 9h today</small></div>' +
      '<div class="prog"><i style="width:' + pct + '%"></i></div>' +
      '<div class="small" style="margin-top:6px">' + (done ? "✅ Shift complete — you can log out." : running ? "Clocked in since " + clk(running.inAt) + ". " + hrs(Math.max(0, SHIFT_MS - td.ms)) + " to go." : "Not clocked in. " + (td.ms ? hrs(Math.max(0, SHIFT_MS - td.ms)) + " still to complete." : "")) + "</div>" +
      (td.sess.length ? '<div class="small muted" style="margin-top:8px">' + td.sess.map(sessLine).join("<br>") + "</div>" : "") +
      '<div class="small muted" style="margin-top:8px">This month: <b>' + doneDays(days) + "</b> shift" + (doneDays(days) === 1 ? "" : "s") + " completed · " + hrs(tot) + " logged</div></div>";
  }
  /* counsellors / interns take leads themselves by typing how many they need */
  function claimCard() {
    return '<div class="card" id="claimCard" style="margin-bottom:14px"><h3>Need more leads?</h3><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px"><span>Give me</span><input id="cln" type="number" min="1" max="100" value="10" style="max-width:90px"><span>new leads</span><button class="btn" id="clb" type="button">Get leads</button></div><div class="small muted" style="margin-top:6px">Takes the newest unassigned leads (up to 100 at a time).</div></div>';
  }
  function wireClaim() {
    var b = $("#clb"); if (!b) return;
    b.onclick = async function () {
      var n = Math.max(1, Math.min(100, parseInt($("#cln").value, 10) || 0)); b.disabled = true;
      try {
        var sn = await db.collection("leads").where("assignedTo", "==", "").get();
        var pool = sn.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }).filter(function (l) { return !isIntern(l) && !isPerson(l) && isOpen(l); }).sort(byNewest);
        if (!pool.length) { toast("No unassigned leads left"); b.disabled = false; return; }
        var take = pool.slice(0, n), got = 0;
        for (var i = 0; i < take.length; i += 25) {
          var chunk = take.slice(i, i + 25), bt = db.batch();
          chunk.forEach(function (l) { bt.update(db.doc("leads/" + l.id), { assignedTo: ME.uid, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid }); });
          try { await bt.commit(); got += chunk.length; }
          catch (e) { for (var j = 0; j < chunk.length; j++) { try { await db.doc("leads/" + chunk[j].id).update({ assignedTo: ME.uid, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid }); got++; } catch (x) {} } }
        }
        toast(got + " lead" + (got === 1 ? "" : "s") + " added to your list" + (got < n ? " (no more were free)" : ""));
      } catch (e) { toast(friendly(e), true); }
      b.disabled = false;
    };
  }
  function wireShift() {
    wireClaim();
    var b = $("#shBtn"); if (!b) return;
    b.onclick = async function () {
      b.disabled = true;
      try {
        var o = SESS.filter(function (s) { return !s.outAt; })[0];
        if (o) { if (!confirm("Clock out now?")) { b.disabled = false; return; } await db.doc("sessions/" + o.id).update({ outAt: FV.serverTimestamp() }); toast("Clocked out"); }
        else { await db.collection("sessions").add({ uid: ME.uid, name: ME.name || ME.email, date: today(), month: month(), vis: ME.leadVisible === true, inAt: FV.serverTimestamp(), outAt: null }); toast("Clocked in — shift started"); }
      } catch (e) { toast(friendly(e), true); }
      b.disabled = false;
    };
    if (!TICK) TICK = setInterval(function () { var c = $("#shiftCard"); if (!c) { clearInterval(TICK); TICK = null; return; } if (!(document.activeElement && document.activeElement.id === "shBtn")) { c.outerHTML = shiftCard(); wireShift(); } }, 30000);
  }

  /* ---------- Team performance, attendance, payouts (admin + team leaders) ---------- */
  var JOBS = ["Academic Counsellor", "Digital Marketing", "Student Coordinator"];
  /* team leaders only see Academic Counsellors (not other leaders, digital marketing or coordinators) */
  function visFor(u, job, lead) { return (job == null ? u.jobRole : job) === "Academic Counsellor" && !(lead == null ? u.isLead : lead); }
  function members() { return TEAM.filter(function (u) { return u.role === "counsellor" && u.isApproved; }); }
  async function fetchMonth(m, uid) {
    var q = db.collection("sessions").where("month", "==", m); if (!ADMIN) q = q.where("vis", "==", true); if (uid) q = q.where("uid", "==", uid);
    return (await q.get()).docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  }
  function perf(uid, m) {
    var t = today(), mine = ALLLEADS.filter(function (l) { return l.assignedTo === uid; });
    var conv = mine.filter(function (l) { return l.stage === "converted" && l.convertedMonth === m; });
    var all = mine.filter(function (l) { return l.stage === "converted"; }).length;
    var by = {}; STAGES.forEach(function (s) { by[s.k] = 0; }); mine.forEach(function (l) { by[l.stage] = (by[l.stage] || 0) + 1; });
    return { assigned: mine.length, by: by, open: mine.filter(isOpen).length,
      overdue: mine.filter(function (l) { return isOpen(l) && l.nextFollowUp && l.nextFollowUp < t; }).length,
      fresh: by.new || 0, demo: by.demo || 0, interested: by.interested || 0,
      today: mine.filter(function (l) { var d = toDate(l.lastContactAt); return d && ymd(d) === t; }).length,
      contacts: mine.reduce(function (a, l) { return a + (Number(l.contactCount) || 0); }, 0),
      conv: conv.length, rev: conv.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0),
      convAll: all, rate: mine.length ? Math.round(all / mine.length * 100) : 0 };
  }
  function payRows(m, sess) {
    var by = {}; sess.forEach(function (s) { (by[s.uid] = by[s.uid] || []).push(s); });
    return members().map(function (u) {
      var days = dayMap(by[u.id] || []), shifts = doneDays(days), p = perf(u.id, m);
      var ms = Object.keys(days).reduce(function (a, k) { return a + days[k].ms; }, 0);
      var stip = shifts * (Number(PAY.stipend) || 0), comm = p.conv * (Number(PAY.commission) || 0) + Math.round(p.rev * (Number(PAY.pct) || 0) / 100);
      return { u: u, shifts: shifts, ms: ms, days: Object.keys(days).length, conv: p.conv, rev: p.rev, stip: stip, comm: comm, total: stip + comm };
    });
  }
  function monthPick(m) { return '<input type="month" id="mp" value="' + esc(m) + '" style="max-width:170px">'; }
  function wireMonth(fn) { var e = $("#mp"); if (e) e.onchange = function () { if (e.value) { PM = e.value; fn(); } }; }
  function adminTodayCards() {
    var rows = payRows(month(), ASESS), tot = rows.reduce(function (a, r) { return a + r.total; }, 0);
    var stip = rows.reduce(function (a, r) { return a + r.stip; }, 0), comm = rows.reduce(function (a, r) { return a + r.comm; }, 0);
    var on = members().filter(function (u) { return ASESS.some(function (s) { return s.uid === u.id && !s.outAt; }); });
    var dn = members().filter(function (u) { var d = dayMap(ASESS.filter(function (s) { return s.uid === u.id; }))[today()]; return d && d.ms >= SHIFT_MS; });
    return '<div class="grid2" style="margin-bottom:14px"><div class="card"><h3>Payouts this month</h3><div style="font-size:28px;font-weight:800;margin:6px 0">' + money(tot) + '</div><div class="small muted">Stipend ' + money(stip) + " + commission " + money(comm) + (PAY.stipend || PAY.commission || PAY.pct ? "" : " · set rates in Payouts") + ' · <a href="#/payouts">Details</a></div></div>' +
      '<div class="card"><h3>On shift now</h3><div style="margin:6px 0">' + (on.length ? on.map(function (u) { return '<a href="#/member/' + esc(u.id) + '">' + esc(u.name) + "</a>"; }).join(", ") : '<span class="muted">Nobody is clocked in.</span>') + '</div><div class="small muted">' + dn.length + " completed today's 9 hrs · <a href=\"#/attendance\">Attendance</a></div></div></div>";
  }
  async function pageAttendance() {
    var m = PM || month();
    view.innerHTML = '<div class="phead"><div><h1>Attendance</h1><p>Recorded login and logout time. A shift is complete at 9 hours in a day.</p></div>' + monthPick(m) + '</div><div class="spinner"></div>';
    wireMonth(pageAttendance);
    var sess = await fetchMonth(m), by = {}; sess.forEach(function (s) { (by[s.uid] = by[s.uid] || []).push(s); });
    var t = today();
    var rows = members().map(function (u) {
      var days = dayMap(by[u.id] || []), ks = Object.keys(days), ms = ks.reduce(function (a, k) { return a + days[k].ms; }, 0);
      var td = days[t], auto = ks.reduce(function (a, k) { return a + days[k].auto; }, 0);
      return "<tr><td><a href=\"#/member/" + esc(u.id) + "\"><b>" + esc(u.name) + "</b></a>" + (u.isLead ? ' <span class="chip">leader</span>' : "") + "</td><td>" + ks.length + "</td><td><b>" + doneDays(days) + "</b></td><td>" + hrs(ms) + "</td><td>" + (ks.length ? hrs(ms / ks.length) : "—") + "</td><td>" + (td ? (td.open ? '<span class="chip ok">on shift</span> ' : "") + hrs(td.ms) : "—") + "</td><td>" + (auto ? '<span class="chip warn">' + auto + " no logout</span>" : "") + "</td></tr>";
    }).join("");
    view.innerHTML = '<div class="phead"><div><h1>Attendance</h1><p>Recorded login and logout time. A shift is complete at 9 hours in a day.</p></div>' + monthPick(m) + "</div>" +
      '<div class="card"><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Days logged in</th><th>Shifts completed</th><th>Total hours</th><th>Avg / day</th><th>Today</th><th>Flags</th></tr>' + (rows || '<tr><td colspan="7" class="muted">No approved team members yet.</td></tr>') + "</table></div>" +
      '<p class="small muted" style="margin-top:10px">Open a name for day-by-day login and logout times. "No logout" = the person forgot to clock out; that session counts as 0 hours.</p></div>';
    wireMonth(pageAttendance); fixLinks(view);
  }
  async function pagePerformance() {
    var m = PM || month();
    view.innerHTML = '<div class="phead"><div><h1>Team performance</h1><p>Every counsellor and intern. Open a name for their own screen.</p></div>' + monthPick(m) + '</div><div class="spinner"></div>';
    wireMonth(pagePerformance);
    var sess = await fetchMonth(m), by = {}; sess.forEach(function (s) { (by[s.uid] = by[s.uid] || []).push(s); });
    var rows = members().map(function (u) { return { u: u, p: perf(u.id, m), d: dayMap(by[u.id] || []) }; }).sort(function (a, b) { return b.p.conv - a.p.conv || b.p.today - a.p.today; });
    view.innerHTML = '<div class="phead"><div><h1>Team performance</h1><p>Every counsellor and intern. Open a name for their own screen.</p></div><div class="row">' + monthPick(m) + '<a class="btn" href="#/assign">Assign leads</a></div></div>' +
      '<div class="card"><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Leads</th><th>Open</th><th>Overdue</th><th>Not contacted</th><th>Contacted today</th><th>Demos</th><th>Admissions</th><th>Revenue</th><th>Conv. %</th><th>Shifts done</th><th>Hours</th></tr>' +
      (rows.map(function (r) { var ms = Object.keys(r.d).reduce(function (a, k) { return a + r.d[k].ms; }, 0); return '<tr><td><a href="#/member/' + esc(r.u.id) + '"><b>' + esc(r.u.name) + "</b></a>" + (r.u.isLead ? ' <span class="chip">leader</span>' : "") + "</td><td>" + r.p.assigned + "</td><td>" + r.p.open + '</td><td class="' + (r.p.overdue ? "due-bad" : "") + '">' + r.p.overdue + "</td><td>" + r.p.fresh + "</td><td>" + r.p.today + "</td><td>" + r.p.demo + "</td><td><b>" + r.p.conv + "</b></td><td>" + money(r.p.rev) + "</td><td>" + r.p.rate + "%</td><td>" + doneDays(r.d) + "</td><td>" + hrs(ms) + "</td></tr>"; }).join("") || '<tr><td colspan="12" class="muted">No approved team members yet.</td></tr>') +
      "</table></div></div>";
    wireMonth(pagePerformance); fixLinks(view);
  }
  async function pageMember(uid) {
    var u = TEAM.filter(function (x) { return x.id === uid; })[0];
    if (!u) { view.innerHTML = '<div class="empty">Team member not found. <a href="#/performance">Back to performance</a></div>'; fixLinks(view); return; }
    var m = PM || month();
    view.innerHTML = '<div class="spinner"></div>';
    var sess = await fetchMonth(m, uid), days = dayMap(sess), p = perf(uid, m), ks = Object.keys(days).sort().reverse();
    var ms = ks.reduce(function (a, k) { return a + days[k].ms; }, 0), shifts = doneDays(days);
    var pr = ADMIN ? payRows(m, sess).filter(function (r) { return r.u.id === uid; })[0] : null;
    var kp = function (n, t, c) { return '<div class="kpi ' + (c || "") + '"><b>' + n + "</b><small>" + t + "</small></div>"; };
    var mine = ALLLEADS.filter(function (l) { return l.assignedTo === uid && isOpen(l); }).sort(byDue);
    view.innerHTML = '<div class="phead"><div><h1>' + esc(u.name) + (u.isLead ? ' <span class="chip">leader</span>' : "") + '</h1><p>' + esc(u.email || "") + (u.phone ? " · " + esc(u.phone) : "") + '</p></div><div class="row">' + monthPick(m) + (ADMIN ? '<button class="btn' + (u.isLead ? " danger" : "") + '" id="mlead" type="button">' + (u.isLead ? "Remove team leader" : "Make team leader") + "</button>" : "") + '<a class="btn line" href="#/performance">All team</a></div></div>' +
      '<div class="kpis">' + kp(p.open, "Open leads") + kp(p.overdue, "Overdue follow-ups", p.overdue ? "bad" : "") + kp(p.fresh, "Not contacted", "warn") + kp(p.today, "Contacted today") + "</div>" +
      '<div class="kpis">' + kp(p.conv, "Admissions this month" + (p.rev ? " · " + money(p.rev) : ""), "ok") + kp(p.demo, "Demos booked") + kp(p.interested, "Interested") + kp(p.rate + "%", "Converted of all assigned (" + p.convAll + "/" + p.assigned + ")") + "</div>" +
      '<div class="card" style="margin:14px 0"><h3 style="margin-bottom:8px">Shift · ' + esc(m) + "</h3><p class=\"small muted\" style=\"margin-bottom:8px\"><b>" + shifts + "</b> shift" + (shifts === 1 ? "" : "s") + " completed · " + ks.length + " day" + (ks.length === 1 ? "" : "s") + " logged in · " + hrs(ms) + " total</p>" +
      (ks.length ? '<div class="scroll-x"><table class="t"><tr><th>Date</th><th>Logins and logouts</th><th>Total</th><th>9 hrs</th></tr>' + ks.map(function (k) { var d = days[k]; return "<tr><td>" + esc(k) + "</td><td class=\"small\">" + d.sess.map(sessLine).join("<br>") + "</td><td>" + hrs(d.ms) + "</td><td>" + (d.ms >= SHIFT_MS ? "✅" : "—") + "</td></tr>"; }).join("") + "</table></div>" : '<p class="muted">No logins recorded this month.</p>') + "</div>" +
      (pr ? '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Payout · ' + esc(m) + '</h3><p>Stipend: <b>' + money(pr.stip) + "</b> (" + pr.shifts + " shifts × " + money(PAY.stipend) + ")<br>Commission: <b>" + money(pr.comm) + "</b> (" + pr.conv + " admissions × " + money(PAY.commission) + (PAY.pct ? " + " + PAY.pct + "% of " + money(pr.rev) : "") + ')<br><span style="font-size:20px"><b>Total ' + money(pr.total) + "</b></span></p></div>" : "") +
      '<div class="sec-t"><h3>Open leads (' + mine.length + ')</h3>' + '<a class="btn line sm" href="#/assign">Assign more</a></div>' + list(mine.slice(0, 30), "No open leads assigned.");
    wireMonth(function () { pageMember(uid); }); wireCards(view); fixLinks(view);
    if ($("#mlead")) $("#mlead").onclick = async function () {
      try { await db.doc("users/" + uid).update({ isLead: !u.isLead, leadVisible: visFor(u, null, !u.isLead) }); u.isLead = !u.isLead; toast(u.isLead ? u.name + " is now a team leader" : u.name + " is no longer a team leader"); pageMember(uid); } catch (e) { toast(friendly(e), true); }
    };
  }
  async function pagePayouts() {
    var m = PM || month();
    view.innerHTML = '<div class="phead"><div><h1>Payouts</h1><p>Stipend for each completed 9-hour shift, plus commission on admissions.</p></div>' + monthPick(m) + '</div><div class="spinner"></div>';
    wireMonth(pagePayouts);
    var sess = await fetchMonth(m), rows = payRows(m, sess).sort(function (a, b) { return b.total - a.total; });
    var T = rows.reduce(function (a, r) { return { stip: a.stip + r.stip, comm: a.comm + r.comm, total: a.total + r.total, conv: a.conv + r.conv, shifts: a.shifts + r.shifts }; }, { stip: 0, comm: 0, total: 0, conv: 0, shifts: 0 });
    var zero = !(Number(PAY.stipend) || Number(PAY.commission) || Number(PAY.pct));
    view.innerHTML = '<div class="phead"><div><h1>Payouts</h1><p>Stipend for each completed 9-hour shift, plus commission on admissions.</p></div><div class="row">' + monthPick(m) + '<button class="btn line" id="pcsv" type="button">Export CSV</button></div></div>' +
      '<form class="card" id="pform" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Rates</h3><div class="grid2"><div class="field"><label class="lbl" for="rs">Stipend per completed shift (₹)</label><input id="rs" type="number" min="0" value="' + (Number(PAY.stipend) || 0) + '"></div>' +
      '<div class="field"><label class="lbl" for="rc">Commission per admission (₹)</label><input id="rc" type="number" min="0" value="' + (Number(PAY.commission) || 0) + '"></div></div>' +
      '<div class="field" style="max-width:300px"><label class="lbl" for="rp">Extra commission (% of fees collected)</label><input id="rp" type="number" min="0" max="100" step="0.5" value="' + (Number(PAY.pct) || 0) + '"></div><button class="btn" type="submit">Save rates</button>' +
      (zero ? '<div class="warn-box" style="margin-top:10px">No rates set yet, so every payout shows ₹0. Enter your rates and save.</div>' : "") + "</form>" +
      '<div class="kpis"><div class="kpi ok"><b>' + money(T.total) + "</b><small>Total payout</small></div><div class=\"kpi\"><b>" + money(T.stip) + "</b><small>Stipend · " + T.shifts + " shifts</small></div><div class=\"kpi\"><b>" + money(T.comm) + "</b><small>Commission · " + T.conv + " admissions</small></div></div>" +
      '<div class="card" style="margin-top:14px"><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Shifts done</th><th>Hours</th><th>Stipend</th><th>Admissions</th><th>Revenue</th><th>Commission</th><th>Total</th></tr>' +
      (rows.map(function (r) { return '<tr><td><a href="#/member/' + esc(r.u.id) + '"><b>' + esc(r.u.name) + "</b></a></td><td>" + r.shifts + "</td><td>" + hrs(r.ms) + "</td><td>" + money(r.stip) + "</td><td>" + r.conv + "</td><td>" + money(r.rev) + "</td><td>" + money(r.comm) + "</td><td><b>" + money(r.total) + "</b></td></tr>"; }).join("") || '<tr><td colspan="8" class="muted">No approved team members yet.</td></tr>') + "</table></div></div>";
    wireMonth(pagePayouts); fixLinks(view);
    $("#pform").onsubmit = async function (e) {
      e.preventDefault();
      var v = { stipend: Math.max(0, Number($("#rs").value) || 0), commission: Math.max(0, Number($("#rc").value) || 0), pct: Math.min(100, Math.max(0, Number($("#rp").value) || 0)) };
      try { await db.doc("crmAdmin/payout").set(v); PAY = Object.assign(PAY, v); toast("Rates saved"); pagePayouts(); } catch (er) { toast(friendly(er), true); }
    };
    $("#pcsv").onclick = function () {
      var csv = "Name,Shifts completed,Hours,Stipend,Admissions,Revenue,Commission,Total\n" + rows.map(function (r) { return [JSON.stringify(r.u.name || ""), r.shifts, (r.ms / 3600000).toFixed(1), r.stip, r.conv, r.rev, r.comm, r.total].join(","); }).join("\n");
      var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "nishlab-payouts-" + m + ".csv"; a.click();
    };
  }
  /* assign leads to team members: admin, and team leaders */
  /* pairs = [[leadId, newOwnerUid], ...]. Saves the new owners first; the history line on each lead is best effort. */
  async function applyAssign(pairs) {
    var prev = {};
    pairs = pairs.filter(function (p) { var l = byId(p[0]); prev[p[0]] = l ? l.assignedTo || "" : ""; return p[1] && prev[p[0]] !== p[1]; });
    for (var i = 0; i < pairs.length; i += 400) {
      var b = db.batch();
      pairs.slice(i, i + 400).forEach(function (p) { b.update(db.doc("leads/" + p[0]), { assignedTo: p[1], updatedAt: FV.serverTimestamp(), updatedBy: ME.uid }); });
      await b.commit();
    }
    try {
      for (var j = 0; j < pairs.length; j += 200) {
        var hb = db.batch();
        pairs.slice(j, j + 200).forEach(function (p) {
          var from = prev[p[0]];
          hb.set(db.collection("leads/" + p[0] + "/activity").doc(), { type: "update", text: (from ? "Moved from " + teamName(from) + " to " + teamName(p[1]) : "Assigned to " + teamName(p[1])) + " by " + (ME.name || ME.email), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
        });
        await hb.commit();
      }
    } catch (e) {}
    return pairs.length;
  }
  async function assignMany(ids, pick) {
    var counts = openCounts();
    return applyAssign(ids.map(function (id) { return [id, pick(counts)]; }));
  }
  /* Share a list of leads between ticked people, equally. subsets (optional) = [{t, fn}] lets the person narrow the list first. */
  function shareDialog(list0, title, subsets) {
    var team = activeTeam();
    if (!list0.length) return toast("No leads to share", true);
    if (!team.length) return toast("No approved counsellors yet", true);
    var counts = openCounts(), list = list0, sh = $("#sheet");
    OPEN_ID = "__share"; sh.hidden = false; $("#sheetBg").hidden = false; document.body.style.overflow = "hidden";
    sh.innerHTML = '<button class="btn line sm x" type="button" id="shx">✕ Close</button><h2>Share leads</h2><p class="muted" style="margin-bottom:14px">Share ' + esc(title) + " with your team.</p>" +
      (subsets ? '<div class="field"><label class="lbl" for="shsub">Which leads</label><select id="shsub">' + subsets.map(function (s, i) { return '<option value="' + i + '">' + esc(s.t) + "</option>"; }).join("") + "</select></div>" : "") +
      '<div class="field"><label class="lbl" for="shn">How many (from the top of the list)</label><input id="shn" type="number" min="1" inputmode="numeric"><div class="small muted" id="shc" style="margin-top:4px"></div></div>' +
      '<label class="lbl">Give to (tick one or more)</label><div class="row" style="gap:8px;flex-wrap:wrap;margin:8px 0 6px">' +
      team.map(function (u) { return '<label class="chip" style="cursor:pointer"><input type="checkbox" class="shp" value="' + esc(u.id) + '"> ' + esc(u.name) + (u.isLead ? " (leader)" : "") + " · " + (counts[u.id] || 0) + " open</label>"; }).join("") + "</div>" +
      '<p class="small" style="margin-bottom:14px"><a href="#" id="shall">Tick everyone</a> · <a href="#" id="shnone">Clear</a></p>' +
      '<div class="small muted" id="shs" style="margin-bottom:12px"></div><div class="row"><button class="btn" id="shgo" type="button">Share</button><button class="btn line" id="shno" type="button">Cancel</button></div>';
    function setList(l) {
      list = l; var n = $("#shn"); n.max = Math.max(1, l.length); n.value = l.length || 1;
      $("#shc").textContent = l.length + " lead" + (l.length === 1 ? "" : "s") + " available";
      $("#shgo").disabled = !l.length; sum();
    }
    function ticked() { return $$(".shp:checked", sh).map(function (c) { return c.value; }); }
    function sum() {
      var p = ticked(), n = Math.max(0, Math.min(list.length, parseInt($("#shn").value, 10) || 0));
      $("#shs").textContent = p.length && n ? n + " leads → " + p.length + " " + (p.length === 1 ? "person" : "people") + " (about " + Math.ceil(n / p.length) + " each)" : "";
    }
    $("#shx").onclick = closeSheet; $("#shno").onclick = closeSheet;
    $("#shn").oninput = sum;
    $$(".shp", sh).forEach(function (c) { c.onchange = sum; });
    $("#shall").onclick = function (e) { e.preventDefault(); $$(".shp", sh).forEach(function (c) { c.checked = true; }); sum(); };
    $("#shnone").onclick = function (e) { e.preventDefault(); $$(".shp", sh).forEach(function (c) { c.checked = false; }); sum(); };
    if (subsets) $("#shsub").onchange = function () { var s = subsets[+$("#shsub").value]; setList(list0.filter(s.fn)); };
    $("#shgo").onclick = async function () {
      var ppl = ticked(), n = Math.max(1, Math.min(list.length, parseInt($("#shn").value, 10) || 0));
      if (!ppl.length) return toast("Tick at least one person", true);
      if (!confirm("Share " + n + " lead" + (n === 1 ? "" : "s") + " between " + ppl.map(teamName).join(", ") + "?")) return;
      var k = 0, pairs = list.slice(0, n).map(function (l) {
        var to = ppl[k++ % ppl.length];
        if (to === l.assignedTo && ppl.length > 1) to = ppl[k++ % ppl.length];
        return [l.id, to];
      });
      $("#shgo").disabled = true;
      try { var done = await applyAssign(pairs); toast(done ? done + " lead" + (done === 1 ? "" : "s") + " shared" : "Nothing to move — they already have these leads"); closeSheet(); }
      catch (e) { toast(friendly(e), true); $("#shgo").disabled = false; }
    };
    setList(list0);
  }
  /* who has how many leads, with a button to share someone's leads with others */
  function moveCard() {
    var rows = members().map(function (u) {
      var s = stats(u.id);
      return "<tr><td><b>" + esc(u.name) + "</b>" + (u.isLead ? ' <span class="chip">leader</span>' : "") + (u.crmActive === false ? ' <span class="chip warn">paused</span>' : "") + "</td><td>" + s.open + '</td><td class="' + (s.overdue ? "due-bad" : "") + '">' + s.overdue + "</td><td>" + s.fresh + '</td><td><button class="btn line sm" type="button" data-from="' + esc(u.id) + '"' + (s.open ? "" : " disabled") + ">Share their leads…</button></td></tr>";
    }).join("");
    return '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:4px">Who has how many leads</h3><p class="small muted" style="margin-bottom:8px">Someone has too many or is on leave? Take some of their leads and share them with others.</p>' +
      '<div class="scroll-x"><table class="t"><tr><th>Name</th><th>Open</th><th>Overdue</th><th>Not contacted</th><th></th></tr>' + (rows || '<tr><td colspan="5" class="muted">No approved counsellors yet.</td></tr>') + "</table></div></div>";
  }
  function pageAssign() {
    var un = ALLLEADS.filter(function (l) { return isOpen(l) && !l.assignedTo; }).sort(byNewest), team = activeTeam();
    var sel = function (id) { return '<select id="' + id + '">' + team.map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.name) + (u.isLead ? " (leader)" : "") + "</option>"; }).join("") + "</select>"; };
    view.innerHTML = '<div class="phead"><div><h1>Assign leads</h1><p>' + un.length + " open leads have no owner. Give them to counsellors and interns.</p></div></div>" +
      (team.length ? '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:8px">Quick assign</h3><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span>Give the newest</span><input id="an" type="number" min="1" max="' + Math.max(1, un.length) + '" value="' + Math.min(25, un.length || 1) + '" style="max-width:90px"><span>leads to</span>' + sel("at") + '<button class="btn" id="ago1" type="button"' + (un.length ? "" : " disabled") + '>Assign</button></div>' +
        '<div style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px"><b>Share between several people</b><div class="row" style="gap:8px;flex-wrap:wrap;margin:8px 0">' + team.map(function (u) { return '<label class="chip" style="cursor:pointer"><input type="checkbox" class="apeo" value="' + esc(u.id) + '" checked> ' + esc(u.name) + "</label>"; }).join("") + '</div><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span>Share the newest</span><input id="ashn" type="number" min="1" max="' + Math.max(1, un.length) + '" value="' + un.length + '" style="max-width:100px"><span>leads equally</span><button class="btn line" id="aeven" type="button"' + (un.length ? "" : " disabled") + ">Share</button></div></div></div>" +
        moveCard() + '<div class="card"><h3 style="margin-bottom:8px">Pick leads</h3><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px"><label><input type="checkbox" id="aall"> Select all shown</label><span>or first</span><input id="afn" type="number" min="1" value="10" style="max-width:80px"><button class="btn line sm" id="afb" type="button">Select</button><span class="muted">→</span>' + sel("ap") + '<button class="btn" id="apick" type="button">Assign selected</button></div>' +
        (un.length ? '<div class="leads">' + un.slice(0, 200).map(function (l) { return '<label class="lead" style="cursor:pointer"><div><div class="nm"><input type="checkbox" class="ack" value="' + esc(l.id) + '"> ' + esc(l.name || "No name") + '</div><div class="small muted">' + esc(prettyPhone(l.id)) + (l.course ? " · " + esc(l.course) : "") + '</div></div><div class="meta"><span class="st st-' + esc(l.stage) + '">' + esc(stageName(l.stage)) + "</span></div></label>"; }).join("") + "</div>" : '<div class="empty">Every open lead has an owner. 👍</div>') + "</div>"
        : '<div class="warn-box">No approved counsellors yet. Approve them on the Team page first.</div>');
    if (!team.length) return;
    var go = async function (ids, pick, label) { if (!ids.length) return toast("Nothing selected", true); try { await assignMany(ids, pick); toast(ids.length + " leads " + label); } catch (e) { toast(friendly(e), true); } };
    $("#ago1").onclick = function () { var n = Math.max(1, parseInt($("#an").value, 10) || 0), to = $("#at").value; go(un.slice(0, n).map(function (l) { return l.id; }), function () { return to; }, "assigned"); };
    $("#aeven").onclick = function () {
      var ppl = $$(".apeo:checked", view).map(function (c) { return c.value; }), n = Math.max(1, Math.min(un.length, parseInt($("#ashn").value, 10) || 0));
      if (!ppl.length) return toast("Tick at least one person", true);
      var i = 0; if (confirm("Share the newest " + n + " leads equally between " + ppl.length + " people?")) go(un.slice(0, n).map(function (l) { return l.id; }), function () { return ppl[i++ % ppl.length]; }, "shared out");
    };
    $$("[data-from]", view).forEach(function (b) {
      b.onclick = function () {
        var uid = b.dataset.from, mine = ALLLEADS.filter(function (l) { return l.assignedTo === uid && isOpen(l); }).sort(byNewest), t = today();
        shareDialog(mine, teamName(uid) + "'s open leads", [
          { t: "All open leads", fn: function () { return true; } },
          { t: "Not contacted yet (New)", fn: function (l) { return l.stage === "new"; } },
          { t: "Overdue follow-ups", fn: function (l) { return l.nextFollowUp && l.nextFollowUp < t; } },
          { t: "No answer", fn: function (l) { return l.stage === "noanswer"; } }
        ]);
      };
    });
    $("#afb").onclick = function () { var n = parseInt($("#afn").value, 10) || 0; $$(".ack", view).forEach(function (c, i) { c.checked = i < n; }); };
    $("#aall").onchange = function (e) { $$(".ack", view).forEach(function (c) { c.checked = e.target.checked; }); };
    $("#apick").onclick = function () { var to = $("#ap").value; go($$(".ack:checked", view).map(function (c) { return c.value; }), function () { return to; }, "assigned"); };
  }

  /* ---------- Today's report (admin + team leaders) ---------- */
  var REPORT_NOTE = "";
  function longDate(d) { return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }); }
  async function buildReport() {
    var t0 = today(), start = new Date(); start.setHours(0, 0, 0, 0);
    var onDay = function (ts) { var d = toDate(ts); return !!d && d >= start; };
    var by = {}, M = function (uid) { return by[uid] = by[uid] || { calls: 0, wa: 0, notes: 0, demo: 0, lost: 0, added: 0, worked: {} }; };
    /* leads somebody worked on today (an import or reassignment alone does not count) */
    var cand = ALLLEADS.filter(function (l) { return onDay(l.lastContactAt) || onDay(l.convertedAt) || onDay(l.createdAt) || (onDay(l.updatedAt) && l.updatedBy && l.updatedBy === l.assignedTo); });
    var capped = cand.length > 400; cand = cand.slice(0, 400);
    var ok = 0, failed = 0;
    async function one(l) {
      try {
        var s = await db.collection("leads/" + l.id + "/activity").where("at", ">=", start).get(); ok++;
        s.docs.forEach(function (d) {
          var a = d.data(), m = M(a.by || "?"), tx = String(a.text || "");
          if (a.type === "call") { m.calls++; m.worked[l.id] = 1; }
          else if (a.type === "whatsapp") { m.wa++; m.worked[l.id] = 1; }
          else if (a.type === "note") { m.notes++; m.worked[l.id] = 1; }
          else if (a.type === "created") m.added++;
          else if (a.type === "update") {
            if (/→ Demo booked$/.test(tx)) m.demo++;
            else if (/^Marked lost/.test(tx)) m.lost++;
            if (/^Stage:|^Follow-up|^🎉|^Marked lost/.test(tx)) m.worked[l.id] = 1;
          }
        });
      } catch (e) { failed++; }
    }
    for (var i = 0; i < cand.length; i += 12) await Promise.all(cand.slice(i, i + 12).map(one));
    var docsOnly = cand.length > 0 && ok === 0;
    if (docsOnly) cand.forEach(function (l) { if (onDay(l.lastContactAt) && l.assignedTo) M(l.assignedTo).worked[l.id] = 1; });
    var sess = []; try { sess = (await fetchMonth(month())).filter(function (s) { return s.date === t0; }); } catch (e) {}
    var people = members().filter(function (u) { return u.crmActive !== false; });
    if (ADMIN && by[ME.uid] && !people.some(function (u) { return u.id === ME.uid; })) people = people.concat([{ id: ME.uid, name: ME.name || ME.email, role: "admin" }]);
    var adm = ALLLEADS.filter(function (l) { return l.stage === "converted" && onDay(l.convertedAt); });
    var rows = people.map(function (u) {
      var mine = ALLLEADS.filter(function (l) { return l.assignedTo === u.id; }), op = mine.filter(isOpen), m = by[u.id] || M(u.id);
      var my = sess.filter(function (s) { return s.uid === u.id; }), d = dayMap(my)[t0] || { ms: 0 };
      var a = adm.filter(function (l) { return l.assignedTo === u.id; });
      return { u: u, ms: d.ms, running: my.some(function (s) { return !s.outAt; }), calls: m.calls, wa: m.wa, notes: m.notes, demo: m.demo, lost: m.lost, worked: Object.keys(m.worked).length,
        adm: a.length, rev: a.reduce(function (x, l) { return x + (Number(l.amount) || 0); }, 0), open: op.length,
        overdue: op.filter(function (l) { return l.nextFollowUp && l.nextFollowUp < t0; }).length, due: op.filter(function (l) { return l.nextFollowUp === t0; }).length, fresh: op.filter(function (l) { return l.stage === "new"; }).length };
    }).sort(function (a, b) { return b.adm - a.adm || (b.calls + b.wa + b.worked) - (a.calls + a.wa + a.worked); });
    var T = rows.reduce(function (a, r) {
      ["calls", "wa", "notes", "demo", "lost", "worked", "adm", "rev", "open", "overdue", "due", "fresh", "ms"].forEach(function (k) { a[k] = (a[k] || 0) + r[k]; });
      return a;
    }, {});
    var unassigned = ALLLEADS.filter(function (l) { return isOpen(l) && !l.assignedTo; }).length;
    return { rows: rows, T: T, adm: adm, docsOnly: docsOnly, partial: failed > 0 && !docsOnly, capped: capped, unassigned: unassigned, at: new Date() };
  }
  function reportText(R, note) {
    var T = R.T, L = [];
    L.push("*NISHLAB CRM · Daily report*", longDate(R.at) + " · " + R.at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) + " · by " + (ME.name || ME.email), "");
    L.push("*Team total*");
    L.push(R.docsOnly ? "Leads contacted: " + T.worked : "Calls: " + T.calls + " · WhatsApp: " + T.wa + " · Leads worked: " + T.worked);
    L.push("Demos booked: " + T.demo + " · Admissions: " + T.adm + (T.rev ? " (" + money(T.rev) + ")" : "") + " · Lost: " + T.lost);
    L.push("Open leads: " + T.open + " · Overdue: " + T.overdue + " · Not contacted: " + T.fresh + (R.unassigned ? " · Unassigned: " + R.unassigned : ""), "");
    L.push("*By person*");
    R.rows.forEach(function (r, i) {
      L.push((i + 1) + ". " + r.u.name + " — " + hrs(r.ms) + (R.docsOnly ? " · Contacted " + r.worked : " · Calls " + r.calls + " · WA " + r.wa) + " · Demos " + r.demo + " · Admissions " + r.adm + (r.rev ? " (" + money(r.rev) + ")" : "") + " · Overdue " + r.overdue);
    });
    if (R.adm.length) { L.push("", "*Admissions today*"); R.adm.slice(0, 15).forEach(function (l) { L.push("• " + (l.name || prettyPhone(l.id)) + " — " + (l.course || "course") + " · " + money(l.amount) + " (" + teamName(l.assignedTo) + ")"); }); }
    var att = attention(R); if (att.length) { L.push("", "*Needs attention*"); att.forEach(function (x) { L.push("• " + x); }); }
    if (note) L.push("", "*Notes*", note);
    return L.join("\n");
  }
  function attention(R) {
    var out = [], off = R.rows.filter(function (r) { return !r.ms && !r.running; }).map(function (r) { return r.u.name; });
    if (off.length) out.push("Did not clock in: " + off.join(", "));
    var idle = R.rows.filter(function (r) { return (r.ms || r.running) && !(r.calls + r.wa + r.notes + r.worked); }).map(function (r) { return r.u.name; });
    if (idle.length) out.push("Clocked in but no lead activity: " + idle.join(", "));
    var od = R.rows.filter(function (r) { return r.overdue >= 10; }).map(function (r) { return r.u.name + " (" + r.overdue + ")"; });
    if (od.length) out.push("10+ overdue follow-ups: " + od.join(", "));
    if (R.unassigned) out.push(R.unassigned + " open leads have no owner — share them from Assign");
    return out;
  }
  async function pageReport() {
    view.innerHTML = '<div class="phead"><div><h1>Today\'s report</h1><p>' + esc(longDate(new Date())) + ' · building…</p></div></div><div class="spinner"></div>';
    var R; try { R = await buildReport(); } catch (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; return; }
    if (curKey() !== "report") return;
    var T = R.T, kp = function (n, t, c) { return '<div class="kpi ' + (c || "") + '"><b>' + n + "</b><small>" + t + "</small></div>"; };
    var att = attention(R);
    view.innerHTML = '<div class="phead"><div><h1>Today\'s report</h1><p>' + esc(longDate(R.at)) + " · updated " + esc(R.at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })) + '</p></div><div class="row"><button class="btn line" id="rref" type="button">Refresh</button></div></div>' +
      (R.docsOnly ? '<div class="warn-box" style="margin-bottom:14px">Calls and WhatsApp counts are not available to your login yet, so this shows leads contacted today. The admin can fix this by publishing the latest Firestore rules.</div>' : "") +
      (R.partial ? '<div class="warn-box" style="margin-bottom:14px">Some leads\' history could not be read, so a few numbers may be slightly low.</div>' : "") +
      (R.capped ? '<div class="warn-box" style="margin-bottom:14px">More than 400 leads were touched today, so only the first 400 were counted for calls and WhatsApp.</div>' : "") +
      '<div class="kpis">' + (R.docsOnly ? kp(T.worked, "Leads contacted") : kp(T.calls, "Calls") + kp(T.wa, "WhatsApp") + kp(T.worked, "Leads worked")) + kp(T.demo, "Demos booked") + kp(T.adm, "Admissions" + (T.rev ? " · " + money(T.rev) : ""), "ok") + "</div>" +
      (att.length ? '<div class="card" style="margin:14px 0"><h3 style="margin-bottom:6px">Needs attention</h3><ul style="margin:0;padding-left:18px">' + att.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div>" : "") +
      '<div class="card" style="margin:14px 0"><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Shift</th>' + (R.docsOnly ? "<th>Contacted</th>" : "<th>Calls</th><th>WhatsApp</th><th>Worked</th>") + "<th>Demos</th><th>Admissions</th><th>Revenue</th><th>Open</th><th>Overdue</th><th>Not contacted</th></tr>" +
      (R.rows.map(function (r) {
        return '<tr><td><a href="#/member/' + esc(r.u.id) + '"><b>' + esc(r.u.name) + "</b></a>" + (r.u.isLead ? ' <span class="chip">leader</span>' : "") + "</td><td>" + (r.running ? '<span class="chip ok">on shift</span> ' : "") + hrs(r.ms) + "</td>" +
          (R.docsOnly ? "<td>" + r.worked + "</td>" : "<td>" + r.calls + "</td><td>" + r.wa + "</td><td>" + r.worked + "</td>") + "<td>" + r.demo + "</td><td><b>" + r.adm + "</b></td><td>" + money(r.rev) + "</td><td>" + r.open + '</td><td class="' + (r.overdue ? "due-bad" : "") + '">' + r.overdue + "</td><td>" + r.fresh + "</td></tr>";
      }).join("") || '<tr><td colspan="11" class="muted">No approved team members yet.</td></tr>') + "</table></div></div>" +
      (R.adm.length ? '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:6px">Admissions today</h3>' + R.adm.slice(0, 30).map(function (l) { return "<div>🎉 <b>" + esc(l.name || prettyPhone(l.id)) + "</b> — " + esc(l.course || "course") + " · " + esc(money(l.amount)) + ' <span class="muted">(' + esc(teamName(l.assignedTo)) + ")</span></div>"; }).join("") + "</div>" : "") +
      '<div class="card"><h3 style="margin-bottom:8px">Send the report</h3><div class="field"><label class="lbl" for="rnote">Your notes (optional) — added at the bottom of the report</label><textarea id="rnote" placeholder="Wins, problems, what the team needs tomorrow…">' + esc(REPORT_NOTE) + '</textarea></div>' +
      '<div class="row" style="margin-bottom:12px"><button class="btn" id="rcopy" type="button">Copy report</button><a class="btn wa" id="rwa" target="_blank" rel="noopener" href="#">Send on WhatsApp</a><button class="btn line" id="rcsv" type="button">Download CSV</button></div>' +
      '<pre id="rpre" style="white-space:pre-wrap;word-break:break-word;margin:0;font:13px/1.5 var(--mono,monospace);background:rgba(255,255,255,.04);border:1px solid var(--line);border-radius:10px;padding:12px"></pre></div>';
    var refresh = function () { REPORT_NOTE = $("#rnote").value; var tx = reportText(R, REPORT_NOTE.trim()); $("#rpre").textContent = tx; $("#rwa").href = "https://wa.me/?text=" + encodeURIComponent(tx); return tx; };
    refresh();
    $("#rnote").oninput = refresh;
    $("#rref").onclick = function () { REPORT_NOTE = $("#rnote").value; pageReport(); };
    $("#rcopy").onclick = async function () {
      var tx = refresh();
      try { await navigator.clipboard.writeText(tx); toast("Report copied — paste it in WhatsApp"); }
      catch (e) { var ta = document.createElement("textarea"); ta.value = tx; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Report copied — paste it in WhatsApp"); } catch (x) { toast("Could not copy — select the text and copy it", true); } ta.remove(); }
    };
    $("#rcsv").onclick = function () {
      var cols = ["Name", "Shift hours", "Calls", "WhatsApp", "Leads worked", "Notes", "Demos", "Admissions", "Revenue", "Lost", "Open leads", "Overdue", "Not contacted"];
      var csv = [cols].concat(R.rows.map(function (r) { return [r.u.name, (r.ms / 3600000).toFixed(1), r.calls, r.wa, r.worked, r.notes, r.demo, r.adm, r.rev, r.lost, r.open, r.overdue, r.fresh]; })).map(function (r) { return r.map(function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(","); }).join("\n");
      var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })); a.download = "nishlab-report-" + today() + ".csv"; a.click();
    };
    fixLinks(view);
  }

  /* ---------- Add lead ---------- */
  function assignSelect(id, def) {
    var ac = activeTeam();
    return '<div class="field"><label class="lbl" for="' + id + '">Assign to</label><select id="' + id + '">' +
      '<option value="auto"' + (def === "auto" ? " selected" : "") + ">Auto (counsellor with fewest open leads)</option>" +
      ac.map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.name) + "</option>"; }).join("") +
      '<option value="' + esc(ME.uid) + '">Me (' + esc(ME.name || "admin") + ")</option>" +
      '<option value="">Unassigned</option></select></div>';
  }
  function pageAdd() {
    view.innerHTML = '<div class="phead"><div><h1>Add lead</h1><p>One number = one lead. Duplicates are caught automatically.</p></div></div>' +
      '<form class="card" id="af" style="max-width:620px" novalidate>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="an">Name</label><input id="an" autocomplete="off"></div>' +
      '<div class="field"><label class="lbl" for="ap">WhatsApp / phone *</label><input id="ap" type="tel" inputmode="tel" placeholder="98765 43210"></div></div>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="ac">Course interested in</label><select id="ac">' + courseOptions("", true) + "</select></div>" +
      '<div class="field"><label class="lbl" for="as">Source</label><select id="as">' + opts(SOURCES, "WhatsApp ad") + "</select></div></div>" +
      '<div class="grid2"><div class="field"><label class="lbl" for="aci">City</label><input id="aci"></div>' +
      '<div class="field"><label class="lbl" for="ae">Email</label><input id="ae" type="email" inputmode="email"></div></div>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="af2">First follow-up</label><input id="af2" type="date" value="' + today() + '"></div>' +
      (ADMIN ? assignSelect("aa", "auto") : "<div></div>") + "</div>" +
      '<div class="field"><label class="lbl" for="ano">Note</label><textarea id="ano" placeholder="What did they ask? Timing, budget, background…"></textarea></div>' +
      '<div id="amsg" hidden></div><button class="btn" id="ago" type="submit">Save lead</button></form>';
    $("#af").onsubmit = async function (e) {
      e.preventDefault();
      var m = $("#amsg"), show = function (t, ok) { m.hidden = false; m.className = ok ? "ok-box" : "err-box"; m.innerHTML = t; };
      var id = digits($("#ap").value);
      if (!id) return show("Enter a valid phone number (10 digits, or with country code).");
      $("#ago").disabled = true;
      try {
        var ex = null, other = false;
        try { var s = await db.doc("leads/" + id).get(); if (s.exists) ex = s; } catch (err) { if (/permission/.test(err.code || "")) other = true; else throw err; }
        var kp = knownPerson(id);
        if (kp) { $("#ago").disabled = false; return show("This number already belongs to a " + kp + " in the LMS, so it is not a lead."); }
        if (other) { $("#ago").disabled = false; return show("This number is already in the CRM with another counsellor. Ask the admin if it should move to you."); }
        if (ex) {
          $("#ago").disabled = false;
          show('This number is already a lead: <b>' + esc(ex.data().name || prettyPhone(id)) + "</b> (" + esc(teamName(ex.data().assignedTo)) + '). <button class="btn sm line" type="button" id="openEx">Open it</button>');
          $("#openEx").onclick = function () { openLead(id); };
          return;
        }
        var assignTo = ME.uid;
        if (ADMIN) { var v = $("#aa").value; assignTo = v === "auto" ? (pickLeastLoaded(openCounts()) || ME.uid) : v; }
        var note = $("#ano").value.trim();
        var b = db.batch();
        b.set(db.doc("leads/" + id), {
          name: $("#an").value.trim(), course: $("#ac").value, source: $("#as").value, city: $("#aci").value.trim(), email: $("#ae").value.trim(),
          stage: "new", nextFollowUp: $("#af2").value || today(), assignedTo: assignTo, lastNote: note, contactCount: 0,
          createdAt: FV.serverTimestamp(), createdBy: ME.uid, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid
        });
        b.set(db.collection("leads/" + id + "/activity").doc(), { type: "created", text: "Lead added" + (ADMIN && assignTo !== ME.uid ? " and assigned to " + teamName(assignTo) : "") + (note ? ". Note: " + note : ""), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
        await b.commit();
        toast("Lead saved");
        $("#af").reset(); $("#af2").value = today(); m.hidden = true;
        $("#ago").disabled = false;
        if (assignTo === ME.uid) openLead(id);
      } catch (err) { $("#ago").disabled = false; show(esc(friendly(err))); }
    };
  }

  /* ---------- Lead sheet ---------- */
  function closeSheet() { OPEN_ID = null; $("#sheet").hidden = true; $("#sheetBg").hidden = true; document.body.style.overflow = ""; route(true); }
  $("#sheetBg").onclick = closeSheet;
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && OPEN_ID) closeSheet(); });

  async function openLead(id, editMode) {
    var l = byId(id);
    if (!l) { try { var s = await db.doc("leads/" + id).get(); if (s.exists) l = Object.assign({ id: id }, s.data()); } catch (e) {} }
    if (!l) return toast("Lead not found", true);
    OPEN_ID = id;
    var sh = $("#sheet");
    sh.hidden = false; $("#sheetBg").hidden = false; document.body.style.overflow = "hidden";
    if (editMode) return editSheet(l);
    var isConv = l.stage === "converted", isLost = l.stage === "lost";
    sh.innerHTML = '<button class="btn line sm x" type="button" id="shx">✕ Close</button>' +
      "<h2>" + esc(l.name || "No name") + '</h2><p class="muted">' + esc(prettyPhone(l.id)) + ' · <span class="st st-' + esc(l.stage) + '">' + esc(stageName(l.stage)) + "</span></p>" +
      '<div class="big-acts"><a class="btn call" id="bcall" href="tel:+' + esc(l.id) + '">📞 Call</a><a class="btn wa" id="bwa" target="_blank" rel="noopener" href="' + esc(waLink(l)) + '">💬 WhatsApp</a></div>' +
      '<label class="lbl">Stage</label><div class="stage-pick">' + STAGES.map(function (s) { return '<button type="button" data-st="' + s.k + '" aria-pressed="' + (l.stage === s.k) + '">' + esc(s.t) + "</button>"; }).join("") + "</div>" +
      '<div id="convBox" class="card" style="margin-bottom:14px" ' + (isConv ? "" : "hidden") + '><div class="grid2"><div class="field"><label class="lbl" for="cc">Course joined</label><select id="cc">' + courseOptions(l.course, true) + '</select></div><div class="field"><label class="lbl" for="camt">Amount paid (₹)</label><input id="camt" type="number" inputmode="numeric" value="' + esc(l.amount || "") + '"></div></div><button class="btn sm" id="convSave" type="button">Save admission</button></div>' +
      '<div id="lostBox" class="card" style="margin-bottom:14px" ' + (isLost ? "" : "hidden") + '><div class="field"><label class="lbl" for="lr">Reason</label><select id="lr">' + opts(LOST, l.lostReason || LOST[0]) + '</select></div><button class="btn sm danger" id="lostSave" type="button">Mark as lost</button></div>' +
      (isOpen(l) ? '<label class="lbl" for="fu">Next follow-up</label><div class="row" style="margin-bottom:14px"><input id="fu" type="date" style="flex:1 1 150px;width:auto" value="' + esc(l.nextFollowUp || "") + '">' +
        '<button class="btn line sm" type="button" data-d="1">Tomorrow</button><button class="btn line sm" type="button" data-d="3">+3 days</button><button class="btn line sm" type="button" data-d="7">+1 week</button></div>' : "") +
      '<label class="lbl" for="nt">Add note</label><textarea id="nt" placeholder="What happened on the call? Their questions, budget, timing…"></textarea>' +
      '<p style="margin:8px 0 18px"><button class="btn sm" id="ntSave" type="button">Save note</button></p>' +
      (window.NLWS ? NLWS.sheetBlock(l, wsCtx()) : "") + sylBlock(l) +
      '<details style="margin-bottom:16px"><summary class="lbl" style="cursor:pointer">WhatsApp messages (tap to send)</summary><div class="tpl" style="margin-top:8px">' +
      (CFG.templates || []).map(function (t, i) { return '<a href="' + esc(waLink(l, fill(t.b, l))) + '" target="_blank" rel="noopener" data-tpl="' + i + '"><b>' + esc(t.t) + "</b>" + esc(fill(t.b, l)).replace(/\n/g, "<br>") + "</a>"; }).join("") + "</div></details>" +
      '<dl class="kv"><dt>Course</dt><dd>' + esc(l.course || "—") + (feeOf(l.course) ? " · " + esc(feeOf(l.course)) : "") + "</dd><dt>Source</dt><dd>" + esc(l.source || "—") + "</dd><dt>City</dt><dd>" + esc(l.city || "—") + "</dd><dt>Email</dt><dd>" + esc(l.email || "—") + "</dd>" +
      "<dt>Counsellor</dt><dd>" + esc(teamName(l.assignedTo)) + "</dd><dt>Contacted</dt><dd>" + (l.contactCount || 0) + " times" + (l.lastContactAt ? " · last " + esc(when(l.lastContactAt)) : "") + "</dd><dt>Added</dt><dd>" + esc(when(l.createdAt)) + "</dd>" +
      (isConv ? "<dt>Paid</dt><dd>" + esc(money(l.amount)) + "</dd>" : "") + (isLost ? "<dt>Lost reason</dt><dd>" + esc(l.lostReason || "") + "</dd>" : "") + "</dl>" +
      '<p class="row" style="margin-bottom:18px"><button class="btn line sm" id="edit" type="button">Edit details</button>' +
      (MON ? '<select id="reas" style="width:auto;flex:1 1 180px"><option value="">Move to…</option>' + activeTeam().concat(TEAM.filter(function (u) { return u.id === ME.uid && !activeTeam().some(function (a) { return a.id === u.id; }); })).map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.name) + (u.id === ME.uid ? " (me)" : "") + "</option>"; }).join("") + "</select>" : "") + (ADMIN ? '<button class="btn danger sm" id="del" type="button">Delete</button>' : "") + "</p>" +
      '<h3 style="margin-bottom:10px">History</h3><ul class="tl" id="tl"><li class="muted">Loading…</li></ul>';
    $("#shx").onclick = closeSheet;
    if (window.NLWS) NLWS.wire(sh, l, wsCtx());
    $("#bcall").onclick = function () { quickContact(id, "call"); };
    $("#bwa").onclick = function () { quickContact(id, "whatsapp"); };
    if ($("#sysend")) {
      $("#sysend").onclick = function () { if (sendSyllabus(id, $("#syc").value)) setTimeout(function () { loadHistory(); }, 800); };
      $("#sycopy").onclick = function () { var u = sylOf($("#syc").value); (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { toast("Syllabus link copied"); }, function () { prompt("Copy this link", u); }); };
    }
    $$("[data-tpl]", sh).forEach(function (a) {
      a.onclick = function () {
        patch(id, contactData(byId(id) || l)).catch(function () {});
        log(id, "whatsapp", "Sent WhatsApp: " + CFG.templates[+a.dataset.tpl].t).then(loadHistory).catch(function () {});
      };
    });
    $$("[data-st]", sh).forEach(function (b) {
      b.onclick = async function () {
        var st = b.dataset.st;
        $$("[data-st]", sh).forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
        $("#convBox").hidden = st !== "converted"; $("#lostBox").hidden = st !== "lost";
        if (st === "converted" || st === "lost" || st === l.stage) return;
        var data = { stage: st };
        if (st === "demo" && !l.nextFollowUp) data.nextFollowUp = today();
        await save(data, "Stage: " + stageName(l.stage) + " → " + stageName(st));
      };
    });
    $("#convSave").onclick = function () {
      var amt = Number($("#camt").value);
      if (!amt) return toast("Enter the amount paid", true);
      save({ stage: "converted", course: $("#cc").value || l.course || "", amount: amt, convertedAt: FV.serverTimestamp(), convertedMonth: month(), nextFollowUp: "" },
        "🎉 Admission: " + ($("#cc").value || l.course || "course") + " · " + money(amt));
    };
    $("#lostSave").onclick = function () { save({ stage: "lost", lostReason: $("#lr").value, nextFollowUp: "" }, "Marked lost: " + $("#lr").value); };
    if ($("#fu")) {
      $("#fu").onchange = function (e) { if (e.target.value) save({ nextFollowUp: e.target.value }, "Follow-up set for " + shortDate(e.target.value)); };
      $$("[data-d]", sh).forEach(function (b) { b.onclick = function () { var d = addDays(+b.dataset.d); save({ nextFollowUp: d }, "Follow-up set for " + shortDate(d)); }; });
    }
    $("#ntSave").onclick = async function () {
      var t = $("#nt").value.trim(); if (!t) return;
      $("#ntSave").disabled = true;
      try { await patch(id, { lastNote: t }); await log(id, "note", t); $("#nt").value = ""; toast("Note saved"); loadHistory(); }
      catch (e) { toast(friendly(e), true); }
      $("#ntSave").disabled = false;
    };
    $("#edit").onclick = function () { editSheet(byId(id) || l); };
    if ($("#reas")) $("#reas").onchange = function (e) {
      var to = e.target.value; if (!to) return;
      save({ assignedTo: to }, "Moved to " + teamName(to));
    };
    if ($("#del")) $("#del").onclick = async function () {
      if (!confirm("Delete this lead and its history? This cannot be undone.")) return;
      try {
        var acts = await db.collection("leads/" + id + "/activity").get();
        var b = db.batch(); acts.docs.forEach(function (d) { b.delete(d.ref); }); b.delete(db.doc("leads/" + id)); await b.commit();
        toast("Lead deleted"); closeSheet();
      } catch (e) { toast(friendly(e), true); }
    };
    async function save(data, text) {
      try { await patch(id, data); await log(id, "update", text); toast("Saved"); openLead(id); }
      catch (e) { toast(friendly(e), true); }
    }
    async function loadHistory() {
      try {
        var s = await db.collection("leads/" + id + "/activity").orderBy("at", "desc").limit(60).get();
        if (OPEN_ID !== id || !$("#tl")) return;
        $("#tl").innerHTML = s.docs.length ? s.docs.map(function (d) {
          var a = d.data(); return "<li>" + esc(a.text) + "<small>" + esc(a.byName || "") + " · " + esc(when(a.at) || "just now") + "</small></li>";
        }).join("") : '<li class="muted">No history yet.</li>';
      } catch (e) { if ($("#tl")) $("#tl").innerHTML = '<li class="muted">' + esc(friendly(e)) + "</li>"; }
    }
    loadHistory();
  }
  function editSheet(l) {
    var sh = $("#sheet");
    sh.innerHTML = '<button class="btn line sm x" type="button" id="shx">✕ Close</button><h2>Edit lead</h2><p class="muted" style="margin-bottom:14px">' + esc(prettyPhone(l.id)) + " (the number can't be changed — add a new lead for a new number)</p>" +
      '<div class="field"><label class="lbl" for="en">Name</label><input id="en" value="' + esc(l.name) + '"></div>' +
      '<div class="field"><label class="lbl" for="ec">Course</label><select id="ec">' + courseOptions(l.course, true) + "</select></div>" +
      '<div class="field"><label class="lbl" for="es">Source</label><select id="es">' + opts(SOURCES.indexOf(l.source) < 0 && l.source ? SOURCES.concat([l.source]) : SOURCES, l.source) + "</select></div>" +
      '<div class="grid2"><div class="field"><label class="lbl" for="eci">City</label><input id="eci" value="' + esc(l.city) + '"></div><div class="field"><label class="lbl" for="ee">Email</label><input id="ee" type="email" value="' + esc(l.email) + '"></div></div>' +
      '<div class="row"><button class="btn" id="esave" type="button">Save</button><button class="btn line" id="eback" type="button">Back</button></div>';
    $("#shx").onclick = closeSheet;
    $("#eback").onclick = function () { openLead(l.id); };
    $("#esave").onclick = async function () {
      try {
        await patch(l.id, { name: $("#en").value.trim(), course: $("#ec").value, source: $("#es").value, city: $("#eci").value.trim(), email: $("#ee").value.trim() });
        await log(l.id, "update", "Details edited"); toast("Saved"); openLead(l.id);
      } catch (e) { toast(friendly(e), true); }
    };
  }

  /* ---------- Import (admin) ---------- */
  function csvRows(text) {
    var rows = [], row = [], cur = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
  }
  // CSV exported from Excel/Sheets with a header row (Phone + any of Name, Email, Course, Source, Stage, Follow-up, Amount, Converted month, Note)
  function parseHeaderCsv(text) {
    var rows = csvRows(text.replace(/^\ufeff/, "")); if (rows.length < 2) return null;
    var h = rows[0].map(function (x) { return x.trim().toLowerCase(); });
    var col = function (re) { for (var i = 0; i < h.length; i++) if (re.test(h[i])) return i; return -1; };
    var ip = col(/phone|whatsapp|mobile|number/), is = col(/^stage|status/);
    if (ip < 0 || is < 0) return null;
    var idx = { name: col(/name/), email: col(/mail/), course: col(/course/), source: col(/source/), fu: col(/follow/), amt: col(/amount|paid/), cm: col(/converted/), note: col(/note/) };
    var keys = STAGES.map(function (s) { return s.k; });
    return rows.slice(1).map(function (r) {
      var g = function (i) { return i >= 0 ? String(r[i] || "").trim() : ""; };
      var st = g(is).toLowerCase(); var stObj = STAGES.filter(function (s) { return s.k === st || s.t.toLowerCase() === st; })[0];
      return { raw: g(ip), name: g(idx.name), email: g(idx.email), course: g(idx.course), source: g(idx.source), stage: stObj ? stObj.k : "new",
        nextFollowUp: /^\d{4}-\d{2}-\d{2}$/.test(g(idx.fu)) ? g(idx.fu) : "", amount: Number(g(idx.amt).replace(/[^\d.]/g, "")) || 0,
        convertedMonth: /^\d{4}-\d{2}$/.test(g(idx.cm)) ? g(idx.cm) : "", note: g(idx.note), full: true };
    }).filter(function (x) { return keys.indexOf(x.stage) >= 0; });
  }
  function parseLines(text) {
    var full = parseHeaderCsv(text); if (full) return full;
    var out = [];
    if (/BEGIN:VCARD/i.test(text)) {
      text.split(/END:VCARD/i).forEach(function (card) {
        var fn = (card.match(/^FN[^:]*:(.*)$/mi) || [])[1] || "";
        var tel = (card.match(/^(?:item\d+\.)?TEL[^:]*:(.*)$/mi) || [])[1] || "";
        if (tel) out.push({ name: fn.trim(), raw: tel, course: "" });
      });
      return out;
    }
    text.split(/\r?\n/).forEach(function (line) {
      if (!line.trim()) return;
      var m = line.match(/\+?\d[\d\s\-().]{8,}\d/);
      if (!m) return;
      var rest = line.replace(m[0], " ").split(/[,\t;|]/).map(function (x) { return x.replace(/^["'\s]+|["'\s]+$/g, ""); }).filter(Boolean);
      var course = "", name = "";
      rest.forEach(function (part) {
        var c = matchCourse(part);
        if (c && !course) course = c; else if (!name) name = part;
      });
      out.push({ name: name, raw: m[0], course: course });
    });
    return out;
  }
  function matchCourse(s) {
    var t = s.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!t) return "";
    var keys = [["spm", "Advanced SolidWorks – SPM Design Engineering"], ["solidwork", "SolidWorks Complete"], ["autocad", "AutoCAD Complete"], ["ansys", "ANSYS Complete"],
      ["catia", "CATIA V5"], ["creo", "Creo Parametric"], ["fusion", "Fusion 360"], ["keyshot", "KeyShot"], ["python", "Python for Engineers"], ["excel", "Advanced Excel / VBA"]];
    for (var i = 0; i < keys.length; i++) if (t.indexOf(keys[i][0]) >= 0 && (CFG.courses || []).some(function (c) { return c.name === keys[i][1]; })) return keys[i][1];
    var exact = (CFG.courses || []).filter(function (c) { return c.name.toLowerCase().replace(/[^a-z0-9]/g, "") === t; })[0];
    return exact ? exact.name : "";
  }
  function pageImport() {
    var un = LEADS.filter(function (l) { return isOpen(l) && !l.assignedTo; });
    view.innerHTML = '<div class="phead"><div><h1>Import leads</h1><p>Paste numbers from WhatsApp, Excel or a contacts file. Duplicates are skipped.</p></div></div>' +
      '<div class="card"><div class="field"><label class="lbl" for="it">Paste here — one lead per line: name, number, course (any order)</label>' +
      '<textarea id="it" style="min-height:180px" placeholder="Rahul Sharma, 98765 43210, SolidWorks\n+91 91234 56789\nPriya | 9988776655 | AutoCAD"></textarea></div>' +
      '<div class="field"><label class="lbl" for="if">…or choose a file (.csv, .txt or contacts .vcf)</label><input id="if" type="file" accept=".csv,.txt,.vcf,text/csv,text/plain,text/vcard"></div>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="isrc">Source</label><select id="isrc">' + opts(SOURCES, "WhatsApp ad") + "</select></div>" + assignSelect("iasg", "auto") + "</div>" +
      '<div class="row"><button class="btn line" id="iprev" type="button">Preview</button><button class="btn" id="igo" type="button" disabled>Import</button></div><div id="ires" style="margin-top:14px"></div></div>' +
      '<div class="card"><h3>Assign unassigned leads</h3><p class="muted" style="margin:6px 0 12px">' + un.length + " open leads have no counsellor. Share them out evenly between active counsellors.</p>" +
      '<button class="btn line" id="spread" type="button"' + (un.length && activeTeam().length ? "" : " disabled") + ">Share out " + un.length + " leads</button></div>";
    var rows = [];
    $("#if").onchange = function (e) { var f = e.target.files[0]; if (!f) return; var r = new FileReader(); r.onload = function () { $("#it").value = r.result; preview(); }; r.readAsText(f); };
    $("#iprev").onclick = preview;
    function preview() {
      var have = {}; ALL.forEach(function (l) { have[l.id] = 1; });
      var seen = {}, dup = 0, bad = 0;
      rows = [];
      parseLines($("#it").value).forEach(function (r) {
        var id = digits(r.raw);
        if (!id) { bad++; return; }
        if (have[id] || seen[id] || knownPerson(id)) { dup++; return; }
        seen[id] = 1; r.id = id; rows.push(r);
      });
      var stc = {}; rows.forEach(function (r) { stc[r.stage || "new"] = (stc[r.stage || "new"] || 0) + 1; });
      $("#ires").innerHTML = '<p><b>' + rows.length + " new</b> (" + Object.keys(stc).map(function (k) { return stageName(k) + " " + stc[k]; }).join(", ") + ") · " + dup + " already in CRM / repeated · " + bad + " invalid numbers</p>" +
        (rows.length ? '<div class="scroll-x" style="max-height:300px;overflow-y:auto;margin-top:10px"><table class="t"><tr><th>Name</th><th>Phone</th><th>Course</th></tr>' +
          rows.slice(0, 300).map(function (r) { return "<tr><td>" + esc(r.name || "—") + "</td><td>" + esc(prettyPhone(r.id)) + "</td><td>" + esc(r.course || "—") + "</td></tr>"; }).join("") + "</table></div>" : "");
      $("#igo").disabled = !rows.length;
    }
    $("#igo").onclick = async function () {
      if (!rows.length) return;
      var mode = $("#iasg").value, src = $("#isrc").value, counts = openCounts();
      if (mode === "auto" && !Object.keys(counts).length) mode = "";
      $("#igo").disabled = true; $("#igo").textContent = "Importing…";
      try {
        var ops = rows.map(function (r) {
          var to = r.stage === "converted" ? "" : mode === "auto" ? pickLeastLoaded(counts) : mode;
          return { r: r, to: to };
        });
        for (var i = 0; i < ops.length; i += 200) {
          var b = db.batch();
          ops.slice(i, i + 200).forEach(function (o) {
            var r = o.r, f = r.full, stg = f ? r.stage : "new";
            var doc = { name: r.name || "", course: r.course || "", source: (f && r.source) || src, city: "", email: r.email || "", stage: stg,
              nextFollowUp: f ? (stg === "converted" || stg === "lost" ? "" : r.nextFollowUp) : today(), assignedTo: stg === "converted" ? "" : o.to,
              lastNote: r.note || "", contactCount: 0, createdAt: FV.serverTimestamp(), createdBy: ME.uid, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid };
            if (stg === "converted") { doc.amount = r.amount || 0; if (r.convertedMonth) doc.convertedMonth = r.convertedMonth; }
            b.set(db.doc("leads/" + r.id), doc);
            b.set(db.collection("leads/" + r.id + "/activity").doc(), { type: "created", text: "Imported (" + doc.source + ")" + (doc.assignedTo ? ", assigned to " + teamName(doc.assignedTo) : "") + (r.note ? ". Note: " + r.note : ""), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
          });
          await b.commit();
        }
        toast(rows.length + " leads imported");
        nav("#/leads");
      } catch (e) { toast(friendly(e), true); $("#igo").disabled = false; $("#igo").textContent = "Import"; }
    };
    $("#spread").onclick = async function () {
      var counts = openCounts(); if (!Object.keys(counts).length) return;
      $("#spread").disabled = true;
      try {
        for (var i = 0; i < un.length; i += 200) {
          var b = db.batch();
          un.slice(i, i + 200).forEach(function (l) {
            var to = pickLeastLoaded(counts);
            b.update(db.doc("leads/" + l.id), { assignedTo: to, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid });
            b.set(db.collection("leads/" + l.id + "/activity").doc(), { type: "update", text: "Assigned to " + teamName(to), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
          });
          await b.commit();
        }
        toast("Leads shared out"); pageImport();
      } catch (e) { toast(friendly(e), true); $("#spread").disabled = false; }
    };
  }

  /* ---------- Team (admin) ---------- */
  function stats(uid) {
    var t = today(), m = month(), mine = ALLLEADS.filter(function (l) { return l.assignedTo === uid; });
    var conv = mine.filter(function (l) { return l.stage === "converted" && l.convertedMonth === m; });
    return {
      open: mine.filter(isOpen).length,
      overdue: mine.filter(function (l) { return isOpen(l) && l.nextFollowUp && l.nextFollowUp < t; }).length,
      fresh: mine.filter(function (l) { return l.stage === "new"; }).length,
      conv: conv.length, rev: conv.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0)
    };
  }
  function teamTable(compact) {
    var people = TEAM.filter(function (u) { return u.role === "counsellor" ? u.isApproved : true; });
    if (!people.length) return "";
    return '<div class="card" style="margin-bottom:6px"><h3 style="margin-bottom:8px">Team this month</h3><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Open</th><th>Overdue</th><th>Not contacted</th><th>Admissions</th><th>Revenue</th>' + (CFG.incentive ? "<th>Incentive</th>" : "") + "</tr>" +
      people.map(function (u) {
        var s = stats(u.id);
        return "<tr><td>" + esc(u.name) + (u.role === "admin" ? ' <span class="chip">admin</span>' : "") + (u.crmActive === false ? ' <span class="chip warn">paused</span>' : "") + "</td><td>" + s.open + '</td><td class="' + (s.overdue ? "due-bad" : "") + '">' + s.overdue + "</td><td>" + s.fresh + "</td><td><b>" + s.conv + "</b></td><td>" + money(s.rev) + "</td>" + (CFG.incentive ? "<td>" + money(s.conv * CFG.incentive) + "</td>" : "") + "</tr>";
      }).join("") + "</table></div></div>";
  }
  function pageTeam() {
    var cs = TEAM.filter(function (u) { return u.role === "counsellor"; });
    var pending = cs.filter(function (u) { return !u.isApproved; });
    var base = location.origin + BASE;
    view.innerHTML = '<div class="phead"><div><h1>Team</h1><p>Counsellors sign up at <b>' + esc(base) + '</b> → "New counsellor". Approve them here.</p></div><button class="btn line" id="reload" type="button">Refresh</button></div>' +
      (pending.length ? '<div class="card" style="margin-bottom:14px"><h3>Waiting for approval</h3>' + pending.map(function (u) {
        return '<div class="row" style="justify-content:space-between;margin-top:10px"><div><b>' + esc(u.name) + '</b><div class="small muted">' + esc(u.email) + (u.phone ? " · " + esc(u.phone) : "") + '</div></div><div class="row"><button class="btn sm" data-ok="' + esc(u.id) + '" type="button">Approve</button><button class="btn danger sm" data-no="' + esc(u.id) + '" type="button">Reject</button></div></div>';
      }).join("") + "</div>" : "") +
      '<div class="card" style="margin-bottom:14px"><h3 style="margin-bottom:10px">Team structure · ' + PLAN_TOTAL + ' people</h3>' + planCards(false) + '<p class="small muted">Filled = applicants marked Selected or Joined in <a data-r="#/interns" href="#/interns">Interns</a>.</p></div>' +
      teamTable() +
      '<div class="card" style="margin-top:14px"><h3 style="margin-bottom:8px">Counsellors</h3>' + (cs.filter(function (u) { return u.isApproved; }).map(function (u) {
        var paused = u.crmActive === false;
        return '<div class="row" style="justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--line)"><div><b>' + esc(u.name) + "</b> " + (u.isLead ? '<span class="chip">leader</span> ' : "") + (paused ? '<span class="chip warn">paused</span>' : '<span class="chip ok">active</span>') + '<div class="small muted">' + esc(u.email) + (u.phone ? " · " + esc(u.phone) : "") + "</div></div>" +
          '<div class="row"><select class="jr" data-jr="' + esc(u.id) + '" aria-label="Job role" style="width:auto;margin:0"><option value="">Job role…</option>' + JOBS.map(function (j) { return "<option" + (u.jobRole === j ? " selected" : "") + ">" + j + "</option>"; }).join("") + '</select><a class="btn line sm" href="#/member/' + esc(u.id) + '">View</a><button class="btn line sm" data-lead="' + esc(u.id) + '" type="button">' + (u.isLead ? "Remove leader" : "Make team leader") + '</button><button class="btn line sm" data-pause="' + esc(u.id) + '" type="button">' + (paused ? "Resume" : "Pause") + '</button><button class="btn line sm" data-move="' + esc(u.id) + '" type="button">Move open leads…</button><button class="btn danger sm" data-no="' + esc(u.id) + '" type="button">Remove</button></div></div>';
      }).join("") || '<p class="muted">No approved counsellors yet.</p>') + '<p class="small muted" style="margin-top:10px">Pause = no new auto-assigned leads and no CRM access. Remove = access taken away; their leads stay and can be moved.</p></div>';
    $("#reload").onclick = reloadTeam;
    $$("[data-ok]", view).forEach(function (b) { b.onclick = function () { setUser(b.dataset.ok, { isApproved: true, crmActive: true }, "Approved"); }; });
    $$("[data-no]", view).forEach(function (b) { b.onclick = function () { if (confirm("Remove CRM access for this person?")) setUser(b.dataset.no, { isApproved: false, crmActive: false }, "Access removed"); }; });
    $$("[data-pause]", view).forEach(function (b) {
      b.onclick = function () { var u = TEAM.filter(function (x) { return x.id === b.dataset.pause; })[0]; setUser(u.id, { crmActive: u.crmActive === false }, u.crmActive === false ? "Resumed" : "Paused"); };
    });
    $$("[data-move]", view).forEach(function (b) { b.onclick = function () { moveLeads(b.dataset.move); }; });
    $$("[data-jr]", view).forEach(function (sel) { sel.onchange = function () { var u = TEAM.filter(function (x) { return x.id === sel.dataset.jr; })[0]; setUser(u.id, { jobRole: sel.value, leadVisible: visFor(u, sel.value, null) }, "Job role saved"); }; });
    $$("[data-lead]", view).forEach(function (b) { b.onclick = function () { var u = TEAM.filter(function (x) { return x.id === b.dataset.lead; })[0]; setUser(u.id, { isLead: !u.isLead, leadVisible: visFor(u, null, !u.isLead) }, u.isLead ? "No longer a team leader" : "Now a team leader"); }; });
  }
  async function reloadTeam() {
    var us = await db.collection("users").where("role", "in", ["counsellor", "admin"]).get();
    TEAM = us.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    route(true);
  }
  async function setUser(uid, data, msg) {
    try { await db.doc("users/" + uid).update(data); toast(msg); await reloadTeam(); } catch (e) { toast(friendly(e), true); }
  }
  async function moveLeads(from) {
    var open = LEADS.filter(function (l) { return l.assignedTo === from && isOpen(l); });
    if (!open.length) return toast("No open leads to move");
    var others = activeTeam().filter(function (u) { return u.id !== from; });
    var choice = prompt("Move " + open.length + " open leads from " + teamName(from) + ".\nType a number:\n0 = share evenly between others\n" + others.map(function (u, i) { return (i + 1) + " = " + u.name; }).join("\n") + "\n" + (others.length + 1) + " = me");
    if (choice == null || choice === "") return;
    var n = parseInt(choice, 10), counts = openCounts(); delete counts[from];
    if (isNaN(n) || n < 0 || n > others.length + 1) return toast("Not a valid choice", true);
    if (n === 0 && !Object.keys(counts).length) return toast("No other active counsellors", true);
    try {
      for (var i = 0; i < open.length; i += 200) {
        var b = db.batch();
        open.slice(i, i + 200).forEach(function (l) {
          var to = n === 0 ? pickLeastLoaded(counts) : n === others.length + 1 ? ME.uid : others[n - 1].id;
          b.update(db.doc("leads/" + l.id), { assignedTo: to, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid });
          b.set(db.collection("leads/" + l.id + "/activity").doc(), { type: "update", text: "Moved from " + teamName(from) + " to " + teamName(to), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
        });
        await b.commit();
      }
      toast(open.length + " leads moved");
    } catch (e) { toast(friendly(e), true); }
  }

  /* ---------- Settings (admin) ---------- */
  function pageSettings() {
    view.innerHTML = '<div class="phead"><div><h1>Settings</h1><p>Courses, fees, enroll link, incentive and WhatsApp messages for the whole team.</p></div></div>' +
      '<div class="card"><div class="grid2"><div class="field"><label class="lbl" for="sl">Enroll / payment link</label><input id="sl" value="' + esc(CFG.enrollLink) + '"></div>' +
      '<div class="field"><label class="lbl" for="si">Incentive per admission (₹, 0 = hide)</label><input id="si" type="number" inputmode="numeric" value="' + esc(CFG.incentive || 0) + '"></div></div>' +
      '<div class="field"><label class="lbl" for="sc">Courses — one per line: Course name | fee | syllabus link (optional)</label><textarea id="sc" style="min-height:200px">' + esc((CFG.courses || []).map(function (c) { return c.name + " | " + c.fee + (c.syl ? " | " + c.syl : ""); }).join("\n")) + "</textarea></div>" +
      '<div class="field"><label class="lbl" for="stp">WhatsApp messages — start each with "## Title". You can use {name} {course} {fee} {link} {syllabus} {me}</label><textarea id="stp" style="min-height:320px">' +
      esc((CFG.templates || []).map(function (t) { return "## " + t.t + "\n" + t.b; }).join("\n\n")) + "</textarea></div>" +
      '<button class="btn" id="ssave" type="button">Save settings</button></div>';
    $("#ssave").onclick = async function () {
      var courses = $("#sc").value.split(/\n/).map(function (line) {
        var p = line.split("|"); var name = (p[0] || "").trim(); var fee = Number(String(p[1] || "").replace(/[^\d.]/g, ""));
        var syl = (p.slice(2).join("|") || "").trim(); return name ? (syl ? { name: name, fee: fee || 0, syl: syl } : { name: name, fee: fee || 0 }) : null;
      }).filter(Boolean);
      var templates = [], cur = null;
      $("#stp").value.split(/\n/).forEach(function (line) {
        if (/^##\s*/.test(line)) { cur = { t: line.replace(/^##\s*/, "").trim(), b: "" }; templates.push(cur); }
        else if (cur) cur.b += (cur.b ? "\n" : "") + line;
      });
      templates.forEach(function (t) { t.b = t.b.trim(); });
      templates = templates.filter(function (t) { return t.t && t.b; });
      var data = { enrollLink: $("#sl").value.trim(), incentive: Number($("#si").value) || 0, courses: courses, templates: templates };
      try { await db.doc("crm/config").set(data, { merge: true }); CFG = Object.assign({}, CFG, data); toast("Settings saved"); }
      catch (e) { toast(friendly(e), true); }
    };
  }
})();
