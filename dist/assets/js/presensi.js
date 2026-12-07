import QrScanner from "/assets/js/vendor/qr-scanner/min.js";

// Cloudflare forward proxy to bypass CORS restrictions on UNAIR APIs
const PROXY_HOST = "proxy2.neonteam.dev";
const HOST_KAMPUS_KITA = "apikampuskita-mahasiswa.unair.ac.id";
const HOST_CYBER_CAMPUS = "apicybercampus.unair.ac.id";

const STORAGE_KEY_ID = "presensi_id_mhs";
const STORAGE_KEY_META = "presensi_mhs_meta";

let scanner = null;
let isLoggingIn = false;
let isSendingData = false;
let lastSyncedId = "";

function $(id) {
    return document.getElementById(id);
}

function getSavedSession() {
    try {
        const idMhs = (localStorage.getItem(STORAGE_KEY_ID) || "").trim();
        const rawMeta = localStorage.getItem(STORAGE_KEY_META);
        let meta = {};
        if (rawMeta) {
            try {
                meta = JSON.parse(rawMeta) || {};
            } catch {
                meta = {};
            }
        }
        return { idMhs, meta };
    } catch {
        return { idMhs: "", meta: {} };
    }
}

function saveSession(idMhs, meta = {}) {
    try {
        localStorage.setItem(STORAGE_KEY_ID, String(idMhs).trim());
        localStorage.setItem(STORAGE_KEY_META, JSON.stringify(meta));
    } catch {
        // Ignore storage quota or privacy mode errors; current DOM state remains usable.
    }
}

function clearSession() {
    try {
        localStorage.removeItem(STORAGE_KEY_ID);
        localStorage.removeItem(STORAGE_KEY_META);
    } catch {
        // Ignore storage errors.
    }
}

function clearNotify() {
    const cont = $("notify_container");
    if (cont) cont.innerHTML = "";
}

function notify(level, msg) {
    const cont = $("notify_container");
    if (!cont) return;
    if (!msg) {
        cont.innerHTML = "";
        return;
    }

    const div = document.createElement("div");
    if (level === 0) {
        div.className = "notify notify-ok";
    } else if (level === 1) {
        div.className = "notify notify-loading";
    } else {
        div.className = "notify notify-error";
    }
    div.textContent = msg;
    cont.innerHTML = "";
    cont.appendChild(div);
}

function syncSessionUI() {
    const { idMhs, meta } = getSavedSession();
    const sessionEmpty = $("session-empty");
    const sessionActive = $("session-active");
    const savedIdValue = $("saved-id-value");
    const savedMhsMeta = $("saved-mhs-meta");
    const idMhsInput = $("id_mhs");

    if (idMhs) {
        sessionEmpty.hidden = true;
        sessionActive.hidden = false;
        savedIdValue.textContent = idMhs;

        const metaParts = [meta.nama, meta.nim, meta.email].filter(Boolean);
        if (metaParts.length > 0) {
            savedMhsMeta.textContent = metaParts.join(" | ");
            savedMhsMeta.hidden = false;
        } else {
            savedMhsMeta.textContent = "";
            savedMhsMeta.hidden = true;
        }

        const currentInput = idMhsInput.value.trim();
        if (currentInput === "" || currentInput === lastSyncedId) {
            idMhsInput.value = idMhs;
        }
        lastSyncedId = idMhs;
    } else {
        lastSyncedId = "";
        sessionEmpty.hidden = false;
        sessionActive.hidden = true;
        savedIdValue.textContent = "";
        savedMhsMeta.textContent = "";
        savedMhsMeta.hidden = true;
    }
}

