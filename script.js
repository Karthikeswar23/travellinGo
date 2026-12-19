"use strict";
/* TripMate.AI front end. Plain JavaScript, no build step.
   Every value that comes from the API, the web or the user is passed through escapeHtml()
   before it is written with innerHTML, or is written with textContent. */

/* ---------------------------------------------------------------
   Helpers
--------------------------------------------------------------- */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
const EST = '<span class="est-tag" title="AI estimate, not a quote">Estimate</span>';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const store = {
    get(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw === null ? fallback : JSON.parse(raw);
        } catch (e) { return fallback; }
    },
    set(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage may be blocked */ }
    },
};

const STATE = {
    lastPlan: null,
    planToken: 0,
    abort: null,
    chatHistory: [],
    chatContext: null,
    chatBusy: false,
    scenario: "comfort",
    flowDirty: false,
    zoom: 1,
    autoFit: true,
    mapPlan: -1,
    roadPlan: -1,
    roadInfo: null,
    leaflet: null,
};

const FLOW = { W: 1150, NODE_W: 230, GAP: 50 };

/* ---------------------------------------------------------------
   Element references
--------------------------------------------------------------- */
const el = {
    sidebar: $("#sidebar"), backdrop: $("#backdrop"),
    sidebarOpen: $("#sidebar-toggle-btn"), sidebarClose: $("#sidebar-close-btn"),
    searchBtn: $("#search-toggle-btn"),
    chatPanel: $("#chat-overlay"), chatOpen: $("#chat-toggle-btn"), chatClose: $("#chat-close-btn"),
    chatBox: $("#chat-box"), chatInput: $("#chat-input-field"), chatSend: $("#chat-send-btn"),
    chatNew: $("#new-chat-btn"), chatSuggestions: $("#chat-suggestions"),
    form: $("#plan-form"), formError: $("#form-error"), submit: $("#plan-submit-btn"), submitLabel: $("#plan-submit-label"),
    origin: $("#origin-input"), destination: $("#destination-input"), budget: $("#budget-input"),
    days: $("#days-input"), group: $("#group-input"), food: $("#food-input"),
    sideLocation: $("#user-location-input"), detect: $("#detect-loc-btn"),
    dark: $("#dark-mode-checkbox"), history: $("#thread-history"), flowBtn: $("#view-active-flow-btn"),
    banner: $("#banner"), welcome: $("#welcome-hero"), suggestions: $("#suggestions"),
    results: $("#results"), header: $("#trip-header"), tabs: $("#result-tabs"),
    loader: $("#global-loader"), loaderStatus: $("#loader-status"), loaderCancel: $("#loader-cancel-btn"),
};

/* ---------------------------------------------------------------
   Theme
--------------------------------------------------------------- */
el.dark.checked = document.documentElement.getAttribute("data-theme") === "dark";
el.dark.addEventListener("change", () => {
    const theme = el.dark.checked ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("tm_theme", theme); } catch (e) { /* ignore */ }
});

/* ---------------------------------------------------------------
   Sidebar and chat open/close (focus management, Escape, backdrop)
--------------------------------------------------------------- */
let lastFocus = null;

function openSidebar() {
    lastFocus = document.activeElement;
    el.sidebar.classList.add("open");
    el.sidebar.setAttribute("aria-hidden", "false");
    el.backdrop.classList.remove("hidden");
    el.sidebarOpen.setAttribute("aria-expanded", "true");
    el.sidebarClose.focus();
}
function closeSidebar(restoreFocus = true) {
    if (!el.sidebar.classList.contains("open")) return;
    el.sidebar.classList.remove("open");
    el.sidebar.setAttribute("aria-hidden", "true");
    el.backdrop.classList.add("hidden");
    el.sidebarOpen.setAttribute("aria-expanded", "false");
    if (restoreFocus && lastFocus) lastFocus.focus();
}
function isChatOpen() { return !el.chatPanel.classList.contains("hidden"); }
function openChat() {
    el.chatPanel.classList.remove("hidden");
    el.chatOpen.setAttribute("aria-expanded", "true");
    if (window.matchMedia("(max-width: 599px)").matches) document.body.style.overflow = "hidden";
    renderChatSuggestions();
    el.chatInput.focus();
}
function closeChat() {
    el.chatPanel.classList.add("hidden");
    el.chatOpen.setAttribute("aria-expanded", "false");
    document.body.style.overflow = "";
    el.chatOpen.focus();
}

el.sidebarOpen.addEventListener("click", openSidebar);
el.sidebarClose.addEventListener("click", () => closeSidebar());
el.backdrop.addEventListener("click", () => closeSidebar());
el.chatOpen.addEventListener("click", () => (isChatOpen() ? closeChat() : openChat()));
el.chatClose.addEventListener("click", closeChat);
document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (isChatOpen()) closeChat();
    else closeSidebar();
});
el.searchBtn.addEventListener("click", () => {
    $("#planner").scrollIntoView({ behavior: "smooth", block: "start" });
    el.destination.focus({ preventScroll: true });
});

/* ---------------------------------------------------------------
   Starting city (sidebar and form stay in sync). Location is detected only on request.
--------------------------------------------------------------- */
const savedOrigin = store.get("tm_origin", "Delhi");
el.origin.value = savedOrigin;
el.sideLocation.value = savedOrigin;
function setOrigin(value) {
    el.origin.value = value;
    el.sideLocation.value = value;
    store.set("tm_origin", value);
}
el.origin.addEventListener("input", () => setOrigin(el.origin.value));
el.sideLocation.addEventListener("input", () => setOrigin(el.sideLocation.value));

