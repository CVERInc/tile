/* site-runtime entry. A COPY of the rf-preload release in packages/sitetile/astro/src/layouts/SiteLayout.astro, kept identical to it by
   packages/site-runtime/build.test.mjs: change both or neither. The inline original is what pages
   carry today; this file is what a page loads instead once the layout's script-base mode exists. */
requestAnimationFrame(function(){requestAnimationFrame(function(){document.documentElement.classList.remove('rf-preload');});});
