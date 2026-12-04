
document.addEventListener("DOMContentLoaded", async () => {

    // ==========================================
    // PREVENT DUPLICATE INITIALIZATION
    // ==========================================

    if (window.__uniBusStudentInitialized) return;
    window.__uniBusStudentInitialized = true;

    // ==========================================
    // AUTHENTICATION
    // ==========================================

    await protectPage("user");

    const {
        data: { user },
        error: userError
    } = await supabaseClient.auth.getUser();

    if (userError || !user) return;

    // ==========================================
    // DOM ELEMENTS
    // ==========================================

    const studentNameEl = document.getElementById("studentName");
    const welcomeNameEl = document.getElementById("welcomeName");
    const profileNameEl = document.getElementById("profileName");
    const loginIdEl = document.getElementById("loginId");

    const accountFullNameEl = document.getElementById("accountFullName");
    const studentAvatarEl = document.getElementById("studentAvatar");
    const accountAvatarEl = document.getElementById("accountAvatar");

    const busCountEl = document.getElementById("busCount");
    const activeBusCountEl = document.getElementById("activeBusCount");
    const routeCountEl = document.getElementById("routeCount");

    const busListEl = document.getElementById("busList");
    const routeListEl = document.getElementById("routeList");

    const refreshBtn = document.getElementById("refreshBtn");
    const logoutBtn = document.getElementById("logoutBtn");

    const trackingBus = document.getElementById("trackingBus");
    const trackingStatus = document.getElementById("trackingStatus");
    const trackingUpdated = document.getElementById("trackingUpdated");

    // Student location elements

    const showLocationBtn = document.getElementById("showMyLocation");
    const stopLocationBtn = document.getElementById("stopMyLocation");
    const myLocationStatus = document.getElementById("myLocationStatus");

    const busDistanceEl = document.getElementById("busDistance");
    const nearestStopEl = document.getElementById("nearestStop");
    const stopDistanceEl = document.getElementById("stopDistance");

    // ==========================================
    // TRACKING STATE
    // ==========================================

    let transport = {
        buses: [],
        routes: [],
        assignments: [],
        routeStops: [],
        stops: []
    };

    let map = null;
    let routeLayer = null;
    let busMarker = null;
    let timer = null;

    let generation = 0;
    let busyGeneration = null;
    let refreshPending = false;

    let realtimeChannel = null;
    let realtimeConnected = false;

    // Student location state

    let studentWatch = null;
    let studentGeneration = 0;
    let studentPoint = null;
    let studentMarker = null;
    let accuracyCircle = null;
    let distanceLine = null;
    let studentExpiry = null;

    // ==========================================
    // STOP BUS TRACKING
    // ==========================================

    function stopTracking() {

        generation++;

        clearInterval(timer);
        timer = null;

        refreshPending = false;
        realtimeConnected = false;

        if (realtimeChannel) {

            const oldChannel = realtimeChannel;

            realtimeChannel = null;

            supabaseClient
                .removeChannel(oldChannel)
                .catch(error => {
                    console.warn("Realtime cleanup:", error);
                });
        }
    }

    // ==========================================
    // SUPABASE REALTIME SUBSCRIPTION
    // ==========================================

    function subscribeTracking(id) {

        const request = generation;

        const onChange = () => {

            if (request === generation) {
                refreshLocation();
            }
        };

        realtimeChannel = supabaseClient

            .channel(`student-gps-${id}-${request}`)

            .on(
                "postgres_changes",
                {
                    event: "*",
                    schema: "public",
                    table: "bus_locations",
                    filter: `bus_id=eq.${id}`
                },
                onChange
            )

            .on(
                "postgres_changes",
                {
                    event: "*",
                    schema: "public",
                    table: "trip_logs",
                    filter: `bus_id=eq.${id}`
                },
                onChange
            )

            .subscribe(status => {

                if (request !== generation) return;

                realtimeConnected =
                    status === "SUBSCRIBED";

                console.log(
                    "Student Realtime:",
                    status
                );

                refreshLocation();
            });
    }

    // ==========================================
    // LOAD STUDENT PROFILE
    // ==========================================

    async function loadProfile() {

        const { data: profile, error } =
            await supabaseClient

                .from("profiles")
                .select("full_name, login_id, role")
                .eq("id", user.id)
                .single();

        if (
            error ||
            !profile ||
            profile.role !== "user"
        ) {

            console.error(
                "Profile loading error:",
                error
            );

            showToast("Could not load profile.");

            return false;
        }

        const name =
            profile.full_name ||
            profile.login_id ||
            "Student";

        const firstLetter =
            name.charAt(0).toUpperCase();

        studentNameEl.textContent = name;
        welcomeNameEl.textContent = name;
        profileNameEl.textContent = name;
        accountFullNameEl.textContent = name;

        loginIdEl.textContent =
            profile.login_id || "Not available";

        studentAvatarEl.textContent = firstLetter;
        accountAvatarEl.textContent = firstLetter;

        return true;
    }

    // ==========================================
    // LOAD TRANSPORT DATA
    // ==========================================

    async function loadTransportData() {

        busListEl.innerHTML = `
            <div class="loading-card">
                Loading buses...
            </div>
        `;

        routeListEl.innerHTML = `
            <div class="loading-card">
                Loading routes...
            </div>
        `;

        try {

            // Load buses

            const {
                data: buses,
                error: busError
            } = await supabaseClient

                .from("buses")
                .select("*")
                .order("bus_number");

            if (busError) throw busError;

            // Load routes

            const {
                data: routes,
                error: routeError
            } = await supabaseClient

                .from("routes")
                .select("*")
                .order("route_name");

            if (routeError) throw routeError;

            // Load assignments

            const {
                data: assignments,
                error: assignmentError
            } = await supabaseClient

                .from("bus_route_assignments")
                .select("*");

            if (assignmentError) throw assignmentError;

            // Load route stops

            const {
                data: routeStops,
                error: routeStopError
            } = await supabaseClient

                .from("route_stops")
                .select("*")
                .order("stop_order");

            if (routeStopError) throw routeStopError;

            // Load stops

            const {
                data: stops,
                error: stopError
            } = await supabaseClient

                .from("stops")
                .select("*");

            if (stopError) throw stopError;

            // Filter active records

            const activeBuses = (buses || []).filter(
                bus => bus.is_active === true
            );

            const activeRoutes = (routes || []).filter(
                route => route.is_active === true
            );

            const activeAssignments =
                (assignments || []).filter(
                    assignment =>
                        assignment.is_active === true
                );

            // Dashboard statistics

            busCountEl.textContent =
                activeBuses.length;

            activeBusCountEl.textContent =
                activeBuses.length;

            routeCountEl.textContent =
                activeRoutes.length;

            // Render dashboard

            renderBuses(
                activeBuses,
                activeRoutes,
                activeAssignments
            );

            renderRoutes(
                activeRoutes,
                routeStops || [],
                stops || []
            );

            // Configure tracking

            try {

                configureTracking(
                    activeBuses,
                    activeRoutes,
                    activeAssignments,
                    routeStops || [],
                    stops || []
                );

            } catch (trackingError) {

                console.error(
                    "Tracking initialization error:",
                    trackingError
                );

                trackingStatus.textContent =
                    "Map initialization failed. Please refresh the page.";
            }

            console.log(
                "Transport data loaded successfully."
            );

            return true;

        } catch (error) {

            console.error(
                "Transport data loading error:",
                error
            );

            busListEl.innerHTML = `
                <div class="error-card">
                    Could not load bus information.
                    <br><br>
                    ${escapeHTML(error.message)}
                </div>
            `;

            routeListEl.innerHTML = `
                <div class="error-card">
                    Could not load route information.
                    <br><br>
                    ${escapeHTML(error.message)}
                </div>
            `;

            busCountEl.textContent = "--";
            activeBusCountEl.textContent = "--";
            routeCountEl.textContent = "--";

            return false;
        }
    }

    // ==========================================
    // RENDER BUS CARDS
    // ==========================================

    function renderBuses(buses, routes, assignments) {

        if (!buses.length) {

            busListEl.innerHTML = `
                <div class="empty-card">
                    No active buses are currently available.
                </div>
            `;

            return;
        }

        busListEl.innerHTML = "";

        buses.forEach(bus => {

            const assignment = assignments.find(
                item => item.bus_id === bus.id
            );

            const route = assignment
                ? routes.find(
                    item => item.id === assignment.route_id
                )
                : null;

            const busName =
                bus.bus_name ||
                bus.bus_number ||
                "University Bus";

            const routeName = route
                ? route.route_name
                : "No route assigned";

            const status = bus.is_active
                ? "Active"
                : "Inactive";

            const card = document.createElement("div");

            card.className = "bus-card";

            card.innerHTML = `

                <div class="bus-card-top">

                    <div class="bus-card-title">

                        <div class="bus-icon">
                            🚌
                        </div>

                        <div>

                            <h3>
                                ${escapeHTML(busName)}
                            </h3>

                            <p class="bus-number">
                                Bus Number:
                                ${escapeHTML(bus.bus_number || "N/A")}
                            </p>

                        </div>

                    </div>

                    <span class="status-badge active">
                        ${status}
                    </span>

                </div>

                <div class="bus-info-row">

                    <span class="bus-info-icon">
                        🗺️
                    </span>

                    <div class="bus-info-text">

                        Route:

                        <strong>
                            ${escapeHTML(routeName)}
                        </strong>

                    </div>

                </div>

                <div class="bus-info-row">

                    <span class="bus-info-icon">
                        📍
                    </span>

                    <div class="bus-info-text">

                        Tracking:

                        <strong>
                            Select Track Bus to check live location
                        </strong>

                    </div>

                </div>

                <div class="bus-card-footer">

                    <span class="bus-route-label">
                        University Transportation
                    </span>

                    <button class="track-btn" type="button">
                        Track Bus
                    </button>

                </div>
            `;

            card.querySelector(".track-btn")

                .addEventListener("click", () => {

                    try {

                        selectTrackingBus(bus.id);

                        document
                            .getElementById("tracking")
                            .scrollIntoView({
                                behavior: "smooth"
                            });

                        document
                            .querySelectorAll(".nav-link")
                            .forEach(link => {

                                link.classList.toggle(
                                    "active",
                                    link.getAttribute("href") ===
                                    "#tracking"
                                );
                            });

                    } catch (error) {

                        console.error(
                            "Track Bus error:",
                            error
                        );

                        showToast(
                            "Could not open bus tracking."
                        );
                    }
                });

            busListEl.appendChild(card);
        });
    }

    // ==========================================
    // RENDER ROUTES AND STOPS
    // ==========================================

    function renderRoutes(routes, routeStops, stops) {

        if (!routes.length) {

            routeListEl.innerHTML = `
                <div class="empty-card">
                    No active routes are currently available.
                </div>
            `;

            return;
        }

        routeListEl.innerHTML = "";

        routes.forEach(route => {

            const currentRouteStops = routeStops

                .filter(
                    item => item.route_id === route.id
                )

                .sort(
                    (a, b) => a.stop_order - b.stop_order
                );

            const routeStopDetails =
                currentRouteStops.map(item => {

                    const stop = stops.find(
                        s => s.id === item.stop_id
                    );

                    return {
                        order: item.stop_order,
                        name: stop
                            ? stop.stop_name
                            : "Unknown stop"
                    };
                });

            const card = document.createElement("div");

            card.className = "route-card";

            let stopsHTML = "";

            if (routeStopDetails.length) {

                stopsHTML = routeStopDetails.map(
                    stop => `

                        <div class="stop-chip">

                            <span>
                                ${escapeHTML(stop.order)}.
                            </span>

                            ${escapeHTML(stop.name)}

                        </div>
                    `
                ).join("");

            } else {

                stopsHTML = `
                    <p class="no-stops">
                        No stops have been added to this route yet.
                    </p>
                `;
            }

            card.innerHTML = `

                <div class="route-card-header">

                    <div>

                        <h3>
                            🗺️ ${escapeHTML(route.route_name)}
                        </h3>

                        <p class="route-description">
                            ${escapeHTML(
                                route.description ||
                                "University bus route"
                            )}
                        </p>

                    </div>

                    <span class="route-stop-count">
                        ${routeStopDetails.length} Stops
                    </span>

                </div>

                <div class="stops-list">
                    ${stopsHTML}
                </div>
            `;

            routeListEl.appendChild(card);
        });
    }

    // ==========================================
    // INITIALIZE LEAFLET MAP
    // ==========================================

    function initializeMap() {

        if (map) return map;

        if (typeof L === "undefined") {

            throw new Error(
                "Leaflet library is not loaded."
            );
        }

        const mapContainer =
            document.getElementById("studentMap");

        if (!mapContainer) {

            throw new Error(
                "Student map container not found."
            );
        }

        if (window.__uniBusStudentMap) {

            map = window.__uniBusStudentMap;

            routeLayer =
                window.__uniBusStudentRouteLayer;

            return map;
        }

        map = L.map(mapContainer);

        window.__uniBusStudentMap = map;

        // Default map center: Dhaka

        map.setView([23.81, 90.41], 11);

        L.tileLayer(

            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",

            {
                maxZoom: 19,

                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            }

        ).addTo(map);

        routeLayer =
            L.featureGroup().addTo(map);

        window.__uniBusStudentRouteLayer =
            routeLayer;

        console.log(
            "Student map initialized successfully."
        );

        return map;
    }

    // ==========================================
    // VALIDATE GPS COORDINATES
    // ==========================================

    function validPoint(lat, lng) {

        return (

            typeof lat === "number" &&

            typeof lng === "number" &&

            Number.isFinite(lat) &&

            Number.isFinite(lng) &&

            Math.abs(lat) <= 90 &&

            Math.abs(lng) <= 180
        );
    }

    // ==========================================
    // FORMAT DISTANCE
    // ==========================================

    function formatDistance(meters) {

        return meters < 1000

            ? `${Math.round(meters)} m`

            : `${(meters / 1000).toFixed(2)} km`;
    }

    // ==========================================
    // UPDATE STUDENT DISTANCES
    // ==========================================

    function updateDistances() {

        busDistanceEl.textContent = "—";
        nearestStopEl.textContent = "—";
        stopDistanceEl.textContent = "—";

        if (distanceLine) {

            distanceLine.remove();
            distanceLine = null;
        }

        if (!studentPoint || !map) return;

        // Calculate distance from student to bus

        if (busMarker) {

            const busPoint =
                busMarker.getLatLng();

            const distance =
                map.distance(studentPoint, busPoint);

            busDistanceEl.textContent =
                formatDistance(distance);

            // Draw dashed distance line

            distanceLine = L.polyline(

                [studentPoint, busPoint],

                {
                    color: "#64748b",
                    weight: 2,
                    dashArray: "6 6",
                    interactive: false
                }

            ).addTo(map);
        }

        // Find selected bus route

        const assignment =
            transport.assignments.find(
                item =>
                    item.bus_id === trackingBus.value
            );

        if (
            !assignment ||
            !transport.routes.some(
                route =>
                    route.id === assignment.route_id
            )
        ) {
            return;
        }

        // Find nearest stop

        let nearest = null;
        let best = Infinity;

        for (const item of transport.routeStops) {

            if (
                item.route_id !== assignment.route_id
            ) {
                continue;
            }

            const stop = transport.stops.find(
                s => s.id === item.stop_id
            );

            if (
                !stop ||
                !validPoint(
                    stop.latitude,
                    stop.longitude
                )
            ) {
                continue;
            }

            const distance = map.distance(

                studentPoint,

                [
                    stop.latitude,
                    stop.longitude
                ]
            );

            if (distance < best) {

                best = distance;
                nearest = stop;
            }
        }

        if (nearest) {

            nearestStopEl.textContent =
                nearest.stop_name || "Unnamed stop";

            stopDistanceEl.textContent =
                formatDistance(best);
        }
    }

    // ==========================================
    // CLEAR STUDENT LOCATION
    // ==========================================

    function clearStudentPoint() {

        clearTimeout(studentExpiry);

        studentPoint = null;

        if (studentMarker) {
            studentMarker.remove();
        }

        if (accuracyCircle) {
            accuracyCircle.remove();
        }

        studentMarker = null;
        accuracyCircle = null;

        updateDistances();
    }

    // ==========================================
    // STOP STUDENT GPS
    // ==========================================

    function stopStudentLocation(
        message = "Your location is off."
    ) {

        studentGeneration++;

        if (studentWatch !== null) {

            navigator.geolocation.clearWatch(
                studentWatch
            );
        }

        studentWatch = null;

        clearStudentPoint();

        showLocationBtn.disabled = false;
        stopLocationBtn.disabled = true;

        myLocationStatus.textContent = message;
    }

    // ==========================================
    // START STUDENT GPS
    // ==========================================

    function startStudentLocation() {

        if (studentWatch !== null) return;

        if (
            !window.isSecureContext ||
            !navigator.geolocation
        ) {

            myLocationStatus.textContent =
                "Location requires a supported browser and HTTPS.";

            return;
        }

        try {

            initializeMap();

        } catch (error) {

            myLocationStatus.textContent =
                "Map unavailable. Please refresh.";

            return;
        }

        const request = ++studentGeneration;

        showLocationBtn.disabled = true;
        stopLocationBtn.disabled = false;

        myLocationStatus.textContent =
            "Waiting for location permission and GPS...";

        try {

            studentWatch =
                navigator.geolocation.watchPosition(

                    // GPS success callback

                    position => {

                        if (
                            request !== studentGeneration
                        ) {
                            return;
                        }

                        const {
                            latitude,
                            longitude,
                            accuracy
                        } = position.coords;

                        if (
                            !validPoint(latitude, longitude)
                        ) {
                            return;
                        }

                        const first = !studentPoint;

                        studentPoint =
                            L.latLng(latitude, longitude);

                        // Create student marker

                        if (!studentMarker) {

                            studentMarker = L.circleMarker(

                                studentPoint,

                                {
                                    radius: 9,
                                    color: "white",
                                    weight: 3,
                                    fillColor: "#16a34a",
                                    fillOpacity: 1
                                }

                            )

                                .addTo(map)

                                .bindTooltip("My Location");

                        } else {

                            studentMarker.setLatLng(
                                studentPoint
                            );
                        }

                        // GPS accuracy circle

                        if (
                            Number.isFinite(accuracy) &&
                            accuracy >= 0
                        ) {

                            if (!accuracyCircle) {

                                accuracyCircle = L.circle(

                                    studentPoint,

                                    {
                                        radius: accuracy,
                                        color: "#16a34a",
                                        weight: 1,
                                        fillOpacity: 0.12,
                                        interactive: false
                                    }

                                ).addTo(map);

                            } else {

                                accuracyCircle

                                    .setLatLng(studentPoint)

                                    .setRadius(accuracy);
                            }

                            accuracyCircle.bringToBack();
                        }

                        // Fit student, bus and route into map

                        if (first) {

                            const bounds =
                                L.latLngBounds([studentPoint]);

                            if (busMarker) {

                                bounds.extend(
                                    busMarker.getLatLng()
                                );
                            }

                            if (
                                routeLayer.getBounds().isValid()
                            ) {

                                bounds.extend(
                                    routeLayer.getBounds()
                                );
                            }

                            map.fitBounds(

                                bounds,

                                {
                                    padding: [30, 30],
                                    maxZoom: 16
                                }
                            );
                        }

                        // Update student GPS status

                        myLocationStatus.textContent =

                            `My location is on${
                                Number.isFinite(accuracy)
                                    ? ` • accuracy ±${Math.round(accuracy)} m`
                                    : ""
                            }`;

                        updateDistances();

                        // Remove stale student GPS after 2 minutes

                        clearTimeout(studentExpiry);

                        studentExpiry = setTimeout(() => {

                            clearStudentPoint();

                            myLocationStatus.textContent =
                                "Student GPS is stale. Waiting for a new fix...";

                        }, 120000);
                    },

                    // GPS error callback

                    error => {

                        if (
                            request !== studentGeneration
                        ) {
                            return;
                        }

                        if (error.code === 1) {

                            stopStudentLocation(
                                "Location permission denied. Enable it in browser settings to retry."
                            );

                        } else {

                            clearStudentPoint();

                            myLocationStatus.textContent =
                                "GPS unavailable or timed out. Waiting for a new fix...";
                        }
                    },

                    // GPS configuration

                    {
                        enableHighAccuracy: true,
                        maximumAge: 10000,
                        timeout: 20000
                    }
                );

        } catch (error) {

            stopStudentLocation(
                "Could not start location. Please retry."
            );
        }
    }

    // ==========================================
    // STUDENT LOCATION BUTTONS
    // ==========================================

    showLocationBtn.addEventListener(
        "click",
        startStudentLocation
    );

    stopLocationBtn.addEventListener(
        "click",
        () => stopStudentLocation()
    );

    // ==========================================
    // REMOVE BUS MARKER
    // ==========================================

    function clearMarker() {

        if (busMarker && map) {

            map.removeLayer(busMarker);
        }

        busMarker = null;

        updateDistances();

        trackingUpdated.textContent =
            "Last GPS update: —";
    }

    // ==========================================
    // CONFIGURE TRACKING DROPDOWN
    // ==========================================

    function configureTracking(
        buses,
        routes,
        assignments,
        routeStops,
        stops
    ) {

        transport = {
            buses,
            routes,
            assignments,
            routeStops,
            stops
        };

        const previous = trackingBus.value;

        trackingBus.replaceChildren(
            new Option("Choose a bus", "")
        );

        buses.forEach(bus => {

            trackingBus.add(

                new Option(

                    bus.bus_name ||
                    bus.bus_number ||
                    "University Bus",

                    bus.id
                )
            );
        });

        const selectedBus = buses.some(
            bus => bus.id === previous
        )

            ? previous

            : (buses[0]?.id || "");

        selectTrackingBus(selectedBus);
    }

    // ==========================================
    // SELECT BUS FOR TRACKING
    // ==========================================

    function selectTrackingBus(id) {

        trackingBus.value = id;

        stopTracking();

        clearMarker();

        initializeMap();

        routeLayer.clearLayers();

        const assignment =
            transport.assignments.find(
                item => item.bus_id === id
            );

        const route = transport.routes.find(
            item =>
                item.id === assignment?.route_id
        );

        // ======================================
        // DRAW ROUTE POLYLINE
        // ======================================

        const geometry = route?.route_geometry;

        const raw = Array.isArray(geometry)

            ? geometry

            : geometry?.coordinates;

        const points = (

            Array.isArray(raw) ? raw : []

        )

            .filter(point =>

                Array.isArray(point) &&

                validPoint(point[1], point[0])
            )

            .map(point => [
                point[1],
                point[0]
            ]);

        if (points.length > 1) {

            L.polyline(

                points,

                {
                    color: "#2563eb",
                    weight: 5,
                    opacity: 0.9
                }

            ).addTo(routeLayer);
        }

        // ======================================
        // DRAW BUS STOP MARKERS
        // ======================================

        transport.routeStops

            .filter(
                item =>
                    item.route_id === route?.id
            )

            .forEach(item => {

                const stop = transport.stops.find(
                    s => s.id === item.stop_id
                );

                if (
                    !stop ||
                    !validPoint(
                        stop.latitude,
                        stop.longitude
                    )
                ) {
                    return;
                }

                const label =
                    document.createElement("span");

                label.textContent =
                    `${item.stop_order}. ${stop.stop_name || "Stop"}`;

                L.circleMarker(

                    [
                        stop.latitude,
                        stop.longitude
                    ],

                    {
                        radius: 6,
                        color: "#2563eb",
                        fillColor: "#ffffff",
                        fillOpacity: 1,
                        weight: 2
                    }

                )

                    .bindTooltip(label)

                    .addTo(routeLayer);
            });

        // ======================================
        // ADJUST MAP VIEW
        // ======================================

        map.invalidateSize();

        if (routeLayer.getBounds().isValid()) {

            map.fitBounds(

                routeLayer.getBounds(),

                {
                    padding: [25, 25],
                    maxZoom: 16
                }
            );
        }

        updateDistances();

        if (!id) {

            trackingStatus.textContent =
                "Choose a bus to track.";

            return;
        }

        trackingStatus.textContent =
            "Checking live location...";

        // ======================================
        // START REALTIME AND POLLING
        // ======================================

        try {

            subscribeTracking(id);

        } catch (error) {

            realtimeConnected = false;

            console.warn(
                "Realtime unavailable. Using polling:",
                error
            );
        }

        refreshLocation();

        timer = setInterval(
            refreshLocation,
            5000
        );
    }

    // ==========================================
    // FETCH LIVE BUS GPS LOCATION
    // ==========================================

    async function refreshLocation() {

        const id = trackingBus.value;

        if (!id || !map) return;

        const request = generation;

        // Prevent overlapping requests

        if (busyGeneration === request) {

            refreshPending = true;

            return;
        }

        busyGeneration = request;

        try {

            const { data, error } =
                await supabaseClient

                    .from("bus_locations")

                    .select(
                        "bus_id, trip_id, latitude, longitude, updated_at"
                    )

                    .eq("bus_id", id)

                    .maybeSingle();

            if (request !== generation) return;

            if (error) throw error;

            // ==================================
            // CHECK LOCATION AVAILABILITY
            // ==================================

            if (
                !data ||
                !validPoint(
                    data.latitude,
                    data.longitude
                )
            ) {

                clearMarker();

                trackingStatus.textContent =
                    "No live GPS location available. The bus may not be on a trip.";

                return;
            }

            // ==================================
            // VERIFY ACTIVE TRIP
            // ==================================

            if (!data.trip_id) {

                clearMarker();

                trackingStatus.textContent =
                    "No active trip for this bus.";

                return;
            }

            const {
                data: trip,
                error: tripError
            } = await supabaseClient

                .from("trip_logs")

                .select("id")

                .eq("id", data.trip_id)

                .eq("bus_id", id)

                .eq("status", "active")

                .is("ended_at", null)

                .maybeSingle();

            if (request !== generation) return;

            if (tripError) throw tripError;

            if (!trip) {

                clearMarker();

                trackingStatus.textContent =
                    "No active trip for this bus.";

                return;
            }

            // ==================================
            // CHECK GPS FRESHNESS
            // ==================================

            const age =
                Date.now() -
                Date.parse(data.updated_at);

            if (
                !Number.isFinite(age) ||
                age > 60000 ||
                age < -30000
            ) {

                clearMarker();

                trackingStatus.textContent =
                    "GPS update is stale or unavailable. Waiting for fresh coordinates.";

                return;
            }

            const point = [
                data.latitude,
                data.longitude
            ];

            // ==================================
            // CREATE OR UPDATE BUS MARKER
            // ==================================

            if (!busMarker) {

                const busIcon = L.divIcon({

                    className:
                        "student-bus-marker",

                    html: "🚌",

                    iconSize: [36, 36],

                    iconAnchor: [18, 18]
                });

                busMarker = L.marker(

                    point,

                    {
                        icon: busIcon
                    }

                ).addTo(map);

                const selectedBus =
                    transport.buses.find(
                        bus => bus.id === id
                    );

                const label =
                    document.createElement("span");

                label.textContent =

                    selectedBus?.bus_name ||

                    "University Bus";

                busMarker.bindTooltip(label);

                map.panTo(point);

            } else {

                busMarker.setLatLng(point);
            }

            // ==================================
            // UPDATE TRACKING STATUS
            // ==================================

            trackingStatus.textContent =

                realtimeConnected

                    ? "🟢 Live GPS • Realtime connected"

                    : "🟢 Live GPS • Polling every 5 seconds";

            trackingUpdated.textContent =

                "Last GPS update: " +

                new Date(
                    data.updated_at
                ).toLocaleString();

            // Update student-to-bus distance

            updateDistances();

            console.log(
                "Student bus location updated."
            );

        } catch (error) {

            if (request === generation) {

                clearMarker();

                trackingStatus.textContent =
                    "Could not load GPS location. Retrying...";

                console.error(
                    "Student GPS error:",
                    error
                );
            }

        } finally {

            if (busyGeneration === request) {

                busyGeneration = null;

                if (
                    request === generation &&
                    refreshPending
                ) {

                    refreshPending = false;

                    refreshLocation();
                }
            }
        }
    }

    // ==========================================
    // TRACKING DROPDOWN EVENT
    // ==========================================

    trackingBus.addEventListener(

        "change",

        () => {

            try {

                selectTrackingBus(
                    trackingBus.value
                );

            } catch (error) {

                console.error(
                    "Bus selection error:",
                    error
                );

                trackingStatus.textContent =
                    "Could not initialize tracking.";
            }
        }
    );

    // ==========================================
    // HTML ESCAPING
    // ==========================================

    function escapeHTML(value) {

        return String(value ?? "")

            .replace(/&/g, "&amp;")

            .replace(/</g, "&lt;")

            .replace(/>/g, "&gt;")

            .replace(/"/g, "&quot;")

            .replace(/'/g, "&#039;");
    }

    // ==========================================
    // TOAST NOTIFICATIONS
    // ==========================================

    function showToast(message) {

        const toast =
            document.getElementById("toast");

        toast.textContent = message;

        toast.classList.add("show");

        setTimeout(() => {

            toast.classList.remove("show");

        }, 3000);
    }

    // ==========================================
    // REFRESH DASHBOARD
    // ==========================================

    refreshBtn.addEventListener(

        "click",

        async () => {

            refreshBtn.disabled = true;

            refreshBtn.textContent =
                "Loading...";

            try {

                const success =
                    await loadTransportData();

                showToast(

                    success

                        ? "Dashboard refreshed."

                        : "Could not refresh dashboard."
                );

            } finally {

                refreshBtn.disabled = false;

                refreshBtn.textContent =
                    "↻ Refresh";
            }
        }
    );

    // ==========================================
    // LOGOUT
    // ==========================================

    logoutBtn.addEventListener(

        "click",

        async () => {

            logoutBtn.disabled = true;

            logoutBtn.textContent =
                "Logging out...";

            const { error } =
                await supabaseClient.auth.signOut();

            if (error) {

                console.error(
                    "Logout error:",
                    error
                );

                showToast(
                    "Could not log out."
                );

                logoutBtn.disabled = false;

                logoutBtn.textContent =
                    "Logout";

                return;
            }

            // Stop student GPS

            stopStudentLocation();

            // Stop bus GPS and Realtime

            stopTracking();

            clearMarker();

            window.location.href = "/";
        }
    );

    // ==========================================
    // SIDEBAR NAVIGATION
    // ==========================================

    const navLinks =
        document.querySelectorAll(".nav-link");

    navLinks.forEach(link => {

        link.addEventListener(

            "click",

            () => {

                navLinks.forEach(item => {

                    item.classList.remove("active");
                });

                link.classList.add("active");

                if (
                    link.getAttribute("href") ===
                        "#tracking" &&
                    map
                ) {

                    setTimeout(() => {

                        map.invalidateSize();

                    }, 300);
                }
            }
        );
    });

    // ==========================================
    // PAGE CLEANUP
    // ==========================================

    window.addEventListener(

        "pagehide",

        () => {

            stopStudentLocation();

            stopTracking();

            clearMarker();
        }
    );

    window.addEventListener(

        "pageshow",

        event => {

            if (event.persisted) {

                selectTrackingBus(
                    trackingBus.value
                );
            }
        }
    );

    // ==========================================
    // INITIAL DASHBOARD LOAD
    // ==========================================

    const profileLoaded =
        await loadProfile();

    if (!profileLoaded) return;

    await loadTransportData();

});