el.detect.addEventListener("click", () => {
    if (!navigator.geolocation) {
        showBanner("Your browser cannot share its location. Please type your starting city.", "error");
        return;
    }
    el.detect.disabled = true;
    navigator.geolocation.getCurrentPosition(async (pos) => {
        try {
            const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`;
            const res = await fetch(url, { headers: { "Accept-Language": "en" } });
            const data = await res.json();
            const a = data.address || {};
            const city = a.city || a.town || a.village || a.county || a.state_district;
            if (city) setOrigin(city);
            else showBanner("Could not work out your city. Please type it.", "error");
        } catch (e) {
            showBanner("Could not look up your city. Please type it.", "error");
        } finally { el.detect.disabled = false; }
    }, () => {
        el.detect.disabled = false;
        showBanner("Location permission was not given. Please type your starting city.", "error");
    }, { timeout: 10000 });
});

/* ---------------------------------------------------------------
   Banner and recent destinations
--------------------------------------------------------------- */
function showBanner(message, type = "warn", list = []) {
    el.banner.className = "banner" + (type === "error" ? " error" : "");
    el.banner.innerHTML = `<span>${escapeHtml(message)}</span>` +
        (list.length ? `<ul>${list.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>` : "");
    el.banner.hidden = false;
}
function hideBanner() { el.banner.hidden = true; el.banner.innerHTML = ""; }

let recent = store.get("tm_recent", []);
function renderRecent() {
    if (!recent.length) {
        el.history.innerHTML = `<p class="empty-msg">No searches recorded yet.</p>`;
        return;
    }
    el.history.innerHTML = recent.map((r, i) =>
        `<button type="button" class="thread-item" data-i="${i}"><span>${escapeHtml(r)}</span><svg class="icon" aria-hidden="true"><use href="#i-pin"/></svg></button>`).join("");
}
function addRecent(name) {
    recent = [name, ...recent.filter((r) => r.toLowerCase() !== name.toLowerCase())].slice(0, 6);
    store.set("tm_recent", recent);
    renderRecent();
}
el.history.addEventListener("click", (e) => {
    const btn = e.target.closest(".thread-item");
    if (!btn) return;
    el.destination.value = recent[Number(btn.dataset.i)] || "";
    closeSidebar(false);
    el.form.requestSubmit();
});
renderRecent();

/* ---------------------------------------------------------------
   Network
--------------------------------------------------------------- */
async function api(path, options = {}) {
    let res;
    try {
        res = await fetch(path, {
            ...options,
            headers: { "Content-Type": "application/json" },
        });
    } catch (e) {
        if (e.name === "AbortError") throw e;
        throw new Error("Could not reach the server. Check your internet connection and try again.");
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* body was not JSON */ }
    if (!res.ok) {
        let message = data && typeof data.detail === "string" ? data.detail : "";
        if (!message && data && Array.isArray(data.detail)) message = "Please check the details you entered and try again.";
        throw new Error(message || "The server had a problem. Please try again.");
    }
    return data;
}

function showLoader(text) {
    el.loaderStatus.textContent = text;
    el.loader.classList.remove("hidden");
    el.loaderCancel.focus();
}
function hideLoader() { el.loader.classList.add("hidden"); }

const LOADING_MESSAGES = ["Searching the web…", "Planning your itinerary…", "Estimating costs…", "Checking safety news…", "Almost there…"];

async function withLoader(first, work) {
    STATE.abort = new AbortController();
    const timeout = setTimeout(() => STATE.abort.abort("timeout"), 75000);
    let i = 0;
    showLoader(first);
    const timer = setInterval(() => { i = (i + 1) % LOADING_MESSAGES.length; el.loaderStatus.textContent = LOADING_MESSAGES[i]; }, 6000);
    el.submit.disabled = true;
    try {
        return await work(STATE.abort.signal);
    } catch (e) {
        if (e.name === "AbortError") {
            if (STATE.abort.signal.reason === "timeout") throw new Error("This is taking longer than expected. Please try again in a moment.");
            return null; // cancelled by the user
        }
        throw e;
    } finally {
        clearTimeout(timeout); clearInterval(timer);
        hideLoader();
        el.submit.disabled = false;
        el.submit.focus({ preventScroll: true });
    }
}
el.loaderCancel.addEventListener("click", () => { if (STATE.abort) STATE.abort.abort("user"); });

/* ---------------------------------------------------------------
   Form
--------------------------------------------------------------- */
function setFieldError(input, invalid) { input.setAttribute("aria-invalid", invalid ? "true" : "false"); }

function showFormError(message, input) {
    el.formError.textContent = message;
    el.formError.hidden = false;
    if (input) input.focus();
}

function readPrefs() {
    el.formError.hidden = true;
    [el.origin, el.destination, el.budget, el.days, el.group].forEach((i) => setFieldError(i, false));

    const origin = el.origin.value.trim();
    if (origin.length < 2) { setFieldError(el.origin, true); showFormError("Please enter your starting city.", el.origin); return null; }

    const days = Number(el.days.value);
    if (!Number.isInteger(days) || days < 1 || days > 14) { setFieldError(el.days, true); showFormError("Trip length must be between 1 and 14 days.", el.days); return null; }

    const group = Number(el.group.value);
    if (!Number.isInteger(group) || group < 1 || group > 20) { setFieldError(el.group, true); showFormError("Group size must be between 1 and 20 travellers.", el.group); return null; }

    let budget = null;
    if (el.budget.value.trim() !== "") {
        budget = Number(el.budget.value);
        if (!Number.isFinite(budget) || budget < 500 || budget > 10000000) {
            setFieldError(el.budget, true); showFormError("Budget should be at least ₹500 per person, or leave it empty.", el.budget); return null;
        }
        budget = Math.round(budget);
    }

    const destination = el.destination.value.trim();
    if (destination && destination.length < 2) { setFieldError(el.destination, true); showFormError("Destination is too short.", el.destination); return null; }

    const interests = $$('input[name="interest"]:checked').map((i) => i.value);
    if (interests.length > 8) { showFormError("Please pick at most 8 interests."); return null; }

    const prefs = { origin, days, group_size: group, interests, food_pref: el.food.value };
    if (budget) prefs.budget_inr = budget;
    return { prefs, destination };
}

el.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const read = readPrefs();
    if (!read) return;
    hideBanner();
    try {
        if (read.destination) await runPlan(read.destination, read.prefs);
        else await runSuggest(read.prefs);
    } catch (e) {
        showBanner(e.message || "Something went wrong. Please try again.", "error");
    }
});

$$('input[name="interest"]').forEach((box) => box.addEventListener("change", () => {
    if ($$('input[name="interest"]:checked').length > 8) {
        box.checked = false;
        showFormError("Please pick at most 8 interests.");
    } else { el.formError.hidden = true; }
}));

async function runSuggest(prefs) {
    const data = await withLoader("Finding destinations for you…", (signal) =>
        api("/api/suggest", { method: "POST", body: JSON.stringify(prefs), signal }));
    if (!data) return;
    renderSuggestions(data);
}

async function runPlan(destination, prefs) {
    const data = await withLoader(`Planning ${destination}…`, (signal) =>
        api("/api/plan", { method: "POST", body: JSON.stringify({ ...prefs, destination }), signal }));
    if (!data) return;
    STATE.lastPlan = data;
    STATE.planToken += 1;
    addRecent(data.destination || destination);
    renderPlan(data);
}

/* ---------------------------------------------------------------
   Suggestions
--------------------------------------------------------------- */
function renderSuggestions(data) {
    el.results.hidden = true;
    el.welcome.hidden = true;
    const cards = data.suggestions.map((s, i) => `
        <article class="brutal-card">
            <div>
                <h3 class="card-title">${escapeHtml(s.name)}</h3>
                <p class="card-sub">${escapeHtml(s.state)}${s.suggested_days ? ` · ${escapeHtml(s.suggested_days)} days` : ""}${s.best_time ? ` · Best: ${escapeHtml(s.best_time)}` : ""}</p>
                <p class="card-description">${escapeHtml(s.why)}</p>
                <div class="chip-row" style="margin-top:10px">${(s.best_for || []).map((t) => `<span class="meta-pill">${escapeHtml(t)}</span>`).join("")}</div>
            </div>
            <div class="card-meta-row">
                <span class="card-price">${s.est_cost_per_person_inr ? inr(s.est_cost_per_person_inr) + " per person" : "Cost not estimated"} ${s.est_cost_per_person_inr ? EST : ""}</span>
                <button type="button" class="secondary-btn plan-this" data-i="${i}">Plan this trip</button>
            </div>
        </article>`).join("");
    el.suggestions.innerHTML = `<h2>Destinations that fit your trip</h2><div class="cards-grid">${cards}</div>` +
        (data.notes && data.notes.length ? `<p class="muted small" style="margin-top:10px">${escapeHtml(data.notes[0])}</p>` : "");
    el.suggestions.hidden = false;
    el.suggestions.dataset.items = JSON.stringify(data.suggestions.map((s) => s.name));
    el.suggestions.scrollIntoView({ behavior: "smooth", block: "start" });
}

el.suggestions.addEventListener("click", (e) => {
    const btn = e.target.closest(".plan-this");
    if (!btn) return;
    const names = JSON.parse(el.suggestions.dataset.items || "[]");
    const name = names[Number(btn.dataset.i)];
    if (!name) return;
    el.destination.value = name;
    el.form.requestSubmit();
});

/* ---------------------------------------------------------------
   Results: tabs
--------------------------------------------------------------- */
function statusClass(status) {
    return { Safe: "green", Caution: "yellow", Danger: "red" }[status] || "grey";
}

function showTab(name, focusTab = false) {
    $$(".pill-tab", el.tabs).forEach((tab) => {
        const on = tab.dataset.tab === name;
        tab.classList.toggle("active", on);
        tab.setAttribute("aria-selected", on ? "true" : "false");
        tab.tabIndex = on ? 0 : -1;
        if (on && focusTab) tab.focus();
    });
    $$(".tab-panel").forEach((panel) => { panel.hidden = panel.id !== `panel-${name}`; });
    if (name === "map") ensureMap();
    if (name === "routes") { ensureFlowchart(); ensureRoadInfo(); }
}

el.tabs.addEventListener("click", (e) => {
    const tab = e.target.closest(".pill-tab");
    if (tab) showTab(tab.dataset.tab);
});
el.tabs.addEventListener("keydown", (e) => {
    const tabs = $$(".pill-tab", el.tabs);
    const index = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    let next = null;
    if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    showTab(tabs[next].dataset.tab, true);
});

/* ---------------------------------------------------------------
   Results: render
--------------------------------------------------------------- */
function renderPlan(d) {
    el.suggestions.hidden = true;
    el.welcome.hidden = true;
    el.results.hidden = false;
    STATE.scenario = (d.budget && d.budget.recommended) || "comfort";
    STATE.flowDirty = true;
    STATE.roadInfo = null;
    flow.section.hidden = false;

    const r = d.request || {};
    el.header.innerHTML = `
        <h2>${escapeHtml(d.destination)}</h2>
        <div class="trip-meta">
            <span class="meta-pill">From ${escapeHtml(r.origin)}</span>
            <span class="meta-pill">${escapeHtml(r.days)} day${r.days === 1 ? "" : "s"}</span>
            <span class="meta-pill">${escapeHtml(r.group_size)} traveller${r.group_size === 1 ? "" : "s"}</span>
            ${r.budget_inr ? `<span class="meta-pill">Budget ${inr(r.budget_inr)} per person</span>` : ""}
            ${(r.interests || []).map((i) => `<span class="meta-pill">${escapeHtml(i)}</span>`).join("")}
        </div>`;

    $("#panel-overview").innerHTML = overviewHtml(d);
    $("#panel-itinerary").innerHTML = itineraryHtml(d);
    $("#panel-budget").innerHTML = budgetHtml(d);
    $("#panel-food").innerHTML = foodHtml(d);
    $("#panel-places").innerHTML = placesHtml(d);
    $("#panel-stays").innerHTML = staysHtml(d);
    $("#panel-safety").innerHTML = safetyHtml(d);
    $("#routes-summary").innerHTML = routesHtml(d);
    $("#route-list").innerHTML = routeListHtml(d);
    $("#map-list").innerHTML = "";
    $("#map-status").textContent = "Open this tab to load the map.";

    bindBudget(d);
    bindFood(d);

    const notes = (d.notes || []).slice();
    if (d.data_source === "sample") showBanner("Showing built-in sample data, not a live plan.", "warn", notes);
    else if (notes.length) showBanner("Good to know", "warn", notes);
    else hideBanner();

    setChatContext(d);
    showTab("overview");
    el.results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function noData(message) { return `<div class="panel-card"><p class="muted">${escapeHtml(message)}</p></div>`; }

function overviewHtml(d) {
    const b = d.budget || {};
    const rec = (b.scenarios || []).find((s) => s.key === b.recommended);
    const top = (d.places || []).slice(0, 3);
    let verdict = "";
    if (b.your_budget_inr && rec) {
        verdict = b.within_budget
            ? `<p class="verdict ok">Your ${inr(b.your_budget_inr)} budget covers the ${escapeHtml(rec.label)} plan, with about ${inr(b.headroom_inr)} to spare per person.</p>`
            : `<p class="verdict over">Even the ${escapeHtml(rec.label)} plan costs about ${inr(Math.abs(b.headroom_inr))} more per person than your ${inr(b.your_budget_inr)} budget.</p>`;
    }
    return `
    <div class="panel-card">
        ${d.summary ? `<p class="lead">${escapeHtml(d.summary)}</p>` : `<p class="muted">A written overview is not available for sample data.</p>`}
        <div class="facts-grid">
            ${d.best_time ? `<div class="fact"><b>Best time to visit</b><span>${escapeHtml(d.best_time)}</span></div>` : ""}
            <div class="fact"><b>Safety</b><span><span class="brutal-badge ${statusClass(d.safety.status)}">${escapeHtml(d.safety.status)}</span></span></div>
            ${rec ? `<div class="fact"><b>${escapeHtml(rec.label)} plan, per person</b><span>${inr(rec.per_person_total_inr)} ${EST}</span></div>` : ""}
            ${rec ? `<div class="fact"><b>Whole group</b><span>${inr(rec.group_total_inr)}</span></div>` : ""}
        </div>
        ${verdict ? `<div style="margin-top:14px">${verdict}</div>` : ""}
    </div>
    ${top.length ? `<div class="panel-card"><h3>Top places</h3><ul class="tips-list">${top.map((p) => `<li><strong>${escapeHtml(p.name)}</strong>${p.category ? ` (${escapeHtml(p.category)})` : ""}</li>`).join("")}</ul></div>` : ""}
    ${(d.local_tips || []).length ? `<div class="panel-card"><h3>Local tips</h3><ul class="tips-list">${d.local_tips.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>` : ""}
    ${(d.web_sources || []).length ? `<div class="panel-card"><h3>Web sources used</h3><ul class="tips-list">${d.web_sources.map((s) => `<li><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)}</a></li>`).join("")}</ul></div>` : ""}`;
}

function itineraryHtml(d) {
    if (!(d.itinerary || []).length) return noData("A day-by-day itinerary is not available for this result.");
    return d.itinerary.map((day) => `
        <article class="day-card">
            <h3><span class="day-badge">Day ${escapeHtml(day.day)}</span>${escapeHtml(day.title)}</h3>
            <ul class="timeline">${day.items.map((it) => `
                <li><span class="t-time">${escapeHtml(it.time || "·")}</span>
                <span>${escapeHtml(it.activity)}${it.place ? ` <strong>· ${escapeHtml(it.place)}</strong>` : ""}
                ${it.cost_inr ? `<br><span class="t-cost">${inr(it.cost_inr)} per person ${EST}</span>` : ""}</span></li>`).join("")}
            </ul>
        </article>`).join("") +
        `<p class="muted small">Timings and costs are AI estimates. Check opening hours before you go.</p>`;
}

/* ----- Budget ----- */
const SEGMENTS = [
    ["transport_inr", "Transport (return)", "seg-transport"],
    ["stay_inr", "Stay", "seg-stay"],
    ["food_inr", "Food", "seg-food"],
    ["sightseeing_inr", "Sightseeing", "seg-sight"],
    ["local_transport_inr", "Local transport", "seg-local"],
];

function budgetHtml(d) {
    const b = d.budget;
    if (!b || !b.scenarios || !b.scenarios.length) return noData("A budget breakdown is not available.");
    const max = Math.max(...b.scenarios.map((s) => s.per_person_total_inr), b.your_budget_inr || 0, 1);
    const bars = b.scenarios.map((s) => {
        const segs = SEGMENTS.map(([k, label, cls]) =>
            `<span class="bar-seg ${cls}" style="width:${((s[k] || 0) / max * 100).toFixed(2)}%" title="${escapeHtml(label)}: ${inr(s[k])}"></span>`).join("");
        const line = b.your_budget_inr ? `<span class="budget-line" style="left:${(b.your_budget_inr / max * 100).toFixed(2)}%" title="Your budget"></span>` : "";
        return `<div class="bar-row"><div class="bar-label"><span>${escapeHtml(s.label)}</span><span>${inr(s.per_person_total_inr)}</span></div><div class="bar-track" role="img" aria-label="${escapeHtml(s.label)} plan total ${inr(s.per_person_total_inr)} per person">${segs}${line}</div></div>`;
    }).join("");
    const legend = SEGMENTS.map(([, label, cls]) => `<span><i class="${cls}"></i>${escapeHtml(label)}</span>`).join("") +
        (b.your_budget_inr ? `<span><i style="background:var(--font-color)"></i>Your budget (${inr(b.your_budget_inr)})</span>` : "");
    return `
    <div class="panel-card">
        <h2>Budget per person ${EST}</h2>
        <div id="budget-verdict"></div>
        <div class="bars">${bars}</div>
        <div class="legend">${legend}</div>
    </div>
    <div class="panel-card">
        <h3>Breakdown</h3>
        <div class="scenario-tabs" role="group" aria-label="Choose a plan level">
            ${b.scenarios.map((s) => `<button type="button" class="pill-tab scenario-btn" data-key="${escapeHtml(s.key)}" aria-pressed="false">${escapeHtml(s.label)}</button>`).join("")}
        </div>
        <div id="budget-detail" class="table-scroll"></div>
        <h3>How this is worked out</h3>
        <ul class="assumptions">${(b.assumptions || []).map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
    </div>`;
}

function drawBudget(d, key) {
    const panel = $("#panel-budget");
    STATE.scenario = key;
    $$(".scenario-btn", panel).forEach((btn) => {
        const on = btn.dataset.key === key;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const s = d.budget.scenarios.find((x) => x.key === key);
    if (!s) return;
    const rows = SEGMENTS.map(([k, label]) => {
        const extra = k === "stay_inr" && s.hotel ? `<br><span class="muted small">${escapeHtml(s.hotel)}</span>` : "";
        return `<tr><td>${escapeHtml(label)}${extra}</td><td class="num">${inr(s[k])}</td></tr>`;
    }).join("");
    $("#budget-detail", panel).innerHTML = `<table class="data-table"><thead><tr><th>Item</th><th class="num">Per person</th></tr></thead><tbody>${rows}</tbody>
        <tfoot><tr><td>Total per person</td><td class="num">${inr(s.per_person_total_inr)}</td></tr>
        <tr><td>Whole group (${escapeHtml(d.request.group_size)})</td><td class="num">${inr(s.group_total_inr)}</td></tr></tfoot></table>`;
    const verdict = $("#budget-verdict", panel);
    if (d.budget.your_budget_inr) {
        verdict.innerHTML = s.within_budget
            ? `<p class="verdict ok">The ${escapeHtml(s.label)} plan fits your ${inr(d.budget.your_budget_inr)} budget, with ${inr(d.budget.your_budget_inr - s.per_person_total_inr)} to spare.</p>`
            : `<p class="verdict over">The ${escapeHtml(s.label)} plan is ${inr(s.per_person_total_inr - d.budget.your_budget_inr)} over your ${inr(d.budget.your_budget_inr)} budget.</p>`;
    } else {
        verdict.innerHTML = `<p class="verdict neutral">No budget entered. Add one to see which plan fits.</p>`;
    }
}

function bindBudget(d) {
    if (d.budget && d.budget.scenarios && d.budget.scenarios.length) drawBudget(d, STATE.scenario);
}
// One delegated listener for the life of the page, always reading the latest plan.
$("#panel-budget").addEventListener("click", (e) => {
    const btn = e.target.closest(".scenario-btn");
    if (btn && STATE.lastPlan) drawBudget(STATE.lastPlan, btn.dataset.key);
});

/* ----- Food, places, stays ----- */
function foodHtml(d) {
    if (!(d.restaurants || []).length) {
        return noData(d.data_source === "sample"
            ? "Restaurant suggestions are not available in sample data."
            : "No restaurants matched your food preference. Try 'Anything' in the form.");
    }
    return `<div class="panel-card">
        <h2>Where to eat ${EST}</h2>
        <p class="muted small">Prices and ratings are AI estimates based on typical places like these, not verified reviews.</p>
        <div class="filter-row" role="group" aria-label="Filter by diet">
            <button type="button" class="pill-tab food-filter active" data-diet="all" aria-pressed="true">All</button>
            <button type="button" class="pill-tab food-filter" data-diet="veg" aria-pressed="false">Vegetarian</button>
            <button type="button" class="pill-tab food-filter" data-diet="non-veg" aria-pressed="false">Non-veg</button>
        </div>
    </div>
    <div id="food-grid" class="cards-grid"></div>`;
}

function drawFood(d, diet) {
    const panel = $("#panel-food");
    const grid = $("#food-grid", panel);
    if (!grid) return;
    $$(".food-filter", panel).forEach((b) => { const on = b.dataset.diet === diet; b.classList.toggle("active", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
    {
        const list = d.restaurants.filter((r) => diet === "all" || r.diet === diet || r.diet === "both");
        grid.innerHTML = list.length ? list.map((r) => `
            <article class="brutal-card">
                <div>
                    <h3 class="card-title">${escapeHtml(r.name)}</h3>
                    <p class="card-sub">${escapeHtml([r.cuisine, r.area].filter(Boolean).join(" · "))}</p>
                    <p class="card-sub">${r.diet === "veg" ? "Vegetarian" : r.diet === "non-veg" ? "Non-vegetarian" : "Veg and non-veg"}</p>
                    ${r.basis ? `<p class="card-description">${escapeHtml(r.basis)}</p>` : ""}
                </div>
                <div class="card-meta-row">
                    <span>${r.rating_est ? `★ ${escapeHtml(r.rating_est)}` : "Rating unavailable"} ${r.rating_est ? EST : ""}</span>
                    <span class="card-price">${r.price_for_two_inr ? inr(r.price_for_two_inr) + " for two" : "Price unavailable"} ${r.price_for_two_inr ? EST : ""}</span>
                </div>
            </article>`).join("") : `<p class="muted">No places match this filter.</p>`;
    }
}

function bindFood(d) { drawFood(d, "all"); }
$("#panel-food").addEventListener("click", (e) => {
    const btn = e.target.closest(".food-filter");
    if (btn && STATE.lastPlan) drawFood(STATE.lastPlan, btn.dataset.diet);
});

function placesHtml(d) {
    if (!(d.places || []).length) return noData("No places are available.");
    return `<div class="cards-grid">${d.places.map((p) => `
        <article class="brutal-card">
            <div>
                <h3 class="card-title">${escapeHtml(p.name)}</h3>
                <p class="card-sub">${escapeHtml([p.category, p.area].filter(Boolean).join(" · "))}</p>
                <p class="card-description">${escapeHtml(p.description || "Popular point of interest.")}</p>
            </div>
            <div class="card-meta-row">
                <span>${p.rating_est ? `★ ${escapeHtml(p.rating_est)} ${EST}` : "Rating unavailable"}</span>
                <span class="card-price">${p.entry_fee_inr ? "Entry " + inr(p.entry_fee_inr) + " " + EST : "Free entry"}</span>
                ${p.hours_needed ? `<span class="muted small">About ${escapeHtml(p.hours_needed)} h</span>` : ""}
            </div>
        </article>`).join("")}</div>`;
}

function staysHtml(d) {
    if (!(d.hotels || []).length) return noData("No stay options are available.");
    const tier = { budget: "Budget", mid: "Mid-range", luxury: "Luxury" };
    return `<div class="panel-card"><p class="muted small">Nightly prices are AI estimates for a double room. Check booking sites for live rates.</p></div>
    <div class="cards-grid">${d.hotels.map((h) => `
        <article class="brutal-card">
            <div>
                <h3 class="card-title">${escapeHtml(h.name)}</h3>
                <p class="card-sub">${escapeHtml(tier[h.tier] || "Stay")}${h.area ? " · " + escapeHtml(h.area) : ""}</p>
            </div>
            <div class="card-meta-row">
                <span>${h.rating_est ? `★ ${escapeHtml(h.rating_est)} ${EST}` : "Rating unavailable"}</span>
                <span class="card-price">${h.price_per_night_inr ? inr(h.price_per_night_inr) + " / night " + EST : "Price unavailable"}</span>
            </div>
        </article>`).join("")}</div>`;
}

/* ----- Safety ----- */
function safetyHtml(d) {
    const s = d.safety || {};
    const sources = (s.sources || []).map((src) =>
        `<li><a href="${escapeHtml(src.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(src.title)}</a>${src.published_date ? ` <span class="muted small">(${escapeHtml(src.published_date)})</span>` : ""}</li>`).join("");
    return `<div class="panel-card">
        <h2>Safety and risk check</h2>
        <div class="badge-row">
            <span class="brutal-badge ${statusClass(s.status)}">Status: ${escapeHtml(s.status)}</span>
            ${s.risk_percent === null || s.risk_percent === undefined ? "" : `<span class="brutal-badge yellow">Risk index: ${escapeHtml(s.risk_percent)}%</span>`}
        </div>
        <p class="lead">${escapeHtml(s.summary)}</p>
        <h3>Recent news used</h3>
        ${sources ? `<ul class="tips-list">${sources}</ul>` : `<p class="muted">No recent news articles were found for this place, so the summary above is general. Check official travel advisories before you go.</p>`}
        <p class="muted small" style="margin-top:12px">The status and risk index are AI estimates based on the headlines above. They are not an official rating.</p>
    </div>`;
}

/* ----- Routes ----- */
const TIERS = ["high", "medium", "budget"];

function routesHtml(d) {
    const rows = TIERS.map((t) => d.routes[t]).filter((r) => r && r.segments.length);
    if (!rows.length) return noData("Route details are not available. Check IRCTC, airline and bus sites for your start city.");
    const origin = escapeHtml((d.request || {}).origin || "your city");
    const generic = d.data_source === "sample" ? `<p class="verdict over" style="margin-bottom:10px">These sample routes were written for a different start city and may not match ${origin}.</p>` : "";
    return `<div class="panel-card">
        <h2>Routes from ${origin} to ${escapeHtml(d.destination)}</h2>
        ${generic}
        <p class="muted small">One-way cost per person. ${EST} Check IRCTC, airline and bus sites for live fares and timetables.</p>
        <div class="table-scroll"><table class="data-table">
            <thead><tr><th>Route</th><th>Steps</th><th class="num">One-way cost</th><th class="num">Time</th></tr></thead>
            <tbody>${rows.map((r) => `<tr><td><strong>${escapeHtml(r.label)}</strong></td>
                <td>${escapeHtml(r.segments.map((s) => s.mode).join(" + "))}</td>
                <td class="num">${inr(r.total_cost_inr)}</td>
                <td class="num">${r.duration_hours ? "~" + escapeHtml(r.duration_hours) + " h" : "n/a"}</td></tr>`).join("")}</tbody>
        </table></div>
        <p id="road-info" class="muted" style="margin-top:10px" role="status"></p>
    </div>`;
}

function routeListHtml(d) {
    return TIERS.map((t) => d.routes[t]).filter((r) => r && r.segments.length).map((r) => `
        <article class="route-card">
            <h3><span>${escapeHtml(r.label)}</span><span class="step-cost">${inr(r.total_cost_inr)} ${EST}</span></h3>
            <ol class="steps">${r.segments.map((s) => `<li><span class="step-mode">${escapeHtml(s.mode)}</span><br>${escapeHtml(s.title)}${s.cost_inr ? `<br><span class="step-cost">${inr(s.cost_inr)}</span>` : ""}</li>`).join("")}</ol>
        </article>`).join("");
}

/* ---------------------------------------------------------------
   Flowchart (large screens). Nodes are measured, then stacked, so long text never overlaps.
--------------------------------------------------------------- */
const flow = {
    wrapper: $("#flowchart-canvas-wrapper"), sizer: $("#flowchart-sizer"), stage: $("#flowchart-stage"),
    canvas: $("#flowchart-canvas"), svg: $("#workflow-connections-svg"), section: $("#flowchart-section"),
    edges: [], height: 800,
};

function flowVisible() { return flow.section.offsetParent !== null && !$("#panel-routes").hidden; }

function ensureFlowchart() {
    if (!STATE.lastPlan || !flowVisible() || !STATE.flowDirty) return;
    renderFlowchart(STATE.lastPlan);
    STATE.flowDirty = false;
}

function makeNode(id, cls, category, title, pricing, hasIn, hasOut) {
    const node = document.createElement("div");
    node.className = `n8n-node ${cls}`;
    node.id = id;
    node.innerHTML = `${hasIn ? '<div class="n8n-node-port port-in"></div>' : ""}
        <div class="node-header">${escapeHtml(category)}</div>
        <div class="node-title">${escapeHtml(title)}</div>
        ${pricing ? `<div class="node-pricing">${escapeHtml(pricing)}</div>` : ""}
        ${hasOut ? '<div class="n8n-node-port port-out"></div>' : ""}`;
    flow.canvas.appendChild(node);
    return node;
}

function renderFlowchart(d) {
    flow.canvas.innerHTML = "";
    flow.svg.innerHTML = "";
    flow.edges = [];
    const lanes = TIERS.map((t) => d.routes[t]).filter((r) => r && r.segments.length);
    if (!lanes.length) { flow.section.hidden = true; return; }
    flow.section.hidden = false;

    const start = makeNode("n-start", "start-node", "Start", (d.request || {}).origin || "Start", "", false, true);
    const dest = makeNode("n-dest", "destination-node", "Destination", d.destination, "", true, true);
    const laneNodes = lanes.map((lane) => {
        const nodes = lane.segments.map((s, j) =>
            makeNode(`n-${lane.tier}-${j}`, "transit-node", `${lane.label} · ${s.mode}`, s.title, s.cost_inr ? `${inr(s.cost_inr)} (est.)` : "", true, true));
        flow.edges.push(["n-start", nodes[0].id]);
        nodes.forEach((n, j) => { if (j) flow.edges.push([nodes[j - 1].id, n.id]); });
        flow.edges.push([nodes[nodes.length - 1].id, "n-dest"]);
        return nodes;
    });
    const hotels = (d.hotels || []).slice(0, 4).map((h, i) => {
        const n = makeNode(`n-hotel-${i}`, "hotel-node", `Stay · ${h.tier}`, h.name, h.price_per_night_inr ? `${inr(h.price_per_night_inr)}/night (est.)` : "", true, false);
        flow.edges.push(["n-dest", n.id]);
        return n;
    });

    // Measure real heights (the section is visible), then place nodes with even gaps.
    const place = (node, centerX, top) => { node.style.left = `${Math.round(centerX - FLOW.NODE_W / 2)}px`; node.style.top = `${Math.round(top)}px`; return top + node.offsetHeight; };
    let y = 24;
    const startBottom = place(start, FLOW.W / 2, y);
    let laneBottom = startBottom;
    laneNodes.forEach((nodes, i) => {
        const cx = FLOW.W * (i + 0.5) / laneNodes.length;
        let ly = startBottom + FLOW.GAP + 10;
        nodes.forEach((n) => { ly = place(n, cx, ly) + FLOW.GAP; });
        laneBottom = Math.max(laneBottom, ly - FLOW.GAP);
    });
    const destBottom = place(dest, FLOW.W / 2, laneBottom + FLOW.GAP);
    let bottom = destBottom;
    hotels.forEach((n, i) => {
        bottom = Math.max(bottom, place(n, FLOW.W * (i + 0.5) / hotels.length, destBottom + FLOW.GAP + 10));
    });
    flow.height = Math.round(bottom + 40);
    flow.stage.style.width = `${FLOW.W}px`;
    flow.stage.style.height = `${flow.height}px`;

    STATE.autoFit = true;
    fitFlow();
    drawWires();
    $$(".n8n-node", flow.canvas).forEach(enableDrag);
}

function drawWires() {
    flow.svg.setAttribute("viewBox", `0 0 ${FLOW.W} ${flow.height}`);
    flow.svg.innerHTML = flow.edges.map(([from, to]) => {
        const a = document.getElementById(from), b = document.getElementById(to);
        if (!a || !b) return "";
        const x1 = a.offsetLeft + a.offsetWidth / 2, y1 = a.offsetTop + a.offsetHeight;
        const x2 = b.offsetLeft + b.offsetWidth / 2, y2 = b.offsetTop;
        const dy = Math.max(40, Math.abs(y2 - y1) / 2);
        return `<path class="n8n-wire-path" d="M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}"></path>`;
    }).join("");
}

function applyZoom() {
    flow.stage.style.transform = `scale(${STATE.zoom})`;
    flow.sizer.style.width = `${Math.round(FLOW.W * STATE.zoom)}px`;
    flow.sizer.style.height = `${Math.round(flow.height * STATE.zoom)}px`;
}
function fitFlow() {
    const available = flow.wrapper.clientWidth;
    STATE.zoom = available > 0 ? Math.min(1, Math.max(0.4, (available - 4) / FLOW.W)) : 1;
    applyZoom();
}
function zoomBy(step) {
    STATE.autoFit = false;
    STATE.zoom = Math.min(1.5, Math.max(0.4, +(STATE.zoom + step).toFixed(2)));
    applyZoom();
}
$("#zoom-in-btn").addEventListener("click", () => zoomBy(0.15));
$("#zoom-out-btn").addEventListener("click", () => zoomBy(-0.15));
$("#zoom-fit-btn").addEventListener("click", () => { STATE.autoFit = true; fitFlow(); flow.wrapper.scrollTo(0, 0); });

function enableDrag(node) {
    let startX = 0, startY = 0, originLeft = 0, originTop = 0, active = false;
    node.addEventListener("pointerdown", (e) => {
        active = true;
        startX = e.clientX; startY = e.clientY;
        originLeft = node.offsetLeft; originTop = node.offsetTop;
        node.setPointerCapture(e.pointerId);
        node.style.zIndex = 10;
    });
    node.addEventListener("pointermove", (e) => {
        if (!active) return;
        const k = STATE.zoom || 1;
        const left = Math.min(FLOW.W - node.offsetWidth, Math.max(0, originLeft + (e.clientX - startX) / k));
        const top = Math.min(flow.height - node.offsetHeight, Math.max(0, originTop + (e.clientY - startY) / k));
        node.style.left = `${left}px`;
        node.style.top = `${top}px`;
        drawWires();
    });
    const stop = () => { active = false; node.style.zIndex = ""; };
    node.addEventListener("pointerup", stop);
    node.addEventListener("pointercancel", stop);
}

let resizeTimer = null;
window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (!flowVisible()) { if (STATE.lastPlan) STATE.flowDirty = true; return; }
        if (STATE.flowDirty) ensureFlowchart();
        else if (STATE.autoFit) { fitFlow(); }
    }, 150);
});

