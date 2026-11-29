/**
 * Shared mobile navigation controller for OlympiadQuiz style.css pages.
 * Provides accessible drawer toggle, backdrop overlay, outside-click & Escape close,
 * body scroll lock, mobile dropdown accordion, and resize cleanup.
 */
(function() {
  function initMobileNav() {
    var navbar = document.querySelector('nav.navbar');
    var navLinks = document.querySelector('.navbar-links');
    var menuToggle = document.getElementById('mobile-menu-toggle');
    if (!navbar || !navLinks || !menuToggle) return;
    if (navLinks.dataset.mobileNavInit === '1') return;
    navLinks.dataset.mobileNavInit = '1';

    var overlay = document.getElementById('nav-overlay') || document.querySelector('.nav-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'nav-overlay';
      overlay.className = 'nav-overlay';
      navbar.parentNode.insertBefore(overlay, navbar.nextSibling);
    }

    // Clone toggle and dropdown triggers to replace partial or broken inline listeners
    var cleanToggle = menuToggle.cloneNode(true);
    cleanToggle.removeAttribute('onclick');
    menuToggle.parentNode.replaceChild(cleanToggle, menuToggle);

    navLinks.querySelectorAll('.nav-dropdown > .nav-link').forEach(function(link) {
      var cleanLink = link.cloneNode(true);
      link.parentNode.replaceChild(cleanLink, link);
    });

    function setNavOpen(open) {
      navLinks.classList.toggle('active', open);
      cleanToggle.classList.toggle('active', open);
      overlay.classList.toggle('active', open);
      document.body.classList.toggle('nav-open', open);
      cleanToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) {
        navLinks.querySelectorAll('.nav-dropdown.open').forEach(function(dd) {
          dd.classList.remove('open');
        });
      }
    }

    cleanToggle.setAttribute('aria-expanded', 'false');
    cleanToggle.addEventListener('click', function(e) {
      e.stopPropagation();
      setNavOpen(!navLinks.classList.contains('active'));
    });

    overlay.addEventListener('click', function() {
      setNavOpen(false);
    });

    navLinks.addEventListener('click', function(e) {
      if (window.innerWidth > 900) return;
      var ddTrigger = e.target.closest('.nav-dropdown > .nav-link');
      if (ddTrigger && navLinks.contains(ddTrigger)) {
        e.preventDefault();
        e.stopPropagation();
        var dropdown = ddTrigger.closest('.nav-dropdown');
        navLinks.querySelectorAll('.nav-dropdown.open').forEach(function(openDd) {
          if (openDd !== dropdown) openDd.classList.remove('open');
        });
        if (dropdown) dropdown.classList.toggle('open');
        return;
      }
      var navLink = e.target.closest('a[href]');
      if (navLink && navLinks.contains(navLink)) {
        setNavOpen(false);
      }
    });

    document.addEventListener('click', function(e) {
      if (!navLinks.classList.contains('active')) return;
      if (!navLinks.contains(e.target) && !cleanToggle.contains(e.target)) {
        setNavOpen(false);
      }
    });

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && navLinks.classList.contains('active')) {
        setNavOpen(false);
      }
    });

    window.addEventListener('resize', function() {
      if (window.innerWidth > 900 && navLinks.classList.contains('active')) {
        setNavOpen(false);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileNav);
  } else {
    initMobileNav();
  }
})();

