/* Tiny DOM builder. Everything from the database or a customer goes in via
   textContent, so there is no HTML string to escape (or forget to). */
export function h(tag, cls, text, attrs) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (attrs) for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  return e;
}
