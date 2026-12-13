document.addEventListener("DOMContentLoaded", async () => {
    const canvas = document.getElementById("editCanvas");
    if (!canvas) return;

    const ctx = canvas.getContext("2d");

    const filmstrip = document.getElementById("frameFilmstrip");
    const currentPageLabel = document.getElementById("currentPageLabel");
    const currentFrameNumber = document.getElementById("currentFrameNumber");
    const pageIndicator = document.getElementById("pageIndicator");

    const prevButton = document.getElementById("prevPage");
    const nextButton = document.getElementById("nextPage");
    const clearButton = document.getElementById("clearPage");

    const penColor = document.getElementById("penColor");
    const penSize = document.getElementById("penSize");
    const penSizeLabel = document.getElementById("penSizeLabel");

    const toolButtons = document.querySelectorAll(".tool-button");
    const stickerButtons = document.querySelectorAll(".sticker-button");

    const stickerUpload = document.getElementById("stickerUpload");
    const uploadedStickerTray = document.getElementById("uploadedStickerTray");
    const removeBackgroundButton = document.getElementById("removeStickerBackground");

    const DB_NAME = "WattDaFlipDB";
    const STORE_NAME = "sessions";
    const SELECTED_SESSION_KEY = "wattDaFlipSelectedSessionId";

    const EDIT_STORAGE_KEY = "wattDaFlipEdits";
    const STICKER_STORAGE_KEY = "wattDaFlipCustomStickers";

    const HANDLE_RADIUS = 14;
    const MIN_STICKER_SIZE = 30;

    let frames = [];
    let selectedSessionId = null;
    let currentFrame = 0;
    let frameLoadToken = 0;

    let currentTool = "pen";

    let isDrawing = false;
    let isDraggingSticker = false;
    let isResizingSticker = false;
    let isRotatingSticker = false;

    let lastX = 0;
    let lastY = 0;

    let dragOffsetX = 0;
    let dragOffsetY = 0;

    let resizeStartWidth = 0;
    let resizeStartHeight = 0;
    let resizeStartSize = 0;
    let resizeStartDistance = 0;

    let rotationStartAngle = 0;
    let rotationStartValue = 0;

    let frameEdits = {};
    let customStickers = [];

    let selectedSticker = null;
    let baseImage = new Image();

    const stickerImageCache = new Map();

    // =====================================
    // DATABASE
    // =====================================

    function openSessionDB() {
        return new Promise((resolve, reject) => {
            // Do not specify version 1. The database may already have
            // been upgraded by the Camera page.
            const request = indexedDB.open(DB_NAME);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async function getSelectedSessionFrames() {
        const savedSessionId = sessionStorage.getItem(SELECTED_SESSION_KEY);

        if (!savedSessionId) {
            throw new Error(
                "No video session is selected. Please return to the Camera page and select a video."
            );
        }

        const sessionId = Number(savedSessionId);

        if (!Number.isFinite(sessionId)) {
            throw new Error("The selected session ID is invalid.");
        }

        const db = await openSessionDB();

        try {
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                throw new Error("The saved sessions database could not be found.");
            }

            const record = await new Promise((resolve, reject) => {
                const transaction = db.transaction(STORE_NAME, "readonly");
                const request = transaction.objectStore(STORE_NAME).get(sessionId);

                request.onsuccess = () => resolve(request.result || null);
                request.onerror = () => reject(request.error);
            });

            if (!record) {
                throw new Error(
                    "The selected video session no longer exists. Please return to the Camera page."
                );
            }

            selectedSessionId = record.id;

            const savedFrames = Array.isArray(record.frames)
                ? record.frames
                : [];

            return savedFrames.map(frame => {
                if (typeof frame === "string") return frame;

                return frame?.dataURL ||
                    frame?.image ||
                    frame?.src ||
                    null;
            }).filter(Boolean);

        } finally {
            db.close();
        }
    }

    // =====================================
    // FRAME LOADING
    // =====================================

    async function loadEditingFrames() {
        filmstrip.innerHTML = `
            <p class="strip-placeholder">Loading your memories ♡</p>
        `;

        try {
            frames = await getSelectedSessionFrames();

        } catch (error) {
            console.error("Unable to load the selected session:", error);

            filmstrip.innerHTML = `
                <p class="strip-placeholder">
                    Unable to load the selected video session. Please return to the Camera page and select a video ♡
                </p>
            `;

            frames = [];
            updateNavigation();
            return;
        }

        if (frames.length === 0) {
            filmstrip.innerHTML = `
                <p class="strip-placeholder">
                    No recorded frames found for this video. Please return to your camera ♡
                </p>
            `;

            updateNavigation();
            return;
        }

        loadSavedEdits();
        renderFilmstrip();
        loadFrame(0);
    }

    // =====================================
    // SAVE AND LOAD EDITS
    // =====================================

    function loadSavedEdits() {
        try {
            const saved = localStorage.getItem(EDIT_STORAGE_KEY);
            const parsed = saved ? JSON.parse(saved) : {};

            frameEdits = (
                parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
            ) ? parsed : {};

            const sessionKey = String(selectedSessionId);
            const sessionData = frameEdits[sessionKey];

            // Migrate the previous flat frame-index format to the selected
            // session only. New saves use session ID -> frame index.
            const looksLikeNestedSessionData =
                sessionData &&
                typeof sessionData === "object" &&
                !Array.isArray(sessionData) &&
                (
                    Object.keys(sessionData).length === 0 ||
                    Object.values(sessionData).some(value =>
                        value &&
                        typeof value === "object" &&
                        Array.isArray(value.strokes) &&
                        Array.isArray(value.stickers)
                    )
                );

            const looksLikeLegacyFrameData = Object.values(frameEdits).some(value =>
                value &&
                typeof value === "object" &&
                Array.isArray(value.strokes) &&
                Array.isArray(value.stickers)
            );

            if (!looksLikeNestedSessionData && looksLikeLegacyFrameData) {
                frameEdits = {
                    [sessionKey]: frameEdits
                };
            }

        } catch (error) {
            console.error("Unable to load saved edits:", error);
            frameEdits = {};
        }
    }

    function saveEdits() {
        try {
            localStorage.setItem(
                EDIT_STORAGE_KEY,
                JSON.stringify(frameEdits)
            );

            return true;

        } catch (error) {
            console.error("Unable to save edits:", error);

            alert(
                "Unable to save your edits. Your browser storage may be full. " +
                "Try using smaller uploaded stickers."
            );

            return false;
        }
    }

    function getCurrentEdit() {
        const sessionKey = String(selectedSessionId);
        const frameKey = String(currentFrame);

        if (!frameEdits[sessionKey] || typeof frameEdits[sessionKey] !== "object") {
            frameEdits[sessionKey] = {};
        }

        const sessionFrames = frameEdits[sessionKey];

        if (!sessionFrames[frameKey]) {
            sessionFrames[frameKey] = {
                strokes: [],
                stickers: []
            };
        }

        if (!Array.isArray(sessionFrames[frameKey].strokes)) {
            sessionFrames[frameKey].strokes = [];
        }

        if (!Array.isArray(sessionFrames[frameKey].stickers)) {
            sessionFrames[frameKey].stickers = [];
        }

        return sessionFrames[frameKey];
    }

    function saveCurrentFrameEdits() {
        if (frames.length === 0 || selectedSessionId === null) return;

        const sessionKey = String(selectedSessionId);
        const frameKey = String(currentFrame);
        const edit = getCurrentEdit();

        frameEdits[sessionKey][frameKey] = {
            strokes: edit.strokes,
            stickers: edit.stickers
        };

        saveEdits();
    }

    // =====================================
    // STICKER IMAGE CACHE
    // =====================================

    function getStickerImage(src) {
        if (stickerImageCache.has(src)) {
            return stickerImageCache.get(src);
        }

        const image = new Image();

        image.onload = () => drawCanvas();

        image.onerror = () => {
            console.error("Unable to load sticker image.");
        };

        image.src = src;

        stickerImageCache.set(src, image);

        return image;
    }

    // =====================================
    // LOAD FRAME
    // =====================================

    function loadFrame(index) {
        if (index < 0 || index >= frames.length) return;

        saveCurrentFrameEdits();

        const thisLoadToken = ++frameLoadToken;

        currentFrame = index;

        selectedSticker = null;

        isDrawing = false;
        isDraggingSticker = false;
        isResizingSticker = false;
        isRotatingSticker = false;

        updateStickerControls();
        updateNavigation();
        renderFilmstrip();

        const newImage = new Image();

        newImage.onload = () => {
            if (thisLoadToken !== frameLoadToken) return;

            baseImage = newImage;

            canvas.width = baseImage.naturalWidth;
            canvas.height = baseImage.naturalHeight;

            drawCanvas();

            renderFilmstrip();
            updateNavigation();
        };

        newImage.onerror = () => {
            if (thisLoadToken !== frameLoadToken) return;

            console.error("Unable to load frame:", index);
        };

        newImage.src = frames[index];
    }

    // =====================================
    // DRAW CANVAS
    // =====================================

    function drawCanvas() {
        if (!baseImage.complete || !baseImage.naturalWidth) return;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        ctx.drawImage(
            baseImage,
            0,
            0,
            canvas.width,
            canvas.height
        );

        const edit = getCurrentEdit();

        // PEN DRAWINGS
        edit.strokes.forEach(stroke => {
            if (!stroke.points || stroke.points.length === 0) return;

            ctx.save();

            ctx.beginPath();
            ctx.strokeStyle = stroke.color || "#000000";
            ctx.lineWidth = Number(stroke.size) || 2;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            ctx.moveTo(
                stroke.points[0].x,
                stroke.points[0].y
            );

            if (stroke.points.length === 1) {
                ctx.lineTo(
                    stroke.points[0].x + 0.1,
                    stroke.points[0].y + 0.1
                );
            } else {
                for (let i = 1; i < stroke.points.length; i++) {
                    ctx.lineTo(
                        stroke.points[i].x,
                        stroke.points[i].y
                    );
                }
            }

            ctx.stroke();
            ctx.restore();
        });

        // STICKERS
        edit.stickers.forEach((sticker, index) => {
            ctx.save();

            ctx.translate(sticker.x, sticker.y);
            ctx.rotate(sticker.rotation || 0);

            if (sticker.type === "text") {
                ctx.font = `${sticker.size}px Arial`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillStyle = sticker.color || "#000000";

                ctx.fillText(sticker.content, 0, 0);

                // Use text dimensions for selection handles.
                const metrics = ctx.measureText(sticker.content || "");
                sticker.width = Math.max(80, metrics.width + 20);
                sticker.height = Math.max(60, sticker.size + 20);

            } else if (sticker.type === "image") {
                const stickerImage = getStickerImage(sticker.src);

                if (stickerImage.complete && stickerImage.naturalWidth) {
                    ctx.drawImage(
                        stickerImage,
                        -sticker.width / 2,
                        -sticker.height / 2,
                        sticker.width,
                        sticker.height
                    );
                }
            }

            if (selectedSticker === index) {
                drawStickerSelection(sticker);
            }

            ctx.restore();
        });
    }

        // =====================================
    // STICKER SELECTION
    // =====================================

    function drawStickerSelection(sticker) {
        const width = sticker.width;
        const height = sticker.height;

        ctx.save();

        ctx.strokeStyle = "#c98270";
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 5]);

        ctx.strokeRect(
            -width / 2,
            -height / 2,
            width,
            height
        );

        ctx.setLineDash([]);

        // DELETE HANDLE
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#c98270";
        ctx.lineWidth = 3;

        ctx.beginPath();
        ctx.arc(
            -width / 2,
            -height / 2,
            HANDLE_RADIUS,
            0,
            Math.PI * 2
        );

        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#c98270";
        ctx.font = "bold 19px Arial";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        ctx.fillText("×", -width / 2, -height / 2);

        // ROTATE HANDLE
        ctx.fillStyle = "#ffffff";

        ctx.beginPath();
        ctx.arc(
            width / 2,
            -height / 2,
            HANDLE_RADIUS,
            0,
            Math.PI * 2
        );

        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#c98270";
        ctx.font = "bold 16px Arial";

        ctx.fillText("↻", width / 2, -height / 2);

        // RESIZE HANDLE
        ctx.fillStyle = "#ffffff";

        ctx.beginPath();
        ctx.arc(
            width / 2,
            height / 2,
            HANDLE_RADIUS,
            0,
            Math.PI * 2
        );

        ctx.fill();
        ctx.stroke();

        ctx.restore();
    }

    // =====================================
    // STICKER COORDINATES
    // =====================================

    function getStickerLocalPosition(position, sticker) {
        const dx = position.x - sticker.x;
        const dy = position.y - sticker.y;

        const rotation = -(sticker.rotation || 0);

        return {
            x: dx * Math.cos(rotation) - dy * Math.sin(rotation),
            y: dx * Math.sin(rotation) + dy * Math.cos(rotation)
        };
    }

    function isInsideSticker(position, sticker) {
        const local = getStickerLocalPosition(position, sticker);

        return (
            Math.abs(local.x) <= sticker.width / 2 + HANDLE_RADIUS &&
            Math.abs(local.y) <= sticker.height / 2 + HANDLE_RADIUS
        );
    }

    function getStickerHandle(position, sticker) {
        const local = getStickerLocalPosition(position, sticker);

        const halfWidth = sticker.width / 2;
        const halfHeight = sticker.height / 2;

        const handles = [
            {
                type: "delete",
                x: -halfWidth,
                y: -halfHeight
            },
            {
                type: "rotate",
                x: halfWidth,
                y: -halfHeight
            },
            {
                type: "resize",
                x: halfWidth,
                y: halfHeight
            }
        ];

        for (const handle of handles) {
            const distance = Math.hypot(
                local.x - handle.x,
                local.y - handle.y
            );

            if (distance <= HANDLE_RADIUS + 5) {
                return handle.type;
            }
        }

        return null;
    }

    // =====================================
    // TOOL BUTTONS
    // =====================================

    toolButtons.forEach(button => {
        button.addEventListener("click", () => {
            toolButtons.forEach(btn => btn.classList.remove("active"));

            button.classList.add("active");
            currentTool = button.dataset.tool;
        });
    });

    if (penSize && penSizeLabel) {
        penSize.addEventListener("input", () => {
            penSizeLabel.textContent = `${penSize.value} px`;
        });
    }

    // =====================================
    // CANVAS POSITION
    // =====================================

    function getCanvasPosition(event) {
        const rect = canvas.getBoundingClientRect();

        return {
            x: (event.clientX - rect.left) *
                (canvas.width / rect.width),

            y: (event.clientY - rect.top) *
                (canvas.height / rect.height)
        };
    }

    // =====================================
    // START DRAWING
    // =====================================

    function startDrawing(event) {
        if (!baseImage.complete || !baseImage.naturalWidth) return;

        event.preventDefault();

        const position = getCanvasPosition(event);
        const edit = getCurrentEdit();

        for (let i = edit.stickers.length - 1; i >= 0; i--) {
            const sticker = edit.stickers[i];

            if (!isInsideSticker(position, sticker)) continue;

            selectedSticker = i;

            const handle = getStickerHandle(position, sticker);

            if (handle === "delete") {
                edit.stickers.splice(i, 1);

                selectedSticker = null;

                saveCurrentFrameEdits();
                updateStickerControls();
                drawCanvas();

                return;
            }

            if (handle === "rotate") {
                isRotatingSticker = true;

                const dx = position.x - sticker.x;
                const dy = position.y - sticker.y;

                rotationStartAngle = Math.atan2(dy, dx);
                rotationStartValue = sticker.rotation || 0;

                canvas.setPointerCapture(event.pointerId);

                updateStickerControls();
                drawCanvas();

                return;
            }

            if (handle === "resize") {
                isResizingSticker = true;

                resizeStartWidth = sticker.width;
                resizeStartHeight = sticker.height;
                resizeStartSize = sticker.size || 0;

                const local = getStickerLocalPosition(position, sticker);

                resizeStartDistance = Math.max(
                    1,
                    Math.hypot(local.x, local.y)
                );

                canvas.setPointerCapture(event.pointerId);

                updateStickerControls();
                drawCanvas();

                return;
            }

            isDraggingSticker = true;

            dragOffsetX = position.x - sticker.x;
            dragOffsetY = position.y - sticker.y;

            canvas.setPointerCapture(event.pointerId);

            updateStickerControls();
            drawCanvas();

            return;
        }

        selectedSticker = null;
        updateStickerControls();

        if (currentTool === "pen") {
            isDrawing = true;

            lastX = position.x;
            lastY = position.y;

            edit.strokes.push({
                color: penColor.value,
                size: Number(penSize.value),
                points: [
                    {
                        x: lastX,
                        y: lastY
                    }
                ]
            });

            saveCurrentFrameEdits();

            canvas.setPointerCapture(event.pointerId);
            drawCanvas();

        } else if (currentTool === "eraser") {
            isDrawing = true;

            canvas.setPointerCapture(event.pointerId);
            erasePenStrokes(position);
        }
    }

    // =====================================
    // ERASER
    // =====================================

    function erasePenStrokes(position) {
        const edit = getCurrentEdit();
        const eraserRadius = Number(penSize.value) * 2;

        edit.strokes = edit.strokes.filter(stroke => {
            if (!stroke.points || stroke.points.length === 0) {
                return false;
            }

            const touched = stroke.points.some(point => {
                const distance = Math.hypot(
                    point.x - position.x,
                    point.y - position.y
                );

                return distance <= eraserRadius + stroke.size / 2;
            });

            return !touched;
        });

        saveCurrentFrameEdits();
        drawCanvas();
    }

    // =====================================
    // MOVE / RESIZE / ROTATE / DRAW
    // =====================================

    function draw(event) {
        const position = getCanvasPosition(event);

        // MOVE STICKER
        if (isDraggingSticker && selectedSticker !== null) {
            const sticker = getCurrentEdit().stickers[selectedSticker];

            if (!sticker) return;

            sticker.x = position.x - dragOffsetX;
            sticker.y = position.y - dragOffsetY;

            saveCurrentFrameEdits();
            drawCanvas();

            return;
        }

        // ROTATE STICKER
        if (isRotatingSticker && selectedSticker !== null) {
            const sticker = getCurrentEdit().stickers[selectedSticker];

            if (!sticker) return;

            const dx = position.x - sticker.x;
            const dy = position.y - sticker.y;

            const currentAngle = Math.atan2(dy, dx);

            sticker.rotation =
                rotationStartValue +
                currentAngle -
                rotationStartAngle;

            saveCurrentFrameEdits();
            drawCanvas();

            return;
        }

        // RESIZE STICKER
        if (isResizingSticker && selectedSticker !== null) {
            const sticker = getCurrentEdit().stickers[selectedSticker];

            if (!sticker) return;

            const local = getStickerLocalPosition(position, sticker);

            const currentDistance = Math.hypot(
                local.x,
                local.y
            );

            const scale = Math.max(
                MIN_STICKER_SIZE / resizeStartWidth,
                currentDistance / resizeStartDistance
            );

            sticker.width = Math.max(
                MIN_STICKER_SIZE,
                resizeStartWidth * scale
            );

            sticker.height = Math.max(
                MIN_STICKER_SIZE,
                resizeStartHeight * scale
            );

            if (sticker.type === "text") {
                sticker.size = Math.max(
                    12,
                    resizeStartSize * scale
                );
            }

            saveCurrentFrameEdits();
            drawCanvas();

            return;
        }

        // ERASER
        if (isDrawing && currentTool === "eraser") {
            erasePenStrokes(position);
            return;
        }

        // PEN
        if (!isDrawing || currentTool !== "pen") return;

        const edit = getCurrentEdit();
        const stroke = edit.strokes[edit.strokes.length - 1];

        if (!stroke) return;

        stroke.points.push({
            x: position.x,
            y: position.y
        });

        ctx.save();

        ctx.beginPath();
        ctx.moveTo(lastX, lastY);
        ctx.lineTo(position.x, position.y);

        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.size;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        ctx.stroke();
        ctx.restore();

        lastX = position.x;
        lastY = position.y;

        saveCurrentFrameEdits();
    }

    // =====================================
    // STOP POINTER ACTION
    // =====================================

    function stopDrawing() {
        const hadAction =
            isDrawing ||
            isDraggingSticker ||
            isResizingSticker ||
            isRotatingSticker;

        if (hadAction) {
            saveCurrentFrameEdits();
        }

        isDrawing = false;
        isDraggingSticker = false;
        isResizingSticker = false;
        isRotatingSticker = false;

        drawCanvas();
    }

    canvas.addEventListener("pointerdown", startDrawing);
    canvas.addEventListener("pointermove", draw);
    canvas.addEventListener("pointerup", stopDrawing);
    canvas.addEventListener("pointercancel", stopDrawing);
    canvas.addEventListener("lostpointercapture", stopDrawing);

        // =====================================
    // ADD TEXT STICKER
    // =====================================

    function addTextSticker(content) {
        const edit = getCurrentEdit();

        const size = Math.max(48, canvas.width * 0.07);

        edit.stickers.push({
            type: "text",
            content: content,
            x: canvas.width / 2,
            y: canvas.height / 2,
            width: 80,
            height: 80,
            size: size,
            color: "#000000",
            rotation: 0
        });

        selectedSticker = edit.stickers.length - 1;

        saveCurrentFrameEdits();
        updateStickerControls();
        drawCanvas();
    }

    stickerButtons.forEach(button => {
        button.addEventListener("click", () => {
            addTextSticker(button.dataset.sticker);
        });
    });

    // =====================================
    // CUSTOM STICKER STORAGE
    // =====================================

    function loadCustomStickers() {
        try {
            customStickers = JSON.parse(
                localStorage.getItem(STICKER_STORAGE_KEY) || "[]"
            );

            if (!Array.isArray(customStickers)) {
                customStickers = [];
            }

        } catch (error) {
            customStickers = [];
        }

        renderCustomStickerTray();
    }

    function saveCustomStickers() {
        try {
            localStorage.setItem(
                STICKER_STORAGE_KEY,
                JSON.stringify(customStickers)
            );
        } catch (error) {
            alert("Sticker storage is full. Try using smaller images.");
        }
    }

    // =====================================
    // UPLOAD STICKERS
    // =====================================

    if (stickerUpload) {
        stickerUpload.addEventListener("change", async event => {
            const files = Array.from(event.target.files);

            for (const file of files) {
                if (!file.type.startsWith("image/")) continue;

                try {
                    const dataURL = await resizeSticker(file);

                    customStickers.push({
                        id: Date.now() + Math.random(),
                        name: file.name,
                        src: dataURL
                    });

                } catch (error) {
                    console.error("Sticker upload failed:", error);
                }
            }

            saveCustomStickers();
            renderCustomStickerTray();

            stickerUpload.value = "";
        });
    }

    function resizeSticker(file) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            const url = URL.createObjectURL(file);

            image.onload = () => {
                const maxDimension = 600;

                const scale = Math.min(
                    1,
                    maxDimension / Math.max(image.width, image.height)
                );

                const tempCanvas = document.createElement("canvas");

                tempCanvas.width = Math.round(image.width * scale);
                tempCanvas.height = Math.round(image.height * scale);

                const tempContext = tempCanvas.getContext("2d");

                tempContext.drawImage(
                    image,
                    0,
                    0,
                    tempCanvas.width,
                    tempCanvas.height
                );

                const result = tempCanvas.toDataURL("image/png");

                URL.revokeObjectURL(url);

                resolve(result);
            };

            image.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error("Image could not be loaded."));
            };

            image.src = url;
        });
    }

    // =====================================
    // RENDER CUSTOM STICKER TRAY
    // =====================================

    function renderCustomStickerTray() {
        if (!uploadedStickerTray) return;

        uploadedStickerTray.innerHTML = "";

        if (customStickers.length === 0) {
            uploadedStickerTray.innerHTML = `
                <p class="strip-placeholder">
                    Your uploaded stickers will appear here ♡
                </p>
            `;

            return;
        }

        customStickers.forEach(sticker => {
            const button = document.createElement("button");

            button.type = "button";
            button.className = "uploaded-sticker-item";
            button.title = sticker.name;

            const image = document.createElement("img");

            image.src = sticker.src;
            image.alt = sticker.name;

            button.appendChild(image);

            button.addEventListener("click", () => {
                addImageSticker(sticker.src);
            });

            uploadedStickerTray.appendChild(button);
        });
    }

    // =====================================
    // ADD IMAGE STICKER
    // =====================================

    function addImageSticker(src) {
        const image = getStickerImage(src);

        const finishAdding = () => {
            if (!image.naturalWidth) return;

            const maxSize = canvas.width * 0.22;

            const scale = Math.min(
                maxSize / image.naturalWidth,
                maxSize / image.naturalHeight,
                1
            );

            const width = image.naturalWidth * scale;
            const height = image.naturalHeight * scale;

            const edit = getCurrentEdit();

            edit.stickers.push({
                type: "image",
                src: src,
                x: canvas.width / 2,
                y: canvas.height / 2,
                width: width,
                height: height,
                rotation: 0
            });

            selectedSticker = edit.stickers.length - 1;

            saveCurrentFrameEdits();
            updateStickerControls();
            drawCanvas();
        };

        if (image.complete && image.naturalWidth) {
            finishAdding();
        } else {
            image.addEventListener("load", finishAdding, { once: true });
        }
    }

    // =====================================
    // BACKGROUND REMOVAL
    // =====================================

    function updateStickerControls() {
        if (!removeBackgroundButton) return;

        const selected = selectedSticker !== null
            ? getCurrentEdit().stickers[selectedSticker]
            : null;

        removeBackgroundButton.disabled =
            !selected || selected.type !== "image";
    }

    if (removeBackgroundButton) {
        removeBackgroundButton.addEventListener("click", () => {
            if (selectedSticker === null) return;

            const sticker = getCurrentEdit().stickers[selectedSticker];

            if (!sticker || sticker.type !== "image") {
                alert("Select an uploaded image sticker first.");
                return;
            }

            const image = new Image();

            image.onload = () => {
                const tempCanvas = document.createElement("canvas");

                tempCanvas.width = image.width;
                tempCanvas.height = image.height;

                const tempContext = tempCanvas.getContext("2d", {
                    willReadFrequently: true
                });

                tempContext.drawImage(image, 0, 0);

                const imageData = tempContext.getImageData(
                    0,
                    0,
                    tempCanvas.width,
                    tempCanvas.height
                );

                const pixels = imageData.data;

                for (let i = 0; i < pixels.length; i += 4) {
                    const r = pixels[i];
                    const g = pixels[i + 1];
                    const b = pixels[i + 2];

                    if (r > 225 && g > 225 && b > 225) {
                        pixels[i + 3] = 0;
                    }
                }

                tempContext.putImageData(imageData, 0, 0);

                const newSource = tempCanvas.toDataURL("image/png");

                sticker.src = newSource;
                stickerImageCache.delete(newSource);

                saveCurrentFrameEdits();
                drawCanvas();
            };

            image.onerror = () => {
                alert("Unable to remove the sticker background.");
            };

            image.src = sticker.src;
        });
    }

    // =====================================
    // NAVIGATION
    // =====================================

    function updateNavigation() {
        const total = frames.length;

        if (currentPageLabel) {
            currentPageLabel.textContent =
                `FRAME ${String(currentFrame + 1).padStart(2, "0")}`;
        }

        if (currentFrameNumber) {
            currentFrameNumber.textContent =
                `♡ FRAME ${String(currentFrame + 1).padStart(2, "0")} ♡`;
        }

        if (pageIndicator) {
            pageIndicator.textContent =
                total > 0 ? `${currentFrame + 1} / ${total}` : "0 / 0";
        }

        if (prevButton) {
            prevButton.disabled = currentFrame === 0 || total === 0;
        }

        if (nextButton) {
            nextButton.disabled =
                currentFrame >= total - 1 || total === 0;
        }
    }

    if (prevButton) {
        prevButton.addEventListener("click", () => {
            if (currentFrame > 0) {
                loadFrame(currentFrame - 1);
            }
        });
    }

    if (nextButton) {
        nextButton.addEventListener("click", () => {
            if (currentFrame < frames.length - 1) {
                loadFrame(currentFrame + 1);
            }
        });
    }

    // =====================================
    // FILMSTRIP
    // =====================================

    function renderFilmstrip() {
        if (!filmstrip) return;

        filmstrip.innerHTML = "";

        frames.forEach((frame, index) => {
            const item = document.createElement("button");

            item.type = "button";
            item.className = "frame-thumbnail";

            if (index === currentFrame) {
                item.classList.add("active");
            }

            const image = document.createElement("img");

            image.src = frame;
            image.alt = `Frame ${index + 1}`;

            const label = document.createElement("span");

            label.textContent =
                `FRAME ${String(index + 1).padStart(2, "0")}`;

            item.appendChild(image);
            item.appendChild(label);

            item.addEventListener("click", () => {
                loadFrame(index);
            });

            filmstrip.appendChild(item);
        });
    }

    // =====================================
    // CLEAR CURRENT FRAME
    // =====================================

    if (clearButton) {
        clearButton.addEventListener("click", () => {
            const confirmClear = confirm(
                "Clear all decorations on this frame? This cannot be undone."
            );

            if (!confirmClear) return;

            const edit = getCurrentEdit();

            edit.strokes = [];
            edit.stickers = [];

            selectedSticker = null;

            saveCurrentFrameEdits();
            updateStickerControls();
            drawCanvas();
        });
    }

    // =====================================
    // SAVE BEFORE LEAVING
    // =====================================

    window.addEventListener("beforeunload", saveCurrentFrameEdits);
    window.addEventListener("pagehide", saveCurrentFrameEdits);

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            saveCurrentFrameEdits();
        }
    });

    // =====================================
    // INITIALIZE
    // =====================================

    loadCustomStickers();
    updateStickerControls();

    await loadEditingFrames();
});