el.flowBtn.addEventListener("click", () => {
    closeSidebar(false);
    if (!STATE.lastPlan) {
        showBanner("Plan a trip first, then its routes will show here.", "warn");
        $("#planner").scrollIntoView({ behavior: "smooth" });
        return;
    }
    showTab("routes");
    el.results.scrollIntoView({ behavior: "smooth", block: "start" });
});

/* ---------------------------------------------------------------
   Map and road distance (OpenStreetMap services, loaded only when needed)
--------------------------------------------------------------- */
const geo = { cache: store.get("tm_geo_v1", {}), last: 0 };

async function geocode(query) {
    if (Object.prototype.hasOwnProperty.call(geo.cache, query)) return geo.cache[query];
    await sleep(Math.max(0, 1100 - (Date.now() - geo.last))); // Nominatim allows 1 request per second
    geo.last = Date.now();
    try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(query)}`, { headers: { "Accept-Language": "en" } });
        if (!res.ok) return null;
        const rows = await res.json();
        const hit = rows && rows[0] ? [parseFloat(rows[0].lat), parseFloat(rows[0].lon)] : null;
        geo.cache[query] = hit;
        store.set("tm_geo_v1", geo.cache);
        return hit;
    } catch (e) { return null; }
}

function haversineKm(a, b) {
    const rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
}

async function ensureRoadInfo() {
    const d = STATE.lastPlan;
    const target = $("#road-info");
    if (!d || !target) return;
    if (STATE.roadPlan === STATE.planToken) { fillRoadInfo(); return; }
    STATE.roadPlan = STATE.planToken;
    const token = STATE.planToken;
    target.textContent = "Working out the road distance…";
    const from = await geocode(`${d.request.origin}, India`);
    const to = await geocode(`${d.destination}, India`);
    if (token !== STATE.planToken) return;
    if (!from || !to) { STATE.roadInfo = { failed: true }; fillRoadInfo(); return; }
    const info = { from, to, straightKm: haversineKm(from, to), km: null, hours: null, line: null };
    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=simplified&geometries=geojson`;
        const res = await fetch(url);
        const json = await res.json();
        if (json.routes && json.routes[0]) {
            const r = json.routes[0];
            info.km = r.distance / 1000;
            info.hours = r.duration / 3600;
            info.line = r.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
        }
    } catch (e) { /* the straight-line figure is used instead */ }
    if (token !== STATE.planToken) return;
    STATE.roadInfo = info;
    fillRoadInfo();
    if (STATE.leaflet && STATE.mapPlan === token) drawRouteOnMap();
}

