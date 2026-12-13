// Why: the embedded page scripts are generated as pure values so their contents stay unit-testable without a browser.

export const PAGE_STATE_SCRIPT = `(() => {
  const visible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const inputs = [...document.querySelectorAll("input")];
  const hint = (input) => [
    input.name,
    input.id,
    input.autocomplete,
    input.placeholder,
    input.getAttribute("aria-label"),
    input.inputMode,
  ].join(" ");
  const password = inputs.find((input) => input.type === "password" && visible(input));
  const username = inputs.find((input) => {
    if (input === password || !visible(input)) return false;
    const type = (input.type || "text").toLowerCase();
    if (!["text", "email", "tel"].includes(type)) return false;
    return input.autocomplete === "username" || /user|email|login|account|phone/i.test(hint(input));
  }) ?? inputs.find((input) => {
    if (input === password || !visible(input)) return false;
    const type = (input.type || "text").toLowerCase();
    return type === "text" || type === "email";
  });
  const totp = inputs.find((input) => {
    if (!visible(input)) return false;
    return input.autocomplete === "one-time-code" || /otp|totp|one[- ]?time|verification|code/i.test(hint(input));
  });
  const buttons = [...document.querySelectorAll("button, input[type=submit], input[type=button]")].filter(visible);
  const submit = buttons.find((button) => /sign.?in|log.?in|submit|continue|next|verify/i.test([
    button.innerText,
    button.value,
    button.getAttribute("aria-label"),
  ].join(" "))) ?? buttons[0];
  return {
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    hasUsernameField: Boolean(username),
    hasPasswordField: Boolean(password),
    hasTotpField: Boolean(totp),
    hasSubmit: Boolean(submit),
  };
})()`;

export const SUBMIT_SCRIPT = `(() => {
  const visible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const buttons = [...document.querySelectorAll("button, input[type=submit], input[type=button]")].filter(visible);
  const submit = buttons.find((button) => /sign.?in|log.?in|submit|continue|next|verify/i.test([
    button.innerText,
    button.value,
    button.getAttribute("aria-label"),
  ].join(" "))) ?? buttons[0];
  if (submit) {
    submit.click();
    return true;
  }
  const form = document.querySelector("form");
  if (!form) return false;
  form.requestSubmit();
  return true;
})()`;

export function focusScript(kind: "username" | "password" | "totp"): string {
  return `(() => {
    const visible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const inputs = [...document.querySelectorAll("input")];
    const hint = (input) => [
      input.name,
      input.id,
      input.autocomplete,
      input.placeholder,
      input.getAttribute("aria-label"),
      input.inputMode,
    ].join(" ");
    const password = inputs.find((input) => input.type === "password" && visible(input));
    const username = inputs.find((input) => {
      if (input === password || !visible(input)) return false;
      const type = (input.type || "text").toLowerCase();
      if (!["text", "email", "tel"].includes(type)) return false;
      return input.autocomplete === "username" || /user|email|login|account|phone/i.test(hint(input));
    }) ?? inputs.find((input) => {
      if (input === password || !visible(input)) return false;
      const type = (input.type || "text").toLowerCase();
      return type === "text" || type === "email";
    });
    const totp = inputs.find((input) => {
      if (!visible(input)) return false;
      return input.autocomplete === "one-time-code" || /otp|totp|one[- ]?time|verification|code/i.test(hint(input));
    });
    const input = ${JSON.stringify(kind)} === "username" ? username : ${JSON.stringify(kind)} === "password" ? password : totp;
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, "");
    else input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.focus();
    return document.activeElement === input;
  })()`;
}

export const NAVIGATION_STATUS_SCRIPT = `(() => {
        const entry = performance.getEntriesByType("navigation")[0];
        return entry && "responseStatus" in entry ? entry.responseStatus : 0;
      })()`;
