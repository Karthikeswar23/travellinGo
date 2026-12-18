const STATE = {
    backendUrl: "", // Leave this blank so it automatically uses the same server host
    activeTab: "all",
    location: "Delhi",
    theme: "light",
    lastQueryResult: null,
    history: [],
    chatHistory: []
};

// Escapes text before it is placed inside an innerHTML template, so text from
// Gemini, web search results or the user is always shown as plain text.
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

const sidebar = document.getElementById("sidebar");
const sidebarToggleBtn = document.getElementById("sidebar-toggle-btn");
const sidebarCloseBtn = document.getElementById("sidebar-close-btn");
const searchToggleBtn = document.getElementById("search-toggle-btn");
const searchPanel = document.getElementById("search-panel");
const chatToggleBtn = document.getElementById("chat-toggle-btn");
const chatOverlay = document.getElementById("chat-overlay");
const chatCloseBtn = document.getElementById("chat-close-btn");
const tabPills = document.querySelectorAll(".pill-tab");
const searchSubmitBtn = document.getElementById("search-submit-btn");
const searchInput = document.getElementById("search-input");
const resultsDisplay = document.getElementById("results-display-area");
const flowchartSection = document.getElementById("flowchart-section");
const flowchartCanvas = document.getElementById("flowchart-canvas");
const loader = document.getElementById("global-loader");
const userLocationInput = document.getElementById("user-location-input");
const detectLocBtn = document.getElementById("detect-loc-btn");
const chatBox = document.getElementById("chat-box");
const chatInputField = document.getElementById("chat-input-field");
const chatSendBtn = document.getElementById("chat-send-btn");
const threadHistoryContainer = document.getElementById("thread-history");
const darkModeCheckbox = document.getElementById("dark-mode-checkbox");
const viewActiveFlowBtn = document.getElementById("view-active-flow-btn");
const newChatBtn = document.getElementById("new-chat-btn");

window.addEventListener("DOMContentLoaded", () => {
    initEventListeners();
    tryToAutoDetectLocation();
    window.addEventListener("resize", drawWorkflowConnections);
});

function initEventListeners() {
    sidebarToggleBtn.addEventListener("click", () => sidebar.classList.add("open"));
    sidebarCloseBtn.addEventListener("click", () => sidebar.classList.remove("open"));

    searchToggleBtn.addEventListener("click", () => {
        searchPanel.classList.toggle("hidden");
        searchInput.focus();
    });

    chatToggleBtn.addEventListener("click", () => chatOverlay.classList.toggle("hidden"));
    chatCloseBtn.addEventListener("click", () => chatOverlay.classList.add("hidden"));

    userLocationInput.addEventListener("change", (e) => {
        STATE.location = e.target.value.trim() || "Delhi";
    });
    detectLocBtn.addEventListener("click", tryToAutoDetectLocation);

    tabPills.forEach(pill => {
        pill.addEventListener("click", (e) => {
            tabPills.forEach(p => p.classList.remove("active"));
            e.target.classList.add("active");
            STATE.activeTab = e.target.dataset.tab;
            
            // If we have existing results, re-filter view instantly
            if (STATE.lastQueryResult) {
                renderResultsView(STATE.lastQueryResult);
            }
        });
    });

    searchSubmitBtn.addEventListener("click", executeTravelQuery);
    searchInput.addEventListener("keypress", (e) => {
        if (e.key === "Enter") executeTravelQuery();
    });

    chatSendBtn.addEventListener("click", handleSendMessage);
    chatInputField.addEventListener("keypress", (e) => {
        if (e.key === "Enter") handleSendMessage();
    });

    darkModeCheckbox.addEventListener("change", (e) => {
        STATE.theme = e.target.checked ? "dark" : "light";
        document.documentElement.setAttribute("data-theme", STATE.theme);
    });

    viewActiveFlowBtn.addEventListener("click", () => {
        if (STATE.lastQueryResult) {
            renderN8nWorkflow(STATE.lastQueryResult);
            flowchartSection.classList.remove("hidden");
            sidebar.classList.remove("open");
        } else {
            alert("No active travel search loaded to construct flowchart!");
        }
    });

    if (newChatBtn) {
        newChatBtn.addEventListener("click", () => {
            STATE.chatHistory = [];
            chatBox.innerHTML = `<div class="agent-msg bubble">New thread started! Ask me any travel questions.</div>`;
        });
    }
}

