/* ------------------------------------------------------------------
   Account — client-side validation only. No credentials leave the page
   and nothing is stored; the backend is not connected.
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  function boot() {
    var form = d.querySelector('[data-signin]');
    var msg = d.querySelector('[data-signin-msg]');
    if (!form) return;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = form.elements.email.value.trim();
      var pass = form.elements.password.value;

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        msg.textContent = 'Please enter a valid email address.';
        form.elements.email.focus();
        return;
      }
      if (pass.length < 8) {
        msg.textContent = 'Your password must be at least 8 characters.';
        form.elements.password.focus();
        return;
      }
      msg.textContent = 'Accounts are not connected yet — nothing was sent.';
      form.reset();
    });

    /* deep links from the footer */
    if (location.hash) {
      var target = d.querySelector(location.hash);
      if (target) target.scrollIntoView({ block: 'start' });
    }
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