function switchTab(tabName, { focusTab = false, keepNotify = false } = {}) {
    const target = tabName === "scan" ? "scan" : "login";
    const tabLogin = $("tab-login");
    const tabScan = $("tab-scan");
    const panelLogin = $("panel-login");
    const panelScan = $("panel-scan");

    const isLogin = target === "login";

    tabLogin.setAttribute("aria-selected", String(isLogin));
    tabLogin.tabIndex = isLogin ? 0 : -1;
    tabScan.setAttribute("aria-selected", String(!isLogin));
    tabScan.tabIndex = isLogin ? -1 : 0;

    panelLogin.hidden = !isLogin;
    panelScan.hidden = isLogin;

    if (isLogin) {
        hideScanner();
    }

    if (!keepNotify) {
        clearNotify();
    }

    if (focusTab) {
        (isLogin ? tabLogin : tabScan).focus();
    }

    try {
        history.replaceState(null, "", `#${target}`);
    } catch {
        // Ignore history restrictions.
    }
}

function toggleDropdownList(list, btn, open) {
    list.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
}

function setupDropdown(selectId, buttonId, listId, labelId, onPick) {
    const wrap = $(selectId);
    const btn = $(buttonId);
    const list = $(listId);
    if (!wrap || !btn || !list) return;

    const selectOption = (li) => {
        if (!li) return;
        list.querySelectorAll("li").forEach((opt) => {
            opt.setAttribute("aria-selected", opt === li ? "true" : "false");
        });
        if (labelId) {
            $(labelId).textContent = li.textContent;
        }
        toggleDropdownList(list, btn, false);
        onPick(li.dataset.value);
    };

    if (labelId) {
        const selected = list.querySelector('li[aria-selected="true"]');
        if (selected) $(labelId).textContent = selected.textContent;
    }

    btn.addEventListener("click", () => {
        toggleDropdownList(list, btn, list.hidden);
    });

    btn.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleDropdownList(list, btn, true);
            const target = list.querySelector('li[aria-selected="true"]') || list.firstElementChild;
            if (target) target.focus();
        }
    });

    list.addEventListener("click", (e) => {
        const li = e.target.closest("li");
        if (li) selectOption(li);
    });

    list.addEventListener("keydown", (e) => {
        const items = [...list.querySelectorAll("li")];
        const currentIndex = items.indexOf(document.activeElement);
        if (e.key === "ArrowDown") {
            e.preventDefault();
            const next = items[(currentIndex + 1) % items.length];
            if (next) next.focus();
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            const prev = items[(currentIndex - 1 + items.length) % items.length];
            if (prev) prev.focus();
        } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            const active = e.target.closest("li");
            if (active) {
                selectOption(active);
                btn.focus();
            }
        } else if (e.key === "Escape") {
            e.preventDefault();
            toggleDropdownList(list, btn, false);
            btn.focus();
        }
    });

    document.addEventListener("click", (e) => {
        if (!wrap.contains(e.target)) {
            toggleDropdownList(list, btn, false);
        }
    });

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !list.hidden) {
            toggleDropdownList(list, btn, false);
            btn.focus();
        }
    });
}

function setupCameraDropdown() {
    setupDropdown("mode_select_cam", "camera_button", "camera_list", "camera_label", (value) => {
        if (scanner) {
            scanner
                .setCamera(value)
                .then(() => setupZoomSlider())
                .catch((err) => {
                    notify(2, `Gagal mengganti kamera: ${err}`);
                });
        }
    });
}

function populateCameraList(cameras, activeId) {
    const list = $("camera_list");
    list.innerHTML = "";

    cameras.forEach((camera, index) => {
        const li = document.createElement("li");
        li.role = "option";
        li.tabIndex = -1;
        li.dataset.value = camera.id;
        li.textContent = camera.label || `Kamera ${index + 1}`;
        li.setAttribute("aria-selected", camera.id === activeId ? "true" : "false");
        list.appendChild(li);
    });

    if (!list.querySelector('li[aria-selected="true"]') && list.firstElementChild) {
        list.firstElementChild.setAttribute("aria-selected", "true");
    }

    const selected = list.querySelector('li[aria-selected="true"]');
    if (selected) {
        $("camera_label").textContent = selected.textContent;
    }
}

function hideScanner() {
    if (scanner) {
        scanner.stop();
    }
    const video = $("video");
    const zoomControl = $("zoom_control");
    const cameraInterface = $("qr-camera-interface");
    const startQrButton = $("start-qr-button");

    if (video) video.style.display = "none";
    if (zoomControl) zoomControl.hidden = true;
    if (cameraInterface) cameraInterface.hidden = true;
    if (startQrButton) startQrButton.hidden = false;
}

