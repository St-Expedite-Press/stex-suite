/** Pantheon browser entry point for the phone navigation menu on instrumental pages. */
// Progressive enhancement: the markup ships with every destination visible. This script reveals the
// menu button and lets phone-width CSS (shell.css) collapse the list behind it.

const nav = document.querySelector('.platform-instrumental > .tabs');
const button = nav?.querySelector('.tabs-menu');
const phone = window.matchMedia('(max-width: 599px)');

if (nav && button) {
  const setOpen = (open, { restoreFocus = false } = {}) => {
    button.setAttribute('aria-expanded', String(open));
    if (open) nav.dataset.open = ''; else delete nav.dataset.open;
    if (!open && restoreFocus) button.focus();
  };
  button.hidden = false;
  nav.dataset.menu = 'enhanced';
  button.addEventListener('click', () => setOpen(button.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || button.getAttribute('aria-expanded') !== 'true') return;
    // Return focus only when it was inside the menu; otherwise leave it where the user is working.
    setOpen(false, { restoreFocus: nav.contains(document.activeElement) });
  });
  document.addEventListener('pointerdown', (event) => {
    if (button.getAttribute('aria-expanded') === 'true' && !nav.contains(event.target)) setOpen(false);
  });
  nav.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !nav.contains(event.relatedTarget)) setOpen(false);
  });
  phone.addEventListener('change', () => setOpen(false));
}