function fillRoadInfo() {
    const target = $("#road-info");
    const info = STATE.roadInfo;
    if (!target || !info) return;
    if (info.failed) target.textContent = "Road distance could not be worked out for these places.";
    else if (info.km) target.textContent = `By road: about ${Math.round(info.km)} km and roughly ${info.hours.toFixed(1)} h of driving without stops (OpenStreetMap routing). Trains and flights take different times.`;
    else target.textContent = `Straight-line distance: about ${Math.round(info.straightKm)} km. Road routing was not available.`;
}

function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (STATE.leafletPromise) return STATE.leafletPromise;
    STATE.leafletPromise = new Promise((resolve, reject) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
        document.head.appendChild(css);
        const js = document.createElement("script");
        js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
        js.onload = () => (window.L ? resolve(window.L) : reject(new Error("Leaflet missing")));
        js.onerror = () => { STATE.leafletPromise = null; reject(new Error("Leaflet failed to load")); };
        document.head.appendChild(js);
        setTimeout(() => reject(new Error("Leaflet timeout")), 10000);
    });
    return STATE.leafletPromise;
}

const pinIcon = (text, cls = "") => window.L.divIcon({ className: "", html: `<div class="pin-num ${cls}">${escapeHtml(text)}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
const osmLink = (q) => `https://www.openstreetmap.org/search?query=${encodeURIComponent(q)}`;

function drawRouteOnMap() {
    const info = STATE.roadInfo;
    const L = window.L;
    if (!info || info.failed || !STATE.leaflet) return;
    const group = STATE.leaflet.routeLayer;
    group.clearLayers();
    L.marker(info.from, { icon: pinIcon("A", "origin"), title: "Start" }).addTo(group);
    L.polyline(info.line || [info.from, info.to], { color: "#1089d3", weight: 4, opacity: 0.8, dashArray: info.line ? null : "6 8" }).addTo(group);
    const btn = $("#map-route-btn");
    if (btn) btn.hidden = false;
}

async function ensureMap() {
    const d = STATE.lastPlan;
    const status = $("#map-status");
    if (!d) return;
    if (STATE.mapPlan === STATE.planToken) { if (STATE.leaflet) STATE.leaflet.map.invalidateSize(); return; }
    STATE.mapPlan = STATE.planToken;
    const token = STATE.planToken;
    const list = $("#map-list");
    list.innerHTML = (d.places || []).slice(0, 6).map((p, i) =>
        `<li><span>${i + 1}. ${escapeHtml(p.name)}</span><a href="${osmLink(`${p.name}, ${d.destination}, India`)}" target="_blank" rel="noopener noreferrer">Open</a></li>`).join("");

    let L;
    try {
        status.textContent = "Loading map…";
        L = await loadLeaflet();
    } catch (e) {
        status.textContent = "The interactive map could not be loaded. You can still open each place in OpenStreetMap below.";
        $("#map").hidden = true;
        return;
    }
    if (token !== STATE.planToken) return;
    $("#map").hidden = false;
    if (STATE.leaflet) { STATE.leaflet.map.remove(); STATE.leaflet = null; }
    const map = L.map("map", { scrollWheelZoom: false }).setView([22.5, 79], 5);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
    const markers = L.featureGroup().addTo(map);
    const routeLayer = L.layerGroup().addTo(map);
    STATE.leaflet = { map, markers, routeLayer };
    if (!$("#map-route-btn")) {
        const btn = document.createElement("button");
        btn.type = "button"; btn.id = "map-route-btn"; btn.className = "secondary-btn"; btn.hidden = true;
        btn.textContent = "Zoom to full route";
        btn.addEventListener("click", () => {
            const info = STATE.roadInfo;
            if (info && !info.failed) STATE.leaflet.map.fitBounds(L.latLngBounds([info.from, info.to]).pad(0.2));
        });
        status.insertAdjacentElement("afterend", btn);
    } else { $("#map-route-btn").hidden = true; }
    map.invalidateSize();

    status.textContent = "Finding places on the map…";
    const centre = await geocode(`${d.destination}, India`);
    if (token !== STATE.planToken) return;
    if (centre) {
        map.setView(centre, 11);
        L.marker(centre, { icon: pinIcon("★", "dest"), title: d.destination }).addTo(markers).bindPopup(escapeHtml(d.destination));
    }
    let found = 0;
    const places = (d.places || []).slice(0, 6);
    for (let i = 0; i < places.length; i += 1) {
        const p = places[i];
        const at = await geocode(`${p.name}, ${d.destination}, India`);
        if (token !== STATE.planToken) return;
        const item = list.children[i];
        if (at) {
            found += 1;
            L.marker(at, { icon: pinIcon(String(i + 1)), title: p.name }).addTo(markers).bindPopup(`<strong>${escapeHtml(p.name)}</strong><br>${escapeHtml(p.category || "")}`);
            map.fitBounds(markers.getBounds().pad(0.25), { maxZoom: 13 });
        } else if (item) {
            item.firstElementChild.textContent += " (not found on map)";
        }
    }
    status.textContent = found ? `Showing ${found} of ${places.length} places. Locations come from OpenStreetMap search and can be approximate.` : "Places could not be located exactly. Use the links below to search OpenStreetMap.";
    await ensureRoadInfo();
    if (token === STATE.planToken && STATE.leaflet) drawRouteOnMap();
}

/* ---------------------------------------------------------------
   Chat (virtual guide)
--------------------------------------------------------------- */
function formatChat(text) {
    const inline = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    let html = "", inList = false;
    String(text).split(/\r?\n/).forEach((line) => {
        const item = line.match(/^\s*[-*•]\s+(.*)$/);
        if (item) {
            if (!inList) { html += "<ul>"; inList = true; }
            html += `<li>${inline(item[1])}</li>`;
        } else {
            if (inList) { html += "</ul>"; inList = false; }
            if (line.trim()) html += `<p>${inline(line)}</p>`;
        }
    });
    return html + (inList ? "</ul>" : "");
}

function addBubble(kind, content, asHtml = false) {
    const bubble = document.createElement("div");
    bubble.className = `${kind}-msg bubble`;
    if (asHtml) bubble.innerHTML = content; else bubble.textContent = content;
    el.chatBox.appendChild(bubble);
    el.chatBox.scrollTop = el.chatBox.scrollHeight;
    return bubble;
}

function setChatContext(d) {
    const best = d.budget && d.budget.scenarios ? d.budget.scenarios.find((s) => s.key === d.budget.recommended) : null;
    STATE.chatContext = {
        destination: d.destination,
        days: d.request.days,
        group_size: d.request.group_size,
        budget_inr: d.request.budget_inr || (best ? best.per_person_total_inr : undefined),
        summary: d.summary || "",
    };
    renderChatSuggestions();
}

function renderChatSuggestions() {
    const where = STATE.chatContext ? STATE.chatContext.destination : null;
    const questions = where
        ? [`What should I eat in ${where}?`, `Best way to get around ${where}?`, "What should I pack?", "Any tips to save money?"]
        : ["Best time to visit Goa?", "Budget trip ideas for 3 days", "How do I book Indian trains?"];
    el.chatSuggestions.innerHTML = questions.map((q) => `<button type="button" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join("");
}
el.chatSuggestions.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (btn) sendChat(btn.dataset.q);
});

async function sendChat(text) {
    const message = (text || "").trim();
    if (!message || STATE.chatBusy) return;
    STATE.chatBusy = true;
    el.chatSend.disabled = true;
    el.chatInput.value = "";
    addBubble("user", message);
    const typing = addBubble("agent", "TripMate is typing…");
    typing.classList.add("typing");
    try {
        const body = {
            message,
            history: STATE.chatHistory.slice(-6),
            location: el.origin.value.trim() || "Delhi",
        };
        if (STATE.chatContext) body.context = STATE.chatContext;
        const data = await api("/api/chat", { method: "POST", body: JSON.stringify(body) });
        typing.remove();
        addBubble("agent", formatChat(data.response), true);
        STATE.chatHistory.push({ user: message, agent: String(data.response).slice(0, 1500) });
    } catch (e) {
        typing.remove();
        addBubble("agent", e.message || "Sorry, I could not answer that right now.");
    } finally {
        STATE.chatBusy = false;
        el.chatSend.disabled = false;
        el.chatInput.focus();
    }
}

el.chatSend.addEventListener("click", () => sendChat(el.chatInput.value));
el.chatInput.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); sendChat(el.chatInput.value); } });
el.chatNew.addEventListener("click", () => {
    STATE.chatHistory = [];
    el.chatBox.innerHTML = "";
    addBubble("agent", "New chat started. Ask me anything about your trip. Prices and ratings I mention are rough estimates.");
    el.chatInput.focus();
});
renderChatSuggestions();
