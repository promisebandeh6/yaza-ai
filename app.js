  async function saveFeedbackToFirestore(messageText, rating) {
    try {
      if (!currentUser || !currentUser.idToken) return;
      const token = await getValidIdToken(true);
      const docId = "fb_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
      await fetch("https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/feedback/" + docId, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + token
        },
        body: JSON.stringify({
          fields: {
            email: { stringValue: currentUser.email || "unknown" },
            messageText: { stringValue: String(messageText || "").slice(0, 1000) },
            rating: { stringValue: rating },
            time: { stringValue: new Date().toISOString() }
          }
        })
      });
    } catch (e) {}
  }

  function createMetaFeedbackBar(msgKey, textToCopyOrShare) {
    const bar = document.createElement("div");
    bar.className = "meta-bar";

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className = "meta-icon-btn";
    likeBtn.title = "Good response";
    likeBtn.textContent = "👍";

    const dislikeBtn = document.createElement("button");
    dislikeBtn.type = "button";
    dislikeBtn.className = "meta-icon-btn";
    dislikeBtn.title = "Bad response";
    dislikeBtn.textContent = "👎";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "meta-icon-btn";
    copyBtn.title = "Copy response";
    copyBtn.textContent = "📋";

    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "meta-icon-btn";
    shareBtn.title = "Share response";
    shareBtn.textContent = "🔗";

    const statusTxt = document.createElement("span");
    statusTxt.className = "meta-feedback-txt";

    function syncVisualState(val) {
      likeBtn.classList.toggle("liked", val === "like");
      dislikeBtn.classList.toggle("disliked", val === "dislike");
      if (val === "like") statusTxt.textContent = "Thanks for your feedback";
      else if (val === "dislike") statusTxt.textContent = "Thanks, we will improve";
      else statusTxt.textContent = "";
    }

    syncVisualState(feedbackMap[msgKey] || "");

    likeBtn.onclick = function () {
      const next = feedbackMap[msgKey] === "like" ? "" : "like";
      if (next) feedbackMap[msgKey] = next;
      else delete feedbackMap[msgKey];
      localStorage.setItem("yaza_feedback_map", JSON.stringify(feedbackMap));
      syncVisualState(next);
      if (next) saveFeedbackToFirestore(textToCopyOrShare, "like");
    };

    dislikeBtn.onclick = function () {
      const next = feedbackMap[msgKey] === "dislike" ? "" : "dislike";
      if (next) feedbackMap[msgKey] = next;
      else delete feedbackMap[msgKey];
      localStorage.setItem("yaza_feedback_map", JSON.stringify(feedbackMap));
      syncVisualState(next);
      if (next) saveFeedbackToFirestore(textToCopyOrShare, "dislike");
    };

    copyBtn.onclick = function () {
      navigator.clipboard.writeText(textToCopyOrShare);
      statusTxt.textContent = "Copied!";
      setTimeout(function () { syncVisualState(feedbackMap[msgKey] || ""); }, 1500);
    };

    shareBtn.onclick = async function () {
      if (navigator.share) {
        try {
          await navigator.share({ title: "Yaza AI", text: textToCopyOrShare });
          return;
        } catch (e) {}
      }
      navigator.clipboard.writeText(textToCopyOrShare);
      statusTxt.textContent = "Copied to share!";
      setTimeout(function () { syncVisualState(feedbackMap[msgKey] || ""); }, 1500);
    };

    bar.appendChild(likeBtn);
    bar.appendChild(dislikeBtn);
    bar.appendChild(copyBtn);
    bar.appendChild(shareBtn);
    bar.appendChild(statusTxt);
    return bar;
  }

  function formatInlineTicks(str) {
    const parts = str.split(TICK);
    if (parts.length < 3) return str;
    let res = "";
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1 && i < parts.length - 1) res += "<code>" + parts.at(i) + "</code>";
      else res += parts.at(i);
    }
    return res;
  }

  function renderSimpleMarkdown(el, md) {
    const out = new Array();
    let inCode = false;
    let inList = false;
    let rows = new Array();

    const inl = function (s) {
      const esc = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return formatInlineTicks(esc)
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\*([^*]+)\*/g, "<em>$1</em>");
    };
    const fList = function () { if (inList) { out.push("</ul>"); inList = false; } };
    const fTbl = function () {
      if (rows.length) {
        let t = "<div class='table-wrap'><table><thead><tr>" + rows.at(0).map(function (h) { return "<th>" + inl(h) + "</th>"; }).join("") + "</tr></thead><tbody>";
        for (let r = 1; r < rows.length; r++) t += "<tr>" + rows.at(r).map(function (c) { return "<td>" + inl(c) + "</td>"; }).join("") + "</tr>";
        out.push(t + "</tbody></table></div>");
        rows = new Array();
      }
    };

    String(md || "").split("\n").forEach(function (line) {
      const tm = line.trim();
      if (tm.startsWith(FENCE)) {
        fList(); fTbl();
        if (!inCode) {
          const lang = tm.slice(3).trim();
          out.push(lang ? "<pre><code class=\"language-" + lang + "\">" : "<pre><code>");
        } else {
          out.push("</code></pre>");
        }
        inCode = !inCode;
        return;
      }
      if (inCode) { out.push(line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "\n"); return; }
      if (tm === "---" || tm === "***") { fList(); fTbl(); out.push("<hr/>"); return; }
      if (tm.startsWith("|") && tm.endsWith("|")) {
        fList();
        if (tm.includes("---")) return;
        const cells = tm.split("|");
        if (cells.at(0) === "") cells.shift();
        if (cells.at(-1) === "") cells.pop();
        rows.push(cells.map(function (c) { return c.trim(); }));
        return;
      } else fTbl();
      const hm = line.match(/^(#{1,4})\s+(.*)/);
      if (hm) { fList(); const l = hm.at(1).length; out.push("<h" + l + ">" + inl(hm.at(2)) + "</h" + l + ">"); return; }
      const lm = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
      if (lm) { if (!inList) { out.push("<ul>"); inList = true; } out.push("<li>" + inl(lm.at(1)) + "</li>"); return; } else fList();
      out.push(tm === "" ? "" : "<p>" + inl(line) + "</p>");
    });
    fList();
    fTbl();
    el.innerHTML = out.join("\n");

    el.querySelectorAll("pre").forEach(function (pre) {
      const codeEl = pre.querySelector("code");
      const rawCode = codeEl ? codeEl.textContent : pre.textContent;
      const langMatch = codeEl ? codeEl.className.match(/language-([a-zA-Z0-9_-]+)/) : null;
      const langLabel = langMatch ? langMatch.at(1).toUpperCase() : "CODE";
      const wrap = document.createElement("div");
      wrap.className = "code-wrap";
      const head = document.createElement("div");
      head.className = "code-head";
      const title = document.createElement("span");
      title.textContent = langLabel;
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "code-copy-btn";
      copyBtn.textContent = "Copy";
      copyBtn.onclick = function () {
        navigator.clipboard.writeText(rawCode.trimEnd());
        copyBtn.textContent = "Copied!";
        setTimeout(function () { copyBtn.textContent = "Copy"; }, 1500);
      };
      head.appendChild(title);
      head.appendChild(copyBtn);
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(head);
      wrap.appendChild(pre);
    });
  }

  function appendBubble(text, sender, scroll, userImg, msgKey, userVid) {
    if (scroll === undefined) scroll = true;
    const row = document.createElement("div");
    row.className = "msg-row " + sender;
    const b = document.createElement("div");
    b.className = "msg";
    if (sender === "ai") {
      renderSimpleMarkdown(b, text);
    } else {
      b.textContent = text;
      if (userImg) {
        const img = document.createElement("img");
        img.src = userImg;
        img.className = "user-upload";
        b.appendChild(img);
      }
      if (userVid) {
        const vid = document.createElement("video");
        vid.src = userVid;
        vid.controls = true;
        vid.playsInline = true;
        vid.style.maxWidth = "100%";
        vid.style.width = "320px";
        vid.style.borderRadius = "10px";
        vid.style.marginTop = "8px";
        vid.style.display = "block";
        b.appendChild(vid);

        const dlVid = document.createElement("a");
        dlVid.href = userVid;
        dlVid.download = "Yaza_Video_" + Date.now() + ".webm";
        dlVid.className = "img-dl-btn";
        dlVid.textContent = "⬇ Download Video";
        b.appendChild(dlVid);
      }
    }
    row.appendChild(b);
    if (sender === "ai" && msgKey) {
      row.appendChild(createMetaFeedbackBar(msgKey, text));
    }
    chatBox.appendChild(row);
    if (scroll) scrollChatToBottom();
    return { row: row, bubble: b };
  }

  function appendImageBubble(promptText, imageUrl, scroll, msgKey) {
    if (scroll === undefined) scroll = true;
    const row = document.createElement("div");
    row.className = "msg-row ai";
    const b = document.createElement("div");
    b.className = "msg";

    const cap = document.createElement("div");
    cap.style.fontWeight = "600";
    cap.textContent = promptText;
    b.appendChild(cap);

    const img = document.createElement("img");
    img.src = imageUrl;
    img.className = "gen-img";
    img.alt = promptText;
    b.appendChild(img);

    const dlBtn = document.createElement("a");
    dlBtn.href = imageUrl;
    dlBtn.download = "Yaza_AI_" + Date.now() + ".png";
    dlBtn.className = "img-dl-btn";
    dlBtn.textContent = "⬇ Download Picture";
    b.appendChild(dlBtn);

    row.appendChild(b);
    if (msgKey) {
      row.appendChild(createMetaFeedbackBar(msgKey, "Generated Picture: " + promptText));
    }
    chatBox.appendChild(row);
    if (scroll) scrollChatToBottom();
  }

  function renderChat() {
    const s = getCurrentSession();
    chatBox.innerHTML = "";
    if (!s || !s.messages.length) {
      const hero = document.createElement("div");
      hero.className = "welcome-hero";
      hero.innerHTML = "<h1>Welcome to Yaza AI</h1><p>Ask anything, generate & edit AI pictures, record & enhance videos, analyze documents, or chat in English, Chichewa, Chitumbuka, and Chiyao.</p>";
      chatBox.appendChild(hero);
      return;
    }
    s.messages.forEach(function (m, idx) {
      const mKey = s.id + "_" + idx;
      if (m.imageUrl) {
        appendImageBubble(m.content, m.imageUrl, false, mKey);
      } else {
        appendBubble(m.content, m.role === "user" ? "user" : "ai", false, null, m.role === "assistant" ? mKey : null);
      }
    });
    scrollChatToBottom();
  }

  function shrinkImageForVision(dataUrl) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = function () {
        const maxSide = 1024;
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w > h) { h = Math.round(h * maxSide / w); w = maxSide; }
          else { w = Math.round(w * maxSide / h); h = maxSide; }
        }
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }

  function extractVideoFrame(videoSrc) {
    return new Promise(function (resolve) {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.src = videoSrc;
      v.onloadeddata = function () {
        v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
      };
      v.onseeked = function () {
        const c = document.createElement("canvas");
        c.width = Math.min(v.videoWidth || 640, 1024);
        c.height = Math.min(v.videoHeight || 480, 1024);
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.82));
      };
      v.onerror = function () { resolve(null); };
    });
  }

  function stopCameraStream() {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      try { mediaRecorder.stop(); } catch (e) {}
    }
    if (camStream) {
      camStream.getTracks().forEach(function (tr) { tr.stop(); });
      camStream = null;
    }
    if (recVidBtn) {
      recVidBtn.textContent = "🎥 Record Video";
    }
    camModal.classList.remove("open");
  }

  async function startCameraWithFacing(mode) {
    if (camStream) {
      camStream.getTracks().forEach(function (tr) { tr.stop(); });
      camStream = null;
    }
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode } },
        audio: true
      });
    } catch (e) {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode } },
        audio: false
      });
    }
    camVideo.muted = true;
    camVideo.style.transform = mode === "user" ? "scaleX(-1)" : "none";
    camVideo.srcObject = camStream;
    camModal.classList.add("open");
  }

  camBtn.onclick = async function () {
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        await startCameraWithFacing(camFacingMode);
        return;
      } catch (e) {}
    }
    camInput.click();
  };

  if (flipCamBtn) {
    flipCamBtn.onclick = async function () {
      if (mediaRecorder && mediaRecorder.state === "recording") return;
      camFacingMode = camFacingMode === "user" ? "environment" : "user";
      try {
        await startCameraWithFacing(camFacingMode);
      } catch (e) {}
    };
  }

  closeCamBtn.onclick = stopCameraStream;

  snapBtn.onclick = function () {
    const c = document.createElement("canvas");
    c.width = Math.min(camVideo.videoWidth || 1024, 1024);
    c.height = Math.min(camVideo.videoHeight || 720, 1024);
    const ctx = c.getContext("2d");
    if (camFacingMode === "user") {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(camVideo, 0, 0, c.width, c.height);
    stopCameraStream();
    attachedImageBase64 = c.toDataURL("image/jpeg", 0.85);
    attachedVideoUrl = null;
    fileBadge.style.display = "block";
    fileBadge.textContent = "📷 Ready: " + (camFacingMode === "user" ? "Selfie Photo" : "Back Camera Photo");
  };

  if (recVidBtn) {
    recVidBtn.onclick = function () {
      if (!camStream) return;
      if (mediaRecorder && mediaRecorder.state === "recording") {
        mediaRecorder.stop();
        return;
      }
      recordedChunks = [];
      try {
        mediaRecorder = new MediaRecorder(camStream);
      } catch (e) {
        fileBadge.style.display = "block";
        fileBadge.textContent = "⚠️ Video recording not supported on this browser.";
        return;
      }
      mediaRecorder.ondataavailable = function (ev) {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };
      mediaRecorder.onstop = async function () {
        const blob = new Blob(recordedChunks, { type: "video/webm" });
        const vidUrl = URL.createObjectURL(blob);
        const frameImg = await extractVideoFrame(vidUrl);
        stopCameraStream();
        attachedVideoUrl = vidUrl;
        attachedImageBase64 = frameImg;
        fileBadge.style.display = "block";
        fileBadge.textContent = "🎥 Ready: Recorded Video (" + Math.max(1, Math.round(blob.size / 1024)) + " KB)";
      };
      mediaRecorder.start();
      recVidBtn.textContent = "⏹ Stop Recording";
    };
  }

  camInput.onchange = function (e) {
    const file = e.target.files && e.target.files.item(0);
    if (!file) return;
    const r = new FileReader();
    r.onload = async function () {
      attachedImageBase64 = await shrinkImageForVision(r.result);
      attachedVideoUrl = null;
      fileBadge.style.display = "block";
      fileBadge.textContent = "📷 Ready: " + file.name;
    };
    r.readAsDataURL(file);
  };

  attachBtn.onclick = function () { fileInput.click(); };
  fileInput.onchange = async function (e) {
    const file = e.target.files && e.target.files.item(0);
    if (!file) return;
    fileBadge.style.display = "block";
    fileBadge.textContent = "📎 Reading " + file.name + "...";
    if (file.type && file.type.startsWith("image/")) {
      const r = new FileReader();
      r.onload = async function () {
        attachedImageBase64 = await shrinkImageForVision(r.result);
        attachedVideoUrl = null;
        fileBadge.textContent = "📎 Ready: " + file.name;
      };
      r.readAsDataURL(file);
    } else if (file.type && file.type.startsWith("video/")) {
      const vidUrl = URL.createObjectURL(file);
      const frameImg = await extractVideoFrame(vidUrl);
      attachedVideoUrl = vidUrl;
      attachedImageBase64 = frameImg;
      fileBadge.textContent = "🎥 Ready: " + file.name;
    } else {
      try {
        attachedFile = { name: file.name, content: await file.text() };
      } catch (err) {
        attachedFile = { name: file.name, content: "[Attached file: " + file.name + "]" };
      }
      fileBadge.textContent = "📎 Ready: " + file.name;
    }
  };

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const rec = new SR();
    rec.lang = "en-US";
    micBtn.onclick = function () {
      micBtn.classList.add("recording");
      try { rec.start(); } catch (e) {}
    };
    rec.onresult = function (e) {
      userInput.value = e.results.item(0).item(0).transcript;
      micBtn.classList.remove("recording");
    };
    rec.onerror = function () { micBtn.classList.remove("recording"); };
    rec.onend = function () { micBtn.classList.remove("recording"); };
  }

  closePreviewBtn.onclick = function () { previewPane.classList.remove("open"); };

  function editDistance(a, b) {
    const m = a.length;
    const n = b.length;
    if (Math.abs(m - n) > 3) return 99;
    const dp = Array.from({ length: m + 1 }, function (_, i) {
      return Array.from({ length: n + 1 }, function (_, j) { return i === 0 ? j : (j === 0 ? i : 0); });
    });
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        dp[i][j] = a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
    return dp[m][n];
  }

  function tokenMatchesConcept(token, targets) {
    const cleanTok = token.replace(/^a(?=[a-z]{4,})/, "");
    for (const t of targets) {
      if (cleanTok === t || token === t) return true;
      if (cleanTok.length >= 4 && editDistance(cleanTok, t) <= (t.length >= 6 ? 2 : 1)) return true;
    }
    return false;
  }

  function detectEditCommand(text) {
    const clean = text.trim();
    const tokens = clean.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const hasEditVerb = tokens.some(function (t) {
      return tokenMatchesConcept(t, ["edit", "enhance", "brighten", "bright", "change", "turn", "convert", "retouch", "sharpen", "improve", "filter", "export", "fix", "quality"]);
    });
    const hasVideoNoun = tokens.some(function (t) {
      return tokenMatchesConcept(t, ["video", "clip", "recording", "kanema"]);
    });
    const hasPhotoNoun = tokens.some(function (t) {
      return tokenMatchesConcept(t, ["photo", "picture", "image", "background", "face", "chithunzi"]);
    });

    if (hasEditVerb && hasVideoNoun) return { type: "video", instruction: clean };
    if (hasEditVerb && hasPhotoNoun) return { type: "image", instruction: clean };
    return null;
  }

  function processVideoWithFilters(videoSrc, instruction) {
    return new Promise(function (resolve, reject) {
      const v = document.createElement("video");
      v.src = videoSrc;
      v.muted = true;
      v.playsInline = true;
      v.crossOrigin = "anonymous";

      v.onloadedmetadata = function () {
        const w = Math.max(v.videoWidth || 1280, 720);
        const h = Math.max(v.videoHeight || 720, 480);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");

        let filterStr = "contrast(1.18) saturate(1.2) brightness(1.12)";
        if (/bright/i.test(instruction)) filterStr = "brightness(1.45) contrast(1.15) saturate(1.15)";
        else if (/black and white|grayscale/i.test(instruction)) filterStr = "grayscale(100%) contrast(1.25)";
        else if (/warm|sunset/i.test(instruction)) filterStr = "sepia(25%) saturate(1.35) brightness(1.1)";
        else if (/cool|blue/i.test(instruction)) filterStr = "hue-rotate(15deg) saturate(1.2) contrast(1.15)";

        const stream = canvas.captureStream(30);
        let rec;
        try {
          rec = new MediaRecorder(stream, { mimeType: "video/webm", videoBitsPerSecond: 5000000 });
        } catch (e) {
          rec = new MediaRecorder(stream);
        }

        const chunks = [];
        rec.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
        rec.onstop = function () {
          const outBlob = new Blob(chunks, { type: "video/webm" });
          resolve(URL.createObjectURL(outBlob));
        };

        rec.start();
        v.currentTime = 0;
        v.play().then(function () {
          function drawFrame() {
            if (v.paused || v.ended) {
              if (rec.state === "recording") rec.stop();
              return;
            }
            ctx.filter = filterStr;
            ctx.drawImage(v, 0, 0, w, h);
            requestAnimationFrame(drawFrame);
          }
          drawFrame();
        }).catch(reject);

        v.onended = function () {
          if (rec.state === "recording") rec.stop();
        };
      };
      v.onerror = function () { reject(new Error("Could not load video for editing.")); };
    });
  }

  function createAnimatedVideoFromImage(imageUrl) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = function () {
        const w = 854;
        const h = 480;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        const stream = canvas.captureStream(30);
        let rec;
        try {
          rec = new MediaRecorder(stream, { mimeType: "video/webm", videoBitsPerSecond: 4000000 });
        } catch (e) {
          rec = new MediaRecorder(stream);
        }
        const chunks = [];
        rec.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
        rec.onstop = function () {
          resolve(URL.createObjectURL(new Blob(chunks, { type: "video/webm" })));
        };
        rec.start();
        const totalFrames = 120;
        let frame = 0;
        function step() {
          if (frame >= totalFrames) {
            if (rec.state === "recording") rec.stop();
            return;
          }
          const progress = frame / totalFrames;
          const scale = 1 + progress * 0.16;
          const dw = w * scale;
          const dh = h * scale;
          const dx = -(dw - w) * (0.3 + 0.4 * progress);
          const dy = -(dh - h) * 0.5;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, dx, dy, dw, dh);
          frame++;
          requestAnimationFrame(step);
        }
        step();
      };
      img.onerror = function () { reject(new Error("Could not animate scene.")); };
      img.src = imageUrl;
    });
  }

  function parseMediaIntent(text) {
    const clean = text.trim();
    const lower = clean.toLowerCase();

    if (lower.startsWith("/imagine ")) {
      return { type: "image", prompt: clean.slice(9).trim() };
    }

    if (pendingMediaType && clean.length > 0 && clean.length < 150 && !/^(no|cancel|stop|nevermind|why|what|how|who)\b/i.test(lower)) {
      const chosenType = pendingMediaType;
      pendingMediaType = null;
      return { type: chosenType, prompt: clean.replace(/[?.!]+$/, "").trim() };
    }

    const rawWords = clean.replace(/[?.!,]+$/g, "").split(/\s+/).filter(Boolean);
    const lowerWords = rawWords.map(function (w) { return w.toLowerCase(); });

    const actionTargets = ["generate", "create", "make", "draw", "paint", "sketch", "send", "show", "give", "want", "need", "produce", "render", "design"];
    const videoTargets = ["video", "clip", "animation", "movie", "kanema"];
    const imageTargets = ["picture", "photo", "image", "portrait", "drawing", "logo", "poster", "wallpaper", "chithunzi", "pic"];

    let actionIdx = -1;
    let videoIdx = -1;
    let imageIdx = -1;

    for (let i = 0; i < lowerWords.length; i++) {
      const w = lowerWords[i];
      if (actionIdx === -1 && tokenMatchesConcept(w, actionTargets)) actionIdx = i;
      if (videoIdx === -1 && tokenMatchesConcept(w, videoTargets)) videoIdx = i;
      if (imageIdx === -1 && tokenMatchesConcept(w, imageTargets)) imageIdx = i;
    }

    if (videoIdx !== -1 && (actionIdx !== -1 || videoIdx <= 2)) {
      const subjectTokens = rawWords.slice(videoIdx + 1).filter(function (w, idx) {
        return !(idx === 0 && /^(of|for|showing|about|with|on)$/i.test(w));
      });
      const subject = subjectTokens.join(" ").trim();
      if (!subject || subject.length < 2) return { type: "ask_video" };
      return { type: "video", prompt: subject };
    }

    if (imageIdx !== -1 && (actionIdx !== -1 || imageIdx <= 2)) {
      const subjectTokens = rawWords.slice(imageIdx + 1).filter(function (w, idx) {
        return !(idx === 0 && /^(of|for|showing|about|with|on)$/i.test(w));
      });
      const subject = subjectTokens.join(" ").trim();
      if (!subject || subject.length < 2) return { type: "ask_image" };
      return { type: "image", prompt: subject };
    }

    if (actionIdx !== -1 && tokenMatchesConcept(lowerWords[actionIdx], ["draw", "paint", "sketch"])) {
      const subjectTokens = rawWords.slice(actionIdx + 1).filter(function (w, idx) {
        return !(idx === 0 && /^(me|a|an|the)$/i.test(w));
      });
      const subject = subjectTokens.join(" ").trim();
      if (!subject || subject.length < 2) return { type: "ask_image" };
      return { type: "image", prompt: subject };
    }

    return null;
  }

  chatForm.onsubmit = async function (e) {
    e.preventDefault();
    if (!currentUser) { authScreen.style.display = "flex"; return; }

    if (!isUnlimitedUser() && getUsedCount() >= USER_REQUEST_LIMIT) {
      appendBubble("You have reached your **50 free requests** limit. Please upgrade to **Yaza Pro** or **Yaza Premier** for unlimited access!", "ai");
      payModal.classList.add("open");
      return;
    }

    const text = userInput.value.trim();
    if (!text && !attachedFile && !attachedImageBase64 && !attachedVideoUrl) return;

    const s = getCurrentSession();
    if (!s.messages.length) {
      chatBox.innerHTML = "";
      s.title = (text || (attachedVideoUrl ? "Video" : (attachedFile ? attachedFile.name : "Photo"))).slice(0, 28);
    }

    if (attachedImageBase64 && !attachedVideoUrl) lastSessionImageBase64 = attachedImageBase64;
    if (attachedVideoUrl) lastSessionVideoUrl = attachedVideoUrl;

    const editCmd = detectEditCommand(text);
    const targetVid = attachedVideoUrl || lastSessionVideoUrl;
    const targetImg = (!attachedVideoUrl ? (attachedImageBase64 || lastSessionImageBase64) : null);

    if (editCmd && editCmd.type === "video" && targetVid) {
      if (!isUnlimitedUser()) incrementUsedCount();
      appendBubble(text, "user", true, null, null, attachedVideoUrl || null);
      s.messages.push({ role: "user", content: text });
      saveSessions();
      attachedVideoUrl = null;
      attachedImageBase64 = null;
      fileBadge.style.display = "none";
      userInput.value = "";
      sendBtn.disabled = true;

      const loading = appendBubble("🎬 Rendering High-Quality Edited Video...", "ai");
      try {
        const editedVidUrl = await processVideoWithFilters(targetVid, editCmd.instruction);
        lastSessionVideoUrl = editedVidUrl;
        loading.row.remove();
        appendBubble("✨ **High-Quality Edited Video** (" + editCmd.instruction + ")", "user", true, null, null, editedVidUrl);
        s.messages.push({ role: "assistant", content: "Rendered High-Quality Video: " + editCmd.instruction });
        saveSessions();
      } catch (err) {
        loading.bubble.textContent = "Video edit notice: " + err.message;
      } finally {
        sendBtn.disabled = false;
        userInput.focus();
      }
      return;
    }

    if (editCmd && editCmd.type === "image" && targetImg) {
      if (!isUnlimitedUser()) incrementUsedCount();
      appendBubble(text, "user", true, attachedImageBase64 || null);
      s.messages.push({ role: "user", content: text });
      saveSessions();
      attachedImageBase64 = null;
      fileBadge.style.display = "none";
      fileInput.value = "";
      userInput.value = "";
      sendBtn.disabled = true;

      const loading = appendBubble("🎨 Editing picture as commanded...", "ai");
      try {
        const token = await getValidIdToken();
        const res = await fetch("/.netlify/functions/image", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({ prompt: editCmd.instruction, imageBase64: targetImg })
        });
        const data = await res.json();
        if (data.imageUrl) {
          lastSessionImageBase64 = data.imageUrl;
          loading.row.remove();
          const newIdx = s.messages.length;
          const mKey = s.id + "_" + newIdx;
          appendImageBubble("Edited: " + editCmd.instruction, data.imageUrl, true, mKey);
          s.messages.push({ role: "assistant", content: "Edited: " + editCmd.instruction, imageUrl: data.imageUrl });
          saveSessions();
        } else {
          loading.bubble.textContent = data.error || "Could not edit picture right now.";
        }
      } catch (err) {
        loading.bubble.textContent = "Image edit error: " + err.message;
      } finally {
        sendBtn.disabled = false;
        userInput.focus();
      }
      return;
    }

    const mediaIntent = (!attachedImageBase64 && !attachedFile && !attachedVideoUrl) ? parseMediaIntent(text) : null;

    if (mediaIntent && mediaIntent.type === "ask_image") {
      pendingMediaType = "image";
      appendBubble(text, "user");
      s.messages.push({ role: "user", content: text });
      const askMsg = "What would you like me to show in the picture? (For example: **a lion in Malawi**, **a modern house**, or **Lionel Messi playing football**)";
      const newIdx = s.messages.length;
      appendBubble(askMsg, "ai", true, null, s.id + "_" + newIdx);
      s.messages.push({ role: "assistant", content: askMsg });
      saveSessions();
      userInput.value = "";
      return;
    }

    if (mediaIntent && mediaIntent.type === "ask_video") {
      pendingMediaType = "video";
      appendBubble(text, "user");
      s.messages.push({ role: "user", content: text });
      const askMsg = "What would you like to see in the video? (For example: **Lionel Messi running with a ball** or **elephants walking at sunset**)";
      const newIdx = s.messages.length;
      appendBubble(askMsg, "ai", true, null, s.id + "_" + newIdx);
      s.messages.push({ role: "assistant", content: askMsg });
      saveSessions();
      userInput.value = "";
      return;
    }

    if (mediaIntent && mediaIntent.type === "video") {
      if (!isUnlimitedUser()) incrementUsedCount();
      appendBubble(text, "user");
      s.messages.push({ role: "user", content: text });
      saveSessions();
      userInput.value = "";
      sendBtn.disabled = true;

      const loading = appendBubble("🎬 Generating AI motion video for **" + mediaIntent.prompt + "**...", "ai");
      try {
        const token = await getValidIdToken();
        const res = await fetch("/.netlify/functions/image", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({ prompt: mediaIntent.prompt + ", cinematic action shot, dynamic motion, ultra detailed" })
        });
        const data = await res.json();
        if (data.imageUrl) {
          const motionVidUrl = await createAnimatedVideoFromImage(data.imageUrl);
          lastSessionVideoUrl = motionVidUrl;
          loading.row.remove();
          appendBubble("🎬 **AI Generated Video:** " + mediaIntent.prompt, "user", true, null, null, motionVidUrl);
          s.messages.push({ role: "assistant", content: "Generated AI Video: " + mediaIntent.prompt });
          saveSessions();
        } else {
          loading.bubble.textContent = data.error || "Could not generate video right now.";
        }
      } catch (err) {
        loading.bubble.textContent = "Video generation error: " + err.message;
      } finally {
        sendBtn.disabled = false;
        userInput.focus();
      }
      return;
    }

    if (mediaIntent && mediaIntent.type === "image") {
      if (!isUnlimitedUser()) incrementUsedCount();
      appendBubble(text, "user");
      s.messages.push({ role: "user", content: text });
      saveSessions();
      userInput.value = "";
      sendBtn.disabled = true;

      const loading = appendBubble("🎨 Generating picture of **" + mediaIntent.prompt + "**...", "ai");
      try {
        const token = await getValidIdToken();
        const res = await fetch("/.netlify/functions/image", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({ prompt: mediaIntent.prompt })
        });
        const data = await res.json();
        if (data.imageUrl) {
          lastSessionImageBase64 = data.imageUrl;
          loading.row.remove();
          const newIdx = s.messages.length;
          const mKey = s.id + "_" + newIdx;
          appendImageBubble(mediaIntent.prompt, data.imageUrl, true, mKey);
          s.messages.push({ role: "assistant", content: mediaIntent.prompt, imageUrl: data.imageUrl });
          saveSessions();
        } else {
          loading.bubble.textContent = data.error || "Could not generate picture right now.";
        }
      } catch (err) {
        loading.bubble.textContent = "Image server error: " + err.message;
      } finally {
        sendBtn.disabled = false;
        userInput.focus();
      }
      return;
    }

    let displayMsg = text;
    if (attachedFile) {
      s.docContext = { name: attachedFile.name, content: attachedFile.content };
      displayMsg = (text ? text + "\n" : "") + "📎 " + attachedFile.name;
      attachedFile = null;
    }
    const imgSend = attachedImageBase64;
    const vidSend = attachedVideoUrl;
    attachedImageBase64 = null;
    attachedVideoUrl = null;
    fileBadge.style.display = "none";
    fileInput.value = "";

    if (!isUnlimitedUser()) incrementUsedCount();
    const userLabelText = displayMsg || (vidSend ? "🎥 Recorded video" : "📷 Uploaded photo");
    appendBubble(userLabelText, "user", true, vidSend ? null : imgSend, null, vidSend);
    const aiPromptText = displayMsg || (vidSend ? "Describe what is happening in this video frame clearly." : "Analyze this image clearly.");
    s.messages.push({ role: "user", content: aiPromptText });
    saveSessions();
    userInput.value = "";
    sendBtn.disabled = true;

    const pending = appendBubble("Thinking...", "ai");
    try {
      let idToken = await getValidIdToken();
      const payload = JSON.stringify({
        messages: s.messages,
        imageBase64: imgSend,
        docContext: s.docContext || null,
        userMemory: userMemoryNotes || "",
        userTier: getEffectiveTier()
      });

      let res = await fetch("/.netlify/functions/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + idToken
        },
        body: payload
      });

      if (res.status === 401) {
        idToken = await getValidIdToken(true);
        res = await fetch("/.netlify/functions/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + idToken
          },
          body: payload
        });
      }

      if (res.status >= 500) {
        await new Promise(function (r) { setTimeout(r, 1200); });
        res = await fetch("/.netlify/functions/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + idToken
          },
          body: payload
        });
      }

      if (res.status === 401) {
        applyAuthUser(null);
        return;
      }

      if (!res.ok) {
        const errTxt = await res.text();
        pending.bubble.textContent = "Server notice (" + res.status + "): " + (errTxt.slice(0, 140) || "Please tap Send again.");
        return;
      }

      const data = await res.json();
      const reply = data.reply || "No reply.";
      const newIdx = s.messages.length;
      const mKey = s.id + "_" + newIdx;

      if (data.imageUrl) {
        pending.row.remove();
        appendImageBubble(reply.replace(/\*\*/g, ""), data.imageUrl, true, mKey);
        s.messages.push({ role: "assistant", content: reply.replace(/\*\*/g, ""), imageUrl: data.imageUrl });
        saveSessions();
        return;
      }

      renderSimpleMarkdown(pending.bubble, reply);
      pending.row.appendChild(createMetaFeedbackBar(mKey, reply));
      scrollChatToBottom();
      s.messages.push({ role: "assistant", content: reply });
      saveSessions();
    } catch (err) {
      const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
      pending.bubble.textContent = isLocal
        ? "Backend server offline. Run 'netlify dev' in your terminal."
        : "Connection interrupted (" + (err.message || "Network error") + "). Check your internet and tap Send again.";
    } finally {
      sendBtn.disabled = false;
      userInput.focus();
    }
  };

  newChatBtn.onclick = createSession;
  if (!sessions.length) createSession();
  else {
    currentId = sessions.at(0).id;
    renderSidebar();
    renderChat();
  }
})();
