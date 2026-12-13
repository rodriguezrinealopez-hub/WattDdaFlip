
document.addEventListener("DOMContentLoaded", async () => {
    const exportStrip = document.getElementById("exportStrip");
    const printButton = document.getElementById("printButton");
    const videoButton = document.getElementById("videoButton");
    const gifButton = document.getElementById("gifButton");

    const DB_NAME = "WattDaFlipDB";
    const STORE_NAME = "sessions";
    const EDIT_STORAGE_KEY = "wattDaFlipEdits";
    const SELECTED_SESSION_KEY = "wattDaFlipSelectedSessionId";

    const FFMPEG_MODULE_PATH = "./libs/ffmpeg/ffmpeg/index.js";
    const FFMPEG_CORE_PATH = "./libs/ffmpeg/core/ffmpeg-core.js";
    const FFMPEG_WASM_PATH = "./libs/ffmpeg/core/ffmpeg-core.wasm";

    let photos = [];
    let ffmpeg = null;
    let ffmpegLoading = null;

    let selectedSessionId = sessionStorage.getItem(
        SELECTED_SESSION_KEY
    );

    // =====================================
    // DATABASE
    // =====================================

    function openSessionDB() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function normalizeFrame(frame) {
        if (typeof frame === "string") return frame;

        if (frame instanceof Blob) {
            return URL.createObjectURL(frame);
        }

        if (frame && typeof frame === "object") {
            return frame.dataURL || frame.image || frame.src || null;
        }

        return null;
    }

    async function getSelectedSession() {
        if (!selectedSessionId) {
            throw new Error(
                "No selected session was found. Please return to Camera and select a recording."
            );
        }

        const db = await openSessionDB();

        return new Promise((resolve, reject) => {
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.close();
                reject(new Error("The sessions database was not found."));
                return;
            }

            const transaction = db.transaction(STORE_NAME, "readonly");

            const request = transaction.objectStore(STORE_NAME).get(
                Number(selectedSessionId)
            );

            request.onsuccess = () => {
                const record = request.result;
                db.close();

                if (!record || !Array.isArray(record.frames)) {
                    reject(
                        new Error("The selected session has no saved frames.")
                    );
                    return;
                }

                resolve(record);
            };

            request.onerror = () => {
                db.close();
                reject(request.error);
            };
        });
    }

    // =====================================
    // LOAD SAVED EDITS
    // =====================================

    function getSavedEdits() {
        try {
            const saved = localStorage.getItem(EDIT_STORAGE_KEY);
            if (!saved) return {};

            const edits = JSON.parse(saved);

            if (
                !edits ||
                typeof edits !== "object" ||
                Array.isArray(edits)
            ) {
                return {};
            }

            return edits;
        } catch (error) {
            console.error("Unable to load saved edits:", error);
            return {};
        }
    }

    // =====================================
    // IMAGE LOADER
    // =====================================

    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const image = new Image();

            image.onload = () => resolve(image);

            image.onerror = () => {
                reject(new Error("Failed to load an image."));
            };

            image.src = src;
        });
    }

    // =====================================
    // DRAW PEN STROKES
    // =====================================

    function drawStrokes(ctx, strokes) {
        if (!Array.isArray(strokes)) return;

        strokes.forEach(stroke => {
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
    }

    // =====================================
    // DRAW STICKERS
    // =====================================

    async function drawStickers(ctx, stickers) {
        if (!Array.isArray(stickers)) return;

        for (const sticker of stickers) {
            ctx.save();

            ctx.translate(
                Number(sticker.x) || 0,
                Number(sticker.y) || 0
            );

            ctx.rotate(Number(sticker.rotation) || 0);

            if (sticker.type === "text") {
                ctx.font = `${sticker.size || 48}px Arial`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillStyle = sticker.color || "#000000";

                ctx.fillText(
                    sticker.content || "",
                    0,
                    0
                );
            }

            else if (sticker.type === "image" && sticker.src) {
                try {
                    const stickerImage = await loadImage(sticker.src);

                    ctx.drawImage(
                        stickerImage,
                        -(sticker.width || 100) / 2,
                        -(sticker.height || 100) / 2,
                        sticker.width || 100,
                        sticker.height || 100
                    );
                } catch (error) {
                    console.error(
                        "Unable to export sticker:",
                        error
                    );
                }
            }

            ctx.restore();
        }
    }

    // =====================================
    // CREATE EDITED PHOTO
    // =====================================

    async function createEditedPhoto(frame, edit) {
        const source = normalizeFrame(frame);

        if (!source) {
            throw new Error("A saved photo has an invalid image source.");
        }

        const originalImage = await loadImage(source);
        const canvas = document.createElement("canvas");

        canvas.width = originalImage.naturalWidth;
        canvas.height = originalImage.naturalHeight;

        const ctx = canvas.getContext("2d");

        if (!ctx) {
            throw new Error("Unable to create the photo canvas.");
        }

        ctx.drawImage(
            originalImage,
            0,
            0,
            canvas.width,
            canvas.height
        );

        if (edit) {
            drawStrokes(ctx, edit.strokes);
            await drawStickers(ctx, edit.stickers);
        }

        return canvas.toDataURL("image/png");
    }

    // =====================================
    // PREPARE SELECTED SESSION PHOTOS
    // =====================================

    async function getEditedPhotos() {
        const record = await getSelectedSession();

        const allEdits = getSavedEdits();
        const sessionEdits = allEdits[String(record.id)] || {};

        const editedPhotos = [];

        for (let index = 0; index < record.frames.length; index++) {
            const frame = record.frames[index];

            if (!normalizeFrame(frame)) {
                console.warn("Skipping invalid frame:", index);
                continue;
            }

            const edit = sessionEdits[String(index)] || {
                strokes: [],
                stickers: []
            };

            const editedPhoto = await createEditedPhoto(
                frame,
                edit
            );

            editedPhotos.push(editedPhoto);
        }

        return editedPhotos;
    }

    // =====================================
    // DISPLAY PHOTOS
    // =====================================

    async function displayPhotos() {
        if (!exportStrip) return;

        exportStrip.innerHTML = "";

        try {
            photos = await getEditedPhotos();

            if (photos.length === 0) {
                exportStrip.innerHTML = `
                    <div class="export-empty">
                        Your photo strip will appear here ♡
                        <br><br>
                        No photos found. Please capture some photos first!
                    </div>
                `;
                return;
            }

            photos.forEach((photo, index) => {
                const img = document.createElement("img");

                img.src = photo;
                img.alt = `Edited Photo ${index + 1}`;
                img.classList.add("export-photo");

                exportStrip.appendChild(img);
            });

        } catch (error) {
            console.error("Export Loading Error:", error);

            exportStrip.innerHTML = `
                <div class="export-empty">
                    Unable to load your edited photos.
                    <br><br>
                    ${error.message}
                    <br><br>
                    Please return to Camera or Editing and check your selected session.
                </div>
            `;
        }
    }

    await displayPhotos();

    // =====================================
    // PRINT / SAVE AS PDF
    // A4 LANDSCAPE FLIPBOOK
    // UNCHANGED
    // =====================================

    if (printButton) {
        printButton.addEventListener("click", () => {
            if (photos.length === 0) {
                alert("Please capture some photos before printing! ♡");
                return;
            }

            const printWindow = window.open("", "_blank");

            if (!printWindow) {
                alert("Please allow pop-ups to print your photo strip.");
                return;
            }

            const images = photos.map((photo, index) => `
                <div class="flipbook-page">
                    <img src="${photo}" alt="Photo ${index + 1}">
                    <span>${String(index + 1).padStart(2, "0")}</span>
                </div>
            `).join("");

            printWindow.document.write(`
                <!DOCTYPE html>
                <html>
                <head>
                    <title>WattDaFlip - Flipbook</title>

                    <style>
                        @page {
                            size: A4 landscape;
                            margin: 10mm;
                        }

                        * {
                            box-sizing: border-box;
                        }

                        body {
                            margin: 0;
                            padding: 20px;
                            font-family: Arial, sans-serif;
                            background: #fffaf5;
                            color: #4B3029;
                            text-align: center;
                        }

                        h1 {
                            font-size: 26px;
                            margin-bottom: 5px;
                        }

                        .subtitle {
                            font-size: 11px;
                            letter-spacing: 3px;
                            margin-bottom: 25px;
                        }

                        .flipbook {
                            display: grid;
                            grid-template-columns: repeat(4, 1fr);
                            gap: 15px;
                            width: 100%;
                            margin: auto;
                        }

                        .flipbook-page {
                            background: #ffffff;
                            padding: 10px;
                            border: 1px solid #e8cfc4;
                            border-radius: 4px;
                            display: flex;
                            flex-direction: column;
                            justify-content: center;
                            align-items: center;
                            break-inside: avoid;
                        }

                        .flipbook-page img {
                            width: 100%;
                            height: 125px;
                            object-fit: contain;
                            display: block;
                        }

                        .flipbook-page span {
                            margin-top: 8px;
                            font-size: 10px;
                            letter-spacing: 2px;
                            color: #967367;
                        }

                        .footer {
                            margin-top: 20px;
                            font-size: 11px;
                            letter-spacing: 2px;
                        }

                        @media print {
                            body {
                                padding: 0;
                                background: white;
                            }

                            .flipbook-page {
                                break-inside: avoid;
                            }
                        }
                    </style>
                </head>

                <body>
                    <h1>WattDaFlip ♡</h1>
                    <div class="subtitle">YOUR LITTLE MOMENTS, PRESERVED</div>

                    <div class="flipbook">
                        ${images}
                    </div>

                    <div class="footer">
                        MADE WITH LOVE, LACE & CHOCOLATE ♡
                    </div>
                </body>
                </html>
            `);

            printWindow.document.close();

            const printImages = Array.from(
                printWindow.document.images
            );

            Promise.all(
                printImages.map(img => {
                    if (img.complete) {
                        return Promise.resolve();
                    }

                    return new Promise(resolve => {
                        img.onload = resolve;
                        img.onerror = resolve;
                    });
                })
            ).then(() => {
                printWindow.focus();
                printWindow.print();
            });
        });
    }

    // =====================================
    // DOWNLOAD FILE
    // =====================================

    function downloadFile(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = filename;

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    // =====================================
    // CREATE WEBM SLIDESHOW
    // NO FFMPEG CONVERSION
    // UNCHANGED
    // =====================================

    async function createVideoBlob() {
        if (typeof MediaRecorder === "undefined") {
            throw new Error("MediaRecorder is not supported.");
        }

        if (
            typeof HTMLCanvasElement.prototype.captureStream !== "function"
        ) {
            throw new Error("Canvas recording is not supported.");
        }

        if (photos.length === 0) {
            throw new Error("There are no photos to export.");
        }

        const canvas = document.createElement("canvas");

        canvas.width = 640;
        canvas.height = 800;

        const ctx = canvas.getContext("2d");

        if (!ctx) {
            throw new Error("Unable to create the video canvas.");
        }

        const images = await Promise.all(
            photos.map(photo => loadImage(photo))
        );

        const mimeType = [
            "video/webm;codecs=vp9",
            "video/webm;codecs=vp8",
            "video/webm"
        ].find(type => MediaRecorder.isTypeSupported(type));

        if (!mimeType) {
            throw new Error("WebM recording is not supported.");
        }

        const totalDuration = 5000;
        const frameDuration = totalDuration / images.length;

        function drawFrame(img) {
            const scale = Math.min(
                canvas.width / img.width,
                canvas.height / img.height
            );

            const width = img.width * scale;
            const height = img.height * scale;

            ctx.fillStyle = "#fffaf5";

            ctx.fillRect(
                0,
                0,
                canvas.width,
                canvas.height
            );

            ctx.drawImage(
                img,
                (canvas.width - width) / 2,
                (canvas.height - height) / 2,
                width,
                height
            );
        }

        drawFrame(images[0]);

        const stream = canvas.captureStream(30);

        return new Promise((resolve, reject) => {
            let recorder;

            try {
                recorder = new MediaRecorder(stream, {
                    mimeType
                });
            } catch (error) {
                stream.getTracks().forEach(track => track.stop());
                reject(error);
                return;
            }

            const chunks = [];

            recorder.ondataavailable = event => {
                if (event.data.size > 0) {
                    chunks.push(event.data);
                }
            };

            recorder.onerror = event => {
                stream.getTracks().forEach(track => track.stop());

                reject(
                    event.error || new Error("Video recording failed.")
                );
            };

            recorder.onstop = () => {
                stream.getTracks().forEach(track => track.stop());

                const blob = new Blob(chunks, {
                    type: mimeType
                });

                if (blob.size === 0) {
                    reject(new Error("The recorded video is empty."));
                    return;
                }

                resolve(blob);
            };

            recorder.start();

            const startTime = performance.now();

            function animateVideo() {
                if (recorder.state !== "recording") return;

                const elapsed = performance.now() - startTime;

                if (elapsed >= totalDuration) {
                    recorder.stop();
                    return;
                }

                const frameIndex = Math.min(
                    Math.floor(elapsed / frameDuration),
                    images.length - 1
                );

                drawFrame(images[frameIndex]);

                requestAnimationFrame(animateVideo);
            }

            requestAnimationFrame(animateVideo);
        });
    }

    // =====================================
    // SAVE VIDEO AS WEBM
    // =====================================

    if (videoButton) {
        videoButton.addEventListener("click", async () => {
            if (photos.length === 0) {
                alert("Please capture some photos before creating a video! ♡");
                return;
            }

            videoButton.disabled = true;
            videoButton.textContent = "CREATING VIDEO...";

            try {
                const webmBlob = await createVideoBlob();

                downloadFile(
                    webmBlob,
                    "wattdaflip-memories.webm"
                );

                alert("Your WebM video is ready! ♡");

            } catch (error) {
                console.error("WebM Export Error:", error);

                alert(
                    "Unable to create the WebM video.\n\n" +
                    error.message +
                    "\n\nPlease check the browser console for more details."
                );

            } finally {
                videoButton.disabled = false;
                videoButton.textContent = "SAVE VIDEO";
            }
        });
    }

    // =====================================
    // LOAD LOCAL FFMPEG
    // USED ONLY FOR GIF EXPORT
    // =====================================

    async function loadFFmpeg() {
        if (ffmpeg && ffmpeg.loaded) {
            return ffmpeg;
        }

        if (ffmpegLoading) {
            return ffmpegLoading;
        }

        ffmpegLoading = (async () => {
            try {
                const ffmpegModuleURL = new URL(
                    FFMPEG_MODULE_PATH,
                    document.baseURI
                ).href;

                const { FFmpeg } = await import(ffmpegModuleURL);

                ffmpeg = new FFmpeg();

                ffmpeg.on("log", ({ message }) => {
                    console.log("FFmpeg:", message);
                });

                const coreURL = new URL(
                    FFMPEG_CORE_PATH,
                    document.baseURI
                ).href;

                const wasmURL = new URL(
                    FFMPEG_WASM_PATH,
                    document.baseURI
                ).href;

                await ffmpeg.load({
                    coreURL,
                    wasmURL
                });

                console.log("Local FFmpeg loaded for GIF export.");

                return ffmpeg;

            } catch (error) {
                ffmpeg = null;

                console.error("GIF FFmpeg Loading Error:", error);

                throw new Error(
                    "Unable to load local FFmpeg for GIF: " + error.message
                );

            } finally {
                ffmpegLoading = null;
            }
        })();

        return ffmpegLoading;
    }

    // =====================================
    // CREATE GIF
    // UPDATED FLIPBOOK ANIMATION
    // =====================================

    async function createGifBlob() {
        if (photos.length === 0) {
            throw new Error("There are no photos to export.");
        }

        const converter = await loadFFmpeg();

        const inputFiles = [];
        const paletteFile = "wattdaflip-palette.png";
        const outputFile = "wattdaflip-memories.gif";

        // Four frames per second.
        // Each photo stays visible for approximately 250 milliseconds.
        const frameRate = "4";

        const pageWidth = "640";
        const pageHeight = "800";

        const pageFilter =
            `scale=${pageWidth}:${pageHeight}:force_original_aspect_ratio=decrease:flags=lanczos,` +
            `pad=${pageWidth}:${pageHeight}:(ow-iw)/2:(oh-ih)/2:color=0xFFFAF5`;

        try {
            // SAVE EVERY EDITED PHOTO IN ITS ORIGINAL ORDER.
            for (let index = 0; index < photos.length; index++) {
                const image = await fetch(photos[index]);

                if (!image.ok) {
                    throw new Error(
                        `Unable to read flipbook photo ${index + 1}.`
                    );
                }

                const imageBlob = await image.blob();

                const imageData = new Uint8Array(
                    await imageBlob.arrayBuffer()
                );

                const filename =
                    `wattdaflip-frame-${String(index).padStart(4, "0")}.png`;

                await converter.writeFile(filename, imageData);

                inputFiles.push(filename);
            }

            // GENERATE GIF COLOR PALETTE.
            await converter.exec([
                "-y",
                "-framerate", frameRate,
                "-i", "wattdaflip-frame-%04d.png",
                "-vf", `${pageFilter},palettegen`,
                paletteFile
            ]);

            // CREATE THE LOOPING FLIPBOOK GIF.
            await converter.exec([
                "-y",
                "-framerate", frameRate,
                "-i", "wattdaflip-frame-%04d.png",
                "-i", paletteFile,
                "-lavfi",
                `[0:v]${pageFilter}[page];[page][1:v]paletteuse=dither=bayer`,
                "-loop", "0",
                outputFile
            ]);

            const gifData = await converter.readFile(outputFile);

            if (!gifData || gifData.length === 0) {
                throw new Error("FFmpeg created an empty GIF file.");
            }

            return new Blob(
                [gifData],
                { type: "image/gif" }
            );

        } finally {
            // DELETE TEMPORARY PHOTO FILES.
            for (const filename of inputFiles) {
                try {
                    await converter.deleteFile(filename);
                } catch (error) {
                    console.warn(
                        "Unable to remove temporary frame:",
                        error
                    );
                }
            }

            // DELETE TEMPORARY GIF FILES.
            for (const filename of [paletteFile, outputFile]) {
                try {
                    await converter.deleteFile(filename);
                } catch (error) {
                    console.warn(
                        "Unable to remove temporary GIF file:",
                        error
                    );
                }
            }
        }
    }

    // =====================================
    // SAVE GIF
    // INDEPENDENT EXPORT BUTTON
    // =====================================

    if (gifButton) {
        gifButton.addEventListener("click", async () => {
            if (photos.length === 0) {
                alert("Please capture some photos before creating a GIF! ♡");
                return;
            }

            gifButton.disabled = true;
            gifButton.textContent = "CREATING GIF...";

            try {
                const gifBlob = await createGifBlob();

                downloadFile(
                    gifBlob,
                    "wattdaflip-memories.gif"
                );

                alert("Your animated GIF is ready! ♡");

            } catch (error) {
                console.error("GIF Export Error:", error);

                alert(
                    "Unable to create the GIF.\n\n" +
                    error.message +
                    "\n\nPlease check the browser console for more details."
                );

            } finally {
                gifButton.disabled = false;
                gifButton.textContent = "SAVE GIF";
            }
        });
    }
});