async function setupZoomSlider() {
    const zoomControl = $("zoom_control");
    const slider = $("zoom_slider");
    if (!scanner || !scanner.$video || !zoomControl || !slider) return;

    const stream = scanner.$video.srcObject;
    if (!stream) {
        zoomControl.hidden = true;
        return;
    }

    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== "function") {
        zoomControl.hidden = true;
        return;
    }

    const capabilities = track.getCapabilities();
    if (!capabilities || !capabilities.zoom) {
        zoomControl.hidden = true;
        return;
    }

    const zoom = capabilities.zoom;
    slider.min = zoom.min;
    slider.max = zoom.max;
    slider.step = zoom.step || 0.1;
    slider.value = zoom.min;
    zoomControl.hidden = false;

    slider.oninput = async () => {
        try {
            await track.applyConstraints({
                advanced: [{ zoom: parseFloat(slider.value) }],
            });
        } catch (err) {
            notify(2, `Gagal mengatur zoom: ${err}`);
        }
    };
}

async function handleLoginSubmit(event) {
    event.preventDefault();
    if (isLoggingIn) return;

    const usernameInput = $("username");
    const passwordInput = $("password");
    const submitBtn = $("login-submit-btn");

    const username = usernameInput.value.trim();
    const password = passwordInput.value;

    if (!username || !password) {
        if (!username) {
            usernameInput.focus();
        } else {
            passwordInput.focus();
        }
        return notify(2, "Gagal: Email dan password KampusKita wajib diisi.");
    }

    isLoggingIn = true;
    const defaultLabel = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = "Memproses login...";
    notify(1, "Memproses: Menghubungi server KampusKita...");

    try {
        const loginUrl = `https://${PROXY_HOST}/${HOST_KAMPUS_KITA}/auth/login`;
        const formBody = new URLSearchParams({
            email: username,
            password,
        });

        let loginResp;
        try {
            const resp = await fetch(loginUrl, {
                method: "POST",
                headers: {
                    "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
                    accept: "application/json",
                },
                body: formBody.toString(),
            });
            loginResp = await resp.json();
        } catch {
            return notify(2, "Gagal: Tidak dapat terhubung ke server login KampusKita.");
        }

        const mhs = loginResp?.data?.mahasiswa;
        const idMhs = mhs?.ID_MHS ? String(mhs.ID_MHS).trim() : "";

        if (!idMhs) {
            const reason = loginResp?.message || "Periksa kembali email dan password Anda.";
            return notify(2, `Gagal login: ${reason}`);
        }

        passwordInput.value = "";

        const nama = mhs?.NM_MHS || mhs?.NAMA_MHS || mhs?.NAMA || "";
        const nim = mhs?.NIM_MHS || mhs?.NIM || "";
        saveSession(idMhs, { nama, nim, email: username });

        $("id_mhs").value = idMhs;
        syncSessionUI();

        notify(0, `Berhasil: ID_MHS Anda adalah ${idMhs} dan sudah disimpan untuk tab Scan.`);
    } finally {
        isLoggingIn = false;
        submitBtn.disabled = false;
        submitBtn.textContent = defaultLabel;
    }
}

async function copyIdMhs() {
    const id = getSavedSession().idMhs || $("id_mhs").value.trim();
    if (!id) {
        return notify(2, "Gagal: Belum ada ID_MHS untuk disalin.");
    }

    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(id);
        } else {
            const temp = document.createElement("textarea");
            temp.value = id;
            temp.setAttribute("readonly", "");
            temp.style.position = "absolute";
            temp.style.left = "-9999px";
            document.body.appendChild(temp);
            temp.select();
            document.execCommand("copy");
            document.body.removeChild(temp);
        }
        notify(0, `Berhasil: ID_MHS (${id}) disalin ke clipboard.`);
    } catch {
        notify(2, "Gagal: Browser menolak akses clipboard. Salin ID_MHS secara manual.");
    }
}

