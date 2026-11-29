/**
 * OlympiadQuiz Uniform NCERT Solutions Navigation Script
 * Provides clean mobile menu toggle, mobile dropdown support, and outside click dismissal.
 */
(function() {
  function initNav() {
    var toggleBtn = document.getElementById('mobile-menu-toggle');
    var navLinks = document.getElementById('navLinks');

    function setNavOpen(open) {
      if (!navLinks || !cleanBtn) return;
      navLinks.classList.toggle('active', open);
      cleanBtn.classList.toggle('active', open);
      cleanBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('nav-open', open);
      if (!open) {
        document.querySelectorAll('.nav-dropdown.open').forEach(function(d) {
          d.classList.remove('open');
        });
      }
    }

    if (toggleBtn && navLinks) {
      // Clone button to cleanly strip any legacy conflicting event listeners
      var cleanBtn = toggleBtn.cloneNode(true);
      // Remove any legacy inline onclick attribute so it doesn't fire twice
      cleanBtn.removeAttribute('onclick');
      toggleBtn.parentNode.replaceChild(cleanBtn, toggleBtn);

      cleanBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        setNavOpen(!navLinks.classList.contains('active'));
      });

      // Expose globally for backward compatibility
      window.toggleMobileNav = function() {
        setNavOpen(!navLinks.classList.contains('active'));
      };
    }

    // Dropdown accordion behavior on mobile screens
    var dropdownLinks = document.querySelectorAll('.nav-dropdown > .nav-link');
    dropdownLinks.forEach(function(link) {
      link.addEventListener('click', function(e) {
        if (window.innerWidth <= 900) {
          e.preventDefault();
          e.stopPropagation();
          var dd = this.closest('.nav-dropdown');
          if (!dd) return;
          document.querySelectorAll('.nav-dropdown.open').forEach(function(openDd) {
            if (openDd !== dd) openDd.classList.remove('open');
          });
          dd.classList.toggle('open');
        }
      });
    });

    // Close mobile drawer when clicking outside or pressing Escape
    document.addEventListener('click', function(e) {
      var currentNavLinks = document.getElementById('navLinks');
      var currentBtn = document.getElementById('mobile-menu-toggle');
      if (currentNavLinks && currentNavLinks.classList.contains('active')) {
        if (!currentNavLinks.contains(e.target) && (!currentBtn || !currentBtn.contains(e.target))) {
          setNavOpen(false);
        }
      }
    });

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && navLinks && navLinks.classList.contains('active')) {
        setNavOpen(false);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNav);
  } else {
    initNav();
  }
})();
