(function startYazaApp() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      regs.forEach(function (r) { r.unregister(); });
    }).catch(function () {});
  }

  const FIREBASE_API_KEY = "AIzaSyDPxHbo3jobqQUF4mSJNkTqpRVFTK8Tu6U";
  const PROJECT_ID = "yaza-ai-d5ed4";
  const idHost = "identitytoolkit." + "googleapis.com";
  const tokenHost = "securetoken." + "googleapis.com";
  const fsHost = "firestore." + "googleapis.com";
  const FENCE = String.fromCharCode(96, 96, 96);
  const TICK = String.fromCharCode(96);

  const UNLIMITED_EMAILS = new Set([
    "promisebandeh217@gmail.com",
    "promisebandeh6@gmail.com"
  ]);
  const USER_REQUEST_LIMIT = 50;

  let currentUser = JSON.parse(localStorage.getItem("yaza_fb_user") || "null");
  let userMemoryNotes = localStorage.getItem("yaza_user_memory") || "";
  let userPlan = localStorage.getItem("yaza_user_plan") || "Free";
  let feedbackMap = JSON.parse(localStorage.getItem("yaza_feedback_map") || "{}");
  let isSignUpMode = false;

  const authScreen = document.getElementById("authScreen");
  const googleLoginBtn = document.getElementById("googleLoginBtn");
  const emailAuthForm = document.getElementById("emailAuthForm");
  const authEmail = document.getElementById("authEmail");
  const authPass = document.getElementById("authPass");
  const emailSubmitBtn = document.getElementById("emailSubmitBtn");
  const toggleAuthMode = document.getElementById("toggleAuthMode");
  const authError = document.getElementById("authError");
  const userLabel = document.getElementById("userLabel");
  const logoutBtn = document.getElementById("logoutBtn");
  const currentPlanBadge = document.getElementById("currentPlanBadge");

  const sidebar = document.getElementById("sidebar");
  const sidebarBackdrop = document.getElementById("sidebarBackdrop");
  const closeSidebarBtn = document.getElementById("closeSidebarBtn");
  const menuToggle = document.getElementById("menuToggle");
  const newChatBtn = document.getElementById("newChatBtn");
  const historyList = document.getElementById("historyList");
  const chatMenu = document.getElementById("chatMenu");
  const menuRenameBtn = document.getElementById("menuRenameBtn");
  const menuDeleteBtn = document.getElementById("menuDeleteBtn");

  const openMemoryBtn = document.getElementById("openMemoryBtn");
  const memModal = document.getElementById("memModal");
  const memNotesInput = document.getElementById("memNotesInput");
  const saveMemBtn = document.getElementById("saveMemBtn");
  const closeMemBtn = document.getElementById("closeMemBtn");

  const openUpgradeBtn = document.getElementById("openUpgradeBtn");
  const payModal = document.getElementById("payModal");
  const closePayBtn = document.getElementById("closePayBtn");
  const billMonthlyBtn = document.getElementById("billMonthlyBtn");
  const billYearlyBtn = document.getElementById("billYearlyBtn");
  const proPrice = document.getElementById("proPrice");
  const premierPrice = document.getElementById("premierPrice");
  const selectProBtn = document.getElementById("selectProBtn");
  const selectPremierBtn = document.getElementById("selectPremierBtn");
  const checkoutSection = document.getElementById("checkoutSection");
  const selectedPlanSummary = document.getElementById("selectedPlanSummary");
  const stripePayBtn = document.getElementById("stripePayBtn");
  const localPayToggleBtn = document.getElementById("localPayToggleBtn");
  const localPayBox = document.getElementById("localPayBox");
  const confirmLocalPayBtn = document.getElementById("confirmLocalPayBtn");
  const payStatusMsg = document.getElementById("payStatusMsg");

  const chatBox = document.getElementById("chatBox");
  const chatForm = document.getElementById("chatForm");
  const userInput = document.getElementById("userInput");
  const sendBtn = document.getElementById("sendBtn");
  const attachBtn = document.getElementById("attachBtn");
  const fileInput = document.getElementById("fileInput");
  const fileBadge = document.getElementById("fileBadge");
  const camBtn = document.getElementById("camBtn");
  const camInput = document.getElementById("camInput");
  const camModal = document.getElementById("camModal");
  const camVideo = document.getElementById("camVideo");
  const flipCamBtn = document.getElementById("flipCamBtn");
  const snapBtn = document.getElementById("snapBtn");
  const recVidBtn = document.getElementById("recVidBtn");
  const closeCamBtn = document.getElementById("closeCamBtn");
  const micBtn = document.getElementById("micBtn");
  const previewPane = document.getElementById("previewPane");
  const previewFrame = document.getElementById("previewFrame");
  const consoleOut = document.getElementById("consoleOut");
  const previewTitle = document.getElementById("previewTitle");
  const closePreviewBtn = document.getElementById("closePreviewBtn");

  let sessions = JSON.parse(localStorage.getItem("yaza_sessions") || "[]");
  let currentId = null;
  let menuTargetId = null;
  let attachedFile = null;
  let attachedImageBase64 = null;
  let attachedVideoUrl = null;
  let camStream = null;
  let camFacingMode = "user";
  let mediaRecorder = null;
  let recordedChunks = [];
  let lastSessionImageBase64 = null;
  let lastSessionVideoUrl = null;
  let lastMediaPrompt = "";
  let lastGeneratedDoc = null;
  let pendingMediaType = null;
  let billingCycle = "monthly";
  let selectedPlan = "Pro";

  function getEffectiveTier() {
    const email = (currentUser && currentUser.email || "").toLowerCase().trim();
    if (UNLIMITED_EMAILS.has(email)) return "Premier";
    return userPlan || "Free";
  }

  function isUnlimitedUser() {
    const email = (currentUser && currentUser.email || "").toLowerCase().trim();
    if (UNLIMITED_EMAILS.has(email)) return true;
    return /^Pro|^Premier/i.test(userPlan);
  }

  function getUserUsageKey() {
    const email = (currentUser && currentUser.email || "guest").toLowerCase().trim();
    return "yaza_req_count_" + email;
  }

  function getUsedCount() {
    return Number(localStorage.getItem(getUserUsageKey()) || "0");
  }

  function incrementUsedCount() {
    const next = getUsedCount() + 1;
    localStorage.setItem(getUserUsageKey(), String(next));
    updatePlanBadge();
    return next;
  }

  function updatePlanBadge() {
    if (!currentPlanBadge) return;
    const email = (currentUser && currentUser.email || "").toLowerCase().trim();
    if (UNLIMITED_EMAILS.has(email)) {
      currentPlanBadge.style.display = "none";
      return;
    }
    if (/^Pro|^Premier/i.test(userPlan)) {
      currentPlanBadge.style.display = "inline-block";
      currentPlanBadge.textContent = "⚡ Yaza " + userPlan;
      return;
    }
    currentPlanBadge.style.display = "none";
  }

  async function getValidIdToken(forceRefresh) {
    if (!currentUser) return "";
    const now = Date.now();
    const isExpired = !currentUser.tokenExpiresAt || now >= (currentUser.tokenExpiresAt - 120000);
    if ((forceRefresh || isExpired) && currentUser.refreshToken) {
      try {
        const r = await fetch("https://" + tokenHost + "/v1/token?key=" + FIREBASE_API_KEY, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(currentUser.refreshToken)
        });
        if (r.ok) {
          const d = await r.json();
          if (d.id_token) {
            currentUser.idToken = d.id_token;
            currentUser.refreshToken = d.refresh_token || currentUser.refreshToken;
            currentUser.tokenExpiresAt = Date.now() + (Number(d.expires_in || 3600) * 1000);
            localStorage.setItem("yaza_fb_user", JSON.stringify(currentUser));
            return currentUser.idToken;
          }
        }
      } catch (e) {}
    }
    return currentUser.idToken || "";
  }

  async function loadCloudData(user) {
    if (!user || !user.idToken) return;
    try {
      const token = await getValidIdToken();
      const tierRes = await fetch("https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/users/" + user.uid + "/profile/tier", {
        headers: { "Authorization": "Bearer " + token }
      });
      if (tierRes.ok) {
        const tierDoc = await tierRes.json();
        const cloudPlan = tierDoc.fields && tierDoc.fields.plan && tierDoc.fields.plan.stringValue;
        if (cloudPlan) {
          userPlan = cloudPlan;
          localStorage.setItem("yaza_user_plan", userPlan);
          updatePlanBadge();
        }
      }

      const res = await fetch("https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/users/" + user.uid + "/chats", {
        headers: { "Authorization": "Bearer " + token }
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.documents && data.documents.length) {
        const cloudSessions = data.documents.map(function (doc) {
          try { return JSON.parse(doc.fields?.json?.stringValue || "null"); } catch (e) { return null; }
        }).filter(Boolean).sort(function (a, b) { return Number(b.id) - Number(a.id); });
        if (cloudSessions.length) {
          sessions = cloudSessions;
          currentId = sessions.at(0).id;
          localStorage.setItem("yaza_sessions", JSON.stringify(sessions));
          renderSidebar();
          renderChat();
        }
      }
    } catch (e) {}
  }

  function applyAuthUser(user) {
    currentUser = user;
    if (!user) {
      localStorage.removeItem("yaza_fb_user");
      authScreen.style.display = "flex";
      return;
    }
    if (!user.tokenExpiresAt) {
      user.tokenExpiresAt = Date.now() + 3300000;
    }
    localStorage.setItem("yaza_fb_user", JSON.stringify(user));
    authScreen.style.display = "none";
    authError.textContent = "";
    userLabel.textContent = user.email || "Signed in";
    updatePlanBadge();
    loadCloudData(user);
  }

  applyAuthUser(currentUser);
  toggleAuthMode.onclick = function () {
    isSignUpMode = !isSignUpMode;
    emailSubmitBtn.textContent = isSignUpMode ? "Create Account" : "Sign In";
    toggleAuthMode.innerHTML = isSignUpMode ? "Already have an account? <span>Sign in</span>" : "Don't have an account? <span>Create one</span>";
    authError.textContent = "";
  };

  googleLoginBtn.onclick = function () {
    authError.textContent = "Use Email & Password below to sign in or create an account instantly.";
  };

  emailAuthForm.onsubmit = async function (e) {
    e.preventDefault();
    authError.textContent = "Connecting...";
    emailSubmitBtn.disabled = true;
    const email = authEmail.value.trim();
    const password = authPass.value;
    const endpoint = isSignUpMode ? "accounts:signUp" : "accounts:signInWithPassword";
    try {
      let res = await fetch("https://" + idHost + "/v1/" + endpoint + "?key=" + FIREBASE_API_KEY, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
      });
      let data = await res.json();
      if (!res.ok && !isSignUpMode && data.error?.message === "INVALID_LOGIN_CREDENTIALS") {
        res = await fetch("https://" + idHost + "/v1/accounts:signUp?key=" + FIREBASE_API_KEY, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
        });
        data = await res.json();
      }
      if (!res.ok) {
        const msg = data.error?.message || "Authentication failed";
        throw new Error(msg === "EMAIL_EXISTS" ? "Wrong password for this existing email." : msg);
      }
      applyAuthUser({
        uid: data.localId,
        email: data.email,
        idToken: data.idToken,
        refreshToken: data.refreshToken,
        tokenExpiresAt: Date.now() + (Number(data.expiresIn || 3600) * 1000)
      });
    } catch (err) {
      authError.textContent = err.message;
    } finally {
      emailSubmitBtn.disabled = false;
    }
  };

  logoutBtn.onclick = function () { applyAuthUser(null); };

  function setSidebarOpen(open) {
    sidebar.classList.toggle("open", open);
    sidebarBackdrop.classList.toggle("open", open);
  }
  menuToggle.onclick = function () { setSidebarOpen(!sidebar.classList.contains("open")); };
  sidebarBackdrop.onclick = function () { setSidebarOpen(false); };
  closeSidebarBtn.onclick = function () { setSidebarOpen(false); };
  document.addEventListener("click", function (e) {
    if (!chatMenu.contains(e.target) && !e.target.classList.contains("dots-btn")) chatMenu.classList.remove("open");
  });

  openMemoryBtn.onclick = function () {
    setSidebarOpen(false);
    memNotesInput.value = userMemoryNotes;
    memModal.classList.add("open");
  };
  closeMemBtn.onclick = function () { memModal.classList.remove("open"); };
  saveMemBtn.onclick = function () {
    userMemoryNotes = memNotesInput.value.trim();
    localStorage.setItem("yaza_user_memory", userMemoryNotes);
    memModal.classList.remove("open");
  };

  currentPlanBadge.onclick = function () { payModal.classList.add("open"); };
  openUpgradeBtn.onclick = function () { setSidebarOpen(false); payModal.classList.add("open"); };
  closePayBtn.onclick = function () { payModal.classList.remove("open"); };

  billMonthlyBtn.onclick = function () {
    billingCycle = "monthly";
    billMonthlyBtn.classList.add("active");
    billYearlyBtn.classList.remove("active");
    proPrice.innerHTML = "MWK 7,000 <span>/ mo ($4)</span>";
    premierPrice.innerHTML = "MWK 15,000 <span>/ mo ($9)</span>";
    selectedPlanSummary.textContent = "Selected: Yaza " + selectedPlan + " (Monthly)";
  };

  billYearlyBtn.onclick = function () {
    billingCycle = "yearly";
    billYearlyBtn.classList.add("active");
    billMonthlyBtn.classList.remove("active");
    proPrice.innerHTML = "MWK 70,000 <span>/ yr ($40)</span>";
    premierPrice.innerHTML = "MWK 150,000 <span>/ yr ($90)</span>";
    selectedPlanSummary.textContent = "Selected: Yaza " + selectedPlan + " (Yearly)";
  };

  selectProBtn.onclick = function () {
    selectedPlan = "Pro";
    checkoutSection.style.display = "flex";
    selectedPlanSummary.textContent = "Selected: Yaza Pro (" + (billingCycle === "monthly" ? "Monthly" : "Yearly") + ")";
  };

  selectPremierBtn.onclick = function () {
    selectedPlan = "Premier";
    checkoutSection.style.display = "flex";
    selectedPlanSummary.textContent = "Selected: Yaza Premier (" + (billingCycle === "monthly" ? "Monthly" : "Yearly") + ")";
  };

  localPayToggleBtn.onclick = function () {
    localPayBox.classList.toggle("open");
  };

  stripePayBtn.onclick = async function () {
    payStatusMsg.textContent = "Connecting to Stripe checkout...";
    try {
      const token = await getValidIdToken();
      const res = await fetch("/.netlify/functions/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ action: "create_checkout", plan: selectedPlan, cycle: billingCycle, email: currentUser ? currentUser.email : "" })
      });
      const data = await res.json();
      if (data.checkoutUrl) {
        window.open(data.checkoutUrl, "_blank");
      } else {
        payStatusMsg.textContent = data.message || "Stripe coming soon. Use Local Mobile Money (Airtel / Mpamba) below.";
      }
    } catch (e) {
      payStatusMsg.textContent = "Stripe unavailable right now. Use Local Mobile Money (Airtel / Mpamba) below.";
    }
  };

  confirmLocalPayBtn.onclick = async function () {
    const ref = document.getElementById("localTxRef").value.trim();
    const provider = document.getElementById("localProvider").value;
    if (ref.length < 4) {
      payStatusMsg.textContent = "Please enter a valid Transaction ID.";
      return;
    }
    if (!currentUser) return;
    confirmLocalPayBtn.disabled = true;
    payStatusMsg.textContent = "Submitting payment for verification...";
    try {
      const token = await getValidIdToken();
      const payId = "pay_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
      const res = await fetch("https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/pending_payments/" + payId, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + token
        },
        body: JSON.stringify({
          fields: {
            uid: { stringValue: currentUser.uid },
            email: { stringValue: currentUser.email || "" },
            plan: { stringValue: selectedPlan },
            cycle: { stringValue: billingCycle },
            provider: { stringValue: provider },
            txRef: { stringValue: ref },
            status: { stringValue: "pending" },
            createdAt: { stringValue: new Date().toISOString() }
          }
        })
      });
      if (!res.ok) throw new Error("Could not submit payment right now.");
      document.getElementById("localTxRef").value = "";
      payModal.classList.remove("open");
      appendBubble("⏳ **Payment Submitted for Verification!**\n- **Plan:** Yaza " + selectedPlan + " (" + billingCycle + ")\n- **Method:** " + provider + "\n- **Transaction ID:** " + TICK + ref + TICK + "\n\nOnce confirmed, your **Yaza " + selectedPlan + "** access activates automatically!", "ai");
    } catch (err) {
      payStatusMsg.textContent = err.message;
    } finally {
      confirmLocalPayBtn.disabled = false;
    }
  };

  menuRenameBtn.onclick = function () {
    chatMenu.classList.remove("open");
    const t = sessions.find(function (s) { return s.id === menuTargetId; });
    if (!t) return;
    const n = prompt("Rename chat:", t.title);
    if (n && n.trim()) { t.title = n.trim(); saveSessions(); }
  };

  menuDeleteBtn.onclick = function () {
    chatMenu.classList.remove("open");
    const deletedId = menuTargetId;
    sessions = sessions.filter(function (s) { return s.id !== deletedId; });
    if (currentUser && deletedId && currentUser.idToken) {
      fetch("https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/users/" + currentUser.uid + "/chats/" + deletedId, {
        method: "DELETE",
        headers: { "Authorization": "Bearer " + currentUser.idToken }
      }).catch(function () {});
    }
    if (!sessions.length) createSession();
    else if (currentId === deletedId) currentId = sessions.at(0).id;
    saveSessions();
    renderChat();
  };

  function scrollChatToBottom() {
    requestAnimationFrame(function () {
      chatBox.scrollTop = chatBox.scrollHeight;
    });
  }

  function scrollToElementTop(el) {
    if (!el) return;
    requestAnimationFrame(function () {
      const boxRect = chatBox.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      chatBox.scrollTop += (elRect.top - boxRect.top) - 14;
    });
  }

  function startThinkingProgress(bubbleEl, mode) {
    const steps = mode === "web"
      ? ["🔍 Searching live sources...", "📊 Verifying facts & numbers...", "✍️ Structuring clear answer..."]
      : mode === "vision"
        ? ["👁️ Inspecting visual details...", "🧠 Analyzing context...", "✍️ Preparing explanation..."]
        : ["🧠 Analyzing your request...", "⚡ Organizing key insights...", "✍️ Writing response..."];
    let idx = 0;
    bubbleEl.innerHTML = "<span style='color:#c4b5fd;font-weight:600;'>" + steps[0] + "</span>";
    const timer = setInterval(function () {
      idx = (idx + 1) % steps.length;
      bubbleEl.innerHTML = "<span style='color:#c4b5fd;font-weight:600;'>" + steps[idx] + "</span>";
    }, 1100);
    return function stop() {
      clearInterval(timer);
    };
  }

  function saveSessions() {
    try { localStorage.setItem("yaza_sessions", JSON.stringify(sessions)); } catch (e) {}
    if (currentUser && currentId && currentUser.idToken) {
      const active = getCurrentSession();
      if (active) {
        fetch("https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/users/" + currentUser.uid + "/chats/" + active.id, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + currentUser.idToken },
          body: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(active) }, updatedAt: { integerValue: String(Date.now()) } } })
        }).catch(function () {});
      }
    }
    renderSidebar();
  }

  function createSession() {
    const id = Date.now().toString();
    sessions.unshift({ id: id, title: "New Chat", messages: new Array(), docContext: null });
    currentId = id;
    pendingMediaType = null;
    lastGeneratedDoc = null;
    setSidebarOpen(false);
    saveSessions();
    renderChat();
  }

  function getCurrentSession() {
    return sessions.find(function (s) { return s.id === currentId; });
  }

  function renderSidebar() {
    historyList.innerHTML = "";
    sessions.forEach(function (s) {
      const item = document.createElement("div");
      item.className = "history-item" + (s.id === currentId ? " active" : "");
      const sp = document.createElement("span");
      sp.textContent = s.title;
      item.appendChild(sp);
      const d = document.createElement("button");
      d.className = "dots-btn";
      d.textContent = "⋮";
      d.onclick = function (e) {
        e.stopPropagation();
        menuTargetId = s.id;
        const r = d.getBoundingClientRect();
        chatMenu.style.top = (r.bottom + 4) + "px";
        chatMenu.style.left = Math.min(r.left, window.innerWidth - 140) + "px";
        chatMenu.classList.add("open");
      };
      item.appendChild(d);
      item.onclick = function () { currentId = s.id; pendingMediaType = null; lastGeneratedDoc = null; setSidebarOpen(false); renderSidebar(); renderChat(); };
      historyList.appendChild(item);
    });
  }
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

  function streamMarkdownLineByLine(bubbleEl, rowEl, fullMd, onComplete) {
    const lines = String(fullMd || "").split("\n");
    if (lines.length <= 2) {
      renderSimpleMarkdown(bubbleEl, fullMd);
      scrollToElementTop(rowEl);
      if (onComplete) onComplete();
      return;
    }

    let currentLine = 1;
    renderSimpleMarkdown(bubbleEl, lines.slice(0, 1).join("\n"));
    scrollToElementTop(rowEl);

    const stepSize = lines.length > 45 ? 3 : (lines.length > 20 ? 2 : 1);
    const interval = setInterval(function () {
      currentLine += stepSize;
      if (currentLine >= lines.length) {
        clearInterval(interval);
        renderSimpleMarkdown(bubbleEl, fullMd);
        if (onComplete) onComplete();
        return;
      }
      renderSimpleMarkdown(bubbleEl, lines.slice(0, currentLine).join("\n"));
    }, 55);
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
    if (scroll) {
      if (sender === "ai") scrollToElementTop(row);
      else scrollChatToBottom();
    }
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
    if (scroll) scrollToElementTop(row);
  }

  function renderChat() {
    const s = getCurrentSession();
    chatBox.innerHTML = "";
    if (!s || !s.messages.length) {
      const hero = document.createElement("div");
      hero.className = "welcome-hero";
      hero.innerHTML = "<h1>Welcome to Yaza AI</h1><p>Ask anything, generate real A4 PDF & Word documents, create & edit AI pictures and videos, or chat in English, Chichewa, Chitumbuka, and Chiyao.</p>";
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

  function extractInstitutionInfo(text) {
    const knownInstitutions = [
      { rx: /\b(malawi\s+university\s+of\s+science\s+and\s+technology|must)\b/i, name: "MALAWI UNIVERSITY OF SCIENCE AND TECHNOLOGY (MUST)", search: "Malawi University of Science and Technology" },
      { rx: /\b(university\s+of\s+malawi|unima)\b/i, name: "UNIVERSITY OF MALAWI (UNIMA)", search: "University of Malawi" },
      { rx: /\b(malawi\s+university\s+of\s+business\s+and\s+applied\s+sciences|mubas)\b/i, name: "MALAWI UNIVERSITY OF BUSINESS AND APPLIED SCIENCES (MUBAS)", search: "Malawi University of Business and Applied Sciences" },
      { rx: /\b(lilongwe\s+university\s+of\s+agriculture\s+and\s+natural\s+resources|luanar)\b/i, name: "LILONGWE UNIVERSITY OF AGRICULTURE AND NATURAL RESOURCES (LUANAR)", search: "Lilongwe University of Agriculture and Natural Resources" },
      { rx: /\b(mzuzu\s+university|mzuni)\b/i, name: "MZUZU UNIVERSITY (MZUNI)", search: "Mzuzu University" }
    ];
    for (const inst of knownInstitutions) {
      if (inst.rx.test(text)) return inst;
    }
    const forMatch = text.match(/\b(?:for|of|from)\s+([A-Z][A-Za-z0-9\s&.-]{3,55}(?:University|College|Institute|School|Academy|Bank|Limited|Ltd|Company|Organization))\b/);
    if (forMatch) {
      return { name: forMatch[1].trim().toUpperCase(), search: forMatch[1].trim() };
    }
    return null;
  }

  function detectDocumentIntent(text) {
    const clean = text.trim();
    const lower = clean.toLowerCase();

    const isRevision = Boolean(lastGeneratedDoc) &&
      /\b(change|update|edit|modify|revise|replace|add|remove|fix|make\s+the|set\s+the|instead)\b/i.test(lower) &&
      !/\b(video|clip|picture|photo|image|logo)\b/i.test(lower);

    const wantsDoc = /\b(pdf|document|doc|docx|word\s+file|a4\s+page|question\s+paper|exam\s+paper|assignment|handout|study\s+notes)\b/i.test(lower);
    const wantsCreate = /\b(send|generate|create|make|write|prepare|draft|give|design|export|download|want|need)\b/i.test(lower);

    if (!wantsDoc && !isRevision) return null;
    if (wantsDoc && !wantsCreate && !isRevision) return null;

    const isWord = /\b(docx|word\s+file|word\s+document)\b/i.test(lower) || (isRevision && lastGeneratedDoc.format === "docx");
    const instInfo = extractInstitutionInfo(clean) || (isRevision ? lastGeneratedDoc.instInfo : null);

    return {
      format: isWord ? "docx" : "pdf",
      instInfo: instInfo,
      isRevision: isRevision,
      rawRequest: clean
    };
  }

  async function resolveDocumentLogo(customImgBase64, instInfo, token) {
    if (customImgBase64) return customImgBase64;
    if (instInfo && instInfo.search) {
      try {
        const res = await fetch("/.netlify/functions/image", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({ action: "fetch_logo", institution: instInfo.search })
        });
        const data = await res.json();
        if (data.logoBase64) return data.logoBase64;
      } catch (e) {}
      return null;
    }
    return new Promise(function (resolve) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = function () {
        const c = document.createElement("canvas");
        c.width = img.width || 128;
        c.height = img.height || 128;
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/png"));
      };
      img.onerror = function () { resolve(null); };
      img.src = "Yaza-logo.png";
    });
  }

  function sanitizePdfLine(line) {
    return String(line || "")
      .replace(/<br\s*\/?>/gi, " | ")
      .replace(/<[^>]+>/g, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/↑/g, "(Increase)")
      .replace(/↓/g, "(Decrease)")
      .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "")
      .trim();
  }

  function parseMarkdownBlocks(rawMd) {
    const cleanMd = String(rawMd || "").replace(new RegExp(FENCE + "[\\s\\S]*?" + FENCE, "g"), "");
    const lines = cleanMd.split("\n");
    const blocks = [];
    let tableRows = [];

    function flushTable() {
      if (tableRows.length >= 2) {
        blocks.push({ type: "table", head: [tableRows[0]], body: tableRows.slice(1) });
      }
      tableRows = [];
    }

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed) {
        flushTable();
        blocks.push({ type: "space" });
        continue;
      }
      if (/^[-*_]{3,}$/.test(trimmed)) {
        flushTable();
        blocks.push({ type: "rule" });
        continue;
      }
      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        if (/^\|[\s:-]+\|/.test(trimmed) && !/[a-zA-Z0-9]/.test(trimmed)) continue;
        const rawCells = trimmed.split("|").slice(1, -1);
        const cleanCells = rawCells.map(function (c) {
          return sanitizePdfLine(c).replace(/\s*\|\s*/g, "\n");
        });
        tableRows.push(cleanCells);
        continue;
      }
      flushTable();
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)/);
      if (headingMatch) {
        blocks.push({ type: "heading", level: headingMatch[1].length, text: sanitizePdfLine(headingMatch[2]) });
      } else {
        blocks.push({ type: "text", text: sanitizePdfLine(trimmed) });
      }
    }
    flushTable();
    return blocks;
  }

  async function buildRealDownloadableDocument(title, bodyMarkdown, format, logoDataUrl, instInfo) {
    const blocks = parseMarkdownBlocks(bodyMarkdown);

    if (format === "docx" || !window.jspdf) {
      const htmlParts = [];
      if (logoDataUrl) htmlParts.push("<div style='text-align:center;margin-bottom:10px;'><img src='" + logoDataUrl + "' width='74' height='74'/></div>");
      if (instInfo) htmlParts.push("<h2 style='text-align:center;margin:0 0 6px;'>" + instInfo.name + "</h2><hr/>");
      htmlParts.push("<h1 style='text-align:center;font-size:18pt;'>" + title + "</h1>");
      blocks.forEach(function (b) {
        if (b.type === "heading") htmlParts.push("<h3>" + b.text + "</h3>");
        else if (b.type === "rule") htmlParts.push("<hr/>");
        else if (b.type === "table") {
          let t = "<table border='1' cellspacing='0' cellpadding='6' style='width:100%;border-collapse:collapse;margin:10px 0;'><thead><tr>" +
            b.head[0].map(function (h) { return "<th style='background:#eef2ff;'>" + h + "</th>"; }).join("") + "</tr></thead><tbody>";
          b.body.forEach(function (r) {
            t += "<tr>" + r.map(function (c) { return "<td>" + c.replace(/\n/g, "<br/>") + "</td>"; }).join("") + "</tr>";
          });
          htmlParts.push(t + "</tbody></table>");
        } else if (b.type === "text") {
          htmlParts.push("<p>" + b.text + "</p>");
        }
      });
      const fullHtml = "<html><head><meta charset='utf-8'><title>" + title + "</title></head><body style='font-family:Calibri,Arial,sans-serif;line-height:1.55;padding:36px;'>" + htmlParts.join("") + "</body></html>";
      const blob = new Blob([fullHtml], { type: "application/msword" });
      return {
        url: URL.createObjectURL(blob),
        filename: title.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 48) + ".doc"
      };
    }

    const jsPDF = window.jspdf.jsPDF;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 18;
    const usableWidth = pageWidth - margin * 2;
    let y = 16;

    if (logoDataUrl) {
      try {
        const imgFmt = logoDataUrl.startsWith("data:image/jpeg") ? "JPEG" : "PNG";
        doc.addImage(logoDataUrl, imgFmt, (pageWidth - 22) / 2, y, 22, 22);
        y += 26;
      } catch (e) {}
    }

    if (instInfo) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      const instLines = doc.splitTextToSize(instInfo.name, usableWidth);
      doc.text(instLines, pageWidth / 2, y, { align: "center" });
      y += instLines.length * 6 + 2;
      doc.setDrawColor(60, 60, 80);
      doc.setLineWidth(0.5);
      doc.line(margin, y, pageWidth - margin, y);
      y += 7;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    const titleLines = doc.splitTextToSize(title, usableWidth);
    doc.text(titleLines, pageWidth / 2, y, { align: "center" });
    y += titleLines.length * 6.5 + 3;
    doc.setDrawColor(180, 180, 200);
    doc.setLineWidth(0.3);
    doc.line(margin, y, pageWidth - margin, y);
    y += 7;

    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      if (blk.type === "space") {
        y += 3;
        if (y > pageHeight - 18) { doc.addPage(); y = 18; }
        continue;
      }
      if (blk.type === "rule") {
        if (y > pageHeight - 20) { doc.addPage(); y = 18; }
        doc.setDrawColor(200, 200, 215);
        doc.setLineWidth(0.25);
        doc.line(margin, y, pageWidth - margin, y);
        y += 5;
        continue;
      }
      if (blk.type === "table" && typeof doc.autoTable === "function") {
        doc.autoTable({
          startY: y,
          head: blk.head,
          body: blk.body,
          margin: { left: margin, right: margin },
          styles: { font: "helvetica", fontSize: 9.5, cellPadding: 3, overflow: "linebreak", textColor: [20, 20, 30] },
          headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255], fontStyle: "bold" },
          alternateRowStyles: { fillColor: [245, 247, 255] },
          theme: "grid"
        });
        y = (doc.lastAutoTable && doc.lastAutoTable.finalY ? doc.lastAutoTable.finalY : y + 20) + 6;
        continue;
      }

      const rawText = blk.text || "";
      if (!rawText) continue;
      if (i === 0 && rawText.toLowerCase() === title.toLowerCase()) continue;

      const isHeader = blk.type === "heading" ||
        /^(SECTION\s+[A-Z]|QUESTION\s+\d+|PART\s+[A-Z0-9]+|REFERENCES|RECOMMENDED\s+AUTHORS|INTRODUCTION|CONCLUSION|INSTRUCTIONS|\d+\.\s+[A-Z])/i.test(rawText);

      if (isHeader) {
        y += 2;
        if (y > pageHeight - 22) { doc.addPage(); y = 18; }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11.5);
      } else {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10.5);
      }

      const wrapped = doc.splitTextToSize(rawText, usableWidth);
      for (let j = 0; j < wrapped.length; j++) {
        if (y > pageHeight - 18) {
          doc.addPage();
          y = 18;
        }
        doc.text(wrapped[j], margin, y);
        y += isHeader ? 6 : 5.5;
      }
    }

    const totalPages = doc.internal.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8.5);
      doc.setTextColor(110, 110, 125);
      doc.text("Prepared with Yaza AI  |  Page " + p + " of " + totalPages, pageWidth / 2, pageHeight - 10, { align: "center" });
    }

    const pdfBlob = doc.output("blob");
    return {
      url: URL.createObjectURL(pdfBlob),
      filename: title.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 48) + ".pdf"
    };
  }
  function extractRecentSubject(session) {
    if (!session || !Array.isArray(session.messages) || !session.messages.length) return "";
    for (let i = session.messages.length - 1; i >= Math.max(0, session.messages.length - 4); i--) {
      const m = session.messages[i];
      if (m.role === "assistant" && m.content) {
        if (/promise bande/i.test(m.content)) return "Promise Bande";
        const boldMatch = m.content.match(/\*\*([A-Z][A-Za-z0-9\s.-]{2,45})\*\*/);
        if (boldMatch) return boldMatch[1].trim();
      }
      if (m.role === "user" && m.content && m.content.length > 3) {
        const cleaned = m.content
          .replace(/^(who\s+is|who\s+created|who\s+built|explain|tell\s+me\s+about|what\s+is)\s+/i, "")
          .replace(/[?.!]+$/, "")
          .trim();
        if (cleaned.length >= 2 && cleaned.length <= 60) return cleaned;
      }
    }
    return "";
  }

  function parseMediaIntent(text, session) {
    const clean = text.trim();
    const lower = clean.toLowerCase();

    if (lower.startsWith("/imagine ")) {
      return { type: "image", prompt: clean.slice(9).trim(), preferReal: false };
    }

    if (/^(real\s+one|the\s+real\s+one|official\s+one|authentic\s+one|real\s+logo|real\s+photo)$/i.test(lower) && lastMediaPrompt) {
      return { type: "image", prompt: lastMediaPrompt + " official", preferReal: true };
    }

    if (pendingMediaType && clean.length > 0 && clean.length < 150 && !/^(no|cancel|stop|nevermind|why|what|how|who)\b/i.test(lower)) {
      const chosenType = pendingMediaType;
      pendingMediaType = null;
      return { type: chosenType, prompt: clean.replace(/[?.!]+$/, "").trim(), preferReal: /\b(logo|official|real)\b/i.test(lower) };
    }

    const rawWords = clean.replace(/[?.!,]+$/g, "").split(/\s+/).filter(Boolean);
    const lowerWords = rawWords.map(function (w) { return w.toLowerCase(); });

    const actionTargets = ["generate", "create", "make", "draw", "paint", "sketch", "send", "show", "give", "want", "need", "produce", "render", "design", "find", "get"];
    const videoTargets = ["video", "clip", "animation", "movie", "kanema"];
    const imageTargets = ["picture", "photo", "image", "portrait", "drawing", "logo", "emblem", "crest", "poster", "wallpaper", "chithunzi", "pic"];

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
      const afterTokens = rawWords.slice(videoIdx + 1).filter(function (w, idx) {
        return !(idx === 0 && /^(of|for|showing|about|with|on|a|an|the)$/i.test(w));
      });
      const beforeTokens = rawWords.slice(actionIdx !== -1 ? actionIdx + 1 : 0, videoIdx).filter(function (w) {
        return !/^(me|a|an|the|of|for)$/i.test(w);
      });
      let subject = (afterTokens.length ? afterTokens : beforeTokens).join(" ").trim();
      if (/^(his|her|their|its|that|this)$/i.test(subject)) {
        subject = extractRecentSubject(session);
      }
      if (!subject || subject.length < 2) return { type: "ask_video" };
      return { type: "video", prompt: subject };
    }

    if (imageIdx !== -1 && (actionIdx !== -1 || imageIdx <= 3)) {
      const mediaWord = lowerWords[imageIdx];
      const isLogoWord = tokenMatchesConcept(mediaWord, ["logo", "emblem", "crest"]);
      const afterTokens = rawWords.slice(imageIdx + 1).filter(function (w, idx) {
        return !(idx === 0 && /^(of|for|showing|about|with|on|a|an|the)$/i.test(w));
      });
      const beforeTokens = rawWords.slice(actionIdx !== -1 ? actionIdx + 1 : 0, imageIdx).filter(function (w) {
        return !/^(me|a|an|the|of|for)$/i.test(w);
      });
      let subject = (afterTokens.length ? afterTokens : beforeTokens).join(" ").trim();
      if (/^(his|her|their|its|that|this)$/i.test(subject)) {
        subject = extractRecentSubject(session);
      }
      if (!subject || subject.length < 2) return { type: "ask_image" };
      const finalPrompt = isLogoWord && !/\blogo\b/i.test(subject) ? (subject + " logo") : subject;
      return { type: "image", prompt: finalPrompt, preferReal: isLogoWord || /\b(official|real)\b/i.test(lower) };
    }

    if (actionIdx !== -1 && tokenMatchesConcept(lowerWords[actionIdx], ["draw", "paint", "sketch"])) {
      const subjectTokens = rawWords.slice(actionIdx + 1).filter(function (w, idx) {
        return !(idx === 0 && /^(me|a|an|the)$/i.test(w));
      });
      const subject = subjectTokens.join(" ").trim();
      if (!subject || subject.length < 2) return { type: "ask_image" };
      return { type: "image", prompt: subject, preferReal: false };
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

    const docIntent = (!attachedFile && !attachedVideoUrl) ? detectDocumentIntent(text) : null;
    if (docIntent) {
      if (!isUnlimitedUser()) incrementUsedCount();
      const customLogo = attachedImageBase64;
      attachedImageBase64 = null;
      fileBadge.style.display = "none";
      fileInput.value = "";
      appendBubble(text, "user", true, customLogo);
      s.messages.push({ role: "user", content: text });
      saveSessions();
      userInput.value = "";
      sendBtn.disabled = true;

      const loading = appendBubble("📄 Drafting document & formatting A4 " + docIntent.format.toUpperCase() + "...", "ai");
      try {
        const token = await getValidIdToken();
        const docPrompt = docIntent.isRevision
          ? [
              "Revise the following existing document according to this instruction: \"" + docIntent.rawRequest + "\".",
              "Keep all other accurate sections intact, use clean Markdown tables (no <br> HTML tags inside cells), and start directly with the document title:",
              "",
              lastGeneratedDoc.content
            ].join("\n")
          : [
              "Write a comprehensive, publication-ready document for this request: \"" + docIntent.rawRequest + "\".",
              "Formatting Rules:",
              "- Start directly with the clean Document Title on Line 1 (no 'Here is your PDF' intro).",
              "- Use clean Markdown tables (| Column 1 | Column 2 |) for structured data or schedules, and NEVER put <br> tags inside table cells.",
              "- If it is an exam or question paper, include official university exam instructions, duration, total marks, and clear Sections (Section A, Section B, Section C) with mark allocations.",
              "- If it is a study guide or assignment topic, provide thorough step-by-step explanations, accurate examples, and a 'Recommended Authors & Textbooks' section citing real scholars."
            ].join("\n");

        const res = await fetch("/.netlify/functions/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({
            messages: [{ role: "user", content: docPrompt }],
            userMemory: userMemoryNotes || "",
            userTier: getEffectiveTier()
          })
        });

        const data = await res.json();
        const docContent = (data.reply || "Academic Document").trim();
        const firstLineTitle = docContent.split("\n").find(function (l) { return l.trim().length > 2; }) || "Yaza_AI_Document";
        const cleanTitle = sanitizePdfLine(firstLineTitle).replace(/^[#*\s]+|[*]+$/g, "").slice(0, 120);
        const logoUrl = await resolveDocumentLogo(customLogo, docIntent.instInfo, token);
        const builtDoc = await buildRealDownloadableDocument(cleanTitle, docContent, docIntent.format, logoUrl, docIntent.instInfo);

        lastGeneratedDoc = {
          title: cleanTitle,
          content: docContent,
          format: docIntent.format,
          instInfo: docIntent.instInfo
        };

        loading.row.remove();
        const row = document.createElement("div");
        row.className = "msg-row ai";
        const b = document.createElement("div");
        b.className = "msg";
        b.innerHTML = "<strong>📄 " + cleanTitle.replace(/</g, "&lt;") + "</strong>" +
          "<p style='margin-top:6px;color:#cbd5e1;'>Your formatted A4 " + docIntent.format.toUpperCase() + " document is ready" + (docIntent.instInfo ? " for <strong>" + docIntent.instInfo.name + "</strong>." : ".") + "</p>" +
          "<a href='" + builtDoc.url + "' download='" + builtDoc.filename + "' class='img-dl-btn'>⬇ Download " + builtDoc.filename + "</a>";
        row.appendChild(b);
        const newIdx = s.messages.length;
        row.appendChild(createMetaFeedbackBar(s.id + "_" + newIdx, cleanTitle + "\n\n" + docContent));
        chatBox.appendChild(row);
        scrollToElementTop(row);

        s.messages.push({ role: "assistant", content: "Generated Document: **" + cleanTitle + "** (" + builtDoc.filename + ")" });
        saveSessions();
      } catch (err) {
        loading.bubble.textContent = "Document generation error: " + err.message;
      } finally {
        sendBtn.disabled = false;
        userInput.focus();
      }
      return;
    }

    const mediaIntent = (!attachedImageBase64 && !attachedFile && !attachedVideoUrl) ? parseMediaIntent(text, s) : null;

    if (mediaIntent && mediaIntent.type === "ask_image") {
      pendingMediaType = "image";
      appendBubble(text, "user");
      s.messages.push({ role: "user", content: text });
      const askMsg = "What subject or scene would you like in the picture?";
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
      const askMsg = "What action or scene would you like to see in the video?";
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
      lastMediaPrompt = mediaIntent.prompt;
      appendBubble(text, "user");
      s.messages.push({ role: "user", content: text });
      saveSessions();
      userInput.value = "";
      sendBtn.disabled = true;

      const loading = appendBubble((mediaIntent.preferReal ? "🔍 Fetching official image for **" : "🎨 Generating picture of **") + mediaIntent.prompt + "**...", "ai");
      try {
        const token = await getValidIdToken();
        const res = await fetch("/.netlify/functions/image", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
          },
          body: JSON.stringify({ prompt: mediaIntent.prompt, preferReal: Boolean(mediaIntent.preferReal) })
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
          loading.bubble.textContent = data.error || "Could not retrieve picture right now.";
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

    const pending = appendBubble("Thinking...", "ai", true);
    const thinkingMode = imgSend ? "vision" : (/\b(how many|who|what|when|where|latest|news|2025|2026|price|score|stats)\b/i.test(aiPromptText) ? "web" : "general");
    const stopThinking = startThinkingProgress(pending.bubble, thinkingMode);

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

      stopThinking();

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

      streamMarkdownLineByLine(pending.bubble, pending.row, reply, function () {
        pending.row.appendChild(createMetaFeedbackBar(mKey, reply));
      });
      s.messages.push({ role: "assistant", content: reply });
      saveSessions();
    } catch (err) {
      stopThinking();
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
