document.addEventListener("DOMContentLoaded", async () => {

    // =====================================
    // HTML ELEMENTS
    // =====================================

    const cameraVideo = document.getElementById("cameraVideo");
    const startCameraButton = document.getElementById("startCamera");
    const cameraStatus = document.getElementById("cameraStatus");

    const flashButton = document.getElementById("flashButton");
    const flashOverlay = document.getElementById("flashOverlay");

    const countdownDisplay = document.getElementById("countdown");

    const captureButton = document.getElementById("captureButton");
    const retakeButton = document.getElementById("retakeButton");
    const goEditButton = document.getElementById("goEditButton");

    const videoCount = document.getElementById("videoCount");
    const miniStrip = document.getElementById("miniStrip");
    const photoStrip = document.getElementById("photoStrip");

    const videoModal = document.getElementById("videoModal");
    const modalVideo = document.getElementById("modalVideo");
    const closeVideoModal = document.getElementById("closeVideoModal");


    // =====================================
    // SETTINGS
    // =====================================

    const DB_NAME = "WattDaFlipDB";
    const STORE_NAME = "sessions";

    const SELECTED_SESSION_KEY = "wattDaFlipSelectedSessionId";

    let cameraStream = null;
    let cameraIsOn = false;

    let flashEnabled = false;

    let selectedVideoLength = 5;
    let selectedCountdown = 3;
    let selectedFilter = "none";

    let mediaRecorder = null;
    let recordedChunks = [];

    let sessionRecords = [];
    let selectedSessionId = null;

    let videoObjectURLs = [];
    let modalVideoURL = null;

    let isRecording = false;
    let countdownInterval = null;
    let recordingInterval = null;

    const cameraFilter = {
        none: "none",
        soft: "brightness(1.08) contrast(0.92) saturate(1.1)",
        warm: "sepia(0.3) contrast(0.95) saturate(0.85)",
        mono: "grayscale(1)",
        berry: "saturate(1.5) hue-rotate(-15deg) contrast(1.05)"
    };


    // =====================================
    // DATABASE
    // =====================================

    function openSessionDB() {
        return new Promise((resolve, reject) => {

            const request = indexedDB.open(DB_NAME);

            request.onsuccess = () => {
                const db = request.result;

                if (db.objectStoreNames.contains(STORE_NAME)) {
                    resolve(db);
                    return;
                }

                const newVersion = db.version + 1;

                db.close();

                const upgradeRequest = indexedDB.open(
                    DB_NAME,
                    newVersion
                );

                upgradeRequest.onupgradeneeded = event => {
                    const upgradedDB = event.target.result;

                    if (!upgradedDB.objectStoreNames.contains(STORE_NAME)) {
                        upgradedDB.createObjectStore(STORE_NAME, {
                            keyPath: "id",
                            autoIncrement: true
                        });
                    }
                };

                upgradeRequest.onsuccess = () => {
                    resolve(upgradeRequest.result);
                };

                upgradeRequest.onerror = () => {
                    reject(upgradeRequest.error);
                };

                upgradeRequest.onblocked = () => {
                    console.error(
                        "Database upgrade blocked. Close other WattDaFlip tabs."
                    );
                };
            };

            request.onerror = () => {
                reject(request.error);
            };

            request.onblocked = () => {
                console.error("Database opening is blocked.");
            };
        });
    }


    // =====================================
    // SAVE A RECORDING
    // =====================================

    async function saveSessionRecord(videoBlob, frames) {

        const db = await openSessionDB();

        return new Promise((resolve, reject) => {

            const transaction = db.transaction(
                STORE_NAME,
                "readwrite"
            );

            const store = transaction.objectStore(STORE_NAME);

            const request = store.add({
                video: videoBlob,
                frames: frames,
                createdAt: Date.now()
            });

            let newSessionId = null;

            request.onsuccess = () => {
                newSessionId = request.result;
            };

            transaction.oncomplete = () => {
                db.close();
                resolve(newSessionId);
            };

            transaction.onerror = () => {
                db.close();
                reject(transaction.error);
            };

            transaction.onabort = () => {
                db.close();
                reject(transaction.error);
            };
        });
    }


    // =====================================
    // GET ALL RECORDINGS
    // =====================================

    async function getSessionRecords() {

        const db = await openSessionDB();

        return new Promise((resolve, reject) => {

            const transaction = db.transaction(
                STORE_NAME,
                "readonly"
            );

            const request = transaction
                .objectStore(STORE_NAME)
                .getAll();

            request.onsuccess = () => {

                const records = request.result || [];

                db.close();

                resolve(records);
            };

            request.onerror = () => {
                db.close();
                reject(request.error);
            };
        });
    }


    // =====================================
    // GET ONE RECORDING
    // =====================================

    async function getSessionRecord(sessionId) {

        const db = await openSessionDB();

        return new Promise((resolve, reject) => {

            const transaction = db.transaction(
                STORE_NAME,
                "readonly"
            );

            const request = transaction
                .objectStore(STORE_NAME)
                .get(Number(sessionId));

            request.onsuccess = () => {
                const record = request.result || null;

                db.close();

                resolve(record);
            };

            request.onerror = () => {
                db.close();
                reject(request.error);
            };
        });
    }


    // =====================================
    // DELETE ALL SAVED RECORDING SESSIONS
    // =====================================

    async function clearSessionDB() {

        const db = await openSessionDB();

        return new Promise((resolve, reject) => {

            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.close();
                resolve();
                return;
            }

            const transaction = db.transaction(
                STORE_NAME,
                "readwrite"
            );

            transaction.objectStore(STORE_NAME).clear();

            transaction.oncomplete = () => {
                db.close();
                resolve();
            };

            transaction.onerror = () => {
                db.close();
                reject(transaction.error);
            };

            transaction.onabort = () => {
                db.close();
                reject(transaction.error);
            };
        });
    }


    // =====================================
    // RESTORE SAVED RECORDINGS
    // =====================================

    async function restoreCameraSession() {

        if (!miniStrip) return;

        try {

            sessionRecords = await getSessionRecords();

            displayVideos();

            // Do not automatically load all frames.
            // Your Sequences stays empty until a video is selected.

            clearSelectedSessionDisplay();

            console.log(
                "Previous recordings restored:",
                sessionRecords.length
            );

        } catch (error) {

            console.error(
                "Unable to restore camera session:",
                error
            );
        }
    }


    // =====================================
    // CLEAR SELECTED SESSION DISPLAY
    // =====================================

    function clearSelectedSessionDisplay() {

        selectedSessionId = null;

        sessionStorage.removeItem(SELECTED_SESSION_KEY);

        if (photoStrip) {
            photoStrip.innerHTML = `
                <div class="strip-placeholder">
                    Select a video to view your sequences ♡
                </div>
            `;
        }

        if (goEditButton) {
            goEditButton.disabled = true;
        }

        document.querySelectorAll(".session-video").forEach(item => {
            item.classList.remove("selected");
        });
    }


    // =====================================
    // SELECT A RECORDING
    // =====================================

    async function selectSession(sessionId) {

        try {

            const record = await getSessionRecord(sessionId);

            if (!record) {
                alert("Unable to find this recording.");
                return;
            }

            selectedSessionId = record.id;

            // Save the selected session ID for editing.js and export.js.
            sessionStorage.setItem(
                SELECTED_SESSION_KEY,
                String(record.id)
            );

            // Load ONLY the selected recording's frames.
            displayFrames(record.frames || []);

            // Update selected video appearance.
            document.querySelectorAll(".session-video").forEach(item => {

                item.classList.toggle(
                    "selected",
                    Number(item.dataset.sessionId) === Number(record.id)
                );

            });

            if (goEditButton) {
                goEditButton.disabled =
                    !Array.isArray(record.frames) ||
                    record.frames.length === 0;
            }

            console.log(
                "Selected session:",
                record.id,
                "Frames:",
                record.frames?.length || 0
            );

        } catch (error) {

            console.error("Session Selection Error:", error);

            alert("Unable to load the selected recording.");
        }
    }


    // =====================================
    // DISPLAY ALL SAVED VIDEOS
    // =====================================

    function displayVideos() {

        if (!miniStrip) return;

        if (videoCount) {
            videoCount.textContent = sessionRecords.length;
        }

        miniStrip.innerHTML = "";

        // Remove previous object URLs.
        videoObjectURLs.forEach(url => {
            URL.revokeObjectURL(url);
        });

        videoObjectURLs = [];

        if (sessionRecords.length === 0) {

            miniStrip.innerHTML = `
                <div class="mini-frame">
                    ▶
                </div>
            `;

            return;
        }

        sessionRecords.forEach((record, index) => {

            const videoContainer = document.createElement("div");

            videoContainer.className = "session-video";

            videoContainer.dataset.sessionId = record.id;

            // VIDEO THUMBNAIL BUTTON
            const thumbnailButton = document.createElement("button");

            thumbnailButton.className = "session-video-thumbnail";

            thumbnailButton.type = "button";

            // THUMBNAIL IMAGE
            const thumbnail = document.createElement("img");

            const frames = record.frames || [];

            if (frames.length > 0) {
                thumbnail.src = normalizeFrame(frames[0]);
            }

            thumbnail.alt = "Video " + (index + 1);

            // VIDEO LABEL
            const label = document.createElement("span");

            label.textContent = "▶ VIDEO " + (index + 1);

            thumbnailButton.appendChild(thumbnail);
            thumbnailButton.appendChild(label);

            // SINGLE CLICK: SELECT VIDEO AND DISPLAY ITS FRAMES
            thumbnailButton.addEventListener("click", async () => {
                await selectSession(record.id);
            });

            // DOUBLE CLICK: OPEN VIDEO PREVIEW
            thumbnailButton.addEventListener("dblclick", async () => {

                await selectSession(record.id);

                if (!videoModal || !modalVideo) return;

                // Release the previous modal video URL.
                if (modalVideoURL) {
                    URL.revokeObjectURL(modalVideoURL);
                    modalVideoURL = null;
                }

                modalVideoURL = URL.createObjectURL(record.video);

                modalVideo.src = modalVideoURL;

                videoModal.classList.add("active");

                modalVideo.play().catch(error => {
                    console.warn(
                        "Video preview could not autoplay:",
                        error
                    );
                });
            });

            videoContainer.appendChild(thumbnailButton);

            miniStrip.appendChild(videoContainer);
        });
    }


    // =====================================
    // NORMALIZE FRAME
    // =====================================

    function normalizeFrame(frame) {

        if (typeof frame === "string") {
            return frame;
        }

        if (frame instanceof Blob) {
            return URL.createObjectURL(frame);
        }

        if (frame && typeof frame === "object") {
            return frame.dataURL || frame.image || frame.src || null;
        }

        return null;
    }


    // =====================================
    // DISPLAY SELECTED VIDEO FRAMES
    // =====================================

    function displayFrames(frames) {

        if (!photoStrip) return;

        photoStrip.innerHTML = "";

        if (!Array.isArray(frames) || frames.length === 0) {

            photoStrip.innerHTML = `
                <div class="strip-placeholder">
                    No recorded frames found ♡
                </div>
            `;

            if (goEditButton) {
                goEditButton.disabled = true;
            }

            return;
        }

        frames.forEach((frame, index) => {

            const image = document.createElement("img");

            image.src = normalizeFrame(frame);

            image.alt = "Video Frame " + (index + 1);

            image.className = "strip-photo";

            photoStrip.appendChild(image);
        });

        if (goEditButton) {
            goEditButton.disabled = false;
        }
    }


    // =====================================
    // VIDEO MODAL
    // =====================================

    function closeVideoPopup() {

        if (!videoModal || !modalVideo) return;

        modalVideo.pause();

        modalVideo.removeAttribute("src");

        modalVideo.load();

        videoModal.classList.remove("active");

        if (modalVideoURL) {
            URL.revokeObjectURL(modalVideoURL);
            modalVideoURL = null;
        }
    }


    if (closeVideoModal) {

        closeVideoModal.addEventListener(
            "click",
            closeVideoPopup
        );
    }


    if (videoModal) {

        videoModal.addEventListener("click", event => {

            if (event.target === videoModal) {
                closeVideoPopup();
            }

        });
    }


    document.addEventListener("keydown", event => {

        if (
            event.key === "Escape" &&
            videoModal &&
            videoModal.classList.contains("active")
        ) {
            closeVideoPopup();
        }

    });


    // =====================================
    // CAMERA
    // =====================================

    async function startCamera() {

        try {

            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error(
                    "Camera access is not supported in this browser or page context."
                );
            }

            cameraStream = await navigator.mediaDevices.getUserMedia({

                video: {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    facingMode: "user"
                },

                audio: false
            });

            cameraVideo.srcObject = cameraStream;

            await cameraVideo.play();

            cameraIsOn = true;

            if (cameraStatus) {
                cameraStatus.textContent = "CAMERA ON";
            }

            if (startCameraButton) {
                startCameraButton.textContent = "STOP CAMERA";
            }

            if (captureButton) {
                captureButton.disabled = false;
            }

        } catch (error) {

            console.error("Camera Error:", error);

            if (cameraStatus) {
                cameraStatus.textContent = "CAMERA ERROR";
            }

            alert(
                "Unable to access your camera.\n\n" +
                error.message +
                "\n\nPlease check your camera permissions."
            );
        }
    }


    // =====================================
    // STOP CAMERA
    // =====================================

    function stopCamera() {

        if (cameraStream) {

            cameraStream.getTracks().forEach(track => {
                track.stop();
            });

            cameraStream = null;
        }

        if (cameraVideo) {
            cameraVideo.srcObject = null;
        }

        cameraIsOn = false;

        if (cameraStatus) {
            cameraStatus.textContent = "CAMERA OFF";
        }

        if (startCameraButton) {
            startCameraButton.textContent = "START CAMERA";
        }

        if (captureButton) {
            captureButton.disabled = true;
        }
    }


    if (startCameraButton) {

        startCameraButton.addEventListener("click", () => {

            if (cameraIsOn) {
                stopCamera();
            } else {
                startCamera();
            }

        });
    }


    // =====================================
    // FLASH
    // =====================================

    if (flashButton) {

        flashButton.addEventListener("click", () => {

            flashEnabled = !flashEnabled;

            flashButton.textContent = flashEnabled
                ? "FLASH: ON"
                : "FLASH: OFF";

        });
    }


    function cameraFlash() {

        if (!flashEnabled || !flashOverlay) return;

        flashOverlay.style.transition = "none";

        flashOverlay.style.opacity = "1";

        flashOverlay.style.backgroundColor = "white";

        setTimeout(() => {

            flashOverlay.style.transition = "opacity 0.4s";

            flashOverlay.style.opacity = "0";

        }, 150);
    }


    // =====================================
    // RECORDING LENGTH OPTIONS
    // =====================================

    document.querySelectorAll(".timer-choice").forEach(button => {

        button.addEventListener("click", () => {

            document.querySelectorAll(".timer-choice").forEach(btn => {
                btn.classList.remove("active");
            });

            button.classList.add("active");

            selectedVideoLength = Number(button.dataset.time);

            console.log("Video Length:", selectedVideoLength);
        });

    });


    // =====================================
    // COUNTDOWN OPTIONS
    // =====================================

    document.querySelectorAll(".countdown-choice").forEach(button => {

        button.addEventListener("click", () => {

            document.querySelectorAll(".countdown-choice").forEach(btn => {
                btn.classList.remove("active");
            });

            button.classList.add("active");

            selectedCountdown = Number(button.dataset.countdown);

            console.log("Countdown:", selectedCountdown);
        });

    });


    // =====================================
    // FILTER OPTIONS
    // =====================================

    document.querySelectorAll(".filter-choice").forEach(button => {

        button.addEventListener("click", () => {

            document.querySelectorAll(".filter-choice").forEach(btn => {
                btn.classList.remove("active");
            });

            button.classList.add("active");

            selectedFilter = button.dataset.filter;

            if (cameraVideo) {
                cameraVideo.style.filter =
                    cameraFilter[selectedFilter] || "none";
            }

            console.log("Selected Filter:", selectedFilter);
        });

    });


    // =====================================
    // COUNTDOWN
    // =====================================

    function runCountdown() {

        return new Promise(resolve => {

            let remaining = selectedCountdown;

            if (countdownDisplay) {
                countdownDisplay.textContent = remaining;
            }

            countdownInterval = setInterval(() => {

                remaining--;

                if (remaining > 0) {

                    if (countdownDisplay) {
                        countdownDisplay.textContent = remaining;
                    }

                } else {

                    clearInterval(countdownInterval);

                    countdownInterval = null;

                    if (countdownDisplay) {
                        countdownDisplay.textContent = "SMILE!";
                    }

                    setTimeout(() => {

                        if (countdownDisplay) {
                            countdownDisplay.textContent = "";
                        }

                        resolve();

                    }, 500);
                }

            }, 1000);
        });
    }


    // =====================================
    // EXTRACT VIDEO FRAMES
    // =====================================

    async function extractedVideoFrames(videoBlob, expectedDuration) {

        const video = document.createElement("video");

        const videoURL = URL.createObjectURL(videoBlob);

        video.muted = true;

        video.playsInline = true;

        video.preload = "auto";

        video.src = videoURL;

        try {

            // WAIT FOR VIDEO DATA
            await new Promise((resolve, reject) => {

                video.onloadeddata = resolve;

                video.onerror = () => {
                    reject(
                        new Error("Video decoding failed.")
                    );
                };

                video.load();
            });


            // GET VIDEO DURATION
            let duration = video.duration;

            if (!Number.isFinite(duration) || duration <= 0) {
                duration = expectedDuration;
            }

            if (!duration || duration <= 0) {
                throw new Error("Unable to determine video duration.");
            }

            if (video.videoWidth === 0 || video.videoHeight === 0) {
                throw new Error("Video dimensions are invalid.");
            }


            // CREATE CANVAS
            const canvas = document.createElement("canvas");

            const context = canvas.getContext("2d");

            if (!context) {
                throw new Error("Unable to create canvas context.");
            }


            // REDUCE FRAME SIZE TO SAVE STORAGE AND MEMORY
            const scale = Math.min(
                1,
                640 / video.videoWidth
            );

            canvas.width = Math.round(video.videoWidth * scale);

            canvas.height = Math.round(video.videoHeight * scale);


            const frames = [];


            // EXTRACT ONE FRAME EVERY 0.25 SECONDS
            for (
                let timestamp = 0;
                timestamp < duration;
                timestamp += 0.25
            ) {

                if (timestamp > 0) {

                    await new Promise((resolve, reject) => {

                        video.onseeked = resolve;

                        video.onerror = () => {
                            reject(
                                new Error(
                                    "Unable to seek to " +
                                    timestamp +
                                    " seconds."
                                )
                            );
                        };

                        video.currentTime = Math.min(
                            timestamp,
                            Math.max(0, duration - 0.01)
                        );
                    });
                }


                // APPLY SELECTED FILTER TO EXTRACTED FRAME
                context.filter = cameraFilter[selectedFilter] || "none";

                context.drawImage(
                    video,
                    0,
                    0,
                    canvas.width,
                    canvas.height
                );

                context.filter = "none";


                // SAVE FRAME AS JPEG
                frames.push(
                    canvas.toDataURL("image/jpeg", 0.85)
                );
            }


            if (frames.length === 0) {
                throw new Error("No frames were extracted.");
            }

            console.log("Video Duration:", duration);

            console.log("Extracted Frames:", frames.length);

            return frames;

        } catch (error) {

            console.error("Frame Extraction Error:", error);

            throw error;

        } finally {

            video.pause();

            video.removeAttribute("src");

            video.load();

            URL.revokeObjectURL(videoURL);
        }
    }


    // =====================================
    // RECORD VIDEO
    // =====================================

    async function recordVideo() {

        if (!cameraIsOn || !cameraStream) {

            alert("Please start your camera first.");

            return;
        }

        if (!window.MediaRecorder) {

            alert("Your browser does not support video recording!");

            return;
        }

        if (isRecording) return;

        isRecording = true;

        recordedChunks = [];

        if (captureButton) {
            captureButton.disabled = true;
        }

        if (startCameraButton) {
            startCameraButton.disabled = true;
        }

        if (cameraStatus) {
            cameraStatus.textContent = "GET READY . . .";
        }

        try {

            await runCountdown();

            if (!cameraIsOn || !cameraStream) {

                isRecording = false;

                if (cameraStatus) {
                    cameraStatus.textContent = "CAMERA OFF";
                }

                return;
            }


            // FIND SUPPORTED VIDEO FORMAT
            const mimeTypes = [
                "video/webm;codecs=vp9",
                "video/webm;codecs=vp8",
                "video/webm"
            ];

            const supportedType = mimeTypes.find(type => {
                return MediaRecorder.isTypeSupported(type);
            });

            const options = supportedType
                ? { mimeType: supportedType }
                : {};


            // CREATE RECORDER
            mediaRecorder = new MediaRecorder(
                cameraStream,
                options
            );


            mediaRecorder.ondataavailable = event => {

                if (event.data && event.data.size > 0) {
                    recordedChunks.push(event.data);
                }
            };


            mediaRecorder.onerror = event => {

                console.error("MediaRecorder Error:", event.error);
            };


            // WHEN RECORDING FINISHES
            mediaRecorder.onstop = async () => {

                if (cameraStatus) {
                    cameraStatus.textContent = "PROCESSING FRAMES . . .";
                }

                try {

                    const videoBlob = new Blob(
                        recordedChunks,
                        {
                            type: mediaRecorder.mimeType || "video/webm"
                        }
                    );


                    // EXTRACT FRAMES
                    const newFrames = await extractedVideoFrames(
                        videoBlob,
                        selectedVideoLength
                    );


                    // SAVE VIDEO AND FRAMES AS A SEPARATE SESSION
                    const newSessionId = await saveSessionRecord(
                        videoBlob,
                        newFrames
                    );


                    // RESTORE ALL SESSION RECORDS
                    sessionRecords = await getSessionRecords();

                    // UPDATE YOUR SESSION
                    displayVideos();


                    // AUTOMATICALLY SELECT THE NEW RECORDING
                    await selectSession(newSessionId);


                    if (cameraStatus) {
                        cameraStatus.textContent = "CAMERA ON";
                    }

                    console.log(
                        "Recording saved. Session ID:",
                        newSessionId
                    );

                } catch (error) {

                    console.error("Recording Save Error:", error);

                    alert(
                        "Unable to save your recording.\n\n" +
                        error.message
                    );

                    if (cameraStatus) {
                        cameraStatus.textContent = "CAMERA ON";
                    }

                } finally {

                    isRecording = false;

                    if (captureButton) {
                        captureButton.disabled = false;
                    }

                    if (startCameraButton) {
                        startCameraButton.disabled = false;
                    }

                    if (countdownDisplay) {
                        countdownDisplay.textContent = "";
                    }
                }
            };


            // START RECORDING
            mediaRecorder.start();

            if (cameraStatus) {
                cameraStatus.textContent = "RECORDING . . .";
            }

            console.log("Recording Started!");


            let recordingTime = selectedVideoLength;

            if (countdownDisplay) {
                countdownDisplay.textContent = recordingTime;
            }


            recordingInterval = setInterval(() => {

                recordingTime--;

                if (recordingTime > 0) {

                    if (countdownDisplay) {
                        countdownDisplay.textContent = recordingTime;
                    }

                } else {

                    clearInterval(recordingInterval);

                    recordingInterval = null;

                    if (countdownDisplay) {
                        countdownDisplay.textContent = "";
                    }
                }

            }, 1000);


            // OPTIONAL FLASH DURING RECORDING
            const flashTimes = Math.max(
                1,
                Math.floor(selectedVideoLength / 2)
            );

            let flashesDone = 0;

            const flashInterval = setInterval(() => {

                if (
                    !mediaRecorder ||
                    mediaRecorder.state !== "recording" ||
                    flashesDone >= flashTimes
                ) {

                    clearInterval(flashInterval);

                    return;
                }

                cameraFlash();

                flashesDone++;

            }, 2000);


            // STOP RECORDING AFTER SELECTED DURATION
            setTimeout(() => {

                if (recordingInterval) {

                    clearInterval(recordingInterval);

                    recordingInterval = null;
                }

                if (mediaRecorder && mediaRecorder.state === "recording") {

                    mediaRecorder.stop();

                    console.log("Recording Finished!");
                }

            }, selectedVideoLength * 1000);


        } catch (error) {

            console.error("Recording Error:", error);

            alert(
                "Unable to start video recording.\n\n" +
                error.message
            );

            isRecording = false;

            if (captureButton) {
                captureButton.disabled = false;
            }

            if (startCameraButton) {
                startCameraButton.disabled = false;
            }

            if (cameraStatus) {
                cameraStatus.textContent = "CAMERA ON";
            }

            if (countdownDisplay) {
                countdownDisplay.textContent = "";
            }

            if (countdownInterval) {
                clearInterval(countdownInterval);
                countdownInterval = null;
            }
        }
    }


    if (captureButton) {

        captureButton.addEventListener(
            "click",
            recordVideo
        );
    }


    // =====================================
    // RETAKE / CLEAR ALL SAVED SESSIONS
    // =====================================

    if (retakeButton) {

        retakeButton.addEventListener("click", async () => {

            if (isRecording) {
                alert("Please wait for the recording to finish.");
                return;
            }

            const confirmRetake = confirm(
                "Retake Session will permanently delete ALL saved videos " +
                "and their extracted frames. This cannot be undone.\n\n" +
                "Do you want to continue?"
            );

            if (!confirmRetake) return;

            try {

                closeVideoPopup();

                // Delete every saved recording and its extracted frames.
                await clearSessionDB();

                sessionRecords = [];

                // Reset the selected session and its saved ID.
                clearSelectedSessionDisplay();

                // Clear both Your Session and Your Sequences.
                displayVideos();
                displayFrames([]);

                console.log(
                    "All saved recording sessions and extracted frames deleted."
                );

            } catch (error) {

                console.error("Unable to clear saved sessions:", error);

                alert(
                    "Unable to delete your saved sessions.\n\n" +
                    error.message
                );
            }
        });
    }


    // =====================================
    // CONTINUE TO EDIT
    // =====================================

    if (goEditButton) {

        goEditButton.addEventListener("click", async () => {

            if (!selectedSessionId) {

                alert("Please select a video first.");

                return;
            }

            const selectedRecord = await getSessionRecord(
                selectedSessionId
            );

            if (
                !selectedRecord ||
                !Array.isArray(selectedRecord.frames) ||
                selectedRecord.frames.length === 0
            ) {

                alert("The selected video has no recorded frames.");

                return;
            }


            // SAVE SELECTED SESSION ID
            sessionStorage.setItem(
                SELECTED_SESSION_KEY,
                String(selectedRecord.id)
            );


            // OPEN EDITING PAGE
            window.location.href = "editing.html";
        });
    }


    // =====================================
    // PAGE CLEANUP
    // =====================================

    window.addEventListener("beforeunload", () => {

        videoObjectURLs.forEach(url => {
            URL.revokeObjectURL(url);
        });

        if (modalVideoURL) {
            URL.revokeObjectURL(modalVideoURL);
            modalVideoURL = null;
        }

    });


    // =====================================
    // INITIALIZE CAMERA PAGE
    // =====================================

    if (miniStrip) {

        await restoreCameraSession();
    }

    if (captureButton) {
        captureButton.disabled = true;
    }

});