function handleLogout() {
    clearSession();
    $("id_mhs").value = "";
    syncSessionUI();
    notify(0, "Berhasil: ID_MHS dihapus dari browser.");
}

function ensureIdMhsBeforeScan() {
    const idMhsInput = $("id_mhs");
    if (!idMhsInput.value.trim()) {
        idMhsInput.focus();
        notify(2, "Gagal: Isi ID_MHS terlebih dahulu, atau ambil melalui tab Login.");
        return false;
    }
    return true;
}

async function startQR() {
    if (!ensureIdMhsBeforeScan()) return;

    clearNotify();
    const startQrButton = $("start-qr-button");
    const cameraInterface = $("qr-camera-interface");
    const cameraList = $("camera_list");
    const video = $("video");

    startQrButton.hidden = true;
    cameraInterface.hidden = false;

    if (scanner) {
        try {
            video.style.display = "block";
            await scanner.start();
            await setupZoomSlider();
        } catch (err) {
            notify(2, `Gagal memulai kamera: ${err}`);
            hideScanner();
        }
        return;
    }

    video.style.display = "block";

    let cameras = await QrScanner.listCameras(true).catch(() => []);
    const parseName = (label) => {
        const m = (label || "").match(/^Camera\s+(\d+),\s+facing\s+(front|back)$/i);
        return m ? { n: parseInt(m[1], 10), back: m[2].toLowerCase() === "back" } : null;
    };
    const cameraByName = new Map(cameras.map((c, idx) => [c.label || `Kamera ${idx + 1}`, c]));
    const ranked = [...cameraByName.entries()]
        .map(([name, cam]) => ({ cam, info: parseName(name) }))
        .filter((p) => p.info)
        .sort((a, b) => a.info.n - b.info.n || b.info.back - a.info.back);
    const defaultId = (ranked[0]?.cam || cameras[0])?.id;

    try {
        scanner = new QrScanner(
            video,
            (result) => {
                const rawClassId = result.data || result;
                hideScanner();
                submitPresensi(rawClassId);
            },
            {
                onDecodeError: (err) => {
                    if (!String(err).includes("No QR code found")) {
                        notify(2, `Gagal membaca QR: ${err}`);
                    }
                },
                returnDetailedScanResult: true,
                maxScansPerSecond: 10,
                highlightScanRegion: true,
                ...(defaultId ? { preferredCamera: defaultId } : {}),
            }
        );

        await scanner.start();

        if (cameraList.children.length === 0) {
            if (cameras.length === 0) {
                cameras = await QrScanner.listCameras(true).catch(() => []);
            }

            if (cameras.length === 0) {
                notify(2, "Gagal: Kamera tidak ditemukan pada perangkat ini.");
                hideScanner();
                return;
            }

            const activeTrack =
                video.srcObject instanceof MediaStream ? video.srcObject.getVideoTracks()[0] : null;
            const activeDeviceId = activeTrack ? activeTrack.getSettings().deviceId : null;
            populateCameraList(cameras, activeDeviceId);
        }

        await setupZoomSlider();
    } catch (err) {
        notify(2, `Gagal inisialisasi kamera: ${err}`);
        hideScanner();
    }
}

async function scanImageQR() {
    clearNotify();
    const imageInput = $("qr_image_input");
    if (imageInput.files.length === 0) return;

    const file = imageInput.files[0];
    hideScanner();

    try {
        const result = await QrScanner.scanImage(file, {
            alsoTryWithoutScanRegion: true,
            returnDetailedScanResult: true,
        });
        await submitPresensi(result.data);
    } catch (error) {
        notify(2, `Gagal memindai gambar QR: ${error}`);
    } finally {
        imageInput.value = "";
    }
}

async function fetchCyberToken() {
    const url = `https://${PROXY_HOST}/${HOST_CYBER_CAMPUS}/api/token/ambil-token-v2`;
    const body = new URLSearchParams({
        user: "apps",
        key: "aPiUntuKapps@4ndRo!D_20211210",
    });

    try {
        const resp = await fetch(url, {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
                accept: "application/json",
            },
            body: body.toString(),
        });
        return await resp.json();
    } catch {
        return null;
    }
}