function tryToAutoDetectLocation() {
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            async (position) => {
                try {
                    const lat = position.coords.latitude;
                    const lon = position.coords.longitude;
                    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`);
                    const data = await res.json();
                    const city = data.address.city || data.address.town || data.address.state || "Delhi";
                    userLocationInput.value = city;
                    STATE.location = city;
                } catch {
                    userLocationInput.value = "Delhi";
                }
            },
            () => { userLocationInput.value = "Delhi"; }
        );
    }
}

async function executeTravelQuery() {
    const query = searchInput.value.trim();
    if (!query) return;

    loader.classList.remove("hidden");
    try {
        const response = await fetch(
            `${STATE.backendUrl}/api/travel?query=${encodeURIComponent(query)}&category=${STATE.activeTab}&user_location=${encodeURIComponent(STATE.location)}`
        );
        if (!response.ok) throw new Error("Backend query failed");
        
        const data = await response.json();
        STATE.lastQueryResult = data;

        updateThreadHistory(query);

        // Render data. Visibility layout is now handled strictly by the tabs configuration.
        renderN8nWorkflow(data);
        renderResultsView(data);

    } catch (err) {
        console.error(err);
        alert("Could not load travel insights. Please check if your backend server is running.");
    } finally {
        loader.classList.add("hidden");
    }
}

let wireConnections = [];

function renderN8nWorkflow(data) {
    flowchartCanvas.innerHTML = "";
    wireConnections = [];

    const userLoc = STATE.location;
    const targetDest = searchInput.value || "Destination";

    const highRoute = data.high_price_route || { type: "High Price", cost: "₹...", segments: [] };
    const medRoute = data.medium_price_route || { type: "Medium Price", cost: "₹...", segments: [] };
    const budgetRoute = data.budget_price_route || { type: "Budget Price", cost: "₹...", segments: [] };
    const hotels = data.hotels || [];

    const startX = 460;
    const startY = 30;

    const laneColHighX = 140;
    const laneColMedX = 460;
    const laneColBudgetX = 780;

    const transitStartY = 160;
    const verticalGap = 185; 

    function spawnNode(id, type, title, category, pricing, coords, hasInPort = true, hasOutPort = true) {
        const el = document.createElement("div");
        el.className = `n8n-node ${type}`;
        el.id = id;
        el.style.left = `${coords.x}px`;
        el.style.top = `${coords.y}px`;

        el.innerHTML = `
            ${hasInPort ? `<div class="n8n-node-port port-in"></div>` : ""}
            <div class="node-header">
                <span>${escapeHtml(category)}</span>
            </div>
            <div class="node-title">${escapeHtml(title)}</div>
            ${pricing ? `<div class="node-pricing">${escapeHtml(pricing)}</div>` : ""}
            ${hasOutPort ? `<div class="n8n-node-port port-out"></div>` : ""}
        `;

        flowchartCanvas.appendChild(el);
        bindDragEvents(el);
    }

    spawnNode("node-start", "start-node", userLoc, "User Start", "", { x: startX, y: startY }, false, true);

    let previousNodeId = "node-start";
    highRoute.segments.forEach((seg, idx) => {
        const nodeId = `node-high-step-${idx}`;
        const nodeY = transitStartY + (idx * verticalGap);
        spawnNode(nodeId, "transit-node", seg.title, `High Leg ${idx+1}`, seg.cost, { x: laneColHighX, y: nodeY });
        wireConnections.push({ from: previousNodeId, to: nodeId });
        previousNodeId = nodeId;
    });
    const hotelRowY = 560; 
    if (hotels[0]) {
        spawnNode("node-hotel1", "hotel-node", hotels[0].name, "Hotel Option 1", hotels[0].price_per_night, { x: 100, y: hotelRowY });
        wireConnections.push({ from: previousNodeId, to: "node-hotel1" });
    }

    previousNodeId = "node-start";
    medRoute.segments.forEach((seg, idx) => {
        const nodeId = `node-med-step-${idx}`;
        const nodeY = transitStartY + (idx * verticalGap);
        spawnNode(nodeId, "transit-node", seg.title, `Mid Leg ${idx+1}`, seg.cost, { x: laneColMedX, y: nodeY });
        wireConnections.push({ from: previousNodeId, to: nodeId });
        previousNodeId = nodeId;
    });
    if (hotels[1]) {
        spawnNode("node-hotel2", "hotel-node", hotels[1].name, "Hotel Option 2", hotels[1].price_per_night, { x: 360, y: hotelRowY });
        wireConnections.push({ from: previousNodeId, to: "node-hotel2" });
    }

    previousNodeId = "node-start";
    budgetRoute.segments.forEach((seg, idx) => {
        const nodeId = `node-budget-step-${idx}`;
        const nodeY = transitStartY + (idx * verticalGap);
        spawnNode(nodeId, "transit-node", seg.title, `Budget Leg ${idx+1}`, seg.cost, { x: laneColBudgetX, y: nodeY });
        wireConnections.push({ from: previousNodeId, to: nodeId });
        previousNodeId = nodeId;
    });
    if (hotels[2]) {
        spawnNode("node-hotel3", "hotel-node", hotels[2].name, "Hotel Option 3", hotels[2].price_per_night, { x: 620, y: hotelRowY });
        wireConnections.push({ from: previousNodeId, to: "node-hotel3" });
    }

    if (hotels[3]) {
        spawnNode("node-hotel4", "hotel-node", hotels[3].name, "Hotel Option 4", hotels[3].price_per_night, { x: 880, y: hotelRowY });
        wireConnections.push({ from: previousNodeId, to: "node-hotel4" });
    }

    const destY = 680;
    spawnNode("node-destination", "destination-node", targetDest, "Arrival Terminal", "", { x: startX, y: destY }, true, false);

    if (hotels[0]) wireConnections.push({ from: "node-hotel1", to: "node-destination" });
    if (hotels[1]) wireConnections.push({ from: "node-hotel2", to: "node-destination" });
    if (hotels[2]) wireConnections.push({ from: "node-hotel3", to: "node-destination" });
    if (hotels[3]) wireConnections.push({ from: "node-hotel4", to: "node-destination" });

    setTimeout(drawWorkflowConnections, 50);
}

function bindDragEvents(element) {
    let offsetX = 0, offsetY = 0, initialX = 0, initialY = 0;

    element.addEventListener("mousedown", onDragStart);
    element.addEventListener("touchstart", onDragStart, { passive: false });

    function onDragStart(e) {
        e.preventDefault();
        const clientX = e.type === "touchstart" ? e.touches[0].clientX : e.clientX;
        const clientY = e.type === "touchstart" ? e.touches[0].clientY : e.clientY;

        initialX = clientX;
        initialY = clientY;

        offsetX = element.offsetLeft;
        offsetY = element.offsetTop;

        document.addEventListener("mousemove", onDragging);
        document.addEventListener("touchmove", onDragging, { passive: false });
        
        document.addEventListener("mouseup", onDragEnd);
        document.addEventListener("touchend", onDragEnd);
    }

    function onDragging(e) {
        e.preventDefault();
        const clientX = e.type === "touchmove" ? e.touches[0].clientX : e.clientX;
        const clientY = e.type === "touchmove" ? e.touches[0].clientY : e.clientY;

        const deltaX = clientX - initialX;
        const deltaY = clientY - initialY;

        let targetLeft = offsetX + deltaX;
        let targetTop = offsetY + deltaY;

        const canvasWrapper = document.getElementById("flowchart-canvas-wrapper");
        const maxLeft = canvasWrapper.clientWidth - element.clientWidth;
        const maxTop = canvasWrapper.clientHeight - element.clientHeight;

        targetLeft = Math.max(0, Math.min(targetLeft, maxLeft));
        targetTop = Math.max(0, Math.min(targetTop, maxTop));

        element.style.left = `${targetLeft}px`;
        element.style.top = `${targetTop}px`;

        drawWorkflowConnections();
    }

    function onDragEnd() {
        document.removeEventListener("mousemove", onDragging);
        document.removeEventListener("touchmove", onDragging);
        document.removeEventListener("mouseup", onDragEnd);
        document.removeEventListener("touchend", onDragEnd);
    }
}

function drawWorkflowConnections() {
    const svg = document.getElementById("workflow-connections-svg");
    const canvasRect = document.getElementById("flowchart-canvas-wrapper").getBoundingClientRect();
    
    svg.innerHTML = "";

    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    defs.innerHTML = `
        <marker id="workflow-arrow-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#94a3b8" />
        </marker>
    `;
    svg.appendChild(defs);

    wireConnections.forEach(link => {
        const fromNode = document.getElementById(link.from);
        const toNode = document.getElementById(link.to);

        if (!fromNode || !toNode) return;

        const outPort = fromNode.querySelector(".port-out");
        const inPort = toNode.querySelector(".port-in");

        if (!outPort || !inPort) return;

        const outPortRect = outPort.getBoundingClientRect();
        const inPortRect = inPort.getBoundingClientRect();

        const x1 = outPortRect.left - canvasRect.left + outPortRect.width / 2;
        const y1 = outPortRect.top - canvasRect.top + outPortRect.height / 2;

        const x2 = inPortRect.left - canvasRect.left + inPortRect.width / 2;
        const y2 = inPortRect.top - canvasRect.top + inPortRect.height / 2;

        const controlOffset = Math.abs(y2 - y1) * 0.45;
        const pathData = `M ${x1} ${y1} C ${x1} ${y1 + controlOffset}, ${x2} ${y2 - controlOffset}, ${x2} ${y2}`;

        const pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
        pathElement.setAttribute("d", pathData);
        pathElement.setAttribute("class", "n8n-wire-path");
        pathElement.setAttribute("marker-end", "url(#workflow-arrow-head)");

        svg.appendChild(pathElement);
    });
}

// -------------------------------------------------------------
// STRICT FILTERING RENDER ENGINE (Filter displayed outputs based on selected pill)
// -------------------------------------------------------------
function renderResultsView(data) {
    resultsDisplay.innerHTML = "";

    const activeTab = STATE.activeTab; // "all", "news", "places", "transport", "hotels"

    // Set visibility of Flowchart Section
    if (activeTab === "all" || activeTab === "transport") {
        flowchartSection.classList.remove("hidden");
    } else {
        flowchartSection.classList.add("hidden");
    }

    // Set visibility of Results display container
    if (activeTab === "transport") {
        resultsDisplay.classList.add("hidden");
        return; // No further text-rendering is needed for transport tab
    } else {
        resultsDisplay.classList.remove("hidden");
    }

    // 1. CONDITIONAL RENDER: News Risk Card
    if ((activeTab === "all" || activeTab === "news") && data.news_risk) {
        const newsDiv = document.createElement("div");
        newsDiv.className = "news-card-brutal";
        let badgeColor = "green";
        if (data.news_risk.status === "Caution") badgeColor = "yellow";
        if (data.news_risk.status === "Danger") badgeColor = "red";

        newsDiv.innerHTML = `
            <div class="badge-row">
                <span class="brutal-badge ${badgeColor}">Risk Status: ${escapeHtml(data.news_risk.status)}</span>
                <span class="brutal-badge yellow">Risk Index: ${escapeHtml(data.news_risk.risk_rate)}</span>
            </div>
            <h2>Latest Local Travel Advisory</h2>
            <p style="margin-top: 10px; line-height: 1.5; font-weight:600;">${escapeHtml(data.news_risk.summary)}</p>
            <p style="margin-top: 15px; font-size: 1.1rem; font-weight:800; color: var(--main-blue);">
                Estimated Baseline Cost Per Person: ${escapeHtml(data.estimated_total_cost_per_person || "Calculated during travel")}
            </p>
        `;
        resultsDisplay.appendChild(newsDiv);
    }

    // 2. CONDITIONAL RENDER: Attractions Section
    if ((activeTab === "all" || activeTab === "places") && data.places && data.places.length > 0) {
        const placesSection = document.createElement("div");
        placesSection.innerHTML = `<h2 style="margin-bottom:15px; font-weight:800;">Top Attractions (Must Visit)</h2>`;
        const placesGrid = document.createElement("div");
        placesGrid.className = "cards-grid";

        data.places.forEach(place => {
            const card = document.createElement("div");
            card.className = "brutal-card";

            card.innerHTML = `
                <div>
                    <h3 class="card-title">${escapeHtml(place.name)}</h3>
                    <p class="card-description">${escapeHtml(place.description || "Scenic and historic point of interest.")}</p>
                </div>
                <div class="card-meta-row">
                    <span>⭐ ${escapeHtml(place.rating || "4.5")}</span>
                    <span class="card-price">Entry: ${escapeHtml(place.entry_ticket || "Free")}</span>
                </div>
            `;
            placesGrid.appendChild(card);
        });

        placesSection.appendChild(placesGrid);
        resultsDisplay.appendChild(placesSection);
    }

    // 3. CONDITIONAL RENDER: Stays Section
    if ((activeTab === "all" || activeTab === "hotels") && data.hotels && data.hotels.length > 0) {
        const hotelsSection = document.createElement("div");
        hotelsSection.innerHTML = `<h2 style="margin: 25px 0 15px; font-weight:800;">Recommended Accommodations</h2>`;
        const hotelsGrid = document.createElement("div");
        hotelsGrid.className = "cards-grid";

        data.hotels.forEach((hotel) => {
            const card = document.createElement("div");
            card.className = "brutal-card";

            card.innerHTML = `
                <div>
                    <h3 class="card-title">${escapeHtml(hotel.name)}</h3>
                    <p class="card-description">Offers comfortable amenities, local accessibility, and excellent guest reviews.</p>
                </div>
                <div class="card-meta-row">
                    <span>⭐ ${escapeHtml(hotel.rating || "4.2")}</span>
                    <span class="card-price">${escapeHtml(hotel.price_per_night || "₹2,500/night")}</span>
                </div>
            `;
            hotelsGrid.appendChild(card);
        });

        hotelsSection.appendChild(hotelsGrid);
        resultsDisplay.appendChild(hotelsSection);
    }
}

function updateThreadHistory(location) {
    if (!STATE.history.includes(location)) {
        STATE.history.push(location);
        renderHistoryList();
    }
}

function renderHistoryList() {
    threadHistoryContainer.innerHTML = "";
    if (STATE.history.length === 0) {
        threadHistoryContainer.innerHTML = `<p class="empty-msg">No searches recorded yet.</p>`;
        return;
    }

    STATE.history.forEach(loc => {
        const item = document.createElement("div");
        item.className = "thread-item";
        item.innerHTML = `<span><i class="fa-solid fa-location-dot"></i> ${escapeHtml(loc)}</span> <i class="fa-solid fa-arrow-right-long"></i>`;
        item.addEventListener("click", () => {
            searchInput.value = loc;
            executeTravelQuery();
            sidebar.classList.remove("open");
        });
        threadHistoryContainer.appendChild(item);
    });
}

async function handleSendMessage() {
    const text = chatInputField.value.trim();
    if (!text) return;

    appendMessage("user", text);
    chatInputField.value = "";

    try {
        const response = await fetch(`${STATE.backendUrl}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                message: text,
                history: STATE.chatHistory,
                location: STATE.location
            })
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        
        appendMessage("agent", data.response);
        STATE.chatHistory.push({ user: text, agent: data.response });
    } catch {
        appendMessage("agent", "Apologies, I am having trouble connecting to the network.");
    }
}

function appendMessage(sender, text) {
    const bubble = document.createElement("div");
    bubble.className = `${sender}-msg bubble`;
    bubble.innerText = text;
    chatBox.appendChild(bubble);
    chatBox.scrollTop = chatBox.scrollHeight;
}