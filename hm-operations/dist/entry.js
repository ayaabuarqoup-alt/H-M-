"use strict";

(() => {
  const guestSessionKey = "hm-anonymous-preview-v2";
  const preferenceKey = "hm-interface-v1";
  const rounds = 600_000;
  const $ = (selector) => document.querySelector(selector);
  const text = window.hmText;
  const form = $("#access-form");
  const fields = form.elements;
  const feedback = $("#auth-feedback");
  const submit = $("#access-submit");
  const passwordToggles = [...form.querySelectorAll("[data-password-toggle]")];
  const fieldNames = ["name", "email", "password", "confirm"];
  const fieldErrors = new Map();
  const accounts = new Map();
  const shortPassword = "استخدم ٨ أحرف على الأقل لكلمة المرور.";
  let route;
  let routeVersion = 0;
  let message;
  let signedIn = false;

  function read(storageName, key, fallback) {
    try {
      return JSON.parse(window[storageName].getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  const preferences = read("localStorage", preferenceKey, {});
  let guestAccess = read("sessionStorage", guestSessionKey, false) === true;
  let demoMessage = "";

  function clearStoredValue(storageName, key) {
    try {
      window[storageName].removeItem(key);
    } catch {
      // The preview still works when browser storage is disabled.
    }
  }

  clearStoredValue("localStorage", "hm-demo-accounts-v1");
  clearStoredValue("sessionStorage", "hm-demo-session-v1");

  function applyPreferences() {
    const english = preferences.language === "en";
    const dark = preferences.theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    window.hmSetLanguage(english ? "en" : "ar");
    for (const label of document.querySelectorAll("[data-language-label]")) {
      label.lang = english ? "ar" : "en";
      label.textContent = english ? "العربية" : "English";
    }
    const themeLabel = text(dark ? "الوضع النهاري" : "الوضع الليلي");
    const themeIcon = dark
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19"/>'
      : '<path d="M20.5 14A8.7 8.7 0 0 1 10 3.5 9 9 0 1 0 20.5 14z"/>';
    for (const button of document.querySelectorAll("[data-theme-toggle]")) {
      button.setAttribute("aria-label", themeLabel);
      button.querySelector("[data-theme-label]").textContent = themeLabel;
      button.querySelector("[data-theme-icon]").innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${themeIcon}</svg>`;
    }
    renderMode();
    document.dispatchEvent(new Event("hm:language"));
  }

  function savePreferences() {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(preferences));
    } catch {
      // The interface still updates when persistent storage is unavailable.
    }
    applyPreferences();
  }

  function renderMessage() {
    feedback.hidden = !message;
    feedback.textContent = message ? text(message.text) : "";
    feedback.dataset.kind = message?.kind ?? "";
  }

  function setMessage(copy, kind = "error") {
    message = copy ? { text: copy, kind } : null;
    renderMessage();
  }

  function renderValidation() {
    const hint = $("#auth-password-hint");
    hint.hidden = route !== "register" || fieldErrors.get("password") === shortPassword;
    for (const name of fieldNames) {
      const field = fields[name];
      const error = $(`#${field.id}-error`);
      const copy = fieldErrors.get(name);
      const descriptions = [];
      if (name === "password" && !hint.hidden) descriptions.push(hint.id);
      error.hidden = !copy;
      error.textContent = copy ? text(copy) : "";
      if (copy) {
        field.setAttribute("aria-invalid", "true");
        descriptions.push(error.id);
      } else {
        field.removeAttribute("aria-invalid");
      }
      if (descriptions.length) field.setAttribute("aria-describedby", descriptions.join(" "));
      else field.removeAttribute("aria-describedby");
    }
  }

  function validateForm({ register, name, email, password }) {
    fieldErrors.clear();
    if (register && !name) fieldErrors.set("name", "أدخل اسمك الكامل.");
    if (!email) fieldErrors.set("email", "أدخل بريدك الإلكتروني.");
    else if (fields.email.validity.typeMismatch) fieldErrors.set("email", "أدخل بريدًا إلكترونيًا صالحًا.");
    if (!password) fieldErrors.set("password", "أدخل كلمة المرور.");
    else if (register && password.length < 8) fieldErrors.set("password", shortPassword);
    if (register && !fields.confirm.value) fieldErrors.set("confirm", "أعد إدخال كلمة المرور للتأكيد.");
    else if (register && password !== fields.confirm.value) fieldErrors.set("confirm", "كلمتا المرور غير متطابقتين.");
    renderValidation();
    const first = fieldErrors.keys().next().value;
    if (first) fields[first].focus();
    return !first;
  }

  function reportDuplicateEmail() {
    fieldErrors.set("email", "يوجد حساب بهذا البريد الإلكتروني.");
    renderValidation();
    fields.email.focus();
  }

  function renderPasswordToggle(button) {
    const name = button.dataset.passwordToggle;
    const visible = fields[name].type === "text";
    const labels = name === "confirm"
      ? ["إظهار تأكيد كلمة المرور", "إخفاء تأكيد كلمة المرور"]
      : ["إظهار كلمة المرور", "إخفاء كلمة المرور"];
    button.setAttribute("aria-label", text(labels[Number(visible)]));
    const slash = visible ? '<path d="M3 3l18 18"/>' : "";
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>${slash}</svg>`;
  }

  function renderSubmitLabel() {
    const register = route === "register";
    const ready = register ? "إنشاء حساب" : "تسجيل الدخول";
    const working = register ? "جارٍ إنشاء الحساب…" : "جارٍ تسجيل الدخول…";
    $("#access-submit-label").textContent = text(submit.disabled ? working : ready);
  }

  function setBusy(busy) {
    submit.disabled = busy;
    if (busy) form.setAttribute("aria-busy", "true");
    else form.removeAttribute("aria-busy");
    renderSubmitLabel();
  }

  function renderMode() {
    const register = route === "register";
    $("#access-title").textContent = text(register ? "أنشئ حسابًا جديدًا" : "أهلًا بعودتك");
    $("#access-description").textContent = text(register ? "أدخل اسمك وبريدك الإلكتروني لاستخدام النسخة التجريبية." : "سجّل دخولك لمتابعة عمليات المصنع.");
    renderSubmitLabel();
    for (const [field, label] of [[fields.name, $("#account-name-field")], [fields.confirm, $("#confirm-password-field")]]) {
      field.disabled = !register;
      field.required = register;
      label.hidden = !register;
    }
    fields.password.minLength = register ? 8 : 1;
    for (const tab of document.querySelectorAll("[data-auth-tab]")) {
      if (tab.dataset.authTab === route) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
    passwordToggles.forEach(renderPasswordToggle);
    renderValidation();
    renderMessage();
    if (sharedOperations) {
      $("#access-title").textContent = text("الدخول بحساب تجريبي");
      $("#access-description").textContent = text("اختاري حسابًا لتجربة المهام والصلاحيات الخاصة بدوره.");
      const demoFeedback = $("#demo-account-feedback");
      demoFeedback.hidden = !demoMessage;
      demoFeedback.textContent = demoMessage ? text(demoMessage) : "";
    }
  }

  function showRoute(requested, focus = false) {
    const hasAccess = sharedOperations ? Boolean(sharedViewer) : signedIn || guestAccess;
    let target = ["access", "register", "platform"].includes(requested) ? requested : "welcome";
    if (sharedOperations && target === "register") target = "access";
    if (target === "platform" && !hasAccess) target = "access";
    if (hasAccess && (target === "register" || target === "access")) target = "platform";
    if (target !== requested) history.replaceState(null, "", `#${target}`);
    route = target;
    routeVersion += 1;
    const auth = target === "access" || target === "register";
    $("#gateway").hidden = target === "platform";
    $("#platform-shell").hidden = target !== "platform";
    $("#welcome-panel").hidden = target !== "welcome";
    $("#auth-panel").hidden = !auth;
    $("#entry-layout").dataset.auth = String(auth);
    $("#entry-layout").dataset.sharedAccounts = String(sharedOperations);
    fieldErrors.clear();
    if (!auth) form.reset();
    for (const field of [fields.password, fields.confirm]) {
      field.value = "";
      field.type = "password";
    }
    renderMode();
    if (focus) {
      const heading = $(target === "platform" ? ".view:not([hidden]) h1" : target === "welcome" ? "#welcome-title" : "#access-title");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }

  function navigate(target) {
    if (location.hash !== `#${target}`) history.pushState(null, "", `#${target}`);
    showRoute(target, true);
  }

  function toHex(bytes) {
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function passwordHash(password, salt) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const saltBytes = Uint8Array.from(salt.match(/../g), (pair) => parseInt(pair, 16));
    const hash = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: rounds }, key, 256);
    return toHex(new Uint8Array(hash));
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled || sharedOperations) return;
    setMessage(null);
    const version = routeVersion;
    const email = fields.email.value.trim().toLowerCase();
    const password = fields.password.value;
    const name = fields.name.value.trim();
    const register = route === "register";
    if (!validateForm({ register, name, email, password })) return;
    const account = accounts.get(email);
    if (register && account) return reportDuplicateEmail();
    if (!register && !account) return setMessage("البريد الإلكتروني أو كلمة المرور غير صحيحة.");

    setBusy(true);
    try {
      if (register) {
        const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
        const hash = await passwordHash(password, salt);
        if (version !== routeVersion) return;
        accounts.set(email, { salt, hash });
        fields.email.value = email;
        fields.name.value = "";
        setMessage("تم إنشاء حسابك. سجّل الدخول بكلمة المرور التي اخترتها.", "success");
        navigate("access");
      } else {
        const hash = await passwordHash(password, account.salt);
        if (version !== routeVersion) return;
        if (hash !== account.hash) return setMessage("البريد الإلكتروني أو كلمة المرور غير صحيحة.");
        signedIn = true;
        navigate("platform");
      }
    } catch {
      if (version === routeVersion) setMessage("تعذّر إكمال العملية في هذا المتصفح.");
    } finally {
      setBusy(false);
    }
  });

  for (const button of passwordToggles) {
    button.addEventListener("click", () => {
      const field = fields[button.dataset.passwordToggle];
      field.type = field.type === "password" ? "text" : "password";
      renderPasswordToggle(button);
    });
  }
  form.addEventListener("input", (event) => {
    fieldErrors.delete(event.target.name);
    if (event.target.name === "password") fieldErrors.delete("confirm");
    renderValidation();
    if (message?.kind === "error") setMessage(null);
  });

  document.addEventListener("click", (event) => {
    const language = event.target.closest("[data-language]");
    const theme = event.target.closest("[data-theme-toggle]");
    const link = event.target.closest('#gateway a[href^="#"]');
    if (language) {
      preferences.language = preferences.language === "en" ? "ar" : "en";
      savePreferences();
    }
    if (theme) {
      preferences.theme = preferences.theme === "dark" ? "light" : "dark";
      savePreferences();
    }
    if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      setMessage(null);
      demoMessage = "";
      navigate(link.hash.slice(1));
    }
  });
  $("#demo-access").addEventListener("click", () => {
    if (sharedOperations) return;
    accounts.clear();
    guestAccess = true;
    try {
      sessionStorage.setItem(guestSessionKey, "true");
    } catch {
      // Guest access still works until this page closes or reloads.
    }
    setMessage(null);
    navigate("platform");
  });
  $("#employee-demo-access").addEventListener("click", async (event) => {
    const profile = event.target.closest("[data-demo-profile]");
    if (!sharedOperations || !profile || profile.disabled) return;
    const buttons = [...document.querySelectorAll("[data-demo-profile]")];
    buttons.forEach((button) => { button.disabled = true; });
    demoMessage = "";
    renderMode();
    try {
      await demoSession("POST", profile.dataset.demoProfile);
      navigate("platform");
    } catch {
      demoMessage = "تعذّر فتح الحساب التجريبي.";
      renderMode();
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
  $("#signout").addEventListener("click", async () => {
    if (sharedOperations) {
      $("#signout").disabled = true;
      try {
        await demoSession("DELETE");
      } catch {
        announce("تعذّر تسجيل الخروج. حاولي مرة أخرى.");
        return;
      } finally {
        $("#signout").disabled = false;
      }
    }
    signedIn = false;
    guestAccess = false;
    accounts.clear();
    clearStoredValue("sessionStorage", guestSessionKey);
    document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
    setMessage(null);
    demoMessage = "";
    navigate("welcome");
  });
  window.addEventListener("hashchange", () => {
    setMessage(null);
    showRoute(location.hash.slice(1), true);
  });
  applyPreferences();
  if (sharedOperations) {
    for (const selector of ["#local-access-tabs", "#access-form", "#demo-access", "#local-auth-note", ".welcome-register"]) {
      $(selector).hidden = true;
    }
    $("#employee-demo-access").hidden = false;
    window.addEventListener("hm:viewer", () => {
      if (sharedViewer || route !== "platform") return;
      document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
      demoMessage = "انتهت الجلسة. اختاري حسابًا تجريبيًا للمتابعة.";
      navigate("access");
    });
    demoSession().catch(() => { demoMessage = "تعذّر فتح الحساب التجريبي."; })
      .finally(() => showRoute(location.hash.slice(1) || "welcome"));
  } else {
    showRoute(location.hash.slice(1) || "welcome");
  }
})();