async function submitPresensi(rawClassId) {
    if (isSendingData) return;

    const idMhs = $("id_mhs").value.trim();
    if (!idMhs) {
        $("id_mhs").focus();
        return notify(2, "Gagal: Isi ID_MHS terlebih dahulu, atau ambil melalui tab Login.");
    }

    const classId = String(rawClassId || "").trim();
    if (!classId) {
        return notify(2, "Gagal: Scan kode QR kelas terlebih dahulu.");
    }

    const parts = classId.split("::");
    if (parts.length < 2 || parts[0].trim() === "" || parts[1].trim() === "") {
        return notify(2, "Gagal: Format kode QR tidak valid. Contoh yang diharapkan: XXXX::YYYY...");
    }

    isSendingData = true;
    const startQrButton = $("start-qr-button");
    const scanImageButton = $("scan-image-button");
    startQrButton.disabled = true;
    scanImageButton.disabled = true;
    notify(1, "Memproses: Mengambil token dan mengirim presensi...");

    try {
        const tokenData = await fetchCyberToken();
        if (!tokenData) {
            return notify(2, "Gagal: Tidak dapat mengambil token CyberCampus.");
        }

        const presensiUrl = `https://${PROXY_HOST}/${HOST_CYBER_CAMPUS}/api/mahasiswa/presensi`;
        const presensiBody = new URLSearchParams({
            token: tokenData,
            id_mhs: idMhs,
            id_presensi_kelas: classId,
            lang: "",
            lat: "",
        });

        let result;
        try {
            result = await fetch(presensiUrl, {
                method: "POST",
                headers: {
                    "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
                    accept: "application/json",
                },
                body: presensiBody.toString(),
            });
        } catch {
            return notify(2, "Gagal: Tidak dapat mengirim data presensi ke server.");
        }

        const resText = await result.text();
        if (!result.ok) {
            return notify(2, `Gagal (${result.status}): ${resText}`);
        }

        notify(0, `Berhasil: Presensi terkirim. Respons API: ${resText}`);
    } finally {
        isSendingData = false;
        startQrButton.disabled = false;
        scanImageButton.disabled = false;
    }
}

window.addEventListener("DOMContentLoaded", () => {
    setupCameraDropdown();
    syncSessionUI();

    const tabList = document.querySelector('[role="tablist"]');
    const tabLogin = $("tab-login");
    const tabScan = $("tab-scan");

    tabLogin.addEventListener("click", () => switchTab("login"));
    tabScan.addEventListener("click", () => switchTab("scan"));

    tabList.addEventListener("keydown", (e) => {
        const tabs = [tabLogin, tabScan];
        const idx = tabs.indexOf(document.activeElement);
        if (idx === -1) return;

        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
            switchTab(nextIdx === 0 ? "login" : "scan", { focusTab: true });
        } else if (e.key === "Home") {
            e.preventDefault();
            switchTab("login", { focusTab: true });
        } else if (e.key === "End") {
            e.preventDefault();
            switchTab("scan", { focusTab: true });
        }
    });

    $("login-form").addEventListener("submit", handleLoginSubmit);
    $("copy-id-btn").addEventListener("click", copyIdMhs);
    $("go-scan-btn").addEventListener("click", () => switchTab("scan"));
    $("logout-btn").addEventListener("click", handleLogout);

    $("start-qr-button").addEventListener("click", startQR);
    $("stop-qr-button").addEventListener("click", () => {
        hideScanner();
        clearNotify();
    });
    $("scan-image-button").addEventListener("click", () => {
        if (!ensureIdMhsBeforeScan()) return;
        $("qr_image_input").click();
    });
    $("qr_image_input").addEventListener("change", scanImageQR);

    const hash = window.location.hash;
    if (hash === "#login") {
        switchTab("login");
    } else if (hash === "#scan") {
        switchTab("scan");
    } else if (getSavedSession().idMhs) {
        switchTab("scan");
    } else {
        switchTab("login");
    }
});
