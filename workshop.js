/* NISHLAB CRM — Workshop module (2-Day Practical AutoCAD & SolidWorks Workshop, Rs 750)
   Follows "Workshop Admission CRM – Sales & Operations SOP".
   Data: leads/{phone} gets ws* fields; landing-page enquiries arrive in workshopLeads/{phone} and are pulled into Leads by the admin.
   Separate status fields (SOP section 12): sales stage (existing), payment (wsPay), enrollment (wsEnroll), academic (wsH1, wsH2, wsProj), certificate (wsCert). */
(function () {
  "use strict";

  var WS = {
    course: "AutoCAD + SolidWorks Workshop (19–20 Dec)",
    source: "Workshop page",
    fee: 750,
    hoursPerDay: 6,        /* 12 instructional hours in total */
    threshold: 0.8,        /* SOP 9/11: suggested 80% of instructional hours. Management has not signed this off yet. */
    slaMinutes: 5,         /* SOP 5 */
    /* staffed hours, IST. Sunday is shorter. Edit here if counsellor hours change. */
    open: 11, close: 21, sunClose: 18
  };
  var PAY = [["", "Not started"], ["pending", "Pending"], ["verified", "Verified"], ["failed", "Failed"], ["exception", "Exception"], ["refunded", "Refunded"]];
  var PROJ = [["", "Not submitted"], ["submitted", "Submitted"], ["revision", "Revision required"], ["approved", "Approved"]];

  function isWs(l) { return !!(l && (l.ws === true || l.course === WS.course || l.source === WS.source)); }
  function paid(l) { return l.wsPay === "verified"; }
  function hrs(l) { return (Number(l.wsH1) || 0) + (Number(l.wsH2) || 0); }
  function need() { return WS.hoursPerDay * 2 * WS.threshold; }
  function attended(l) { return l.wsH1 !== undefined && l.wsH1 !== "" && l.wsH1 !== null && l.wsH2 !== undefined && l.wsH2 !== "" && l.wsH2 !== null; }
  /* SOP 11: payment verified AND attendance threshold met AND project approved AND not cancelled/refunded */
  function eligible(l) { return paid(l) && hrs(l) >= need() && l.wsProj === "approved"; }
  function label(list, k) { var r = list.filter(function (x) { return x[0] === (k || ""); })[0]; return r ? r[1] : k; }
  function ist(d) {
    var p = {}; new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", hour12: false }).formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return { dow: p.weekday, h: Number(p.hour) % 24 };
  }
  function staffed(d) { var t = ist(d); return t.h >= WS.open && t.h < (t.dow === "Sun" ? WS.sunClose : WS.close); }
  function pct(a, b) { return b ? Math.round(100 * a / b) + "%" : "—"; }

  /* ---------- landing-page enquiries -> Leads (admin only, on load) ---------- */
  async function sync(c) {
    try {
      var sn = await c.db.collection("workshopLeads").where("synced", "==", false).get();
      if (sn.empty) return 0;
      var counts = c.openCounts(), made = 0, merged = 0;
      for (var i = 0; i < sn.docs.length; i++) {
        var d = sn.docs[i], w = d.data(), id = d.id, ex = c.byId(id), b = c.db.batch();
        var utm = { source: w.utmSource || "", medium: w.utmMedium || "", campaign: w.utmCampaign || "", content: w.utmContent || "", page: w.pageUrl || "" };
        var common = { ws: true, wsCollege: w.college || "", wsBranch: w.branch || "", wsYear: w.year || "", wsExp: w.exp || "", wsUtm: utm, wsConsentAt: w.consentAt || null, wsConsentVersion: w.consentVersion || "" };
        var who = c.knownPerson(id, w.email);
        if (who) { b.update(d.ref, { synced: true, leadId: "", note: "Already an LMS " + who }); await b.commit(); continue; }
        if (ex) {
          /* SOP 4: a duplicate is appended to the existing lead; the owner stays */
          common.updatedAt = c.FV.serverTimestamp(); common.updatedBy = c.ME.uid;
          if (!ex.course) common.course = WS.course;
          b.update(c.db.doc("leads/" + id), common);
          b.set(c.db.collection("leads/" + id + "/activity").doc(), { type: "update", text: "Registered again on the workshop page (" + (utm.campaign || utm.source || "direct") + ")", by: c.ME.uid, byName: c.ME.name || c.ME.email, at: c.FV.serverTimestamp() });
          merged++;
        } else {
          var to = c.pickLeastLoaded(counts) || c.ME.uid;
          b.set(c.db.doc("leads/" + id), Object.assign({
            name: w.name || "", course: WS.course, source: WS.source, city: w.city || "", email: w.email || "", stage: "new", nextFollowUp: c.today(),
            assignedTo: to, lastNote: "", contactCount: 0, createdAt: c.FV.serverTimestamp(), createdBy: c.ME.uid, updatedAt: c.FV.serverTimestamp(), updatedBy: c.ME.uid
          }, common));
          b.set(c.db.collection("leads/" + id + "/activity").doc(), { type: "created", text: "Workshop page enquiry" + (w.college ? " · " + w.college : "") + " · assigned to " + c.teamName(to), by: c.ME.uid, byName: c.ME.name || c.ME.email, at: c.FV.serverTimestamp() });
          made++;
        }
        b.update(d.ref, { synced: true, leadId: id, syncedAt: c.FV.serverTimestamp() });
        await b.commit();
      }
      if (made || merged) c.toast(made + " new workshop lead" + (made === 1 ? "" : "s") + (merged ? ", " + merged + " merged into existing" : ""));
      return made + merged;
    } catch (e) { return 0; }
  }

  /* ---------- Workshop page: SOP section 13 metrics + roster ---------- */
  function page(c) {
    var all = c.pool().filter(isWs), now = Date.now();
    var contacted = all.filter(function (l) { return (l.contactCount || 0) > 0; });
    var sla = all.filter(function (l) {
      var cr = c.toDate(l.createdAt); if (!cr || !staffed(cr)) return false;
      if (l.firstContactAt) return true;
      return !(l.contactCount > 0) && now - cr.getTime() > WS.slaMinutes * 60000;
    });
    var slaOk = sla.filter(function (l) { return l.firstContactAt && c.toDate(l.firstContactAt) - c.toDate(l.createdAt) <= WS.slaMinutes * 60000; });
    var enrolled = all.filter(paid);
    var revenue = enrolled.reduce(function (a, l) { return a + (Number(l.wsAmount) || 0); }, 0);
    var exc = all.filter(function (l) { return l.wsPay === "failed" || l.wsPay === "exception" || l.wsPay === "pending"; });
    var attDone = enrolled.filter(attended);
    var evald = enrolled.filter(function (l) { return l.wsProj === "approved" || l.wsProj === "revision" || l.wsProj === "submitted"; });
    var approved = enrolled.filter(function (l) { return l.wsProj === "approved"; });
    var elig = enrolled.filter(eligible), issued = enrolled.filter(function (l) { return l.wsCert === "issued"; });
    function tile(t, v, s) { return '<div class="card"><div class="muted small">' + c.esc(t) + '</div><div style="font-size:26px;font-weight:800;margin:2px 0">' + v + '</div><div class="muted small">' + s + "</div></div>"; }
    var byExec = {};
    all.forEach(function (l) { var k = l.assignedTo || ""; (byExec[k] = byExec[k] || { n: 0, p: 0 }).n++; if (paid(l)) byExec[k].p++; });
    var rows = all.slice().sort(function (a, b) { return (c.toDate(b.createdAt) || 0) - (c.toDate(a.createdAt) || 0); });
    c.view.innerHTML = '<div class="phead"><div><h1>Workshop</h1><p>' + c.esc(WS.course) + " · " + c.esc(c.money(WS.fee)) + " per student · 12 instructional hours" + (c.ADMIN ? "" : " · your leads") + "</p></div></div>" +
      '<div class="stats" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px">' +
      tile("New leads", all.length, "workshop page + tagged") +
      tile("Contact rate", pct(contacted.length, all.length), contacted.length + " of " + all.length + " contacted") +
      tile("Contact SLA (" + WS.slaMinutes + " min)", pct(slaOk.length, sla.length), "staffed hours only · counted from first use") +
      tile("Lead to paid", pct(enrolled.length, all.length), enrolled.length + " enrolled") +
      tile("Revenue collected", c.money(revenue), "verified payments, refunds excluded") +
      tile("Payment exceptions", exc.length, "pending, failed or mismatched") +
      tile("Attendance complete", pct(attDone.length, enrolled.length), "both days recorded") +
      tile("Project approval", pct(approved.length, evald.length), approved.length + " approved") +
      tile("Certificates issued", pct(issued.length, elig.length), issued.length + " of " + elig.length + " eligible") + "</div>" +
      (c.ADMIN ? '<div class="card" style="margin-bottom:16px"><h3 style="margin-bottom:8px">Executive conversion</h3>' + (Object.keys(byExec).length ? '<table class="tbl" style="width:100%"><thead><tr><th align="left">Owner</th><th align="right">Leads</th><th align="right">Enrolled</th><th align="right">Conversion</th></tr></thead><tbody>' +
        Object.keys(byExec).map(function (k) { var e = byExec[k]; return "<tr><td>" + c.esc(c.teamName(k)) + '</td><td align="right">' + e.n + '</td><td align="right">' + e.p + '</td><td align="right">' + pct(e.p, e.n) + "</td></tr>"; }).join("") + "</tbody></table>" : '<p class="muted">No workshop leads yet.</p>') + "</div>" : "") +
      (exc.length && c.ADMIN ? '<div class="card" style="margin-bottom:16px;border-color:#b8791f"><h3 style="margin-bottom:8px">Payment exceptions</h3>' + exc.map(function (l) { return '<div class="small"><a href="#" data-open="' + c.esc(l.id) + '">' + c.esc(l.name || c.prettyPhone(l.id)) + "</a> · " + c.esc(label(PAY, l.wsPay)) + (l.wsRef ? " · " + c.esc(l.wsRef) : "") + "</div>"; }).join("") + "</div>" : "") +
      '<div class="card"><h3 style="margin-bottom:8px">Roster (' + rows.length + ')</h3>' +
      (rows.length ? '<div style="overflow-x:auto"><table class="tbl" style="width:100%;min-width:760px"><thead><tr><th align="left">Student</th><th align="left">Owner</th><th align="left">Payment</th><th align="left">Enrollment</th><th align="right">Hours</th><th align="left">Project</th><th align="left">Certificate</th></tr></thead><tbody>' +
        rows.map(function (l) {
          return '<tr data-open="' + c.esc(l.id) + '" style="cursor:pointer"><td><b>' + c.esc(l.name || "No name") + '</b><div class="muted small">' + c.esc(c.prettyPhone(l.id)) + (l.wsCollege ? " · " + c.esc(l.wsCollege) : "") + "</div></td><td>" + c.esc(c.teamName(l.assignedTo)) + "</td><td>" + c.esc(label(PAY, l.wsPay)) + (paid(l) ? " · " + c.esc(c.money(l.wsAmount)) : "") + "</td><td>" + c.esc(l.wsEnroll || "—") +
            '</td><td align="right">' + (attended(l) ? hrs(l) + " / " + WS.hoursPerDay * 2 : "—") + "</td><td>" + c.esc(label(PROJ, l.wsProj)) + "</td><td>" + (l.wsCert === "issued" ? "Issued " + c.esc(l.wsCertId || "") : eligible(l) ? "Eligible" : "—") + "</td></tr>";
        }).join("") + "</tbody></table></div>" : '<p class="muted">No workshop leads yet. They appear here when someone registers on the workshop page.</p>') + "</div>";
    Array.prototype.forEach.call(c.view.querySelectorAll("[data-open]"), function (el) { el.onclick = function (e) { e.preventDefault(); c.openLead(el.getAttribute("data-open")); }; });
  }

  /* ---------- block inside the lead sheet ---------- */
  function sheetBlock(l, c) {
    if (!isWs(l)) return "";
    var ro = c.ADMIN ? "" : " disabled";
    var h = '<details class="card" style="margin-bottom:16px;padding:12px" open><summary class="lbl" style="cursor:pointer">🛠 Workshop (' + c.esc(c.money(WS.fee)) + ")</summary>" +
      '<dl class="kv" style="margin:8px 0"><dt>Payment</dt><dd>' + c.esc(label(PAY, l.wsPay)) + (paid(l) ? " · " + c.esc(c.money(l.wsAmount)) : "") + (l.wsRef ? " · ref " + c.esc(l.wsRef) : "") + "</dd><dt>Enrollment ID</dt><dd>" + c.esc(l.wsEnroll || "—") + "</dd>" +
      (l.wsCollege ? "<dt>College</dt><dd>" + c.esc(l.wsCollege) + (l.wsBranch ? " · " + c.esc(l.wsBranch) : "") + (l.wsYear ? " · " + c.esc(l.wsYear) : "") + "</dd>" : "") +
      "<dt>Certificate</dt><dd>" + (l.wsCert === "issued" ? "Issued " + c.esc(l.wsCertId || "") : eligible(l) ? "Eligible, not issued yet" : "Not eligible yet") + "</dd></dl>";
    if (!c.ADMIN) return h + '<p class="muted small">Payment, attendance and project status are recorded by the admin.</p></details>';
    h += '<div class="grid2"><div class="field"><label class="lbl" for="wsp">Payment status</label><select id="wsp">' + PAY.map(function (p) { return '<option value="' + p[0] + '"' + ((l.wsPay || "") === p[0] ? " selected" : "") + ">" + p[1] + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label class="lbl" for="wsa">Amount received (₹)</label><input id="wsa" type="number" min="0" value="' + c.esc(l.wsAmount || WS.fee) + '"></div></div>' +
      '<div class="field"><label class="lbl" for="wsr">PayU transaction ID or UTR</label><input id="wsr" autocomplete="off" value="' + c.esc(l.wsRef || "") + '"></div>' +
      '<p class="muted small" style="margin:0 0 8px">Mark Verified only after the payment shows in your PayU dashboard (SOP: never from a screenshot or the browser redirect).</p>' +
      '<p style="margin:0 0 14px"><button class="btn sm" type="button" id="wsPaySave">Save payment</button></p>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="wsh1">Day 1 hours attended (of ' + WS.hoursPerDay + ')</label><input id="wsh1" type="number" min="0" max="' + WS.hoursPerDay + '" step="0.25" value="' + c.esc(l.wsH1 === undefined ? "" : l.wsH1) + '"' + (paid(l) ? "" : " disabled") + '></div>' +
      '<div class="field"><label class="lbl" for="wsh2">Day 2 hours attended (of ' + WS.hoursPerDay + ')</label><input id="wsh2" type="number" min="0" max="' + WS.hoursPerDay + '" step="0.25" value="' + c.esc(l.wsH2 === undefined ? "" : l.wsH2) + '"' + (paid(l) ? "" : " disabled") + "></div></div>" +
      '<div class="field"><label class="lbl" for="wspj">Project</label><select id="wspj"' + (paid(l) ? "" : " disabled") + ">" + PROJ.map(function (p) { return '<option value="' + p[0] + '"' + ((l.wsProj || "") === p[0] ? " selected" : "") + ">" + p[1] + "</option>"; }).join("") + "</select></div>" +
      '<p class="muted small" style="margin:0 0 8px">Certificate rule: payment verified, at least ' + need() + " of " + WS.hoursPerDay * 2 + " hours (" + Math.round(WS.threshold * 100) + "%, awaiting management sign-off) and project approved.</p>" +
      '<p class="row" style="margin:0"><button class="btn sm line" type="button" id="wsAcadSave"' + (paid(l) ? "" : " disabled") + '>Save attendance and project</button>' +
      '<button class="btn sm" type="button" id="wsCertBtn"' + (eligible(l) && l.wsCert !== "issued" ? "" : " disabled") + ">Issue certificate</button></p></details>";
    return h;
  }
  function wire(sh, l, c) {
    if (!c.ADMIN || !$1(sh, "#wsPaySave")) return;
    var id = l.id;
    function nextNo(field, prefix) {
      var n = 0; c.allLeads().forEach(function (x) { var m = String(x[field] || "").match(/(\d+)$/); if (m) n = Math.max(n, Number(m[1])); });
      return prefix + String(n + 1).padStart(4, "0");
    }
    $1(sh, "#wsPaySave").onclick = async function () {
      var st = $1(sh, "#wsp").value, amt = Number($1(sh, "#wsa").value) || 0, ref = $1(sh, "#wsr").value.trim();
      if (st === "verified" && (!amt || !ref)) return c.toast("Enter the amount and the PayU transaction ID or UTR", true);
      var d = { ws: true, wsPay: st, wsAmount: st === "verified" ? amt : 0, wsRef: ref }, txt = "Workshop payment: " + label(PAY, st) + (st === "verified" ? " · " + c.money(amt) + " · " + ref : "");
      if (st === "verified") { if (!l.wsEnroll) { d.wsEnroll = nextNo("wsEnroll", "NLW-ENR-"); txt += " · " + d.wsEnroll; } d.nextFollowUp = ""; d.wsPaidAt = c.FV.serverTimestamp(); }
      try { await c.patch(id, d); await c.log(id, "update", txt); c.toast("Payment saved"); c.openLead(id); } catch (e) { c.toast(c.friendly(e), true); }
    };
    $1(sh, "#wsAcadSave").onclick = async function () {
      var a = $1(sh, "#wsh1").value, b = $1(sh, "#wsh2").value, pj = $1(sh, "#wspj").value, mx = WS.hoursPerDay;
      if ((a !== "" && (Number(a) < 0 || Number(a) > mx)) || (b !== "" && (Number(b) < 0 || Number(b) > mx))) return c.toast("Hours must be between 0 and " + mx, true);
      var d = { wsProj: pj };
      if (a !== "") d.wsH1 = Number(a); if (b !== "") d.wsH2 = Number(b);
      try { await c.patch(id, d); await c.log(id, "update", "Workshop attendance " + (a === "" ? "–" : a) + " h + " + (b === "" ? "–" : b) + " h · project: " + label(PROJ, pj)); c.toast("Saved"); c.openLead(id); } catch (e) { c.toast(c.friendly(e), true); }
    };
    $1(sh, "#wsCertBtn").onclick = async function () {
      var fresh = c.byId(id) || l;
      if (!eligible(fresh)) return c.toast("Not eligible yet", true);
      var cid = nextNo("wsCertId", "NLW-CERT-");
      try { await c.patch(id, { wsCert: "issued", wsCertId: cid, wsCertAt: c.FV.serverTimestamp() }); await c.log(id, "update", "Workshop certificate recorded: " + cid); c.toast("Certificate " + cid + " recorded"); c.openLead(id); } catch (e) { c.toast(c.friendly(e), true); }
    };
  }
  function $1(r, s) { return r.querySelector(s); }

  window.NLWS = { WS: WS, isWs: isWs, paid: paid, sync: sync, page: page, sheetBlock: sheetBlock, wire: wire, eligible: eligible };
})();
