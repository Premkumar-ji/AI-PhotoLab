
      let stream = null;
      let currentPhoto = null;
      let processedPhoto = null;
      let originalProcessedPhoto = null; // ← FIXED: keep original so applyCrop doesn't compound
      let apiKey = localStorage.getItem("removeBgApiKey") || "";
      let useApi = localStorage.getItem("useRemoveBgApi") === "true";

      let photoRotate = 0;
      let photoCounter =
        parseInt(localStorage.getItem("photoCounter") || "0") + 1;

      // ─── CROP STATE (fully rewritten) ────────────────────────────────────────────
      // cropRect values are in CANVAS PIXEL space (not 0-1 normalized)
      // This avoids compounding scale bugs completely.
      let cropRect = { x: 60, y: 60, w: 180, h: 180 }; // canvas px
      let cropAspectRatio = 0; // 0 = free, otherwise w/h ratio
      let cropDragMode = null; // 'move' | 'tl' | 'tr' | 'bl' | 'br' | null
      let cropDragStart = null; // {mouseX, mouseY, rect snapshot}
      let cropImg = new Image(); // the source image drawn on crop canvas
      let CROP_W = 300,
        CROP_H = 300; // canvas display size

      document.addEventListener("DOMContentLoaded", initApp);

      function initApp() {
        document.getElementById("apiKeyInput").value = apiKey;
        document.getElementById("apiMode").checked = useApi;
        updateModeLabel();

        document
          .getElementById("apiKeyInput")
          .addEventListener("input", (e) => {
            apiKey = e.target.value;
            localStorage.setItem("removeBgApiKey", apiKey);
          });
        document.getElementById("apiMode").addEventListener("change", (e) => {
          useApi = e.target.checked;
          localStorage.setItem("useRemoveBgApi", useApi);
          updateModeLabel();
        });

        document.getElementById("startCamBtn").onclick = startCamera;
        document.getElementById("captureBtn").onclick = capturePhoto;
        document.getElementById("uploadInput").onchange = uploadPhoto;
        document.getElementById("proceedBtn").onclick = () => {
          document.querySelector("#panel1").style.display = "none";
          document.querySelector("#panel2").style.display = "block";
          processPhoto();
        };
        document.getElementById("toPrint").onclick = () => {
          document.querySelector("#panel2").style.display = "none";
          document.querySelector("#panel3").style.display = "block";
          initCropCanvas();
          renderPrintPreview();
        };
      }

      function updateModeLabel() {
        const label = document.getElementById("modeLabel");
        label.textContent = useApi ? "remove.bg API" : "Local AI";
        label.style.color = useApi ? "var(--accent2)" : "var(--accent)";
      }

      async function testApiKey() {
        if (!apiKey.trim()) return toast("Enter API key first", "error");
        toast("Testing API key...", "success");
      }

      async function processPhoto() {
        setProgress(1, "Removing BG...", 10);
        try {
          if (useApi && apiKey.trim()) {
            const blob = dataURLtoBlob(currentPhoto);
            const formData = new FormData();
            formData.append("image_file_b64", await blobToBase64(blob));
            formData.append("size", "auto");
            const res = await fetch("https://api.remove.bg/v1.0/removebg", {
              method: "POST",
              headers: { "X-Api-Key": apiKey.trim() },
              body: formData,
            });
            if (!res.ok) throw new Error(`API ${res.status}`);
            const bgBlob = await res.blob();
            const bgRemoved = URL.createObjectURL(bgBlob);
            setProgress(1, "BG Removed ✓", 100);
            await enhanceAndShow(bgRemoved);
          } else {
            const bgRemoved = await canvasBgRemove(currentPhoto);
            setProgress(1, "Canvas BG ✓", 100);
            await enhanceAndShow(bgRemoved);
          }
        } catch (e) {
          toast("BG failed, continuing...", "error");
          await enhanceAndShow(currentPhoto);
        }
      }

      async function canvasBgRemove(dataURL) {
        const img = new Image();
        img.src = dataURL;
        await new Promise((r) => (img.onload = r));
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
          const gray = 0.3 * r + 0.6 * g + 0.1 * b;
          if (Math.abs(r - g) < 30 && Math.abs(g - b) < 30 && gray > 200) {
            data[i + 3] = 0;
          }
        }
        ctx.putImageData(imageData, 0, 0);
        return canvas.toDataURL("image/png");
      }

      async function enhanceAndShow(src) {
        setProgress(2, "Enhancing...", 50);
        const enhanced = await enhanceImage(src);
        processedPhoto = enhanced;
        originalProcessedPhoto = enhanced; // ← save original ONCE, never overwrite
        document.getElementById("beforeImg").src = src;
        document.getElementById("afterImg").src = enhanced;
        document.getElementById("previews").style.display = "grid";
        setProgress(2, "Enhanced ✓", 100);
        setProgress(3, "Ready ✓", 100);
        document.getElementById("toPrint").disabled = false;
        document.getElementById("actions").style.display = "flex";
        toast("Processing Complete! Ready for print editing.", "success");
      }

      // ═══════════════════════════════════════════════════════════════════════════════
      // CROP SYSTEM — fully rewritten, no compounding, correct corner dragging
      // ═══════════════════════════════════════════════════════════════════════════════
      function initCropCanvas() {
        const canvas = document.getElementById("cropCanvas");
        CROP_W = canvas.width;
        CROP_H = canvas.height;

        // Reset cropRect to full canvas with 10% padding
        const pad = 30;
        cropRect = { x: pad, y: pad, w: CROP_W - pad * 2, h: CROP_H - pad * 2 };
        cropAspectRatio = 0;

        // Load the ORIGINAL processed photo into cropImg
        cropImg = new Image();
        cropImg.onload = () => drawCropOverlay();
        cropImg.src = originalProcessedPhoto;

        // Remove old listeners by cloning the canvas
        const newCanvas = canvas.cloneNode(true);
        canvas.parentNode.replaceChild(newCanvas, canvas);
        newCanvas.id = "cropCanvas";

        newCanvas.addEventListener("mousedown", onCropMouseDown);
        newCanvas.addEventListener("mousemove", onCropMouseMove);
        newCanvas.addEventListener("mouseup", onCropMouseUp);
        newCanvas.addEventListener("mouseleave", onCropMouseUp);
        newCanvas.addEventListener("touchstart", onCropTouchStart, {
          passive: false,
        });
        newCanvas.addEventListener("touchmove", onCropTouchMove, {
          passive: false,
        });
        newCanvas.addEventListener("touchend", onCropMouseUp);

        // Aspect ratio buttons
        document.getElementById("aspect-free").onclick = () => setCropAspect(0);
        document.getElementById("aspect-1-1").onclick = () => setCropAspect(1);
        document.getElementById("aspect-4-5").onclick = () =>
          setCropAspect(4 / 5);
        document.getElementById("aspect-3-4").onclick = () =>
          setCropAspect(3 / 4);
        document.getElementById("resetCropBtn").onclick = () => {
          const pad = 30;
          cropRect = {
            x: pad,
            y: pad,
            w: CROP_W - pad * 2,
            h: CROP_H - pad * 2,
          };
          cropAspectRatio = 0;
          drawCropOverlay();
          toast("Crop reset");
        };
        document.getElementById("applyCropBtn").onclick = applyCrop;
      }

      function setCropAspect(ratio) {
        cropAspectRatio = ratio;
        if (ratio > 0) {
          // Adjust height to match ratio, keep x/y/w, adjust h
          cropRect.h = cropRect.w / ratio;
          clampCropRect();
        }
        const display = document.getElementById("aspectDisplay");
        display.textContent =
          ratio === 0
            ? "Free"
            : ratio === 1
              ? "1:1"
              : ratio === 4 / 5
                ? "4:5"
                : ratio === 3 / 4
                  ? "3:4"
                  : "Free";
        display.style.color = ratio === 0 ? "var(--muted)" : "var(--accent)";
        drawCropOverlay();
        toast(
          ratio === 0
            ? "Free crop"
            : `Aspect ${ratio === 1 ? "1:1" : ratio === 4 / 5 ? "4:5" : "3:4"}`,
        );
      }

      function getHandleAt(mx, my) {
        const HIT = window.innerWidth < 768 ? 12 : 18; // smaller on mobile
        const { x, y, w, h } = cropRect;
        const corners = [
          { id: "tl", cx: x, cy: y },
          { id: "tr", cx: x + w, cy: y },
          { id: "bl", cx: x, cy: y + h },
          { id: "br", cx: x + w, cy: y + h },
        ];
        for (const c of corners) {
          if (Math.hypot(mx - c.cx, my - c.cy) <= HIT) return c.id;
        }
        // Inside rect = move
        if (mx > x && mx < x + w && my > y && my < y + h) return "move";
        return null;
      }

      function onCropMouseDown(e) {
        e.preventDefault();
        const { mx, my } = getCanvasMouse(e);
        cropDragMode = getHandleAt(mx, my);
        if (!cropDragMode) return;
        cropDragStart = { mx, my, rect: { ...cropRect } };
        document.getElementById("cropCanvas").style.cursor =
          cropDragMode === "move" ? "grabbing" : "nwse-resize";
      }

      function onCropTouchStart(e) {
        e.preventDefault();
        const { mx, my } = getCanvasTouch(e);
        cropDragMode = getHandleAt(mx, my);
        if (!cropDragMode) return;
        cropDragStart = { mx, my, rect: { ...cropRect } };
      }

      function onCropMouseMove(e) {
        if (!cropDragMode || !cropDragStart) {
          // Update cursor on hover
          const { mx, my } = getCanvasMouse(e);
          const h = getHandleAt(mx, my);
          document.getElementById("cropCanvas").style.cursor =
            h === "move" ? "grab" : h ? "nwse-resize" : "crosshair";
          return;
        }
        const { mx, my } = getCanvasMouse(e);
        updateCropDrag(mx, my);
      }

      function onCropTouchMove(e) {
        e.preventDefault();
        if (!cropDragMode || !cropDragStart) return;
        const { mx, my } = getCanvasTouch(e);
        updateCropDrag(mx, my);
      }

      function onCropMouseUp() {
        cropDragMode = null;
        cropDragStart = null;
        document.getElementById("cropCanvas").style.cursor = "crosshair";
      }

      function updateCropDrag(mx, my) {
        const dx = mx - cropDragStart.mx;
        const dy = my - cropDragStart.my;
        const r = cropDragStart.rect;

        if (cropDragMode === "move") {
          cropRect.x = r.x + dx;
          cropRect.y = r.y + dy;
          cropRect.w = r.w;
          cropRect.h = r.h;
        } else if (cropDragMode === "tl") {
          cropRect.x = r.x + dx;
          cropRect.y = r.y + dy;
          cropRect.w = r.w - dx;
          if (cropAspectRatio > 0) {
            cropRect.h = cropRect.w / cropAspectRatio;
          } else {
            cropRect.h = r.h - dy;
          }
        } else if (cropDragMode === "tr") {
          cropRect.x = r.x;
          cropRect.y = r.y + dy;
          cropRect.w = r.w + dx;
          if (cropAspectRatio > 0) {
            cropRect.h = cropRect.w / cropAspectRatio;
          } else {
            cropRect.h = r.h - dy;
          }
        } else if (cropDragMode === "bl") {
          cropRect.x = r.x + dx;
          cropRect.y = r.y;
          cropRect.w = r.w - dx;
          if (cropAspectRatio > 0) {
            cropRect.h = cropRect.w / cropAspectRatio;
          } else {
            cropRect.h = r.h + dy;
          }
        } else if (cropDragMode === "br") {
          cropRect.x = r.x;
          cropRect.y = r.y;
          cropRect.w = r.w + dx;
          if (cropAspectRatio > 0) {
            cropRect.h = cropRect.w / cropAspectRatio;
          } else {
            cropRect.h = r.h + dy;
          }
        }

        clampCropRect();
        drawCropOverlay();
      }

      function clampCropRect() {
        const minSize = 20;
        // Clamp size
        cropRect.w = Math.max(minSize, cropRect.w);
        cropRect.h = Math.max(minSize, cropRect.h);
        // Clamp position
        cropRect.x = Math.max(0, Math.min(CROP_W - cropRect.w, cropRect.x));
        cropRect.y = Math.max(0, Math.min(CROP_H - cropRect.h, cropRect.y));
        // Re-clamp size after position clamp
        cropRect.w = Math.min(CROP_W - cropRect.x, cropRect.w);
        cropRect.h = Math.min(CROP_H - cropRect.y, cropRect.h);
      }

      function drawCropOverlay() {
        const canvas = document.getElementById("cropCanvas");
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, CROP_W, CROP_H);

        // Draw image filling the canvas
        if (cropImg.complete && cropImg.naturalWidth) {
          ctx.drawImage(cropImg, 0, 0, CROP_W, CROP_H);
        }

        const { x, y, w, h } = cropRect;

        // Dark overlay outside crop
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(0, 0, CROP_W, y); // top
        ctx.fillRect(0, y + h, CROP_W, CROP_H - y - h); // bottom
        ctx.fillRect(0, y, x, h); // left
        ctx.fillRect(x + w, y, CROP_W - x - w, h); // right

        // Crop border
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);

        // Rule of thirds grid
        ctx.strokeStyle = "rgba(255,255,255,0.3)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + w / 3, y);
        ctx.lineTo(x + w / 3, y + h);
        ctx.moveTo(x + (2 * w) / 3, y);
        ctx.lineTo(x + (2 * w) / 3, y + h);
        ctx.moveTo(x, y + h / 3);
        ctx.lineTo(x + w, y + h / 3);
        ctx.moveTo(x, y + (2 * h) / 3);
        ctx.lineTo(x + w, y + (2 * h) / 3);
        ctx.stroke();

        // Corner handles
        const HS = 10; // handle half-size
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#333";
        ctx.lineWidth = 1;
        [
          [x, y],
          [x + w, y],
          [x, y + h],
          [x + w, y + h],
        ].forEach(([cx, cy]) => {
          ctx.fillRect(cx - HS, cy - HS, HS * 2, HS * 2);
          ctx.strokeRect(cx - HS, cy - HS, HS * 2, HS * 2);
        });
      }

      function applyCrop() {
        // FIXED: always crop from originalProcessedPhoto, not from already-cropped processedPhoto
        const sourceImg = new Image();
        sourceImg.onload = () => {
          // Map cropRect (canvas px) → source image px
          const scaleX = sourceImg.naturalWidth / CROP_W;
          const scaleY = sourceImg.naturalHeight / CROP_H;

          const srcX = cropRect.x * scaleX;
          const srcY = cropRect.y * scaleY;
          const srcW = cropRect.w * scaleX;
          const srcH = cropRect.h * scaleY;

          const out = document.createElement("canvas");
          out.width = Math.round(srcW);
          out.height = Math.round(srcH);
          out
            .getContext("2d")
            .drawImage(
              sourceImg,
              srcX,
              srcY,
              srcW,
              srcH,
              0,
              0,
              out.width,
              out.height,
            );

          processedPhoto = out.toDataURL("image/png");
          // Update the preview thumbnail
          document.getElementById("afterImg").src = processedPhoto;
          // Re-init crop canvas so it shows the fresh crop, reset rect to full
          cropRect = { x: 30, y: 30, w: CROP_W - 60, h: CROP_H - 60 };
          cropImg.src = processedPhoto;
          cropImg.onload = drawCropOverlay;
          renderPrintPreview();
          toast("✅ Crop applied!", "success");
        };
        sourceImg.src = originalProcessedPhoto; // ← always from original
      }

      // ─── Mouse/touch helpers ──────────────────────────────────────────────────────
      function getCanvasMouse(e) {
        const rect = document
          .getElementById("cropCanvas")
          .getBoundingClientRect();
        const scaleX = CROP_W / rect.width;
        const scaleY = CROP_H / rect.height;
        return {
          mx: (e.clientX - rect.left) * scaleX,
          my: (e.clientY - rect.top) * scaleY,
        };
      }
      function getCanvasTouch(e) {
        const rect = document
          .getElementById("cropCanvas")
          .getBoundingClientRect();
        const scaleX = CROP_W / rect.width;
        const scaleY = CROP_H / rect.height;
        return {
          mx: (e.touches[0].clientX - rect.left) * scaleX,
          my: (e.touches[0].clientY - rect.top) * scaleY,
        };
      }

      // ─── Rotate ───────────────────────────────────────────────────────────────────
      function rotatePhoto(deg) {
        photoRotate = (photoRotate + deg + 360) % 360;
        toast(`Rotated ${photoRotate}°`);
        renderPrintPreview();
      }

      function resetPhotoEdit() {
        photoRotate = 0;
        processedPhoto = originalProcessedPhoto;
        cropRect = { x: 30, y: 30, w: CROP_W - 60, h: CROP_H - 60 };
        cropImg.src = originalProcessedPhoto;
        cropImg.onload = drawCropOverlay;
        renderPrintPreview();
        toast("Photo edits reset");
      }

      // ─── Enhance ──────────────────────────────────────────────────────────────────
      function enhanceImage(src) {
        return new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const pixels = data.data;
            for (let i = 0; i < pixels.length; i += 4) {
              pixels[i] = Math.min(255, pixels[i] * 1.1);
              pixels[i + 1] = Math.min(255, pixels[i + 1] * 1.1);
              pixels[i + 2] = Math.min(255, pixels[i + 2] * 1.1);
            }
            ctx.putImageData(data, 0, 0);
            resolve(canvas.toDataURL());
          };
          img.src = src;
        });
      }

      function setProgress(card, status, pct) {
        document.getElementById(`status${card}`).textContent = status;
        document.getElementById(`prog${card}`).style.width = pct + "%";
        if (pct === 100)
          document.getElementById(`prog${card}`).classList.add("done");
      }

      // ─── Print Render ─────────────────────────────────────────────────────────────
      function renderPrintPreview() {
        if (!processedPhoto) return;
        const canvas = document.getElementById("printCanvas");
        const ctx = canvas.getContext("2d");
        const layout = document.getElementById("printLayout").value;
        const bgColor = document.getElementById("bgColor").value;
        const border =
          parseInt(document.getElementById("borderPx").value) || 10;
        const fit = document.getElementById("photoFit").value;
        const profile = document.getElementById("colorProfile").value;
        const qr = document.getElementById("addQR").checked;

        const layouts = {
          passport: { w: 1440, h: 2160, cols: 4, rows: 2 },
          stamp: { w: 1440, h: 2160, cols: 4, rows: 4 },
          square: { w: 1200, h: 1200, cols: 1, rows: 1 },
          wallet: { w: 1500, h: 2100, cols: 2, rows: 2 },
        };
        const dims = layouts[layout];
        canvas.width = dims.w;
        canvas.height = dims.h;
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, dims.w, dims.h);

        const img = new Image();
        img.onload = () => {
          const colorMatrix =
            profile === "adobeRGB"
              ? [
                  1.2, 0, 0, 0, 0, 0, 1.1, 0, 0, 0, 0, 0, 1.15, 0, 0, 0, 0, 0,
                  1, 0,
                ]
              : [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

          const cellW = dims.w / dims.cols;
          const cellH = dims.h / dims.rows;

          for (let row = 0; row < dims.rows; row++) {
            for (let col = 0; col < dims.cols; col++) {
              const cx = col * cellW + border;
              const cy = row * cellH + border;
              const cw = cellW - border * 2;
              const ch = cellH - border * 2;

              // Build rotated version of processedPhoto
              const rotCanvas = document.createElement("canvas");
              const isRotated90 = photoRotate === 90 || photoRotate === 270;
              rotCanvas.width = isRotated90 ? img.height : img.width;
              rotCanvas.height = isRotated90 ? img.width : img.height;
              const rCtx = rotCanvas.getContext("2d");
              rCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
              rCtx.rotate((photoRotate * Math.PI) / 180);
              rCtx.drawImage(img, -img.width / 2, -img.height / 2);

              ctx.save();
              ctx.beginPath();
              ctx.rect(cx, cy, cw, ch);
              ctx.clip();

              if (fit === "cover") {
                const scale = Math.max(
                  cw / rotCanvas.width,
                  ch / rotCanvas.height,
                );
                const sw = rotCanvas.width * scale,
                  sh = rotCanvas.height * scale;
                ctx.drawImage(
                  rotCanvas,
                  cx + (cw - sw) / 2,
                  cy + (ch - sh) / 2,
                  sw,
                  sh,
                );
              } else {
                const scale = Math.min(
                  cw / rotCanvas.width,
                  ch / rotCanvas.height,
                );
                const sw = rotCanvas.width * scale,
                  sh = rotCanvas.height * scale;
                ctx.fillStyle = bgColor;
                ctx.fillRect(cx, cy, cw, ch);
                ctx.drawImage(
                  rotCanvas,
                  cx + (cw - sw) / 2,
                  cy + (ch - sh) / 2,
                  sw,
                  sh,
                );
              }
              ctx.restore();
            }
          }

          // QR Code
          if (qr) {
            drawQRCode(
              ctx,
              `Photo #${photoCounter.toString().padStart(3, "0")} ${new Date().toISOString().slice(0, 10)}`,
              dims.w - 120,
              dims.h - 120,
              100,
            );
          }

          // Status overlay
          ctx.fillStyle = "rgba(0,0,0,0.7)";
          ctx.fillRect(20, 20, 320, 80);
          ctx.fillStyle = "white";
          ctx.font = "bold 16px sans-serif";
          ctx.fillText(`${profile} • Rot:${photoRotate}°`, 30, 55);
          if (qr) ctx.fillText(`ID: #${photoCounter}`, 30, 78);

          canvas.style.width = "100%";
          canvas.style.height = "auto";
          localStorage.setItem("photoCounter", photoCounter);
        };
        img.src = processedPhoto;
      }

      function applyColorMatrix(data, matrix) {
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
          data[i] = clamp(
            matrix[0] * r + matrix[1] * g + matrix[2] * b + matrix[4] * 255,
          );
          data[i + 1] = clamp(
            matrix[5] * r + matrix[6] * g + matrix[7] * b + matrix[9] * 255,
          );
          data[i + 2] = clamp(
            matrix[10] * r + matrix[11] * g + matrix[12] * b + matrix[14] * 255,
          );
        }
      }

      function drawQRCode(ctx, text, x, y, size) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(x - 4, y - 4, size + 8, size + 8);
        ctx.fillStyle = "#000";
        for (let i = 0; i < 10; i++) {
          for (let j = 0; j < 10; j++) {
            if ((i + j) % 2 === 0 || (i * j) % 3 === 0) {
              ctx.fillRect(
                x + i * (size / 10),
                y + j * (size / 10),
                size / 11,
                size / 11,
              );
            }
          }
        }
        ctx.fillStyle = "#000";
        ctx.font = "bold 11px monospace";
        ctx.textAlign = "center";
        ctx.fillText(text.slice(-16), x + size / 2, y + size + 18);
        ctx.textAlign = "left";
      }

      function clamp(v) {
        return Math.max(0, Math.min(255, v));
      }

      function downloadPrint(type) {
        renderPrintPreview();
        setTimeout(() => {
          const canvas = document.getElementById("printCanvas");
          const link = document.createElement("a");
          link.download = `photostudio_${document.getElementById("printLayout").value}.${type}`;
          link.href = canvas.toDataURL(
            `image/${type === "jpg" ? "jpeg" : type}`,
            0.95,
          );
          link.click();
        }, 500);
      }

      async function startCamera() {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user" },
        });
        document.getElementById("videoEl").srcObject = stream;
        document.getElementById("videoEl").style.display = "block";
        document.getElementById("camOverlay").style.display = "none";
        document.getElementById("captureBtn").disabled = false;
      }

      function capturePhoto() {
        const canvas = document.getElementById("previewCanvas");
        canvas.width = 640;
        canvas.height = 480;
        canvas
          .getContext("2d")
          .drawImage(document.getElementById("videoEl"), 0, 0);
        currentPhoto = canvas.toDataURL("image/jpeg");
        document.getElementById("proceedBtn").disabled = false;
      }

      function uploadPhoto(e) {
        const file = e.target.files[0];
        const reader = new FileReader();
        reader.onload = (ev) => {
          currentPhoto = ev.target.result;
          document.getElementById("proceedBtn").disabled = false;
        };
        reader.readAsDataURL(file);
      }

      function goBack() {
        document.querySelector("#panel2").style.display = "none";
        document.querySelector("#panel1").style.display = "block";
      }

      function toast(msg, type = "success") {
        const t = document.createElement("div");
        t.className = `toast ${type}`;
        t.textContent = msg;
        document.body.appendChild(t);
        setTimeout(() => t.remove(), 3000);
      }

      async function blobToBase64(blob) {
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        return new Promise((resolve) => {
          reader.onloadend = () => resolve(reader.result.split(",")[1]);
        });
      }

      function dataURLtoBlob(dataURL) {
        const [header, data] = dataURL.split(",");
        const mime = header.match(/:(.*?);/)[1];
        const binary = atob(data);
        const array = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) array[i] = binary.charCodeAt(i);
        return new Blob([array], { type: mime });
      }