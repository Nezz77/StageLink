const controls = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

export function keepTabInDialog(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'defaultPrevented' | 'preventDefault'>,
  dialog: HTMLElement,
) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const stops = [...dialog.querySelectorAll<HTMLElement>(controls)].filter(element =>
    element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert]') &&
    element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible',
  );
  const active = document.activeElement;
  const first = stops[0];
  const last = stops.at(-1);
  if (active !== (event.shiftKey ? first : last) && stops.some(element => element === active)) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}
