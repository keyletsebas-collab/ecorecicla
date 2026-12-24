/* =============================================
   SIDEBAR.JS – Toggle & navigation
   ============================================= */

function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    const isOpen = sidebar.classList.contains('open');

    if (isOpen) {
        sidebar.classList.remove('open');
        overlay.classList.remove('active');
    } else {
        sidebar.classList.add('open');
        overlay.classList.add('active');
    }
}

function isMobile() {
    return window.innerWidth <= 768 ||
           document.documentElement.classList.contains('is-mobile-device') ||
           /android|iphone|ipad|ipod/i.test(navigator.userAgent || '');
}

function closeSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    if (sidebar) sidebar.classList.remove('open');
    if (overlay) overlay.classList.remove('active');
}

function closeSidebarIfMobile() {
    if (isMobile()) {
        closeSidebar();
    }
}

(function setupSidebarResponsiveGuard() {
    let wasMobileViewport = window.innerWidth <= 768;

    const syncViewportState = () => {
        const isNowMobileViewport = window.innerWidth <= 768;
        if (isNowMobileViewport && !wasMobileViewport) {
            closeSidebar();
        } else if (!isNowMobileViewport && wasMobileViewport) {
            const overlay = document.getElementById('sidebar-overlay');
            if (overlay) overlay.classList.remove('active');
        }
        wasMobileViewport = isNowMobileViewport;
    };

    window.addEventListener('resize', syncViewportState);
    document.addEventListener('DOMContentLoaded', () => {
        if (window.innerWidth <= 768) {
            closeSidebar();
        }
    });
})();

function toggleSidebarDropdown(id) {
    const dropdown = document.getElementById(`sidebar-dropdown-${id}`);
    if (!dropdown) return;
    dropdown.classList.toggle('open');
}

// Highlight active nav link
function setActiveNav(pageName) {
    // Sidebar links
    document.querySelectorAll('.sidebar-link').forEach(link => {
        link.classList.remove('active');
        if (link.dataset.page === pageName) link.classList.add('active');
    });

    // Auto-expand and highlight dropdown if active link is inside
    const finanzasPages = ['facturas', 'nota_credito', 'nota_debito', 'ingresos', 'egresos', 'manejo_dgii'];
    const dropdownFinanzas = document.getElementById('sidebar-dropdown-finanzas');
    const toggleFinanzas = document.getElementById('sidebar-dropdown-toggle-finanzas');
    if (dropdownFinanzas && toggleFinanzas) {
        if (finanzasPages.includes(pageName)) {
            dropdownFinanzas.classList.add('open');
            toggleFinanzas.classList.add('active-parent');
        } else {
            toggleFinanzas.classList.remove('active-parent');
        }
    }

    // Bottom nav links
    document.querySelectorAll('.bottom-nav-item').forEach(item => {
        item.classList.remove('active');
        if (item.dataset.page === pageName) item.classList.add('active');
    });
}

window.toggleSidebarDropdown = toggleSidebarDropdown;
