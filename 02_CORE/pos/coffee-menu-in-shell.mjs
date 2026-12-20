import { resolveCoffeePosAccess } from './pos-actor-access.mjs';

// Use the current role shell and its session. The embedded editor still verifies all permissions.
const nav = window.MAGASIN_UI_V2_SHELL;
const root = document.getElementById('magasinUiV2Shell');
let entry;
const shortcuts = [...document.querySelectorAll('[data-open-coffee-menu]')];
let frame, previous, inert = [];
function leave() {
  if (!frame || frame.hidden) return;
  frame.hidden = true;
  delete document.body.dataset.coffeeMenuOpen;
  for (const el of inert) el.inert = false;
  inert = [];
  nav.setActive(previous);
}
function open(event) {
  event.preventDefault();
  if (entry.hidden) return;
  if (!frame) {
    frame = document.createElement('iframe');
    frame.className = 'magasin-coffee-menu-frame';
    frame.title = 'Cài menu bán hàng';
    frame.src = '/pos/cai-menu/?embedded=1&v=5';
    frame.addEventListener('load', () => { if (!frame.hidden) frame.focus(); });
    const style = document.createElement('style');
    style.textContent = '.magasin-coffee-menu-frame{position:fixed;inset:var(--m-shell-topbar-height,64px) 0 0 var(--m-shell-sidebar-width,248px);width:calc(100% - var(--m-shell-sidebar-width,248px));height:calc(100dvh - var(--m-shell-topbar-height,64px));background:#f7f9fb;border:0;z-index:18}.magasin-coffee-menu-frame[hidden],[data-shell-key="coffee-menu"][hidden]{display:none!important}@media(max-width:1024px){.magasin-coffee-menu-frame{left:0;width:100%}}';
    document.head.append(style);
    frame.hidden = true;
    document.body.append(frame);
  }
  if (frame.hidden) {
    previous = nav.getActive();
    inert = [...document.body.children].filter(el => el !== root && el !== frame && !el.inert && /^(MAIN|DIV|IFRAME|SECTION)$/.test(el.tagName));
    for (const el of inert) el.inert = true;
  }
  frame.hidden = false;
  document.body.dataset.coffeeMenuOpen = 'true';
  nav.closeDrawer();
  nav.setActive('coffee-menu');
  frame.focus();
}
if (root && ['OWNER','MANAGER'].includes(nav?.role)) {
  // A Scheduling host already owns the visible shell; its legacy child must not duplicate it.
  const nested = window !== window.top && /^\/manager\/scheduling\/?$/i.test(window.top.location.pathname);
  if (!nested) {
    try {
      const core = window.MAGASIN_CORE?.supabase ? window.MAGASIN_CORE : window.top.MAGASIN_CORE;
      const profile = await core.supabase.requireActive();
      if (profile.role === (nav.role === 'OWNER' ? 'OWNER' : 'STORE_MANAGER')) {
        const access = await resolveCoffeePosAccess({sb:core.supabase.get(),profile,requestedView:'menu'});
        if (access.branches.some(b => b.permissions.includes('MANAGE_MENU'))) {
          entry = document.createElement('a');
          entry.className = 'm-shell-v2-nav__item';
          entry.href = '/pos/cai-menu/';
          entry.dataset.shellKey = 'coffee-menu';
          entry.innerHTML = '<span class="m-shell-v2-nav__icon" aria-hidden="true">☷</span><span>Cài menu</span>';
          root.querySelector('.m-shell-v2-nav__items').append(entry);
          entry.addEventListener('click', open);
          for (const shortcut of shortcuts) { shortcut.hidden = false; shortcut.addEventListener('click', open); }
          root.addEventListener('click', event => {
            const link = event.target.closest('[data-shell-key]');
            if (link && link !== entry) leave();
          }, true);
          window.top.addEventListener('popstate', leave);
        }
      }
    } catch { /* keep all entry points hidden if authorization cannot be verified */ }
    root.dataset.coffeeMenuPermissionChecked = 'true';
  }
}
